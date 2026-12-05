import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * DELETE /api/admin/devices/[banId]
 * Super Admin lifts an active device-level Media ban.
 */
export async function DELETE(request, context) {
  const { user: actor, deviceInfo, errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const { banId } = await context.params;
  if (!banId) {
    return NextResponse.json({ error: "BAN_ID_REQUIRED" }, { status: 400 });
  }

  const prisma = getPrisma();
  const existing = await prisma.bannedDevice.findUnique({ where: { id: banId } });
  if (!existing) {
    return NextResponse.json(
      { error: "DEVICE_BAN_NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  await prisma.bannedDevice.update({
    where: { id: existing.id },
    data: {
      isActive: false,
      revokedAt: new Date(),
      revokedById: actor.id,
    },
  });

  await writeAuditLog(prisma, {
    actor,
    request,
    deviceInfo,
    action: "UNBAN_DEVICE",
    targetType: "DEVICE",
    targetId: existing.id,
    targetSummary: existing.deviceLabel,
    details: {
      deviceKey: existing.deviceKey,
      originalReason: existing.reason,
    },
  });

  return NextResponse.json(
    { unbanned: true, id: existing.id },
    { headers: NO_STORE_HEADERS },
  );
}
