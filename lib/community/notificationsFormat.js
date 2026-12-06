import { REPORT_REASON_META } from "@/lib/moderation/constants.js";

/**
 * Formats any Notification record into an Arabic human-readable summary.
 */
export function renderNotificationText(n) {
  const actor = n?.actor?.name || "أحد المستخدمين";
  const meta = n?.metadata || {};

  switch (n?.type) {
    case "NEW_POST":
      return `${actor} نشر ملفاً جديداً: «${meta.postTitle || "ملخص جديد"}»`;
    case "NEW_MESSAGE":
      return meta.shareTitle
        ? `${actor} أرسل لك ملفاً: «${meta.shareTitle}»`
        : `${actor} أرسل لك رسالة: ${meta.preview || ""}`;
    case "NEW_FOLLOW":
      return `بدأ ${actor} بمتابعتك`;
    case "FOLLOW_REQUEST":
      return `${actor} يطلب متابعة حسابك`;
    case "FOLLOW_ACCEPTED":
      return `قبل ${actor} طلب متابعتك`;
    case "NEW_RATING":
      return `قيّم ${actor} «${meta.title || "ملفك"}» بـ ${meta.stars || 5} نجوم`;
    case "NEW_FORK":
      return `نسخ ${actor} «${meta.sourceTitle || "ملفك"}» إلى مساحته`;
    case "COMMENT_REPLY":
      return `${actor} ردّ على تعليقك${meta.preview ? `: «${meta.preview}»` : ""}`;
    case "COMMENT_MENTION":
      return `${actor} أشار إليك في تعليق${meta.preview ? `: «${meta.preview}»` : ""}`;
    case "CONTENT_REPORT": {
      const targetWord = meta.targetType === "POST" ? "منشور" : "تعليق";
      const reasonLabel = REPORT_REASON_META[meta.reason]?.label || meta.reason || "مخالفة";
      const reporter = meta.reporterName || actor;
      return `بلاغ جديد على ${targetWord} من ${reporter} (${reasonLabel})`;
    }
    default:
      return `إشعار جديد من ${actor}`;
  }
}

/**
 * Resolves the destination URL for clicking a Notification item.
 */
export function resolveNotificationHref(n) {
  const meta = n?.metadata || {};

  if (n?.type === "CONTENT_REPORT") {
    return "/community/admin?tab=reports";
  }
  if (n?.type === "COMMENT_REPLY" || n?.type === "COMMENT_MENTION") {
    if (meta.shareToken) return `/s/${encodeURIComponent(meta.shareToken)}`;
    if (meta.issueId || meta.targetType === "issue") return "/community/issues";
    return "/community";
  }
  if (n?.type === "NEW_MESSAGE") {
    return `/community/messages?c=${encodeURIComponent(n.entityId || "")}`;
  }
  if (meta.shareToken) {
    return `/s/${encodeURIComponent(meta.shareToken)}`;
  }
  if (n?.actor?.username) {
    return `/community/u/${encodeURIComponent(n.actor.username)}`;
  }
  return "/community";
}
