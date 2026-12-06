"use client";

import { useQuery } from "@tanstack/react-query";
import { Clock, History } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";

function formatDateTime(iso, isAr) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat(isAr ? "ar-EG" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function CommentEditHistoryDialog({
  open,
  onClose,
  commentId,
}) {
  const { lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);

  const { data, isLoading, isError } = useQuery({
    queryKey: communityQueryKeys.commentHistory(commentId),
    enabled: Boolean(open && commentId),
    queryFn: async () => {
      const res = await fetch(
        `/api/community/comments/${encodeURIComponent(commentId)}/history`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error("HISTORY_LOAD_FAILED");
      return res.json();
    },
  });

  const items = data?.items || [];

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={L("سجل التعديلات السابقة", "Edit History")}
      subtitle={L(
        "جميع النسخ السابقة للتعليق وتاريخ كل تعديل",
        "All previous versions of this comment and when each edit was made",
      )}
      maxWidthClass="max-w-md"
    >
      <div className="p-4 sm:p-5 space-y-3">
        {isLoading ? (
          <div className="space-y-2.5 animate-pulse py-4">
            {[1, 2].map((i) => (
              <div key={i} className="h-16 rounded-xl bg-[var(--surface-muted)]" />
            ))}
          </div>
        ) : isError ? (
          <div className="py-8 text-center text-xs text-red-500">
            {L("تعذّر تحميل سجل التعديلات حالياً.", "Failed to load edit history.")}
          </div>
        ) : (
          <>
            {data?.currentBody && (
              <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/25 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--accent)]">
                  <span>{L("النسخة الحالية", "Current version")}</span>
                  {data.editedAt && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-subtle)] font-normal">
                      <Clock className="h-3 w-3" />
                      {formatDateTime(data.editedAt, isAr)}
                    </span>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-[var(--text)] whitespace-pre-line break-words">
                  {data.currentBody}
                </p>
              </div>
            )}

            {items.length === 0 ? (
              <div className="py-6 text-center space-y-1.5 text-[var(--text-muted)]">
                <History className="h-6 w-6 mx-auto opacity-50" />
                <p className="text-xs">
                  {L("لا توجد نسخ سابقة مسجلة.", "No previous versions recorded.")}
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[45dvh] overflow-y-auto pe-1">
                {items.map((item, idx) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-subtle)]">
                      <span className="font-semibold text-[var(--text-muted)]">
                        {L(
                          `نسخة سابقة #${items.length - idx}`,
                          `Previous version #${items.length - idx}`,
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px]">
                        <Clock className="h-3 w-3" />
                        {formatDateTime(item.editedAt, isAr)}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[var(--text)] whitespace-pre-line break-words">
                      {item.previousBody}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </NativeDialog>
  );
}
