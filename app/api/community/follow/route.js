import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { followActionSchema } from "@/lib/community/validators.js";
import { resolveFollowAction } from "@/lib/community/permissions.js";
import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";

/**
 * POST /api/community/follow
 * Toggles follow / follow-request / unfollow / cancel-request against `targetUserId`.
 */
export async function POST(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "INTERACT",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = followActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const { targetUserId } = parsed.data;
  const prisma = getPrisma();

  const targetUser = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, username: true, accountPrivacy: true, followersCount: true },
  });

  const existing = await prisma.follow.findUnique({
    where: {
      followerId_followingId: {
        followerId: user.id,
        followingId: targetUserId,
      },
    },
  });

  // Toggle OFF: unfollow or cancel pending request
  if (existing) {
    await prisma.$transaction(async (tx) => {
      await tx.follow.delete({ where: { id: existing.id } });
      if (existing.status === "ACCEPTED") {
        await tx.user.update({
          where: { id: targetUserId },
          data: {
            followersCount: Math.max(0, (targetUser?.followersCount || 1) - 1),
          },
        });
        await tx.user.update({
          where: { id: user.id },
          data: {
            followingCount: Math.max(0, (user.followingCount || 1) - 1),
          },
        });
      }
    });

    invalidateCommunityTags(
      [
        targetUser?.username ? COMMUNITY_TAGS.profile(targetUser.username) : null,
        user.username ? COMMUNITY_TAGS.profile(user.username) : null,
      ].filter(Boolean),
    );

    return NextResponse.json({ status: null, unfollowed: true });
  }

  const action = resolveFollowAction({ targetUser, viewerId: user.id });
  if (!action.allowed) {
    return NextResponse.json(
      { error: action.reason },
      { status: action.reason === "NOT_FOUND" ? 404 : 403 },
    );
  }

  const created = await prisma.$transaction(async (tx) => {
    const f = await tx.follow.create({
      data: {
        followerId: user.id,
        followingId: targetUser.id,
        status: action.status,
      },
    });

    if (action.status === "ACCEPTED") {
      await tx.user.update({
        where: { id: targetUser.id },
        data: { followersCount: { increment: 1 } },
      });
      await tx.user.update({
        where: { id: user.id },
        data: { followingCount: { increment: 1 } },
      });
    }

    await tx.notification.create({
      data: {
        recipientId: targetUser.id,
        actorId: user.id,
        type: action.status === "PENDING" ? "FOLLOW_REQUEST" : "NEW_FOLLOW",
        entityType: "FOLLOW",
        entityId: f.id,
        metadata: {
          followId: f.id,
          followerUsername: user.username,
        },
      },
    });

    return f;
  });

  invalidateCommunityTags(
    [
      targetUser.username ? COMMUNITY_TAGS.profile(targetUser.username) : null,
      user.username ? COMMUNITY_TAGS.profile(user.username) : null,
    ].filter(Boolean),
  );

  return NextResponse.json({ status: created.status, followId: created.id }, { status: 201 });
}
