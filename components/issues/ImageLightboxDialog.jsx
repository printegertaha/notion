"use client";

import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import NativeDialog from "@/components/common/NativeDialog.jsx";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { SkeletonImage } from "@/components/common/Skeleton.jsx";

export default function ImageLightboxDialog({
  open,
  images = [],
  activeIndex = 0,
  onChangeIndex,
  onClose,
}) {
  const { lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);

  const total = images.length;
  const safeIndex = Math.min(Math.max(0, activeIndex), Math.max(0, total - 1));
  const current = images[safeIndex] || null;

  const stripRef = useRef(null);
  const thumbRefs = useRef([]);

  useEffect(() => {
    if (!open || total <= 1) return undefined;
    const onKey = (e) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onChangeIndex?.(isAr ? (safeIndex + 1) % total : (safeIndex - 1 + total) % total);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onChangeIndex?.(isAr ? (safeIndex - 1 + total) % total : (safeIndex + 1) % total);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isAr, onChangeIndex, open, safeIndex, total]);

  useEffect(() => {
    if (!open || total <= 1) return;
    const strip = stripRef.current;
    const activeThumb = thumbRefs.current[safeIndex];
    if (!strip || !activeThumb) return;

    const stripRect = strip.getBoundingClientRect();
    const thumbRect = activeThumb.getBoundingClientRect();
    const delta =
      thumbRect.left + thumbRect.width / 2 - (stripRect.left + stripRect.width / 2);

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    strip.scrollBy({
      left: delta,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }, [open, safeIndex, total]);

  return (
    <NativeDialog
      open={open && Boolean(current)}
      onClose={onClose}
      title={L("معاينة الصورة", "Image preview")}
      hideHeader
      maxWidthClass="max-w-4xl"
    >
      {current && (
        <div className="bg-black/95 text-white flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <span className="text-xs font-medium text-white/80 tabular-nums">
              {isAr ? `صورة ${safeIndex + 1} من ${total}` : `Image ${safeIndex + 1} of ${total}`}
            </span>
            <div className="flex items-center gap-1.5">
              <a
                href={current.url}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs inline-flex items-center gap-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white transition"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>{L("فتح بالحجم الكامل", "Open full size")}</span>
              </a>
              <button
                type="button"
                onClick={onClose}
                aria-label={L("إغلاق المعاينة", "Close preview")}
                className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <p className="sr-only" role="status" aria-live="polite">
            {isAr ? `صورة ${safeIndex + 1} من ${total}` : `Image ${safeIndex + 1} of ${total}`}
          </p>

          <div
            className={`relative flex items-center justify-center p-3 sm:p-5 ${
              total > 1 ? "min-h-[40vh] max-h-[62dvh]" : "min-h-[45vh] max-h-[75dvh]"
            }`}
          >
            <SkeletonImage
              src={current.url}
              alt={isAr ? `صورة المشكلة ${safeIndex + 1}` : `Issue image ${safeIndex + 1}`}
              local
              wrapperClassName={`rounded-lg min-w-[240px] min-h-[180px] ${
                total > 1 ? "max-h-[56dvh]" : "max-h-[70dvh]"
              } max-w-full flex items-center justify-center`}
              skeletonClassName="rounded-lg"
              className={`${
                total > 1 ? "max-h-[56dvh]" : "max-h-[70dvh]"
              } max-w-full object-contain rounded-lg select-none`}
            />

            {total > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => onChangeIndex?.((safeIndex - 1 + total) % total)}
                  aria-label={L("الصورة السابقة", "Previous image")}
                  className="absolute start-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white transition"
                >
                  {isAr ? <ChevronRight className="h-5 w-5" /> : <ChevronLeft className="h-5 w-5" />}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeIndex?.((safeIndex + 1) % total)}
                  aria-label={L("الصورة التالية", "Next image")}
                  className="absolute end-3 top-1/2 -translate-y-1/2 h-10 w-10 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white transition"
                >
                  {isAr ? <ChevronLeft className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
                </button>
              </>
            )}
          </div>

          {total > 1 && (
            <div
              ref={stripRef}
              role="group"
              aria-label={L("شريط الصور المصغرة", "Thumbnail strip")}
              className="border-t border-white/10 bg-black/70 px-3 py-2.5 overflow-x-auto overscroll-x-contain snap-x snap-proximity touch-manipulation"
            >
              <div className="flex items-center justify-start sm:justify-center gap-2.5 w-max min-w-full">
                {images.map((img, idx) => {
                  const isActive = idx === safeIndex;
                  return (
                    <button
                      key={img.id || img.assetId || idx}
                      ref={(el) => {
                        thumbRefs.current[idx] = el;
                      }}
                      type="button"
                      onClick={() => onChangeIndex?.(idx)}
                      aria-label={
                        isAr ? `عرض صورة ${idx + 1} من ${total}` : `View image ${idx + 1} of ${total}`
                      }
                      aria-current={isActive ? "true" : undefined}
                      className={`relative h-14 w-20 sm:h-16 sm:w-24 shrink-0 snap-center overflow-hidden rounded-lg cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white transition ${
                        isActive
                          ? "ring-2 ring-white ring-offset-2 ring-offset-black opacity-100 scale-[1.04]"
                          : "ring-1 ring-white/20 opacity-55 hover:opacity-90"
                      }`}
                    >
                      <SkeletonImage
                        src={img.url}
                        alt={isAr ? `مصغّرة صورة ${idx + 1}` : `Thumbnail ${idx + 1}`}
                        loading="lazy"
                        local
                        wrapperClassName="w-full h-full"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </NativeDialog>
  );
}
