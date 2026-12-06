import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { requireModerator } from "@/lib/moderation/guard.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

const USER_SELECT = {
  id: true,
  name: true,
  username: true,
  image: true,
  accountPrivacy: true,
  role: true,
};

/**
 * GET /api/admin/reports?status=all|PENDING|REVIEWED|RESOLVED|DISMISSED&targetType=all|COMMENT|POST
 */
export async function GET(request) {
  const { errorResponse } = await requireModerator(request);
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const statusParam = (searchParams.get("status") || "all").toUpperCase();
  const targetParam = (searchParams.get("targetType") || "all").toUpperCase();

  const validStatuses = new Set(["PENDING", "REVIEWED", "RESOLVED", "DISMISSED"]);
  const validTargets = new Set(["COMMENT", "POST"]);

  const where = {};
  if (validStatuses.has(statusParam)) {
    where.status = statusParam;
  }
  if (validTargets.has(targetParam)) {
    where.targetType = targetParam;
  }

  const prisma = getPrisma();

  const [rows, pendingCount, reviewedCount, resolvedCount, dismissedCount] =
    await Promise.all([
      prisma.contentReport.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 100,
        include: {
          reporter: { select: USER_SELECT },
          reviewedBy: { select: USER_SELECT },
          comment: {
            select: {
              id: true,
              body: true,
              postId: true,
              issueId: true,
              isEdited: true,
              createdAt: true,
              author: { select: USER_SELECT },
            },
          },
          post: {
            select: {
              id: true,
              type: true,
              title: true,
              caption: true,
              createdAt: true,
              author: { select: USER_SELECT },
              shareLink: { select: { token: true, isActive: true } },
            },
          },
        },
      }),
      prisma.contentReport.count({ where: { status: "PENDING" } }),
      prisma.contentReport.count({ where: { status: "REVIEWED" } }),
      prisma.contentReport.count({ where: { status: "RESOLVED" } }),
      prisma.contentReport.count({ where: { status: "DISMISSED" } }),
    ]);

  const items = rows.map((r) => ({
    id: r.id,
    targetType: r.targetType,
    commentId: r.commentId,
    postId: r.postId,
    reason: r.reason,
    details: r.details,
    status: r.status,
    reviewNote: r.reviewNote,
    reviewedAt: r.reviewedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    reporter: r.reporter ? sanitizeCommunityUser(r.reporter) : null,
    reviewedBy: r.reviewedBy ? sanitizeCommunityUser(r.reviewedBy) : null,
    comment: r.comment
      ? {
          id: r.comment.id,
          body: r.comment.body,
          postId: r.comment.postId,
          issueId: r.comment.issueId,
          isEdited: Boolean(r.comment.isEdited),
          createdAt: r.comment.createdAt,
          author: r.comment.author ? sanitizeCommunityUser(r.comment.author) : null,
        }
      : null,
    post: r.post
      ? {
          id: r.post.id,
          type: r.post.type,
          title: r.post.title,
          caption: r.post.caption,
          createdAt: r.post.createdAt,
          shareToken: r.post.shareLink?.isActive ? r.post.shareLink.token : null,
          author: r.post.author ? sanitizeCommunityUser(r.post.author) : null,
        }
      : null,
  }));

  return NextResponse.json(
    {
      items,
      counts: {
        PENDING: pendingCount,
        REVIEWED: reviewedCount,
        RESOLVED: resolvedCount,
        DISMISSED: dismissedCount,
      },
    },
    { headers: NO_STORE_HEADERS },
  );
}
