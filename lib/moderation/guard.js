import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session.js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import { extractDeviceInfo, recordUserDevice } from "@/lib/moderation/device.js";
import {
  evaluateMediaAccess,
  isModeratorOrAbove,
  isProtectedSuperAdmin,
  isSuperAdmin,
} from "@/lib/moderation/permissions.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

/**
 * Ensures the hard-protected Super Admin email is always synced to `SUPER_ADMIN` in DB.
 */
async function ensureProtectedSuperAdminSynced(prisma, user) {
  if (!prisma || !user?.id) return;
  if (isProtectedSuperAdmin(user) && user.role !== "SUPER_ADMIN") {
    await prisma.user
      .update({
        where: { id: user.id },
        data: { role: "SUPER_ADMIN" },
      })
      .catch(() => {});
  }
}

/**
 * Loads full Media access context for the current request (user + active restrictions + device ban).
 */
export async function getMediaAccessContext(request, { fresh = true } = {}) {
  if (!isDatabaseConfigured()) {
    return {
      user: null,
      deviceInfo: extractDeviceInfo(request),
      access: evaluateMediaAccess({ user: null }),
      dbReady: false,
    };
  }

  const prisma = getPrisma();
  const deviceInfo = extractDeviceInfo(request);
  const session = await getServerSession({ fresh }).catch(() => null);
  const user = session?.user || null;

  if (user?.id) {
    void ensureProtectedSuperAdminSynced(prisma, user);
    void recordUserDevice(prisma, user, request, { deviceInfoOverride: deviceInfo });
  }

  const now = new Date();
  const [restrictions, deviceBan] = await Promise.all([
    user?.id
      ? prisma.mediaRestriction.findMany({
          where: {
            userId: user.id,
            isActive: true,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
    deviceInfo?.deviceKey
      ? prisma.bannedDevice.findFirst({
          where: {
            deviceKey: deviceInfo.deviceKey,
            isActive: true,
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          },
        })
      : Promise.resolve(null),
  ]);

  const access = evaluateMediaAccess({
    user,
    restrictions,
    deviceBan,
    now,
  });

  return {
    user,
    deviceInfo,
    access,
    dbReady: true,
  };
}

/**
 * Enforces Media access & granular restrictions inside any Community / Issues Route Handler.
 *
 * Actions:
 * - "VIEW_MEDIA": blocks FULL_MEDIA_BAN, MEDIA_DELETED, and DEVICE_BAN
 * - "CREATE_POST": also blocks MEDIA_READ_ONLY and POST_BAN
 * - "CREATE_ISSUE": also blocks MEDIA_READ_ONLY and ISSUE_BAN
 * - "CREATE_POST_COMMENT": also blocks MEDIA_READ_ONLY and POST_BAN
 * - "CREATE_ISSUE_COMMENT": also blocks MEDIA_READ_ONLY and ISSUE_BAN
 * - "MESSAGE" | "INTERACT" | "EDIT_PROFILE": also blocks MEDIA_READ_ONLY
 */
export async function enforceMediaAccess(
  request,
  { requireUser = false, action = "VIEW_MEDIA", fresh = true } = {},
) {
  if (!isDatabaseConfigured()) {
    return {
      user: null,
      access: null,
      deviceInfo: null,
      errorResponse: NextResponse.json(
        { error: "DATABASE_NOT_CONFIGURED" },
        { status: 503, headers: NO_STORE_HEADERS },
      ),
    };
  }

  const { user, access, deviceInfo } = await getMediaAccessContext(request, {
    fresh: requireUser ? true : fresh,
  });

  if (requireUser && !user) {
    return {
      user: null,
      access,
      deviceInfo,
      errorResponse: NextResponse.json(
        { error: "UNAUTHORIZED" },
        { status: 401, headers: NO_STORE_HEADERS },
      ),
    };
  }

  if (access.blockedFromMedia) {
    return {
      user,
      access,
      deviceInfo,
      errorResponse: NextResponse.json(
        {
          error: "MEDIA_BANNED",
          restriction: access.primaryBlock,
        },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  if (action === "CREATE_POST" && !access.canPost) {
    const r =
      access.restrictionsByType?.MEDIA_READ_ONLY ||
      access.restrictionsByType?.POST_BAN;
    return {
      user,
      access,
      deviceInfo,
      errorResponse: NextResponse.json(
        {
          error: access.readOnly ? "MEDIA_READ_ONLY" : "POST_BANNED",
          restriction: r,
        },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  if (action === "CREATE_ISSUE" && !access.canCreateIssue) {
    const r =
      access.restrictionsByType?.MEDIA_READ_ONLY ||
      access.restrictionsByType?.ISSUE_BAN;
    return {
      user,
      access,
      deviceInfo,
      errorResponse: NextResponse.json(
        {
          error: access.readOnly ? "MEDIA_READ_ONLY" : "ISSUE_BANNED",
          restriction: r,
        },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  if (action === "CREATE_POST_COMMENT" && !access.canCommentOnPost) {
    const r =
      access.restrictionsByType?.MEDIA_READ_ONLY ||
      access.restrictionsByType?.POST_BAN;
    return {
      user,
      access,
      deviceInfo,
      errorResponse: NextResponse.json(
        {
          error: access.readOnly ? "MEDIA_READ_ONLY" : "POST_BANNED",
          restriction: r,
        },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  if (action === "CREATE_ISSUE_COMMENT" && !access.canCommentOnIssue) {
    const r =
      access.restrictionsByType?.MEDIA_READ_ONLY ||
      access.restrictionsByType?.ISSUE_BAN;
    return {
      user,
      access,
      deviceInfo,
      errorResponse: NextResponse.json(
        {
          error: access.readOnly ? "MEDIA_READ_ONLY" : "ISSUE_BANNED",
          restriction: r,
        },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  if (
    (action === "MESSAGE" || action === "INTERACT" || action === "EDIT_PROFILE") &&
    access.readOnly
  ) {
    return {
      user,
      access,
      deviceInfo,
      errorResponse: NextResponse.json(
        {
          error: "MEDIA_READ_ONLY",
          restriction: access.restrictionsByType?.MEDIA_READ_ONLY || null,
        },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  return { user, access, deviceInfo, errorResponse: null };
}

/**
 * Requires an authenticated MODERATOR or SUPER_ADMIN.
 */
export async function requireModerator(request) {
  if (!isDatabaseConfigured()) {
    return {
      user: null,
      deviceInfo: null,
      errorResponse: NextResponse.json(
        { error: "DATABASE_NOT_CONFIGURED" },
        { status: 503, headers: NO_STORE_HEADERS },
      ),
    };
  }

  const session = await getServerSession({ fresh: true }).catch(() => null);
  const user = session?.user || null;
  if (!user) {
    return {
      user: null,
      deviceInfo: null,
      errorResponse: NextResponse.json(
        { error: "UNAUTHORIZED" },
        { status: 401, headers: NO_STORE_HEADERS },
      ),
    };
  }

  const prisma = getPrisma();
  const deviceInfo = extractDeviceInfo(request);
  void ensureProtectedSuperAdminSynced(prisma, user);
  void recordUserDevice(prisma, user, request, { deviceInfoOverride: deviceInfo });

  if (!isModeratorOrAbove(user)) {
    return {
      user: null,
      deviceInfo,
      errorResponse: NextResponse.json(
        { error: "MODERATOR_REQUIRED" },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  return { user, deviceInfo, errorResponse: null };
}

/**
 * Requires an authenticated SUPER_ADMIN.
 */
export async function requireSuperAdmin(request) {
  const mod = await requireModerator(request);
  if (mod.errorResponse) return mod;

  if (!isSuperAdmin(mod.user)) {
    return {
      user: null,
      deviceInfo: mod.deviceInfo,
      errorResponse: NextResponse.json(
        { error: "SUPER_ADMIN_REQUIRED" },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
    };
  }

  return mod;
}
