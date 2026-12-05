import { resolveEffectiveRole } from "@/lib/moderation/permissions.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Normalizes Egyptian mobile numbers ONLY (prefixes 010, 011, 012, 015).
 * Accepts:
 * - Local 11 digits: 01012345678
 * - International E.164: +201012345678
 * - Local 10 digits without leading 0: 1012345678
 * Strips spaces, dashes, and parentheses before validation.
 * Returns canonical E.164 (+201xxxxxxxxx) or null if invalid.
 *
 * @param {string} raw
 * @returns {string | null}
 */
export function normalizeEgyptianPhone(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/[\s\-()]/g, "");
  if (!cleaned) return null;

  // +20 followed by 10 digits starting with 10, 11, 12, 15
  if (/^\+201[0125]\d{8}$/.test(cleaned)) {
    return cleaned;
  }

  // 01 followed by 0,1,2,5 and 8 digits (11 digits total)
  if (/^01[0125]\d{8}$/.test(cleaned)) {
    return `+20${cleaned.slice(1)}`;
  }

  // 10 digits without leading zero starting with 10, 11, 12, 15
  if (/^1[0125]\d{8}$/.test(cleaned)) {
    return `+20${cleaned}`;
  }

  return null;
}

export function isSyntheticEmail(email) {
  if (typeof email !== "string") return false;
  return email.trim().toLowerCase().endsWith(".invalid");
}

export function buildSyntheticPhoneEmail(canonicalPhone) {
  const digits = canonicalPhone.replace(/^\+/, "");
  return `phone.${digits}@phone.nosha.invalid`;
}

/**
 * Resolves a single "Email or Phone" input into a canonical email or Egyptian phone.
 * Rejects manual ".invalid" domain emails.
 *
 * @param {string} raw
 */
export function resolveIdentifier(raw) {
  if (typeof raw !== "string") {
    return { type: "invalid" };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { type: "invalid" };
  }

  if (trimmed.includes("@")) {
    const lower = trimmed.toLowerCase();
    if (isSyntheticEmail(lower) || !EMAIL_REGEX.test(lower)) {
      return { type: "invalid" };
    }
    return { type: "email", email: lower };
  }

  const phone = normalizeEgyptianPhone(trimmed);
  if (phone) {
    return {
      type: "phone",
      phone,
      syntheticEmail: buildSyntheticPhoneEmail(phone),
    };
  }

  return { type: "invalid" };
}

/**
 * Strips synthetic .invalid emails from any user object sent to clients or Formula engine.
 *
 * @param {Record<string, any> | null | undefined} user
 */
export function sanitizeUserForClient(user) {
  if (!user) return null;
  const hasRealEmail =
    typeof user.hasRealEmail === "boolean"
      ? user.hasRealEmail
      : Boolean(user.email && !isSyntheticEmail(user.email));
  const role = resolveEffectiveRole(user);

  return {
    id: user.id,
    name: user.name || "",
    image: user.image || null,
    username: user.username || null,
    bio: user.bio || null,
    role,
    isSuperAdmin: role === "SUPER_ADMIN",
    isModerator: role === "MODERATOR",
    canModerate: role === "SUPER_ADMIN" || role === "MODERATOR",
    mediaDeletedAt: user.mediaDeletedAt || null,
    accountPrivacy: ["SOLO", "PRIVATE", "PUBLIC"].includes(user.accountPrivacy)
      ? user.accountPrivacy
      : "SOLO",
    followersCount: Number.isFinite(user.followersCount) ? user.followersCount : 0,
    followingCount: Number.isFinite(user.followingCount) ? user.followingCount : 0,
    publicPostsCount: Number.isFinite(user.publicPostsCount) ? user.publicPostsCount : 0,
    profileViewsCount: Number.isFinite(user.profileViewsCount) ? user.profileViewsCount : 0,
    email: hasRealEmail && !isSyntheticEmail(user.email) ? user.email : null,
    phone: user.phone || null,
    hasRealEmail,
    preferredLang: user.preferredLang === "en" ? "en" : "ar",
    preferredTheme: ["light", "dark", "system"].includes(user.preferredTheme)
      ? user.preferredTheme
      : "system",
    editorAppearance: user.editorAppearance || {
      font: "default",
      smallText: false,
      fullWidth: false,
    },
  };
}

/**
 * Strips all private/account fields (email, phone, preferences) for public/community surfaces.
 * Built directly on top of `sanitizeUserForClient` so synthetic emails can never leak.
 *
 * @param {Record<string, any> | null | undefined} user
 */
export function sanitizeCommunityUser(user) {
  const safe = sanitizeUserForClient(user);
  if (!safe) return null;
  return {
    id: safe.id,
    name: safe.name,
    username: safe.username,
    bio: safe.bio,
    image: safe.image,
    avatarUrl: safe.image ? `/api/community/avatar/${encodeURIComponent(safe.id)}` : null,
    accountPrivacy: safe.accountPrivacy,
    followersCount: safe.followersCount,
    followingCount: safe.followingCount,
    publicPostsCount: safe.publicPostsCount,
    role: safe.role,
  };
}
