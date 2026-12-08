import prismaPkg from "@/lib/generated/prisma/index.js";
import {
  extractAssetRefsFromDoc,
  extractPageLinksFromDoc,
  extractPlainTextFromDoc,
  mergePageMetadata,
  mergePopupDocuments,
  mergeTiptapDocuments,
} from "@/lib/sync/mergeDocuments.js";
import { getSupabaseAdmin, getStorageBucket } from "@/lib/storage/supabase.js";
import { isPathOwnedByUser } from "@/lib/storage/validation.js";

const { Prisma } = prismaPkg;

/**
 * Prisma requires `Prisma.DbNull` when clearing a nullable `Json?` column (`cover`, `icon`),
 * while in-memory mock transaction clients in unit tests expect plain `null`.
 */
function toNullableJsonInput(tx, value) {
  if (value === undefined) return undefined;
  if (value === null) {
    const isRealPrismaTx =
      typeof tx?.$executeRaw === "function" || typeof tx?.$queryRaw === "function";
    return isRealPrismaTx && Prisma?.DbNull ? Prisma.DbNull : null;
  }
  return value;
}

class SyncForbiddenError extends Error {
  constructor(message = "FORBIDDEN") {
    super(message);
    this.name = "SyncForbiddenError";
  }
}

class SyncRetryableError extends Error {
  constructor(message = "CONCURRENT_MODIFICATION") {
    super(message);
    this.name = "SyncRetryableError";
  }
}

