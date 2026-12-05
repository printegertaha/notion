import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

/**
 * GET /api/community/pages?q=...
 * Lightweight metadata-only list of the authenticated user's non-deleted pages
 * for the Community "مشاركة ملف من نوشه" picker and DM file attachment picker.
 */
export async function GET(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "").trim();

  const prisma = getPrisma();
  const pages = await prisma.page.findMany({
    where: {
      ownerId: user.id,
      deletedAt: null,
      ...(q
        ? { title: { contains: q, mode: "insensitive" } }
        : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 40,
    select: {
      id: true,
      title: true,
      icon: true,
      privacy: true,
      allowDuplicate: true,
      updatedAt: true,
    },
  });

  return NextResponse.json(
    { pages },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
