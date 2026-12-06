"use client";

import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { safeIdbWrite } from "@/lib/local/vault.js";
import {
  enqueueEntityWrite,
  enqueueUndoWrite,
} from "@/lib/local/writeQueue.js";
import {
  extractPlainTextFromDoc,
  extractPageLinksFromDoc,
  pickPageMetaSnapshot,
} from "@/lib/sync/mergeDocuments.js";

const MAX_UNDO_ENTRIES = 100;
const TEXT_COALESCE_WINDOW_MS = 800;

const undoListeners = new Set();

export function subscribeUndoEvents(fn) {
  undoListeners.add(fn);
  return () => undoListeners.delete(fn);
}

function notifyUndoApplied(payload) {
  for (const fn of undoListeners) {
    try {
      fn(payload);
    } catch {
      // ignore
    }
  }
}

async function getUserStack(userId) {
  const db = getLocalDb();
  if (!db || !userId) return { id: userId, userId, undoStack: [], redoStack: [], updatedAt: Date.now() };
  const existing = await db.undoStacks.get(userId);
  if (existing) return existing;
  return { id: userId, userId, undoStack: [], redoStack: [], updatedAt: Date.now() };
}

async function saveUserStack(userId, record) {
  const db = getLocalDb();
  if (!db || !userId) return;
  await safeIdbWrite(userId, () =>
    db.undoStacks.put({
      ...record,
      id: userId,
      userId,
      updatedAt: Date.now(),
    }),
  );
}

/**
 * Records an undoable change in IndexedDB.
 * Survives Ctrl+S Server ACK and page reloads.
 *
 * entry shape:
 * {
 *   kind: 'page_document' | 'popup_document' | 'page_meta' | 'database_record',
 *   entityId: string,
 *   groupKey?: string,
 *   before: any,
 *   after: any,
 *   timestamp?: number
 * }
 */
export async function pushUndoEntry(userId, entry) {
  if (!userId || !entry) return;
  return enqueueUndoWrite(userId, async () => {
    const now = entry.timestamp || Date.now();
    const stackRec = await getUserStack(userId);
    const undoStack = [...stackRec.undoStack];
    const last = undoStack[undoStack.length - 1];

    // Logical grouping for consecutive text typing bursts
    if (
      last &&
      entry.groupKey &&
      last.groupKey === entry.groupKey &&
      last.kind === entry.kind &&
      last.entityId === entry.entityId &&
      now - last.timestamp < TEXT_COALESCE_WINDOW_MS
    ) {
      undoStack[undoStack.length - 1] = {
        ...last,
        after: entry.after,
        timestamp: now,
      };
    } else {
      undoStack.push({
        ...entry,
        timestamp: now,
      });
      if (undoStack.length > MAX_UNDO_ENTRIES) {
        undoStack.shift();
      }
    }

    await saveUserStack(userId, {
      ...stackRec,
      undoStack,
      redoStack: [],
    });
  });
}

