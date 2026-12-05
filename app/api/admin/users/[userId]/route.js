import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { isSyntheticEmail } from "@/lib/auth/phone.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import {
  isProtectedSuperAdmin,
  isRestrictionActive,
  resolveEffectiveRole,
} from "@/lib/moderation/permissions.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * GET /api/admin/users/[userId]
 * Super Admin detailed moderation card for one user (restrictions, devices, role, content counts).
 */
export async function GET(request, context) {
  const { errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const { userId } = await context.params;
  if (!userId) {
    return NextResponse.json({ error: "USER_ID_REQUIRED" }, { status: 400 });
  }

  const prisma = getPrisma();
  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      hasRealEmail: true,
      phone: true,
      username: true,
      bio: true,
      image: true,
      role: true,
      accountPrivacy: true,
      mediaDeletedAt: true,
      createdAt: true,
      mediaRestrictions: {
        orderBy: { createdAt: "desc" },
        take: 30,
        include: {
          createdBy: { select: { id: true, name: true, username: true } },
          revokedBy: { select: { id: true, name: true, username: true } },
        },
      },
      userDevices: {
        orderBy: { lastSeenAt: "desc" },
        take: 20,
      },
      _count: {
        select: {
          communityPosts: true,
          communityComments: true,
          issueReports: true,
          pages: true,
          databases: true,
        },
      },
    },
  });

  if (!target) {
    return NextResponse.json(
      { error: "USER_NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const now = new Date();
  const deviceKeys = target.userDevices.map((d) => d.deviceKey);
  const activeDeviceBans =
    deviceKeys.length > 0
      ? await prisma.bannedDevice.findMany({
          where: {
            deviceKey: { in: deviceKeys },
            isActive: true,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        })
      : [];
  const banByDeviceKey = new Map(activeDeviceBans.map((b) => [b.deviceKey, b]));

  const role = resolveEffectiveRole(target);
  const protectedAccount = isProtectedSuperAdmin(target);

  return NextResponse.json(
    {
      user: {
        id: target.id,
        name: target.name,
        username: target.username,
        bio: target.bio,
        email:
          target.hasRealEmail && !isSyntheticEmail(target.email)
            ? target.email
            : null,
        phone: target.phone || null,
        avatarUrl: target.image
          ? `/api/community/avatar/${encodeURIComponent(target.id)}`
          : null,
        role,
        isProtectedSuperAdmin: protectedAccount,
        accountPrivacy: target.accountPrivacy,
        mediaDeletedAt: target.mediaDeletedAt,
        createdAt: target.createdAt,
        counts: {
          posts: target._count.communityPosts,
          comments: target._count.communityComments,
          issues: target._count.issueReports,
          pages: target._count.pages,
          databases: target._count.databases,
        },
        restrictions: target.mediaRestrictions.map((r) => ({
          id: r.id,
          type: r.type,
          reason: r.reason,
          expiresAt: r.expiresAt,
          isActive: r.isActive,
          isCurrentlyActive: isRestrictionActive(r, now),
          createdAt: r.createdAt,
          revokedAt: r.revokedAt,
          createdBy: r.createdBy,
          revokedBy: r.revokedBy,
        })),
        devices: target.userDevices.map((d) => {
          const activeBan = banByDeviceKey.get(d.deviceKey) || null;
          return {
            id: d.id,
            deviceKey: d.deviceKey,
            deviceType: d.deviceType,
            deviceModel: d.deviceModel,
            osName: d.osName,
            browserName: d.browserName,
            deviceLabel: d.deviceLabel,
            lastIp: d.lastIp,
            hadPriorBan: d.hadPriorBan,
            banCount: d.banCount,
            lastBannedAt: d.lastBannedAt,
            firstSeenAt: d.firstSeenAt,
            lastSeenAt: d.lastSeenAt,
            activeDeviceBan: activeBan
              ? {
                  id: activeBan.id,
                  reason: activeBan.reason,
                  expiresAt: activeBan.expiresAt,
                }
              : null,
          };
        }),
      },
    },
    { headers: NO_STORE_HEADERS },
  );
}
