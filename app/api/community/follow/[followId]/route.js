import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { followDecisionSchema } from "@/lib/community/validators.js";
import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";

/**
 * PATCH /api/community/follow/[followId]
 * Target user accepts or rejects a PENDING follow request.
 */
export async function PATCH(request, context) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "INTERACT",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const { followId } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = followDecisionSchema.safeParse(body);
  if (!parsed.success || !followId) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const prisma = getPrisma();
  const follow = await prisma.follow.findUnique({
    where: { id: followId },
  });

  if (!follow || follow.followingId !== user.id || follow.status !== "PENDING") {
    return NextResponse.json({ error: "REQUEST_NOT_FOUND" }, { status: 404 });
  }

  if (parsed.data.action === "REJECT") {
    await prisma.follow.delete({ where: { id: follow.id } });
    await prisma.notification
      .updateMany({
        where: { recipientId: user.id, entityId: follow.id, type: "FOLLOW_REQUEST" },
        data: { isRead: true },
      })
      .catch(() => {});
    return NextResponse.json({ status: "REJECTED" });
  }

  await prisma.$transaction(async (tx) => {
    await tx.follow.update({
      where: { id: follow.id },
      data: { status: "ACCEPTED" },
    });
    await tx.user.update({
      where: { id: user.id },
      data: { followersCount: { increment: 1 } },
    });
    await tx.user.update({
      where: { id: follow.followerId },
      data: { followingCount: { increment: 1 } },
    });
    await tx.notification.updateMany({
      where: { recipientId: user.id, entityId: follow.id, type: "FOLLOW_REQUEST" },
      data: { isRead: true },
    });
    await tx.notification.create({
      data: {
        recipientId: follow.followerId,
        actorId: user.id,
        type: "FOLLOW_ACCEPTED",
        entityType: "USER",
        entityId: user.id,
        metadata: { username: user.username },
      },
    });
  });

  invalidateCommunityTags(
    [user.username ? COMMUNITY_TAGS.profile(user.username) : null].filter(Boolean),
  );

  return NextResponse.json({ status: "ACCEPTED" });
}
