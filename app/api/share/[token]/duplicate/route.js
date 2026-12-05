import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { loadShareBundle } from "@/lib/community/shareBundle.js";
import { canDuplicateShareLink } from "@/lib/community/permissions.js";
import {
  remapAssetIdsInJson,
  remapDocIdsInJson,
  extractSummarySnippetFromDoc,
} from "@/lib/community/assetHelpers.js";
import { buildUserAssetPath } from "@/lib/storage/validation.js";
import { getStorageBucket, getSupabaseAdmin } from "@/lib/storage/supabase.js";
import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";

/**
 * POST /api/share/[token]/duplicate
 * Deep-clones a shared Page (including subpages, popups, and Supabase Storage assets)
 * or a standalone shared Block into the authenticated user's private Nosha workspace.
 */
export async function POST(_request, context) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const { token } = await context.params;
  if (!token) {
    return NextResponse.json({ error: "SHARE_NOT_FOUND" }, { status: 404 });
  }

  const prisma = getPrisma();
  const bundle = await loadShareBundle(prisma, token);
  if (!bundle || bundle.blockMissing) {
    return NextResponse.json({ error: "SHARE_NOT_FOUND" }, { status: 404 });
  }

  const check = canDuplicateShareLink({
    shareLink: bundle.shareLink,
    page: bundle.shareLink.page,
    viewerId: user.id,
  });
  if (!check.allowed) {
    return NextResponse.json(
      { error: check.reason },
      { status: check.reason === "DUPLICATE_DISABLED" ? 403 : 404 },
    );
  }

  // 1. Copy all referenced Assets in Supabase Storage into recipient's own namespace
  const sourceAssets =
    bundle.allowedAssetIds.length > 0
      ? await prisma.asset.findMany({
          where: {
            id: { in: bundle.allowedAssetIds },
            ownerId: bundle.shareLink.ownerId,
            status: "ready",
          },
        })
      : [];

  const assetIdMap = new Map();
  const clonedAssetRows = [];
  const copiedStoragePaths = [];
  const supabase = sourceAssets.length > 0 ? getSupabaseAdmin() : null;
  const bucket = getStorageBucket();

  if (sourceAssets.length > 0 && supabase) {
    try {
      for (const src of sourceAssets) {
        const newAssetId = crypto.randomUUID();
        const destPath = buildUserAssetPath(user.id, newAssetId, src.originalName);
        const { error: copyErr } = await supabase.storage
          .from(bucket)
          .copy(src.storagePath, destPath);
        if (copyErr) {
          throw new Error(`STORAGE_COPY_FAILED:${src.id}:${copyErr.message}`);
        }
        copiedStoragePaths.push(destPath);
        assetIdMap.set(src.id, newAssetId);
        clonedAssetRows.push({
          id: newAssetId,
          ownerId: user.id,
          storagePath: destPath,
          mimeType: src.mimeType,
          originalName: src.originalName,
          size: src.size,
          checksum: src.checksum,
          width: src.width,
          height: src.height,
          status: "ready",
        });
      }
    } catch (err) {
      // Rollback any already-copied objects in Supabase Storage
      if (copiedStoragePaths.length > 0) {
        await supabase.storage.from(bucket).remove(copiedStoragePaths).catch(() => {});
      }
      return NextResponse.json(
        { error: "DUPLICATE_ASSET_COPY_FAILED", detail: err?.message || "copy_failed" },
        { status: 500 },
      );
    }
  }

  // 2. Build fresh ID maps for pages, pageDocuments, and popupDocuments
  const pageIdMap = new Map();
  const docIdMap = new Map();
  const popupIdMap = new Map();

  for (const p of bundle.pages) {
    pageIdMap.set(p.id, crypto.randomUUID());
  }
  for (const d of bundle.documents) {
    docIdMap.set(d.id, crypto.randomUUID());
  }
  for (const pop of bundle.popups) {
    popupIdMap.set(pop.id, crypto.randomUUID());
  }

  const now = new Date();
  const rootNewPageId = pageIdMap.get(bundle.rootPage.id);

  // Order pages so parents always precede children
  const pagesToCreate = bundle.pages.map((p, idx) => {
    const newId = pageIdMap.get(p.id);
    const newParentId = p.parentPageId ? pageIdMap.get(p.parentPageId) || null : null;
    const remappedIcon = remapAssetIdsInJson(p.icon, assetIdMap);
    const remappedCover = remapAssetIdsInJson(p.cover, assetIdMap);
    return {
      id: newId,
      ownerId: user.id,
      parentPageId: newParentId,
      title: p.title || "نسخة بدون عنوان",
      titleDirection: p.titleDirection || "rtl",
      titleAlignment: p.titleAlignment || "right",
      icon: remappedIcon,
      cover: remappedCover,
      sortKey: idx === 0 ? `000001_${Date.now()}` : p.sortKey || `00000${idx + 1}`,
      appearance: p.appearance || { font: "default", fullWidth: false, smallText: false },
      privacy: "PRIVATE",
      allowDuplicate: true,
      serverVersion: 1,
      localRevision: 1,
      createdAt: now,
      updatedAt: now,
    };
  });

  const docsToCreate = bundle.documents.map((d) => {
    const newDocId = docIdMap.get(d.id);
    const newPageId = pageIdMap.get(d.pageId);
    let clonedContent = remapAssetIdsInJson(d.contentJson, assetIdMap);
    clonedContent = remapDocIdsInJson(clonedContent, { pageIdMap });
    return {
      id: newDocId,
      pageId: newPageId,
      ownerId: user.id,
      contentJson: clonedContent,
      searchText: extractSummarySnippetFromDoc(clonedContent, 4000),
      schemaVersion: d.schemaVersion || 1,
      serverVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
  });

  // Sort popups topologically so parent popups are created before nested child popups
  const sortedPopups = [];
  const remaining = [...bundle.popups];
  const placed = new Set();
  let guard = 0;
  while (remaining.length > 0 && guard < 200) {
    guard++;
    let progressed = false;
    for (let i = 0; i < remaining.length; ) {
      const pop = remaining[i];
      if (!pop.parentPopupDocumentId || placed.has(pop.parentPopupDocumentId)) {
        sortedPopups.push(pop);
        placed.add(pop.id);
        remaining.splice(i, 1);
        progressed = true;
      } else {
        i++;
      }
    }
    if (!progressed) {
      sortedPopups.push(...remaining);
      break;
    }
  }

  const popupsToCreate = sortedPopups.map((pop) => {
    const newPopId = popupIdMap.get(pop.id);
    const newSourceDocId =
      docIdMap.get(pop.sourceDocumentId) || docsToCreate[0]?.id || rootNewPageId;
    const newParentPopId = pop.parentPopupDocumentId
      ? popupIdMap.get(pop.parentPopupDocumentId) || null
      : null;
    let clonedContent = remapAssetIdsInJson(pop.contentJson, assetIdMap);
    clonedContent = remapDocIdsInJson(clonedContent, { pageIdMap });
    return {
      id: newPopId,
      ownerId: user.id,
      sourceDocumentId: newSourceDocId,
      sourceBlockId: pop.sourceBlockId,
      parentPopupDocumentId: newParentPopId,
      title: pop.title || "",
      contentJson: clonedContent,
      searchText: extractSummarySnippetFromDoc(clonedContent, 2000),
      schemaVersion: pop.schemaVersion || 1,
      serverVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
  });

  // 3. Execute atomic PostgreSQL transaction
  try {
    await prisma.$transaction(async (tx) => {
      if (clonedAssetRows.length > 0) {
        await tx.asset.createMany({ data: clonedAssetRows });
      }

      for (const pageRow of pagesToCreate) {
        await tx.page.create({ data: pageRow });
      }

      for (const docRow of docsToCreate) {
        await tx.pageDocument.create({ data: docRow });
      }

      for (const popRow of popupsToCreate) {
        await tx.popupDocument.create({ data: popRow });
      }

      await tx.forkRecord.create({
        data: {
          sourceOwnerId: bundle.shareLink.ownerId,
          forkedById: user.id,
          sourcePageId: bundle.shareLink.pageId,
          shareLinkId: bundle.shareLink.id,
          postId: bundle.linkedPost?.id || null,
          clonedPageId: rootNewPageId,
          targetType: bundle.shareLink.targetType,
          sourceTitle: bundle.rootPage.title || "بدون عنوان",
        },
      });

      await tx.shareLink.update({
        where: { id: bundle.shareLink.id },
        data: { forksCount: { increment: 1 } },
      });

      await tx.page.update({
        where: { id: bundle.shareLink.pageId },
        data: { forksCount: { increment: 1 } },
      });

      if (bundle.linkedPost?.id) {
        await tx.communityPost.update({
          where: { id: bundle.linkedPost.id },
          data: { forksCount: { increment: 1 } },
        });
      }

      if (bundle.shareLink.ownerId !== user.id) {
        await tx.notification.create({
          data: {
            recipientId: bundle.shareLink.ownerId,
            actorId: user.id,
            type: "NEW_FORK",
            entityType: "SHARE_LINK",
            entityId: bundle.shareLink.id,
            metadata: {
              sourceTitle: bundle.rootPage.title || "بدون عنوان",
              shareToken: bundle.shareLink.token,
              targetType: bundle.shareLink.targetType,
            },
          },
        });
      }
    });
  } catch (err) {
    if (supabase && copiedStoragePaths.length > 0) {
      await supabase.storage.from(bucket).remove(copiedStoragePaths).catch(() => {});
    }
    return NextResponse.json(
      { error: "DUPLICATE_TRANSACTION_FAILED", detail: err?.message || "tx_failed" },
      { status: 500 },
    );
  }

  invalidateCommunityTags([
    COMMUNITY_TAGS.share(bundle.shareLink.token),
    COMMUNITY_TAGS.feedLatest,
    COMMUNITY_TAGS.feedTop,
    bundle.owner?.username ? COMMUNITY_TAGS.profile(bundle.owner.username) : null,
  ].filter(Boolean));

  return NextResponse.json(
    {
      clonedRootPageId: rootNewPageId,
      pages: pagesToCreate,
      pageDocuments: docsToCreate,
      popupDocuments: popupsToCreate,
      assets: clonedAssetRows,
    },
    { status: 201 },
  );
}
