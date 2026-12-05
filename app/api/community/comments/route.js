import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { createCommentSchema } from "@/lib/moderation/validators.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

const AUTHOR_SELECT = {
  id: true,
  name: true,
  username: true,
  image: true,
  accountPrivacy: true,
  role: true,
};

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
    take: 150,
    include: {
      author: { select: AUTHOR_SELECT },
    },
  });

  const items = rows.map((c) => ({
    id: c.id,
    postId: c.postId,
    issueId: c.issueId,
    body: c.body,
    createdAt: c.createdAt,
    author: sanitizeCommunityUser(c.author),
    isOwner: Boolean(user?.id && user.id === c.authorId),
    canModerate: Boolean(access?.canModerate),
  }));

  return NextResponse.json({ items }, { headers: NO_STORE_HEADERS });
}

/**
 * POST /api/community/comments
 * Adds a comment to a CommunityPost or IssueReport.
 * Enforces FULL_MEDIA_BAN, MEDIA_READ_ONLY, and POST_BAN / ISSUE_BAN respectively.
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

  const { postId, issueId, body: commentBody } = parsed.data;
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

  if (postId) {
    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      select: { id: true },
    });
    if (!post) {
      return NextResponse.json({ error: "POST_NOT_FOUND" }, { status: 404 });
    }
  } else if (issueId) {
    const issue = await prisma.issueReport.findUnique({
      where: { id: issueId },
      select: { id: true },
    });
    if (!issue) {
      return NextResponse.json({ error: "ISSUE_NOT_FOUND" }, { status: 404 });
    }
  }

  const created = await prisma.$transaction(async (tx) => {
    const comment = await tx.communityComment.create({
      data: {
        authorId: user.id,
        postId: postId || null,
        issueId: issueId || null,
        body: commentBody,
      },
      include: {
        author: { select: AUTHOR_SELECT },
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

  return NextResponse.json(
    {
      comment: {
        id: created.id,
        postId: created.postId,
        issueId: created.issueId,
        body: created.body,
        createdAt: created.createdAt,
        author: sanitizeCommunityUser(created.author),
        isOwner: true,
        canModerate: Boolean(access?.canModerate),
      },
    },
    { status: 201, headers: NO_STORE_HEADERS },
  );
}
