import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { createCommentSchema } from "@/lib/moderation/validators.js";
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
 * GET /api/community/comments?postId=... OR ?issueId=...
 */
export async function GET(request) {
  const { user, access, errorResponse } = await enforceMediaAccess(request, {
    requireUser: false,
    action: "VIEW_MEDIA",
    fresh: false,
  });
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const postId = searchParams.get("postId");
  const issueId = searchParams.get("issueId");

  if (Boolean(postId) === Boolean(issueId)) {
    return NextResponse.json(
      { error: "SPECIFY_POST_OR_ISSUE" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const rows = await prisma.communityComment.findMany({
    where: postId ? { postId } : { issueId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 300,
    include: {
      author: { select: AUTHOR_SELECT },
      _count: { select: { editHistory: true } },
    },
  });

  const items = rows.map((c) =>
    serializeComment(c, {
      userId: user?.id || null,
      canModerate: Boolean(access?.canModerate),
    }),
  );

  return NextResponse.json({ items }, { headers: NO_STORE_HEADERS });
}

/**
 * POST /api/community/comments
 * Adds a comment or reply (1-level threaded) to a CommunityPost or IssueReport.
 * Resolves eligible `@username` mentions and sends REPLY / MENTION notifications.
 */
export async function POST(request) {
  const body = await request.json().catch(() => null);
  const parsed = createCommentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const { postId, issueId, parentId, body: commentBody } = parsed.data;
  const action = postId ? "CREATE_POST_COMMENT" : "CREATE_ISSUE_COMMENT";

  const { user, access, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action,
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `comment:${user.id}:${getClientIp(request)}`,
    maxRequests: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  let targetTitle = "";
  let shareToken = null;

  if (postId) {
    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      select: {
        id: true,
        title: true,
        caption: true,
        shareLink: { select: { token: true, isActive: true } },
      },
    });
    if (!post) {
      return NextResponse.json({ error: "POST_NOT_FOUND" }, { status: 404 });
    }
    targetTitle = post.title || post.caption || "";
    shareToken = post.shareLink?.isActive ? post.shareLink.token : null;
  } else if (issueId) {
    const issue = await prisma.issueReport.findUnique({
      where: { id: issueId },
      select: { id: true, title: true },
    });
    if (!issue) {
      return NextResponse.json({ error: "ISSUE_NOT_FOUND" }, { status: 404 });
    }
    targetTitle = issue.title || "";
  }

  let parentComment = null;
  let effectiveParentId = null;

  if (parentId) {
    parentComment = await prisma.communityComment.findUnique({
      where: { id: parentId },
      select: {
        id: true,
        postId: true,
        issueId: true,
        parentId: true,
        authorId: true,
        parent: {
          select: {
            id: true,
            parentId: true,
          },
        },
      },
    });
    if (!parentComment) {
      return NextResponse.json(
        { error: "PARENT_COMMENT_NOT_FOUND" },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }
    if (
      (postId && parentComment.postId !== postId) ||
      (issueId && parentComment.issueId !== issueId)
    ) {
      return NextResponse.json(
        { error: "INVALID_PARENT_COMMENT" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    // 2-level threading: root -> depth-1 reply -> depth-2 reply (replies to depth-2 stay at depth 2)
    if (!parentComment.parentId || !parentComment.parent?.parentId) {
      effectiveParentId = parentComment.id;
    } else {
      effectiveParentId = parentComment.parentId;
    }
  }

  const created = await prisma.$transaction(async (tx) => {
    const comment = await tx.communityComment.create({
      data: {
        authorId: user.id,
        postId: postId || null,
        issueId: issueId || null,
        parentId: effectiveParentId,
        body: commentBody,
      },
      include: {
        author: { select: AUTHOR_SELECT },
        _count: { select: { editHistory: true } },
      },
    });

    if (postId) {
      await tx.communityPost.update({
        where: { id: postId },
        data: { commentsCount: { increment: 1 } },
      });
    } else if (issueId) {
      await tx.issueReport.update({
        where: { id: issueId },
        data: { commentsCount: { increment: 1 } },
      });
    }

    return comment;
  });

  const mentionedUsers = await resolveEligibleMentionedUsers(prisma, commentBody, {
    excludeUserId: user.id,
  });

  await dispatchCommentNotifications(prisma, {
    actor: user,
    comment: created,
    parentComment,
    targetType: postId ? "post" : "issue",
    targetId: postId || issueId,
    targetTitle,
    shareToken,
    mentionedUsers,
  });

  return NextResponse.json(
    {
      comment: serializeComment(created, {
        userId: user.id,
        canModerate: Boolean(access?.canModerate),
      }),
    },
    { status: 201, headers: NO_STORE_HEADERS },
  );
}
