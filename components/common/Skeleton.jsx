"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Accessible skeleton container:
 * - Marks the placeholder tree `aria-busy="true"`, `aria-hidden="true"`, and `inert`
 *   so screen readers and keyboard focus never land on non-interactive placeholders.
 * - Optional `label` announces loading once via a persistent `role="status"` live region
 *   outside the `aria-hidden` tree (with VoiceOver repeat deduplication).
 */
export function SkeletonRegion({
  children,
  className = "",
  label = "",
  local = false,
}) {
  const [statusText, setStatusText] = useState("");
  const lastAnnouncementRef = useRef("");

  useEffect(() => {
    if (!label) return undefined;
    const tid = setTimeout(() => {
      let next = label;
      if (next === lastAnnouncementRef.current) {
        next += "\u00A0";
      }
      lastAnnouncementRef.current = next;
      setStatusText(next);
    }, 100);
    return () => {
      clearTimeout(tid);
      setStatusText("");
    };
  }, [label]);

  return (
    <>
      {label ? (
        <p className="sr-only" role="status" aria-live="polite">
          {statusText}
        </p>
      ) : null}
      <div
        data-nosha-skeleton="true"
        data-skeleton-local={local ? "true" : undefined}
        aria-busy="true"
        aria-hidden="true"
        inert
        className={`nosha-skeleton ${className}`}
      >
        {children}
      </div>
    </>
  );
}

/**
 * Shimmering rectangular block placeholder matching container/media/card bounds.
 */
export function SkeletonBox({
  className = "",
  style,
  subtle = false,
  local = false,
}) {
  return (
    <span
      aria-hidden="true"
      style={style}
      className={`block ${subtle ? "nosha-skeleton-shape-subtle" : "nosha-skeleton-shape"} ${
        local ? "nosha-skeleton-local" : ""
      } ${className}`}
    />
  );
}

/**
 * Shimmering circular avatar or icon placeholder of exact dimensions.
 */
export function SkeletonCircle({
  size,
  className = "",
  style,
  local = false,
}) {
  const mergedStyle = size
    ? { width: `${size}px`, height: `${size}px`, ...style }
    : style;

  return (
    <span
      aria-hidden="true"
      style={mergedStyle}
      className={`block rounded-full shrink-0 nosha-skeleton-shape ${
        local ? "nosha-skeleton-local" : ""
      } ${className}`}
    />
  );
}

/**
 * Typography-aligned text skeleton.
 * Pass the exact typography classes of the real text (e.g. `text-sm leading-relaxed`,
 * `text-[24px] leading-snug`, `text-3xl sm:text-4xl`). Each line reserves an exact `1lh`
 * line box and draws a `1.25cap` shimmer bar inside it so layout never shifts when real
 * Arabic or English glyphs render.
 */
export function SkeletonText({
  lines = 1,
  width = "100%",
  widths,
  className = "text-sm",
  barClassName = "",
  inline = false,
  align = "start",
  local = false,
}) {
  const alignClass =
    align === "center"
      ? "justify-center"
      : align === "end"
        ? "justify-end"
        : "justify-start";

  if (inline || lines === 1) {
    const resolvedWidth = Array.isArray(widths) ? widths[0] || width : width;
    if (inline) {
      return (
        <span
          aria-hidden="true"
          className={`nosha-skeleton-line-inline ${alignClass} ${className}`}
          style={{ width: resolvedWidth }}
        >
          <span
            className={`nosha-skeleton-line-bar nosha-skeleton-shape ${
              local ? "nosha-skeleton-local" : ""
            } w-full ${barClassName}`}
          />
        </span>
      );
    }

    return (
      <span
        aria-hidden="true"
        className={`nosha-skeleton-line ${alignClass} ${className}`}
      >
        <span
          style={{ width: resolvedWidth }}
          className={`nosha-skeleton-line-bar nosha-skeleton-shape ${
            local ? "nosha-skeleton-local" : ""
          } ${barClassName}`}
        />
      </span>
    );
  }

  const defaultWidths = ["100%", "92%", "68%", "84%", "56%"];
  const resolvedWidths = Array.from({ length: lines }, (_, idx) => {
    if (Array.isArray(widths) && widths[idx]) return widths[idx];
    if (idx === lines - 1) return "68%";
    return defaultWidths[idx % defaultWidths.length];
  });

  return (
    <span aria-hidden="true" className={`block ${className}`}>
      {resolvedWidths.map((w, idx) => (
        <span key={idx} className={`nosha-skeleton-line ${alignClass}`}>
          <span
            style={{ width: w }}
            className={`nosha-skeleton-line-bar nosha-skeleton-shape ${
              local ? "nosha-skeleton-local" : ""
            } ${barClassName}`}
          />
        </span>
      ))}
    </span>
  );
}

/**
 * Image wrapper that displays a matching-size shimmer skeleton until the real image
 * finishes loading, then smoothly reveals the image with zero layout shift.
 */
