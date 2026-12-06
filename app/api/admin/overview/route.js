import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { requireModerator } from "@/lib/moderation/guard.js";
import { isSuperAdmin } from "@/lib/moderation/permissions.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * GET /api/admin/overview
 * Returns clean KPI overview for the Admin Hub.
 * Super Admin receives full system KPIs; Moderator receives content/issues KPIs only.
 */
export async function GET(request) {
  const { user, errorResponse } = await requireModerator(request);
  if (errorResponse) return errorResponse;

  const prisma = getPrisma();
  const superAdmin = isSuperAdmin(user);
  const now = new Date();
  const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  if (!superAdmin) {
    const [openIssues, resolvedIssues, pendingReports, totalPosts, totalComments] =
      await Promise.all([
        prisma.issueReport.count({ where: { status: "OPEN" } }),
        prisma.issueReport.count({ where: { status: "RESOLVED" } }),
        prisma.contentReport.count({ where: { status: "PENDING" } }),
        prisma.communityPost.count(),
        prisma.communityComment.count(),
      ]);

    return NextResponse.json(
      {
        role: "MODERATOR",
        kpis: {
          openIssues,
          resolvedIssues,
          pendingReports,
          totalPosts,
          totalComments,
        },
      },
      { headers: NO_STORE_HEADERS },
    );
  }

  const [
    totalUsers,
    moderatorsCount,
    activeRestrictionsCount,
    openIssues,
    resolvedIssues,
    pendingReports,
    devicesWithPriorBan,
    activeBannedDevices,
    recentLogs24h,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { role: "MODERATOR" } }),
    prisma.mediaRestriction.count({
      where: {
        isActive: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    }),
    prisma.issueReport.count({ where: { status: "OPEN" } }),
    prisma.issueReport.count({ where: { status: "RESOLVED" } }),
    prisma.contentReport.count({ where: { status: "PENDING" } }),
    prisma.userDevice.count({ where: { hadPriorBan: true } }),
    prisma.bannedDevice.count({
      where: {
        isActive: true,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    }),
    prisma.adminAuditLog.count({
      where: { createdAt: { gte: last24h } },
    }),
  ]);

  return NextResponse.json(
    {
      role: "SUPER_ADMIN",
      kpis: {
        totalUsers,
        moderatorsCount,
        activeRestrictionsCount,
        openIssues,
        resolvedIssues,
        pendingReports,
        devicesWithPriorBan,
        activeBannedDevices,
        recentLogs24h,
      },
    },
    { headers: NO_STORE_HEADERS },
  );
}
