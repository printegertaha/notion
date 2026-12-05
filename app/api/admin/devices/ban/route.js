import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import {
  computeRestrictionExpiry,
  isProtectedSuperAdminEmail,
} from "@/lib/moderation/permissions.js";
import { banDeviceSchema } from "@/lib/moderation/validators.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * POST /api/admin/devices/ban
 * Super Admin bans a deviceKey from Media (Community + Issues) across ALL accounts on that device.
 * Study workspace remains unaffected. Never allows banning a device linked to `taha64686@gmail.com`.
 */
export async function POST(request) {
  const { user: actor, deviceInfo, errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = banDeviceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const { deviceKey } = parsed.data;

  // Prevent Super Admin from banning their own current device
  if (deviceInfo?.deviceKey && deviceInfo.deviceKey === deviceKey) {
    return NextResponse.json(
      { error: "CANNOT_BAN_OWN_DEVICE" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const linkedDevices = await prisma.userDevice.findMany({
    where: { deviceKey },
    include: {
      user: { select: { id: true, name: true, username: true, email: true } },
    },
    orderBy: { lastSeenAt: "desc" },
  });

  // Never allow banning any device used by the protected super admin account
  for (const row of linkedDevices) {
    const email = row.user?.email || row.userEmailSnapshot || "";
    if (isProtectedSuperAdminEmail(email)) {
      return NextResponse.json(
        { error: "PROTECTED_SUPER_ADMIN_DEVICE" },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }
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

  const latest = linkedDevices[0] || null;
  const sourceAccount = latest?.user || null;

  const banned = await prisma.bannedDevice.upsert({
    where: { deviceKey },
    update: {
      deviceLabel: latest?.deviceLabel || "جهاز محظور",
      deviceType: latest?.deviceType || null,
      osName: latest?.osName || null,
      browserName: latest?.browserName || null,
      lastIp: latest?.lastIp || null,
      sourceUserId: parsed.data.sourceUserId || sourceAccount?.id || latest?.userId || null,
      sourceName: sourceAccount?.name || latest?.userNameSnapshot || null,
      sourceUsername: sourceAccount?.username || latest?.usernameSnapshot || null,
      reason: parsed.data.reason?.trim() || "تم حظر هذا الجهاز من دخول الميديا.",
      expiresAt: expiry.expiresAt,
      isActive: true,
      createdById: actor.id,
      revokedById: null,
      revokedAt: null,
    },
    create: {
      deviceKey,
      deviceLabel: latest?.deviceLabel || "جهاز محظور",
      deviceType: latest?.deviceType || null,
      osName: latest?.osName || null,
      browserName: latest?.browserName || null,
      lastIp: latest?.lastIp || null,
      sourceUserId: parsed.data.sourceUserId || sourceAccount?.id || latest?.userId || null,
      sourceName: sourceAccount?.name || latest?.userNameSnapshot || null,
      sourceUsername: sourceAccount?.username || latest?.usernameSnapshot || null,
      reason: parsed.data.reason?.trim() || "تم حظر هذا الجهاز من دخول الميديا.",
      expiresAt: expiry.expiresAt,
      isActive: true,
      createdById: actor.id,
    },
  });

  // Also ensure UserDevice rows for this deviceKey reflect ban history
  await prisma.userDevice.updateMany({
    where: { deviceKey },
    data: {
      hadPriorBan: true,
      banCount: { increment: 1 },
      lastBannedAt: new Date(),
    },
  });

  await writeAuditLog(prisma, {
    actor,
    request,
    deviceInfo,
    action: "BAN_DEVICE",
    targetType: "DEVICE",
    targetId: banned.id,
    targetSummary: banned.deviceLabel,
    targetUser: sourceAccount || null,
    details: {
      deviceKey,
      durationKey: parsed.data.durationKey,
      durationLabel: expiry.durationLabel,
      expiresAt: banned.expiresAt ? banned.expiresAt.toISOString() : null,
      reason: banned.reason,
      linkedAccountsCount: linkedDevices.length,
    },
  });

  return NextResponse.json({ ban: banned }, { status: 201, headers: NO_STORE_HEADERS });
}
