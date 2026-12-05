import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { decodeCursor, encodeCursor } from "@/lib/community/cache.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

const POST_CARD_SELECT = {
  id: true,
  authorId: true,
  type: true,
  title: true,
  caption: true,
  tags: true,
  pageId: true,
  shareLinkId: true,
  summarySnippet: true,
  coverAssetId: true,
  privacy: true,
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
      bio: true,
      image: true,
      role: true,
      accountPrivacy: true,
      followersCount: true,
      followingCount: true,
      publicPostsCount: true,
    },
  },
  shareLink: {
    select: {
      id: true,
      token: true,
      targetType: true,
      allowDuplicate: true,
      isActive: true,
    },
  },
};

/**
 * GET /api/community/feed?sort=latest|top|following&cursor=...&limit=15
 * Lightweight cursor-paginated Threads-style feed. NEVER fetches PageDocument.contentJson.
 */
export async function GET(request) {
  const { user, access, errorResponse } = await enforceMediaAccess(request, {
    requireUser: false,
    action: "VIEW_MEDIA",
    fresh: false,
  });
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const sortRaw = searchParams.get("sort") || "latest";
  const sort = ["latest", "top", "following"].includes(sortRaw) ? sortRaw : "latest";
  const limit = Math.min(25, Math.max(5, Number(searchParams.get("limit") || 15) || 15));
  const cursor = decodeCursor(searchParams.get("cursor"));

  const viewerId = user?.id || null;
  const prisma = getPrisma();

  if (sort === "following" && !viewerId) {
    return NextResponse.json({ items: [], nextCursor: null, requiresAuth: true });
  }

  let where = {
    privacy: "PUBLIC",
    author: { accountPrivacy: "PUBLIC" },
  };

  if (sort === "following" && viewerId) {
    const follows = await prisma.follow.findMany({
      where: { followerId: viewerId, status: "ACCEPTED" },
      select: { followingId: true },
    });
    const followingIds = follows.map((f) => f.followingId);
    if (followingIds.length === 0) {
      return NextResponse.json(
        { items: [], nextCursor: null },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    where = {
      privacy: "PUBLIC",
      authorId: { in: followingIds },
      author: { accountPrivacy: { not: "SOLO" } },
    };
  }

  let orderBy = [{ createdAt: "desc" }, { id: "desc" }];
  if (sort === "top") {
    orderBy = [
      { ratingAvg: "desc" },
      { ratingCount: "desc" },
      { createdAt: "desc" },
      { id: "desc" },
    ];
  }

  const cursorFilter =
    cursor?.id && cursor?.createdAt
      ? sort === "top" && typeof cursor.ratingAvg === "number"
        ? {
            OR: [
              { ratingAvg: { lt: cursor.ratingAvg } },
              {
                ratingAvg: cursor.ratingAvg,
                ratingCount: { lt: Number(cursor.ratingCount || 0) },
              },
              {
                ratingAvg: cursor.ratingAvg,
                ratingCount: Number(cursor.ratingCount || 0),
                createdAt: { lt: new Date(cursor.createdAt) },
              },
              {
                ratingAvg: cursor.ratingAvg,
                ratingCount: Number(cursor.ratingCount || 0),
                createdAt: new Date(cursor.createdAt),
                id: { lt: cursor.id },
              },
            ],
          }
        : {
            OR: [
              { createdAt: { lt: new Date(cursor.createdAt) } },
              {
                createdAt: new Date(cursor.createdAt),
                id: { lt: cursor.id },
              },
            ],
          }
      : null;

  const rows = await prisma.communityPost.findMany({
    where: cursorFilter ? { AND: [where, cursorFilter] } : where,
    orderBy,
    take: limit + 1,
    select: POST_CARD_SELECT,
  });

  const hasMore = rows.length > limit;
  const sliced = hasMore ? rows.slice(0, limit) : rows;

  const viewerRatingsMap = new Map();
  const viewerBookmarksSet = new Set();

  if (viewerId && sliced.length > 0) {
    const postIds = sliced.map((r) => r.id);
    const [ratings, bookmarks] = await Promise.all([
      prisma.rating.findMany({
        where: { raterId: viewerId, postId: { in: postIds } },
        select: { postId: true, stars: true },
      }),
      prisma.bookmark.findMany({
        where: { userId: viewerId, postId: { in: postIds } },
        select: { postId: true },
      }),
    ]);
    for (const r of ratings) {
      if (r.postId) viewerRatingsMap.set(r.postId, r.stars);
    }
    for (const b of bookmarks) {
      if (b.postId) viewerBookmarksSet.add(b.postId);
    }
  }

  const items = sliced.map((row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    caption: row.caption,
    tags: row.tags || [],
    summarySnippet: row.summarySnippet,
    coverUrl: row.coverAssetId
      ? `/api/community/posts/${encodeURIComponent(row.id)}/asset/${encodeURIComponent(row.coverAssetId)}`
      : null,
    allowDuplicate: Boolean(row.shareLink ? row.shareLink.allowDuplicate : row.allowDuplicate),
    shareToken: row.shareLink?.isActive ? row.shareLink.token : null,
    shareLinkId: row.shareLink?.id || null,
    targetType: row.shareLink?.targetType || null,
    ratingAvg: row.ratingAvg,
    ratingCount: row.ratingCount,
    forksCount: row.forksCount,
    viewsCount: row.viewsCount,
    bookmarksCount: row.bookmarksCount,
    commentsCount: row.commentsCount || 0,
    createdAt: row.createdAt,
    author: sanitizeCommunityUser(row.author),
    isOwner: Boolean(viewerId && viewerId === row.authorId),
    canModerate: Boolean(access?.canModerate),
    viewerRating: viewerRatingsMap.get(row.id) ?? null,
    isBookmarked: viewerBookmarksSet.has(row.id),
  }));

  const last = sliced[sliced.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({
          id: last.id,
          createdAt: last.createdAt.toISOString(),
          ...(sort === "top"
            ? { ratingAvg: last.ratingAvg, ratingCount: last.ratingCount }
            : {}),
        })
      : null;

  return NextResponse.json(
    { items, nextCursor },
    {
      headers: {
        "Cache-Control":
          sort === "following" || viewerId
            ? "private, no-store"
            : "public, s-maxage=30, stale-while-revalidate=120",
      },
    },
  );
}
