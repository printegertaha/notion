import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { decodeCursor, encodeCursor } from "@/lib/community/cache.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import {
  formatAuditDateTimeAr,
  formatAuditLogSentenceAr,
} from "@/lib/moderation/audit.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * GET /api/admin/logs?action=all|DELETE_POST|...&q=...&cursor=...&limit=30
 * Super Admin exclusive professional audit trail of all Super Admin & Moderator actions.
 */
export async function GET(request) {
  const { errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const action = (searchParams.get("action") || "all").trim();
  const q = (searchParams.get("q") || "").trim().slice(0, 120);
  const limit = Math.min(60, Math.max(10, Number(searchParams.get("limit") || 30) || 30));
  const cursor = decodeCursor(searchParams.get("cursor"));

  const whereParts = [];
  if (action && action !== "all") {
    whereParts.push({ action });
  }
  if (q) {
    const cleanQ = q.replace(/^@+/, "");
    whereParts.push({
      OR: [
        { actorName: { contains: q, mode: "insensitive" } },
        { actorUsername: { contains: cleanQ, mode: "insensitive" } },
        { targetSummary: { contains: q, mode: "insensitive" } },
        { targetUsername: { contains: cleanQ, mode: "insensitive" } },
        { actorDeviceLabel: { contains: q, mode: "insensitive" } },
        { actorIp: { contains: q, mode: "insensitive" } },
      ],
    });
  }
  if (cursor?.id && cursor?.createdAt) {
    whereParts.push({
      OR: [
        { createdAt: { lt: new Date(cursor.createdAt) } },
        { createdAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
      ],
    });
  }

  const prisma = getPrisma();
  const rows = await prisma.adminAuditLog.findMany({
    where: whereParts.length > 0 ? { AND: whereParts } : {},
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const sliced = hasMore ? rows.slice(0, limit) : rows;
  const last = sliced[sliced.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({ id: last.id, createdAt: last.createdAt.toISOString() })
      : null;

  const items = sliced.map((log) => {
    const { dateText, timeText } = formatAuditDateTimeAr(log.createdAt);
    return {
      id: log.id,
      actorId: log.actorId,
      actorName: log.actorName,
      actorUsername: log.actorUsername,
      actorEmail: log.actorEmail,
      actorRole: log.actorRole,
      action: log.action,
      targetType: log.targetType,
      targetId: log.targetId,
      targetSummary: log.targetSummary,
      targetUserId: log.targetUserId,
      targetUsername: log.targetUsername,
      detailsJson: log.detailsJson,
      actorDeviceKey: log.actorDeviceKey,
      actorDeviceLabel: log.actorDeviceLabel,
      actorDeviceType: log.actorDeviceType,
      actorOs: log.actorOs,
      actorBrowser: log.actorBrowser,
      actorUserAgent: log.actorUserAgent,
      actorIp: log.actorIp,
      createdAt: log.createdAt,
      dateText,
      timeText,
      sentenceAr: formatAuditLogSentenceAr(log),
    };
  });

  return NextResponse.json({ items, nextCursor }, { headers: NO_STORE_HEADERS });
}
