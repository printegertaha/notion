"use client";

import { useQuery } from "@tanstack/react-query";
import { Clock, History } from "lucide-react";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";

function formatDateTimeAr(iso) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("ar-EG", {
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
      title="سجل التعديلات السابقة"
      subtitle="جميع النسخ السابقة للتعليق وتاريخ كل تعديل"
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
            تعذّر تحميل سجل التعديلات حالياً.
          </div>
        ) : (
          <>
            {data?.currentBody && (
              <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/25 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--accent)]">
                  <span>النسخة الحالية</span>
                  {data.editedAt && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-[var(--text-subtle)] font-normal">
                      <Clock className="h-3 w-3" />
                      {formatDateTimeAr(data.editedAt)}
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
                <p className="text-xs">لا توجد نسخ سابقة مسجلة.</p>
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
                        نسخة سابقة #{items.length - idx}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px]">
                        <Clock className="h-3 w-3" />
                        {formatDateTimeAr(item.editedAt)}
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
