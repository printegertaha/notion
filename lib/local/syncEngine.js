"use client";

import { getLocalDb } from "@/lib/local/db.js";
import { safeIdbWrite } from "@/lib/local/vault.js";

const TAB_ID =
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const MAX_RETRIES_PER_SESSION = 15;
const COALESCABLE_OP_TYPES = new Set([
  "upsert_document",
  "upsert_popup",
  "upsert_page",
]);

class NoshaSyncEngine {
  constructor() {
    this.userId = null;
    this.startedUserId = null;
    this.syncing = false;
    this.assetsUploading = false;
    this.bootstrapInFlight = null;
    this.failedAssetAttempts = new Map();
    this.retryTimer = null;
    this.sessionRetryCount = 0;
    this.forceSyncTargetSeq = null;
    this.hasPendingForceAsset = false;
    this.yellowDotVisible = false;
    this.inFlightSeqs = new Set();
    this.listeners = new Set();
    this.initializedListeners = false;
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

  start(userId, { force = false } = {}) {
    if (!userId) return;
    if (!force && this.startedUserId === userId) {
      return;
    }
    this.userId = userId;
    this.startedUserId = userId;
    this.sessionRetryCount = 0;
    if (!this.initializedListeners && typeof window !== "undefined") {
      this.initializedListeners = true;
      window.addEventListener("online", () => {
        this.sessionRetryCount = 0;
        this.failedAssetAttempts.clear();
        this.flush();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
          this.flush();
        }
      });
    }
    const db = getLocalDb();
    if (db) {
      db.conflicts.where("userId").equals(userId).delete().catch(() => {});
    }
    this.bootstrapFromServer(userId).then(() => this.flush());
  }

