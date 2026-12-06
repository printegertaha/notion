import {
  extractMentionUsernames,
  isMentionEligibleUser,
} from "@/lib/community/comments.js";

/**
 * Resolves mentioned `@username` accounts that are eligible for Media mentions
 * (PRIVATE or PUBLIC only, NOT SOLO, not media-deleted, and not FULL_MEDIA_BAN).
 */
export async function resolveEligibleMentionedUsers(
  prisma,
  text,
  { excludeUserId = null, usernamesOverride = null } = {},
) {
  const usernames = Array.isArray(usernamesOverride)
    ? usernamesOverride
    : extractMentionUsernames(text);
  if (usernames.length === 0) return [];

  const now = new Date();
  const candidates = await prisma.user.findMany({
    where: {
      username: { in: usernames },
      accountPrivacy: { in: ["PRIVATE", "PUBLIC"] },
      mediaDeletedAt: null,
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
    },
    select: {
      id: true,
      name: true,
      email: true,
      username: true,
      accountPrivacy: true,
      mediaDeletedAt: true,
      mediaRestrictions: {
        where: {
          type: "FULL_MEDIA_BAN",
          isActive: true,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        select: {
          id: true,
          type: true,
          isActive: true,
          expiresAt: true,
        },
      },
    },
  });

  return candidates.filter((u) =>
    isMentionEligibleUser(u, u.mediaRestrictions, now),
  );
}

/**
 * Dispatches COMMENT_REPLY and COMMENT_MENTION notifications without duplicating
 * notifications for the same recipient on the same comment.
 */
export async function dispatchCommentNotifications(
  prisma,
  {
    actor,
    comment,
    parentComment = null,
    targetType, // "post" | "issue"
    targetId,
    targetTitle = "",
    shareToken = null,
    mentionedUsers = [],
  },
) {
  if (!prisma || !actor?.id || !comment?.id) return;

  const notifiedRecipients = new Set([actor.id]);
  const rows = [];
  const preview = String(comment.body || "").trim().slice(0, 140);
  const baseMeta = {
    commentId: comment.id,
    parentId: comment.parentId || null,
    targetType,
    targetId,
    postId: targetType === "post" ? targetId : null,
    issueId: targetType === "issue" ? targetId : null,
    targetTitle: String(targetTitle || "").slice(0, 120),
    shareToken: shareToken || null,
    preview,
  };

  if (parentComment?.authorId && !notifiedRecipients.has(parentComment.authorId)) {
    const parentAuthor = await prisma.user
      .findUnique({
        where: { id: parentComment.authorId },
        select: {
          id: true,
          mediaDeletedAt: true,
          mediaRestrictions: {
            where: {
              type: "FULL_MEDIA_BAN",
              isActive: true,
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            },
            select: { id: true },
          },
        },
      })
      .catch(() => null);

    if (
      parentAuthor &&
      !parentAuthor.mediaDeletedAt &&
      (parentAuthor.mediaRestrictions?.length || 0) === 0
    ) {
      notifiedRecipients.add(parentComment.authorId);
      rows.push({
        recipientId: parentComment.authorId,
        actorId: actor.id,
        type: "COMMENT_REPLY",
        entityType: targetType === "post" ? "COMMUNITY_POST" : "ISSUE_REPORT",
        entityId: targetId,
        metadata: baseMeta,
      });
    }
  }

  for (const mentioned of mentionedUsers) {
    if (!mentioned?.id || notifiedRecipients.has(mentioned.id)) continue;
    notifiedRecipients.add(mentioned.id);
    rows.push({
      recipientId: mentioned.id,
      actorId: actor.id,
      type: "COMMENT_MENTION",
      entityType: targetType === "post" ? "COMMUNITY_POST" : "ISSUE_REPORT",
      entityId: targetId,
      metadata: baseMeta,
    });
  }

  if (rows.length > 0) {
    await prisma.notification.createMany({ data: rows }).catch(() => {});
  }
}
