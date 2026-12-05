import {
  extractAssetRefsFromDoc,
  extractPageLinksFromDoc,
  extractPlainTextFromDoc,
  mergeTiptapDocuments,
} from "@/lib/sync/mergeDocuments.js";
import { getSupabaseAdmin, getStorageBucket } from "@/lib/storage/supabase.js";
import { isPathOwnedByUser } from "@/lib/storage/validation.js";

class SyncForbiddenError extends Error {
  constructor(message = "FORBIDDEN") {
    super(message);
    this.name = "SyncForbiddenError";
  }
}

async function assertOwnedOrNew(tx, delegate, id, ownerId) {
  if (!id) throw new SyncForbiddenError("INVALID_ENTITY_ID");
  const existing = await tx[delegate].findUnique({
    where: { id },
    select: { id: true, ownerId: true },
  });
  if (existing && existing.ownerId !== ownerId) {
    throw new SyncForbiddenError("FORBIDDEN");
  }
  return existing;
}

/**
 * Checks if setting pageId's parent to candidateParentId would create a cycle.
 */
async function wouldCreateCycle(tx, ownerId, pageId, candidateParentId) {
  if (!candidateParentId) return false;
  if (candidateParentId === pageId) return true;
  let curr = candidateParentId;
  const visited = new Set([pageId]);
  while (curr) {
    if (visited.has(curr)) return true;
    visited.add(curr);
    const parent = await tx.page.findFirst({
      where: { id: curr, ownerId },
      select: { parentPageId: true },
    });
    curr = parent?.parentPageId || null;
  }
  return false;
}

async function syncPageMetaAssetRefs(tx, ownerId, pageId, cover, icon) {
  await tx.assetReference.deleteMany({
    where: { ownerId, entityType: "page_meta", entityId: pageId },
  });
  const candidateIds = [];
  if (cover?.assetId && typeof cover.assetId === "string") {
    candidateIds.push({ assetId: cover.assetId, blockId: "cover" });
  }
  if (icon?.type === "asset" && icon?.assetId && typeof icon.assetId === "string") {
    candidateIds.push({ assetId: icon.assetId, blockId: "icon" });
  }
  if (!candidateIds.length) return;

  const ownedAssets = await tx.asset.findMany({
    where: { ownerId, id: { in: candidateIds.map((c) => c.assetId) } },
    select: { id: true },
  });
  const ownedSet = new Set(ownedAssets.map((a) => a.id));
  const valid = candidateIds.filter((c) => ownedSet.has(c.assetId));
  if (valid.length > 0) {
    await tx.assetReference.createMany({
      data: valid.map((c) => ({
        id: `${c.assetId}:page_meta:${pageId}:${c.blockId}`,
        ownerId,
        assetId: c.assetId,
        entityType: "page_meta",
        entityId: pageId,
        blockId: c.blockId,
      })),
      skipDuplicates: true,
    });
  }
}

async function syncDocumentReferences(tx, ownerId, pageId, docJson) {
  const links = extractPageLinksFromDoc(docJson);
  await tx.pageLink.deleteMany({
    where: { ownerId, sourcePageId: pageId },
  });

  if (links.length > 0) {
    const targetIds = [...new Set(links.map((l) => l.targetPageId))];
    const ownedTargets = await tx.page.findMany({
      where: { ownerId, id: { in: targetIds } },
      select: { id: true },
    });
    const ownedSet = new Set(ownedTargets.map((p) => p.id));

    const validLinks = links.filter((l) => ownedSet.has(l.targetPageId));
    if (validLinks.length > 0) {
      await tx.pageLink.createMany({
        data: validLinks.map((l) => ({
          id: `${pageId}:${l.sourceBlockId}:${l.targetPageId}:${l.linkType}`,
          ownerId,
          sourcePageId: pageId,
          targetPageId: l.targetPageId,
          sourceBlockId: l.sourceBlockId,
          linkType: l.linkType,
          targetBlockId: l.targetBlockId,
        })),
        skipDuplicates: true,
      });
    }
  }

  const assetRefs = extractAssetRefsFromDoc(docJson);
  await tx.assetReference.deleteMany({
    where: { ownerId, entityType: "page_document", entityId: pageId },
  });
  if (assetRefs.length > 0) {
    const ownedAssets = await tx.asset.findMany({
      where: { ownerId, id: { in: assetRefs.map((r) => r.assetId) } },
      select: { id: true },
    });
    const ownedAssetIds = new Set(ownedAssets.map((a) => a.id));
    const validRefs = assetRefs.filter((r) => ownedAssetIds.has(r.assetId));
    if (validRefs.length > 0) {
      await tx.assetReference.createMany({
        data: validRefs.map((r) => ({
          id: `${r.assetId}:page_document:${pageId}:${r.blockId || ""}`,
          ownerId,
          assetId: r.assetId,
          entityType: "page_document",
          entityId: pageId,
          blockId: r.blockId || null,
        })),
        skipDuplicates: true,
      });
    }
  }
}

