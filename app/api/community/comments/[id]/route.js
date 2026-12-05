import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { isModeratorOrAbove } from "@/lib/moderation/permissions.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * DELETE /api/community/comments/[id]
 * Author can delete their own comment; Moderator or Super Admin can delete ANY comment (logged in Audit Log).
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

  await prisma.$transaction(async (tx) => {
    await tx.communityComment.delete({ where: { id: comment.id } });
    if (comment.postId) {
      await tx.communityPost.updateMany({
        where: { id: comment.postId, commentsCount: { gt: 0 } },
        data: { commentsCount: { decrement: 1 } },
      });
    } else if (comment.issueId) {
      await tx.issueReport.updateMany({
        where: { id: comment.issueId, commentsCount: { gt: 0 } },
        data: { commentsCount: { decrement: 1 } },
      });
    }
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
        reason: reason || null,
        fullCommentBody: String(comment.body || "").slice(0, 500),
      },
    });
  }

  return NextResponse.json(
    { deleted: true, id: comment.id },
    { headers: NO_STORE_HEADERS },
  );
}
