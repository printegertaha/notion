import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { isSyntheticEmail } from "@/lib/auth/phone.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import {
  isProtectedSuperAdmin,
  resolveEffectiveRole,
} from "@/lib/moderation/permissions.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * GET /api/admin/users?q=...&filter=all|restricted|moderators|media_deleted&limit=40
 * Super Admin user directory for managing bans, roles, and account actions.
 */
export async function GET(request) {
  const { errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "").trim().slice(0, 120);
  const filter = (searchParams.get("filter") || "all").toLowerCase();
  const limit = Math.min(80, Math.max(10, Number(searchParams.get("limit") || 40) || 40));

  const now = new Date();
  const whereParts = [];

  if (q) {
    const cleanHandle = q.replace(/^@+/, "");
    whereParts.push({
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { username: { contains: cleanHandle, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
        { phone: { contains: q, mode: "insensitive" } },
      ],
    });
  }

  if (filter === "restricted") {
    whereParts.push({
      OR: [
        { mediaDeletedAt: { not: null } },
        {
          mediaRestrictions: {
            some: {
              isActive: true,
              OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            },
          },
        },
      ],
    });
  } else if (filter === "moderators") {
    whereParts.push({
      role: { in: ["MODERATOR", "SUPER_ADMIN"] },
    });
  } else if (filter === "media_deleted") {
    whereParts.push({
      mediaDeletedAt: { not: null },
    });
  }

  const prisma = getPrisma();
  const users = await prisma.user.findMany({
    where: whereParts.length > 0 ? { AND: whereParts } : {},
    orderBy: [{ createdAt: "desc" }],
    take: limit,
    select: {
      id: true,
      name: true,
      email: true,
      hasRealEmail: true,
      phone: true,
      username: true,
      image: true,
      role: true,
      accountPrivacy: true,
      mediaDeletedAt: true,
      publicPostsCount: true,
      createdAt: true,
      mediaRestrictions: {
        where: {
          isActive: true,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          type: true,
          reason: true,
          expiresAt: true,
          createdAt: true,
        },
      },
      _count: {
        select: {
          communityPosts: true,
          issueReports: true,
          userDevices: true,
        },
      },
    },
  });

  const items = users.map((u) => {
    const role = resolveEffectiveRole(u);
    const protectedAccount = isProtectedSuperAdmin(u);
    return {
      id: u.id,
      name: u.name,
      username: u.username,
      email: u.hasRealEmail && !isSyntheticEmail(u.email) ? u.email : null,
      phone: u.phone || null,
      avatarUrl: u.image ? `/api/community/avatar/${encodeURIComponent(u.id)}` : null,
      role,
      isProtectedSuperAdmin: protectedAccount,
      accountPrivacy: u.accountPrivacy,
      mediaDeletedAt: u.mediaDeletedAt,
      createdAt: u.createdAt,
      activeRestrictions: u.mediaRestrictions,
      counts: {
        posts: u._count.communityPosts,
        issues: u._count.issueReports,
        devices: u._count.userDevices,
      },
    };
  });

  return NextResponse.json({ items }, { headers: NO_STORE_HEADERS });
}
