import crypto from "node:crypto";

const USERNAME_RE = /^[a-z0-9_]{3,24}$/;

const RESERVED_USERNAMES = new Set([
  "admin",
  "api",
  "app",
  "auth",
  "bookmarks",
  "community",
  "explore",
  "feed",
  "help",
  "home",
  "login",
  "logout",
  "me",
  "messages",
  "nosha",
  "notifications",
  "page",
  "profile",
  "root",
  "search",
  "settings",
  "share",
  "signup",
  "support",
  "system",
  "u",
  "user",
  "users",
  "workspace",
]);

export function normalizeUsername(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "");
}

export function isValidUsername(raw) {
  const normalized = normalizeUsername(raw);
  if (!USERNAME_RE.test(normalized)) return false;
  if (RESERVED_USERNAMES.has(normalized)) return false;
  return true;
}

export function isReservedUsername(raw) {
  return RESERVED_USERNAMES.has(normalizeUsername(raw));
}

export function generateFallbackUsername(seedName = "") {
  const base = String(seedName || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 12);
  const rand = crypto.randomBytes(4).toString("hex");
  const candidate = base && base.length >= 2 ? `${base}_${rand}` : `nosha_${rand}`;
  return candidate.slice(0, 24);
}

/**
 * Generates a unique username in PostgreSQL, retrying with random suffixes if needed.
 */
export async function ensureUniqueUsername(prisma, seedName = "", excludeUserId = null) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = generateFallbackUsername(seedName);
    if (!isValidUsername(candidate)) continue;
    const existing = await prisma.user.findUnique({
      where: { username: candidate },
      select: { id: true },
    });
    if (!existing || (excludeUserId && existing.id === excludeUserId)) {
      return candidate;
    }
  }
  return `u_${crypto.randomBytes(6).toString("hex")}`;
}
