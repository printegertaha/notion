import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { canViewProfile, getFollowStatus } from "@/lib/community/permissions.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

/**
 * GET /api/community/profile/[username]
 * Enforces SOLO (404), PRIVATE (locked vs accepted follower), and PUBLIC full profile.
 */
export async function GET(request, context) {
  const { user, access: mediaAccess, errorResponse } = await enforceMediaAccess(
    request,
    { requireUser: false, action: "VIEW_MEDIA", fresh: false },
  );
  if (errorResponse) return errorResponse;

  const { username } = await context.params;
  const cleanUsername = decodeURIComponent(String(username || ""))
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();

  if (!cleanUsername) {
    return NextResponse.json({ error: "PROFILE_NOT_FOUND" }, { status: 404 });
  }

  const viewerId = user?.id || null;
  const prisma = getPrisma();

  const targetUser = await prisma.user.findUnique({
    where: { username: cleanUsername },
    select: {
      id: true,
      name: true,
      username: true,
      bio: true,
      image: true,
      role: true,
      mediaDeletedAt: true,
      accountPrivacy: true,
      followersCount: true,
      followingCount: true,
      publicPostsCount: true,
      profileViewsCount: true,
      createdAt: true,
    },
  });

  if (!targetUser || (targetUser.mediaDeletedAt && !mediaAccess?.isSuperAdmin)) {
    return NextResponse.json({ error: "PROFILE_NOT_FOUND" }, { status: 404 });
  }

  const followStatus =
    viewerId && viewerId !== targetUser.id
      ? await getFollowStatus(prisma, viewerId, targetUser.id)
      : null;

  const access = canViewProfile({ targetUser, viewerId, followStatus });
  if (!access.allowed) {
    return NextResponse.json({ error: "PROFILE_NOT_FOUND" }, { status: 404 });
  }

  const isOwner = Boolean(viewerId && viewerId === targetUser.id);
  const safeUser = sanitizeCommunityUser(targetUser);

  if (access.locked) {
    return NextResponse.json(
      {
        profile: safeUser,
        isOwner: false,
        locked: true,
        followStatus,
        posts: [],
        pendingRequestsCount: 0,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const [rawPosts, pendingRequestsCount] = await Promise.all([
    prisma.communityPost.findMany({
      where: {
        authorId: targetUser.id,
        privacy: "PUBLIC",
      },
      orderBy: [{ createdAt: "desc" }],
      take: 50,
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
        shareLink: {
          select: { id: true, token: true, targetType: true, isActive: true, allowDuplicate: true },
        },
      },
    }),
    isOwner
      ? prisma.follow.count({
          where: { followingId: targetUser.id, status: "PENDING" },
        })
      : Promise.resolve(0),
  ]);

  const viewerRatingsMap = new Map();
  const viewerBookmarksSet = new Set();
  if (viewerId && rawPosts.length > 0) {
    const ids = rawPosts.map((p) => p.id);
    const [ratings, bookmarks] = await Promise.all([
      prisma.rating.findMany({
        where: { raterId: viewerId, postId: { in: ids } },
        select: { postId: true, stars: true },
      }),
      prisma.bookmark.findMany({
        where: { userId: viewerId, postId: { in: ids } },
        select: { postId: true },
      }),
    ]);
    for (const r of ratings) if (r.postId) viewerRatingsMap.set(r.postId, r.stars);
    for (const b of bookmarks) if (b.postId) viewerBookmarksSet.add(b.postId);
  }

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
    author: safeUser,
    isOwner,
    canModerate: Boolean(mediaAccess?.canModerate),
    viewerRating: viewerRatingsMap.get(p.id) ?? null,
    isBookmarked: viewerBookmarksSet.has(p.id),
  }));

  return NextResponse.json(
    {
      profile: {
        ...safeUser,
        ...(isOwner ? { profileViewsCount: targetUser.profileViewsCount } : {}),
        createdAt: targetUser.createdAt,
      },
      isOwner,
      locked: false,
      followStatus,
      posts,
      pendingRequestsCount,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
