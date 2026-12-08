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

  const isA = conv.userAId === user.id;
  const myDeletedAt = isA ? conv.userADeletedAt : conv.userBDeletedAt;
  const effectiveAfterDate =
    isDelta && myDeletedAt
      ? new Date(Math.max(afterDate.getTime(), new Date(myDeletedAt).getTime()))
      : isDelta
        ? afterDate
        : myDeletedAt
          ? new Date(myDeletedAt)
          : null;

  const rows = await prisma.directMessage.findMany({
    where: {
      conversationId: conv.id,
      ...(effectiveAfterDate ? { createdAt: { gt: effectiveAfterDate } } : {}),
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
      isPinned: Boolean(isA ? conv.userAPinnedAt : conv.userBPinnedAt),
      isArchived: Boolean(isA ? conv.userAArchivedAt : conv.userBArchivedAt),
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

/**
 * PATCH /api/community/messages/[conversationId]
 * Per-user conversation actions: pin, unpin, archive, unarchive, markRead, markUnread.
 */
export async function PATCH(request, context) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const { conversationId } = await context.params;
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (
    !conversationId ||
    !["pin", "unpin", "archive", "unarchive", "markRead", "markUnread"].includes(action)
  ) {
    return NextResponse.json({ error: "INVALID_ACTION" }, { status: 400 });
  }

  const prisma = getPrisma();
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { id: true, userAId: true, userBId: true },
  });

  if (!conv || (conv.userAId !== user.id && conv.userBId !== user.id)) {
    return NextResponse.json({ error: "CONVERSATION_NOT_FOUND" }, { status: 404 });
  }

  const now = new Date();

  if (action === "markRead") {
    const [msgRes] = await Promise.all([
      prisma.directMessage.updateMany({
        where: {
          conversationId: conv.id,
          senderId: { not: user.id },
          readAt: null,
        },
        data: { readAt: now },
      }),
      prisma.notification
        .updateMany({
          where: {
            recipientId: user.id,
            type: "NEW_MESSAGE",
            entityType: "CONVERSATION",
            entityId: conv.id,
            isRead: false,
          },
          data: { isRead: true },
        })
        .catch(() => {}),
    ]);

    return NextResponse.json(
      { id: conv.id, unreadCount: 0, markedRead: msgRes.count },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (action === "markUnread") {
    const latestIncoming = await prisma.directMessage.findFirst({
      where: {
        conversationId: conv.id,
        senderId: { not: user.id },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    if (latestIncoming) {
      await prisma.directMessage.update({
        where: { id: latestIncoming.id },
        data: { readAt: null },
      });
    }

    return NextResponse.json(
      {
        id: conv.id,
        unreadCount: latestIncoming ? 1 : 0,
        markedUnread: Boolean(latestIncoming),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const isA = conv.userAId === user.id;
  const data = {};

  if (action === "pin") {
    data[isA ? "userAPinnedAt" : "userBPinnedAt"] = now;
    data[isA ? "userAArchivedAt" : "userBArchivedAt"] = null;
  } else if (action === "unpin") {
    data[isA ? "userAPinnedAt" : "userBPinnedAt"] = null;
  } else if (action === "archive") {
    data[isA ? "userAArchivedAt" : "userBArchivedAt"] = now;
    data[isA ? "userAPinnedAt" : "userBPinnedAt"] = null;
  } else if (action === "unarchive") {
    data[isA ? "userAArchivedAt" : "userBArchivedAt"] = null;
  }

  const updated = await prisma.conversation.update({
    where: { id: conv.id },
    data,
    select: {
      id: true,
      userAPinnedAt: true,
      userBPinnedAt: true,
      userAArchivedAt: true,
      userBArchivedAt: true,
    },
  });

  return NextResponse.json(
    {
      id: updated.id,
      isPinned: Boolean(isA ? updated.userAPinnedAt : updated.userBPinnedAt),
      isArchived: Boolean(isA ? updated.userAArchivedAt : updated.userBArchivedAt),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * DELETE /api/community/messages/[conversationId]
 * Soft-deletes the conversation for the requesting user only (peer keeps their history).
 */
export async function DELETE(request, context) {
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
    select: { id: true, userAId: true, userBId: true },
  });

  if (!conv || (conv.userAId !== user.id && conv.userBId !== user.id)) {
    return NextResponse.json({ error: "CONVERSATION_NOT_FOUND" }, { status: 404 });
  }

  const isA = conv.userAId === user.id;
  const now = new Date();
  await prisma.conversation.update({
    where: { id: conv.id },
    data: isA
      ? { userADeletedAt: now, userAPinnedAt: null, userAArchivedAt: null }
      : { userBDeletedAt: now, userBPinnedAt: null, userBArchivedAt: null },
  });

  return NextResponse.json(
    { deleted: true, id: conv.id },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
