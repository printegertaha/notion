"use client";

import { useState } from "react";
import { Ban, Loader2 } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import CustomSelect from "@/components/common/CustomSelect.jsx";
import { DURATION_PRESETS } from "@/lib/moderation/constants.js";

const DURATION_LABELS_EN = {
  "1h": "1 hour",
  "6h": "6 hours",
  "12h": "12 hours",
  "24h": "1 day (24 hours)",
  "3d": "3 days",
  "7d": "1 week (7 days)",
  "14d": "2 weeks",
  "30d": "1 month (30 days)",
  "90d": "3 months",
  custom: "Custom duration / date",
  permanent: "Permanent (no expiry)",
};

export default function BanDeviceModal({
  open,
  device,
  sourceUserId = null,
  onClose,
  onBanned,
}) {
  const { lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);

  const [durationKey, setDurationKey] = useState("permanent");
  const [customDays, setCustomDays] = useState("");
  const [customHours, setCustomHours] = useState("");
  const [customExpiresAt, setCustomExpiresAt] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!device?.deviceKey || submitting) return;
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/devices/ban", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceKey: device.deviceKey,
          durationKey,
          customDays: customDays ? Number(customDays) : null,
          customHours: customHours ? Number(customHours) : null,
          customExpiresAt: customExpiresAt ? new Date(customExpiresAt).toISOString() : null,
          reason: reason.trim() || null,
          sourceUserId: sourceUserId || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "PROTECTED_SUPER_ADMIN_DEVICE") {
          setErrorMsg(
            L(
              "لا يمكن حظر جهاز مرتبط بحساب السوبر أدمن المحمي.",
              "Cannot ban a device linked to the protected Super Admin account.",
            ),
          );
        } else if (json.error === "CANNOT_BAN_OWN_DEVICE") {
          setErrorMsg(L("لا يمكنك حظر جهازك الحالي.", "You cannot ban your current device."));
        } else {
          setErrorMsg(
            L(
              "تعذّر تطبيق حظر الجهاز. تأكد من المدة المختارة.",
              "Failed to apply device ban. Please check the selected duration.",
            ),
          );
        }
        return;
      }
      setReason("");
      onBanned?.(json.ban);
      onClose?.();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <NativeDialog
      open={open && Boolean(device)}
      onClose={() => !submitting && onClose?.()}
      title={L("حظر الجهاز من الميديا", "Ban device from Media")}
      subtitle={device?.deviceLabel || device?.deviceKey}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-[var(--text)] leading-relaxed">
          {L(
            "سيُمنع هذا الجهاز بالكامل من دخول الميديا (المجتمع والمشاكل) لأي حساب يُفتح منه، مع بقاء مساحة المذاكرة والملفات متاحة بشكل طبيعي.",
            "This device will be completely blocked from accessing Media (Community & Issues) for any account signed in on it, while the Study workspace and files remain accessible normally.",
          )}
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold block">
            {L("مدة حظر الجهاز", "Device ban duration")}
          </label>
          <CustomSelect
            value={durationKey}
            onChange={setDurationKey}
            ariaLabel={L("مدة حظر الجهاز", "Device ban duration")}
            options={DURATION_PRESETS.map((p) => ({
              value: p.key,
              label: isAr ? p.label : DURATION_LABELS_EN[p.key] || p.label,
            }))}
          />
        </div>

        {durationKey === "custom" && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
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
                  placeholder={L("مثال: 7", "e.g. 7")}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs outline-none"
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
                  placeholder={L("مثال: 12", "e.g. 12")}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs outline-none"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                {L(
                  "أو اختر تاريخ ووقت انتهاء محدد",
                  "Or choose a specific expiration date & time",
                )}
              </label>
              <input
                type="datetime-local"
                value={customExpiresAt}
                onChange={(e) => {
                  setCustomExpiresAt(e.target.value);
                  setCustomDays("");
                  setCustomHours("");
                }}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs outline-none"
              />
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <label className="text-xs font-bold block">
            {L("السبب (اختياري)", "Reason (optional)")}
          </label>
          <input
            type="text"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={L(
              "مثال: تكرار المخالفات من أكثر من حساب على نفس الجهاز",
              "e.g. Repeated violations from multiple accounts on this device",
            )}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
          />
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border)]">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            {L("إلغاء", "Cancel")}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Ban className="h-3.5 w-3.5" />
            )}
            <span>{L("تأكيد حظر الجهاز", "Confirm device ban")}</span>
          </button>
        </div>
      </form>
    </NativeDialog>
  );
}
