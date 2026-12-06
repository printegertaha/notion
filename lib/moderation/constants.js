export const PROTECTED_SUPER_ADMIN_EMAIL = "taha64686@gmail.com";

export const DEVICE_COOKIE_NAME = "nosha_did";

export const MAX_ISSUE_IMAGES = 5;

export const RESTRICTION_META = {
  FULL_MEDIA_BAN: {
    key: "FULL_MEDIA_BAN",
    label: "حظر كامل من الميديا",
    labelEn: "Full Media Ban",
    shortLabel: "محظور من الميديا",
    shortLabelEn: "Banned from Media",
    description:
      "يمنع الحساب من دخول المجتمع وصفحة المشاكل نهائياً طوال المدة، مع بقاء مساحة المذاكرة وملفاته سليمة تماماً.",
    descriptionEn:
      "Prevents the account from accessing the Community and Issues pages for the duration, while keeping their workspace and notes completely intact.",
    tone: "danger",
  },
  MEDIA_READ_ONLY: {
    key: "MEDIA_READ_ONLY",
    label: "وضع التصفح فقط",
    labelEn: "Read-Only Mode",
    shortLabel: "تصفح فقط",
    shortLabelEn: "Read-only",
    description:
      "يمكنه التصفح فقط داخل الميديا؛ محظور من نشر البوستات وكتابة المشاكل والتعليقات والمراسلة والتقييم.",
    descriptionEn:
      "Can browse Media only; blocked from publishing posts, creating issues, commenting, messaging, and rating.",
    tone: "amber",
  },
  POST_BAN: {
    key: "POST_BAN",
    label: "حظر رفع البوستات",
    labelEn: "Post Ban",
    shortLabel: "محظور من البوستات",
    shortLabelEn: "Banned from Posts",
    description:
      "يمنع نشر بوستات جديدة أو التعليق على البوستات في المجتمع فقط (لا يؤثر على المشاكل).",
    descriptionEn:
      "Blocks publishing new posts or commenting on posts in the Community only (does not affect Issues).",
    tone: "orange",
  },
  ISSUE_BAN: {
    key: "ISSUE_BAN",
    label: "حظر كتابة المشاكل",
    labelEn: "Issue Ban",
    shortLabel: "محظور من المشاكل",
    shortLabelEn: "Banned from Issues",
    description:
      "يمنع تسجيل أو كتابة مشاكل جديدة والتعليق على المشاكل فقط (لا يؤثر على باقي المجتمع).",
    descriptionEn:
      "Blocks reporting new issues or commenting on issues only (does not affect the rest of the Community).",
    tone: "violet",
  },
};

export const DURATION_PRESETS = [
  { key: "1h", label: "ساعة واحدة", labelEn: "1 hour", ms: 1 * 60 * 60 * 1000 },
  { key: "6h", label: "6 ساعات", labelEn: "6 hours", ms: 6 * 60 * 60 * 1000 },
  { key: "12h", label: "12 ساعة", labelEn: "12 hours", ms: 12 * 60 * 60 * 1000 },
  { key: "24h", label: "يوم واحد (24 ساعة)", labelEn: "1 day (24 hours)", ms: 24 * 60 * 60 * 1000 },
  { key: "3d", label: "3 أيام", labelEn: "3 days", ms: 3 * 24 * 60 * 60 * 1000 },
  { key: "7d", label: "أسبوع (7 أيام)", labelEn: "1 week (7 days)", ms: 7 * 24 * 60 * 60 * 1000 },
  { key: "14d", label: "أسبوعان", labelEn: "2 weeks", ms: 14 * 24 * 60 * 60 * 1000 },
  { key: "30d", label: "شهر (30 يوماً)", labelEn: "1 month (30 days)", ms: 30 * 24 * 60 * 60 * 1000 },
  { key: "90d", label: "3 أشهر", labelEn: "3 months", ms: 90 * 24 * 60 * 60 * 1000 },
  { key: "custom", label: "مدة / تاريخ مخصص", labelEn: "Custom duration / date", ms: null },
  { key: "permanent", label: "دائم (بدون انتهاء)", labelEn: "Permanent (no expiry)", ms: null },
];

