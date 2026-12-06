import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { sendMessageSchema } from "@/lib/community/validators.js";
import { canMessageUser, getFollowStatus } from "@/lib/community/permissions.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

const USER_SELECT = {
  id: true,
  name: true,
  username: true,
  image: true,
  accountPrivacy: true,
};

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
 * GET /api/community/messages
 * Lists the authenticated user's conversations with last message preview & unread count.
 */
export async function GET(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const prisma = getPrisma();
  const conversations = await prisma.conversation.findMany({
    where: {
      OR: [{ userAId: user.id }, { userBId: user.id }],
    },
    orderBy: { lastMessageAt: "desc" },
    take: 40,
    include: {
      userA: { select: USER_SELECT },
      userB: { select: USER_SELECT },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { shareLink: { select: SHARE_CARD_SELECT } },
      },
    },
  });

  const visibleConversations = conversations.filter((c) => {
    const isA = c.userAId === user.id;
    const deletedAt = isA ? c.userADeletedAt : c.userBDeletedAt;
    if (!deletedAt) return true;
    return new Date(c.lastMessageAt).getTime() > new Date(deletedAt).getTime();
  });

  const convIds = visibleConversations.map((c) => c.id);
  const unreadGroups =
    convIds.length > 0
      ? await prisma.directMessage.groupBy({
          by: ["conversationId"],
          where: {
            conversationId: { in: convIds },
            readAt: null,
            senderId: { not: user.id },
          },
          _count: { id: true },
        })
      : [];

  const unreadMap = new Map(unreadGroups.map((g) => [g.conversationId, g._count.id]));

  const items = visibleConversations
    .map((c) => {
      const isA = c.userAId === user.id;
      const peer = isA ? c.userB : c.userA;
      const pinnedAt = isA ? c.userAPinnedAt : c.userBPinnedAt;
      const archivedAt = isA ? c.userAArchivedAt : c.userBArchivedAt;
      const deletedAt = isA ? c.userADeletedAt : c.userBDeletedAt;
      const rawLast = c.messages[0] || null;
      const last =
        rawLast &&
        (!deletedAt || new Date(rawLast.createdAt).getTime() > new Date(deletedAt).getTime())
          ? rawLast
          : null;
      return {
        id: c.id,
        lastMessageAt: c.lastMessageAt,
        pinnedAt: pinnedAt || null,
        archivedAt: archivedAt || null,
        isPinned: Boolean(pinnedAt),
        isArchived: Boolean(archivedAt),
        unreadCount: unreadMap.get(c.id) || 0,
        peer: sanitizeCommunityUser(peer),
        lastMessage: last
          ? {
              id: last.id,
              senderId: last.senderId,
              body: last.body,
              createdAt: last.createdAt,
              shareCard: last.shareLink
                ? {
                    id: last.shareLink.id,
                    token: last.shareLink.token,
                    targetType: last.shareLink.targetType,
                    title:
                      last.shareLink.titleOverride ||
                      last.shareLink.page?.title ||
                      "ملف مشترك",
                    allowDuplicate: last.shareLink.allowDuplicate,
                    isActive: last.shareLink.isActive,
                  }
                : null,
            }
          : null,
      };
    })
    .sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (a.isPinned && b.isPinned) {
        return new Date(b.pinnedAt).getTime() - new Date(a.pinnedAt).getTime();
      }
      return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
    });

  return NextResponse.json(
    { conversations: items },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * POST /api/community/messages
 * Sends a text message and/or embedded ShareLink card (Page or standalone Block).
 */
export async function POST(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "MESSAGE",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = sendMessageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const prisma = getPrisma();

  let conversation = null;
  let recipient = null;

  if (input.conversationId) {
    conversation = await prisma.conversation.findUnique({
      where: { id: input.conversationId },
      include: {
        userA: { select: USER_SELECT },
        userB: { select: USER_SELECT },
      },
    });
    if (
      !conversation ||
      (conversation.userAId !== user.id && conversation.userBId !== user.id)
    ) {
      return NextResponse.json({ error: "CONVERSATION_NOT_FOUND" }, { status: 404 });
    }
    recipient = conversation.userAId === user.id ? conversation.userB : conversation.userA;
  } else {
    recipient = await prisma.user.findUnique({
      where: { id: input.recipientId },
      select: USER_SELECT,
    });
    if (!recipient) {
      return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
    }

    const followStatus = await getFollowStatus(prisma, user.id, recipient.id);
    const reverseFollow = await getFollowStatus(prisma, recipient.id, user.id);
    const msgCheck = canMessageUser({
      senderId: user.id,
      recipientUser: recipient,
      hasAcceptedFollow: followStatus === "ACCEPTED" || reverseFollow === "ACCEPTED",
    });

    if (!msgCheck.allowed) {
      return NextResponse.json({ error: msgCheck.reason }, { status: 403 });
    }

    const [userAId, userBId] =
      user.id < recipient.id ? [user.id, recipient.id] : [recipient.id, user.id];

    conversation = await prisma.conversation.upsert({
      where: { userAId_userBId: { userAId, userBId } },
      update: {},
      create: { userAId, userBId },
    });
  }

  let validShareLink = null;
  if (input.shareLinkId) {
    validShareLink = await prisma.shareLink.findUnique({
      where: { id: input.shareLinkId },
      select: SHARE_CARD_SELECT,
    });
    if (!validShareLink || !validShareLink.isActive) {
      return NextResponse.json({ error: "SHARE_LINK_INVALID" }, { status: 400 });
    }
  }

  const now = new Date();
  const message = await prisma.$transaction(async (tx) => {
    const msg = await tx.directMessage.create({
      data: {
        conversationId: conversation.id,
        senderId: user.id,
        body: input.body.trim(),
        shareLinkId: validShareLink?.id || null,
        createdAt: now,
      },
      include: {
        shareLink: { select: SHARE_CARD_SELECT },
      },
    });

    await tx.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: now },
    });

    await tx.notification.create({
      data: {
        recipientId: recipient.id,
        actorId: user.id,
        type: "NEW_MESSAGE",
        entityType: "CONVERSATION",
        entityId: conversation.id,
        metadata: {
          preview: input.body.trim().slice(0, 100),
          shareToken: validShareLink?.token || null,
          shareTitle:
            validShareLink?.titleOverride || validShareLink?.page?.title || null,
          targetType: validShareLink?.targetType || null,
          allowDuplicate: validShareLink?.allowDuplicate ?? null,
        },
      },
    });

    return msg;
  });

  return NextResponse.json(
    {
      conversationId: conversation.id,
      message: {
        id: message.id,
        conversationId: message.conversationId,
        senderId: message.senderId,
        body: message.body,
        readAt: message.readAt,
        createdAt: message.createdAt,
        shareCard: message.shareLink
          ? {
              id: message.shareLink.id,
              token: message.shareLink.token,
              targetType: message.shareLink.targetType,
              title:
                message.shareLink.titleOverride ||
                message.shareLink.page?.title ||
                "ملف مشترك",
              allowDuplicate: message.shareLink.allowDuplicate,
              isActive: message.shareLink.isActive,
            }
          : null,
      },
    },
    { status: 201 },
  );
}
