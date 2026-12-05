import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { bookmarkToggleSchema } from "@/lib/community/validators.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

/**
 * GET /api/community/bookmarks
 * Lists the authenticated user's saved community posts and shared files.
 */
export async function GET(request) {
  const { user, access, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const prisma = getPrisma();
  const rows = await prisma.bookmark.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 60,
    include: {
      post: {
        select: {
          id: true,
          type: true,
          title: true,
          caption: true,
          tags: true,
          summarySnippet: true,
          coverAssetId: true,
          allowDuplicate: true,
          ratingAvg: true,
          ratingCount: true,
          forksCount: true,
          viewsCount: true,
          bookmarksCount: true,
          commentsCount: true,
          createdAt: true,
          author: {
            select: {
              id: true,
              name: true,
              username: true,
              image: true,
              accountPrivacy: true,
            },
          },
          shareLink: {
            select: { id: true, token: true, targetType: true, isActive: true, allowDuplicate: true },
          },
        },
      },
      shareLink: {
        select: {
          id: true,
          token: true,
          targetType: true,
          titleOverride: true,
          allowDuplicate: true,
          isActive: true,
          ratingAvg: true,
          ratingCount: true,
          forksCount: true,
          createdAt: true,
          page: { select: { title: true } },
          owner: {
            select: {
              id: true,
              name: true,
              username: true,
              image: true,
              accountPrivacy: true,
            },
          },
        },
      },
    },
  });

  const items = rows
    .filter((b) => b.post || (b.shareLink && b.shareLink.isActive))
    .map((b) => {
      if (b.post) {
        return {
          bookmarkId: b.id,
          savedAt: b.createdAt,
          kind: "POST",
          post: {
            id: b.post.id,
            type: b.post.type,
            title: b.post.title,
            caption: b.post.caption,
            tags: b.post.tags || [],
            summarySnippet: b.post.summarySnippet,
            coverUrl: b.post.coverAssetId
              ? `/api/community/posts/${encodeURIComponent(b.post.id)}/asset/${encodeURIComponent(b.post.coverAssetId)}`
              : null,
            allowDuplicate: Boolean(
              b.post.shareLink ? b.post.shareLink.allowDuplicate : b.post.allowDuplicate,
            ),
            shareToken: b.post.shareLink?.isActive ? b.post.shareLink.token : null,
            shareLinkId: b.post.shareLink?.id || null,
            targetType: b.post.shareLink?.targetType || null,
            ratingAvg: b.post.ratingAvg,
            ratingCount: b.post.ratingCount,
            forksCount: b.post.forksCount,
            viewsCount: b.post.viewsCount,
            bookmarksCount: b.post.bookmarksCount,
            commentsCount: b.post.commentsCount || 0,
            createdAt: b.post.createdAt,
            author: sanitizeCommunityUser(b.post.author),
            isOwner: Boolean(user.id === b.post.author?.id),
            canModerate: Boolean(access?.canModerate),
            isBookmarked: true,
          },
        };
      }
      return {
        bookmarkId: b.id,
        savedAt: b.createdAt,
        kind: "SHARE_LINK",
        shareLink: {
          id: b.shareLink.id,
          token: b.shareLink.token,
          targetType: b.shareLink.targetType,
          title: b.shareLink.titleOverride || b.shareLink.page?.title || "ملف مشترك",
          allowDuplicate: b.shareLink.allowDuplicate,
          ratingAvg: b.shareLink.ratingAvg,
          ratingCount: b.shareLink.ratingCount,
          forksCount: b.shareLink.forksCount,
          createdAt: b.shareLink.createdAt,
          owner: sanitizeCommunityUser(b.shareLink.owner),
        },
      };
    });

  return NextResponse.json(
    { items },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * POST /api/community/bookmarks
 * Toggles a bookmark on a CommunityPost or ShareLink.
 */
export async function POST(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "INTERACT",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = bookmarkToggleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const { postId, shareLinkId } = parsed.data;
  const prisma = getPrisma();

  const existing = await prisma.bookmark.findFirst({
    where: {
      userId: user.id,
      OR: [
        ...(postId ? [{ postId }] : []),
        ...(shareLinkId ? [{ shareLinkId }] : []),
      ],
    },
  });

  if (existing) {
    await prisma.bookmark.delete({ where: { id: existing.id } });
    if (existing.postId) {
      await prisma.communityPost
        .update({
          where: { id: existing.postId },
          data: { bookmarksCount: { decrement: 1 } },
        })
        .catch(() => {});
    }
    return NextResponse.json({ bookmarked: false });
  }

  await prisma.bookmark.create({
    data: {
      userId: user.id,
      postId: postId || null,
      shareLinkId: shareLinkId || null,
    },
  });

  if (postId) {
    await prisma.communityPost
      .update({
        where: { id: postId },
        data: { bookmarksCount: { increment: 1 } },
      })
      .catch(() => {});
  }

  return NextResponse.json({ bookmarked: true }, { status: 201 });
}
