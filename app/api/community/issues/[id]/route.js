import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { enforceMediaAccess, requireModerator } from "@/lib/moderation/guard.js";
import { updateIssueStatusSchema } from "@/lib/moderation/validators.js";
import { writeAuditLog } from "@/lib/moderation/audit.js";
import { isModeratorOrAbove } from "@/lib/moderation/permissions.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * PATCH /api/community/issues/[id]
 * Moderator / Super Admin: updates issue status (OPEN / RESOLVED) + optional resolutionNote.
 * Always writes an Audit Log entry!
 */
export async function PATCH(request, context) {
  const { user, deviceInfo, errorResponse } = await requireModerator(request);
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: "ISSUE_ID_REQUIRED" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = updateIssueStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const existing = await prisma.issueReport.findUnique({
    where: { id },
    include: {
      author: { select: { id: true, name: true, username: true } },
    },
  });

  if (!existing) {
    return NextResponse.json(
      { error: "ISSUE_NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const nextStatus = parsed.data.status;
  const note =
    parsed.data.resolutionNote !== undefined
      ? parsed.data.resolutionNote?.trim() || null
      : existing.resolutionNote;

  const updated = await prisma.issueReport.update({
    where: { id: existing.id },
    data: {
      status: nextStatus,
      resolutionNote: nextStatus === "RESOLVED" ? note : note,
      resolvedById: nextStatus === "RESOLVED" ? user.id : null,
      resolvedAt: nextStatus === "RESOLVED" ? new Date() : null,
    },
    include: {
      resolvedBy: { select: { id: true, name: true, username: true, role: true } },
    },
  });

  await writeAuditLog(prisma, {
    actor: user,
    request,
    deviceInfo,
    action: nextStatus === "RESOLVED" ? "RESOLVE_ISSUE" : "REOPEN_ISSUE",
    targetType: "ISSUE",
    targetId: existing.id,
    targetSummary: existing.title,
    targetUser: existing.author,
    details: {
      previousStatus: existing.status,
      nextStatus,
      resolutionNote: note,
    },
  });

  return NextResponse.json(
    {
      issue: {
        id: updated.id,
        status: updated.status,
        resolutionNote: updated.resolutionNote,
        resolvedAt: updated.resolvedAt,
        resolvedBy: updated.resolvedBy,
      },
    },
    { headers: NO_STORE_HEADERS },
  );
}

/**
 * DELETE /api/community/issues/[id]
 * Author can delete their own issue; Moderator or Super Admin can delete ANY issue (logged in Audit Log).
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
    return NextResponse.json({ error: "ISSUE_ID_REQUIRED" }, { status: 400 });
  }

  const prisma = getPrisma();
  const existing = await prisma.issueReport.findUnique({
    where: { id },
    include: {
      author: { select: { id: true, name: true, username: true } },
    },
  });

  if (!existing) {
    return NextResponse.json(
      { error: "ISSUE_NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const isOwner = existing.authorId === user.id;
  const isStaff = isModeratorOrAbove(user);

  if (!isOwner && !isStaff) {
    return NextResponse.json(
      { error: "FORBIDDEN" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const body = await request.json().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 300) : null;

  await prisma.issueReport.delete({ where: { id: existing.id } });

  // Log moderation deletions (or any staff deletion so Super Admin sees everything)
  if (isStaff && (!isOwner || reason)) {
    await writeAuditLog(prisma, {
      actor: user,
      request,
      deviceInfo,
      action: "DELETE_ISSUE",
      targetType: "ISSUE",
      targetId: existing.id,
      targetSummary: existing.title,
      targetUser: existing.author,
      details: {
        reason: reason || null,
        deletedByOwner: isOwner,
        descriptionPreview: String(existing.description || "").slice(0, 240),
        statusAtDeletion: existing.status,
      },
    });
  }

  return NextResponse.json(
    { deleted: true, id: existing.id },
    { headers: NO_STORE_HEADERS },
  );
}
