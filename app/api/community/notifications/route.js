import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

/**
 * GET /api/community/notifications?limit=30
 * Lists the authenticated user's notifications with sanitized actor info.
 */
export async function GET(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const limit = Math.min(50, Math.max(5, Number(searchParams.get("limit") || 30) || 30));

  const prisma = getPrisma();
  const rows = await prisma.notification.findMany({
    where: { recipientId: user.id },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      actor: {
        select: {
          id: true,
          name: true,
          username: true,
          image: true,
          accountPrivacy: true,
        },
      },
    },
  });

  const items = rows.map((n) => ({
    id: n.id,
    type: n.type,
    entityType: n.entityType,
    entityId: n.entityId,
    metadata: n.metadata || {},
    isRead: n.isRead,
    createdAt: n.createdAt,
    actor: n.actor ? sanitizeCommunityUser(n.actor) : null,
  }));

  return NextResponse.json(
    { items },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
