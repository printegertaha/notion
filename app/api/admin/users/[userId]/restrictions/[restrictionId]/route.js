import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import { assertCanManageTarget } from "@/lib/moderation/permissions.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * DELETE /api/admin/users/[userId]/restrictions/[restrictionId]
 * Super Admin revokes an active Media restriction (and clears mediaDeletedAt if lifting a full media ban).
 */
export async function DELETE(request, context) {
  const { user: actor, deviceInfo, errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const { userId, restrictionId } = await context.params;
  if (!userId || !restrictionId) {
    return NextResponse.json({ error: "INVALID_PARAMS" }, { status: 400 });
  }

  const prisma = getPrisma();
  const [targetUser, restriction] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, username: true, role: true, mediaDeletedAt: true },
    }),
    prisma.mediaRestriction.findFirst({
      where: { id: restrictionId, userId },
    }),
  ]);

  const guard = assertCanManageTarget({ actor, targetUser });
  if (!guard.ok) {
    return NextResponse.json(
      { error: guard.error },
      { status: guard.status, headers: NO_STORE_HEADERS },
    );
  }

  if (!restriction) {
    return NextResponse.json(
      { error: "RESTRICTION_NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.mediaRestriction.update({
      where: { id: restriction.id },
      data: {
        isActive: false,
        revokedAt: now,
        revokedById: actor.id,
      },
    });

    // If Super Admin lifts FULL_MEDIA_BAN on a previously media-deleted user, allow them back into media cleanly
    if (restriction.type === "FULL_MEDIA_BAN" && targetUser.mediaDeletedAt) {
      await tx.user.update({
        where: { id: targetUser.id },
        data: { mediaDeletedAt: null },
      });
    }
  });

  const targetSummary = targetUser.username
    ? `${targetUser.name} (@${targetUser.username})`
    : targetUser.name;

  await writeAuditLog(prisma, {
    actor,
    request,
    deviceInfo,
    action: "REVOKE_RESTRICTION",
    targetType: "USER",
    targetId: targetUser.id,
    targetSummary,
    targetUser,
    details: {
      restrictionId: restriction.id,
      restrictionType: restriction.type,
      originalReason: restriction.reason,
    },
  });

  return NextResponse.json(
    { revoked: true, id: restriction.id },
    { headers: NO_STORE_HEADERS },
  );
}
