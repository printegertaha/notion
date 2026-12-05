import {
  DURATION_PRESETS,
  PROTECTED_SUPER_ADMIN_EMAIL,
} from "@/lib/moderation/constants.js";

export function normalizeEmail(email) {
  if (typeof email !== "string") return "";
  return email.trim().toLowerCase();
}

export function isProtectedSuperAdminEmail(email) {
  return normalizeEmail(email) === PROTECTED_SUPER_ADMIN_EMAIL;
}

export function isProtectedSuperAdmin(user) {
  if (!user) return false;
  return isProtectedSuperAdminEmail(user.email);
}

/**
 * Resolves the authoritative role for any user.
 * `taha64686@gmail.com` is ALWAYS guaranteed SUPER_ADMIN regardless of DB state.
 */
export function resolveEffectiveRole(user) {
  if (!user) return "USER";
  if (isProtectedSuperAdmin(user)) return "SUPER_ADMIN";
  if (user.role === "SUPER_ADMIN") return "SUPER_ADMIN";
  if (user.role === "MODERATOR") return "MODERATOR";
  return "USER";
}

export function isSuperAdmin(user) {
  return resolveEffectiveRole(user) === "SUPER_ADMIN";
}

export function isModerator(user) {
  return resolveEffectiveRole(user) === "MODERATOR";
}

export function isModeratorOrAbove(user) {
  const role = resolveEffectiveRole(user);
  return role === "SUPER_ADMIN" || role === "MODERATOR";
}

export function canModerateContent(user) {
  return isModeratorOrAbove(user);
}

/**
 * Verifies whether `actor` can perform an administrative account/sanction/role action on `targetUser`.
 * Strictly forbids ANY sanction, data wipe, deletion, or demotion of `taha64686@gmail.com`.
 */
export function assertCanManageTarget({ actor, targetUser }) {
  if (!isSuperAdmin(actor)) {
    return { ok: false, status: 403, error: "SUPER_ADMIN_REQUIRED" };
  }
  if (!targetUser) {
    return { ok: false, status: 404, error: "USER_NOT_FOUND" };
  }
  if (isProtectedSuperAdmin(targetUser)) {
    return { ok: false, status: 403, error: "PROTECTED_SUPER_ADMIN" };
  }
  if (actor.id && targetUser.id && actor.id === targetUser.id) {
    return { ok: false, status: 400, error: "CANNOT_TARGET_SELF" };
  }
  return { ok: true };
}

/**
 * Returns true if a MediaRestriction or BannedDevice record is currently active.
 */
export function isRestrictionActive(record, now = new Date()) {
  if (!record || !record.isActive) return false;
  if (!record.expiresAt) return true;
  const expMs = new Date(record.expiresAt).getTime();
  if (Number.isNaN(expMs)) return false;
  return expMs > now.getTime();
}

/**
 * Computes expiration timestamp from duration preset, custom numeric hours/days, or custom ISO date.
 * Returns `{ ok: true, expiresAt: Date | null, durationLabel: string }` or `{ ok: false, error }`.
 */
export function computeRestrictionExpiry({
  durationKey = "24h",
  customHours = null,
  customDays = null,
  customExpiresAt = null,
  now = new Date(),
} = {}) {
  const nowMs = now.getTime();

  if (durationKey === "permanent") {
    return { ok: true, expiresAt: null, durationLabel: "دائم" };
  }

  if (durationKey === "custom") {
    if (customExpiresAt) {
      const parsed = new Date(customExpiresAt);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= nowMs + 60_000) {
        return { ok: false, error: "INVALID_CUSTOM_EXPIRY" };
      }
      return {
        ok: true,
        expiresAt: parsed,
        durationLabel: `حتى ${parsed.toISOString()}`,
      };
    }

    const hoursNum = Number(customHours || 0);
    const daysNum = Number(customDays || 0);
    const totalMs =
      (Number.isFinite(hoursNum) && hoursNum > 0 ? hoursNum * 3600 * 1000 : 0) +
      (Number.isFinite(daysNum) && daysNum > 0 ? daysNum * 86400 * 1000 : 0);

    if (totalMs < 60_000 || totalMs > 10 * 365 * 86400 * 1000) {
      return { ok: false, error: "INVALID_CUSTOM_DURATION" };
    }

    const parts = [];
    if (daysNum > 0) parts.push(`${daysNum} يوم`);
    if (hoursNum > 0) parts.push(`${hoursNum} ساعة`);

    return {
      ok: true,
      expiresAt: new Date(nowMs + totalMs),
      durationLabel: parts.join(" و ") || "مدة مخصصة",
    };
  }

  const preset = DURATION_PRESETS.find((p) => p.key === durationKey && p.ms);
  if (!preset) {
    return { ok: false, error: "INVALID_DURATION_PRESET" };
  }

  return {
    ok: true,
    expiresAt: new Date(nowMs + preset.ms),
    durationLabel: preset.label,
  };
}

