"use client";

import { useState } from "react";
import { CheckCircle2, Flag } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import { REPORT_REASON_META } from "@/lib/moderation/constants.js";

const REASONS = Object.values(REPORT_REASON_META);

function ReportContentBody({
  targetType,
  commentId,
  postId,
  submitting,
  setSubmitting,
  onClose,
}) {
  const { lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);

  const [reason, setReason] = useState("SPAM");
  const [details, setDetails] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [submitted, setSubmitted] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting) return;

    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/community/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetType,
          commentId: targetType === "COMMENT" ? commentId : undefined,
          postId: targetType === "POST" ? postId : undefined,
          reason,
          details: details.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "DUPLICATE_REPORT") {
          setErrorMsg(
            L(
              "لقد قمت بالإبلاغ عن هذا المحتوى مسبقاً وهو قيد المراجعة.",
              "You have already reported this content and it is under review.",
            ),
          );
        } else if (json.error === "MEDIA_READ_ONLY") {
          setErrorMsg(
            L(
              "حسابك في وضع التصفح فقط ولا يمكنك إرسال بلاغات حالياً.",
              "Your account is in read-only mode and cannot submit reports right now.",
            ),
          );
        } else if (json.error === "RATE_LIMITED") {
          setErrorMsg(
            L(
              "تم تجاوز الحد المسموح مؤقتاً، حاول بعد قليل.",
              "Rate limit exceeded temporarily. Please try again shortly.",
            ),
          );
        } else {
          setErrorMsg(
            L(
              "تعذّر إرسال البلاغ حالياً. حاول مرة أخرى.",
              "Failed to submit report. Please try again.",
            ),
          );
        }
        return;
      }

      setSubmitted(true);
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div className="p-6 text-center space-y-3">
        <CheckCircle2 className="h-10 w-10 mx-auto text-emerald-500" />
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-[var(--text)]">
            {L("تم إرسال البلاغ للإدارة بنجاح", "Report submitted successfully")}
          </h2>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            {L(
              "شكراً لمساهمتك في الحفاظ على جودة المجتمع. سيقوم فريق الإشراف بمراجعة البلاغ في أقرب وقت.",
              "Thank you for helping keep the community safe. Our moderation team will review your report shortly.",
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onClose?.()}
          className="rounded-xl bg-[var(--accent)] text-white px-5 py-2 text-xs font-semibold hover:opacity-90 cursor-pointer"
        >
          {L("تم", "Done")}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="p-5 space-y-4">
      <div className="space-y-2">
        <label className="text-xs font-semibold text-[var(--text)] block">
          {L("اختر سبب البلاغ", "Select a reason")}
        </label>
        <div className="space-y-1.5">
          {REASONS.map((r) => {
            const selected = reason === r.key;
            return (
              <button
                key={r.key}
                type="button"
                onClick={() => setReason(r.key)}
                className={`w-full text-start rounded-xl border px-3 py-2 text-xs font-medium flex items-center justify-between gap-2 transition cursor-pointer ${
                  selected
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]"
                    : "border-[var(--border)] bg-[var(--bg)]/60 text-[var(--text-muted)] hover:border-[var(--border-strong)]"
                }`}
              >
                <span>{isAr ? r.label : r.labelEn}</span>
                <span
                  className={`h-3.5 w-3.5 rounded-full border flex items-center justify-center ${
                    selected ? "border-[var(--accent)]" : "border-[var(--border-strong)]"
                  }`}
                >
                  {selected && (
                    <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-semibold text-[var(--text)] block">
          {L("تفاصيل إضافية (اختياري)", "Additional details (optional)")}
        </label>
        <textarea
          rows={2}
          maxLength={1000}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder={L(
            "اكتب أي تفاصيل تساعد المشرفين على فهم المشكلة…",
            "Add any details that help moderators understand the issue…",
          )}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs outline-none focus:border-[var(--accent)] resize-none"
        />
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500 font-medium">
          {errorMsg}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={submitting}
          onClick={() => onClose?.()}
          className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          {L("إلغاء", "Cancel")}
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          <Flag className="h-3.5 w-3.5" />
          <span>
            {submitting
              ? L("جاري الإرسال…", "Submitting…")
              : L("إرسال البلاغ", "Submit Report")}
          </span>
        </button>
      </div>
    </form>
  );
}

export default function ReportContentDialog({
  open,
  onClose,
  targetType, // "COMMENT" | "POST"
  commentId = null,
  postId = null,
  targetPreview = "",
}) {
  const { lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const [submitting, setSubmitting] = useState(false);

  return (
    <NativeDialog
      open={open}
      onClose={() => !submitting && onClose?.()}
      title={
        targetType === "POST"
          ? L("الإبلاغ عن المنشور", "Report Post")
          : L("الإبلاغ عن التعليق", "Report Comment")
      }
      subtitle={targetPreview ? targetPreview.slice(0, 90) : null}
      maxWidthClass="max-w-md"
    >
      {open && (
        <ReportContentBody
          key={`${targetType}-${commentId || ""}-${postId || ""}`}
          targetType={targetType}
          commentId={commentId}
          postId={postId}
          submitting={submitting}
          setSubmitting={setSubmitting}
          onClose={onClose}
        />
      )}
    </NativeDialog>
  );
}
