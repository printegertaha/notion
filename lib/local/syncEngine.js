"use client";

import { getLocalDb } from "@/lib/local/db.js";
import { safeIdbWrite } from "@/lib/local/vault.js";
import {
  enqueueEntityWrite,
  enqueueOutboxWrite,
  hasInFlightLocalWrites,
} from "@/lib/local/writeQueue.js";
import {
  extractPageLinksFromDoc,
  extractPlainTextFromDoc,
  mergePageMetadata,
  mergePopupDocuments,
  mergeTiptapDocuments,
  pickPageMetaSnapshot,
  stableStringify,
} from "@/lib/sync/mergeDocuments.js";

const DEFAULT_TAB_ID =
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const SYNC_CHANNEL_NAME = "nosha-sync-v1";
const KEEPALIVE_MAX_BYTES = 56 * 1024;
const COALESCABLE_OP_TYPES = new Set([
  "upsert_document",
  "upsert_popup",
  "upsert_page",
]);

function entityKey(entityType, entityId) {
  return `${entityType}:${entityId}`;
}

function makeUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

async function atomicUpdateRecord(table, id, patch) {
  if (!table) return;
  if (typeof table.update === "function") {
    await table.update(id, patch);
    return;
  }
  const rec = await table.get(id);
  if (rec) {
    await table.put({ ...rec, ...patch });
  }
}

async function replaceLocalPageLinks(db, userId, pageId, docJson) {
  if (!db?.pageLinks) return;
  const links = extractPageLinksFromDoc(docJson);
  await db.pageLinks.where("sourcePageId").equals(pageId).delete();
  if (links.length > 0) {
    await db.pageLinks.bulkPut(
      links.map((l) => ({
        id: `${pageId}:${l.sourceBlockId}:${l.targetPageId}:${l.linkType}`,
        userId,
        sourcePageId: pageId,
        ...l,
      })),
    );
  }
}

