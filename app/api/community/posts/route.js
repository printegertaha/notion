import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { createPostSchema } from "@/lib/community/validators.js";
import { canPublishToCommunity } from "@/lib/community/permissions.js";
import { generateShareToken } from "@/lib/community/shareBundle.js";
import {
  extractCoverAssetIdFromPage,
  extractSummarySnippetFromDoc,
} from "@/lib/community/assetHelpers.js";
import { extractBlockSubtree } from "@/lib/community/blockExtractor.js";
import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";

/**
 * POST /api/community/posts
 * Creates a TEXT_POST, SHARED_PAGE, or SHARED_BLOCK inside Nosha Community.
 * Rejects SOLO users with 403 { error: "ACCOUNT_IS_SOLO" }.
 */
export async function POST(request) {
  const { user, access, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "CREATE_POST",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const pubCheck = canPublishToCommunity(user);
  if (!pubCheck.allowed) {
    return NextResponse.json({ error: pubCheck.reason }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createPostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const prisma = getPrisma();
  const cleanTags = Array.from(
    new Set(
      (input.tags || [])
        .map((t) => t.trim().replace(/^#+/, "").slice(0, 32))
        .filter(Boolean),
    ),
  ).slice(0, 6);

  let shareLink = null;
  let summarySnippet = null;
  let coverAssetId = null;
  let title = input.title?.trim() || null;

  if (input.type === "SHARED_PAGE" || input.type === "SHARED_BLOCK") {
    const page = await prisma.page.findFirst({
      where: { id: input.pageId, ownerId: user.id, deletedAt: null },
      include: { document: true },
    });
    if (!page) {
      return NextResponse.json({ error: "PAGE_NOT_FOUND" }, { status: 404 });
    }

    const targetType = input.type === "SHARED_BLOCK" ? "BLOCK" : "PAGE";
    if (targetType === "BLOCK") {
      const extracted = extractBlockSubtree({
        contentJson: page.document?.contentJson,
        blockId: input.blockId,
        popups: [],
      });
      if (!extracted) {
        return NextResponse.json({ error: "BLOCK_NOT_FOUND" }, { status: 404 });
      }
      summarySnippet = extractSummarySnippetFromDoc(extracted.doc, 240);
      title = title || extracted.derivedTitle;
    } else {
      summarySnippet = extractSummarySnippetFromDoc(page.document?.contentJson, 240);
      coverAssetId = extractCoverAssetIdFromPage(page, page.document?.contentJson);
      title = title || page.title || "بدون عنوان";
    }

    const existingLink = await prisma.shareLink.findFirst({
      where: {
        ownerId: user.id,
        pageId: page.id,
        targetType,
        blockId: targetType === "BLOCK" ? input.blockId : null,
      },
      orderBy: { createdAt: "desc" },
    });

    if (existingLink) {
      shareLink = await prisma.shareLink.update({
        where: { id: existingLink.id },
        data: {
          privacy: "PUBLIC",
          allowDuplicate: input.allowDuplicate,
          isActive: true,
        },
      });
    } else {
      shareLink = await prisma.shareLink.create({
        data: {
          token: generateShareToken(),
          ownerId: user.id,
          targetType,
          pageId: page.id,
          blockId: targetType === "BLOCK" ? input.blockId : null,
          titleOverride: title,
          privacy: "PUBLIC",
          allowDuplicate: input.allowDuplicate,
          isActive: true,
        },
      });
    }

    if (targetType === "PAGE") {
      await prisma.page.update({
        where: { id: page.id },
        data: { privacy: "PUBLIC", allowDuplicate: input.allowDuplicate },
      });
    }
  }

  const created = await prisma.communityPost.create({
    data: {
      authorId: user.id,
      type: input.type,
      title,
      caption: input.caption.trim(),
      tags: cleanTags,
      pageId: input.pageId || null,
      shareLinkId: shareLink?.id || null,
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

  // Notify ACCEPTED followers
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
          entityId: created.id,
          metadata: {
            postTitle: title || input.caption.slice(0, 60),
            shareToken: shareLink?.token || null,
          },
        })),
      })
      .catch(() => {});
  }

  invalidateCommunityTags(
    [
      COMMUNITY_TAGS.feedLatest,
      COMMUNITY_TAGS.feedTop,
      user.username ? COMMUNITY_TAGS.profile(user.username) : null,
    ].filter(Boolean),
  );

  return NextResponse.json(
    {
      post: {
        id: created.id,
        type: created.type,
        title: created.title,
        caption: created.caption,
        tags: created.tags,
        summarySnippet: created.summarySnippet,
        coverUrl: created.coverAssetId
          ? `/api/community/posts/${encodeURIComponent(created.id)}/asset/${encodeURIComponent(created.coverAssetId)}`
          : null,
        allowDuplicate: created.allowDuplicate,
        shareToken: shareLink?.token || null,
        shareLinkId: shareLink?.id || null,
        targetType: shareLink?.targetType || null,
        ratingAvg: 0,
        ratingCount: 0,
        forksCount: 0,
        viewsCount: 0,
        bookmarksCount: 0,
        commentsCount: 0,
        createdAt: created.createdAt,
        author: sanitizeCommunityUser(user),
        isOwner: true,
        canModerate: Boolean(access?.canModerate),
        viewerRating: null,
        isBookmarked: false,
      },
    },
    { status: 201 },
  );
}
