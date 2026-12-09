"use client";

import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { safeIdbWrite } from "@/lib/local/vault.js";
import { collectDescendantPopups } from "@/lib/editor/popupHelpers.js";
import { removeBlockIdsFromDoc } from "@/lib/editor/blockTree.js";
import { collectPopupIdsWithinBlockIds } from "@/lib/editor/popupProtection.js";
import { extractPlainTextFromDoc } from "@/lib/sync/mergeDocuments.js";

// Tracks popup IDs explicitly deleted by the user from inside the Info Popup UI
// so the rescue-to-Toggle guard never resurrects a manually deleted popup.
const manuallyDeletedPopupIds = new Set();

export function markPopupManuallyDeleted(popupId) {
  if (popupId) manuallyDeletedPopupIds.add(popupId);
}

export function isPopupManuallyDeleted(popupId) {
  return Boolean(popupId && manuallyDeletedPopupIds.has(popupId));
}

export function consumeManuallyDeletedPopups() {
  const list = Array.from(manuallyDeletedPopupIds);
  manuallyDeletedPopupIds.clear();
  return list;
}

function emitPopupDeletionEvents(deletedIds, sourceDocumentId = null) {
  if (typeof window === "undefined" || !deletedIds.length) return;
  window.dispatchEvent(
    new CustomEvent("nosha:popups-deleted", {
      detail: { popupIds: deletedIds },
    }),
  );
  window.dispatchEvent(
    new CustomEvent("nosha:popups-changed", {
      detail: { documentId: sourceDocumentId },
    }),
  );
}

function emitPopupsChangedEvent(sourceDocumentId = null) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("nosha:popups-changed", {
      detail: { documentId: sourceDocumentId },
    }),
  );
}

/**
 * Info Popup Protection Rule #1:
 * Automatic orphan deletion is PERMANENTLY DISABLED!
 * Whenever a parent block with an Info Popup is deleted, `NoshaEditor` converts
 * the popup into a `toggle` (`ⓘ Title`) at the end of the document via `popupProtection.js`
 * inside the same atomic Undo/Persistence transaction.
 */
export async function pruneOrphanedPopupsForDocument() {
  return [];
}

/**
 * Applies a structured set of popup mutations (`removedPopups`, `createdPopups`, `updatedPopups`)
 * to IndexedDB, SyncEngine outbox, and UI listeners cleanly.
 */
export async function commitPopupEffectsLocal(
  userId,
  popupEffects,
  { sourceDocumentId = null } = {},
) {
  if (!userId || !popupEffects) return;
  const db = getLocalDb();
  const removed = Array.isArray(popupEffects.removedPopups)
    ? popupEffects.removedPopups
    : [];
  const created = Array.isArray(popupEffects.createdPopups)
    ? popupEffects.createdPopups
    : [];
  const updated = Array.isArray(popupEffects.updatedPopups)
    ? popupEffects.updatedPopups
    : [];

  if (!removed.length && !created.length && !updated.length) return;

  const removedIds = removed.map((p) => p?.id).filter(Boolean);

  if (db) {
    await safeIdbWrite(userId, async () => {
      if (removedIds.length > 0) {
        await db.popupDocuments.bulkDelete(removedIds);
      }
      for (const pop of created) {
        if (!pop?.id) continue;
        await db.popupDocuments.put(pop);
      }
      for (const item of updated) {
        const afterPop = item?.after || item;
        if (!afterPop?.id) continue;
        await db.popupDocuments.put(afterPop);
      }
    });
  }

  for (const pop of removed) {
    if (!pop?.id) continue;
    await syncEngine.enqueueOp(userId, {
      entityType: "popup_document",
      entityId: pop.id,
      opType: "delete_popup",
      baseVersion: pop.serverVersion ?? 1,
      payload: { id: pop.id },
    });
  }

  for (const pop of created) {
    if (!pop?.id) continue;
    await syncEngine.enqueueOp(userId, {
      entityType: "popup_document",
      entityId: pop.id,
      opType: "upsert_popup",
      baseVersion: pop.serverVersion ?? 1,
      baseDoc: pop.contentJson || null,
      baseMeta: { title: pop.title || "" },
      localRevision: pop.localRevision ?? 1,
      payload: pop,
    });
  }

  for (const item of updated) {
    const beforePop = item?.before || null;
    const afterPop = item?.after || item;
    if (!afterPop?.id) continue;
    await syncEngine.enqueueOp(userId, {
      entityType: "popup_document",
      entityId: afterPop.id,
      opType: "upsert_popup",
      baseVersion: beforePop?.serverVersion ?? afterPop.serverVersion ?? 1,
      baseDoc: beforePop?.contentJson || afterPop.contentJson || null,
      baseMeta: { title: beforePop?.title ?? afterPop.title ?? "" },
      localRevision: afterPop.localRevision ?? 1,
      payload: afterPop,
    });
  }

  if (removedIds.length > 0) {
    emitPopupDeletionEvents(removedIds, sourceDocumentId);
  } else {
    emitPopupsChangedEvent(sourceDocumentId);
  }
}

