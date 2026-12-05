import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { getMediaAccessContext } from "@/lib/moderation/guard.js";

/**
 * GET /api/community/unread-summary
 * Ultra-lightweight (<200 bytes) endpoint for zero-WebSocket smart polling.
 * Returns zeroed counters cleanly if user/device is media-banned (never disrupts Study Workspace).
 */
export async function GET(request) {
  const { user, access, dbReady } = await getMediaAccessContext(request, {
    fresh: true,
  });

  if (!dbReady) {
    return NextResponse.json({ error: "DATABASE_NOT_CONFIGURED" }, { status: 503 });
  }
  if (!user) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  if (access.blockedFromMedia) {
    return NextResponse.json(
      {
        unreadNotifications: 0,
        unreadMessages: 0,
        pendingFollowRequests: 0,
        totalUnread: 0,
        mediaBanned: true,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const prisma = getPrisma();

  const [unreadNotifications, unreadMessages, pendingFollowRequests] =
    await Promise.all([
      prisma.notification.count({
        where: { recipientId: user.id, isRead: false },
      }),
      prisma.directMessage.count({
        where: {
          readAt: null,
          senderId: { not: user.id },
          conversation: {
            OR: [{ userAId: user.id }, { userBId: user.id }],
          },
        },
      }),
      prisma.follow.count({
        where: { followingId: user.id, status: "PENDING" },
      }),
    ]);

  return NextResponse.json(
    {
      unreadNotifications,
      unreadMessages,
      pendingFollowRequests,
      totalUnread: unreadNotifications + unreadMessages,
      mediaBanned: false,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
