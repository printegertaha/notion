import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

/**
 * GET /api/community/analytics
 * Owner-only private insights: KPIs, who copied/forked my files, who viewed my profile/files,
 * and pending follow requests.
 */
export async function GET(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const prisma = getPrisma();

  const [forks, views, pendingFollows, ratingAgg, totalForksCount] =
    await Promise.all([
      prisma.forkRecord.findMany({
        where: { sourceOwnerId: user.id },
        orderBy: { createdAt: "desc" },
        take: 40,
        include: {
          forkedBy: {
            select: {
              id: true,
              name: true,
              username: true,
              image: true,
              accountPrivacy: true,
            },
          },
          shareLink: { select: { token: true } },
        },
      }),
      prisma.viewEvent.findMany({
        where: { ownerId: user.id },
        orderBy: { createdAt: "desc" },
        take: 40,
        include: {
          viewer: {
            select: {
              id: true,
              name: true,
              username: true,
              image: true,
              accountPrivacy: true,
            },
          },
        },
      }),
      prisma.follow.findMany({
        where: { followingId: user.id, status: "PENDING" },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: {
          follower: {
            select: {
              id: true,
              name: true,
              username: true,
              bio: true,
              image: true,
              accountPrivacy: true,
            },
          },
        },
      }),
      prisma.rating.aggregate({
        where: {
          OR: [
            { post: { authorId: user.id } },
            { shareLink: { ownerId: user.id } },
          ],
        },
        _avg: { stars: true },
        _count: { stars: true },
      }),
      prisma.forkRecord.count({ where: { sourceOwnerId: user.id } }),
    ]);

  return NextResponse.json(
    {
      kpis: {
        profileViewsCount: user.profileViewsCount || 0,
        followersCount: user.followersCount || 0,
        publicPostsCount: user.publicPostsCount || 0,
        totalForksCount,
        ratingAvg: Number((ratingAgg._avg.stars || 0).toFixed(2)),
        ratingCount: ratingAgg._count.stars || 0,
      },
      forks: forks.map((f) => ({
        id: f.id,
        sourceTitle: f.sourceTitle,
        targetType: f.targetType,
        shareToken: f.shareLink?.token || null,
        createdAt: f.createdAt,
        forkedBy: sanitizeCommunityUser(f.forkedBy),
      })),
      views: views.map((v) => ({
        id: v.id,
        targetType: v.targetType,
        targetId: v.targetId,
        dayBucket: v.dayBucket,
        createdAt: v.createdAt,
        viewer: v.viewer ? sanitizeCommunityUser(v.viewer) : null,
      })),
      pendingFollows: pendingFollows.map((f) => ({
        id: f.id,
        createdAt: f.createdAt,
        follower: sanitizeCommunityUser(f.follower),
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
