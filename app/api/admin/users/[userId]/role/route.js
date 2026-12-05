import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import { assertCanManageTarget } from "@/lib/moderation/permissions.js";
import { setUserRoleSchema } from "@/lib/moderation/validators.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * PATCH /api/admin/users/[userId]/role
 * Super Admin promotes a user to MODERATOR or demotes them back to USER.
 * Protected super admin email (`taha64686@gmail.com`) can NEVER be altered.
 */
export async function PATCH(request, context) {
  const { user: actor, deviceInfo, errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const { userId } = await context.params;
  if (!userId) {
    return NextResponse.json({ error: "USER_ID_REQUIRED" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = setUserRoleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR" },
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

  const updated = await prisma.user.update({
    where: { id: targetUser.id },
    data: { role: parsed.data.role },
    select: { id: true, name: true, username: true, role: true },
  });

  const targetSummary = targetUser.username
    ? `${targetUser.name} (@${targetUser.username})`
    : targetUser.name;

  await writeAuditLog(prisma, {
    actor,
    request,
    deviceInfo,
    action: "SET_USER_ROLE",
    targetType: "USER",
    targetId: targetUser.id,
    targetSummary,
    targetUser,
    details: {
      previousRole: targetUser.role,
      nextRole: updated.role,
    },
  });

  return NextResponse.json({ user: updated }, { headers: NO_STORE_HEADERS });
}
