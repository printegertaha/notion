"use client";

import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  collectAllBlockIdsFromDoc,
  collectDescendantPopups,
  collectOrphanedPopupCascade,
} from "@/lib/editor/popupHelpers.js";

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

/**
 * Deletes every popup attached to removed blocks in `documentId` along with
 * any nested child/grandchild popups, enqueues sync deletes, and forces open
 * windows (even locked ones) out of the UI stack.
 */
export async function pruneOrphanedPopupsForDocument(userId, documentId, nextDoc) {
  const db = getLocalDb();
  if (!db || !userId || !documentId || !nextDoc) return [];

  const allUserPopups = await db.popupDocuments
    .where("userId")
    .equals(userId)
    .toArray();
  const hasDocPopups = allUserPopups.some(
    (p) => p?.sourceDocumentId === documentId,
  );
  if (!hasDocPopups) return [];

  const survivingBlockIds = collectAllBlockIdsFromDoc(nextDoc);
  const orphaned = collectOrphanedPopupCascade({
    sourceDocumentId: documentId,
    survivingBlockIds,
    allUserPopups,
  });
  if (!orphaned.length) return [];

  const deletedIds = orphaned.map((p) => p.id).filter(Boolean);
  await db.popupDocuments.bulkDelete(deletedIds);

  for (const pop of orphaned) {
    await syncEngine.enqueueOp(userId, {
      entityType: "popup_document",
      entityId: pop.id,
      opType: "delete_popup",
      baseVersion: pop.serverVersion ?? 1,
      payload: { id: pop.id },
    });
  }

  emitPopupDeletionEvents(deletedIds, documentId);
  return deletedIds;
}

/**
 * Deletes root popup(s) and every descendant nested popup belonging to them.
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