  stop() {
    this.userId = null;
    this.startedUserId = null;
    this.bootstrapInFlight = null;
    this.failedAssetAttempts.clear();
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  async enqueueOp(userId, op) {
    const db = getLocalDb();
    if (!db || !userId) return null;

    const debounceMs =
      op.opType === "upsert_document" || op.opType === "upsert_popup" ? 600 : 150;

    if (COALESCABLE_OP_TYPES.has(op.opType) && !op.payload?.forceOverwrite) {
      const pending = await db.outbox.where("userId").equals(userId).toArray();
      const existing = pending.find(
        (o) =>
          o.entityType === op.entityType &&
          o.entityId === op.entityId &&
          o.opType === op.opType &&
          o.status === "pending" &&
          !this.inFlightSeqs.has(o.seq),
      );
      if (existing) {
        const nextOpId = op.opId || crypto.randomUUID();
        const nextPayload = op.payload || {};
        const nextCreatedAt = Date.now();
        await safeIdbWrite(userId, () =>
          db.outbox.update(existing.seq, {
            opId: nextOpId,
            payload: nextPayload,
            createdAt: nextCreatedAt,
          }),
        );
        if (this.yellowDotVisible && this.forceSyncTargetSeq !== null) {
          this.forceSyncTargetSeq = Math.max(this.forceSyncTargetSeq, existing.seq);
          this.emit();
        }
        this.scheduleFlush(debounceMs);
        return {
          ...existing,
          opId: nextOpId,
          payload: nextPayload,
          createdAt: nextCreatedAt,
        };
      }
    }

    const opRecord = {
      opId: op.opId || crypto.randomUUID(),
      userId,
      entityType: op.entityType,
      entityId: op.entityId,
      opType: op.opType,
      baseVersion: op.baseVersion ?? 1,
      baseDoc: op.baseDoc ?? undefined,
      payload: op.payload || {},
      status: "pending",
      retryCount: 0,
      createdAt: Date.now(),
    };

    const seq = await safeIdbWrite(userId, () => db.outbox.add(opRecord));

    // Argon #5: If user adds edits while Ctrl+S force sync is still awaiting ACK,
    // advance forceSyncTargetSeq so the yellow dot never disappears prematurely.
    if (this.yellowDotVisible && this.forceSyncTargetSeq !== null) {
      this.forceSyncTargetSeq = Math.max(this.forceSyncTargetSeq, seq);
      this.emit();
    }

    this.scheduleFlush(debounceMs);
    return { ...opRecord, seq };
  }

  /**
   * Triggered ONLY by Ctrl+S. Shows yellow dot until Server ACKs latest revision
   * (and any pending assets needed for the workspace).
   */
  async requestForceSync(userId) {
    const db = getLocalDb();
    if (!db || !userId) return;

    const ops = await db.outbox.where("userId").equals(userId).toArray();
    const maxSeq = ops.reduce((max, o) => Math.max(max, o.seq || 0), 0);
    const pendingAssetsCount = await db.pendingAssets
      .where("userId")
      .equals(userId)
      .count();

    this.forceSyncTargetSeq = maxSeq;
    this.hasPendingForceAsset = pendingAssetsCount > 0;
    this.yellowDotVisible = true;
    this.sessionRetryCount = 0;
    this.emit({ type: "force_sync_started" });

    // Best-effort Background Sync registration as progressive enhancement
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.ready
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
    if (typeof window === "undefined") return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.flush();
    }, delayMs);
  }

  async uploadPendingAssets(userId) {
    const db = getLocalDb();
    if (!db || !userId) return true;
    if (this.assetsUploading) return true;

    const pending = await db.pendingAssets.where("userId").equals(userId).toArray();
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
          const urlRes = await fetch("/api/assets/upload-url", {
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
              this.emit({ type: "asset_rejected", assetId: item.id, status: urlRes.status });
              continue;
            }
            this.failedAssetAttempts.set(item.id, attempts + 1);
            allUploaded = false;
            continue;
          }
          const { signedUrl, asset } = await urlRes.json();
          if (signedUrl) {
            const upRes = await fetch(signedUrl, {
              method: "PUT",
              headers: {
                "Content-Type": item.mimeType || "application/octet-stream",
              },
              body: item.blob,
            });
            // 409 means the object already exists in storage — proceed to confirm
            if (!upRes.ok && upRes.status !== 409) {
              this.failedAssetAttempts.set(item.id, attempts + 1);
              allUploaded = false;
              continue;
            }
          }
          const confRes = await fetch("/api/assets/confirm", {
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
            await db.assets.put({ ...(confData.asset || asset), userId, status: "ready" });
            await db.pendingAssets.delete(item.id);
            this.failedAssetAttempts.delete(item.id);
            this.emit({ type: "asset_uploaded", assetId: item.id });
          } else if ([400, 403, 413, 415].includes(confRes.status)) {
            await db.pendingAssets.delete(item.id);
            this.failedAssetAttempts.delete(item.id);
            this.emit({ type: "asset_rejected", assetId: item.id, status: confRes.status });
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

  async flush(isForced = false) {
    if (!this.userId || this.syncing) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false && !isForced) {
      return;
    }

    const db = getLocalDb();
    if (!db) return;

    const userId = this.userId;
    this.syncing = true;
    this.emit();

    try {
      const assetsOk = await this.uploadPendingAssets(userId);
      const ops = await db.outbox
        .where("userId")
        .equals(userId)
        .sortBy("seq");

      if (ops.length === 0) {
        if (this.yellowDotVisible && assetsOk) {
          // Verify actual server reachability before clearing Ctrl+S dot
          const pingRes = await fetch("/api/sync?ping=1", { cache: "no-store" });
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

      const batch = ops.slice(0, 50);
      for (const o of batch) {
        this.inFlightSeqs.add(o.seq);
      }
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tabId: TAB_ID,
          ops: batch.map((o) => ({
            opId: o.opId,
            entityType: o.entityType,
            entityId: o.entityId,
            opType: o.opType,
            baseVersion: o.baseVersion,
            baseDoc: o.baseDoc,
            payload: o.payload,
            createdAt: o.createdAt,
          })),
        }),
      });

      if (!res.ok) {
        if (res.status === 401) {
          // Session expired/signed out — pause retry loop until user signs back in
          return;
        }
        this.scheduleRetry();
        return;
      }

      const data = await res.json();
      const results = Array.isArray(data.results) ? data.results : [];
      let maxAckedSeq = 0;

      for (const result of results) {
        const matched = batch.find((o) => o.opId === result.opId);
        if (!matched) continue;

        if (result.status === "acked") {
          maxAckedSeq = Math.max(maxAckedSeq, matched.seq || 0);
          await db.outbox.delete(matched.seq);

          // Update serverVersion locally WITHOUT calling editor.setContent()
          if (result.serverVersion) {
            if (matched.entityType === "page_document") {
              const docRec = await db.pageDocuments.get(matched.entityId);
              if (docRec) {
                await db.pageDocuments.put({
                  ...docRec,
                  serverVersion: result.serverVersion,
                });
              }
            } else if (matched.entityType === "popup_document") {
              const popRec = await db.popupDocuments.get(matched.entityId);
              if (popRec) {
                await db.popupDocuments.put({
                  ...popRec,
                  serverVersion: result.serverVersion,
                });
              }
            } else if (matched.entityType === "page") {
              const pageRec = await db.pages.get(matched.entityId);
              if (pageRec) {
                await db.pages.put({
                  ...pageRec,
                  serverVersion: result.serverVersion,
                });
              }
            }

            // Advance baseVersion/baseDoc on queued follow-up ops for the same entity
            // typed while this op was in-flight so they never self-conflict.
            const queued = await db.outbox.where("userId").equals(userId).toArray();
            for (const q of queued) {
              if (
                q.seq !== matched.seq &&
                q.entityType === matched.entityType &&
                q.entityId === matched.entityId &&
                (q.baseVersion ?? 1) < result.serverVersion
              ) {
                const patch = { baseVersion: result.serverVersion };
                if (matched.payload?.contentJson) {
                  patch.baseDoc = matched.payload.contentJson;
                }
                await db.outbox.update(q.seq, patch);
              }
            }
          }
        } else if (result.status === "rejected") {
          await db.outbox.delete(matched.seq);
          this.emit({
            type: "op_rejected",
            opId: matched.opId,
            entityId: matched.entityId,
            error: result.error || "REJECTED",
          });
        } else if (result.status === "conflict") {
          await db.outbox.delete(matched.seq);
          await db.conflicts
            .delete(`${matched.entityType}:${matched.entityId}`)
            .catch(() => {});

          // Silently prefer the local version in the background without blocking UI
          if (!matched.payload?.forceOverwrite) {
            const localDoc =
              result.localDoc || matched.payload?.contentJson || null;
            const nextBaseVersion = result.serverVersion ?? 1;

            if (matched.entityType === "page_document") {
              const docRec = await db.pageDocuments.get(matched.entityId);
              if (docRec) {
                await db.pageDocuments.put({
                  ...docRec,
                  serverVersion: nextBaseVersion,
                });
              }
            } else if (matched.entityType === "popup_document") {
              const popRec = await db.popupDocuments.get(matched.entityId);
              if (popRec) {
                await db.popupDocuments.put({
                  ...popRec,
                  serverVersion: nextBaseVersion,
                });
              }
            }

            if (localDoc) {
              await this.enqueueOp(userId, {
                entityType: matched.entityType,
                entityId: matched.entityId,
                opType: matched.opType,
                baseVersion: nextBaseVersion,
                payload: {
                  ...(matched.payload || {}),
                  contentJson: localDoc,
                  forceOverwrite: true,
                },
              });
            }
          }
        }
      }

      this.sessionRetryCount = 0;

      const remainingOps = await db.outbox.where("userId").equals(userId).toArray();
      const remainingAssets = await db.pendingAssets
        .where("userId")
        .equals(userId)
        .count();

      if (remainingOps.length > 0) {
        this.scheduleFlush(100);
      } else if (
        this.yellowDotVisible &&
        remainingAssets === 0 &&
        (this.forceSyncTargetSeq === null || maxAckedSeq >= this.forceSyncTargetSeq)
      ) {
        this.yellowDotVisible = false;
        this.forceSyncTargetSeq = null;
        this.hasPendingForceAsset = false;
        this.emit({ type: "force_sync_acked" });
      }
    } catch {
      this.scheduleRetry();
    } finally {
      this.inFlightSeqs.clear();
      this.syncing = false;
      this.emit();
    }
  }

  scheduleRetry() {
    if (this.sessionRetryCount >= MAX_RETRIES_PER_SESSION) {
      return;
    }
    this.sessionRetryCount += 1;
    const base = Math.min(60000, 1000 * Math.pow(2, this.sessionRetryCount - 1));
    const jitter = Math.floor(Math.random() * 600);
    this.scheduleFlush(base + jitter);
  }

  async bootstrapFromServer(userId) {
    const db = getLocalDb();
    if (!db || !userId) return;
    if (this.bootstrapInFlight) {
      return this.bootstrapInFlight;
    }
    this.bootstrapInFlight = (async () => {
      try {
        const res = await fetch("/api/sync", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();

      // Determine entities with pending local operations so we never clobber offline edits
      const pendingOps = await db.outbox.where("userId").equals(userId).toArray();
      const dirtyIds = new Set(pendingOps.map((o) => o.entityId));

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
        await db.pageLinks.where("userId").equals(userId).delete();
        if (data.pageLinks.length > 0) {
          await db.pageLinks.bulkPut(data.pageLinks.map((l) => ({ ...l, userId })));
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