/**
 * Deletes root popup(s) and every descendant nested popup belonging to them.
 * Used STRICTLY for explicit direct manual deletion by the user from inside the Popup UI
 * or permanent page deletion from Trash.
 */
export async function deletePopupSubtreeLocal(
  userId,
  rootPopupIds,
  { sourceDocumentId = null } = {},
) {
  const roots = Array.from(rootPopupIds || []).filter(Boolean);
  if (!roots.length || !userId) return [];

  const db = getLocalDb();
  if (!db) {
    emitPopupDeletionEvents(roots, sourceDocumentId);
    return roots;
  }

  const allUserPopups = await db.popupDocuments
    .where("userId")
    .equals(userId)
    .toArray();
  const targets = collectDescendantPopups(roots, allUserPopups);
  const deletedIds = Array.from(
    new Set([...roots, ...targets.map((p) => p.id).filter(Boolean)]),
  );

  await db.popupDocuments.bulkDelete(deletedIds);

  const byId = new Map(targets.map((p) => [p.id, p]));
  for (const id of deletedIds) {
    const pop = byId.get(id);
    await syncEngine.enqueueOp(userId, {
      entityType: "popup_document",
      entityId: id,
      opType: "delete_popup",
      baseVersion: pop?.serverVersion ?? 1,
      payload: { id },
    });
  }

  emitPopupDeletionEvents(deletedIds, sourceDocumentId);
  return deletedIds;
}

/**
 * Removes temporary rescued Toggle(s) from the source document after a cross-document
 * Ctrl+X -> Ctrl+V paste completes, preventing duplicate Toggles while cleaning up any
 * temporary re-parented nested popups inside those rescued Toggles.
 */
export async function cleanupCrossDocCutRescuedToggles(userId, cutRescue) {
  if (
    !userId ||
    !cutRescue?.sourceDocumentId ||
    !Array.isArray(cutRescue.rescuedToggleIds) ||
    cutRescue.rescuedToggleIds.length === 0
  ) {
    return false;
  }

  const db = getLocalDb();
  if (!db) return false;

  const sourceId = cutRescue.sourceDocumentId;
  const toggleIds = cutRescue.rescuedToggleIds;

  const removeNestedPopupsInToggles = async (sourceDocJson) => {
    const nestedIds = collectPopupIdsWithinBlockIds(sourceDocJson, toggleIds);
    if (nestedIds.length === 0) return;
    await deletePopupSubtreeLocal(userId, nestedIds, {
      sourceDocumentId: sourceId,
    });
  };

  const pageDoc = await db.pageDocuments.get(sourceId);
  if (pageDoc?.contentJson) {
    await removeNestedPopupsInToggles(pageDoc.contentJson);
    const nextDoc = removeBlockIdsFromDoc(pageDoc.contentJson, toggleIds);
    const nextLocalRevision = (pageDoc.localRevision || 0) + 1;
    const searchText = extractPlainTextFromDoc(nextDoc);
    await safeIdbWrite(userId, () =>
      db.pageDocuments.put({
        ...pageDoc,
        contentJson: nextDoc,
        searchText,
        localRevision: nextLocalRevision,
        updatedAt: new Date().toISOString(),
      }),
    );
    await syncEngine.enqueueOp(userId, {
      entityType: "page_document",
      entityId: sourceId,
      opType: "upsert_document",
      baseVersion: pageDoc.serverVersion ?? 1,
      baseDoc: pageDoc.contentJson || null,
      localRevision: nextLocalRevision,
      payload: {
        id: pageDoc.id || sourceId,
        pageId: sourceId,
        contentJson: nextDoc,
        searchText,
        schemaVersion: pageDoc.schemaVersion ?? 1,
      },
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("nosha:doc-merged", {
          detail: {
            entityType: "page_document",
            entityId: sourceId,
            doc: nextDoc,
            baseClientDoc: pageDoc.contentJson,
          },
        }),
      );
    }
    return true;
  }

  const popDoc = await db.popupDocuments.get(sourceId);
  if (popDoc?.contentJson) {
    await removeNestedPopupsInToggles(popDoc.contentJson);
    const nextDoc = removeBlockIdsFromDoc(popDoc.contentJson, toggleIds);
    const nextLocalRevision = (popDoc.localRevision || 0) + 1;
    const searchText = extractPlainTextFromDoc(nextDoc);
    const updatedPop = {
      ...popDoc,
      contentJson: nextDoc,
      searchText,
      localRevision: nextLocalRevision,
      updatedAt: new Date().toISOString(),
    };
    await safeIdbWrite(userId, () => db.popupDocuments.put(updatedPop));
    await syncEngine.enqueueOp(userId, {
      entityType: "popup_document",
      entityId: popDoc.id,
      opType: "upsert_popup",
      baseVersion: popDoc.serverVersion ?? 1,
      baseDoc: popDoc.contentJson || null,
      baseMeta: { title: popDoc.title || "" },
      localRevision: nextLocalRevision,
      payload: updatedPop,
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("nosha:doc-merged", {
          detail: {
            entityType: "popup_document",
            entityId: popDoc.id,
            doc: nextDoc,
            baseClientDoc: popDoc.contentJson,
          },
        }),
      );
    }
    return true;
  }

  return false;
}
