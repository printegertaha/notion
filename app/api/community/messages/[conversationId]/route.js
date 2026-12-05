import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

const SHARE_CARD_SELECT = {
  id: true,
  token: true,
  targetType: true,
  titleOverride: true,
  allowDuplicate: true,
  isActive: true,
  page: { select: { title: true } },
};

/**
 * GET /api/community/messages/[conversationId]?after=<iso>&limit=40
 * Fetches thread messages (or incremental delta messages after `?after=`),
 * and marks incoming messages as read.
 */
export async function GET(request, context) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const { conversationId } = await context.params;
  if (!conversationId) {
    return NextResponse.json({ error: "CONVERSATION_ID_REQUIRED" }, { status: 400 });
  }

  const prisma = getPrisma();
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      userA: {
        select: { id: true, name: true, username: true, image: true, accountPrivacy: true },
      },
      userB: {
        select: { id: true, name: true, username: true, image: true, accountPrivacy: true },
      },
    },
  });

  if (!conv || (conv.userAId !== user.id && conv.userBId !== user.id)) {
    return NextResponse.json({ error: "CONVERSATION_NOT_FOUND" }, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  const afterRaw = searchParams.get("after");
  const limit = Math.min(80, Math.max(10, Number(searchParams.get("limit") || 50) || 50));

  const afterDate = afterRaw ? new Date(afterRaw) : null;
  const isDelta = Boolean(afterDate && !Number.isNaN(afterDate.getTime()));

  const rows = await prisma.directMessage.findMany({
    where: {
      conversationId: conv.id,
      ...(isDelta ? { createdAt: { gt: afterDate } } : {}),
    },
    orderBy: { createdAt: isDelta ? "asc" : "desc" },
    take: limit,
    include: {
      shareLink: { select: SHARE_CARD_SELECT },
    },
  });

  const chronological = isDelta ? rows : [...rows].reverse();

  // Mark unread incoming messages in this thread as read
  const hasUnreadIncoming = chronological.some(
    (m) => m.senderId !== user.id && !m.readAt,
  );
  if (hasUnreadIncoming || !isDelta) {
    await prisma.directMessage
      .updateMany({
        where: {
          conversationId: conv.id,
          senderId: { not: user.id },
          readAt: null,
        },
        data: { readAt: new Date() },
      })
      .catch(() => {});
  }

  const peer = conv.userAId === user.id ? conv.userB : conv.userA;

  return NextResponse.json(
    {
      conversationId: conv.id,
      peer: sanitizeCommunityUser(peer),
      messages: chronological.map((m) => ({
        id: m.id,
        conversationId: m.conversationId,
        senderId: m.senderId,
        body: m.body,
        readAt: m.readAt,
        createdAt: m.createdAt,
        shareCard: m.shareLink
          ? {
              id: m.shareLink.id,
              token: m.shareLink.token,
              targetType: m.shareLink.targetType,
              title:
                m.shareLink.titleOverride ||
                m.shareLink.page?.title ||
                "ملف مشترك",
              allowDuplicate: m.shareLink.allowDuplicate,
              isActive: m.shareLink.isActive,
            }
          : null,
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
