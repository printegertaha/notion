import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { requireModerator } from "@/lib/moderation/guard.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";
import { updateContentReportSchema } from "@/lib/moderation/validators.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * PATCH /api/admin/reports/[id]
 * Updates a ContentReport's status & reviewNote by a Moderator or Super Admin.
 */
export async function PATCH(request, context) {
  const { user, deviceInfo, errorResponse } = await requireModerator(request);
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json(
      { error: "REPORT_ID_REQUIRED" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const rawBody = await request.json().catch(() => null);
  const parsed = updateContentReportSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const existing = await prisma.contentReport.findUnique({
    where: { id },
    include: {
      comment: {
        select: {
          id: true,
          body: true,
          author: { select: { id: true, name: true, username: true } },
        },
      },
      post: {
        select: {
          id: true,
          title: true,
          caption: true,
          author: { select: { id: true, name: true, username: true } },
        },
      },
    },
  });

  if (!existing) {
    return NextResponse.json(
      { error: "REPORT_NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const { status, reviewNote } = parsed.data;
  const updated = await prisma.contentReport.update({
    where: { id: existing.id },
    data: {
      status,
      reviewNote: reviewNote !== undefined ? reviewNote?.trim() || null : existing.reviewNote,
      reviewedById: user.id,
      reviewedAt: new Date(),
    },
    include: {
      reporter: {
        select: { id: true, name: true, username: true, image: true, accountPrivacy: true },
      },
      reviewedBy: {
        select: { id: true, name: true, username: true, image: true, accountPrivacy: true },
      },
    },
  });

  const targetSummary =
    existing.targetType === "COMMENT"
      ? String(existing.comment?.body || "").slice(0, 140)
      : String(existing.post?.title || existing.post?.caption || "").slice(0, 140);
  const targetUser =
    existing.targetType === "COMMENT"
      ? existing.comment?.author || null
      : existing.post?.author || null;

  await writeAuditLog(prisma, {
    actor: user,
    request,
    deviceInfo,
    action: "REVIEW_CONTENT_REPORT",
    targetType: "CONTENT_REPORT",
    targetId: updated.id,
    targetSummary,
    targetUser,
    details: {
      reportId: updated.id,
      reportTargetType: existing.targetType,
      status,
      reviewNote: updated.reviewNote || null,
    },
  });

  return NextResponse.json(
    {
      report: {
        id: updated.id,
        status: updated.status,
        reviewNote: updated.reviewNote,
        reviewedAt: updated.reviewedAt,
        reporter: updated.reporter ? sanitizeCommunityUser(updated.reporter) : null,
        reviewedBy: updated.reviewedBy ? sanitizeCommunityUser(updated.reviewedBy) : null,
      },
    },
    { headers: NO_STORE_HEADERS },
  );
}
