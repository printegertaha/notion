import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { isModeratorOrAbove } from "@/lib/moderation/permissions.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";
import { updateCommentSchema } from "@/lib/moderation/validators.js";
import { extractMentionUsernames } from "@/lib/community/comments.js";
import {
  dispatchCommentNotifications,
  resolveEligibleMentionedUsers,
} from "@/lib/community/mentions.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

const AUTHOR_SELECT = {
  id: true,
  name: true,
  username: true,
  image: true,
  accountPrivacy: true,
  role: true,
};

function serializeComment(c, { userId = null, canModerate = false } = {}) {
  return {
    id: c.id,
    postId: c.postId,
    issueId: c.issueId,
    parentId: c.parentId || null,
    body: c.body,
    isEdited: Boolean(c.isEdited),
    editedAt: c.editedAt || null,
    editHistoryCount: c._count?.editHistory ?? 0,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    author: sanitizeCommunityUser(c.author),
    isOwner: Boolean(userId && userId === c.authorId),
    canModerate: Boolean(canModerate),
  };
}

/**
 * PATCH /api/community/comments/[id]
 * Author-only edit. Stores previous body in CommentEditHistory, sets isEdited/editedAt,
 * and notifies newly added eligible `@username` mentions.
 */
export async function PATCH(request, context) {
  const rawBody = await request.json().catch(() => null);
  const parsed = updateCommentSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const { user, access, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json(
      { error: "COMMENT_ID_REQUIRED" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const comment = await prisma.communityComment.findUnique({
    where: { id },
    include: {
      author: { select: AUTHOR_SELECT },
      _count: { select: { editHistory: true } },
      post: {
        select: {
          id: true,
          title: true,
          caption: true,
          shareLink: { select: { token: true, isActive: true } },
        },
      },
      issue: {
        select: { id: true, title: true },
      },
    },
  });

  if (!comment) {
    return NextResponse.json(
      { error: "COMMENT_NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  if (comment.authorId !== user.id) {
    return NextResponse.json(
      { error: "FORBIDDEN" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const canWrite = comment.postId
    ? access?.canCommentOnPost !== false
    : access?.canCommentOnIssue !== false;

  if (!canWrite) {
    return NextResponse.json(
      {
        error: access?.readOnly
          ? "MEDIA_READ_ONLY"
          : comment.postId
            ? "POST_BANNED"
            : "ISSUE_BANNED",
      },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const rl = await checkRateLimit({
    key: `edit-comment:${user.id}:${getClientIp(request)}`,
    maxRequests: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const newBody = parsed.data.body;
  if (newBody === comment.body) {
    return NextResponse.json(
      {
        comment: serializeComment(comment, {
          userId: user.id,
          canModerate: Boolean(access?.canModerate),
        }),
      },
      { headers: NO_STORE_HEADERS },
    );
  }

  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    await tx.commentEditHistory.create({
      data: {
        commentId: comment.id,
        editorId: user.id,
        previousBody: comment.body,
        editedAt: now,
      },
    });

    return tx.communityComment.update({
      where: { id: comment.id },
      data: {
        body: newBody,
        isEdited: true,
        editedAt: now,
      },
      include: {
        author: { select: AUTHOR_SELECT },
        _count: { select: { editHistory: true } },
      },
    });
  });

  const previousMentions = new Set(extractMentionUsernames(comment.body));
  const addedMentionUsernames = extractMentionUsernames(newBody).filter(
    (u) => !previousMentions.has(u),
  );

  if (addedMentionUsernames.length > 0) {
    const mentionedUsers = await resolveEligibleMentionedUsers(prisma, newBody, {
      excludeUserId: user.id,
      usernamesOverride: addedMentionUsernames,
    });
    const targetTitle =
      comment.post?.title || comment.post?.caption || comment.issue?.title || "";
    const shareToken = comment.post?.shareLink?.isActive
      ? comment.post.shareLink.token
      : null;

    await dispatchCommentNotifications(prisma, {
      actor: user,
      comment: updated,
      parentComment: null,
      targetType: comment.postId ? "post" : "issue",
      targetId: comment.postId || comment.issueId,
      targetTitle,
      shareToken,
      mentionedUsers,
    });
  }

  return NextResponse.json(
    {
      comment: serializeComment(updated, {
        userId: user.id,
        canModerate: Boolean(access?.canModerate),
      }),
    },
    { headers: NO_STORE_HEADERS },
  );
}

/**
 * DELETE /api/community/comments/[id]
 * Author can delete their own comment; Moderator or Super Admin can delete ANY comment (logged in Audit Log).
 * Accurately decrements commentsCount by 1 + cascaded replies count.
 */
export async function DELETE(request, context) {
  const { user, deviceInfo, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: "COMMENT_ID_REQUIRED" }, { status: 400 });
  }

  const prisma = getPrisma();
  const comment = await prisma.communityComment.findUnique({
    where: { id },
    include: {
      author: { select: { id: true, name: true, username: true } },
    },
  });

  if (!comment) {
    return NextResponse.json({ error: "COMMENT_NOT_FOUND" }, { status: 404 });
  }

  const isOwner = comment.authorId === user.id;
  const isStaff = isModeratorOrAbove(user);

  if (!isOwner && !isStaff) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 300) : null;

  const { deletedIds, totalDeleted } = await prisma.$transaction(async (tx) => {
    const descendantIds = [];
    let frontier = [comment.id];
    const visited = new Set([comment.id]);

    while (frontier.length > 0) {
      const children = await tx.communityComment.findMany({
        where: { parentId: { in: frontier } },
        select: { id: true },
      });
      const next = [];
      for (const child of children) {
        if (!visited.has(child.id)) {
          visited.add(child.id);
          descendantIds.push(child.id);
          next.push(child.id);
        }
      }
      frontier = next;
    }

    const allDeletedIds = [comment.id, ...descendantIds];
    const count = allDeletedIds.length;

    await tx.communityComment.delete({ where: { id: comment.id } });

    if (comment.postId) {
      await tx.communityPost.updateMany({
        where: { id: comment.postId },
        data: { commentsCount: { decrement: count } },
      });
      await tx.communityPost.updateMany({
        where: { id: comment.postId, commentsCount: { lt: 0 } },
        data: { commentsCount: 0 },
      });
    } else if (comment.issueId) {
      await tx.issueReport.updateMany({
        where: { id: comment.issueId },
        data: { commentsCount: { decrement: count } },
      });
      await tx.issueReport.updateMany({
        where: { id: comment.issueId, commentsCount: { lt: 0 } },
        data: { commentsCount: 0 },
      });
    }

    return { deletedIds: allDeletedIds, totalDeleted: count };
  });

  if (isStaff && (!isOwner || reason)) {
    await writeAuditLog(prisma, {
      actor: user,
      request,
      deviceInfo,
      action: "DELETE_COMMENT",
      targetType: "COMMENT",
      targetId: comment.id,
      targetSummary: String(comment.body || "").slice(0, 140),
      targetUser: comment.author,
      details: {
        postId: comment.postId,
        issueId: comment.issueId,
        deletedRepliesCount: Math.max(0, totalDeleted - 1),
        reason: reason || null,
        fullCommentBody: String(comment.body || "").slice(0, 500),
      },
    });
  }

  return NextResponse.json(
    {
      deleted: true,
      id: comment.id,
      deletedIds,
      deletedCount: totalDeleted,
    },
    { headers: NO_STORE_HEADERS },
  );
}