async function atomicVersionedUpdate(tx, delegate, where, data) {
  const model = tx[delegate];
  if (typeof model.updateMany === "function") {
    const res = await model.updateMany({ where, data });
    if (res.count === 0) {
      return { updated: false, nextVersion: null };
    }
    return { updated: true, nextVersion: where.serverVersion + 1 };
  }
  const updated = await model.update({
    where: { id: where.id },
    data,
  });
  return {
    updated: true,
    nextVersion: updated?.serverVersion ?? where.serverVersion + 1,
  };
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

        let existing = await tx.page.findFirst({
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

        if (!existing) {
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
        } else {
          const incomingVersion = op.baseVersion ?? 1;
          const validatedPayload = {
            ...payload,
            parentPageId,
            databaseId,
          };

          let settled = false;
          for (let casAttempt = 0; casAttempt < 3; casAttempt++) {
            if (casAttempt > 0) {
              existing = await tx.page.findFirst({
                where: { id: pageId, ownerId },
              });
              if (!existing) throw new SyncRetryableError("PAGE_MISSING_DURING_CAS");
            }

            if (existing.serverVersion === incomingVersion) {
              const nextIcon = payload.icon !== undefined ? payload.icon : existing.icon;
              const nextCover = payload.cover !== undefined ? payload.cover : existing.cover;
              const cas = await atomicVersionedUpdate(
                tx,
                "page",
                { id: pageId, ownerId, serverVersion: existing.serverVersion },
                {
                  parentPageId,
                  databaseId,
                  title: typeof payload.title === "string" ? payload.title : existing.title,
                  titleDirection: payload.titleDirection || existing.titleDirection,
                  titleAlignment: payload.titleAlignment || existing.titleAlignment,
                  icon: toNullableJsonInput(tx, nextIcon),
                  cover: toNullableJsonInput(tx, nextCover),
                  sortKey: payload.sortKey || existing.sortKey,
                  appearance: payload.appearance || existing.appearance,
                  propertiesJson: payload.propertiesJson ?? existing.propertiesJson,
                  isTemplate: payload.isTemplate ?? existing.isTemplate,
                  deletedAt: payload.deletedAt ? new Date(payload.deletedAt) : null,
                  trashGroupId: payload.trashGroupId ?? existing.trashGroupId,
                  deletedParentId: payload.deletedParentId ?? existing.deletedParentId,
                  serverVersion: { increment: 1 },
                },
              );
              if (!cas.updated) continue;
              await syncPageMetaAssetRefs(tx, ownerId, pageId, nextCover, nextIcon);
              result.serverVersion = cas.nextVersion;
              settled = true;
              break;
            }

            const mergeRes = mergePageMetadata({
              baseMeta: op.baseMeta || null,
              serverPage: existing,
              clientPayload: validatedPayload,
            });
            if (mergeRes.hasConflict) {
              result = {
                opId: op.opId,
                status: "conflict",
                entityType: "page",
                conflictingFields: mergeRes.conflictingFields,
                localPage: mergeRes.localMeta,
                serverPage: mergeRes.serverMeta,
                serverVersion: existing.serverVersion,
              };
              settled = true;
              break;
            }

            const m = mergeRes.mergedMeta;
            const cas = await atomicVersionedUpdate(
              tx,
              "page",
              { id: pageId, ownerId, serverVersion: existing.serverVersion },
              {
                parentPageId: m.parentPageId ?? null,
                databaseId: m.databaseId ?? null,
                title: typeof m.title === "string" ? m.title : existing.title,
                titleDirection: m.titleDirection || existing.titleDirection,
                titleAlignment: m.titleAlignment || existing.titleAlignment,
                icon: toNullableJsonInput(tx, m.icon ?? null),
                cover: toNullableJsonInput(tx, m.cover ?? null),
                sortKey: m.sortKey || existing.sortKey,
                appearance: m.appearance || existing.appearance,
                propertiesJson: m.propertiesJson ?? existing.propertiesJson,
                isTemplate: Boolean(m.isTemplate),
                deletedAt: m.deletedAt ? new Date(m.deletedAt) : null,
                trashGroupId: m.trashGroupId ?? null,
                deletedParentId: m.deletedParentId ?? null,
                serverVersion: { increment: 1 },
              },
            );
            if (!cas.updated) continue;
            await syncPageMetaAssetRefs(tx, ownerId, pageId, m.cover ?? null, m.icon ?? null);
            result.serverVersion = cas.nextVersion;
            result.mergedPage = m;
            settled = true;
            break;
          }

          if (!settled) {
            throw new SyncRetryableError("PAGE_CAS_CONTENTION");
          }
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
        let existing = await tx.pageDocument.findFirst({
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
        } else {
          // Strict optimistic version validation with atomic CAS (no silent forceOverwrite bypass).
          let settled = false;
          for (let casAttempt = 0; casAttempt < 3; casAttempt++) {
            if (casAttempt > 0) {
              existing = await tx.pageDocument.findFirst({
                where: { pageId, ownerId },
              });
              if (!existing) throw new SyncRetryableError("DOC_MISSING_DURING_CAS");
            }

            if (existing.serverVersion === incomingVersion) {
              const searchText = extractPlainTextFromDoc(incomingDoc);
              const cas = await atomicVersionedUpdate(
                tx,
                "pageDocument",
                { id: existing.id, ownerId, serverVersion: existing.serverVersion },
                {
                  contentJson: incomingDoc,
                  searchText,
                  schemaVersion: payload.schemaVersion || existing.schemaVersion,
                  serverVersion: { increment: 1 },
                },
              );
              if (!cas.updated) continue;
              await syncDocumentReferences(tx, ownerId, pageId, incomingDoc);
              result.serverVersion = cas.nextVersion;
              settled = true;
              break;
            }

            const mergeRes = mergeTiptapDocuments({
              baseDoc: op.baseDoc || null,
              serverDoc: existing.contentJson,
              clientDoc: incomingDoc,
            });
            if (mergeRes.hasConflict) {
              result = {
                opId: op.opId,
                status: "conflict",
                entityType: "page_document",
                conflictingBlockIds: mergeRes.conflictingBlockIds,
                localDoc: mergeRes.localDoc,
                serverDoc: mergeRes.serverDoc,
                serverVersion: existing.serverVersion,
              };
              settled = true;
              break;
            }

            const searchText = extractPlainTextFromDoc(mergeRes.mergedDoc);
            const cas = await atomicVersionedUpdate(
              tx,
              "pageDocument",
              { id: existing.id, ownerId, serverVersion: existing.serverVersion },
              {
                contentJson: mergeRes.mergedDoc,
                searchText,
                serverVersion: { increment: 1 },
              },
            );
            if (!cas.updated) continue;
            await syncDocumentReferences(tx, ownerId, pageId, mergeRes.mergedDoc);
            result.serverVersion = cas.nextVersion;
            result.mergedDoc = mergeRes.mergedDoc;
            settled = true;
            break;
          }

          if (!settled) {
            throw new SyncRetryableError("DOC_CAS_CONTENTION");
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
        const incomingVersion = op.baseVersion ?? 1;
        let existing = await tx.popupDocument.findFirst({
          where: { id: popupId, ownerId },
        });
        if (!existing) {
          const searchText = extractPlainTextFromDoc(contentJson);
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
        } else {
          let settled = false;
          for (let casAttempt = 0; casAttempt < 3; casAttempt++) {
            if (casAttempt > 0) {
              existing = await tx.popupDocument.findFirst({
                where: { id: popupId, ownerId },
              });
              if (!existing) throw new SyncRetryableError("POPUP_MISSING_DURING_CAS");
            }

            if (existing.serverVersion === incomingVersion) {
              const searchText = extractPlainTextFromDoc(contentJson);
              const cas = await atomicVersionedUpdate(
                tx,
                "popupDocument",
                { id: popupId, ownerId, serverVersion: existing.serverVersion },
                {
                  title: payload.title ?? existing.title,
                  contentJson,
                  searchText,
                  sourceDocumentId: payload.sourceDocumentId ?? existing.sourceDocumentId,
                  sourceBlockId: payload.sourceBlockId ?? existing.sourceBlockId,
                  serverVersion: { increment: 1 },
                },
              );
              if (!cas.updated) continue;
              result.serverVersion = cas.nextVersion;
              settled = true;
              break;
            }

            const mergeRes = mergePopupDocuments({
              baseDoc: op.baseDoc || null,
              baseTitle:
                typeof op.baseMeta?.title === "string"
                  ? op.baseMeta.title
                  : undefined,
              serverDoc: existing.contentJson,
              serverTitle: existing.title || "",
              clientDoc: contentJson,
              clientTitle: payload.title ?? existing.title ?? "",
            });
            if (mergeRes.hasConflict) {
              result = {
                opId: op.opId,
                status: "conflict",
                entityType: "popup_document",
                conflictingBlockIds: mergeRes.conflictingBlockIds,
                conflictingFields: mergeRes.conflictingFields,
                localDoc: contentJson,
                serverDoc: existing.contentJson,
                localPopup: { title: mergeRes.localTitle, contentJson },
                serverPopup: {
                  title: existing.title || "",
                  contentJson: existing.contentJson,
                },
                serverVersion: existing.serverVersion,
              };
              settled = true;
              break;
            }

            const searchText = extractPlainTextFromDoc(mergeRes.mergedDoc);
            const cas = await atomicVersionedUpdate(
              tx,
              "popupDocument",
              { id: popupId, ownerId, serverVersion: existing.serverVersion },
              {
                title: mergeRes.mergedTitle,
                contentJson: mergeRes.mergedDoc,
                searchText,
                sourceDocumentId: payload.sourceDocumentId ?? existing.sourceDocumentId,
                sourceBlockId: payload.sourceBlockId ?? existing.sourceBlockId,
                serverVersion: { increment: 1 },
              },
            );
            if (!cas.updated) continue;
            result.serverVersion = cas.nextVersion;
            result.mergedDoc = mergeRes.mergedDoc;
            result.mergedPopup = {
              title: mergeRes.mergedTitle,
              contentJson: mergeRes.mergedDoc,
            };
            settled = true;
            break;
          }

          if (!settled) {
            throw new SyncRetryableError("POPUP_CAS_CONTENTION");
          }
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
            const updatedSrc = await tx.pageDocument.update({
              where: { id: existingSrcDoc.id },
              data: {
                contentJson: sourceDocJson,
                searchText: extractPlainTextFromDoc(sourceDocJson),
                serverVersion: { increment: 1 },
              },
            });
            result.sourceServerVersion = updatedSrc?.serverVersion;
          } else {
            const createdSrc = await tx.pageDocument.create({
              data: {
                id: sourcePageId,
                pageId: sourcePageId,
                ownerId,
                contentJson: sourceDocJson,
                searchText: extractPlainTextFromDoc(sourceDocJson),
              },
            });
            result.sourceServerVersion = createdSrc?.serverVersion ?? 1;
          }
          await syncDocumentReferences(tx, ownerId, sourcePageId, sourceDocJson);
        }

        if (targetDocJson) {
          const existingTgtDoc = await tx.pageDocument.findFirst({
            where: { pageId: targetPageId, ownerId },
            select: { id: true },
          });
          if (existingTgtDoc) {
            const updatedTgt = await tx.pageDocument.update({
              where: { id: existingTgtDoc.id },
              data: {
                contentJson: targetDocJson,
                searchText: extractPlainTextFromDoc(targetDocJson),
                serverVersion: { increment: 1 },
              },
            });
            result.targetServerVersion = updatedTgt?.serverVersion;
          } else {
            const createdTgt = await tx.pageDocument.create({
              data: {
                id: targetPageId,
                pageId: targetPageId,
                ownerId,
                contentJson: targetDocJson,
                searchText: extractPlainTextFromDoc(targetDocJson),
              },
            });
            result.targetServerVersion = createdTgt?.serverVersion ?? 1;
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
    if (err instanceof SyncRetryableError) {
      return { opId: op.opId, status: "retryable_error", error: err.message };
    }
    // Handle concurrent duplicate opId race (Prisma P2002 unique constraint on sync_op_log)
    // cleanly as idempotent deduplication instead of failing the batch!
    if (err?.code === "P2002") {
      try {
        const existingLog = await prisma.syncOpLog?.findUnique?.({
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
      } catch {
        // fall through to retryable error
      }
      return {
        opId: op.opId,
        status: "retryable_error",
        error: "UNIQUE_CONSTRAINT_RACE",
      };
    }
    throw err;
  }
}

/**
 * Executes a batch of sync operations with per-operation error isolation and
 * strict per-entity dependency ordering: if an earlier op for `(entityType, entityId)`
 * fails or conflicts, subsequent ops for that same entity in the same batch are
 * deferred while unrelated entities continue executing safely.
 */
export async function processSyncBatch(
  prisma,
  ownerId,
  ops,
  applyOpFn = applySyncOp,
) {
  const results = [];
  const blockedEntities = new Set();

  for (const op of ops) {
    const eKey = `${op.entityType}:${op.entityId}`;
    if (blockedEntities.has(eKey)) {
      results.push({
        opId: op.opId,
        status: "deferred",
        reason: "BLOCKED_BY_EARLIER_OP",
      });
      continue;
    }

    try {
      const res = await applyOpFn(prisma, ownerId, op);
      results.push(res);
      if (res?.status === "conflict" || res?.status === "retryable_error") {
        blockedEntities.add(eKey);
      }
    } catch (err) {
      blockedEntities.add(eKey);
      results.push({
        opId: op.opId,
        status: "retryable_error",
        error: err?.code || err?.message || "SYNC_OP_FAILED",
      });
    }
  }

  return results;
}
