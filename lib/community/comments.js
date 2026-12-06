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

/**
 * Computes the effective parentId for a 2-level nested reply:
 * - Depth 0 (root): reply attaches to targetComment.id (becomes depth 1)
 * - Depth 1 (reply to root): reply attaches to targetComment.id (becomes depth 2)
 * - Depth 2 (reply to a depth-1 reply): reply attaches to targetComment.parentId (stays depth 2)
 */
export function resolveReplyParentId(targetComment, commentsById) {
  if (!targetComment?.id) return null;
  if (!targetComment.parentId) return targetComment.id;

  const lookup =
    commentsById instanceof Map
      ? commentsById.get(targetComment.parentId)
      : commentsById?.[targetComment.parentId];

  if (!lookup || !lookup.parentId) {
    return targetComment.id;
  }
  return targetComment.parentId;
}

/**
 * Walks parentId upward to return the top-level root comment ID for a given comment.
 */
export function findThreadRootId(commentId, commentsById) {
  if (!commentId) return null;
  const visited = new Set();
  let currentId = commentId;

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const node =
      commentsById instanceof Map
        ? commentsById.get(currentId)
        : commentsById?.[currentId];
    if (!node) return currentId;
    if (!node.parentId || !((commentsById instanceof Map) ? commentsById.has(node.parentId) : Boolean(commentsById?.[node.parentId]))) {
      return node.id;
    }
    currentId = node.parentId;
  }

  return commentId;
}

/**
 * Recursively counts all nested replies under a comment tree node.
 */
export function countCommentDescendants(node) {
  if (!node || !Array.isArray(node.replies) || node.replies.length === 0) {
    return 0;
  }
  let total = 0;
  for (const child of node.replies) {
    total += 1 + countCommentDescendants(child);
  }
  return total;
}

/**
 * Maps an API/network comment publish failure into a clear Arabic explanation.
 */
export function formatCommentPublishErrorAr({
  errorCode = null,
  status = 0,
  restriction = null,
  isNetworkError = false,
  isOffline = false,
} = {}) {
  if (isOffline || isNetworkError) {
    return "انقطاع الاتصال بالإنترنت أو تعذّر الوصول إلى الخادم.";
  }
  if (errorCode === "UNAUTHORIZED" || status === 401) {
    return "انتهت جلسة تسجيل الدخول، يرجى تسجيل الدخول مرة أخرى.";
  }
  if (errorCode === "MEDIA_BANNED") {
    return restriction?.reason
      ? `حسابك محظور من الميديا (${restriction.reason}).`
      : "حسابك أو جهازك محظور حالياً من استخدام الميديا.";
  }
  if (errorCode === "MEDIA_READ_ONLY") {
    return "حسابك في وضع التصفح فقط حالياً ولا يمكنك إضافة تعليقات.";
  }
  if (errorCode === "POST_BANNED") {
    return "حسابك محظور مؤقتاً من التعليق على المنشورات.";
  }
  if (errorCode === "ISSUE_BANNED") {
    return "حسابك محظور مؤقتاً من التعليق على المشاكل.";
  }
  if (errorCode === "RATE_LIMITED" || status === 429) {
    return "تم إرسال عدد كبير من التعليقات خلال وقت قصير، حاول بعد قليل.";
  }
  if (errorCode === "POST_NOT_FOUND") {
    return "المنشور لم يعد موجوداً أو تم حذفه.";
  }
  if (errorCode === "ISSUE_NOT_FOUND") {
    return "المشكلة لم تعد موجودة أو تم حذفها.";
  }
  if (
    errorCode === "PARENT_COMMENT_NOT_FOUND" ||
    errorCode === "INVALID_PARENT_COMMENT"
  ) {
    return "التعليق الذي تحاول الرد عليه لم يعد موجوداً أو تم حذفه.";
  }
  if (errorCode === "VALIDATION_ERROR" || status === 400) {
    return "نص التعليق غير صالح أو يتجاوز الحد المسموح به.";
  }
  if (errorCode === "DATABASE_NOT_CONFIGURED" || status === 503) {
    return "الخدمة غير متاحة مؤقتاً، يرجى المحاولة لاحقاً.";
  }
  return status
    ? `حدث خطأ في الخادم أثناء الحفظ (رمز ${status}).`
    : "حدث خطأ غير متوقع أثناء نشر التعليق.";
}

/**
 * Formats a user-facing notification message when background comment publishing fails.
 */
export function buildCommentFailureMessageAr({
  body = "",
  isReply = false,
  reason = "",
} = {}) {
  const cleanBody = String(body || "").trim().replace(/\s+/g, " ");
  const snippet =
    cleanBody.length > 55 ? `${cleanBody.slice(0, 55).trimEnd()}…` : cleanBody;
  const prefix = isReply ? "لم يتم نشر ردّك" : "لم يتم نشر تعليقك";
  const quoted = snippet ? ` «${snippet}»` : "";
  return `${prefix}${quoted} بسبب: ${reason}`;
}
