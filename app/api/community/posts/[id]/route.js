import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { isModeratorOrAbove } from "@/lib/moderation/permissions.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";

/**
 * DELETE /api/community/posts/[id]
 * Author OR Moderator / Super Admin deletion of a CommunityPost (keeps the underlying private study page untouched!).
 * Moderator & Super Admin deletions are recorded in AdminAuditLog.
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
    return NextResponse.json({ error: "POST_ID_REQUIRED" }, { status: 400 });
  }

  const prisma = getPrisma();
  const post = await prisma.communityPost.findUnique({
    where: { id },
    select: {
      id: true,
      authorId: true,
      privacy: true,
      title: true,
      caption: true,
      type: true,
      author: {
        select: { id: true, name: true, username: true, publicPostsCount: true },
      },
    },
  });

  if (!post) {
    return NextResponse.json({ error: "POST_NOT_FOUND" }, { status: 404 });
  }

  const isOwner = post.authorId === user.id;
  const isStaff = isModeratorOrAbove(user);

  if (!isOwner && !isStaff) {
    return NextResponse.json({ error: "POST_NOT_FOUND" }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 300) : null;

  await prisma.communityPost.delete({ where: { id: post.id } });

  if (post.privacy !== "PRIVATE" && post.author) {
    await prisma.user
      .update({
        where: { id: post.authorId },
        data: {
          publicPostsCount: Math.max(0, (post.author.publicPostsCount || 1) - 1),
        },
      })
      .catch(() => {});
  }

  if (isStaff && (!isOwner || reason)) {
    const summary =
      (post.title || post.caption || "منشور بدون نص").trim().slice(0, 140);
    await writeAuditLog(prisma, {
      actor: user,
      request,
      deviceInfo,
      action: "DELETE_POST",
      targetType: "POST",
      targetId: post.id,
      targetSummary: summary,
      targetUser: post.author,
      details: {
        postType: post.type,
        title: post.title,
        captionPreview: String(post.caption || "").slice(0, 300),
        reason: reason || null,
        deletedByOwner: isOwner,
      },
    });
  }

  invalidateCommunityTags(
    [
      COMMUNITY_TAGS.feedLatest,
      COMMUNITY_TAGS.feedTop,
      COMMUNITY_TAGS.post(post.id),
      post.author?.username ? COMMUNITY_TAGS.profile(post.author.username) : null,
    ].filter(Boolean),
    { immediate: true },
  );

  return NextResponse.json({ deleted: true, id: post.id });
}
