import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

/**
 * GET /api/community/search?q=...
 * Searches non-SOLO users by @username or name (max 10) and PUBLIC CommunityPosts (max 15).
 */
export async function GET(request) {
  const { user, access, errorResponse } = await enforceMediaAccess(request, {
    requireUser: false,
    action: "VIEW_MEDIA",
    fresh: false,
  });
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const rawQ = (searchParams.get("q") || "").trim();
  const cleanQ = rawQ.replace(/^@+/, "");

  if (!cleanQ) {
    return NextResponse.json({ users: [], posts: [] });
  }

  const viewerId = user?.id || null;
  const prisma = getPrisma();

  const [rawUsers, rawPosts] = await Promise.all([
    prisma.user.findMany({
      where: {
        accountPrivacy: { not: "SOLO" },
        mediaDeletedAt: null,
        ...(viewerId ? { id: { not: viewerId } } : {}),
        OR: [
          { username: { contains: cleanQ, mode: "insensitive" } },
          { name: { contains: cleanQ, mode: "insensitive" } },
        ],
      },
      take: 10,
      orderBy: [{ followersCount: "desc" }, { createdAt: "desc" }],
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
    }),
    prisma.communityPost.findMany({
      where: {
        privacy: "PUBLIC",
        author: { accountPrivacy: "PUBLIC" },
        OR: [
          { title: { contains: cleanQ, mode: "insensitive" } },
          { caption: { contains: cleanQ, mode: "insensitive" } },
          { summarySnippet: { contains: cleanQ, mode: "insensitive" } },
          { tags: { has: cleanQ } },
        ],
      },
      take: 15,
      orderBy: [{ ratingAvg: "desc" }, { createdAt: "desc" }],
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
    }),
  ]);

  let followMap = new Map();
  if (viewerId && rawUsers.length > 0) {
    const follows = await prisma.follow.findMany({
      where: {
        followerId: viewerId,
        followingId: { in: rawUsers.map((u) => u.id) },
      },
      select: { followingId: true, status: true },
    });
    followMap = new Map(follows.map((f) => [f.followingId, f.status]));
  }

  const users = rawUsers.map((u) => ({
    ...sanitizeCommunityUser(u),
    followStatus: followMap.get(u.id) || null,
  }));

  const posts = rawPosts.map((p) => ({
    id: p.id,
    type: p.type,
    title: p.title,
    caption: p.caption,
    tags: p.tags || [],
    summarySnippet: p.summarySnippet,
    coverUrl: p.coverAssetId
      ? `/api/community/posts/${encodeURIComponent(p.id)}/asset/${encodeURIComponent(p.coverAssetId)}`
      : null,
    allowDuplicate: Boolean(p.shareLink ? p.shareLink.allowDuplicate : p.allowDuplicate),
    shareToken: p.shareLink?.isActive ? p.shareLink.token : null,
    shareLinkId: p.shareLink?.id || null,
    targetType: p.shareLink?.targetType || null,
    ratingAvg: p.ratingAvg,
    ratingCount: p.ratingCount,
    forksCount: p.forksCount,
    viewsCount: p.viewsCount,
    bookmarksCount: p.bookmarksCount,
    commentsCount: p.commentsCount || 0,
    createdAt: p.createdAt,
    author: sanitizeCommunityUser(p.author),
    isOwner: Boolean(viewerId && viewerId === p.author?.id),
    canModerate: Boolean(access?.canModerate),
  }));

  return NextResponse.json(
    { users, posts },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