export async function cleanupUnreferencedAssets(tx, ownerId, candidateAssetIds) {
  if (!candidateAssetIds || candidateAssetIds.length === 0) return;
  const supabase = getSupabaseAdmin();
  const bucket = getStorageBucket();

  for (const assetId of candidateAssetIds) {
    const remaining = await tx.assetReference.count({
      where: { ownerId, assetId },
    });
    if (remaining === 0) {
      const asset = await tx.asset.findFirst({
        where: { id: assetId, ownerId },
      });
      if (asset) {
        await tx.asset.delete({ where: { id: asset.id } });
        if (
          supabase &&
          asset.storagePath &&
          isPathOwnedByUser(asset.storagePath, ownerId, asset.id)
        ) {
          await supabase.storage
            .from(bucket)
            .remove([asset.storagePath])
            .catch(() => {});
        }
      }
    }
  }
}

/**
 * Executes a single idempotent sync operation inside a Prisma transaction.
 * Strictly enforces ownerId scoping and rejects cross-user IDOR attempts.
 */
export async function applySyncOp(prisma, ownerId, op) {
  try {
    return await prisma.$transaction(async (tx) => {
      const existingLog = await tx.syncOpLog.findUnique({
        where: { ownerId_opId: { ownerId, opId: op.opId } },
      });
      if (existingLog) {
        return (
          existingLog.resultJson || {
            opId: op.opId,
            status: "acked",
            deduplicated: true,
          }
        );
      }

      let result = { opId: op.opId, status: "acked" };
      const payload = op.payload || {};

      if (op.entityType === "page" && op.opType === "upsert_page") {
        const pageId = op.entityId;
        await assertOwnedOrNew(tx, "page", pageId, ownerId);

        let parentPageId = payload.parentPageId ?? null;
        if (parentPageId) {
          const parentExists = await tx.page.findFirst({
            where: { id: parentPageId, ownerId },
            select: { id: true },
          });
          if (!parentExists || (await wouldCreateCycle(tx, ownerId, pageId, parentPageId))) {
            parentPageId = null;
          }
        }

        let databaseId = payload.databaseId ?? null;
        if (databaseId) {
          const dbExists = await tx.database.findFirst({
            where: { id: databaseId, ownerId },
            select: { id: true },
          });
          if (!dbExists) databaseId = null;
        }

        const existing = await tx.page.findFirst({
          where: { id: pageId, ownerId },
        });

        let uniqueSeq = existing?.uniqueSeq ?? payload.uniqueSeq ?? null;
        if (!existing && databaseId && uniqueSeq == null) {
          const dbRec = await tx.database.update({
            where: { id: databaseId },
            data: { nextUniqueSeq: { increment: 1 } },
          });
          uniqueSeq = dbRec.nextUniqueSeq - 1;
        }

        if (existing) {
          const updated = await tx.page.update({
            where: { id: pageId },
            data: {
              parentPageId,
              databaseId,
              title: typeof payload.title === "string" ? payload.title : existing.title,
              titleDirection: payload.titleDirection || existing.titleDirection,
              titleAlignment: payload.titleAlignment || existing.titleAlignment,
              icon: payload.icon !== undefined ? payload.icon : existing.icon,
              cover: payload.cover !== undefined ? payload.cover : existing.cover,
              sortKey: payload.sortKey || existing.sortKey,
              appearance: payload.appearance || existing.appearance,
              propertiesJson: payload.propertiesJson ?? existing.propertiesJson,
              isTemplate: payload.isTemplate ?? existing.isTemplate,
              deletedAt: payload.deletedAt ? new Date(payload.deletedAt) : null,
              trashGroupId: payload.trashGroupId ?? existing.trashGroupId,
              deletedParentId: payload.deletedParentId ?? existing.deletedParentId,
              serverVersion: { increment: 1 },
            },
          });
          await syncPageMetaAssetRefs(tx, ownerId, pageId, updated.cover, updated.icon);
          result.serverVersion = updated.serverVersion;
        } else {
          const created = await tx.page.create({
            data: {
              id: pageId,
              ownerId,
              parentPageId,
              databaseId,
              title: typeof payload.title === "string" ? payload.title : "",
              titleDirection: payload.titleDirection || "rtl",
              titleAlignment: payload.titleAlignment || "right",
              icon: payload.icon ?? undefined,
              cover: payload.cover ?? undefined,
              sortKey: payload.sortKey || "000001",
              appearance: payload.appearance || {
                font: "default",
                smallText: false,
                fullWidth: false,
              },
              propertiesJson: payload.propertiesJson || {},
              uniqueSeq,
              isTemplate: Boolean(payload.isTemplate),
              deletedAt: payload.deletedAt ? new Date(payload.deletedAt) : null,
              serverVersion: 1,
            },
          });
          await syncPageMetaAssetRefs(tx, ownerId, pageId, created.cover, created.icon);
          result.serverVersion = created.serverVersion;
        }
      } else if (op.entityType === "page" && op.opType === "delete_page_soft") {
        const ids =
          Array.isArray(payload.subtreeIds) && payload.subtreeIds.length > 0
            ? payload.subtreeIds
            : [op.entityId];
        const trashGroupId = payload.trashGroupId || op.entityId;
        const now = new Date();
        await tx.page.updateMany({
          where: { ownerId, id: { in: ids } },
          data: { deletedAt: now, trashGroupId },
        });
      } else if (op.entityType === "page" && op.opType === "restore_page") {
        const ids =
          Array.isArray(payload.subtreeIds) && payload.subtreeIds.length > 0
            ? payload.subtreeIds
            : [op.entityId];
        const rootPage = await tx.page.findFirst({
          where: { id: op.entityId, ownerId },
        });
        if (rootPage) {
          let nextParent = rootPage.parentPageId;
          if (nextParent) {
            const parentAlive = await tx.page.findFirst({
              where: { id: nextParent, ownerId, deletedAt: null },
              select: { id: true },
            });
            if (!parentAlive) nextParent = null;
          }
          await tx.page.updateMany({
            where: { ownerId, id: { in: ids } },
            data: { deletedAt: null, trashGroupId: null },
          });
          await tx.page.update({
            where: { id: op.entityId },
            data: { parentPageId: nextParent },
          });
          result.restoredToRoot = rootPage.parentPageId !== null && nextParent === null;
        }
      } else if (op.entityType === "page" && op.opType === "delete_page_permanent") {
        const ids =
          Array.isArray(payload.subtreeIds) && payload.subtreeIds.length > 0
            ? payload.subtreeIds
            : [op.entityId];
        const refs = await tx.assetReference.findMany({
          where: {
            ownerId,
            entityType: { in: ["page_document", "page_meta"] },
            entityId: { in: ids },
          },
          select: { assetId: true },
        });
        const candidateAssetIds = [...new Set(refs.map((r) => r.assetId))];
        await tx.popupDocument.deleteMany({
          where: { ownerId, sourceDocumentId: { in: ids } },
        });
        await tx.assetReference.deleteMany({
          where: {
            ownerId,
            entityType: { in: ["page_document", "page_meta"] },
            entityId: { in: ids },
          },
        });
        await tx.page.deleteMany({
          where: { ownerId, id: { in: ids } },
        });
        await cleanupUnreferencedAssets(tx, ownerId, candidateAssetIds);
      } else if (op.entityType === "page_document" && op.opType === "upsert_document") {
        const pageId = op.entityId;
        const pageOwned = await assertOwnedOrNew(tx, "page", pageId, ownerId);
        if (!pageOwned) {
          await tx.page.create({
            data: { id: pageId, ownerId, title: "" },
          });
        }

        await assertOwnedOrNew(tx, "pageDocument", pageId, ownerId);
        const existing = await tx.pageDocument.findFirst({
          where: { pageId, ownerId },
        });

        const incomingDoc = payload.contentJson || { type: "doc", content: [] };
        const incomingVersion = op.baseVersion ?? 1;

        if (!existing) {
          const searchText = extractPlainTextFromDoc(incomingDoc);
          const created = await tx.pageDocument.create({
            data: {
              id: pageId,
              pageId,
              ownerId,
              contentJson: incomingDoc,
              searchText,
              schemaVersion: payload.schemaVersion || 1,
              serverVersion: 1,
            },
          });
          await syncDocumentReferences(tx, ownerId, pageId, incomingDoc);
          result.serverVersion = created.serverVersion;
        } else if (existing.serverVersion === incomingVersion || payload.forceOverwrite) {
          const searchText = extractPlainTextFromDoc(incomingDoc);
          const updated = await tx.pageDocument.update({
            where: { id: existing.id },
            data: {
              contentJson: incomingDoc,
              searchText,
              schemaVersion: payload.schemaVersion || existing.schemaVersion,
              serverVersion: { increment: 1 },
            },
          });
          await syncDocumentReferences(tx, ownerId, pageId, incomingDoc);
          result.serverVersion = updated.serverVersion;
        } else {
          const mergeRes = mergeTiptapDocuments({
            baseDoc: op.baseDoc || null,
            serverDoc: existing.contentJson,
            clientDoc: incomingDoc,
          });
          if (mergeRes.hasConflict) {
            result = {
              opId: op.opId,
              status: "conflict",
              conflictingBlockIds: mergeRes.conflictingBlockIds,
              localDoc: mergeRes.localDoc,
              serverDoc: mergeRes.serverDoc,
              serverVersion: existing.serverVersion,
            };
          } else {
            const searchText = extractPlainTextFromDoc(mergeRes.mergedDoc);
            const updated = await tx.pageDocument.update({
              where: { id: existing.id },
              data: {
                contentJson: mergeRes.mergedDoc,
                searchText,
                serverVersion: { increment: 1 },
              },
            });
            await syncDocumentReferences(tx, ownerId, pageId, mergeRes.mergedDoc);
            result.serverVersion = updated.serverVersion;
            result.mergedDoc = mergeRes.mergedDoc;
          }
        }
      } else if (op.entityType === "popup_document" && op.opType === "upsert_popup") {
        const popupId = op.entityId;
        await assertOwnedOrNew(tx, "popupDocument", popupId, ownerId);

        if (payload.sourceDocumentId) {
          const srcPage = await tx.page.findUnique({
            where: { id: payload.sourceDocumentId },
            select: { ownerId: true },
          });
          const srcPop = !srcPage
            ? await tx.popupDocument.findUnique({
                where: { id: payload.sourceDocumentId },
                select: { ownerId: true },
              })
            : null;
          if (
            (srcPage && srcPage.ownerId !== ownerId) ||
            (srcPop && srcPop.ownerId !== ownerId)
          ) {
            throw new SyncForbiddenError("FORBIDDEN");
          }
        }

        const contentJson = payload.contentJson || { type: "doc", content: [] };
        const searchText = extractPlainTextFromDoc(contentJson);
        const existing = await tx.popupDocument.findFirst({
          where: { id: popupId, ownerId },
        });
        if (existing) {
          const updated = await tx.popupDocument.update({
            where: { id: popupId },
            data: {
              title: payload.title ?? existing.title,
              contentJson,
              searchText,
              sourceDocumentId: payload.sourceDocumentId ?? existing.sourceDocumentId,
              sourceBlockId: payload.sourceBlockId ?? existing.sourceBlockId,
              serverVersion: { increment: 1 },
            },
          });
          result.serverVersion = updated.serverVersion;
        } else {
          const created = await tx.popupDocument.create({
            data: {
              id: popupId,
              ownerId,
              sourceDocumentId: payload.sourceDocumentId || "",
              sourceBlockId: payload.sourceBlockId || "",
              parentPopupDocumentId: payload.parentPopupDocumentId || null,
              title: payload.title || "",
              contentJson,
              searchText,
              schemaVersion: payload.schemaVersion || 1,
              serverVersion: 1,
            },
          });
          result.serverVersion = created.serverVersion;
        }
      } else if (op.entityType === "popup_document" && op.opType === "delete_popup") {
        await tx.popupDocument.deleteMany({
          where: { id: op.entityId, ownerId },
        });
      } else if (op.entityType === "move_blocks" && op.opType === "move_blocks") {
        // Argon #6 + Anti-IDOR: Verify BOTH sourcePageId and targetPageId belong to ownerId
        const { sourcePageId, targetPageId, blockIds = [], sourceDocJson, targetDocJson } = payload;
        if (!sourcePageId || !targetPageId) {
          throw new SyncForbiddenError("INVALID_MOVE_PAGES");
        }
        const [ownedSource, ownedTarget] = await Promise.all([
          tx.page.findFirst({ where: { id: sourcePageId, ownerId }, select: { id: true } }),
          tx.page.findFirst({ where: { id: targetPageId, ownerId }, select: { id: true } }),
        ]);
        if (!ownedSource || !ownedTarget) {
          throw new SyncForbiddenError("FORBIDDEN");
        }

        if (sourceDocJson) {
          const existingSrcDoc = await tx.pageDocument.findFirst({
            where: { pageId: sourcePageId, ownerId },
            select: { id: true },
          });
          if (existingSrcDoc) {
            await tx.pageDocument.update({
              where: { id: existingSrcDoc.id },
              data: {
                contentJson: sourceDocJson,
                searchText: extractPlainTextFromDoc(sourceDocJson),
                serverVersion: { increment: 1 },
              },
            });
          } else {
            await tx.pageDocument.create({
              data: {
                id: sourcePageId,
                pageId: sourcePageId,
                ownerId,
                contentJson: sourceDocJson,
                searchText: extractPlainTextFromDoc(sourceDocJson),
              },
            });
          }
          await syncDocumentReferences(tx, ownerId, sourcePageId, sourceDocJson);
        }

        if (targetDocJson) {
          const existingTgtDoc = await tx.pageDocument.findFirst({
            where: { pageId: targetPageId, ownerId },
            select: { id: true },
          });
          if (existingTgtDoc) {
            await tx.pageDocument.update({
              where: { id: existingTgtDoc.id },
              data: {
                contentJson: targetDocJson,
                searchText: extractPlainTextFromDoc(targetDocJson),
                serverVersion: { increment: 1 },
              },
            });
          } else {
            await tx.pageDocument.create({
              data: {
                id: targetPageId,
                pageId: targetPageId,
                ownerId,
                contentJson: targetDocJson,
                searchText: extractPlainTextFromDoc(targetDocJson),
              },
            });
          }
          await syncDocumentReferences(tx, ownerId, targetPageId, targetDocJson);
        }

        if (Array.isArray(blockIds) && blockIds.length > 0) {
          await tx.popupDocument.updateMany({
            where: {
              ownerId,
              sourceDocumentId: sourcePageId,
              sourceBlockId: { in: blockIds },
            },
            data: { sourceDocumentId: targetPageId },
          });
        }
      } else if (op.entityType === "database" && op.opType === "upsert_database") {
        await assertOwnedOrNew(tx, "database", op.entityId, ownerId);
        const existing = await tx.database.findFirst({
          where: { id: op.entityId, ownerId },
        });
        if (existing) {
          const updated = await tx.database.update({
            where: { id: op.entityId },
            data: {
              title: payload.title ?? existing.title,
              description: payload.description ?? existing.description,
              icon: payload.icon !== undefined ? payload.icon : existing.icon,
              parentPageId:
                payload.parentPageId !== undefined ? payload.parentPageId : existing.parentPageId,
              deletedAt: payload.deletedAt ? new Date(payload.deletedAt) : null,
              serverVersion: { increment: 1 },
            },
          });
          result.serverVersion = updated.serverVersion;
        } else {
          const created = await tx.database.create({
            data: {
              id: op.entityId,
              ownerId,
              parentPageId: payload.parentPageId || null,
              inlineBlockId: payload.inlineBlockId || null,
              title: payload.title || "",
              description: payload.description || "",
              icon: payload.icon ?? undefined,
              nextUniqueSeq: payload.nextUniqueSeq || 1,
            },
          });
          result.serverVersion = created.serverVersion;
        }
      } else if (op.entityType === "database" && op.opType === "delete_database_soft") {
        const now = new Date();
        const trashGroupId = payload.trashGroupId || op.entityId;
        await tx.database.updateMany({
          where: { id: op.entityId, ownerId },
          data: { deletedAt: now, trashGroupId },
        });
        await tx.page.updateMany({
          where: { databaseId: op.entityId, ownerId },
          data: { deletedAt: now, trashGroupId },
        });
      } else if (op.entityType === "database_property" && op.opType === "upsert_property") {
        const dbOwned = await tx.database.findFirst({
          where: { id: payload.databaseId, ownerId },
          select: { id: true },
        });
        if (!dbOwned) throw new SyncForbiddenError("FORBIDDEN");

        const existingProp = await assertOwnedOrNew(
          tx,
          "databaseProperty",
          op.entityId,
          ownerId,
        );
        if (existingProp) {
          await tx.databaseProperty.update({
            where: { id: op.entityId },
            data: {
              name: payload.name,
              type: payload.type,
              config: payload.config || {},
              order: payload.order ?? 0,
            },
          });
        } else {
          await tx.databaseProperty.create({
            data: {
              id: op.entityId,
              databaseId: payload.databaseId,
              ownerId,
              name: payload.name,
              type: payload.type,
              config: payload.config || {},
              order: payload.order ?? 0,
            },
          });
        }
      } else if (op.entityType === "database_property" && op.opType === "delete_property") {
        await tx.databaseProperty.deleteMany({
          where: { id: op.entityId, ownerId },
        });
      } else if (op.entityType === "database_view" && op.opType === "upsert_view") {
        const dbOwned = await tx.database.findFirst({
          where: { id: payload.databaseId, ownerId },
          select: { id: true },
        });
        if (!dbOwned) throw new SyncForbiddenError("FORBIDDEN");

        const existingView = await assertOwnedOrNew(
          tx,
          "databaseView",
          op.entityId,
          ownerId,
        );
        if (existingView) {
          await tx.databaseView.update({
            where: { id: op.entityId },
            data: {
              name: payload.name,
              type: payload.type,
              config: payload.config || {},
              order: payload.order ?? 0,
            },
          });
        } else {
          await tx.databaseView.create({
            data: {
              id: op.entityId,
              databaseId: payload.databaseId,
              ownerId,
              name: payload.name,
              type: payload.type,
              config: payload.config || {},
              order: payload.order ?? 0,
            },
          });
        }
      } else if (op.entityType === "database_view" && op.opType === "delete_view") {
        await tx.databaseView.deleteMany({
          where: { id: op.entityId, ownerId },
        });
      } else if (op.entityType === "database_relation" && op.opType === "set_relations") {
        const { relationPropertyId, sourcePageId, targetPageIds = [] } = payload;
        const [ownedProp, ownedSource, ownedTargets] = await Promise.all([
          tx.databaseProperty.findFirst({
            where: { id: relationPropertyId, ownerId },
            select: { id: true },
          }),
          tx.page.findFirst({
            where: { id: sourcePageId, ownerId },
            select: { id: true },
          }),
          tx.page.findMany({
            where: { id: { in: targetPageIds }, ownerId },
            select: { id: true },
          }),
        ]);
        if (!ownedProp || !ownedSource) {
          throw new SyncForbiddenError("FORBIDDEN");
        }
        const validTargetIds = ownedTargets.map((t) => t.id);
        await tx.databaseRelationValue.deleteMany({
          where: { ownerId, relationPropertyId, sourcePageId },
        });
        if (validTargetIds.length > 0) {
          await tx.databaseRelationValue.createMany({
            data: validTargetIds.map((targetPageId, idx) => ({
              id: `${relationPropertyId}:${sourcePageId}:${targetPageId}`,
              ownerId,
              relationPropertyId,
              sourcePageId,
              targetPageId,
              order: idx,
            })),
            skipDuplicates: true,
          });
        }
      } else if (op.entityType === "page_version" && op.opType === "create_version") {
        const pageOwned = await tx.page.findFirst({
          where: { id: payload.pageId, ownerId },
          select: { id: true },
        });
        if (!pageOwned) throw new SyncForbiddenError("FORBIDDEN");
        const existingVersion = await assertOwnedOrNew(
          tx,
          "pageVersion",
          op.entityId,
          ownerId,
        );
        if (!existingVersion) {
          await tx.pageVersion.create({
            data: {
              id: op.entityId,
              ownerId,
              pageId: payload.pageId,
              title: payload.title || "",
              icon: payload.icon ?? undefined,
              cover: payload.cover ?? undefined,
              documentJson: payload.documentJson || { type: "doc", content: [] },
              popupsJson: payload.popupsJson || [],
              propertiesJson: payload.propertiesJson || {},
              reason: payload.reason || "interval",
              schemaVersion: payload.schemaVersion || 1,
              revisionNumber: payload.revisionNumber || 1,
            },
          });
        }
      }

      await tx.syncOpLog.create({
        data: {
          id: `${ownerId}:${op.opId}`,
          opId: op.opId,
          ownerId,
          entityType: op.entityType,
          entityId: op.entityId,
          opType: op.opType,
          resultJson: result,
        },
      });

      return result;
    });
  } catch (err) {
    if (err instanceof SyncForbiddenError) {
      return { opId: op.opId, status: "rejected", error: err.message };
    }
    throw err;
  }
}
