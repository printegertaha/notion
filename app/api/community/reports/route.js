import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { PROTECTED_SUPER_ADMIN_EMAIL } from "@/lib/moderation/constants.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";
import { createContentReportSchema } from "@/lib/moderation/validators.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * POST /api/community/reports
 * Submits a report against a CommunityComment or CommunityPost, notifies all Moderators & Super Admins
 * with reporter info, target type, target ID, and exact report timestamp, and logs in AdminAuditLog.
 */
export async function POST(request) {
  const rawBody = await request.json().catch(() => null);
  const parsed = createContentReportSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const { user, deviceInfo, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "INTERACT",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `content-report:${user.id}:${getClientIp(request)}`,
    maxRequests: 15,
    windowSeconds: 600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const { targetType, commentId, postId, reason, details } = parsed.data;
  const prisma = getPrisma();

  let targetPreview = "";
  let targetAuthor = null;
  let shareToken = null;

  if (targetType === "COMMENT") {
    const comment = await prisma.communityComment.findUnique({
      where: { id: commentId },
      include: {
        author: { select: { id: true, name: true, username: true } },
        post: {
          select: {
            id: true,
            shareLink: { select: { token: true, isActive: true } },
          },
        },
      },
    });
    if (!comment) {
      return NextResponse.json(
        { error: "COMMENT_NOT_FOUND" },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }
    targetPreview = String(comment.body || "").slice(0, 160);
    targetAuthor = comment.author || null;
    shareToken = comment.post?.shareLink?.isActive ? comment.post.shareLink.token : null;
  } else {
    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      include: {
        author: { select: { id: true, name: true, username: true } },
        shareLink: { select: { token: true, isActive: true } },
      },
    });
    if (!post) {
      return NextResponse.json(
        { error: "POST_NOT_FOUND" },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }
    targetPreview = String(post.title || post.caption || "منشور").slice(0, 160);
    targetAuthor = post.author || null;
    shareToken = post.shareLink?.isActive ? post.shareLink.token : null;
  }

  const existingDuplicate = await prisma.contentReport.findFirst({
    where: {
      reporterId: user.id,
      ...(targetType === "COMMENT" ? { commentId } : { postId }),
      status: { in: ["PENDING", "REVIEWED"] },
    },
    select: { id: true },
  });

  if (existingDuplicate) {
    return NextResponse.json(
      { error: "DUPLICATE_REPORT" },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }

  const report = await prisma.contentReport.create({
    data: {
      reporterId: user.id,
      targetType,
      commentId: targetType === "COMMENT" ? commentId : null,
      postId: targetType === "POST" ? postId : null,
      reason,
      details: details?.trim() || null,
      status: "PENDING",
    },
  });

  const staffUsers = await prisma.user.findMany({
    where: {
      OR: [
        { role: { in: ["MODERATOR", "SUPER_ADMIN"] } },
        { email: { equals: PROTECTED_SUPER_ADMIN_EMAIL, mode: "insensitive" } },
      ],
    },
    select: { id: true },
  });

  const reportedAtIso = report.createdAt.toISOString();
  const notifRows = staffUsers
    .filter((s) => s.id && s.id !== user.id)
    .map((s) => ({
      recipientId: s.id,
      actorId: user.id,
      type: "CONTENT_REPORT",
      entityType: "CONTENT_REPORT",
      entityId: report.id,
      metadata: {
        reportId: report.id,
        reporterId: user.id,
        reporterName: user.name || "مستخدم",
        reporterUsername: user.username || null,
        targetType,
        commentId: report.commentId || null,
        postId: report.postId || null,
        reason,
        details: report.details || null,
        targetPreview,
        shareToken,
        reportedAt: reportedAtIso,
      },
    }));

  if (notifRows.length > 0) {
    await prisma.notification.createMany({ data: notifRows }).catch(() => {});
  }

  await writeAuditLog(prisma, {
    actor: user,
    request,
    deviceInfo,
    action: "CONTENT_REPORT_SUBMITTED",
    targetType: "CONTENT_REPORT",
    targetId: report.id,
    targetSummary: targetPreview,
    targetUser: targetAuthor,
    details: {
      reportId: report.id,
      reportTargetType: targetType,
      commentId: report.commentId || null,
      postId: report.postId || null,
      reason,
      details: report.details || null,
      reportedAt: reportedAtIso,
    },
  });

  return NextResponse.json(
    {
      report: {
        id: report.id,
        targetType: report.targetType,
        commentId: report.commentId,
        postId: report.postId,
        reason: report.reason,
        details: report.details,
        status: report.status,
        createdAt: report.createdAt,
      },
    },
    { status: 201, headers: NO_STORE_HEADERS },
  );
}