async function applySnapshotState(userId, kind, entityId, stateSnapshot) {
  const db = getLocalDb();
  if (!db || !userId) return;

  if (kind === "page_document") {
    await enqueueEntityWrite(`page_document:${entityId}`, async () => {
      const existing = await db.pageDocuments.get(entityId);
      const baseVersion = existing?.serverVersion ?? 1;
      const nextLocalRevision = (existing?.localRevision || 0) + 1;
      const searchText = extractPlainTextFromDoc(stateSnapshot);
      const links = extractPageLinksFromDoc(stateSnapshot);
      const now = new Date().toISOString();

      await safeIdbWrite(userId, async () => {
        const writeAll = async () => {
          await db.pageDocuments.put({
            id: existing?.id || entityId,
            pageId: entityId,
            userId,
            contentJson: stateSnapshot,
            searchText,
            schemaVersion: existing?.schemaVersion ?? 1,
            serverVersion: baseVersion,
            localRevision: nextLocalRevision,
            updatedAt: now,
          });
          await db.pageLinks.where("sourcePageId").equals(entityId).delete();
          if (links.length > 0) {
            await db.pageLinks.bulkPut(
              links.map((l) => ({
                id: `${entityId}:${l.sourceBlockId}:${l.targetPageId}:${l.linkType}`,
                userId,
                sourcePageId: entityId,
                ...l,
              })),
            );
          }
        };
        if (typeof db.transaction === "function") {
          await db.transaction("rw", db.pageDocuments, db.pageLinks, writeAll);
        } else {
          await writeAll();
        }
      });

      await syncEngine.enqueueOp(userId, {
        entityType: "page_document",
        entityId,
        opType: "upsert_document",
        baseVersion,
        baseDoc: existing?.contentJson || null,
        localRevision: nextLocalRevision,
        payload: {
          id: existing?.id || entityId,
          pageId: entityId,
          contentJson: stateSnapshot,
          searchText,
          schemaVersion: existing?.schemaVersion ?? 1,
        },
      });
      syncEngine.broadcastLocalUpdate?.({
        userId,
        entityType: "page_document",
        entityId,
        localRevision: nextLocalRevision,
      });
    });
  } else if (kind === "popup_document") {
    await enqueueEntityWrite(`popup_document:${entityId}`, async () => {
      const existing = await db.popupDocuments.get(entityId);
      if (!existing) return;
      const baseVersion = existing.serverVersion ?? 1;
      const nextLocalRevision = (existing.localRevision || 0) + 1;
      const nextContent = stateSnapshot.contentJson || stateSnapshot;
      const searchText = extractPlainTextFromDoc(nextContent);
      const updated = {
        ...existing,
        title: stateSnapshot.title ?? existing.title,
        contentJson: nextContent,
        searchText,
        localRevision: nextLocalRevision,
        updatedAt: new Date().toISOString(),
      };
      await safeIdbWrite(userId, () => db.popupDocuments.put(updated));
      await syncEngine.enqueueOp(userId, {
        entityType: "popup_document",
        entityId,
        opType: "upsert_popup",
        baseVersion,
        baseDoc: existing.contentJson || null,
        baseMeta: { title: existing.title || "" },
        localRevision: nextLocalRevision,
        payload: updated,
      });
      syncEngine.broadcastLocalUpdate?.({
        userId,
        entityType: "popup_document",
        entityId,
        localRevision: nextLocalRevision,
      });
    });
  } else if (kind === "page_meta" || kind === "database_record") {
    await enqueueEntityWrite(`page:${entityId}`, async () => {
      const existing = await db.pages.get(entityId);
      if (!existing) return;
      const nextLocalRevision = (existing.localRevision || 1) + 1;
      const updated = {
        ...existing,
        ...stateSnapshot,
        localRevision: nextLocalRevision,
        updatedAt: new Date().toISOString(),
      };
      await safeIdbWrite(userId, () => db.pages.put(updated));
      await syncEngine.enqueueOp(userId, {
        entityType: "page",
        entityId,
        opType: "upsert_page",
        baseVersion: existing.serverVersion ?? 1,
        baseMeta: pickPageMetaSnapshot(existing),
        localRevision: nextLocalRevision,
        payload: updated,
      });
      syncEngine.broadcastLocalUpdate?.({
        userId,
        entityType: "page",
        entityId,
        localRevision: nextLocalRevision,
      });
    });
  }
}

export async function performUndo(userId) {
  if (!userId) return false;
  const entry = await enqueueUndoWrite(userId, async () => {
    const stackRec = await getUserStack(userId);
    if (!stackRec.undoStack.length) return null;

    const undoStack = [...stackRec.undoStack];
    const popped = undoStack.pop();
    const redoStack = [...stackRec.redoStack, popped];

    await saveUserStack(userId, { ...stackRec, undoStack, redoStack });
    return popped;
  });
  if (!entry) return false;

  await applySnapshotState(userId, entry.kind, entry.entityId, entry.before);
  notifyUndoApplied({
    direction: "undo",
    kind: entry.kind,
    entityId: entry.entityId,
    state: entry.before,
  });
  return true;
}

export async function performRedo(userId) {
  if (!userId) return false;
  const entry = await enqueueUndoWrite(userId, async () => {
    const stackRec = await getUserStack(userId);
    if (!stackRec.redoStack.length) return null;

    const redoStack = [...stackRec.redoStack];
    const popped = redoStack.pop();
    const undoStack = [...stackRec.undoStack, popped];

    await saveUserStack(userId, { ...stackRec, undoStack, redoStack });
    return popped;
  });
  if (!entry) return false;

  await applySnapshotState(userId, entry.kind, entry.entityId, entry.after);
  notifyUndoApplied({
    direction: "redo",
    kind: entry.kind,
    entityId: entry.entityId,
    state: entry.after,
  });
  return true;
}
