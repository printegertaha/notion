export const PROTECTED_SUPER_ADMIN_EMAIL = "taha64686@gmail.com";

export const DEVICE_COOKIE_NAME = "nosha_did";

export const MAX_ISSUE_IMAGES = 5;

export const RESTRICTION_META = {
  FULL_MEDIA_BAN: {
    key: "FULL_MEDIA_BAN",
    label: "حظر كامل من الميديا",
    shortLabel: "محظور من الميديا",
    description:
      "يمنع الحساب من دخول المجتمع وصفحة المشاكل نهائياً طوال المدة، مع بقاء مساحة المذاكرة وملفاته سليمة تماماً.",
    tone: "danger",
  },
  MEDIA_READ_ONLY: {
    key: "MEDIA_READ_ONLY",
    label: "وضع التصفح فقط",
    shortLabel: "تصفح فقط",
    description:
      "يمكنه التصفح فقط داخل الميديا؛ محظور من نشر البوستات وكتابة المشاكل والتعليقات والمراسلة والتقييم.",
    tone: "amber",
  },
  POST_BAN: {
    key: "POST_BAN",
    label: "حظر رفع البوستات",
    shortLabel: "محظور من البوستات",
    description:
      "يمنع نشر بوستات جديدة أو التعليق على البوستات في المجتمع فقط (لا يؤثر على المشاكل).",
    tone: "orange",
  },
  ISSUE_BAN: {
    key: "ISSUE_BAN",
    label: "حظر كتابة المشاكل",
    shortLabel: "محظور من المشاكل",
    description:
      "يمنع تسجيل أو كتابة مشاكل جديدة والتعليق على المشاكل فقط (لا يؤثر على باقي المجتمع).",
    tone: "violet",
  },
};

export const DURATION_PRESETS = [
  { key: "1h", label: "ساعة واحدة", ms: 1 * 60 * 60 * 1000 },
  { key: "6h", label: "6 ساعات", ms: 6 * 60 * 60 * 1000 },
  { key: "12h", label: "12 ساعة", ms: 12 * 60 * 60 * 1000 },
  { key: "24h", label: "يوم واحد (24 ساعة)", ms: 24 * 60 * 60 * 1000 },
  { key: "3d", label: "3 أيام", ms: 3 * 24 * 60 * 60 * 1000 },
  { key: "7d", label: "أسبوع (7 أيام)", ms: 7 * 24 * 60 * 60 * 1000 },
  { key: "14d", label: "أسبوعان", ms: 14 * 24 * 60 * 60 * 1000 },
  { key: "30d", label: "شهر (30 يوماً)", ms: 30 * 24 * 60 * 60 * 1000 },
  { key: "90d", label: "3 أشهر", ms: 90 * 24 * 60 * 60 * 1000 },
  { key: "custom", label: "مدة / تاريخ مخصص", ms: null },
  { key: "permanent", label: "دائم (بدون انتهاء)", ms: null },
];

export const ROLE_LABELS_AR = {
  SUPER_ADMIN: "سوبر أدمن",
  MODERATOR: "مشرف (Moderator)",
  USER: "مستخدم",
};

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

export const REPORT_REASON_META = {
  SPAM: { key: "SPAM", label: "رسائل مزعجة أو سبام (Spam)" },
  ABUSE: { key: "ABUSE", label: "إساءة أو ألفاظ غير لائقة" },
  HARASSMENT: { key: "HARASSMENT", label: "مضايقة أو تنمر" },
  MISINFORMATION: { key: "MISINFORMATION", label: "معلومات مضللة" },
  OTHER: { key: "OTHER", label: "سبب آخر" },
};

export const REPORT_STATUS_META = {
  PENDING: { key: "PENDING", label: "قيد المراجعة", tone: "amber" },
  REVIEWED: { key: "REVIEWED", label: "تمت المراجعة", tone: "blue" },
  RESOLVED: { key: "RESOLVED", label: "تم اتخاذ إجراء", tone: "emerald" },
  DISMISSED: { key: "DISMISSED", label: "مرفوض / لا مخالفة", tone: "muted" },
};