export const ROLE_LABELS_AR = {
  SUPER_ADMIN: "سوبر أدمن",
  MODERATOR: "مشرف (Moderator)",
  USER: "مستخدم",
};

export const ROLE_LABELS_EN = {
  SUPER_ADMIN: "Super Admin",
  MODERATOR: "Moderator",
  USER: "User",
};

export function getRoleLabel(role, lang = "ar") {
  return (lang === "en" ? ROLE_LABELS_EN : ROLE_LABELS_AR)[role] || role;
}

export const AUDIT_ACTION_LABELS = {
  DELETE_POST: "حذف منشور",
  DELETE_COMMENT: "حذف تعليق",
  DELETE_ISSUE: "حذف مشكلة",
  RESOLVE_ISSUE: "تحديد مشكلة كـ «تم الحل»",
  REOPEN_ISSUE: "إعادة فتح مشكلة («لم تُحل»)",
  BAN_USER_MEDIA: "تقييد / حظر حساب في الميديا",
  REVOKE_RESTRICTION: "إلغاء حظر / تقييد حساب",
  WIPE_MEDIA_DATA: "حذف بيانات الميديا لحساب (بدون حظر)",
  DELETE_FROM_MEDIA: "حذف حساب من الميديا نهائياً",
  DELETE_ACCOUNT_COMPLETELY: "حذف حساب بالكامل ببياناته",
  BAN_DEVICE: "حظر جهاز من الميديا",
  UNBAN_DEVICE: "فك حظر جهاز عن الميديا",
  SET_USER_ROLE: "تغيير صلاحية حساب",
  CONTENT_REPORT_SUBMITTED: "إرسال بلاغ على محتوى",
  REVIEW_CONTENT_REPORT: "مراجعة / تحديث حالة بلاغ محتوى",
};

export const AUDIT_ACTION_LABELS_EN = {
  DELETE_POST: "Deleted post",
  DELETE_COMMENT: "Deleted comment",
  DELETE_ISSUE: "Deleted issue",
  RESOLVE_ISSUE: "Marked issue as Resolved",
  REOPEN_ISSUE: "Reopened issue (Unresolved)",
  BAN_USER_MEDIA: "Restricted / banned account in Media",
  REVOKE_RESTRICTION: "Revoked account restriction / ban",
  WIPE_MEDIA_DATA: "Wiped account Media data (without ban)",
  DELETE_FROM_MEDIA: "Permanently removed account from Media",
  DELETE_ACCOUNT_COMPLETELY: "Completely deleted account & data",
  BAN_DEVICE: "Banned device from Media",
  UNBAN_DEVICE: "Unbanned device from Media",
  SET_USER_ROLE: "Changed account role",
  CONTENT_REPORT_SUBMITTED: "Submitted content report",
  REVIEW_CONTENT_REPORT: "Reviewed / updated content report status",
};

export function getAuditActionLabel(action, lang = "ar") {
  return (lang === "en" ? AUDIT_ACTION_LABELS_EN : AUDIT_ACTION_LABELS)[action] || action;
}

export const REPORT_REASON_META = {
  SPAM: { key: "SPAM", label: "رسائل مزعجة أو سبام (Spam)", labelEn: "Spam or unwanted messages" },
  ABUSE: { key: "ABUSE", label: "إساءة أو ألفاظ غير لائقة", labelEn: "Abuse or inappropriate language" },
  HARASSMENT: { key: "HARASSMENT", label: "مضايقة أو تنمر", labelEn: "Harassment or bullying" },
  MISINFORMATION: { key: "MISINFORMATION", label: "معلومات مضللة", labelEn: "Misinformation" },
  OTHER: { key: "OTHER", label: "سبب آخر", labelEn: "Other reason" },
};

export const REPORT_STATUS_META = {
  PENDING: { key: "PENDING", label: "قيد المراجعة", labelEn: "Pending review", tone: "amber" },
  REVIEWED: { key: "REVIEWED", label: "تمت المراجعة", labelEn: "Reviewed", tone: "blue" },
  RESOLVED: { key: "RESOLVED", label: "تم اتخاذ إجراء", labelEn: "Action taken", tone: "emerald" },
  DISMISSED: { key: "DISMISSED", label: "مرفوض / لا مخالفة", labelEn: "Dismissed / No violation", tone: "muted" },
};
