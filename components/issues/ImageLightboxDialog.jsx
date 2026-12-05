"use client";

import { useEffect } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import NativeDialog from "@/components/common/NativeDialog.jsx";

export default function ImageLightboxDialog({
  open,
  images = [],
  activeIndex = 0,
  onChangeIndex,
  onClose,
}) {
  const total = images.length;
  const safeIndex = Math.min(Math.max(0, activeIndex), Math.max(0, total - 1));
  const current = images[safeIndex] || null;

  useEffect(() => {
    if (!open || total <= 1) return undefined;
    const onKey = (e) => {
      if (e.key === "ArrowLeft") {
        onChangeIndex?.((safeIndex + 1) % total);
      } else if (e.key === "ArrowRight") {
        onChangeIndex?.((safeIndex - 1 + total) % total);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onChangeIndex, open, safeIndex, total]);

  return (
    <NativeDialog
      open={open && Boolean(current)}
      onClose={onClose}
      title="معاينة الصورة"
      hideHeader
      maxWidthClass="max-w-4xl"
    >
      {current && (
        <div className="bg-black/95 text-white flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <span className="text-xs font-medium text-white/80 tabular-nums">
              صورة {safeIndex + 1} من {total}
            </span>
            <div className="flex items-center gap-1.5">
              <a
                href={current.url}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs inline-flex items-center gap-1 transition"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>فتح بالحجم الكامل</span>
              </a>
              <button
                type="button"
                onClick={onClose}
                aria-label="إغلاق المعاينة"
                className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="relative flex items-center justify-center p-3 sm:p-5 min-h-[45vh] max-h-[75dvh]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={current.url}
              alt={`صورة المشكلة ${safeIndex + 1}`}
              className="max-h-[70dvh] max-w-full object-contain rounded-lg"
            />

            {total > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => onChangeIndex?.((safeIndex - 1 + total) % total)}
                  aria-label="الصورة السابقة"
                  className="absolute start-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer transition"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => onChangeIndex?.((safeIndex + 1) % total)}
                  aria-label="الصورة التالية"
                  className="absolute end-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer transition"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </NativeDialog>
  );
}