/**
 * Central pure evaluator for Media access capabilities (Community + Issues).
 * Study workspace routes NEVER call this — bans strictly scope to Media only.
 */
export function evaluateMediaAccess({
  user = null,
  restrictions = [],
  deviceBan = null,
  now = new Date(),
} = {}) {
  const role = resolveEffectiveRole(user);

  // Absolute immunity for the protected Super Admin account
  if (isProtectedSuperAdmin(user)) {
    return {
      role: "SUPER_ADMIN",
      isSuperAdmin: true,
      isModerator: false,
      canModerate: true,
      blockedFromMedia: false,
      readOnly: false,
      canPost: true,
      canCreateIssue: true,
      canCommentOnPost: true,
      canCommentOnIssue: true,
      canMessage: true,
      canInteract: true,
      canEditProfile: true,
      mediaDeleted: false,
      activeRestrictions: [],
      deviceBan: null,
      primaryBlock: null,
    };
  }

  const activeRestrictions = (Array.isArray(restrictions) ? restrictions : [])
    .filter((r) => isRestrictionActive(r, now))
    .map((r) => ({
      id: r.id,
      type: r.type,
      reason: r.reason || null,
      expiresAt: r.expiresAt ? new Date(r.expiresAt).toISOString() : null,
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    }));

  const activeDeviceBan = isRestrictionActive(deviceBan, now)
    ? {
        id: deviceBan.id,
        deviceKey: deviceBan.deviceKey,
        deviceLabel: deviceBan.deviceLabel,
        reason: deviceBan.reason || null,
        expiresAt: deviceBan.expiresAt
          ? new Date(deviceBan.expiresAt).toISOString()
          : null,
      }
    : null;

  const fullMediaBan =
    activeRestrictions.find((r) => r.type === "FULL_MEDIA_BAN") || null;
  const readOnlyBan =
    activeRestrictions.find((r) => r.type === "MEDIA_READ_ONLY") || null;
  const postBan = activeRestrictions.find((r) => r.type === "POST_BAN") || null;
  const issueBan =
    activeRestrictions.find((r) => r.type === "ISSUE_BAN") || null;

  const mediaDeleted = Boolean(user?.mediaDeletedAt);
  const blockedFromMedia = Boolean(activeDeviceBan || fullMediaBan || mediaDeleted);
  const readOnly = Boolean(!blockedFromMedia && readOnlyBan);

  let primaryBlock = null;
  if (activeDeviceBan) {
    primaryBlock = {
      kind: "DEVICE_BAN",
      reason: activeDeviceBan.reason || "تم حظر هذا الجهاز من دخول الميديا.",
      expiresAt: activeDeviceBan.expiresAt,
    };
  } else if (mediaDeleted) {
    primaryBlock = {
      kind: "MEDIA_DELETED",
      reason:
        fullMediaBan?.reason ||
        "تم حذف هذا الحساب من الميديا نهائياً. يمكنك الاستمرار في المذاكرة وكتابة ملفاتك بشكل طبيعي.",
      expiresAt: null,
    };
  } else if (fullMediaBan) {
    primaryBlock = {
      kind: "FULL_MEDIA_BAN",
      reason: fullMediaBan.reason || "تم حظر هذا الحساب من دخول الميديا.",
      expiresAt: fullMediaBan.expiresAt,
    };
  }

  return {
    role,
    isSuperAdmin: role === "SUPER_ADMIN",
    isModerator: role === "MODERATOR",
    canModerate: role === "SUPER_ADMIN" || role === "MODERATOR",
    blockedFromMedia,
    readOnly,
    canPost: !blockedFromMedia && !readOnly && !postBan,
    canCreateIssue: !blockedFromMedia && !readOnly && !issueBan,
    canCommentOnPost: !blockedFromMedia && !readOnly && !postBan,
    canCommentOnIssue: !blockedFromMedia && !readOnly && !issueBan,
    canMessage: !blockedFromMedia && !readOnly,
    canInteract: !blockedFromMedia && !readOnly,
    canEditProfile: !blockedFromMedia && !readOnly,
    mediaDeleted,
    activeRestrictions,
    restrictionsByType: {
      FULL_MEDIA_BAN: fullMediaBan,
      MEDIA_READ_ONLY: readOnlyBan,
      POST_BAN: postBan,
      ISSUE_BAN: issueBan,
    },
    deviceBan: activeDeviceBan,
    primaryBlock,
  };
}
