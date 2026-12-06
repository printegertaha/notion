import {
  AUDIT_ACTION_LABELS,
  REPORT_REASON_META,
  REPORT_STATUS_META,
  RESTRICTION_META,
  ROLE_LABELS_AR,
} from "@/lib/moderation/constants.js";
import { extractDeviceInfo } from "@/lib/moderation/device.js";
import { resolveEffectiveRole } from "@/lib/moderation/permissions.js";

/**
 * Formats an ISO timestamp / Date into readable Arabic date and clock time (Africa/Cairo).
 */
export function formatAuditDateTimeAr(dateInput) {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) {
    return { dateText: "—", timeText: "—" };
  }
  try {
    const dateText = new Intl.DateTimeFormat("ar-EG", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(dt);
    const timeText = new Intl.DateTimeFormat("ar-EG", {
      timeZone: "Africa/Cairo",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }).format(dt);
    return { dateText, timeText };
  } catch {
    return {
      dateText: dt.toISOString().slice(0, 10),
      timeText: dt.toISOString().slice(11, 19),
    };
  }
}

/**
 * Formats a rich, professional Arabic audit sentence matching:
 * «المشرف سعيد (@sa3ed.xyz) قام بحذف المنشور "..." — من الجهاز: ... — بتاريخ ... الساعة ...»
 */
export function formatAuditLogSentenceAr(log) {
  if (!log) return "";
  const rolePrefix =
    log.actorRole === "SUPER_ADMIN"
      ? "السوبر أدمن"
      : log.actorRole === "MODERATOR"
        ? "المشرف"
        : "المستخدم";
  const actorHandle = log.actorUsername ? ` (@${log.actorUsername})` : "";
  const actorPart = `${rolePrefix} ${log.actorName || "غير معروف"}${actorHandle}`;

  const summary = String(log.targetSummary || "").trim();
  const details = log.detailsJson || {};
  let verbPhrase = AUDIT_ACTION_LABELS[log.action] || log.action;

  switch (log.action) {
    case "DELETE_POST":
      verbPhrase = `قام بحذف المنشور «${summary || "بدون عنوان"}»`;
      break;
    case "DELETE_COMMENT":
      verbPhrase = `قام بحذف التعليق «${summary || "تعليق"}»`;
      break;
    case "DELETE_ISSUE":
      verbPhrase = `قام بحذف المشكلة «${summary || "مشكلة"}»`;
      break;
    case "RESOLVE_ISSUE":
      verbPhrase = `حدّث حالة المشكلة «${summary || "مشكلة"}» إلى «تم الحل»`;
      break;
    case "REOPEN_ISSUE":
      verbPhrase = `أعاد فتح المشكلة «${summary || "مشكلة"}» إلى «لم تُحل بعد»`;
      break;
    case "BAN_USER_MEDIA": {
      const rLabel =
        RESTRICTION_META[details.restrictionType]?.label ||
        details.restrictionType ||
        "حظر";
      const dur = details.durationLabel ? ` (${details.durationLabel})` : "";
      verbPhrase = `طبّق «${rLabel}»${dur} على الحساب ${summary}`;
      break;
    }
    case "REVOKE_RESTRICTION": {
      const rLabel =
        RESTRICTION_META[details.restrictionType]?.label || "تقييد";
      verbPhrase = `ألغى «${rLabel}» عن الحساب ${summary}`;
      break;
    }
    case "WIPE_MEDIA_DATA":
      verbPhrase = `حذف كل بيانات الميديا (بدون حظر) للحساب ${summary}`;
      break;
    case "DELETE_FROM_MEDIA":
      verbPhrase = `حذف الحساب ${summary} من الميديا نهائياً (مع بقاء ملفات المذاكرة)`;
      break;
    case "DELETE_ACCOUNT_COMPLETELY":
      verbPhrase = `حذف الحساب ${summary} بالكامل ببياناته من الموقع`;
      break;
    case "BAN_DEVICE": {
      const dur = details.durationLabel ? ` (${details.durationLabel})` : "";
      verbPhrase = `حظر الجهاز «${summary}» من الميديا${dur}`;
      break;
    }
    case "UNBAN_DEVICE":
      verbPhrase = `فك حظر الجهاز «${summary}» عن الميديا`;
      break;
    case "SET_USER_ROLE": {
      const nextRoleLabel = ROLE_LABELS_AR[details.nextRole] || details.nextRole || "";
      verbPhrase = `غيّر صلاحية الحساب ${summary} إلى «${nextRoleLabel}»`;
      break;
    }
    case "CONTENT_REPORT_SUBMITTED": {
      const targetWord = details.reportTargetType === "POST" ? "منشور" : "تعليق";
      const reasonLabel = REPORT_REASON_META[details.reason]?.label || details.reason || "مخالفة";
      verbPhrase = `أبلغ عن ${targetWord} (${reasonLabel})${summary ? ` «${summary}»` : ""}`;
      break;
    }
    case "REVIEW_CONTENT_REPORT": {
      const targetWord = details.reportTargetType === "POST" ? "منشور" : "تعليق";
      const statusLabel = REPORT_STATUS_META[details.status]?.label || details.status || "";
      verbPhrase = `حدّث حالة بلاغ على ${targetWord} إلى «${statusLabel}»${summary ? ` «${summary}»` : ""}`;
      break;
    }
    default:
      verbPhrase = `${verbPhrase}${summary ? ` — ${summary}` : ""}`;
  }

  const device = log.actorDeviceLabel || "جهاز غير معروف";
  const { dateText, timeText } = formatAuditDateTimeAr(log.createdAt);

  return `${actorPart} ${verbPhrase} — من الجهاز «${device}» — بتاريخ ${dateText} الساعة ${timeText}`;
}