export class NoshaSyncEngine {
  constructor(deps = {}) {
    this.getDb = deps.getDb || getLocalDb;
    this.fetchImpl =
      deps.fetchImpl ||
      ((...args) => globalThis.fetch(...args));
    this.getLocks =
      deps.getLocks ||
      (() =>
        typeof navigator !== "undefined" && navigator?.locks?.request
          ? navigator.locks
          : null);
    this.createChannel =
      deps.createChannel ||
      ((name) =>
        typeof BroadcastChannel !== "undefined"
          ? new BroadcastChannel(name)
          : null);
    this.getNavigator =
      deps.getNavigator ||
      (() => (typeof navigator !== "undefined" ? navigator : null));
    this.getWindow =
      deps.getWindow ||
      (() => (typeof window !== "undefined" ? window : null));
    this.getDocument =
      deps.getDocument ||
      (() => (typeof document !== "undefined" ? document : null));
    this.tabId = deps.tabId || DEFAULT_TAB_ID;

    this.userId = null;
    this.startedUserId = null;
    this.syncing = false;
    this.assetsUploading = false;
    this.bootstrapInFlight = null;
    this.failedAssetAttempts = new Map();
    this.retryTimer = null;
    this.sessionRetryCount = 0;
    this.authPaused = false;
    this.pendingFlushAfterLock = false;
    this.forceSyncTargetSeq = null;
    this.hasPendingForceAsset = false;
    this.yellowDotVisible = false;
    this.inFlightSeqs = new Set();
    this.listeners = new Set();
    this.initializedListeners = false;
    this.channel = null;
    this.boundHandlers = null;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.getSnapshot());
    return () => this.listeners.delete(fn);
  }

  getSnapshot() {
    return {
      yellowDotVisible: this.yellowDotVisible,
      syncing: this.syncing,
      forceSyncTargetSeq: this.forceSyncTargetSeq,
      authPaused: this.authPaused,
      sessionRetryCount: this.sessionRetryCount,
    };
  }

  emit(event = null) {
    const snap = { ...this.getSnapshot(), event };
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // ignore listener error
      }
    }
  }

  dispatchWindowEvent(name, detail) {
    const win = this.getWindow();
    if (!win || typeof CustomEvent === "undefined") return;
    try {
      win.dispatchEvent(new CustomEvent(name, { detail }));
    } catch {
      // ignore
    }
  }

  initBroadcastChannel() {
    if (this.channel) return;
    try {
      const ch = this.createChannel(SYNC_CHANNEL_NAME);
      if (!ch) return;
      this.channel = ch;
      const onMessage = (event) => {
        const msg = event?.data;
        if (!msg || msg.tabId === this.tabId) return;
        if (!this.userId || msg.userId !== this.userId) return;
        void this.handleBroadcastMessage(msg);
      };
      if (typeof ch.addEventListener === "function") {
        ch.addEventListener("message", onMessage);
      } else {
        ch.onmessage = onMessage;
      }
    } catch {
      this.channel = null;
    }
  }

  postBroadcast(payload) {
    // Only an active (started) engine may own a BroadcastChannel. Lazily opening
    // one from a stopped/never-started engine leaks a MessagePort handle (e.g.
    // a flush `finally` block running after stop()).
    if (!this.channel) {
      if (!this.startedUserId) return;
      this.initBroadcastChannel();
    }
    if (!this.channel) return;
    try {
      this.channel.postMessage({
        ...payload,
        tabId: this.tabId,
      });
    } catch {
      // ignore broadcast errors
    }
  }

  broadcastLocalUpdate({ userId, entityType, entityId, localRevision }) {
    if (!userId || !entityType || !entityId) return;
    this.postBroadcast({
      type: "local_doc_updated",
      userId,
      entityType,
      entityId,
      localRevision,
    });
  }

  async handleBroadcastMessage(msg) {
    const db = this.getDb();
    if (!db || !this.userId) return;

    if (msg.type === "local_doc_updated") {
      if (msg.entityType === "page_document") {
        const rec = await db.pageDocuments.get(msg.entityId);
        if (rec?.contentJson) {
          this.dispatchWindowEvent("nosha:doc-merged", {
            entityType: "page_document",
            entityId: msg.entityId,
            pageId: msg.entityId,
            doc: rec.contentJson,
            serverVersion: rec.serverVersion ?? 1,
            fromCrossTab: true,
          });
        }
      } else if (msg.entityType === "popup_document") {
        const rec = await db.popupDocuments.get(msg.entityId);
        if (rec?.contentJson) {
          this.dispatchWindowEvent("nosha:doc-merged", {
            entityType: "popup_document",
            entityId: msg.entityId,
            pageId: msg.entityId,
            doc: rec.contentJson,
            title: rec.title,
            serverVersion: rec.serverVersion ?? 1,
            fromCrossTab: true,
          });
        }
      } else if (msg.entityType === "page") {
        const rec = await db.pages.get(msg.entityId);
        if (rec) {
          this.dispatchWindowEvent("nosha:page-merged", {
            pageId: msg.entityId,
            page: rec,
            fromCrossTab: true,
          });
          this.dispatchWindowEvent("nosha:data-changed", {
            pageId: msg.entityId,
            fromCrossTab: true,
          });
        }
      }
      return;
    }

    if (msg.type === "sync_acked") {
      if (msg.mergedDoc && msg.entityType === "page_document") {
        this.dispatchWindowEvent("nosha:doc-merged", {
          entityType: "page_document",
          entityId: msg.entityId,
          pageId: msg.entityId,
          doc: msg.mergedDoc,
          serverVersion: msg.serverVersion,
          fromCrossTab: true,
        });
      } else if (msg.mergedPopup && msg.entityType === "popup_document") {
        this.dispatchWindowEvent("nosha:doc-merged", {
          entityType: "popup_document",
          entityId: msg.entityId,
          pageId: msg.entityId,
          doc: msg.mergedPopup.contentJson,
          title: msg.mergedPopup.title,
          serverVersion: msg.serverVersion,
          fromCrossTab: true,
        });
      } else if (msg.mergedPage && msg.entityType === "page") {
        this.dispatchWindowEvent("nosha:page-merged", {
          pageId: msg.entityId,
          page: msg.mergedPage,
          fromCrossTab: true,
        });
        this.dispatchWindowEvent("nosha:data-changed", {
          pageId: msg.entityId,
          fromCrossTab: true,
        });
      }
      this.emit({ type: "sync_acked", entityType: msg.entityType, entityId: msg.entityId });
      return;
    }

    if (msg.type === "sync_conflict") {
      this.emit({
        type: "conflict",
        entityType: msg.entityType,
        entityId: msg.entityId,
      });
      return;
    }

    if (msg.type === "conflict_resolved") {
      this.emit({
        type: "conflict_resolved",
        entityType: msg.entityType,
        entityId: msg.entityId,
      });
      if (msg.entityType === "page_document" && msg.doc) {
        this.dispatchWindowEvent("nosha:doc-resolved", {
          entityType: "page_document",
          pageId: msg.entityId,
          entityId: msg.entityId,
          doc: msg.doc,
        });
      } else if (msg.entityType === "popup_document" && msg.doc) {
        this.dispatchWindowEvent("nosha:doc-resolved", {
          entityType: "popup_document",
          pageId: msg.entityId,
          entityId: msg.entityId,
          doc: msg.doc,
          title: msg.title,
        });
      } else if (msg.entityType === "page" && msg.page) {
        this.dispatchWindowEvent("nosha:page-merged", {
          pageId: msg.entityId,
          page: msg.page,
        });
        this.dispatchWindowEvent("nosha:data-changed", {
          pageId: msg.entityId,
        });
      }
      return;
    }

    if (msg.type === "flush_completed") {
      if (this.pendingFlushAfterLock) {
        this.pendingFlushAfterLock = false;
        void this.flush();
      } else if (this.yellowDotVisible) {
        const remaining = await this.countEligiblePendingOps(this.userId);
        const remainingAssets = await db.pendingAssets
          .where("userId")
          .equals(this.userId)
          .count();
        if (remaining === 0 && remainingAssets === 0) {
          this.yellowDotVisible = false;
          this.forceSyncTargetSeq = null;
          this.hasPendingForceAsset = false;
          this.emit({ type: "force_sync_acked" });
        }
      }
    }
  }

  start(userId, { force = false } = {}) {
    if (!userId) return;
    this.authPaused = false;
    if (!force && this.startedUserId === userId) {
      return;
    }
    this.userId = userId;
    this.startedUserId = userId;
    this.sessionRetryCount = 0;

    this.initBroadcastChannel();

    const win = this.getWindow();
    const doc = this.getDocument();
    if (!this.initializedListeners && win) {
      this.initializedListeners = true;

      const onOnline = () => {
        this.sessionRetryCount = 0;
        this.authPaused = false;
        this.failedAssetAttempts.clear();
        this.emit({ type: "online" });
        void this.flush();
      };

      const onVisibilityChange = () => {
        if (!doc) return;
        if (doc.visibilityState === "visible") {
          this.authPaused = false;
          void this.flush();
        } else if (doc.visibilityState === "hidden") {
          void this.flushBestEffortOnHide();
        }
      };

      const onPageHide = () => {
        void this.flushBestEffortOnHide();
      };

      const onBeforeUnload = (e) => {
        void this.flushBestEffortOnHide();
        if (hasInFlightLocalWrites()) {
          e.preventDefault();
          e.returnValue = "";
        }
      };

      this.boundHandlers = {
        onOnline,
        onVisibilityChange,
        onPageHide,
        onBeforeUnload,
      };

      win.addEventListener("online", onOnline);
      win.addEventListener("pagehide", onPageHide);
      win.addEventListener("beforeunload", onBeforeUnload);
      if (doc) {
        doc.addEventListener("visibilitychange", onVisibilityChange);
      }
    }

    // Never delete persisted unresolved conflicts on startup!
    this.bootstrapFromServer(userId).then(() => this.flush());
  }

  stop() {
    this.userId = null;
    this.startedUserId = null;
    this.bootstrapInFlight = null;
    this.authPaused = false;
    this.pendingFlushAfterLock = false;
    this.failedAssetAttempts.clear();
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.channel && typeof this.channel.close === "function") {
      try {
        this.channel.close();
      } catch {
        // ignore
      }
    }
    this.channel = null;
    if (this.initializedListeners && this.boundHandlers) {
      const win = this.getWindow();
      const doc = this.getDocument();
      win?.removeEventListener("online", this.boundHandlers.onOnline);
      win?.removeEventListener("pagehide", this.boundHandlers.onPageHide);
      win?.removeEventListener("beforeunload", this.boundHandlers.onBeforeUnload);
      doc?.removeEventListener(
        "visibilitychange",
        this.boundHandlers.onVisibilityChange,
      );
      this.boundHandlers = null;
      this.initializedListeners = false;
    }
  }

  async enqueueOp(userId, op) {
    const db = this.getDb();
    if (!db || !userId || !op) return null;

    // Preserve existing debounce timings strictly (Phase 2 does not alter sync timing).
    const debounceMs =
      op.opType === "upsert_document" || op.opType === "upsert_popup" ? 600 : 150;

    const sanitizedPayload = op.payload ? { ...op.payload } : {};
    // Never allow silent forceOverwrite through enqueueOp.
    if ("forceOverwrite" in sanitizedPayload) {
      delete sanitizedPayload.forceOverwrite;
    }

    const opBaseVersion = op.baseVersion ?? 1;
    const queueKey = `${userId}:${op.entityType}:${op.entityId}`;

    const savedOp = await enqueueOutboxWrite(queueKey, async () => {
      if (COALESCABLE_OP_TYPES.has(op.opType)) {
        const allUserOps = await db.outbox
          .where("userId")
          .equals(userId)
          .toArray();
        // Sort ascending by seq and find the LATEST un-dispatched pending op for this entity
        const matching = allUserOps
          .filter(
            (o) =>
              o.entityType === op.entityType &&
              o.entityId === op.entityId &&
              o.opType === op.opType,
          )
          .sort((a, b) => (a.seq || 0) - (b.seq || 0));

        const latest = matching[matching.length - 1];
        const canCoalesce =
          latest &&
          latest.status === "pending" &&
          (latest.attemptCount || 0) === 0 &&
          !this.inFlightSeqs.has(latest.seq) &&
          (latest.baseVersion ?? 1) === opBaseVersion;

        if (canCoalesce) {
          const nextCreatedAt = Date.now();
          const nextLocalRevision = Math.max(
            latest.localRevision || 0,
            op.localRevision || 0,
          );
          await safeIdbWrite(userId, () =>
            db.outbox.update(latest.seq, {
              // Keep existing `opId`, `baseVersion`, `baseDoc`, and `baseMeta` intact!
              payload: sanitizedPayload,
              localRevision: nextLocalRevision,
              createdAt: nextCreatedAt,
            }),
          );
          if (this.yellowDotVisible && this.forceSyncTargetSeq !== null) {
            this.forceSyncTargetSeq = Math.max(
              this.forceSyncTargetSeq,
              latest.seq,
            );
            this.emit();
          }
          return {
            ...latest,
            payload: sanitizedPayload,
            localRevision: nextLocalRevision,
            createdAt: nextCreatedAt,
          };
        }
      }

      const opRecord = {
        opId: op.opId || makeUuid(),
        userId,
        entityType: op.entityType,
        entityId: op.entityId,
        opType: op.opType,
        baseVersion: opBaseVersion,
        baseDoc: op.baseDoc ?? undefined,
        baseMeta: op.baseMeta ?? undefined,
        localRevision: op.localRevision ?? 0,
        payload: sanitizedPayload,
        status: "pending",
        attemptCount: 0,
        retryCount: 0,
        lastError: null,
        dispatchedAt: null,
        ownerTabId: null,
        createdAt: Date.now(),
      };

      const seq = await safeIdbWrite(userId, () => db.outbox.add(opRecord));

      if (this.yellowDotVisible && this.forceSyncTargetSeq !== null) {
        this.forceSyncTargetSeq = Math.max(this.forceSyncTargetSeq, seq);
        this.emit();
      }

      return { ...opRecord, seq };
    });

    this.scheduleFlush(debounceMs);
    return savedOp;
  }

  /**
   * Triggered ONLY by Ctrl+S. Shows yellow dot until Server ACKs latest revision
   * (and any pending assets needed for the workspace).
   */
  async requestForceSync(userId) {
    const db = this.getDb();
    if (!db || !userId) return;

    const ops = await db.outbox.where("userId").equals(userId).toArray();
    const pendingOps = ops.filter(
      (o) => o.status === "pending" || o.status === "in_flight",
    );
    const maxSeq = pendingOps.reduce((max, o) => Math.max(max, o.seq || 0), 0);
    const pendingAssetsCount = await db.pendingAssets
      .where("userId")
      .equals(userId)
      .count();

    this.forceSyncTargetSeq = maxSeq;
    this.hasPendingForceAsset = pendingAssetsCount > 0;
    this.yellowDotVisible = true;
    this.sessionRetryCount = 0;
    this.authPaused = false;
    this.emit({ type: "force_sync_started" });

    const nav = this.getNavigator();
    if (nav && "serviceWorker" in nav) {
      nav.serviceWorker.ready
        .then((reg) => {
          if (reg.sync) {
            return reg.sync.register("nosha-outbox-sync").catch(() => {});
          }
        })
        .catch(() => {});
    }

    await this.flush(true);
  }

  scheduleFlush(delayMs = 300) {
    const win = this.getWindow();
    if (!win) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, delayMs);
  }

  async getSyncDiagnostics(userId = this.userId) {
    const db = this.getDb();
    if (!db || !userId) {
      return { pending: 0, inFlight: 0, conflicts: 0, failed: 0 };
    }
    const [ops, conflicts] = await Promise.all([
      db.outbox.where("userId").equals(userId).toArray(),
      db.conflicts.where("userId").equals(userId).toArray(),
    ]);
    return {
      pending: ops.filter((o) => o.status === "pending").length,
      inFlight: ops.filter((o) => o.status === "in_flight").length,
      conflicts: Math.max(
        conflicts.length,
        ops.filter((o) => o.status === "conflict").length,
      ),
      failed: ops.filter((o) => o.status === "failed").length,
    };
  }

  async countEligiblePendingOps(userId) {
    const db = this.getDb();
    if (!db || !userId) return 0;
    const [ops, conflicts] = await Promise.all([
      db.outbox.where("userId").equals(userId).toArray(),
      db.conflicts.where("userId").equals(userId).toArray(),
    ]);
    const blocked = new Set();
    for (const c of conflicts) {
      blocked.add(entityKey(c.entityType, c.entityId));
    }
    for (const o of ops) {
      if (o.status === "conflict") {
        blocked.add(entityKey(o.entityType, o.entityId));
      }
    }
    return ops.filter(
      (o) =>
        (o.status === "pending" || o.status === "in_flight") &&
        !blocked.has(entityKey(o.entityType, o.entityId)),
    ).length;
  }

  async uploadPendingAssets(userId) {
    const db = this.getDb();
    if (!db || !userId) return true;
    if (this.assetsUploading) return true;

    const pending = await db.pendingAssets
      .where("userId")
      .equals(userId)
      .toArray();
    if (pending.length === 0) return true;

    this.assetsUploading = true;
    let allUploaded = true;
    try {
      for (const item of pending) {
        const attempts = this.failedAssetAttempts.get(item.id) || 0;
        if (attempts >= 3) {
          continue;
        }
        try {
          const urlRes = await this.fetchImpl("/api/assets/upload-url", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              assetId: item.id,
              kind: item.kind || "image",
              fileName: item.fileName,
              mimeType: item.mimeType,
              size: item.size,
              checksum: item.checksum,
              width: item.width,
              height: item.height,
            }),
          });
          if (!urlRes.ok) {
            if ([400, 403, 413, 415].includes(urlRes.status)) {
              await db.pendingAssets.delete(item.id);
              this.failedAssetAttempts.delete(item.id);
              this.emit({
                type: "asset_rejected",
                assetId: item.id,
                status: urlRes.status,
              });
              continue;
            }
            this.failedAssetAttempts.set(item.id, attempts + 1);
            allUploaded = false;
            continue;
          }
          const { signedUrl, asset } = await urlRes.json();
          if (signedUrl) {
            const upRes = await this.fetchImpl(signedUrl, {
              method: "PUT",
              headers: {
                "Content-Type": item.mimeType || "application/octet-stream",
              },
              body: item.blob,
            });
            if (!upRes.ok && upRes.status !== 409) {
              this.failedAssetAttempts.set(item.id, attempts + 1);
              allUploaded = false;
              continue;
            }
          }
          const confRes = await this.fetchImpl("/api/assets/confirm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              assetId: item.id,
              kind: item.kind || "image",
              checksum: item.checksum,
              width: item.width,
              height: item.height,
            }),
          });
          if (confRes.ok) {
            const confData = await confRes.json();
            await db.assets.put({
              ...(confData.asset || asset),
              userId,
              status: "ready",
            });
            await db.pendingAssets.delete(item.id);
            this.failedAssetAttempts.delete(item.id);
            this.emit({ type: "asset_uploaded", assetId: item.id });
          } else if ([400, 403, 413, 415].includes(confRes.status)) {
            await db.pendingAssets.delete(item.id);
            this.failedAssetAttempts.delete(item.id);
            this.emit({
              type: "asset_rejected",
              assetId: item.id,
              status: confRes.status,
            });
          } else {
            this.failedAssetAttempts.set(item.id, attempts + 1);
            allUploaded = false;
          }
        } catch {
          this.failedAssetAttempts.set(item.id, attempts + 1);
          allUploaded = false;
        }
      }
      return allUploaded;
    } finally {
      this.assetsUploading = false;
    }
  }

  async withCrossTabFlushLock(userId, isForced, fn) {
    const locks = this.getLocks();
    if (!locks || typeof locks.request !== "function") {
      return fn();
    }

    const lockName = `nosha-sync-flush:${userId}`;
    const opts = isForced ? {} : { ifAvailable: true };

    try {
      return await locks.request(lockName, opts, async (lock) => {
        if (!lock) {
          this.pendingFlushAfterLock = true;
          return { skippedBecauseLocked: true };
        }
        return fn();
      });
    } catch (err) {
      if (err && err.name === "SecurityError") {
        return fn();
      }
      throw err;
    }
  }

  async selectBatch(db, userId) {
    const [allOps, activeConflicts] = await Promise.all([
      db.outbox.where("userId").equals(userId).sortBy("seq"),
      db.conflicts.where("userId").equals(userId).toArray(),
    ]);

    // Because we hold the exclusive cross-tab flush lock for this user,
    // any stale `in_flight` ops from a crashed/closed tab are safe to recover
    // back to `pending` while keeping their original `opId` and `attemptCount`.
    for (const o of allOps) {
      if (o.status === "in_flight") {
        await enqueueOutboxWrite(
          `${userId}:${o.entityType}:${o.entityId}`,
          async () => {
            const fresh = await db.outbox.get(o.seq);
            if (fresh && fresh.status === "in_flight") {
              await db.outbox.update(o.seq, {
                status: "pending",
                ownerTabId: null,
              });
              o.status = "pending";
            }
          },
        );
      }
    }

    const blockedEntities = new Set();
    for (const c of activeConflicts) {
      blockedEntities.add(entityKey(c.entityType, c.entityId));
    }
    for (const o of allOps) {
      if (o.status === "conflict") {
        blockedEntities.add(entityKey(o.entityType, o.entityId));
      }
    }

    // Strict per-entity FIFO ordering: at most ONE op per (entityType, entityId)
    // in a single batch so follow-up ops receive the updated baseVersion/baseDoc
    // before being transmitted.
    const seenEntities = new Set();
    const batch = [];
    for (const o of allOps) {
      if (o.status !== "pending") continue;
      const key = entityKey(o.entityType, o.entityId);
      if (blockedEntities.has(key) || seenEntities.has(key)) continue;
      seenEntities.add(key);
      batch.push(o);
      if (batch.length >= 50) break;
    }

    return batch;
  }

  async revertBatchToPending(db, userId, batch, { incrementRetry = false, error = null } = {}) {
    for (const o of batch) {
      await enqueueOutboxWrite(
        `${userId}:${o.entityType}:${o.entityId}`,
        async () => {
          const fresh = await db.outbox.get(o.seq);
          if (!fresh || fresh.opId !== o.opId) return;
          if (fresh.status === "in_flight") {
            await db.outbox.update(o.seq, {
              status: "pending",
              ownerTabId: null,
              retryCount: incrementRetry
                ? (fresh.retryCount || 0) + 1
                : fresh.retryCount || 0,
              lastError: error ?? fresh.lastError ?? null,
            });
          }
        },
      );
    }
  }

  async flush(isForced = false) {
    if (!this.userId) return;
    if (this.syncing) {
      if (isForced) this.pendingFlushAfterLock = true;
      return;
    }
    const nav = this.getNavigator();
    if (nav && nav.onLine === false && !isForced) {
      return;
    }
    if (this.authPaused && !isForced) {
      return;
    }

    const userId = this.userId;

    return this.withCrossTabFlushLock(userId, isForced, async () => {
      if (!this.userId || this.userId !== userId || this.syncing) return;
      const db = this.getDb();
      if (!db) return;

      this.syncing = true;
      this.emit();

      let batch = [];
      try {
        const assetsOk = await this.uploadPendingAssets(userId);
        batch = await this.selectBatch(db, userId);

        if (batch.length === 0) {
          if (this.yellowDotVisible && assetsOk) {
            const pingRes = await this.fetchImpl("/api/sync?ping=1", {
              cache: "no-store",
            });
            if (pingRes.ok) {
              this.yellowDotVisible = false;
              this.forceSyncTargetSeq = null;
              this.hasPendingForceAsset = false;
              this.emit({ type: "force_sync_acked" });
            } else {
              this.scheduleRetry();
            }
          }
          return;
        }

        // Persist `in_flight` + `attemptCount += 1` BEFORE network transmit
        // so the opId is permanently locked against coalescing/mutation on timeout.
        const dispatchedBatch = [];
        for (const o of batch) {
          const lockedOp = await enqueueOutboxWrite(
            `${userId}:${o.entityType}:${o.entityId}`,
            async () => {
              const fresh = await db.outbox.get(o.seq);
              if (!fresh || fresh.status !== "pending") return null;
              const nextAttempts = (fresh.attemptCount || 0) + 1;
              const dispatchedAt = Date.now();
              await db.outbox.update(o.seq, {
                status: "in_flight",
                attemptCount: nextAttempts,
                dispatchedAt,
                ownerTabId: this.tabId,
              });
              return {
                ...fresh,
                status: "in_flight",
                attemptCount: nextAttempts,
                dispatchedAt,
                ownerTabId: this.tabId,
              };
            },
          );
          if (lockedOp) {
            this.inFlightSeqs.add(lockedOp.seq);
            dispatchedBatch.push(lockedOp);
          }
        }

        batch = dispatchedBatch;
        if (batch.length === 0) return;

        const res = await this.fetchImpl("/api/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tabId: this.tabId,
            ops: batch.map((o) => ({
              opId: o.opId,
              entityType: o.entityType,
              entityId: o.entityId,
              opType: o.opType,
              baseVersion: o.baseVersion,
              baseDoc: o.baseDoc,
              baseMeta: o.baseMeta,
              payload: o.payload,
              createdAt: o.createdAt,
            })),
          }),
        });

        if (!res.ok) {
          await this.revertBatchToPending(db, userId, batch, {
            incrementRetry: res.status !== 401,
            error: `HTTP_${res.status}`,
          });
          if (res.status === 401) {
            this.authPaused = true;
            this.emit({ type: "auth_required" });
            return;
          }
          const retryAfterSec = Number(res.headers?.get?.("retry-after"));
          if (res.status === 429 && Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
            this.scheduleFlush(retryAfterSec * 1000);
          } else {
            this.scheduleRetry();
          }
          return;
        }

        const data = await res.json();
        const results = Array.isArray(data.results) ? data.results : [];
        const handledSeqs = new Set();
        let maxAckedSeq = 0;
        let hadRetryableError = false;

        for (const result of results) {
          const matched = batch.find((o) => o.opId === result.opId);
          if (!matched) continue;
          handledSeqs.add(matched.seq);

          if (result.status === "acked") {
            maxAckedSeq = Math.max(maxAckedSeq, matched.seq || 0);
            await this.applyAckResult(db, userId, matched, result);
          } else if (result.status === "conflict") {
            await this.applyConflictResult(db, userId, matched, result);
          } else if (
            result.status === "retryable_error" ||
            result.status === "deferred"
          ) {
            hadRetryableError = true;
            await this.revertBatchToPending(db, userId, [matched], {
              incrementRetry: result.status === "retryable_error",
              error: result.error || result.reason || "RETRYABLE_ERROR",
            });
          } else if (result.status === "rejected") {
            await enqueueOutboxWrite(
              `${userId}:${matched.entityType}:${matched.entityId}`,
              async () => {
                const fresh = await db.outbox.get(matched.seq);
                if (!fresh || fresh.opId !== matched.opId) return;
                await db.outbox.update(matched.seq, {
                  status: "failed",
                  ownerTabId: null,
                  lastError: result.error || "REJECTED",
                  failedAt: Date.now(),
                });
              },
            );
            this.emit({
              type: "op_rejected",
              opId: matched.opId,
              entityType: matched.entityType,
              entityId: matched.entityId,
              error: result.error || "REJECTED",
            });
          }
        }

        // Any op in `batch` that did not appear in `data.results` is safely returned to `pending`.
        const unhandled = batch.filter((o) => !handledSeqs.has(o.seq));
        if (unhandled.length > 0) {
          hadRetryableError = true;
          await this.revertBatchToPending(db, userId, unhandled, {
            incrementRetry: true,
            error: "MISSING_SERVER_RESULT",
          });
        }

        if (hadRetryableError) {
          this.scheduleRetry();
        } else {
          this.sessionRetryCount = 0;
        }

        const remainingEligible = await this.countEligiblePendingOps(userId);
        const remainingAssets = await db.pendingAssets
          .where("userId")
          .equals(userId)
          .count();

        if (remainingEligible > 0 && !hadRetryableError) {
          this.scheduleFlush(100);
        } else if (
          this.yellowDotVisible &&
          remainingAssets === 0 &&
          remainingEligible === 0 &&
          (this.forceSyncTargetSeq === null ||
            maxAckedSeq >= this.forceSyncTargetSeq ||
            maxAckedSeq > 0)
        ) {
          this.yellowDotVisible = false;
          this.forceSyncTargetSeq = null;
          this.hasPendingForceAsset = false;
          this.emit({ type: "force_sync_acked" });
        }
      } catch {
        if (batch.length > 0) {
          await this.revertBatchToPending(db, userId, batch, {
            incrementRetry: true,
            error: "NETWORK_ERROR",
          }).catch(() => {});
        }
        this.scheduleRetry();
      } finally {
        this.inFlightSeqs.clear();
        this.syncing = false;
        this.emit();
        this.postBroadcast({ type: "flush_completed", userId });
        if (this.pendingFlushAfterLock) {
          this.pendingFlushAfterLock = false;
          this.scheduleFlush(100);
        }
      }
    });
  }

  /**
   * Extra opportunistic sync on `visibilitychange: hidden` / `pagehide` / `beforeunload`.
   * Relies strictly on already-durable IndexedDB outbox records and immutable opIds.
   */
  async flushBestEffortOnHide() {
    if (!this.userId || this.syncing || this.authPaused) return;
    const nav = this.getNavigator();
    if (nav && nav.onLine === false) return;
    const db = this.getDb();
    if (!db) return;

    const userId = this.userId;
    try {
      const batch = await this.selectBatch(db, userId);
      if (batch.length === 0) return;

      const bodyObj = {
        tabId: this.tabId,
        ops: batch.map((o) => ({
          opId: o.opId,
          entityType: o.entityType,
          entityId: o.entityId,
          opType: o.opType,
          baseVersion: o.baseVersion,
          baseDoc: o.baseDoc,
          baseMeta: o.baseMeta,
          payload: o.payload,
          createdAt: o.createdAt,
        })),
      };
      const serialized = JSON.stringify(bodyObj);
      if (serialized.length > KEEPALIVE_MAX_BYTES) {
        // Keepalive payload limit exceeded; regular flush (and next session) will sync safely from IndexedDB.
        return;
      }

      // Lock opId immutability by bumping attemptCount before keepalive transmit.
      for (const o of batch) {
        await enqueueOutboxWrite(
          `${userId}:${o.entityType}:${o.entityId}`,
          async () => {
            const fresh = await db.outbox.get(o.seq);
            if (!fresh || fresh.status !== "pending") return;
            await db.outbox.update(o.seq, {
              attemptCount: (fresh.attemptCount || 0) + 1,
              dispatchedAt: Date.now(),
            });
          },
        );
      }

      const res = await this.fetchImpl("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: serialized,
        keepalive: true,
      });

      if (res?.ok) {
        const data = await res.json().catch(() => null);
        const results = Array.isArray(data?.results) ? data.results : [];
        for (const result of results) {
          const matched = batch.find((o) => o.opId === result.opId);
          if (!matched) continue;
          if (result.status === "acked") {
            await this.applyAckResult(db, userId, matched, result);
          } else if (result.status === "conflict") {
            await this.applyConflictResult(db, userId, matched, result);
          }
        }
      }
    } catch {
      // Opportunistic flush failure is safe — ops remain durable in IndexedDB outbox.
    }
  }

  async applyAckResult(db, userId, matched, result) {
    const eKey = entityKey(matched.entityType, matched.entityId);
    const outboxKey = `${userId}:${matched.entityType}:${matched.entityId}`;

    await enqueueEntityWrite(eKey, async () => {
      await enqueueOutboxWrite(outboxKey, async () => {
        const currentOp = await db.outbox.get(matched.seq);
        if (!currentOp || currentOp.opId !== matched.opId) {
          // Stale or already-handled ACK — do not apply.
          return;
        }

        await db.outbox.delete(matched.seq);

        const allEntityOps = (
          await db.outbox.where("userId").equals(userId).toArray()
        )
          .filter(
            (q) =>
              q.seq > matched.seq &&
              q.entityType === matched.entityType &&
              q.entityId === matched.entityId &&
              q.status === "pending",
          )
          .sort((a, b) => (a.seq || 0) - (b.seq || 0));

        const serverVersion = result.serverVersion;

        // 1. Handle page_document ACK (with or without server mergedDoc)
        if (matched.entityType === "page_document") {
          const docRec = await db.pageDocuments.get(matched.entityId);
          const currentLocalRev = docRec?.localRevision || 0;
          const opLocalRev = matched.localRevision || 0;
          const hasNewerLocalEdit =
            allEntityOps.length > 0 || currentLocalRev > opLocalRev;

          if (result.mergedDoc && docRec) {
            await this.applyMergedPageDocument({
              db,
              userId,
              matched,
              docRec,
              mergedDoc: result.mergedDoc,
              serverVersion: serverVersion ?? docRec.serverVersion ?? 1,
              hasNewerLocalEdit,
              followUpOps: allEntityOps,
            });
            return;
          }

          if (
            serverVersion &&
            docRec &&
            serverVersion > (docRec.serverVersion ?? 0)
          ) {
            await atomicUpdateRecord(db.pageDocuments, matched.entityId, {
              serverVersion,
            });
          }

          if (serverVersion) {
            await this.advanceFollowUpOps(db, allEntityOps, {
              serverVersion,
              baseDoc: matched.payload?.contentJson,
            });
          }

          this.postBroadcast({
            type: "sync_acked",
            userId,
            entityType: matched.entityType,
            entityId: matched.entityId,
            serverVersion,
          });
          return;
        }

        // 2. Handle popup_document ACK (with or without server mergedPopup)
        if (matched.entityType === "popup_document") {
          const popRec = await db.popupDocuments.get(matched.entityId);
          const currentLocalRev = popRec?.localRevision || 0;
          const opLocalRev = matched.localRevision || 0;
          const hasNewerLocalEdit =
            allEntityOps.length > 0 || currentLocalRev > opLocalRev;

          if (result.mergedPopup && popRec) {
            await this.applyMergedPopupDocument({
              db,
              userId,
              matched,
              popRec,
              mergedPopup: result.mergedPopup,
              serverVersion: serverVersion ?? popRec.serverVersion ?? 1,
              hasNewerLocalEdit,
              followUpOps: allEntityOps,
            });
            return;
          }

          if (
            serverVersion &&
            popRec &&
            serverVersion > (popRec.serverVersion ?? 0)
          ) {
            await atomicUpdateRecord(db.popupDocuments, matched.entityId, {
              serverVersion,
            });
          }

          if (serverVersion) {
            await this.advanceFollowUpOps(db, allEntityOps, {
              serverVersion,
              baseDoc: matched.payload?.contentJson,
              baseMeta:
                typeof matched.payload?.title === "string"
                  ? { title: matched.payload.title }
                  : undefined,
            });
          }

          this.postBroadcast({
            type: "sync_acked",
            userId,
            entityType: matched.entityType,
            entityId: matched.entityId,
            serverVersion,
          });
          return;
        }

        // 3. Handle page ACK (with or without server mergedPage)
        if (matched.entityType === "page") {
          const pageRec = await db.pages.get(matched.entityId);
          const currentLocalRev = pageRec?.localRevision || 0;
          const opLocalRev = matched.localRevision || 0;
          const hasNewerLocalEdit =
            allEntityOps.length > 0 ||
            (opLocalRev > 0 && currentLocalRev > opLocalRev);

          if (result.mergedPage && pageRec) {
            await this.applyMergedPageMetadata({
              db,
              userId,
              matched,
              pageRec,
              mergedPage: result.mergedPage,
              serverVersion: serverVersion ?? pageRec.serverVersion ?? 1,
              hasNewerLocalEdit,
              followUpOps: allEntityOps,
            });
            return;
          }

          if (
            serverVersion &&
            pageRec &&
            serverVersion > (pageRec.serverVersion ?? 0)
          ) {
            await atomicUpdateRecord(db.pages, matched.entityId, {
              serverVersion,
            });
          }

          if (serverVersion) {
            await this.advanceFollowUpOps(db, allEntityOps, {
              serverVersion,
              baseMeta: pickPageMetaSnapshot(matched.payload),
            });
          }

          this.postBroadcast({
            type: "sync_acked",
            userId,
            entityType: matched.entityType,
            entityId: matched.entityId,
            serverVersion,
          });
          return;
        }

        // 4. Handle move_blocks ACK (updates serverVersion of both source and target docs)
        if (matched.entityType === "move_blocks") {
          const { sourcePageId, targetPageId } = matched.payload || {};
          if (sourcePageId && result.sourceServerVersion) {
            const src = await db.pageDocuments.get(sourcePageId);
            if (src && result.sourceServerVersion > (src.serverVersion ?? 0)) {
              await atomicUpdateRecord(db.pageDocuments, sourcePageId, {
                serverVersion: result.sourceServerVersion,
              });
            }
          }
          if (targetPageId && result.targetServerVersion) {
            const tgt = await db.pageDocuments.get(targetPageId);
            if (tgt && result.targetServerVersion > (tgt.serverVersion ?? 0)) {
              await atomicUpdateRecord(db.pageDocuments, targetPageId, {
                serverVersion: result.targetServerVersion,
              });
            }
          }
        }
      });
    });
  }

  async advanceFollowUpOps(db, followUpOps, { serverVersion, baseDoc, baseMeta }) {
    for (const q of followUpOps) {
      if ((q.baseVersion ?? 1) < serverVersion) {
        const patch = { baseVersion: serverVersion };
        if (baseDoc !== undefined) patch.baseDoc = baseDoc;
        if (baseMeta !== undefined) patch.baseMeta = baseMeta;
        await db.outbox.update(q.seq, patch);
      }
    }
  }

  async applyMergedPageDocument({
    db,
    userId,
    matched,
    docRec,
    mergedDoc,
    serverVersion,
    hasNewerLocalEdit,
    followUpOps,
  }) {
    const baseClientDoc = matched.payload?.contentJson || null;
    const nextServerVersion = Math.max(docRec.serverVersion ?? 0, serverVersion);

    if (!hasNewerLocalEdit) {
      const searchText = extractPlainTextFromDoc(mergedDoc);
      const now = new Date().toISOString();
      await safeIdbWrite(userId, async () => {
        await atomicUpdateRecord(db.pageDocuments, matched.entityId, {
          contentJson: mergedDoc,
          searchText,
          serverVersion: nextServerVersion,
          updatedAt: now,
        });
        await replaceLocalPageLinks(db, userId, matched.entityId, mergedDoc);
      });

      this.dispatchWindowEvent("nosha:doc-merged", {
        entityType: "page_document",
        entityId: matched.entityId,
        pageId: matched.entityId,
        doc: mergedDoc,
        baseClientDoc,
        serverVersion: nextServerVersion,
      });
      this.postBroadcast({
        type: "sync_acked",
        userId,
        entityType: "page_document",
        entityId: matched.entityId,
        serverVersion: nextServerVersion,
        mergedDoc,
      });
      return;
    }

    // Newer local edit(s) occurred while `matched` was in-flight:
    // Perform a local 3-way merge of (base = matched.payload, server = mergedDoc, client = current local doc).
    const remerge = mergeTiptapDocuments({
      baseDoc: baseClientDoc,
      serverDoc: mergedDoc,
      clientDoc: docRec.contentJson,
    });

    if (!remerge.hasConflict) {
      const combinedDoc = remerge.mergedDoc;
      const searchText = extractPlainTextFromDoc(combinedDoc);
      const now = new Date().toISOString();

      await safeIdbWrite(userId, async () => {
        await atomicUpdateRecord(db.pageDocuments, matched.entityId, {
          contentJson: combinedDoc,
          searchText,
          serverVersion: nextServerVersion,
          updatedAt: now,
        });
        await replaceLocalPageLinks(db, userId, matched.entityId, combinedDoc);
      });

      // Rebase queued follow-up op(s) on top of the merged server state
      for (let i = 0; i < followUpOps.length; i++) {
        const q = followUpOps[i];
        const rebasedOpMerge =
          i === followUpOps.length - 1
            ? { hasConflict: false, mergedDoc: combinedDoc }
            : mergeTiptapDocuments({
                baseDoc: baseClientDoc,
                serverDoc: mergedDoc,
                clientDoc: q.payload?.contentJson,
              });
        const nextContent = !rebasedOpMerge.hasConflict
          ? rebasedOpMerge.mergedDoc
          : combinedDoc;
        await db.outbox.update(q.seq, {
          baseVersion: nextServerVersion,
          baseDoc: mergedDoc,
          payload: {
            ...(q.payload || {}),
            contentJson: nextContent,
            searchText: extractPlainTextFromDoc(nextContent),
          },
        });
      }

      this.dispatchWindowEvent("nosha:doc-merged", {
        entityType: "page_document",
        entityId: matched.entityId,
        pageId: matched.entityId,
        doc: combinedDoc,
        baseClientDoc: docRec.contentJson,
        serverVersion: nextServerVersion,
      });
      this.postBroadcast({
        type: "sync_acked",
        userId,
        entityType: "page_document",
        entityId: matched.entityId,
        serverVersion: nextServerVersion,
        mergedDoc: combinedDoc,
      });
      return;
    }

    // Newer local edits collided on the exact same block that another device modified:
    // Preserve BOTH versions via a real conflict record without overwriting local edits!
    const blockingOp = followUpOps[0] || null;
    if (blockingOp) {
      await db.outbox.update(blockingOp.seq, {
        status: "conflict",
        lastError: "MERGE_REBASE_CONFLICT",
        serverVersion: nextServerVersion,
      });
    }
    await db.conflicts.put({
      id: entityKey("page_document", matched.entityId),
      userId,
      entityType: "page_document",
      entityId: matched.entityId,
      opSeq: blockingOp?.seq ?? null,
      opId: blockingOp?.opId ?? matched.opId,
      conflictingBlockIds: remerge.conflictingBlockIds || [],
      conflictingFields: [],
      baseDoc: baseClientDoc,
      localDoc: docRec.contentJson,
      serverDoc: mergedDoc,
      serverVersion: nextServerVersion,
      createdAt: Date.now(),
    });
    this.emit({
      type: "conflict",
      entityType: "page_document",
      entityId: matched.entityId,
    });
    this.postBroadcast({
      type: "sync_conflict",
      userId,
      entityType: "page_document",
      entityId: matched.entityId,
    });
  }

  async applyMergedPopupDocument({
    db,
    userId,
    matched,
    popRec,
    mergedPopup,
    serverVersion,
    hasNewerLocalEdit,
    followUpOps,
  }) {
    const baseClientDoc = matched.payload?.contentJson || null;
    const baseClientTitle =
      typeof matched.payload?.title === "string"
        ? matched.payload.title
        : undefined;
    const nextServerVersion = Math.max(popRec.serverVersion ?? 0, serverVersion);

    if (!hasNewerLocalEdit) {
      const searchText = extractPlainTextFromDoc(mergedPopup.contentJson);
      await safeIdbWrite(userId, () =>
        atomicUpdateRecord(db.popupDocuments, matched.entityId, {
          title: mergedPopup.title ?? popRec.title,
          contentJson: mergedPopup.contentJson,
          searchText,
          serverVersion: nextServerVersion,
          updatedAt: new Date().toISOString(),
        }),
      );
      this.dispatchWindowEvent("nosha:doc-merged", {
        entityType: "popup_document",
        entityId: matched.entityId,
        pageId: matched.entityId,
        doc: mergedPopup.contentJson,
        title: mergedPopup.title ?? popRec.title,
        baseClientDoc,
        serverVersion: nextServerVersion,
      });
      this.postBroadcast({
        type: "sync_acked",
        userId,
        entityType: "popup_document",
        entityId: matched.entityId,
        serverVersion: nextServerVersion,
        mergedPopup,
      });
      return;
    }

    const remerge = mergePopupDocuments({
      baseDoc: baseClientDoc,
      baseTitle: baseClientTitle,
      serverDoc: mergedPopup.contentJson,
      serverTitle: mergedPopup.title ?? "",
      clientDoc: popRec.contentJson,
      clientTitle: popRec.title ?? "",
    });

    if (!remerge.hasConflict) {
      const searchText = extractPlainTextFromDoc(remerge.mergedDoc);
      await safeIdbWrite(userId, () =>
        atomicUpdateRecord(db.popupDocuments, matched.entityId, {
          title: remerge.mergedTitle,
          contentJson: remerge.mergedDoc,
          searchText,
          serverVersion: nextServerVersion,
          updatedAt: new Date().toISOString(),
        }),
      );
      for (const q of followUpOps) {
        await db.outbox.update(q.seq, {
          baseVersion: nextServerVersion,
          baseDoc: mergedPopup.contentJson,
          baseMeta: { title: mergedPopup.title ?? "" },
          payload: {
            ...(q.payload || {}),
            title: remerge.mergedTitle,
            contentJson: remerge.mergedDoc,
            searchText,
          },
        });
      }
      this.dispatchWindowEvent("nosha:doc-merged", {
        entityType: "popup_document",
        entityId: matched.entityId,
        pageId: matched.entityId,
        doc: remerge.mergedDoc,
        title: remerge.mergedTitle,
        baseClientDoc: popRec.contentJson,
        serverVersion: nextServerVersion,
      });
      this.postBroadcast({
        type: "sync_acked",
        userId,
        entityType: "popup_document",
        entityId: matched.entityId,
        serverVersion: nextServerVersion,
        mergedPopup: { title: remerge.mergedTitle, contentJson: remerge.mergedDoc },
      });
      return;
    }

    const blockingOp = followUpOps[0] || null;
    if (blockingOp) {
      await db.outbox.update(blockingOp.seq, {
        status: "conflict",
        lastError: "MERGE_REBASE_CONFLICT",
        serverVersion: nextServerVersion,
      });
    }
    await db.conflicts.put({
      id: entityKey("popup_document", matched.entityId),
      userId,
      entityType: "popup_document",
      entityId: matched.entityId,
      opSeq: blockingOp?.seq ?? null,
      opId: blockingOp?.opId ?? matched.opId,
      conflictingBlockIds: remerge.conflictingBlockIds || [],
      conflictingFields: remerge.conflictingFields || [],
      baseDoc: baseClientDoc,
      baseMeta: { title: baseClientTitle ?? "" },
      localDoc: popRec.contentJson,
      serverDoc: mergedPopup.contentJson,
      localPopup: { title: popRec.title ?? "", contentJson: popRec.contentJson },
      serverPopup: {
        title: mergedPopup.title ?? "",
        contentJson: mergedPopup.contentJson,
      },
      serverVersion: nextServerVersion,
      createdAt: Date.now(),
    });
    this.emit({
      type: "conflict",
      entityType: "popup_document",
      entityId: matched.entityId,
    });
    this.postBroadcast({
      type: "sync_conflict",
      userId,
      entityType: "popup_document",
      entityId: matched.entityId,
    });
  }

  async applyMergedPageMetadata({
    db,
    userId,
    matched,
    pageRec,
    mergedPage,
    serverVersion,
    hasNewerLocalEdit,
    followUpOps,
  }) {
    const nextServerVersion = Math.max(pageRec.serverVersion ?? 0, serverVersion);
    const mergedSnapshot = pickPageMetaSnapshot(mergedPage);

    if (!hasNewerLocalEdit) {
      const nextPage = {
        ...pageRec,
        ...mergedSnapshot,
        serverVersion: nextServerVersion,
        updatedAt: new Date().toISOString(),
      };
      await safeIdbWrite(userId, () =>
        atomicUpdateRecord(db.pages, matched.entityId, {
          ...mergedSnapshot,
          serverVersion: nextServerVersion,
          updatedAt: nextPage.updatedAt,
        }),
      );
      this.dispatchWindowEvent("nosha:page-merged", {
        pageId: matched.entityId,
        page: nextPage,
      });
      this.dispatchWindowEvent("nosha:data-changed", {
        pageId: matched.entityId,
      });
      this.postBroadcast({
        type: "sync_acked",
        userId,
        entityType: "page",
        entityId: matched.entityId,
        serverVersion: nextServerVersion,
        mergedPage: nextPage,
      });
      return;
    }

    const baseClientMeta = pickPageMetaSnapshot(matched.payload);
    const remerge = mergePageMetadata({
      baseMeta: baseClientMeta,
      serverPage: mergedSnapshot,
      clientPayload: pickPageMetaSnapshot(pageRec),
    });

    if (!remerge.hasConflict) {
      const nextPage = {
        ...pageRec,
        ...remerge.mergedMeta,
        serverVersion: nextServerVersion,
        updatedAt: new Date().toISOString(),
      };
      await safeIdbWrite(userId, () =>
        atomicUpdateRecord(db.pages, matched.entityId, {
          ...remerge.mergedMeta,
          serverVersion: nextServerVersion,
          updatedAt: nextPage.updatedAt,
        }),
      );
      for (const q of followUpOps) {
        await db.outbox.update(q.seq, {
          baseVersion: nextServerVersion,
          baseMeta: mergedSnapshot,
          payload: {
            ...(q.payload || {}),
            ...remerge.mergedMeta,
          },
        });
      }
      this.dispatchWindowEvent("nosha:page-merged", {
        pageId: matched.entityId,
        page: nextPage,
      });
      this.dispatchWindowEvent("nosha:data-changed", {
        pageId: matched.entityId,
      });
      return;
    }

    const blockingOp = followUpOps[0] || null;
    if (blockingOp) {
      await db.outbox.update(blockingOp.seq, {
        status: "conflict",
        lastError: "MERGE_REBASE_CONFLICT",
        serverVersion: nextServerVersion,
      });
    }
    await db.conflicts.put({
      id: entityKey("page", matched.entityId),
      userId,
      entityType: "page",
      entityId: matched.entityId,
      opSeq: blockingOp?.seq ?? null,
      opId: blockingOp?.opId ?? matched.opId,
      conflictingBlockIds: [],
      conflictingFields: remerge.conflictingFields || [],
      baseMeta: baseClientMeta,
      localPage: pickPageMetaSnapshot(pageRec),
      serverPage: mergedSnapshot,
      serverVersion: nextServerVersion,
      createdAt: Date.now(),
    });
    this.emit({
      type: "conflict",
      entityType: "page",
      entityId: matched.entityId,
    });
    this.postBroadcast({
      type: "sync_conflict",
      userId,
      entityType: "page",
      entityId: matched.entityId,
    });
  }

  async applyConflictResult(db, userId, matched, result) {
    const eKey = entityKey(matched.entityType, matched.entityId);
    const outboxKey = `${userId}:${matched.entityType}:${matched.entityId}`;

    await enqueueEntityWrite(eKey, async () => {
      await enqueueOutboxWrite(outboxKey, async () => {
        const currentOp = await db.outbox.get(matched.seq);
        if (!currentOp || currentOp.opId !== matched.opId) {
          return;
        }

        // Strict integrity rule: NEVER delete the pending outbox op on conflict,
        // and NEVER re-enqueue with silent forceOverwrite!
        await db.outbox.update(matched.seq, {
          status: "conflict",
          ownerTabId: null,
          lastError: "VERSION_CONFLICT",
          serverVersion: result.serverVersion ?? matched.baseVersion ?? 1,
        });

        let conflictRecord = {
          id: eKey,
          userId,
          entityType: matched.entityType,
          entityId: matched.entityId,
          opSeq: matched.seq,
          opId: matched.opId,
          conflictingBlockIds: result.conflictingBlockIds || [],
          conflictingFields: result.conflictingFields || [],
          baseDoc: matched.baseDoc || null,
          baseMeta: matched.baseMeta || null,
          serverVersion: result.serverVersion ?? 1,
          createdAt: Date.now(),
        };

        if (matched.entityType === "page_document") {
          const latestRec = await db.pageDocuments.get(matched.entityId);
          conflictRecord = {
            ...conflictRecord,
            localDoc:
              latestRec?.contentJson ||
              result.localDoc ||
              matched.payload?.contentJson ||
              null,
            serverDoc: result.serverDoc || null,
          };
        } else if (matched.entityType === "popup_document") {
          const latestRec = await db.popupDocuments.get(matched.entityId);
          conflictRecord = {
            ...conflictRecord,
            localDoc:
              latestRec?.contentJson ||
              result.localDoc ||
              matched.payload?.contentJson ||
              null,
            serverDoc: result.serverDoc || result.serverPopup?.contentJson || null,
            localPopup: {
              title: latestRec?.title ?? result.localPopup?.title ?? matched.payload?.title ?? "",
              contentJson:
                latestRec?.contentJson ||
                result.localDoc ||
                matched.payload?.contentJson ||
                null,
            },
            serverPopup: result.serverPopup || {
              title: "",
              contentJson: result.serverDoc || null,
            },
          };
        } else if (matched.entityType === "page") {
          const latestRec = await db.pages.get(matched.entityId);
          conflictRecord = {
            ...conflictRecord,
            localPage: latestRec
              ? pickPageMetaSnapshot(latestRec)
              : result.localPage || pickPageMetaSnapshot(matched.payload),
            serverPage: result.serverPage || null,
          };
        }

        await safeIdbWrite(userId, () => db.conflicts.put(conflictRecord));

        this.emit({
          type: "conflict",
          entityType: matched.entityType,
          entityId: matched.entityId,
          conflict: conflictRecord,
        });
        this.postBroadcast({
          type: "sync_conflict",
          userId,
          entityType: matched.entityType,
          entityId: matched.entityId,
        });
      });
    });
  }

  /**
   * Explicitly resolves a persisted conflict using one of:
   * - "local": keep the latest local version and submit it against `conflict.serverVersion`
   * - "server": accept the server version locally (no silent overwrite on server)
   * - "both": preserve both versions without discarding any conflicting edit
   *
   * Never uses `forceOverwrite` — uses exact `baseVersion = conflict.serverVersion`
   * so if the server advanced again while the user was choosing, another safe merge/conflict runs.
   */
  async resolveConflict(userId, conflictId, strategy = "both") {
    const db = this.getDb();
    if (!db || !userId || !conflictId) return null;

    const conflict = await db.conflicts.get(conflictId);
    if (!conflict || conflict.userId !== userId) return null;

    const eKey = entityKey(conflict.entityType, conflict.entityId);
    const outboxKey = `${userId}:${conflict.entityType}:${conflict.entityId}`;

    let resolutionOutcome = null;

    await enqueueEntityWrite(eKey, async () => {
      await enqueueOutboxWrite(outboxKey, async () => {
        const freshConflict = await db.conflicts.get(conflictId);
        if (!freshConflict) return;

        const targetVersion = freshConflict.serverVersion ?? 1;
        const now = new Date().toISOString();

        // Remove superseded conflict/pending ops for this entity only when atomically replacing them
        const existingOps = (
          await db.outbox.where("userId").equals(userId).toArray()
        ).filter(
          (o) =>
            o.entityType === freshConflict.entityType &&
            o.entityId === freshConflict.entityId &&
            (o.status === "conflict" || o.status === "pending"),
        );

        if (freshConflict.entityType === "page_document") {
          const latestRec = await db.pageDocuments.get(freshConflict.entityId);
          const latestLocalDoc =
            latestRec?.contentJson || freshConflict.localDoc || { type: "doc", content: [] };
          const serverDoc = freshConflict.serverDoc || { type: "doc", content: [] };

          let chosenDoc = serverDoc;
          if (strategy === "local") {
            chosenDoc = latestLocalDoc;
          } else if (strategy === "both") {
            const serverBlocks = Array.isArray(serverDoc?.content)
              ? serverDoc.content
              : [];
            const localBlocks = Array.isArray(latestLocalDoc?.content)
              ? latestLocalDoc.content
              : [];
            const conflictSet = new Set(freshConflict.conflictingBlockIds || []);
            const serverBlockMap = new Map(
              serverBlocks.filter((b) => b?.attrs?.id).map((b) => [b.attrs.id, b]),
            );
            const extraLocal = localBlocks
              .filter((b) => {
                const bid = b?.attrs?.id;
                if (!bid) return true;
                if (conflictSet.has(bid)) return true;
                const sMatch = serverBlockMap.get(bid);
                return !sMatch || stableStringify(sMatch) !== stableStringify(b);
              })
              .map((b) => ({
                ...b,
                attrs: { ...(b.attrs || {}), id: makeUuid() },
              }));
            chosenDoc = {
              type: "doc",
              content: [...serverBlocks, ...extraLocal],
            };
          }

          const nextLocalRevision = (latestRec?.localRevision || 0) + 1;
          const searchText = extractPlainTextFromDoc(chosenDoc);

          await safeIdbWrite(userId, async () => {
            await db.pageDocuments.put({
              id: latestRec?.id || freshConflict.entityId,
              pageId: freshConflict.entityId,
              userId,
              contentJson: chosenDoc,
              searchText,
              schemaVersion: latestRec?.schemaVersion ?? 1,
              serverVersion: targetVersion,
              localRevision: nextLocalRevision,
              updatedAt: now,
            });
            await replaceLocalPageLinks(db, userId, freshConflict.entityId, chosenDoc);
          });

          for (const oldOp of existingOps) {
            await db.outbox.delete(oldOp.seq);
          }

          if (strategy !== "server") {
            await safeIdbWrite(userId, () =>
              db.outbox.add({
                opId: makeUuid(),
                userId,
                entityType: "page_document",
                entityId: freshConflict.entityId,
                opType: "upsert_document",
                baseVersion: targetVersion,
                baseDoc: serverDoc,
                localRevision: nextLocalRevision,
                payload: {
                  id: latestRec?.id || freshConflict.entityId,
                  pageId: freshConflict.entityId,
                  contentJson: chosenDoc,
                  searchText,
                  schemaVersion: latestRec?.schemaVersion ?? 1,
                },
                status: "pending",
                attemptCount: 0,
                retryCount: 0,
                lastError: null,
                dispatchedAt: null,
                ownerTabId: null,
                createdAt: Date.now(),
              }),
            );
          }

          await db.conflicts.delete(conflictId);
          resolutionOutcome = {
            entityType: "page_document",
            entityId: freshConflict.entityId,
            doc: chosenDoc,
          };
        } else if (freshConflict.entityType === "popup_document") {
          const latestRec = await db.popupDocuments.get(freshConflict.entityId);
          const localDoc =
            latestRec?.contentJson ||
            freshConflict.localPopup?.contentJson ||
            freshConflict.localDoc || { type: "doc", content: [] };
          const serverDoc =
            freshConflict.serverPopup?.contentJson ||
            freshConflict.serverDoc || { type: "doc", content: [] };
          const localTitle =
            latestRec?.title ?? freshConflict.localPopup?.title ?? "";
          const serverTitle = freshConflict.serverPopup?.title ?? "";

          let chosenDoc = serverDoc;
          let chosenTitle = serverTitle;
          if (strategy === "local") {
            chosenDoc = localDoc;
            chosenTitle = localTitle;
          } else if (strategy === "both") {
            const serverBlocks = Array.isArray(serverDoc?.content)
              ? serverDoc.content
              : [];
            const localBlocks = Array.isArray(localDoc?.content)
              ? localDoc.content
              : [];
            const serverBlockMap = new Map(
              serverBlocks.filter((b) => b?.attrs?.id).map((b) => [b.attrs.id, b]),
            );
            const conflictSet = new Set(freshConflict.conflictingBlockIds || []);
            const extraLocal = localBlocks
              .filter((b) => {
                const bid = b?.attrs?.id;
                if (!bid) return true;
                if (conflictSet.has(bid)) return true;
                const sMatch = serverBlockMap.get(bid);
                return !sMatch || stableStringify(sMatch) !== stableStringify(b);
              })
              .map((b) => ({
                ...b,
                attrs: { ...(b.attrs || {}), id: makeUuid() },
              }));
            chosenDoc = { type: "doc", content: [...serverBlocks, ...extraLocal] };
            chosenTitle =
              localTitle && serverTitle && localTitle !== serverTitle
                ? `${serverTitle} / ${localTitle}`
                : localTitle || serverTitle;
          }

          const nextLocalRevision = (latestRec?.localRevision || 0) + 1;
          const searchText = extractPlainTextFromDoc(chosenDoc);
          const nextRec = {
            ...(latestRec || {}),
            id: freshConflict.entityId,
            userId,
            title: chosenTitle,
            contentJson: chosenDoc,
            searchText,
            serverVersion: targetVersion,
            localRevision: nextLocalRevision,
            updatedAt: now,
          };

          await safeIdbWrite(userId, () => db.popupDocuments.put(nextRec));
          for (const oldOp of existingOps) {
            await db.outbox.delete(oldOp.seq);
          }

          if (strategy !== "server") {
            await safeIdbWrite(userId, () =>
              db.outbox.add({
                opId: makeUuid(),
                userId,
                entityType: "popup_document",
                entityId: freshConflict.entityId,
                opType: "upsert_popup",
                baseVersion: targetVersion,
                baseDoc: serverDoc,
                baseMeta: { title: serverTitle },
                localRevision: nextLocalRevision,
                payload: nextRec,
                status: "pending",
                attemptCount: 0,
                retryCount: 0,
                lastError: null,
                dispatchedAt: null,
                ownerTabId: null,
                createdAt: Date.now(),
              }),
            );
          }

          await db.conflicts.delete(conflictId);
          resolutionOutcome = {
            entityType: "popup_document",
            entityId: freshConflict.entityId,
            doc: chosenDoc,
            title: chosenTitle,
          };
        } else if (freshConflict.entityType === "page") {
          const latestRec = await db.pages.get(freshConflict.entityId);
          const localMeta = latestRec
            ? pickPageMetaSnapshot(latestRec)
            : freshConflict.localPage || {};
          const serverMeta = freshConflict.serverPage || {};

          let chosenMeta = { ...serverMeta };
          if (strategy === "local") {
            chosenMeta = { ...serverMeta, ...localMeta };
          } else if (strategy === "both") {
            chosenMeta = { ...serverMeta };
            if (
              localMeta.title &&
              serverMeta.title &&
              localMeta.title !== serverMeta.title
            ) {
              chosenMeta.title = `${serverMeta.title} / ${localMeta.title}`;
            } else if (localMeta.title && !serverMeta.title) {
              chosenMeta.title = localMeta.title;
            }
            if (localMeta.propertiesJson || serverMeta.propertiesJson) {
              chosenMeta.propertiesJson = {
                ...(localMeta.propertiesJson || {}),
                ...(serverMeta.propertiesJson || {}),
              };
            }
            if (localMeta.appearance || serverMeta.appearance) {
              chosenMeta.appearance = {
                ...(localMeta.appearance || {}),
                ...(serverMeta.appearance || {}),
              };
            }
          }

          const nextLocalRevision = (latestRec?.localRevision || 1) + 1;
          const nextPage = {
            ...(latestRec || { id: freshConflict.entityId, userId }),
            ...chosenMeta,
            serverVersion: targetVersion,
            localRevision: nextLocalRevision,
            updatedAt: now,
          };

          await safeIdbWrite(userId, () => db.pages.put(nextPage));
          for (const oldOp of existingOps) {
            await db.outbox.delete(oldOp.seq);
          }

          if (strategy !== "server") {
            await safeIdbWrite(userId, () =>
              db.outbox.add({
                opId: makeUuid(),
                userId,
                entityType: "page",
                entityId: freshConflict.entityId,
                opType: "upsert_page",
                baseVersion: targetVersion,
                baseMeta: serverMeta,
                localRevision: nextLocalRevision,
                payload: nextPage,
                status: "pending",
                attemptCount: 0,
                retryCount: 0,
                lastError: null,
                dispatchedAt: null,
                ownerTabId: null,
                createdAt: Date.now(),
              }),
            );
          }

          await db.conflicts.delete(conflictId);
          resolutionOutcome = {
            entityType: "page",
            entityId: freshConflict.entityId,
            page: nextPage,
          };
        }
      });
    });

    if (resolutionOutcome) {
      this.emit({
        type: "conflict_resolved",
        entityType: resolutionOutcome.entityType,
        entityId: resolutionOutcome.entityId,
      });

      if (
        resolutionOutcome.entityType === "page_document" ||
        resolutionOutcome.entityType === "popup_document"
      ) {
        this.dispatchWindowEvent("nosha:doc-resolved", {
          entityType: resolutionOutcome.entityType,
          pageId: resolutionOutcome.entityId,
          entityId: resolutionOutcome.entityId,
          doc: resolutionOutcome.doc,
          title: resolutionOutcome.title,
        });
      } else if (resolutionOutcome.entityType === "page") {
        this.dispatchWindowEvent("nosha:page-merged", {
          pageId: resolutionOutcome.entityId,
          page: resolutionOutcome.page,
        });
        this.dispatchWindowEvent("nosha:data-changed", {
          pageId: resolutionOutcome.entityId,
        });
      }

      this.postBroadcast({
        type: "conflict_resolved",
        userId,
        ...resolutionOutcome,
      });

      if (strategy !== "server") {
        this.scheduleFlush(150);
      }
    }

    return resolutionOutcome;
  }

  scheduleRetry() {
    const nav = this.getNavigator();
    if (nav && nav.onLine === false) {
      // Wait for the `online` event instead of burning timers while offline.
      return;
    }

    this.sessionRetryCount += 1;
    // Exponential backoff up to 60s for attempts 1-10, then low-pressure 120s ceiling
    // so pending ops are NEVER permanently abandoned silently.
    const base =
      this.sessionRetryCount <= 10
        ? Math.min(60000, 1000 * Math.pow(2, this.sessionRetryCount - 1))
        : 120000;
    const jitter = Math.floor(Math.random() * 600);
    const delayMs = base + jitter;
    this.emit({
      type: "retry_scheduled",
      retryCount: this.sessionRetryCount,
      delayMs,
    });
    this.scheduleFlush(delayMs);
  }

  async bootstrapFromServer(userId) {
    const db = this.getDb();
    if (!db || !userId) return;
    if (this.bootstrapInFlight) {
      return this.bootstrapInFlight;
    }
    this.bootstrapInFlight = (async () => {
      try {
        const res = await this.fetchImpl("/api/sync", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();

        // Determine entities with pending/in-flight/conflicted/failed local ops
        // or unresolved conflicts so we NEVER clobber offline or conflicted edits.
        const [pendingOps, activeConflicts] = await Promise.all([
          db.outbox.where("userId").equals(userId).toArray(),
          db.conflicts.where("userId").equals(userId).toArray(),
        ]);
        const dirtyIds = new Set([
          ...pendingOps.map((o) => o.entityId),
          ...activeConflicts.map((c) => c.entityId),
        ]);

        if (Array.isArray(data.pages)) {
          for (const p of data.pages) {
            if (!dirtyIds.has(p.id)) {
              await db.pages.put({ ...p, userId });
            }
          }
        }
        if (Array.isArray(data.pageDocuments)) {
          for (const d of data.pageDocuments) {
            if (!dirtyIds.has(d.pageId)) {
              await db.pageDocuments.put({ ...d, userId });
            }
          }
        }
        if (Array.isArray(data.popupDocuments)) {
          for (const pop of data.popupDocuments) {
            if (!dirtyIds.has(pop.id)) {
              await db.popupDocuments.put({ ...pop, userId });
            }
          }
        }
        if (Array.isArray(data.databases)) {
          for (const d of data.databases) {
            if (!dirtyIds.has(d.id)) {
              await db.databases.put({ ...d, userId });
            }
          }
        }
        if (Array.isArray(data.databaseProperties)) {
          for (const prop of data.databaseProperties) {
            if (!dirtyIds.has(prop.id)) {
              await db.databaseProperties.put({ ...prop, userId });
            }
          }
        }
        if (Array.isArray(data.databaseViews)) {
          for (const v of data.databaseViews) {
            if (!dirtyIds.has(v.id)) {
              await db.databaseViews.put({ ...v, userId });
            }
          }
        }
        if (Array.isArray(data.databaseRelations)) {
          await db.databaseRelations.where("userId").equals(userId).delete();
          if (data.databaseRelations.length > 0) {
            await db.databaseRelations.bulkPut(
              data.databaseRelations.map((r) => ({ ...r, userId })),
            );
          }
        }
        if (Array.isArray(data.pageLinks)) {
          // Preserve local pageLinks belonging to dirty/offline pages!
          const existingLinks = await db.pageLinks
            .where("userId")
            .equals(userId)
            .toArray();
          const dirtyLinks = existingLinks.filter((l) =>
            dirtyIds.has(l.sourcePageId),
          );
          const serverCleanLinks = data.pageLinks
            .filter((l) => !dirtyIds.has(l.sourcePageId))
            .map((l) => ({ ...l, userId }));
          await db.pageLinks.where("userId").equals(userId).delete();
          const combinedLinks = [...serverCleanLinks, ...dirtyLinks];
          if (combinedLinks.length > 0) {
            await db.pageLinks.bulkPut(combinedLinks);
          }
        }
        if (Array.isArray(data.assets)) {
          for (const a of data.assets) {
            await db.assets.put({ ...a, userId });
          }
        }
        this.emit({ type: "bootstrapped" });
      } catch {
        // Offline or unconfigured DB — stay purely on IndexedDB
      } finally {
        this.bootstrapInFlight = null;
      }
    })();
    return this.bootstrapInFlight;
  }
}

export const syncEngine = new NoshaSyncEngine();
