import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { createOrUpdateShareSchema } from "@/lib/community/validators.js";
import { canPublishToCommunity } from "@/lib/community/permissions.js";
import { generateShareToken } from "@/lib/community/shareBundle.js";
import {
  extractCoverAssetIdFromPage,
  extractSummarySnippetFromDoc,
} from "@/lib/community/assetHelpers.js";
import { extractBlockSubtree } from "@/lib/community/blockExtractor.js";
import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";

/**
 * GET /api/share?pageId=...
 * Returns the authenticated owner's share links and community publish state for a page.
 */
export async function GET(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const pageId = searchParams.get("pageId")?.trim();
  if (!pageId) {
    return NextResponse.json({ error: "PAGE_ID_REQUIRED" }, { status: 400 });
  }

  const prisma = getPrisma();
  const page = await prisma.page.findFirst({
    where: { id: pageId, ownerId: user.id, deletedAt: null },
    select: {
      id: true,
      title: true,
      privacy: true,
      allowDuplicate: true,
      forksCount: true,
      ratingAvg: true,
      ratingCount: true,
      viewsCount: true,
      cover: true,
      document: { select: { contentJson: true } },
    },
  });

  if (!page) {
    return NextResponse.json({ error: "PAGE_NOT_FOUND" }, { status: 404 });
  }

  const [shareLinks, communityPosts] = await Promise.all([
    prisma.shareLink.findMany({
      where: { ownerId: user.id, pageId },
      orderBy: { createdAt: "desc" },
    }),
    prisma.communityPost.findMany({
      where: { authorId: user.id, pageId },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
  ]);

  const summaryPreview = extractSummarySnippetFromDoc(page.document?.contentJson, 220);

  return NextResponse.json(
    {
      page: {
        id: page.id,
        title: page.title,
        privacy: page.privacy,
        allowDuplicate: page.allowDuplicate,
        forksCount: page.forksCount,
        ratingAvg: page.ratingAvg,
        ratingCount: page.ratingCount,
        viewsCount: page.viewsCount,
      },
      summaryPreview,
      shareLinks,
      communityPosts,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * POST /api/share
 * Creates or updates a ShareLink (full PAGE or single BLOCK), updates Page privacy,
 * and optionally publishes an atomic CommunityPost.
 */
export async function POST(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = createOrUpdateShareSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const prisma = getPrisma();

  const page = await prisma.page.findFirst({
    where: { id: input.pageId, ownerId: user.id, deletedAt: null },
    include: { document: true },
  });

  if (!page) {
    return NextResponse.json({ error: "PAGE_NOT_FOUND" }, { status: 404 });
  }

  if (input.targetType === "BLOCK") {
    if (!input.blockId) {
      return NextResponse.json({ error: "BLOCK_ID_REQUIRED" }, { status: 400 });
    }
    const extracted = extractBlockSubtree({
      contentJson: page.document?.contentJson,
      blockId: input.blockId,
      popups: [],
    });
    if (!extracted) {
      return NextResponse.json({ error: "BLOCK_NOT_FOUND" }, { status: 404 });
    }
  }

  if (input.publishToCommunity) {
    const pubCheck = canPublishToCommunity(user);
    if (!pubCheck.allowed) {
      return NextResponse.json({ error: pubCheck.reason }, { status: 403 });
    }
  }

  const existingLink = await prisma.shareLink.findFirst({
    where: {
      ownerId: user.id,
      pageId: page.id,
      targetType: input.targetType,
      blockId: input.targetType === "BLOCK" ? input.blockId : null,
    },
    orderBy: { createdAt: "desc" },
  });

  const effectivePrivacy = input.publishToCommunity ? "PUBLIC" : input.privacy;

  let shareLink;
  if (existingLink) {
    shareLink = await prisma.shareLink.update({
      where: { id: existingLink.id },
      data: {
        privacy: effectivePrivacy,
        allowDuplicate: input.allowDuplicate,
        isActive: effectivePrivacy !== "PRIVATE",
        ...(input.titleOverride !== undefined ? { titleOverride: input.titleOverride || null } : {}),
      },
    });
  } else {
    shareLink = await prisma.shareLink.create({
      data: {
        token: generateShareToken(),
        ownerId: user.id,
        targetType: input.targetType,
        pageId: page.id,
        blockId: input.targetType === "BLOCK" ? input.blockId : null,
        titleOverride: input.titleOverride || null,
        privacy: effectivePrivacy,
        allowDuplicate: input.allowDuplicate,
        isActive: effectivePrivacy !== "PRIVATE",
      },
    });
  }

  // Keep Page-level privacy/allowDuplicate synced for full PAGE shares
  if (input.targetType === "PAGE") {
    await prisma.page.update({
      where: { id: page.id },
      data: {
        privacy: effectivePrivacy,
        allowDuplicate: input.allowDuplicate,
      },
    });
  }

  let communityPost = null;

  if (input.publishToCommunity) {
    let summarySnippet = "";
    let coverAssetId = null;
    let derivedTitle = input.titleOverride || page.title || "بدون عنوان";

    if (input.targetType === "BLOCK") {
      const extracted = extractBlockSubtree({
        contentJson: page.document?.contentJson,
        blockId: input.blockId,
        popups: [],
      });
      summarySnippet = extractSummarySnippetFromDoc(extracted?.doc, 240);
      derivedTitle = input.titleOverride || extracted?.derivedTitle || derivedTitle;
    } else {
      summarySnippet = extractSummarySnippetFromDoc(page.document?.contentJson, 240);
      coverAssetId = extractCoverAssetIdFromPage(page, page.document?.contentJson);
    }

    const cleanTags = Array.from(
      new Set(
        (input.tags || [])
          .map((t) => t.trim().replace(/^#+/, "").slice(0, 32))
          .filter(Boolean),
      ),
    ).slice(0, 6);

    const existingPost = await prisma.communityPost.findFirst({
      where: { authorId: user.id, shareLinkId: shareLink.id },
    });

    if (existingPost) {
      const wasPrivate = existingPost.privacy === "PRIVATE";
      communityPost = await prisma.communityPost.update({
        where: { id: existingPost.id },
        data: {
          title: derivedTitle,
          caption: input.caption ?? existingPost.caption,
          tags: cleanTags.length ? cleanTags : existingPost.tags,
          summarySnippet,
          coverAssetId,
          privacy: "PUBLIC",
          allowDuplicate: input.allowDuplicate,
        },
      });
      if (wasPrivate) {
        await prisma.user.update({
          where: { id: user.id },
          data: { publicPostsCount: { increment: 1 } },
        });
      }
    } else {
      communityPost = await prisma.communityPost.create({
        data: {
          authorId: user.id,
          type: input.targetType === "BLOCK" ? "SHARED_BLOCK" : "SHARED_PAGE",
          title: derivedTitle,
          caption: input.caption || "",
          tags: cleanTags,
          pageId: page.id,
          shareLinkId: shareLink.id,
          summarySnippet,
          coverAssetId,
          privacy: "PUBLIC",
          allowDuplicate: input.allowDuplicate,
        },
      });

      await prisma.user.update({
        where: { id: user.id },
        data: { publicPostsCount: { increment: 1 } },
      });

      // Notify accepted followers (non-blocking fan-out, capped cleanly)
      const followers = await prisma.follow.findMany({
        where: { followingId: user.id, status: "ACCEPTED" },
        select: { followerId: true },
        take: 500,
      });
      if (followers.length > 0) {
        await prisma.notification
          .createMany({
            data: followers.map((f) => ({
              recipientId: f.followerId,
              actorId: user.id,
              type: "NEW_POST",
              entityType: "POST",
              entityId: communityPost.id,
              metadata: {
                postTitle: derivedTitle,
                shareToken: shareLink.token,
              },
            })),
          })
          .catch(() => {});
      }
    }
  } else if (effectivePrivacy === "PRIVATE" && input.targetType === "PAGE") {
    // Switching back to PRIVATE hides any published CommunityPosts for this share link
    const updated = await prisma.communityPost.updateMany({
      where: { authorId: user.id, shareLinkId: shareLink.id, privacy: { not: "PRIVATE" } },
      data: { privacy: "PRIVATE" },
    });
    if (updated.count > 0) {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          publicPostsCount: Math.max(0, (user.publicPostsCount || 0) - updated.count),
        },
      });
    }
  }

  invalidateCommunityTags(
    [
      COMMUNITY_TAGS.share(shareLink.token),
      COMMUNITY_TAGS.feedLatest,
      COMMUNITY_TAGS.feedTop,
      user.username ? COMMUNITY_TAGS.profile(user.username) : null,
    ].filter(Boolean),
    { immediate: effectivePrivacy === "PRIVATE" },
  );

  return NextResponse.json(
    {
      shareLink,
      shareUrl: `/s/${shareLink.token}`,
      communityPost,
    },
    { status: 201 },
  );
}
