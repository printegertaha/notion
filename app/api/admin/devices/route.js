import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { requireSuperAdmin } from "@/lib/moderation/guard.js";
import { isProtectedSuperAdminEmail, isRestrictionActive } from "@/lib/moderation/permissions.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * GET /api/admin/devices?filter=prior_ban|banned|all&q=...
 * Super Admin device registry showing every device linked to previously banned accounts,
 * currently banned devices, and all recorded devices for future device-level Media bans.
 */
export async function GET(request) {
  const { errorResponse } = await requireSuperAdmin(request);
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const filter = (searchParams.get("filter") || "prior_ban").toLowerCase();
  const q = (searchParams.get("q") || "").trim().slice(0, 120);

  const prisma = getPrisma();
  const now = new Date();

  const [allBans, devices] = await Promise.all([
    prisma.bannedDevice.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        createdBy: { select: { id: true, name: true, username: true } },
      },
    }),
    prisma.userDevice.findMany({
      where: {
        ...(filter === "prior_ban" ? { hadPriorBan: true } : {}),
        ...(q
          ? {
              OR: [
                { deviceLabel: { contains: q, mode: "insensitive" } },
                { deviceModel: { contains: q, mode: "insensitive" } },
                { osName: { contains: q, mode: "insensitive" } },
                { browserName: { contains: q, mode: "insensitive" } },
                { deviceKey: { contains: q, mode: "insensitive" } },
                { userNameSnapshot: { contains: q, mode: "insensitive" } },
                { usernameSnapshot: { contains: q.replace(/^@+/, ""), mode: "insensitive" } },
                { lastIp: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: [{ hadPriorBan: "desc" }, { lastSeenAt: "desc" }],
      take: 150,
      include: {
        user: {
          select: { id: true, name: true, username: true, email: true, role: true },
        },
      },
    }),
  ]);

  const activeBansByKey = new Map();
  const activeBannedDevices = [];
  for (const ban of allBans) {
    if (isRestrictionActive(ban, now)) {
      activeBansByKey.set(ban.deviceKey, ban);
      activeBannedDevices.push({
        id: ban.id,
        deviceKey: ban.deviceKey,
        deviceLabel: ban.deviceLabel,
        deviceType: ban.deviceType,
        osName: ban.osName,
        browserName: ban.browserName,
        lastIp: ban.lastIp,
        sourceUserId: ban.sourceUserId,
        sourceName: ban.sourceName,
        sourceUsername: ban.sourceUsername,
        reason: ban.reason,
        expiresAt: ban.expiresAt,
        createdAt: ban.createdAt,
        createdBy: ban.createdBy,
      });
    }
  }

  // Group recorded user_device rows by deviceKey so Super Admin can see ALL accounts that used the same device
  const grouped = new Map();
  for (const row of devices) {
    const email = row.user?.email || row.userEmailSnapshot || "";
    const isProtected = isProtectedSuperAdminEmail(email);

    let bucket = grouped.get(row.deviceKey);
    if (!bucket) {
      const ban = activeBansByKey.get(row.deviceKey) || null;
      bucket = {
        deviceKey: row.deviceKey,
        deviceType: row.deviceType,
        deviceModel: row.deviceModel,
        osName: row.osName,
        browserName: row.browserName,
        deviceLabel: row.deviceLabel,
        lastIp: row.lastIp,
        hadPriorBan: row.hadPriorBan,
        banCount: row.banCount,
        lastBannedAt: row.lastBannedAt,
        firstSeenAt: row.firstSeenAt,
        lastSeenAt: row.lastSeenAt,
        isProtectedDevice: isProtected,
        activeDeviceBan: ban
          ? {
              id: ban.id,
              reason: ban.reason,
              expiresAt: ban.expiresAt,
              createdAt: ban.createdAt,
            }
          : null,
        accounts: [],
      };
      grouped.set(row.deviceKey, bucket);
    } else {
      bucket.hadPriorBan = bucket.hadPriorBan || row.hadPriorBan;
      bucket.banCount = Math.max(bucket.banCount, row.banCount || 0);
      if (isProtected) bucket.isProtectedDevice = true;
      if (row.lastSeenAt > bucket.lastSeenAt) {
        bucket.lastSeenAt = row.lastSeenAt;
        bucket.lastIp = row.lastIp;
      }
      if (row.lastBannedAt && (!bucket.lastBannedAt || row.lastBannedAt > bucket.lastBannedAt)) {
        bucket.lastBannedAt = row.lastBannedAt;
      }
    }

    bucket.accounts.push({
      userId: row.user?.id || row.userId || null,
      name: row.user?.name || row.userNameSnapshot || "حساب محذوف",
      username: row.user?.username || row.usernameSnapshot || null,
      deleted: !row.user,
      hadPriorBan: row.hadPriorBan,
      banCount: row.banCount,
      lastSeenAt: row.lastSeenAt,
    });
  }

  let items = Array.from(grouped.values());
  if (filter === "banned") {
    items = items.filter((d) => Boolean(d.activeDeviceBan));
    // Include banned devices that might not have a current UserDevice row
    const existingKeys = new Set(items.map((d) => d.deviceKey));
    for (const ban of activeBannedDevices) {
      if (existingKeys.has(ban.deviceKey)) continue;
      if (
        q &&
        !`${ban.deviceLabel} ${ban.deviceKey} ${ban.sourceName || ""} ${ban.sourceUsername || ""}`
          .toLowerCase()
          .includes(q.toLowerCase())
      ) {
        continue;
      }
      items.push({
        deviceKey: ban.deviceKey,
        deviceType: ban.deviceType || "Unknown",
        deviceModel: ban.deviceLabel,
        osName: ban.osName || "غير معروف",
        browserName: ban.browserName || "غير معروف",
        deviceLabel: ban.deviceLabel,
        lastIp: ban.lastIp,
        hadPriorBan: true,
        banCount: 1,
        lastBannedAt: ban.createdAt,
        firstSeenAt: ban.createdAt,
        lastSeenAt: ban.createdAt,
        isProtectedDevice: false,
        activeDeviceBan: {
          id: ban.id,
          reason: ban.reason,
          expiresAt: ban.expiresAt,
          createdAt: ban.createdAt,
        },
        accounts: ban.sourceName
          ? [
              {
                userId: ban.sourceUserId,
                name: ban.sourceName,
                username: ban.sourceUsername,
                deleted: false,
                hadPriorBan: true,
                banCount: 1,
                lastSeenAt: ban.createdAt,
              },
            ]
          : [],
      });
    }
  }

  return NextResponse.json(
    {
      items,
      activeBannedDevicesCount: activeBannedDevices.length,
    },
    { headers: NO_STORE_HEADERS },
  );
}
