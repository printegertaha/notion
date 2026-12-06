import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * GET /api/community/mentions?q=...
 * Returns eligible accounts for `@username` mention autocomplete.
 * Strictly excludes SOLO (study-only) accounts, media-deleted accounts, and active FULL_MEDIA_BAN accounts.
 */
export async function GET(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "VIEW_MEDIA",
    fresh: false,
  });
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const rawQ = (searchParams.get("q") || "").trim();
  const cleanQ = rawQ.replace(/^@+/, "").slice(0, 30);

  const prisma = getPrisma();
  const now = new Date();

  const rows = await prisma.user.findMany({
    where: {
      username: { not: null },
      accountPrivacy: { in: ["PRIVATE", "PUBLIC"] },
      mediaDeletedAt: null,
      id: { not: user.id },
      NOT: {
        mediaRestrictions: {
          some: {
            type: "FULL_MEDIA_BAN",
            isActive: true,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        },
      },
      ...(cleanQ
        ? {
            OR: [
              { username: { contains: cleanQ, mode: "insensitive" } },
              { name: { contains: cleanQ, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    take: 8,
    orderBy: [{ followersCount: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      name: true,
      username: true,
      image: true,
      accountPrivacy: true,
    },
  });

  return NextResponse.json(
    { users: rows.map(sanitizeCommunityUser) },
    { headers: NO_STORE_HEADERS },
  );
}
