import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import { assertCanManageTarget } from "@/lib/moderation/permissions.js";
import { accountActionSchema } from "@/lib/moderation/validators.js";
import {
  deleteUserCompletely,
  deleteUserFromMedia,
  wipeUserMediaData,
} from "@/lib/moderation/accountActions.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * POST /api/admin/users/[userId]/actions
 * Super Admin destructive account/media actions:
 * - WIPE_MEDIA_DATA: wipes all media posts/comments/issues/messages/follows without banning the account.
 * - DELETE_FROM_MEDIA: wipes all media content, removes social profile, permanently bans from media (keeps study files intact).
 * - DELETE_ACCOUNT_COMPLETELY: deletes the entire user account & all data so re-registering starts 100% fresh.
 * Strictly blocks any action on protected Super Admin `taha64686@gmail.com`.
 */
export async function POST(request, context) {
  const { user: actor, deviceInfo, errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const { userId } = await context.params;
  if (!userId) {
    return NextResponse.json({ error: "USER_ID_REQUIRED" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = accountActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const targetUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, phone: true, username: true, role: true },
  });

  const guard = assertCanManageTarget({ actor, targetUser });
  if (!guard.ok) {
    return NextResponse.json(
      { error: guard.error },
      { status: guard.status, headers: NO_STORE_HEADERS },
    );
  }

  const { action, reason } = parsed.data;
  const targetSummary = targetUser.username
    ? `${targetUser.name} (@${targetUser.username})`
    : targetUser.name;

  let result = null;
  if (action === "WIPE_MEDIA_DATA") {
    result = await wipeUserMediaData(prisma, targetUser.id);
  } else if (action === "DELETE_FROM_MEDIA") {
    result = await deleteUserFromMedia(prisma, {
      targetUserId: targetUser.id,
      actorId: actor.id,
      reason: reason || null,
    });
  } else if (action === "DELETE_ACCOUNT_COMPLETELY") {
    result = await deleteUserCompletely(prisma, {
      targetUserId: targetUser.id,
    });
  }

  await writeAuditLog(prisma, {
    actor,
    request,
    deviceInfo,
    action,
    targetType: "USER",
    targetId: targetUser.id,
    targetSummary,
    targetUser,
    details: {
      reason: reason || null,
      result,
    },
  });

  return NextResponse.json(
    { ok: true, action, result },
    { headers: NO_STORE_HEADERS },
  );
}
