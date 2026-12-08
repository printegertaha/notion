import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { markNotificationsReadSchema } from "@/lib/community/validators.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

/**
 * PATCH /api/community/notifications/read
 * Marks specific notification IDs as read/unread, or marks all unread
 * notifications (and optionally unread direct messages via `includeMessages`
 * or `scope: "all" | "messages"`) as read.
 */
export async function PATCH(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => ({}));
  const parsed = markNotificationsReadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const prisma = getPrisma();
  const { ids, markAll, isRead, includeMessages, scope } = parsed.data;
  const now = new Date();

  if (scope === "messages") {
    const [msgRes, notifRes] = await Promise.all([
      prisma.directMessage.updateMany({
        where: {
          readAt: null,
          senderId: { not: user.id },
          conversation: {
            OR: [{ userAId: user.id }, { userBId: user.id }],
          },
        },
        data: { readAt: now },
      }),
      prisma.notification.updateMany({
        where: { recipientId: user.id, isRead: false, type: "NEW_MESSAGE" },
        data: { isRead: true },
      }),
    ]);

    return NextResponse.json(
      {
        updated: msgRes.count + notifRes.count,
        updatedMessages: msgRes.count,
        updatedNotifications: notifRes.count,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (scope === "all" || (includeMessages && (markAll || !ids?.length))) {
    const [notifRes, msgRes] = await Promise.all([
      prisma.notification.updateMany({
        where: { recipientId: user.id, isRead: false },
        data: { isRead: true },
      }),
      prisma.directMessage.updateMany({
        where: {
          readAt: null,
          senderId: { not: user.id },
          conversation: {
            OR: [{ userAId: user.id }, { userBId: user.id }],
          },
        },
        data: { readAt: now },
      }),
    ]);

    return NextResponse.json(
      {
        updated: notifRes.count + msgRes.count,
        updatedNotifications: notifRes.count,
        updatedMessages: msgRes.count,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (markAll || !ids?.length) {
    const res = await prisma.notification.updateMany({
      where: { recipientId: user.id, isRead: false },
      data: { isRead: true },
    });
    return NextResponse.json(
      { updated: res.count, updatedNotifications: res.count },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const targetRead = typeof isRead === "boolean" ? isRead : true;
  const res = await prisma.notification.updateMany({
    where: { recipientId: user.id, id: { in: ids } },
    data: { isRead: targetRead },
  });

  return NextResponse.json(
    { updated: res.count, isRead: targetRead },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