export function SkeletonImage({
  src,
  alt = "",
  className = "",
  wrapperClassName = "",
  wrapperStyle,
  imgStyle,
  skeletonClassName = "",
  local = false,
  loading,
  draggable,
  width,
  height,
  onLoad,
  onError,
}) {
  const imgRef = useRef(null);
  const [loadedSrc, setLoadedSrc] = useState("");
  const [erroredSrc, setErroredSrc] = useState("");

  useIsomorphicLayoutEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && src) {
      setLoadedSrc(src);
    }
  }, [src]);

  const isLoaded = Boolean(src) && loadedSrc === src;
  const isErrored = Boolean(src) && erroredSrc === src;
  const showSkeleton = !isLoaded && !isErrored;

  return (
    <span
      style={wrapperStyle}
      className={`relative block overflow-hidden ${wrapperClassName}`}
    >
      {showSkeleton && (
        <span
          aria-hidden="true"
          className={`absolute inset-0 nosha-skeleton-shape ${
            local ? "nosha-skeleton-local" : ""
          } ${skeletonClassName}`}
        />
      )}
      {src ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          width={width}
          height={height}
          loading={loading}
          draggable={draggable}
          style={imgStyle}
          onLoad={(e) => {
            setLoadedSrc(src);
            onLoad?.(e);
          }}
          onError={(e) => {
            setErroredSrc(src);
            onError?.(e);
          }}
          className={`transition-opacity duration-200 motion-reduce:transition-none ${
            isLoaded ? "opacity-100" : "opacity-0"
          } ${className}`}
        />
      ) : null}
    </span>
  );
}

/* ==========================================================================
   Layout-Matched Page, Section & Widget Skeletons
   ========================================================================== */

