import crypto from "node:crypto";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { extractAssetIdsFromPageBundle } from "@/lib/community/assetHelpers.js";
import { extractBlockSubtree } from "@/lib/community/blockExtractor.js";
import { isValidUuid } from "@/lib/storage/validation.js";

const MAX_SUBPAGE_DEPTH = 8;
const MAX_SHARED_PAGES = 60;

export function generateShareToken() {
  return crypto.randomBytes(12).toString("base64url");
}

/**
 * Loads a complete read-only bundle for a ShareLink token.
 * - For targetType === "BLOCK": extracts ONLY that block subtree, its scoped popups, and its scoped assets.
 * - For targetType === "PAGE": loads the root page, non-deleted descendant subpages (BFS), all their documents & popups, and scoped assets.
 */
export async function loadShareBundle(prisma, token) {
  if (!token || typeof token !== "string") return null;

  const shareLink = await prisma.shareLink.findUnique({
    where: { token },
    include: {
      owner: {
        select: {
          id: true,
          name: true,
          username: true,
          bio: true,
          image: true,
          accountPrivacy: true,
          followersCount: true,
          followingCount: true,
          publicPostsCount: true,
        },
      },
      page: {
        include: {
          document: true,
        },
      },
      communityPosts: {
        where: { privacy: { not: "PRIVATE" } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          ratingAvg: true,
          ratingCount: true,
          forksCount: true,
          viewsCount: true,
        },
      },
    },
  });

  if (!shareLink || !shareLink.page) return null;

  const rootPage = shareLink.page;
  const owner = sanitizeCommunityUser(shareLink.owner);

  if (shareLink.targetType === "BLOCK") {
    const doc = rootPage.document;
    const rawPopups = doc
      ? await prisma.popupDocument.findMany({
          where: {
            ownerId: shareLink.ownerId,
            sourceDocumentId: doc.id,
          },
          orderBy: { createdAt: "asc" },
        })
      : [];

    const extracted = extractBlockSubtree({
      contentJson: doc?.contentJson || { type: "doc", content: [{ type: "paragraph" }] },
      blockId: shareLink.blockId,
      popups: rawPopups,
    });

    if (!extracted) {
      return {
        shareLink,
        owner,
        rootPage,
        blockMissing: true,
        pages: [],
        documents: [],
        popups: [],
        allowedAssetIds: [],
        linkedPost: shareLink.communityPosts?.[0] || null,
      };
    }

    const syntheticRootPage = {
      id: rootPage.id,
      parentPageId: null,
      title: shareLink.titleOverride || extracted.derivedTitle,
      titleDirection: rootPage.titleDirection || "rtl",
      titleAlignment: rootPage.titleAlignment || "right",
      icon: null,
      cover: null,
      sortKey: rootPage.sortKey,
      appearance: rootPage.appearance,
      updatedAt: rootPage.updatedAt,
    };

    const syntheticDoc = {
      id: doc?.id || rootPage.id,
      pageId: rootPage.id,
      contentJson: extracted.doc,
      schemaVersion: doc?.schemaVersion || 1,
    };

    return {
      shareLink,
      owner,
      rootPage: syntheticRootPage,
      blockMissing: false,
      pages: [syntheticRootPage],
      documents: [syntheticDoc],
      popups: extracted.popups,
      allowedAssetIds: extracted.assetIds,
      linkedPost: shareLink.communityPosts?.[0] || null,
    };
  }

  // targetType === "PAGE": load root + non-deleted descendants via BFS
  const allPages = [rootPage];
  const visited = new Set([rootPage.id]);
  let frontier = [rootPage.id];
  let depth = 0;

  while (frontier.length > 0 && depth < MAX_SUBPAGE_DEPTH && allPages.length < MAX_SHARED_PAGES) {
    const children = await prisma.page.findMany({
      where: {
        ownerId: shareLink.ownerId,
        parentPageId: { in: frontier },
        deletedAt: null,
      },
      include: { document: true },
      orderBy: [{ sortKey: "asc" }, { createdAt: "asc" }],
    });
    const nextFrontier = [];
    for (const child of children) {
      if (visited.has(child.id) || allPages.length >= MAX_SHARED_PAGES) continue;
      visited.add(child.id);
      allPages.push(child);
      nextFrontier.push(child.id);
    }
    frontier = nextFrontier;
    depth++;
  }

  const cleanPages = allPages.map((p) => ({
    id: p.id,
    parentPageId: p.id === rootPage.id ? null : p.parentPageId,
    title: p.id === rootPage.id && shareLink.titleOverride ? shareLink.titleOverride : p.title,
    titleDirection: p.titleDirection || "rtl",
    titleAlignment: p.titleAlignment || "right",
    icon: p.icon || null,
    cover: p.cover || null,
    sortKey: p.sortKey,
    appearance: p.appearance || {},
    updatedAt: p.updatedAt,
  }));

  const documents = allPages.map((p) => ({
    id: p.document?.id || `doc_${p.id}`,
    pageId: p.id,
    contentJson: p.document?.contentJson || { type: "doc", content: [{ type: "paragraph" }] },
    schemaVersion: p.document?.schemaVersion || 1,
  }));

  const docIds = allPages.map((p) => p.document?.id).filter(Boolean);
  const popups =
    docIds.length > 0
      ? await prisma.popupDocument.findMany({
          where: {
            ownerId: shareLink.ownerId,
            sourceDocumentId: { in: docIds },
          },
          orderBy: { createdAt: "asc" },
        })
      : [];

  const allowedAssetIds = extractAssetIdsFromPageBundle({
    pages: cleanPages,
    documents,
    popups,
  }).filter((id) => isValidUuid(id));

  return {
    shareLink,
    owner,
    rootPage: cleanPages[0],
    blockMissing: false,
    pages: cleanPages,
    documents,
    popups,
    allowedAssetIds,
    linkedPost: shareLink.communityPosts?.[0] || null,
  };
}
