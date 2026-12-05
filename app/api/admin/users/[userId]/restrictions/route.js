import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import {
  assertCanManageTarget,
  computeRestrictionExpiry,
} from "@/lib/moderation/permissions.js";
import { createRestrictionSchema } from "@/lib/moderation/validators.js";
import { markUserDevicesBanned } from "@/lib/moderation/device.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * POST /api/admin/users/[userId]/restrictions
 * Super Admin applies a granular Media restriction (FULL_MEDIA_BAN | MEDIA_READ_ONLY | POST_BAN | ISSUE_BAN)
 * with custom duration or permanent expiry. Study workspace is NEVER affected.
 * Marks all devices belonging to the banned user with `hadPriorBan = true`.
 */
export async function POST(request, context) {
  const { user: actor, deviceInfo, errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const { userId } = await context.params;
  if (!userId) {
    return NextResponse.json({ error: "USER_ID_REQUIRED" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createRestrictionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const targetUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, username: true, role: true },
  });

  const guard = assertCanManageTarget({ actor, targetUser });
  if (!guard.ok) {
    return NextResponse.json(
      { error: guard.error },
      { status: guard.status, headers: NO_STORE_HEADERS },
    );
  }

  const expiry = computeRestrictionExpiry({
    durationKey: parsed.data.durationKey,
    customHours: parsed.data.customHours,
    customDays: parsed.data.customDays,
    customExpiresAt: parsed.data.customExpiresAt,
  });

  if (!expiry.ok) {
    return NextResponse.json(
      { error: expiry.error },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const now = new Date();
  const deviceSnapshot = await markUserDevicesBanned(prisma, targetUser.id);

  // Replace any older active restriction of the exact same type so the latest duration wins cleanly
  const created = await prisma.$transaction(async (tx) => {
    await tx.mediaRestriction.updateMany({
      where: {
        userId: targetUser.id,
        type: parsed.data.type,
        isActive: true,
      },
      data: {
        isActive: false,
        revokedAt: now,
        revokedById: actor.id,
      },
    });

    return tx.mediaRestriction.create({
      data: {
        userId: targetUser.id,
        type: parsed.data.type,
        reason: parsed.data.reason?.trim() || null,
        expiresAt: expiry.expiresAt,
        isActive: true,
        createdById: actor.id,
        deviceSnapshot: deviceSnapshot || undefined,
      },
    });
  });

  const targetSummary = targetUser.username
    ? `${targetUser.name} (@${targetUser.username})`
    : targetUser.name;

  await writeAuditLog(prisma, {
    actor,
    request,
    deviceInfo,
    action: "BAN_USER_MEDIA",
    targetType: "USER",
    targetId: targetUser.id,
    targetSummary,
    targetUser,
    details: {
      restrictionId: created.id,
      restrictionType: created.type,
      durationKey: parsed.data.durationKey,
      durationLabel: expiry.durationLabel,
      expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
      reason: created.reason,
      targetDeviceSnapshot: deviceSnapshot || null,
    },
  });

  return NextResponse.json(
    { restriction: created },
    { status: 201, headers: NO_STORE_HEADERS },
  );
}