/**
 * Persists an immutable AdminAuditLog row for any Moderator or Super Admin action.
 */
export async function writeAuditLog(
  prisma,
  {
    actor,
    request,
    deviceInfo = null,
    action,
    targetType,
    targetId = null,
    targetSummary = "",
    targetUser = null,
    details = {},
  },
) {
  if (!prisma || !actor) return null;
  const info = deviceInfo || extractDeviceInfo(request);
  const actorRole = resolveEffectiveRole(actor);

  try {
    return await prisma.adminAuditLog.create({
      data: {
        actorId: actor.id || null,
        actorName: String(actor.name || "مسؤول").slice(0, 160),
        actorUsername: actor.username ? String(actor.username).slice(0, 80) : null,
        actorEmail: actor.email ? String(actor.email).slice(0, 200) : null,
        actorRole,
        action: String(action || "UNKNOWN").slice(0, 60),
        targetType: String(targetType || "UNKNOWN").slice(0, 40),
        targetId: targetId ? String(targetId).slice(0, 120) : null,
        targetSummary: String(targetSummary || "").slice(0, 500),
        targetUserId: targetUser?.id ? String(targetUser.id).slice(0, 120) : null,
        targetUsername: targetUser?.username
          ? String(targetUser.username).slice(0, 80)
          : null,
        detailsJson: details || {},
        actorDeviceKey: info?.deviceKey ? String(info.deviceKey).slice(0, 120) : null,
        actorDeviceLabel: String(info?.deviceLabel || "جهاز غير معروف").slice(0, 200),
        actorDeviceType: info?.deviceType ? String(info.deviceType).slice(0, 40) : null,
        actorOs: info?.osName ? String(info.osName).slice(0, 80) : null,
        actorBrowser: info?.browserName ? String(info.browserName).slice(0, 80) : null,
        actorUserAgent: info?.userAgent ? String(info.userAgent).slice(0, 400) : null,
        actorIp: info?.ipAddress ? String(info.ipAddress).slice(0, 80) : null,
      },
    });
  } catch {
    return null;
  }
}
