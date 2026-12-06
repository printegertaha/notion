import {
  isProtectedSuperAdmin,
  isRestrictionActive,
} from "@/lib/moderation/permissions.js";

const MENTION_REGEX =
  /(^|[\s([{\u200B-\u200F])@([a-zA-Z0-9_]{3,24})(?=$|[^a-zA-Z0-9_])/g;

/**
 * Extracts unique normalized lowercase `@username` mentions from text.
 * Excludes email-like patterns such as `user@example.com`.
 */
export function extractMentionUsernames(text, maxCount = 10) {
  if (typeof text !== "string" || !text.trim()) return [];
  const seen = new Set();
  const list = [];
  const re = new RegExp(MENTION_REGEX.source, "g");
  let match;
  while ((match = re.exec(text)) !== null) {
    const username = String(match[2] || "").toLowerCase();
    if (!username || seen.has(username)) continue;
    seen.add(username);
    list.push(username);
    if (list.length >= maxCount) break;
  }
  return list;
}

/**
 * Checks whether a user account is eligible to appear in mention suggestions and receive mentions:
 * - Has a non-empty `username`
 * - Uses Media (`PUBLIC` or `PRIVATE`, strictly NOT `SOLO` study-only mode)
 * - Not media-deleted (`mediaDeletedAt === null`)
 * - Not under an active `FULL_MEDIA_BAN` (protected Super Admin is always exempt)
 */
export function isMentionEligibleUser(
  user,
  activeRestrictions = [],
  now = new Date(),
) {
  if (!user || !user.username) return false;
  if (user.accountPrivacy !== "PUBLIC" && user.accountPrivacy !== "PRIVATE") {
    return false;
  }
  if (isProtectedSuperAdmin(user)) return true;
  if (user.mediaDeletedAt) return false;

  const restrictions = Array.isArray(activeRestrictions) ? activeRestrictions : [];
  const hasFullMediaBan = restrictions.some(
    (r) => r?.type === "FULL_MEDIA_BAN" && isRestrictionActive(r, now),
  );
  return !hasFullMediaBan;
}

/**
 * Groups flat comments into top-level threads with nested 1-level `replies` ordered chronologically.
 * Any comment whose parentId is missing from the loaded list falls back cleanly as top-level.
 */
export function buildCommentThreads(flatComments) {
  if (!Array.isArray(flatComments) || flatComments.length === 0) return [];

  const byId = new Map();
  const roots = [];

  for (const raw of flatComments) {
    if (!raw?.id) continue;
    byId.set(raw.id, { ...raw, replies: [] });
  }

  for (const raw of flatComments) {
    if (!raw?.id) continue;
    const node = byId.get(raw.id);
    if (raw.parentId && raw.parentId !== raw.id && byId.has(raw.parentId)) {
      byId.get(raw.parentId).replies.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

/**
 * Splits a comment body into plain text and `@username` mention segments for safe React rendering.
 */
export function parseCommentBodySegments(body) {
  const text = typeof body === "string" ? body : "";
  if (!text) return [];

  const segments = [];
  const re = new RegExp(MENTION_REGEX.source, "g");
  let lastIndex = 0;
  let match;

  while ((match = re.exec(text)) !== null) {
    const prefix = match[1] || "";
    const rawHandle = match[2] || "";
    const mentionStart = match.index + prefix.length;

    if (mentionStart > lastIndex) {
      segments.push({
        type: "text",
        value: text.slice(lastIndex, mentionStart),
      });
    }

    const token = `@${rawHandle}`;
    segments.push({
      type: "mention",
      value: token,
      username: rawHandle.toLowerCase(),
    });
    lastIndex = mentionStart + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({
      type: "text",
      value: text.slice(lastIndex),
    });
  }

  return segments;
}
