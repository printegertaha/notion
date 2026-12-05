"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileText, Globe, PenLine, ShieldAlert, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";

export default function CreatePostModal({ open, onClose }) {
  const { user, refreshUser } = useApp();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState("TEXT_POST");
  const [caption, setCaption] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [selectedPageId, setSelectedPageId] = useState("");
  const [allowDuplicate, setAllowDuplicate] = useState(true);
  const [myPages, setMyPages] = useState([]);
  const [loadingPages, setLoadingPages] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [switchingPrivacy, setSwitchingPrivacy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const isSolo = (user?.accountPrivacy || "SOLO") === "SOLO";

  useEffect(() => {
    if (!open || tab !== "SHARED_PAGE" || myPages.length > 0) return undefined;
    let active = true;
    const tid = setTimeout(() => {
      setLoadingPages(true);
      fetch("/api/community/pages", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { pages: [] }))
        .then((json) => {
          if (active) setMyPages(json.pages || []);
        })
        .finally(() => {
          if (active) setLoadingPages(false);
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(tid);
    };
  }, [myPages.length, open, tab]);

  if (!open) return null;

  async function handleEnableCommunity() {
    setSwitchingPrivacy(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/community/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountPrivacy: "PUBLIC" }),
      });
      if (res.ok) {
        await refreshUser();
      }
    } finally {
      setSwitchingPrivacy(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg("");
    if (tab === "TEXT_POST" && !caption.trim()) {
      setErrorMsg("اكتب نص البوست أولاً.");
      return;
    }
    if (tab === "SHARED_PAGE" && !selectedPageId) {
      setErrorMsg("اختر ملفاً من صفحاتك لمشاركته.");
      return;
    }

    const tags = tagsText
      .split(/[،,#\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6);

    setSubmitting(true);
    try {
      const res = await fetch("/api/community/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: tab,
          caption: caption.trim(),
          tags,
          pageId: tab === "SHARED_PAGE" ? selectedPageId : null,
          allowDuplicate,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(
          json.error === "ACCOUNT_IS_SOLO"
            ? "فعّل حسابك للمجتمع أولاً لتتمكن من النشر."
            : json.error === "POST_BANNED"
              ? "حسابك محظور حالياً من رفع بوستات جديدة في المجتمع."
              : json.error === "MEDIA_READ_ONLY"
                ? "حسابك في وضع التصفح فقط حالياً ولا يمكنك النشر."
                : json.error === "MEDIA_BANNED"
                  ? "حسابك محظور من الميديا."
                  : "تعذّر نشر المنشور حالياً.",
        );
        return;
      }

      // Prepend optimistically into latest feed cache
      if (json.post) {
        queryClient.setQueryData(communityQueryKeys.feed("latest"), (old) => {
          if (!old?.pages?.length) return old;
          const [first, ...rest] = old.pages;
          return {
            ...old,
            pages: [{ ...first, items: [json.post, ...(first.items || [])] }, ...rest],
          };
        });
      }

      setCaption("");
      setTagsText("");
      setSelectedPageId("");
      onClose();
    } catch {
      setErrorMsg("حدث خطأ في الاتصال.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border)]">
          <h2 className="text-base font-bold">نشر جديد في مجتمع نوشه</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {isSolo && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 flex items-start gap-2.5 text-xs">
              <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-2 flex-1">
                <p className="font-semibold">حسابك حالياً في وضع «مذاكرة فقط»</p>
                <p className="text-[var(--text-muted)]">
                  للنشر في مجتمع نوشه، فعّل حسابك للظهور في المجتمع بضغطة واحدة.
                </p>
                <button
                  type="button"
                  disabled={switchingPrivacy}
                  onClick={handleEnableCommunity}
                  className="rounded-lg bg-[var(--accent)] text-white px-3 py-1.5 text-[11px] font-medium hover:opacity-90 cursor-pointer"
                >
                  {switchingPrivacy ? "جاري التفعيل…" : "تفعيل الحساب (عام) الآن"}
                </button>
              </div>
            </div>
          )}

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[var(--bg)] border border-[var(--border)]">
            <button
              type="button"
              onClick={() => setTab("TEXT_POST")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                tab === "TEXT_POST"
                  ? "bg-[var(--surface)] text-[var(--accent)] shadow-2xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              <PenLine className="h-3.5 w-3.5" />
              <span>بوست نصي سريع</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("SHARED_PAGE")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                tab === "SHARED_PAGE"
                  ? "bg-[var(--surface)] text-[var(--accent)] shadow-2xs"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>مشاركة ملف من نوشه</span>
            </button>
          </div>

          {tab === "SHARED_PAGE" && (
            <div className="space-y-2.5">
              <label className="block text-xs font-medium text-[var(--text-muted)]">
                اختر الصفحة التي تريد نشرها
              </label>
              {loadingPages ? (
                <div className="text-xs text-[var(--text-muted)] py-3 text-center">
                  جاري تحميل صفحاتك…
                </div>
              ) : myPages.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-3 text-center rounded-xl border border-dashed border-[var(--border)]">
                  لا توجد صفحات مزامنة بعد. افتح أي صفحة واضغط Ctrl+S لمزامنتها أولاً.
                </div>
              ) : (
                <select
                  value={selectedPageId}
                  onChange={(e) => setSelectedPageId(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm outline-none focus:border-[var(--accent)]"
                >
                  <option value="">— اختر صفحة من مساحتك —</option>
                  {myPages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title || "بدون عنوان"}
                    </option>
                  ))}
                </select>
              )}

              <label className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs cursor-pointer">
                <span>السماح للطلاب بنسخ الملف إلى مساحتهم</span>
                <input
                  type="checkbox"
                  checked={allowDuplicate}
                  onChange={(e) => setAllowDuplicate(e.target.checked)}
                  className="accent-[var(--accent)] h-4 w-4"
                />
              </label>
            </div>
          )}

          <div>
            <textarea
              rows={4}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder={
                tab === "TEXT_POST"
                  ? "شارك فكرة، سؤال مذاكرة، أو نصيحة مفيدة للطلاب…"
                  : "اكتب وصفاً مختصراً للملف وما الذي يغطيه…"
              }
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--accent)] resize-none"
            />
          </div>

          <div>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="وسوم اختيارية (مثال: رياضيات، برمجة، ملخصات)"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-xs outline-none focus:border-[var(--accent)]"
            />
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting || isSolo}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] text-white px-5 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{submitting ? "جاري النشر…" : "نشر الآن"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
