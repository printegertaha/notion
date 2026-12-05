"use client";

import { useState } from "react";
import { Ban, Loader2 } from "lucide-react";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import CustomSelect from "@/components/common/CustomSelect.jsx";
import { DURATION_PRESETS } from "@/lib/moderation/constants.js";

export default function BanDeviceModal({
  open,
  device,
  sourceUserId = null,
  onClose,
  onBanned,
}) {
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
          setErrorMsg("لا يمكن حظر جهاز مرتبط بحساب السوبر أدمن المحمي.");
        } else if (json.error === "CANNOT_BAN_OWN_DEVICE") {
          setErrorMsg("لا يمكنك حظر جهازك الحالي.");
        } else {
          setErrorMsg("تعذّر تطبيق حظر الجهاز. تأكد من المدة المختارة.");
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
      title="حظر الجهاز من الميديا"
      subtitle={device?.deviceLabel || device?.deviceKey}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-[var(--text)] leading-relaxed">
          سيُمنع هذا الجهاز بالكامل من دخول الميديا (المجتمع والمشاكل) لأي حساب يُفتح منه،
          مع بقاء مساحة المذاكرة والملفات متاحة بشكل طبيعي.
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold block">مدة حظر الجهاز</label>
          <CustomSelect
            value={durationKey}
            onChange={setDurationKey}
            ariaLabel="مدة حظر الجهاز"
            options={DURATION_PRESETS.map((p) => ({
              value: p.key,
              label: p.label,
            }))}
          />
        </div>

        {durationKey === "custom" && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold block">أيام</label>
                <input
                  type="number"
                  min={0}
                  max={3650}
                  value={customDays}
                  onChange={(e) => {
                    setCustomDays(e.target.value);
                    setCustomExpiresAt("");
                  }}
                  placeholder="مثال: 7"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold block">ساعات</label>
                <input
                  type="number"
                  min={0}
                  max={8760}
                  value={customHours}
                  onChange={(e) => {
                    setCustomHours(e.target.value);
                    setCustomExpiresAt("");
                  }}
                  placeholder="مثال: 12"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs outline-none"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold block">
                أو اختر تاريخ ووقت انتهاء محدد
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
          <label className="text-xs font-bold block">السبب (اختياري)</label>
          <input
            type="text"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="مثال: تكرار المخالفات من أكثر من حساب على نفس الجهاز"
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
            إلغاء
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
            <span>تأكيد حظر الجهاز</span>
          </button>
        </div>
      </form>
    </NativeDialog>
  );
}
