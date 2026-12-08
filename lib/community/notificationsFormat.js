import { REPORT_REASON_META } from "@/lib/moderation/constants.js";

/**
 * Formats any Notification record into a human-readable summary (Arabic or English).
 */
export function renderNotificationText(n, lang = "ar") {
  const isEn = lang === "en";
  const actor = n?.actor?.name || (isEn ? "Someone" : "أحد المستخدمين");
  const meta = n?.metadata || {};

  if (isEn) {
    switch (n?.type) {
      case "NEW_POST":
        return `${actor} published a new note: “${meta.postTitle || "New summary"}”`;
      case "NEW_MESSAGE":
        return meta.shareTitle
          ? `${actor} shared a file with you: “${meta.shareTitle}”`
          : `${actor} sent you a message${meta.preview ? `: ${meta.preview}` : ""}`;
      case "NEW_FOLLOW":
        return `${actor} started following you`;
      case "FOLLOW_REQUEST":
        return `${actor} requested to follow you`;
      case "FOLLOW_ACCEPTED":
        return `${actor} accepted your follow request`;
      case "NEW_RATING":
        return `${actor} rated “${meta.title || "your file"}” ${meta.stars || 5} stars`;
      case "NEW_FORK":
        return `${actor} duplicated “${meta.sourceTitle || "your file"}” to their workspace`;
      case "COMMENT_REPLY":
        return `${actor} replied to your comment${meta.preview ? `: “${meta.preview}”` : ""}`;
      case "COMMENT_MENTION":
        return `${actor} mentioned you in a comment${meta.preview ? `: “${meta.preview}”` : ""}`;
      case "CONTENT_REPORT": {
        const targetWord = meta.targetType === "POST" ? "post" : "comment";
        const reasonLabel =
          REPORT_REASON_META[meta.reason]?.labelEn || meta.reason || "Violation";
        const reporter = meta.reporterName || actor;
        return `New ${targetWord} report from ${reporter} (${reasonLabel})`;
      }
      default:
        return `New notification from ${actor}`;
    }
  }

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
