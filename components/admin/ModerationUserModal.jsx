"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Ban,
  Check,
  Eraser,
  Laptop,
  Loader2,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Unlock,
  UserCog,
  UserX,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import CustomSelect from "@/components/common/CustomSelect.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import {
  DURATION_PRESETS,
  RESTRICTION_META,
  getRoleLabel,
} from "@/lib/moderation/constants.js";
import BanDeviceModal from "@/components/admin/BanDeviceModal.jsx";

function formatDateTime(iso, isAr) {
  if (!iso) return isAr ? "دائم (بدون انتهاء)" : "Permanent (no expiry)";
  try {
    return new Intl.DateTimeFormat(isAr ? "ar-EG" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function DeviceIcon({ type }) {
  if (type === "Mobile") return <Smartphone className="h-4 w-4 shrink-0" />;
  if (type === "Tablet") return <Tablet className="h-4 w-4 shrink-0" />;
  return <Laptop className="h-4 w-4 shrink-0" />;
}

/**
 * Unified, clutter-free Super Admin popup to manage a single user's:
 * 1) Granular Media Restrictions (Full Media Ban, Read-Only, Post Ban, Issue Ban) with custom durations
 * 2) Role assignment (User / Moderator)
 * 3) Recorded Devices + 1-click Device Media Ban
 * 4) Data/Account Deletion options (Wipe Media Only / Delete From Media / Delete Account Completely)
 */
export default function ModerationUserModal({
  open,
  userId,
  onClose,
  onChanged,
}) {
  const { lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const getRestrictionLabel = (type) =>
    (isAr ? RESTRICTION_META[type]?.label : RESTRICTION_META[type]?.labelEn) || type;
  const getRestrictionDesc = (type) =>
    (isAr ? RESTRICTION_META[type]?.description : RESTRICTION_META[type]?.descriptionEn) || "";

  const queryClient = useQueryClient();
  const [tab, setTab] = useState("sanctions"); // sanctions | role | devices | danger

  // Restriction form state
  const [restrictionType, setRestrictionType] = useState("FULL_MEDIA_BAN");
  const [durationKey, setDurationKey] = useState("24h");
  const [customDays, setCustomDays] = useState("");
  const [customHours, setCustomHours] = useState("");
  const [customExpiresAt, setCustomExpiresAt] = useState("");
  const [reason, setReason] = useState("");

  // Danger action confirmation state
  const [pendingDanger, setPendingDanger] = useState(null); // WIPE_MEDIA_DATA | DELETE_FROM_MEDIA | DELETE_ACCOUNT_COMPLETELY
  const [dangerReason, setDangerReason] = useState("");
  const [banDeviceTarget, setBanDeviceTarget] = useState(null);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({ type: "", text: "" });

  const { data, isLoading, refetch } = useQuery({
    queryKey: communityQueryKeys.adminUserDetail(userId),
    enabled: Boolean(open && userId),
    queryFn: async () => {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("LOAD_USER_FAILED");
      return res.json();
    },
  });

  const target = data?.user || null;
  const activeRestrictions = (target?.restrictions || []).filter(
    (r) => r.isCurrentlyActive,
  );

  function notify(type, text) {
    setFeedback({ type, text });
    if (type === "ok") {
      setTimeout(() => setFeedback((f) => (f.text === text ? { type: "", text: "" } : f)), 3500);
    }
  }

  function refreshAllCaches() {
    void refetch();
    queryClient.invalidateQueries({ queryKey: ["admin"] });
    queryClient.invalidateQueries({ queryKey: ["community"] });
    onChanged?.();
  }

  async function handleApplyRestriction(e) {
    e.preventDefault();
    if (!target || busy) return;
    setBusy(true);
    setFeedback({ type: "", text: "" });
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(target.id)}/restrictions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: restrictionType,
            durationKey,
            customDays: customDays ? Number(customDays) : null,
            customHours: customHours ? Number(customHours) : null,
            customExpiresAt: customExpiresAt
              ? new Date(customExpiresAt).toISOString()
              : null,
            reason: reason.trim() || null,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "PROTECTED_SUPER_ADMIN") {
          notify(
            "err",
            L(
              "هذا الحساب محمي ولا يمكن تقييده أو حظره.",
              "This account is protected and cannot be restricted or banned.",
            ),
          );
        } else if (json.error === "INVALID_CUSTOM_EXPIRY" || json.error === "INVALID_CUSTOM_DURATION") {
          notify(
            "err",
            L(
              "حدّد مدة صالحة في المستقبل (ساعات/أيام أو تاريخ صحيح).",
              "Specify a valid future duration (hours/days or a valid date).",
            ),
          );
        } else {
          notify(
            "err",
            L("تعذّر تطبيق التقييد حالياً.", "Could not apply the restriction right now."),
          );
        }
        return;
      }
      setReason("");
      notify(
        "ok",
        isAr
          ? `تم تطبيق «${getRestrictionLabel(restrictionType)}» بنجاح.`
          : `Applied "${getRestrictionLabel(restrictionType)}" successfully.`,
      );
      refreshAllCaches();
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeRestriction(restrictionId) {
    if (!target || busy) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(target.id)}/restrictions/${encodeURIComponent(restrictionId)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        notify(
          "ok",
          L("تم فك التقييد / الحظر بنجاح.", "Restriction / ban lifted successfully."),
        );
        refreshAllCaches();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSetRole(nextRole) {
    if (!target || busy) return;
    setBusy(true);
    setFeedback({ type: "", text: "" });
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(target.id)}/role`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: nextRole }),
        },
      );
      if (res.ok) {
        notify(
          "ok",
          nextRole === "MODERATOR"
            ? L(
                "تم تعيين المستخدم كـ مشرف (Moderator) بنجاح.",
                "User has been assigned as Moderator.",
              )
            : L(
                "تمت إعادة المستخدم إلى صلاحية عادية.",
                "User has been reverted to standard role.",
              ),
        );
        refreshAllCaches();
      } else {
        notify("err", L("تعذّر تغيير الصلاحية.", "Could not update role."));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleExecuteDangerAction() {
    if (!target || !pendingDanger || busy) return;
    setBusy(true);
    setFeedback({ type: "", text: "" });
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(target.id)}/actions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: pendingDanger,
            reason: dangerReason.trim() || null,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(
          "err",
          json.error === "PROTECTED_SUPER_ADMIN"
            ? L(
                "هذا الحساب محمي ولا يمكن المساس به.",
                "This account is protected and cannot be modified.",
              )
            : L("تعذّر تنفيذ الإجراء.", "Could not complete the action."),
        );
        return;
      }

      const executed = pendingDanger;
      setPendingDanger(null);
      setDangerReason("");
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      queryClient.invalidateQueries({ queryKey: ["community"] });
      onChanged?.();

      if (executed === "DELETE_ACCOUNT_COMPLETELY") {
        onClose?.();
      } else {
        notify(
          "ok",
          executed === "WIPE_MEDIA_DATA"
            ? L(
                "تم حذف بيانات الميديا للحساب بدون حظره.",
                "Account's Media data has been wiped without banning.",
              )
            : L(
                "تم حذف الحساب من الميديا نهائياً مع إبقاء ملفات مذاكرته سليمة.",
                "Account permanently removed from Media while keeping study files intact.",
              ),
        );
        void refetch();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleUnbanDevice(banId) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/devices/${encodeURIComponent(banId)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        notify("ok", L("تم فك حظر الجهاز عن الميديا.", "Device unbanned from Media."));
        refreshAllCaches();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <NativeDialog
        open={open && Boolean(userId)}
        onClose={() => !busy && onClose?.()}
        title={L("إدارة الحساب في الميديا", "Manage account in Media")}
        subtitle={
          target
            ? `${target.name}${target.username ? ` (@${target.username})` : ""}`
            : L("جاري التحميل…", "Loading…")
        }
        maxWidthClass="max-w-lg"
      >
        <div className="p-4 space-y-3">
          {isLoading || !target ? (
            <div className="py-12 flex flex-col items-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>{L("جاري تحميل بيانات الحساب…", "Loading account details…")}</span>
            </div>
          ) : (
            <>
              {/* Compact Identity Card */}
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <CommunityAvatar user={target} size={44} />
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-bold truncate">{target.name}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          target.role === "SUPER_ADMIN"
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : target.role === "MODERATOR"
                              ? "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                              : "bg-[var(--surface-muted)] text-[var(--text-muted)]"
                        }`}
                      >
                        {getRoleLabel(target.role, lang)}
                      </span>
                      {target.mediaDeletedAt && (
                        <span className="rounded-full bg-red-500/15 text-red-600 px-2 py-0.5 text-[10px] font-bold">
                          {L("محذوف من الميديا", "Removed from Media")}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap text-[11px] text-[var(--text-muted)]">
                      {target.username && <span dir="ltr">@{target.username}</span>}
                      {target.email && <span dir="ltr">{target.email}</span>}
                      {target.phone && <span dir="ltr">{target.phone}</span>}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                  <span className="rounded-lg bg-[var(--surface)] border border-[var(--border)] px-2 py-1">
                    {target.counts.posts} {L("منشور", "posts")}
                  </span>
                  <span className="rounded-lg bg-[var(--surface)] border border-[var(--border)] px-2 py-1">
                    {target.counts.issues} {L("مشكلة", "issues")}
                  </span>
                  <span className="rounded-lg bg-[var(--surface)] border border-[var(--border)] px-2 py-1">
                    {target.counts.pages} {L("صفحة مذاكرة", "study pages")}
                  </span>
                </div>
              </div>

              {target.isProtectedSuperAdmin ? (
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex items-start gap-3 text-xs">
                  <ShieldCheck className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold text-emerald-700 dark:text-emerald-400">
                      {L(
                        "حساب Super Admin محمي بشكل مطلق",
                        "Protected Super Admin Account",
                      )}
                    </p>
                    <p className="text-[var(--text-muted)] leading-relaxed">
                      {isAr ? (
                        <>
                          الحساب{" "}
                          <span dir="ltr" className="font-mono font-semibold">
                            taha64686@gmail.com
                          </span>{" "}
                          محمي على مستوى النظام؛ ممنوع تماماً حظره أو تقييده أو حذف بياناته أو تغيير صلاحيته.
                        </>
                      ) : (
                        <>
                          The account{" "}
                          <span dir="ltr" className="font-mono font-semibold">
                            taha64686@gmail.com
                          </span>{" "}
                          is system-protected and cannot be banned, restricted, wiped, or have its role changed.
                        </>
                      )}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Clean Segmented Tabs inside Popup */}
                  <div
                    role="tablist"
                    aria-label={L("أقسام إدارة الحساب", "Account management sections")}
                    className="flex items-center gap-1 border-b border-[var(--border)] overflow-x-auto"
                  >
                    {[
                      {
                        key: "sanctions",
                        label: L("الحظر والتقييد", "Bans & Restrictions"),
                        badge: activeRestrictions.length,
                      },
                      { key: "role", label: L("الصلاحية", "Role") },
                      {
                        key: "devices",
                        label: L("الأجهزة", "Devices"),
                        badge: target.devices?.length || 0,
                      },
                      { key: "danger", label: L("إجراءات الحذف", "Deletion Actions") },
                    ].map((item) => {
                      const active = tab === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            setTab(item.key);
                            setPendingDanger(null);
                          }}
                          className={`relative shrink-0 px-3.5 py-2.5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                            active
                              ? "text-[var(--text)]"
                              : "text-[var(--text-subtle)] hover:text-[var(--text-muted)]"
                          }`}
                        >
                          <span>{item.label}</span>
                          {typeof item.badge === "number" && item.badge > 0 && (
                            <span className="rounded-full bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] tabular-nums">
                              {item.badge}
                            </span>
                          )}
                          {active && (
                            <span className="absolute bottom-0 inset-x-2 border-b-2 border-[var(--accent)]" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {feedback.text && (
                    <div
                      className={`rounded-xl border px-3 py-2 text-xs font-medium ${
                        feedback.type === "ok"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "border-red-500/30 bg-red-500/10 text-red-500"
                      }`}
                    >
                      {feedback.text}
                    </div>
                  )}

                  {/* TAB 1: GRANULAR SANCTIONS */}
                  {tab === "sanctions" && (
                    <div className="space-y-4">
                      {/* Active Restrictions */}
                      <section className="space-y-2">
                        <h2 className="text-xs font-bold text-[var(--text-muted)]">
                          {L(
                            `القيود النشطة حالياً (${activeRestrictions.length})`,
                            `Active restrictions (${activeRestrictions.length})`,
                          )}
                        </h2>
                        {activeRestrictions.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-[var(--border)] px-3.5 py-3 text-xs text-[var(--text-subtle)]">
                            {L(
                              "الحساب سليم حالياً ولا توجد عليه أي قيود في الميديا.",
                              "This account is in good standing with no active Media restrictions.",
                            )}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {activeRestrictions.map((r) => (
                              <div
                                key={r.id}
                                className="rounded-xl border border-red-500/25 bg-red-500/5 p-3 flex flex-wrap items-center justify-between gap-2"
                              >
                                <div className="space-y-0.5 min-w-0">
                                  <div className="text-xs font-bold text-red-600 dark:text-red-400">
                                    {getRestrictionLabel(r.type)}
                                  </div>
                                  {r.reason && (
                                    <p className="text-[11px] text-[var(--text-muted)]">
                                      {L("السبب:", "Reason:")} {r.reason}
                                    </p>
                                  )}
                                  <p className="text-[11px] text-[var(--text-subtle)]">
                                    {L("ينتهي:", "Expires:")} {formatDateTime(r.expiresAt, isAr)}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleRevokeRestriction(r.id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-3 py-1.5 text-xs font-semibold cursor-pointer transition"
                                >
                                  <Unlock className="h-3.5 w-3.5 text-emerald-500" />
                                  <span>{L("فك الحظر", "Lift ban")}</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </section>

                      {/* Apply New Granular Restriction */}
                      <form
                        onSubmit={handleApplyRestriction}
                        className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/50 p-4 space-y-3.5"
                      >
                        <h2 className="text-xs font-bold">
                          {L(
                            "تطبيق حظر أو تقييد جديد (يشمل الميديا فقط — لا يمس ملفات المذاكرة)",
                            "Apply new ban or restriction (Media only — Study files are unaffected)",
                          )}
                        </h2>

                        <div className="grid grid-cols-2 gap-1.5">
                          {Object.values(RESTRICTION_META).map((item) => {
                            const selected = restrictionType === item.key;
                            return (
                              <button
                                key={item.key}
                                type="button"
                                onClick={() => setRestrictionType(item.key)}
                                className={`text-start rounded-xl border p-2 transition cursor-pointer ${
                                  selected
                                    ? "border-[var(--accent)] bg-[var(--accent-soft)]/50"
                                    : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]"
                                }`}
                              >
                                <div className="text-[11.5px] font-bold text-[var(--text)]">
                                  {getRestrictionLabel(item.key)}
                                </div>
                                <p className="text-[10.5px] text-[var(--text-muted)] mt-0.5 leading-snug line-clamp-2">
                                  {getRestrictionDesc(item.key)}
                                </p>
                              </button>
                            );
                          })}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[11px] font-bold block">
                              {L("المدة", "Duration")}
                            </label>
                            <CustomSelect
                              value={durationKey}
                              onChange={setDurationKey}
                              ariaLabel={L("مدة الحظر", "Ban duration")}
                              options={DURATION_PRESETS.map((p) => ({
                                value: p.key,
                                label: isAr ? p.label : p.labelEn || p.label,
                              }))}
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="text-[11px] font-bold block">
                              {L("سبب التقييد (اختياري)", "Reason (optional)")}
                            </label>
                            <input
                              type="text"
                              maxLength={500}
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                              placeholder={L(
                                "يظهر للمستخدم وفي سجل الإجراءات",
                                "Shown to the user and recorded in audit logs",
                              )}
                              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                            />
                          </div>
                        </div>

                        {durationKey === "custom" && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
                            <div className="space-y-1">
                              <label className="text-[11px] font-semibold block">
                                {L("أيام", "Days")}
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={3650}
                                value={customDays}
                                onChange={(e) => {
                                  setCustomDays(e.target.value);
                                  setCustomExpiresAt("");
                                }}
                                placeholder="0"
                                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs outline-none"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[11px] font-semibold block">
                                {L("ساعات", "Hours")}
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={8760}
                                value={customHours}
                                onChange={(e) => {
                                  setCustomHours(e.target.value);
                                  setCustomExpiresAt("");
                                }}
                                placeholder="0"
                                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs outline-none"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[11px] font-semibold block">
                                {L("أو تاريخ انتهاء محدد", "Or specific expiry date")}
                              </label>
                              <input
                                type="datetime-local"
                                value={customExpiresAt}
                                onChange={(e) => {
                                  setCustomExpiresAt(e.target.value);
                                  setCustomDays("");
                                  setCustomHours("");
                                }}
                                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs outline-none"
                              />
                            </div>
                          </div>
                        )}

                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={busy}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer transition"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            <span>{L("تطبيق الحظر / التقييد", "Apply ban / restriction")}</span>
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {/* TAB 2: ROLE (MODERATOR ASSIGNMENT) */}
                  {tab === "role" && (
                    <div className="space-y-3">
                      <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                        {L(
                          "المشرف (Moderator) يمكنه حذف البوستات والتعليقات والمشاكل، وتحديث حالة المشاكل (تم الحل / لم تُحل)، وكل إجراء يقوم به يُسجّل تلقائياً في سجل الإجراءات بجهازه ووقته.",
                          "A Moderator can delete posts, comments, and issues, and update issue statuses (Resolved / Open). Every action is automatically recorded in the audit log with device and timestamp.",
                        )}
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {[
                          {
                            key: "USER",
                            title: L("مستخدم عادي", "Standard User"),
                            desc: L(
                              "صلاحيات التصفح والمشاركة العادية بدون أي أدوات إشراف.",
                              "Normal browsing and participation permissions with no moderation tools.",
                            ),
                          },
                          {
                            key: "MODERATOR",
                            title: L("مشرف (Moderator)", "Moderator"),
                            desc: L(
                              "حذف البوستات والتعليقات والمشاكل + تعديل حالة المشاكل فقط.",
                              "Delete posts, comments, and issues + update issue status only.",
                            ),
                          },
                        ].map((opt) => {
                          const isCurrent = target.role === opt.key;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              disabled={busy || isCurrent}
                              onClick={() => void handleSetRole(opt.key)}
                              className={`text-start rounded-2xl border p-4 space-y-1.5 transition ${
                                isCurrent
                                  ? "border-[var(--accent)] bg-[var(--accent-soft)]/50 cursor-default"
                                  : "border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)] cursor-pointer"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold flex items-center gap-1.5">
                                  <UserCog className="h-4 w-4 text-[var(--accent)]" />
                                  <span>{opt.title}</span>
                                </span>
                                {isCurrent && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[var(--accent)]">
                                    <Check className="h-3 w-3" />{" "}
                                    {L("الصلاحية الحالية", "Current role")}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                                {opt.desc}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* TAB 3: USER DEVICES */}
                  {tab === "devices" && (
                    <div className="space-y-2.5">
                      <p className="text-xs text-[var(--text-muted)]">
                        {L(
                          "الأجهزة المسجّلة لهذا الحساب. عند حظر أي جهاز يُمنع من الميديا بالكامل حتى لو سجل عليه بحساب آخر.",
                          "Devices recorded for this account. Banning a device blocks it from Media completely even if another account signs in on it.",
                        )}
                      </p>
                      {!target.devices?.length ? (
                        <div className="rounded-xl border border-dashed border-[var(--border)] p-6 text-center text-xs text-[var(--text-subtle)]">
                          {L(
                            "لم يتم تسجيل أي جهاز لهذا الحساب بعد.",
                            "No devices have been recorded for this account yet.",
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {target.devices.map((d) => (
                            <div
                              key={d.id}
                              className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                <div className="h-8 w-8 rounded-lg bg-[var(--surface)] border border-[var(--border)] flex items-center justify-center text-[var(--text-muted)] mt-0.5">
                                  <DeviceIcon type={d.deviceType} />
                                </div>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs font-bold">{d.deviceLabel}</span>
                                    {d.hadPriorBan && (
                                      <span className="rounded-full bg-amber-500/15 text-amber-600 px-2 py-0.5 text-[10px] font-bold">
                                        {L(`سبق حظره (${d.banCount})`, `Prior bans (${d.banCount})`)}
                                      </span>
                                    )}
                                    {d.activeDeviceBan && (
                                      <span className="rounded-full bg-red-500/15 text-red-600 px-2 py-0.5 text-[10px] font-bold">
                                        {L("الجهاز محظور الآن", "Currently banned")}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[var(--text-subtle)] flex flex-wrap gap-2">
                                    <span dir="ltr">IP: {d.lastIp || "—"}</span>
                                    <span>
                                      · {L("آخر ظهور:", "Last seen:")} {formatDateTime(d.lastSeenAt, isAr)}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {d.activeDeviceBan ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleUnbanDevice(d.activeDeviceBan.id)}
                                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-3 py-1.5 text-xs font-semibold cursor-pointer"
                                >
                                  {L("فك حظر الجهاز", "Unban device")}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setBanDeviceTarget(d)}
                                  className="rounded-lg bg-red-600/10 text-red-600 hover:bg-red-600 hover:text-white px-3 py-1.5 text-xs font-semibold cursor-pointer transition"
                                >
                                  {L("حظر الجهاز من الميديا", "Ban device from Media")}
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 4: DANGER / DELETION ACTIONS */}
                  {tab === "danger" && (
                    <div className="space-y-3">
                      {pendingDanger ? (
                        <div className="rounded-2xl border border-red-500/35 bg-red-500/8 p-4 space-y-3">
                          <div className="flex items-start gap-2.5">
                            <AlertTriangle className="h-5 w-5 text-red-500 shrink-0 mt-0.5" />
                            <div className="space-y-1">
                              <h3 className="text-xs font-bold text-red-600 dark:text-red-400">
                                {pendingDanger === "WIPE_MEDIA_DATA"
                                  ? L(
                                      "تأكيد حذف بيانات الميديا فقط (بدون حظر)",
                                      "Confirm wiping Media data only (no ban)",
                                    )
                                  : pendingDanger === "DELETE_FROM_MEDIA"
                                    ? L(
                                        "تأكيد حذف الحساب من الميديا نهائياً",
                                        "Confirm permanently removing account from Media",
                                      )
                                    : L(
                                        "تأكيد حذف الحساب بالكامل من الموقع",
                                        "Confirm permanently deleting the entire account",
                                      )}
                              </h3>
                              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                                {pendingDanger === "WIPE_MEDIA_DATA"
                                  ? L(
                                      "سيتم مسح جميع منشورات وتعليقات ومشاكل ورسائل ومتابعات الحساب، بدون حظره وبدون المساس بملفات المذاكرة.",
                                      "All posts, comments, issues, messages, and follows for this account will be erased without banning the account or touching Study files.",
                                    )
                                  : pendingDanger === "DELETE_FROM_MEDIA"
                                    ? L(
                                        "سيتم مسح كل محتوى الميديا وبروفايله ومنعه نهائياً من دخول الميديا، مع بقاء حسابه وملفات مذاكرته سليمة.",
                                        "All Media content and social profile will be erased and the account will be permanently blocked from Media, while keeping the account and Study files intact.",
                                      )
                                    : L(
                                        "سيتم حذف الحساب بالكامل (بيانات الدخول والمذاكرة والميديا) نهائياً، وإذا سجّل بنفس الإيميل/الرقم لاحقاً سيبدأ كحساب جديد تماماً.",
                                        "The entire account (credentials, Study data, and Media) will be permanently deleted. Signing up again with the same email/phone will start as a brand-new account.",
                                      )}
                              </p>
                            </div>
                          </div>

                          <input
                            type="text"
                            maxLength={500}
                            value={dangerReason}
                            onChange={(e) => setDangerReason(e.target.value)}
                            placeholder={L(
                              "السبب (يُحفظ في سجل الإجراءات — اختياري)",
                              "Reason (saved in audit logs — optional)",
                            )}
                            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs outline-none"
                          />

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setPendingDanger(null)}
                              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs font-medium cursor-pointer"
                            >
                              {L("تراجع", "Cancel")}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleExecuteDangerAction()}
                              className="rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-bold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                            >
                              {busy
                                ? L("جاري التنفيذ…", "Executing…")
                                : L("تأكيد التنفيذ الآن", "Confirm & execute now")}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/50 p-3.5 flex flex-wrap items-center justify-between gap-3">
                            <div className="space-y-0.5 max-w-md">
                              <div className="text-xs font-bold flex items-center gap-1.5">
                                <Eraser className="h-3.5 w-3.5 text-amber-500" />
                                <span>
                                  {L(
                                    "حذف بيانات الميديا فقط (بدون حظر)",
                                    "Wipe Media data only (no ban)",
                                  )}
                                </span>
                              </div>
                              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                                {L(
                                  "يمسح بوستاته، تعليقاته، مشاكله، رسائله، ومتابعاته دون حظر الحساب ودون المساس بملفات المذاكرة.",
                                  "Erases posts, comments, issues, messages, and follows without banning the account or touching Study files.",
                                )}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setPendingDanger("WIPE_MEDIA_DATA")}
                              className="rounded-xl border border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 px-3.5 py-2 text-xs font-semibold cursor-pointer transition"
                            >
                              {L("تنظيف الميديا", "Wipe Media")}
                            </button>
                          </div>

                          <div className="rounded-2xl border border-red-500/25 bg-red-500/5 p-3.5 flex flex-wrap items-center justify-between gap-3">
                            <div className="space-y-0.5 max-w-md">
                              <div className="text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-1.5">
                                <UserX className="h-3.5 w-3.5" />
                                <span>
                                  {L(
                                    "حذف من الميديا نهائياً (مع بقاء المذاكرة)",
                                    "Remove from Media permanently (keep Study)",
                                  )}
                                </span>
                              </div>
                              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                                {L(
                                  "يمسح محتوى الميديا وبروفايله الاجتماعي ويحظر الحساب نهائياً من دخول الميديا، وتبقى ملفات مذاكرته سليمة تماماً.",
                                  "Erases Media content and social profile and permanently bans the account from Media, while Study files stay intact.",
                                )}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setPendingDanger("DELETE_FROM_MEDIA")}
                              className="rounded-xl border border-red-500/40 text-red-600 hover:bg-red-600 hover:text-white px-3.5 py-2 text-xs font-semibold cursor-pointer transition"
                            >
                              {L("حذف من الميديا", "Remove from Media")}
                            </button>
                          </div>

                          <div className="rounded-2xl border border-red-600/40 bg-red-600/8 p-3.5 flex flex-wrap items-center justify-between gap-3">
                            <div className="space-y-0.5 max-w-md">
                              <div className="text-xs font-bold text-red-600 flex items-center gap-1.5">
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>
                                  {L(
                                    "حذف الحساب بالكامل ببياناته (تصفير كامل)",
                                    "Delete entire account & data (full reset)",
                                  )}
                                </span>
                              </div>
                              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                                {L(
                                  "يحذف الحساب بالكامل من الموقع بجميع بياناته؛ وعند التسجيل بنفس البيانات مجدداً يبدأ بحساب ويوزر جديد من الصفر (مع الاحتفاظ بسجل أجهزته).",
                                  "Permanently deletes the entire account and all data; re-registering with the same credentials starts fresh (device history is retained).",
                                )}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setPendingDanger("DELETE_ACCOUNT_COMPLETELY")}
                              className="rounded-xl bg-red-600 text-white hover:opacity-90 px-3.5 py-2 text-xs font-semibold cursor-pointer transition"
                            >
                              {L("حذف الحساب بالكامل", "Delete full account")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </NativeDialog>

      <BanDeviceModal
        open={Boolean(banDeviceTarget)}
        device={banDeviceTarget}
        sourceUserId={target?.id || null}
        onClose={() => setBanDeviceTarget(null)}
        onBanned={() => {
          notify(
            "ok",
            L("تم حظر الجهاز من الميديا بنجاح.", "Device banned from Media successfully."),
          );
          refreshAllCaches();
        }}
      />
    </>
  );
}
