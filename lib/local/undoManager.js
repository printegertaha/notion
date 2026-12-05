"use client";

import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { safeIdbWrite } from "@/lib/local/vault.js";
import { extractPlainTextFromDoc, extractPageLinksFromDoc } from "@/lib/sync/mergeDocuments.js";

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
}

async function applySnapshotState(userId, kind, entityId, stateSnapshot) {
  const db = getLocalDb();
  if (!db || !userId) return;

  if (kind === "page_document") {
    const existing = await db.pageDocuments.get(entityId);
    const baseVersion = existing?.serverVersion ?? 1;
    const searchText = extractPlainTextFromDoc(stateSnapshot);
    await db.pageDocuments.put({
      id: existing?.id || entityId,
      pageId: entityId,
      userId,
      contentJson: stateSnapshot,
      searchText,
      schemaVersion: existing?.schemaVersion ?? 1,
      serverVersion: baseVersion,
      updatedAt: new Date().toISOString(),
    });
    const links = extractPageLinksFromDoc(stateSnapshot);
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
    await syncEngine.enqueueOp(userId, {
      entityType: "page_document",
      entityId,
      opType: "upsert_document",
      baseVersion,
      payload: {
        pageId: entityId,
        contentJson: stateSnapshot,
        searchText,
        links,
      },
    });
  } else if (kind === "popup_document") {
    const existing = await db.popupDocuments.get(entityId);
    if (!existing) return;
    const baseVersion = existing.serverVersion ?? 1;
    const searchText = extractPlainTextFromDoc(stateSnapshot.contentJson || stateSnapshot);
    const updated = {
      ...existing,
      title: stateSnapshot.title ?? existing.title,
      contentJson: stateSnapshot.contentJson || stateSnapshot,
      searchText,
      updatedAt: new Date().toISOString(),
    };
    await db.popupDocuments.put(updated);
    await syncEngine.enqueueOp(userId, {
      entityType: "popup_document",
      entityId,
      opType: "upsert_popup",
      baseVersion,
      payload: updated,
    });
  } else if (kind === "page_meta" || kind === "database_record") {
    const existing = await db.pages.get(entityId);
    if (!existing) return;
    const updated = {
      ...existing,
      ...stateSnapshot,
      updatedAt: new Date().toISOString(),
    };
    await db.pages.put(updated);
    await syncEngine.enqueueOp(userId, {
      entityType: "page",
      entityId,
      opType: "upsert_page",
      baseVersion: existing.serverVersion ?? 1,
      payload: updated,
    });
  }
}

export async function performUndo(userId) {
  if (!userId) return false;
  const stackRec = await getUserStack(userId);
  if (!stackRec.undoStack.length) return false;

  const undoStack = [...stackRec.undoStack];
  const entry = undoStack.pop();
  const redoStack = [...stackRec.redoStack, entry];

  await saveUserStack(userId, { ...stackRec, undoStack, redoStack });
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
  const stackRec = await getUserStack(userId);
  if (!stackRec.redoStack.length) return false;

  const redoStack = [...stackRec.redoStack];
  const entry = redoStack.pop();
  const undoStack = [...stackRec.undoStack, entry];

  await saveUserStack(userId, { ...stackRec, undoStack, redoStack });
  await applySnapshotState(userId, entry.kind, entry.entityId, entry.after);
  notifyUndoApplied({
    direction: "redo",
    kind: entry.kind,
    entityId: entry.entityId,
    state: entry.after,
  });
  return true;
}