export function WorkspaceShellSkeleton() {
  return (
    <SkeletonRegion className="h-dvh overflow-hidden flex bg-[var(--bg)]">
      {/* Desktop Sidebar Skeleton (exact w-[240px] bg-[var(--sidebar-bg)]) */}
      <aside className="hidden md:flex w-[240px] h-full shrink-0 flex-col border-e border-[var(--border)] bg-[var(--sidebar-bg)] p-3 gap-4">
        <div className="flex items-center justify-between gap-2 px-1 pt-0.5">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <SkeletonCircle size={24} />
            <SkeletonText className="text-sm flex-1" width="70%" />
          </div>
          <SkeletonBox className="h-6 w-6 rounded-[5px] shrink-0" />
        </div>

        <div className="space-y-1.5 px-1">
          {["72%", "60%", "66%", "58%"].map((w, idx) => (
            <div key={idx} className="flex items-center gap-2 py-1">
              <SkeletonBox className="h-4 w-4 rounded-[4px] shrink-0" />
              <SkeletonText className="text-[13px] flex-1" width={w} />
            </div>
          ))}
        </div>

        <div className="pt-2 space-y-2 px-1 flex-1">
          <SkeletonText className="text-[11px]" width="38%" />
          <div className="space-y-1.5">
            {["82%", "64%", "75%", "58%", "88%", "70%"].map((w, idx) => (
              <div key={idx} className="flex items-center gap-2 py-1">
                <SkeletonBox className="h-4 w-4 rounded-[4px] shrink-0" />
                <SkeletonText className="text-[13px] flex-1" width={w} />
              </div>
            ))}
          </div>
        </div>

        <div className="pt-2 border-t border-[var(--border)] space-y-1.5 px-1">
          <div className="flex items-center gap-2 py-1">
            <SkeletonBox className="h-4 w-4 rounded-[4px] shrink-0" />
            <SkeletonText className="text-[13px] flex-1" width="52%" />
          </div>
          <div className="flex items-center gap-2 py-1">
            <SkeletonBox className="h-4 w-4 rounded-[4px] shrink-0" />
            <SkeletonText className="text-[13px] flex-1" width="44%" />
          </div>
        </div>
      </aside>

      {/* Main Content Area Skeleton */}
      <div className="flex-1 min-w-0 h-full overflow-hidden flex flex-col">
        <div className="h-[45px] shrink-0 px-4 flex items-center justify-between gap-2">
          <SkeletonText className="text-xs w-36" width="100%" />
          <div className="flex items-center gap-2">
            <SkeletonBox className="h-6 w-14 rounded-[5px]" />
            <SkeletonBox className="h-6 w-6 rounded-[5px]" />
          </div>
        </div>

        <div className="flex-1 overflow-hidden">
          <div
            style={{ maxWidth: "clamp(708px, 66.67%, 75%)" }}
            className="mx-auto w-full px-6 sm:px-14 pt-10 sm:pt-14 space-y-6"
          >
            <SkeletonText className="text-3xl sm:text-4xl font-bold" width="56%" />
            <div className="space-y-3 pt-2">
              <SkeletonText
                lines={3}
                widths={["100%", "94%", "72%"]}
                className="text-base leading-relaxed"
              />
              <SkeletonText
                lines={2}
                widths={["88%", "62%"]}
                className="text-base leading-relaxed"
              />
            </div>
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function PageWorkspaceSkeleton({ maxWidth }) {
  return (
    <SkeletonRegion className="pb-24 w-full">
      <div
        style={
          maxWidth
            ? { maxWidth: `${maxWidth}px` }
            : { maxWidth: "clamp(708px, 66.67%, 75%)" }
        }
        className="mx-auto w-full px-6 sm:px-14 pt-10 sm:pt-14 space-y-5"
      >
        {/* Title bar matching AutoGrowTextarea text-3xl sm:text-4xl */}
        <SkeletonText className="text-3xl sm:text-4xl font-bold leading-tight" width="62%" />

        {/* Editor body matching .nosha-prosemirror */}
        <div className="space-y-4 pt-3">
          <SkeletonText
            lines={3}
            widths={["98%", "91%", "74%"]}
            className="text-base leading-[1.55]"
          />
          <SkeletonText className="text-xl font-semibold pt-2" width="42%" />
          <SkeletonText
            lines={3}
            widths={["95%", "88%", "64%"]}
            className="text-base leading-[1.55]"
          />
          <div className="space-y-2 ps-4 pt-1">
            {["76%", "62%", "80%"].map((w, idx) => (
              <div key={idx} className="flex items-center gap-2.5">
                <SkeletonCircle size={6} />
                <SkeletonText className="text-base leading-[1.55] flex-1" width={w} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function PrintablePageSkeleton() {
  return (
    <SkeletonRegion className="print-container mx-auto max-w-3xl p-6 sm:p-10 space-y-6 bg-white">
      <div className="flex items-center justify-end gap-2 border-b pb-3">
        <SkeletonBox className="h-9 w-36 rounded-lg" />
      </div>
      <SkeletonText className="text-3xl font-bold" width="58%" />
      <div className="space-y-4">
        <SkeletonText
          lines={4}
          widths={["100%", "95%", "89%", "68%"]}
          className="text-base leading-relaxed"
        />
        <SkeletonText
          lines={3}
          widths={["92%", "96%", "60%"]}
          className="text-base leading-relaxed"
        />
      </div>
    </SkeletonRegion>
  );
}

export function HomeRecentCardsSkeleton({ count = 5 }) {
  return (
    <SkeletonRegion className="flex gap-3.5 pb-2 overflow-hidden">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="w-[144px] sm:w-[152px] h-[144px] shrink-0 rounded-[16px] border border-[var(--border)] bg-[var(--surface)] flex flex-col overflow-hidden shadow-2xs"
        >
          <SkeletonBox subtle className="h-[44px] w-full shrink-0" />
          <div className="-mt-3.5 ms-3.5 flex items-center">
            <SkeletonBox className="h-5 w-5 rounded-[4px]" />
          </div>
          <div className="px-3.5 pt-2">
            <SkeletonText
              lines={2}
              widths={["88%", "60%"]}
              className="text-[13px] leading-snug"
            />
          </div>
          <div className="mt-auto px-3.5 pb-3 flex items-center gap-1.5">
            <SkeletonCircle size={16} />
            <SkeletonText className="text-[11px] flex-1" width="65%" />
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function DatabaseSkeleton({ isInline = false }) {
  return (
    <SkeletonRegion className={`space-y-3 ${isInline ? "" : "p-2"}`}>
      {/* Header matching DatabaseContainer */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <SkeletonBox className="h-6 w-6 rounded-md shrink-0" />
          <SkeletonText className="text-lg sm:text-xl font-bold w-40" width="100%" />
        </div>
        <div className="flex items-center gap-1.5">
          <SkeletonBox className="h-[28px] w-28 sm:w-40 rounded-[5px]" />
          <SkeletonBox className="h-[28px] w-16 rounded-[5px]" />
          <SkeletonBox className="h-[28px] w-14 rounded-[5px]" />
          <SkeletonBox className="h-[28px] w-20 rounded-[5px]" />
        </div>
      </div>

      {/* View tabs row */}
      <div className="flex items-center gap-2 border-b border-[var(--border)] pb-2">
        <SkeletonBox className="h-6 w-16 rounded-[5px]" />
        <SkeletonBox className="h-6 w-16 rounded-[5px]" />
        <SkeletonBox className="h-6 w-14 rounded-[5px]" />
      </div>

      {/* Table skeleton matching rows & columns */}
      <div className="rounded-xl border border-[var(--border)] overflow-hidden">
        <div className="grid grid-cols-4 gap-3 px-3.5 py-2.5 bg-[var(--surface-muted)]/50 border-b border-[var(--border)]">
          {["55%", "48%", "62%", "44%"].map((w, idx) => (
            <SkeletonText key={idx} className="text-xs font-medium" width={w} />
          ))}
        </div>
        <div className="divide-y divide-[var(--border)]">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="grid grid-cols-4 gap-3 px-3.5 py-2.5 items-center">
              <SkeletonText
                className="text-sm"
                width={row % 2 === 0 ? "82%" : "68%"}
              />
              <SkeletonBox className="h-5 w-16 rounded-full" />
              <SkeletonText className="text-xs" width="60%" />
              <SkeletonText className="text-xs" width="48%" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function PostCardSkeleton({ withCover = false, compact = false, local = false }) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-3">
      {/* Author header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <SkeletonCircle size={38} local={local} />
          <div className="min-w-0 flex-1 space-y-1">
            <SkeletonText className="text-sm font-semibold" width="38%" local={local} />
            <SkeletonText className="text-[11px]" width="24%" local={local} />
          </div>
        </div>
        <SkeletonBox className="h-7 w-7 rounded-lg shrink-0" local={local} />
      </div>

      {/* Caption lines */}
      <SkeletonText
        lines={compact ? 1 : 2}
        widths={compact ? ["82%"] : ["94%", "68%"]}
        className="text-sm leading-relaxed"
        local={local}
      />

      {/* Embedded shared file card */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] overflow-hidden">
        {withCover && (
          <SkeletonBox
            className="h-40 w-full border-b border-[var(--border)]"
            local={local}
          />
        )}
        <div className="p-3.5 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1.5">
              <SkeletonBox className="h-4 w-20 rounded-full" local={local} />
              <SkeletonText className="text-sm font-bold leading-snug" width="62%" local={local} />
            </div>
            <SkeletonBox className="h-7 w-14 rounded-lg shrink-0" local={local} />
          </div>
          {!compact && (
            <SkeletonText
              lines={2}
              widths={["96%", "74%"]}
              className="text-xs leading-relaxed"
              local={local}
            />
          )}
        </div>
      </div>

      {/* Action bar */}
      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border)]/70">
        <div className="flex items-center gap-2">
          <SkeletonBox className="h-7 w-16 rounded-xl" local={local} />
          <SkeletonBox className="h-7 w-16 rounded-xl" local={local} />
          <SkeletonBox className="h-7 w-20 rounded-xl" local={local} />
        </div>
        <div className="flex items-center gap-1.5">
          <SkeletonBox className="h-8 w-8 rounded-xl" local={local} />
          <SkeletonBox className="h-8 w-8 rounded-xl" local={local} />
        </div>
      </div>
    </div>
  );
}

export function FeedSkeleton({ count = 3 }) {
  return (
    <SkeletonRegion className="p-4 sm:p-5 space-y-3">
      {Array.from({ length: count }).map((_, idx) => (
        <PostCardSkeleton key={idx} withCover={idx === 0} />
      ))}
    </SkeletonRegion>
  );
}

export function IssueCardSkeleton({ withThumbs = false, local = false }) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <SkeletonCircle size={36} local={local} />
          <div className="min-w-0 flex-1 space-y-1">
            <SkeletonText className="text-xs font-bold" width="34%" local={local} />
            <SkeletonText className="text-[11px]" width="24%" local={local} />
          </div>
        </div>
        <SkeletonBox className="h-6 w-20 rounded-full shrink-0" local={local} />
      </div>

      <div className="space-y-1.5">
        <SkeletonText className="text-sm sm:text-[15px] font-bold" width="68%" local={local} />
        <SkeletonText
          lines={2}
          widths={["96%", "76%"]}
          className="text-sm leading-relaxed"
          local={local}
        />
      </div>

      {withThumbs && (
        <div className="flex items-center gap-2">
          <SkeletonBox className="h-20 w-28 sm:h-24 sm:w-32 rounded-xl shrink-0" local={local} />
          <SkeletonBox className="h-20 w-28 sm:h-24 sm:w-32 rounded-xl shrink-0" local={local} />
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)]/70">
        <SkeletonBox className="h-7 w-20 rounded-xl" local={local} />
        <SkeletonText className="text-[11px] w-20" width="100%" local={local} />
      </div>
    </div>
  );
}

export function IssuesFeedSkeleton({ count = 3 }) {
  return (
    <SkeletonRegion className="p-4 sm:p-5 space-y-3">
      {Array.from({ length: count }).map((_, idx) => (
        <IssueCardSkeleton key={idx} withThumbs={idx === 0} />
      ))}
    </SkeletonRegion>
  );
}

export function IssuesPageSuspenseSkeleton() {
  return (
    <SkeletonRegion className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden min-h-[76vh]">
      <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-3">
        <div className="space-y-1 flex-1">
          <SkeletonText className="text-base font-bold" width="36%" />
          <SkeletonText className="text-xs" width="58%" />
        </div>
        <SkeletonBox className="h-9 w-28 rounded-xl shrink-0" />
      </div>
      <div className="px-5 py-3 border-b border-[var(--border)] flex gap-2">
        <SkeletonBox className="h-8 w-20 rounded-xl" />
        <SkeletonBox className="h-8 w-20 rounded-xl" />
        <SkeletonBox className="h-8 w-16 rounded-xl" />
      </div>
      <div className="p-4 sm:p-5 space-y-3">
        <IssueCardSkeleton withThumbs />
        <IssueCardSkeleton />
        <IssueCardSkeleton />
      </div>
    </SkeletonRegion>
  );
}

export function ProfileSkeleton() {
  return (
    <SkeletonRegion className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden min-h-[76vh]">
      <div className="px-6 pt-6 pb-4 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1.5 pt-1">
            <SkeletonText className="text-[24px] leading-snug" width="46%" />
            <div className="flex items-center gap-2">
              <SkeletonText className="text-[14px] w-28" width="100%" />
              <SkeletonBox className="h-5 w-20 rounded-full" />
            </div>
          </div>
          <SkeletonCircle size={84} />
        </div>

        <SkeletonText
          lines={2}
          widths={["84%", "58%"]}
          className="text-[14.5px] leading-relaxed"
        />

        <div className="flex items-center justify-between gap-2">
          <SkeletonText className="text-[13.5px] w-56" width="100%" />
          <SkeletonCircle size={32} />
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <SkeletonBox className="flex-1 h-9 rounded-xl" />
          <SkeletonBox className="w-24 h-9 rounded-xl" />
        </div>
      </div>

      {/* Tabs bar */}
      <div className="grid grid-cols-2 border-y border-[var(--border)]">
        <div className="py-3 flex justify-center">
          <SkeletonText className="text-[13.5px] w-16" width="100%" />
        </div>
        <div className="py-3 flex justify-center">
          <SkeletonText className="text-[13.5px] w-16" width="100%" />
        </div>
      </div>

      {/* Post cards */}
      <div className="p-4 sm:p-5 space-y-3">
        <PostCardSkeleton compact />
        <PostCardSkeleton compact />
      </div>
    </SkeletonRegion>
  );
}

export function ProfileAnalyticsSkeleton() {
  return (
    <SkeletonRegion className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-1.5"
          >
            <SkeletonBox className="h-4 w-4 rounded" />
            <SkeletonText className="text-lg font-bold" width="42%" />
            <SkeletonText className="text-[11px]" width="74%" />
          </div>
        ))}
      </div>
      <div className="space-y-2.5">
        <SkeletonText className="text-xs font-bold" width="28%" />
        <div className="rounded-2xl border border-[var(--border)] divide-y divide-[var(--border)]">
          {[0, 1, 2].map((i) => (
            <div key={i} className="p-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 flex-1">
                <SkeletonCircle size={30} />
                <SkeletonText className="text-xs flex-1" width="60%" />
              </div>
              <SkeletonText className="text-[11px] w-14" width="100%" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function NotificationsListSkeleton({ count = 5 }) {
  return (
    <SkeletonRegion className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] divide-y divide-[var(--border)] overflow-hidden">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="p-3.5 flex items-start gap-3">
          <SkeletonCircle size={36} />
          <div className="flex-1 min-w-0 space-y-1">
            <SkeletonText
              lines={idx % 2 === 0 ? 2 : 1}
              widths={idx % 2 === 0 ? ["88%", "52%"] : ["76%"]}
              className="text-sm leading-snug"
            />
            <SkeletonText className="text-[11px]" width="20%" />
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function InboxPopoverSkeleton({ tab = "shared", count = 4 }) {
  return (
    <SkeletonRegion local className="divide-y divide-[var(--border)]">
      {Array.from({ length: count }).map((_, idx) =>
        tab === "shared" ? (
          <div key={idx} className="p-3 space-y-2">
            <div className="flex items-center gap-2">
              <SkeletonCircle size={28} local />
              <div className="min-w-0 flex-1 space-y-0.5">
                <SkeletonText className="text-xs font-semibold" width="46%" local />
                <SkeletonText className="text-[10px]" width="24%" local />
              </div>
            </div>
            {idx === 0 ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5 space-y-2">
                <SkeletonText className="text-xs font-bold" width="70%" local />
                <div className="flex items-center gap-1.5">
                  <SkeletonBox className="h-6 w-14 rounded-md" local />
                  <SkeletonBox className="h-6 w-20 rounded-md" local />
                </div>
              </div>
            ) : (
              <SkeletonText
                className="text-xs"
                width={idx % 2 === 0 ? "82%" : "64%"}
                local
              />
            )}
          </div>
        ) : (
          <div key={idx} className="p-3 flex items-start gap-2">
            <SkeletonCircle size={26} local />
            <div className="min-w-0 flex-1 space-y-1">
              <SkeletonText
                lines={2}
                widths={["90%", "56%"]}
                className="text-xs leading-snug"
                local
              />
              <SkeletonText className="text-[10px]" width="26%" local />
            </div>
          </div>
        ),
      )}
    </SkeletonRegion>
  );
}

export function UserSearchListSkeleton({
  count = 3,
  avatarSize = 42,
  withAction = false,
  compact = false,
  local = false,
  nested = false,
}) {
  const listClass = compact
    ? "divide-y divide-[var(--border)]/60"
    : "rounded-2xl border border-[var(--border)] bg-[var(--surface)] divide-y divide-[var(--border)]";

  const content = Array.from({ length: count }).map((_, idx) => (
    <div
      key={idx}
      className={`flex items-center justify-between gap-3 ${
        compact ? "px-3 py-2" : "p-3.5"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <SkeletonCircle size={avatarSize} local={local} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <SkeletonText
            className={compact ? "text-xs font-semibold" : "text-sm font-semibold"}
            width={idx % 2 === 0 ? "44%" : "58%"}
            local={local}
          />
          <SkeletonText
            className={compact ? "text-[11px]" : "text-xs"}
            width={idx % 2 === 0 ? "30%" : "36%"}
            local={local}
          />
        </div>
      </div>
      {withAction && (
        <SkeletonBox className="h-7 w-20 rounded-xl shrink-0" local={local} />
      )}
    </div>
  ));

  if (nested) {
    return <div className={listClass}>{content}</div>;
  }

  return (
    <SkeletonRegion local={local} className={listClass}>
      {content}
    </SkeletonRegion>
  );
}

export function CommunitySearchSkeleton() {
  return (
    <SkeletonRegion className="space-y-5">
      <div className="space-y-2">
        <SkeletonText className="text-xs font-semibold px-1" width="18%" />
        <UserSearchListSkeleton count={2} avatarSize={42} withAction nested />
      </div>
      <div className="space-y-3">
        <SkeletonText className="text-xs font-semibold px-1" width="24%" />
        <PostCardSkeleton compact />
        <PostCardSkeleton compact />
      </div>
    </SkeletonRegion>
  );
}

export function ConversationListSkeleton({ count = 5 }) {
  return (
    <SkeletonRegion className="space-y-0.5">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="rounded-2xl px-3 py-2.5 flex items-center gap-3">
          <SkeletonCircle size={44} />
          <div className="min-w-0 flex-1 space-y-1">
            <SkeletonText
              className="text-[13px] font-bold"
              width={idx % 2 === 0 ? "46%" : "58%"}
            />
            <SkeletonText
              className="text-xs"
              width={idx % 2 === 0 ? "78%" : "64%"}
            />
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function MessageStreamSkeleton() {
  const bubbles = [
    { mine: false, lines: 2, widths: ["100%", "72%"], maxW: "62%" },
    { mine: true, lines: 1, widths: ["100%"], maxW: "46%" },
    { mine: false, lines: 1, widths: ["100%"], maxW: "52%" },
    { mine: true, lines: 2, widths: ["100%", "64%"], maxW: "60%" },
  ];

  return (
    <SkeletonRegion local className="space-y-3">
      {bubbles.map((b, idx) => (
        <div
          key={idx}
          className={`flex flex-col ${b.mine ? "items-start" : "items-end"}`}
        >
          <div
            style={{ width: b.maxW }}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5"
          >
            <SkeletonText
              lines={b.lines}
              widths={b.widths}
              className="text-[13px] leading-relaxed"
              local
            />
          </div>
          <SkeletonText className="text-[10px] mt-1 px-1 w-14" width="100%" local />
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function CommentsListSkeleton({ count = 3 }) {
  return (
    <SkeletonRegion local className="space-y-3 py-2">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="flex items-start gap-2.5">
          <SkeletonCircle size={32} local />
          <div className="flex-1 space-y-1.5">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 px-3.5 py-2.5 space-y-1.5">
              <SkeletonText className="text-xs font-bold" width="30%" local />
              <SkeletonText
                lines={idx === 0 ? 2 : 1}
                widths={idx === 0 ? ["92%", "64%"] : ["78%"]}
                className="text-[13px] leading-relaxed"
                local
              />
            </div>
            <div className="flex items-center gap-3 px-2">
              <SkeletonText className="text-[11px] w-12" width="100%" local />
              <SkeletonText className="text-[11px] w-8" width="100%" local />
            </div>
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function CommentHistorySkeleton({ count = 2 }) {
  return (
    <SkeletonRegion local className="space-y-2.5 py-2">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <SkeletonText className="text-[11px] w-28" width="100%" local />
            <SkeletonText className="text-[10px] w-24" width="100%" local />
          </div>
          <SkeletonText
            lines={2}
            widths={["94%", "68%"]}
            className="text-xs leading-relaxed"
            local
          />
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function ShareSettingsSkeleton() {
  return (
    <SkeletonRegion local className="space-y-4 py-1">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 space-y-1.5"
          >
            <SkeletonBox className="h-4 w-4 rounded mb-1" local />
            <SkeletonText className="text-xs font-semibold" width="64%" local />
            <SkeletonText
              lines={2}
              widths={["92%", "70%"]}
              className="text-[11px] leading-snug"
              local
            />
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 gap-4">
        <div className="flex-1 space-y-1">
          <SkeletonText className="text-xs font-semibold" width="52%" local />
          <SkeletonText className="text-[11px]" width="76%" local />
        </div>
        <SkeletonBox className="h-5 w-10 rounded-full shrink-0" local />
      </div>
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 space-y-3">
        <div className="flex items-center gap-2">
          <SkeletonBox className="h-8 flex-1 rounded-lg" local />
          <SkeletonBox className="h-8 w-24 rounded-lg shrink-0" local />
        </div>
        <div className="flex flex-wrap gap-2">
          <SkeletonBox className="h-7 w-24 rounded-lg" local />
          <SkeletonBox className="h-7 w-32 rounded-lg" local />
          <SkeletonBox className="h-7 w-24 rounded-lg" local />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function PublicShareSkeleton({ dir = "rtl" }) {
  return (
    <div dir={dir} className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SkeletonRegion>
        <div className="h-14 border-b border-[var(--border)] bg-[var(--surface)]/80 px-4">
          <div className="max-w-6xl mx-auto h-full flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <SkeletonBox className="h-8 w-8 rounded-lg" />
              <SkeletonText className="text-sm font-semibold w-40" width="100%" />
            </div>
            <div className="flex items-center gap-2">
              <SkeletonBox className="h-8 w-24 rounded-xl" />
              <SkeletonBox className="h-8 w-8 rounded-xl" />
            </div>
          </div>
        </div>
        <div className="max-w-3xl mx-auto px-6 py-12 space-y-6">
          <div className="flex items-center gap-3">
            <SkeletonCircle size={36} />
            <div className="space-y-1 flex-1">
              <SkeletonText className="text-xs font-semibold" width="28%" />
              <SkeletonText className="text-[11px]" width="18%" />
            </div>
          </div>
          <SkeletonText className="text-3xl font-bold" width="66%" />
          <div className="space-y-3 pt-2">
            <SkeletonText
              lines={4}
              widths={["100%", "94%", "88%", "70%"]}
              className="text-base leading-relaxed"
            />
            <SkeletonBox className="h-44 w-full rounded-2xl my-4" />
            <SkeletonText
              lines={3}
              widths={["96%", "84%", "58%"]}
              className="text-base leading-relaxed"
            />
          </div>
        </div>
      </SkeletonRegion>
    </div>
  );
}

export function CommunitySettingsSkeleton() {
  return (
    <SkeletonRegion className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
      <div className="p-6 border-b border-[var(--border)] space-y-3">
        <div className="flex items-center justify-between">
          <SkeletonText className="text-sm font-bold" width="32%" />
          <SkeletonText className="text-xs w-24" width="100%" />
        </div>
        <div className="rounded-2xl border border-[var(--border)] divide-y divide-[var(--border)]">
          {[0, 1, 2].map((i) => (
            <div key={i} className="px-4 py-3.5 flex items-center gap-3.5">
              <SkeletonCircle size={20} />
              <div className="flex-1 space-y-1">
                <SkeletonText className="text-[13.5px] font-semibold" width="34%" />
                <SkeletonText className="text-xs" width="80%" />
              </div>
              <SkeletonCircle size={20} />
            </div>
          ))}
        </div>
      </div>
      <div className="p-6 space-y-5">
        <SkeletonText className="text-sm font-bold" width="28%" />
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[var(--border)]">
          <div className="flex-1 space-y-1.5">
            <SkeletonText className="text-xs" width="24%" />
            <SkeletonText className="text-sm" width="54%" />
          </div>
          <SkeletonCircle size={56} />
        </div>
        <div className="pb-4 border-b border-[var(--border)] space-y-1.5">
          <SkeletonText className="text-xs" width="24%" />
          <SkeletonText className="text-sm" width="40%" />
        </div>
        <SkeletonBox className="h-10 w-full rounded-xl" />
      </div>
    </SkeletonRegion>
  );
}

export function AdminOverviewSkeleton({ count = 8, nested = false }) {
  const cards = Array.from({ length: count }).map((_, idx) => (
    <div
      key={idx}
      className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-4 space-y-1.5"
    >
      <SkeletonBox className="h-4 w-4 rounded" />
      <SkeletonText className="text-xl font-bold" width="36%" />
      <SkeletonText className="text-[11px]" width="74%" />
    </div>
  ));

  if (nested) {
    return <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{cards}</div>;
  }

  return (
    <SkeletonRegion className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {cards}
    </SkeletonRegion>
  );
}

export function AdminUsersTableSkeleton({ rows = 5 }) {
  return (
    <SkeletonRegion className="overflow-x-auto rounded-2xl border border-[var(--border)]">
      <div className="min-w-[640px]">
        <div className="grid grid-cols-12 gap-3 bg-[var(--bg)] border-b border-[var(--border)] py-2.5 px-3.5">
          <div className="col-span-4"><SkeletonText className="text-xs font-bold" width="40%" /></div>
          <div className="col-span-2"><SkeletonText className="text-xs font-bold" width="50%" /></div>
          <div className="col-span-2"><SkeletonText className="text-xs font-bold" width="60%" /></div>
          <div className="col-span-2"><SkeletonText className="text-xs font-bold" width="70%" /></div>
          <div className="col-span-2 flex justify-end"><SkeletonText className="text-xs font-bold w-12" width="100%" /></div>
        </div>
        <div className="divide-y divide-[var(--border)]">
          {Array.from({ length: rows }).map((_, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-3 items-center py-3 px-3.5">
              <div className="col-span-4 flex items-center gap-2.5 min-w-0">
                <SkeletonCircle size={34} />
                <div className="flex-1 min-w-0 space-y-1">
                  <SkeletonText className="text-xs font-bold" width="58%" />
                  <SkeletonText className="text-[11px]" width="76%" />
                </div>
              </div>
              <div className="col-span-2">
                <SkeletonBox className="h-5 w-16 rounded-full" />
              </div>
              <div className="col-span-2">
                <SkeletonBox className="h-5 w-20 rounded-full" />
              </div>
              <div className="col-span-2">
                <SkeletonText className="text-[11px]" width="84%" />
              </div>
              <div className="col-span-2 flex justify-end">
                <SkeletonBox className="h-7 w-16 rounded-xl" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function AdminReportsSkeleton({ count = 3 }) {
  return (
    <SkeletonRegion className="space-y-3">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 flex-1">
              <SkeletonCircle size={32} />
              <div className="flex-1 space-y-1">
                <SkeletonText className="text-xs font-bold" width="48%" />
                <SkeletonText className="text-[11px]" width="38%" />
              </div>
            </div>
            <SkeletonBox className="h-5 w-20 rounded-full shrink-0" />
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-1.5">
            <SkeletonText lines={2} widths={["92%", "66%"]} className="text-xs leading-relaxed" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SkeletonBox className="h-8 flex-1 min-w-[160px] rounded-xl" />
            <SkeletonBox className="h-8 w-20 rounded-xl" />
            <SkeletonBox className="h-8 w-20 rounded-xl" />
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function AdminDevicesSkeleton({ count = 4 }) {
  return (
    <SkeletonRegion className="space-y-2.5">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/50 p-4 flex flex-wrap items-start justify-between gap-3"
        >
          <div className="flex items-start gap-3 flex-1 min-w-[220px]">
            <SkeletonBox className="h-9 w-9 rounded-xl shrink-0" />
            <div className="flex-1 space-y-1.5">
              <div className="flex items-center gap-2">
                <SkeletonText className="text-xs sm:text-sm font-bold w-40" width="100%" />
                <SkeletonBox className="h-4 w-20 rounded-full" />
              </div>
              <SkeletonText className="text-[11px]" width="72%" />
              <div className="flex gap-1.5 pt-0.5">
                <SkeletonBox className="h-5 w-24 rounded-lg" />
                <SkeletonBox className="h-5 w-20 rounded-lg" />
              </div>
            </div>
          </div>
          <SkeletonBox className="h-8 w-32 rounded-xl shrink-0" />
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function AdminAuditLogsSkeleton({ count = 4 }) {
  return (
    <SkeletonRegion className="space-y-2.5">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/50 p-4 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <SkeletonBox className="h-5 w-20 rounded-full" />
              <SkeletonBox className="h-5 w-28 rounded-full" />
            </div>
            <SkeletonBox className="h-6 w-24 rounded-lg shrink-0" />
          </div>
          <SkeletonText
            lines={2}
            widths={["90%", "62%"]}
            className="text-xs sm:text-[13px] leading-relaxed"
          />
          <SkeletonText className="text-[11px]" width="64%" />
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function AdminDashboardSkeleton() {
  return (
    <SkeletonRegion className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden min-h-[78vh]">
      <div className="px-6 py-5 border-b border-[var(--border)] space-y-1.5">
        <SkeletonText className="text-lg font-bold" width="32%" />
        <SkeletonText className="text-xs" width="56%" />
      </div>
      <div className="px-4 py-3 border-b border-[var(--border)] flex gap-2 overflow-hidden">
        {[0, 1, 2, 3, 4].map((i) => (
          <SkeletonBox key={i} className="h-8 w-24 rounded-xl shrink-0" />
        ))}
      </div>
      <div className="p-4 sm:p-6">
        <AdminOverviewSkeleton count={8} nested />
      </div>
    </SkeletonRegion>
  );
}

export function ModerationUserModalSkeleton() {
  return (
    <SkeletonRegion local className="space-y-3">
      {/* Compact Identity Card */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-1">
          <SkeletonCircle size={44} local />
          <div className="flex-1 space-y-1.5">
            <div className="flex items-center gap-2">
              <SkeletonText className="text-sm font-bold w-32" width="100%" local />
              <SkeletonBox className="h-4 w-16 rounded-full" local />
            </div>
            <SkeletonText className="text-[11px]" width="56%" local />
          </div>
        </div>
      </div>

      {/* Tabs strip */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl border border-[var(--border)] bg-[var(--bg)]">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBox key={i} className="h-7 rounded-lg" local />
        ))}
      </div>

      {/* Restrictions / controls skeleton */}
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg)]/40 p-3 flex items-center justify-between gap-3"
          >
            <div className="flex-1 space-y-1">
              <SkeletonText className="text-xs font-semibold" width="44%" local />
              <SkeletonText className="text-[11px]" width="74%" local />
            </div>
            <SkeletonBox className="h-7 w-16 rounded-lg shrink-0" local />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

export function VersionHistorySkeleton({ count = 4 }) {
  return (
    <SkeletonRegion local className="space-y-2">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-lg border border-[var(--border)] p-2.5 space-y-1"
        >
          <SkeletonText className="text-xs font-medium" width="68%" local />
          <SkeletonText className="text-[11px]" width="46%" local />
        </div>
      ))}
    </SkeletonRegion>
  );
}
