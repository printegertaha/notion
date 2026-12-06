"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  Copy,
  FileText,
  Layers,
  Link2,
  Lock,
  PanelRight,
  Star,
  UserPlus,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import NoshaEditor from "@/components/editor/NoshaEditor.jsx";
import PageIcon from "@/components/common/PageIcon.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import ReadOnlyPopupsOverlay from "@/components/share/ReadOnlyPopupsOverlay.jsx";
import {
  clearSharedAssetResolver,
  setSharedAssetResolver,
} from "@/lib/storage/uploader.js";
import {
  buildAuthRedirectUrl,
  consumePendingIntent,
} from "@/lib/community/pendingIntent.js";
import { importDuplicatedBundleToDexie } from "@/lib/local/shareImport.js";

function buildSubpageTree(pages, rootPageId) {
  const byParent = new Map();
  for (const p of pages) {
    const pid = p.parentPageId || "__root__";
    if (!byParent.has(pid)) byParent.set(pid, []);
    byParent.get(pid).push(p);
  }
  return { byParent, rootId: rootPageId };
}

function SubpageNode({ page, byParent, activePageId, onSelect, depth = 0 }) {
  const children = byParent.get(page.id) || [];
  const [expanded, setExpanded] = useState(true);
  const isActive = activePageId === page.id;

  return (
    <div>
      <div
        style={{ paddingInlineStart: `${depth * 14 + 8}px` }}
        className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] transition cursor-pointer ${
          isActive
            ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
            : "text-[var(--text)] hover:bg-[var(--surface-hover)]"
        }`}
        onClick={() => onSelect(page.id)}
      >
        {children.length > 0 ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((v) => !v);
            }}
            className="h-4 w-4 flex items-center justify-center text-[var(--text-subtle)] hover:text-[var(--text)]"
          >
            <ChevronDown
              className={`h-3 w-3 transition-transform ${expanded ? "" : "rotate-90"}`}
            />
          </button>
        ) : (
          <span className="w-4 shrink-0" />
        )}
        <PageIcon
          icon={page.icon}
          imgClassName="h-4 w-4 rounded-[3px]"
          emojiClassName="text-[14px] leading-none"
        />
        <span className="truncate flex-1">{page.title || "بدون عنوان"}</span>
      </div>

      {expanded && children.length > 0 && (
        <div className="space-y-0.5 mt-0.5">
          {children.map((ch) => (
            <SubpageNode
              key={ch.id}
              page={ch}
              byParent={byParent}
              activePageId={activePageId}
              onSelect={onSelect}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function sanitizeReturnPath(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  return trimmed;
}

function getBackLabelAr(fromPath) {
  if (!fromPath) return "رجوع";
  if (fromPath.startsWith("/community/messages")) return "رجوع للرسائل";
  if (fromPath.startsWith("/community/u/")) return "رجوع للبروفايل";
  if (fromPath.startsWith("/community/bookmarks")) return "رجوع للمحفوظات";
  if (fromPath.startsWith("/community/search")) return "رجوع للبحث";
  if (fromPath.startsWith("/community/issues")) return "رجوع للمشاكل";
  if (fromPath.startsWith("/community")) return "رجوع للمجتمع";
  return "رجوع";
}

export default function PublicShareViewer({ token, fromPath = null }) {
  const router = useRouter();
  const { user, authReady } = useApp();
  const safeFromPath = sanitizeReturnPath(fromPath);
  const backLabel = getBackLabelAr(safeFromPath);

  const handleGoBack = useCallback(() => {
    if (safeFromPath) {
      router.push(safeFromPath);
      return;
    }
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.push("/community");
  }, [router, safeFromPath]);

  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState(null);
  const [data, setData] = useState(null);
  const [activePageId, setActivePageId] = useState(null);
  const [treeOpen, setTreeOpen] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);

  const [duplicating, setDuplicating] = useState(false);
  const [toast, setToast] = useState("");
  const [ratingOpen, setRatingOpen] = useState(false);
  const [hoverStar, setHoverStar] = useState(0);
  const [viewerRating, setViewerRating] = useState(null);
  const [ratingAvg, setRatingAvg] = useState(0);
  const [ratingCount, setRatingCount] = useState(0);
  const [forksCount, setForksCount] = useState(0);
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [followStatus, setFollowStatus] = useState(null);

  const contentContainerRef = useRef(null);
  const resumedIntentRef = useRef(false);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2800);
  }, []);

  // Register scoped asset resolver while viewing this share token
  useEffect(() => {
    if (!token) return undefined;
    setSharedAssetResolver((assetId, { download } = {}) => {
      return `/api/share/${encodeURIComponent(token)}/assets/${encodeURIComponent(assetId)}${download ? "?download=1" : ""}`;
    });
    return () => {
      clearSharedAssetResolver();
    };
  }, [token]);

  // Fetch share payload
  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setErrorCode(null);
      try {
        const res = await fetch(`/api/share/${encodeURIComponent(token)}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          const json = await res.json().catch(() => ({}));
          if (active) setErrorCode(json.error || "SHARE_NOT_FOUND");
          return;
        }
        const json = await res.json();
        if (!active) return;
        setData(json);
        setActivePageId(json.rootPageId);
        setViewerRating(json.viewerRating ?? null);
        setRatingAvg(Number(json.share?.ratingAvg || 0));
        setRatingCount(Number(json.share?.ratingCount || 0));
        setForksCount(Number(json.share?.forksCount || 0));
        setIsBookmarked(Boolean(json.isBookmarked));
        setFollowStatus(json.followStatus || null);
      } catch {
        if (active) setErrorCode("NETWORK_ERROR");
      } finally {
        if (active) setLoading(false);
      }
    }
    if (token) void load();
    return () => {
      active = false;
    };
  }, [token]);

  // Deduplicated view tracker after 2 seconds dwell time
  useEffect(() => {
    if (!data?.share?.id) return undefined;
    const key = `nosha_viewed:SHARE_LINK:${data.share.id}`;
    try {
      if (window.sessionStorage.getItem(key)) return undefined;
    } catch {
      // ignore
    }
    const tid = setTimeout(() => {
      try {
        window.sessionStorage.setItem(key, "1");
      } catch {
        // ignore
      }
      fetch("/api/community/views", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetType: "SHARE_LINK",
          targetId: data.share.id,
        }),
      }).catch(() => {});
    }, 2000);
    return () => clearTimeout(tid);
  }, [data?.share?.id]);

  const executeDuplicate = useCallback(async () => {
    if (!data?.share?.token || duplicating) return;
    if (!user) {
      router.push(
        buildAuthRedirectUrl({
          next: `/s/${token}`,
          intent: "duplicate",
          payload: { token },
        }),
      );
      return;
    }

    setDuplicating(true);
    try {
      const res = await fetch(
        `/api/share/${encodeURIComponent(token)}/duplicate`,
        { method: "POST" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === "DUPLICATE_DISABLED") {
          showToast("صاحب الملف عطّل خيار النسخ.");
        } else {
          showToast("تعذّر نسخ الملف حالياً. حاول مرة أخرى.");
        }
        return;
      }

      await importDuplicatedBundleToDexie(user.id, json);
      setForksCount((c) => c + 1);
      showToast("تم نسخ الملف بنجاح إلى مساحتك! جاري الفتح…");
      setTimeout(() => {
        router.push(`/page/${json.clonedRootPageId}`);
      }, 450);
    } catch {
      showToast("حدث خطأ أثناء النسخ.");
    } finally {
      setDuplicating(false);
    }
  }, [data?.share?.token, duplicating, router, showToast, token, user]);

  const executeRate = useCallback(
    async (stars) => {
      const shareId = data?.share?.id;
      const linkedPostId = data?.share?.linkedPostId;
      if (!shareId) return;
      if (!user) {
        router.push(
          buildAuthRedirectUrl({
            next: `/s/${token}`,
            intent: "rate",
            payload: { token, stars },
          }),
        );
        return;
      }

      const prevRating = viewerRating;
      setViewerRating(stars);
      setRatingOpen(false);
      try {
        const res = await fetch("/api/community/ratings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shareLinkId: shareId,
            postId: linkedPostId || undefined,
            stars,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.ok) {
          setRatingAvg(Number(json.ratingAvg || 0));
          setRatingCount(Number(json.ratingCount || 0));
          showToast(`تم تسجيل تقييمك (${stars}/5)`);
        } else {
          setViewerRating(prevRating);
        }
      } catch {
        setViewerRating(prevRating);
      }
    },
    [data, router, showToast, token, user, viewerRating],
  );

  const executeBookmark = useCallback(async () => {
    const shareId = data?.share?.id;
    const linkedPostId = data?.share?.linkedPostId;
    if (!shareId) return;
    if (!user) {
      router.push(
        buildAuthRedirectUrl({
          next: `/s/${token}`,
          intent: "bookmark",
          payload: { token },
        }),
      );
      return;
    }

    const prev = isBookmarked;
    setIsBookmarked(!prev);
    try {
      const res = await fetch("/api/community/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shareLinkId: shareId,
          postId: linkedPostId || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setIsBookmarked(Boolean(json.bookmarked));
        showToast(json.bookmarked ? "تم الحفظ في المرجعية" : "تمت الإزالة من المحفوظات");
      } else {
        setIsBookmarked(prev);
      }
    } catch {
      setIsBookmarked(prev);
    }
  }, [data, isBookmarked, router, showToast, token, user]);

  const executeFollow = useCallback(async () => {
    const owner = data?.owner;
    if (!owner?.id || owner.accountPrivacy === "SOLO") return;
    if (!user) {
      router.push(
        buildAuthRedirectUrl({
          next: `/s/${token}`,
          intent: "follow",
          payload: { token },
        }),
      );
      return;
    }
    try {
      const res = await fetch("/api/community/follow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: owner.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setFollowStatus(json.status || null);
        showToast(
          json.status === "ACCEPTED"
            ? "تمت المتابعة"
            : json.status === "PENDING"
              ? "تم إرسال طلب المتابعة"
              : "تم إلغاء المتابعة",
        );
      }
    } catch {
      // ignore
    }
  }, [data, router, showToast, token, user]);

  // Auto-resume pending intent right after returning from Preview-First Auth!
  useEffect(() => {
    if (!authReady || !user || !data || resumedIntentRef.current) return undefined;
    const pending = consumePendingIntent((item) => item.token === token);
    if (!pending) return undefined;
    resumedIntentRef.current = true;
    const tid = setTimeout(() => {
      if (pending.intent === "duplicate" && (data.share.allowDuplicate || data.isOwner)) {
        void executeDuplicate();
      } else if (pending.intent === "rate" && pending.stars) {
        void executeRate(Number(pending.stars));
      } else if (pending.intent === "bookmark") {
        void executeBookmark();
      } else if (pending.intent === "follow") {
        void executeFollow();
      }
    }, 0);
    return () => clearTimeout(tid);
  }, [authReady, data, executeBookmark, executeDuplicate, executeFollow, executeRate, token, user]);

  const activePage = useMemo(() => {
    if (!data?.pages) return null;
    return data.pages.find((p) => p.id === activePageId) || data.pages[0] || null;
  }, [activePageId, data]);

  const activeDoc = useMemo(() => {
    if (!data?.documents || !activePage) return null;
    return data.documents.find((d) => d.pageId === activePage.id) || data.documents[0] || null;
  }, [activePage, data]);

  const subpageTree = useMemo(() => {
    if (!data?.pages || data.pages.length <= 1) return null;
    return buildSubpageTree(data.pages, data.rootPageId);
  }, [data]);

  if (loading) {
    return (
      <div dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
        <div className="h-14 border-b border-[var(--border)] bg-[var(--surface)]/80 animate-pulse" />
        <div className="max-w-3xl mx-auto px-6 py-12 space-y-4">
          <div className="h-9 w-2/3 rounded-lg bg-[var(--surface-muted)] animate-pulse" />
          <div className="h-4 w-full rounded bg-[var(--surface-muted)] animate-pulse" />
          <div className="h-4 w-5/6 rounded bg-[var(--surface-muted)] animate-pulse" />
          <div className="h-4 w-3/4 rounded bg-[var(--surface-muted)] animate-pulse" />
        </div>
      </div>
    );
  }

  if (errorCode || !data) {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex items-center justify-center p-6"
      >
        <div className="max-w-md w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center shadow-sm space-y-4">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-[var(--surface-muted)] flex items-center justify-center text-[var(--text-muted)]">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-semibold">
            {errorCode === "SHARE_REVOKED"
              ? "تم تعطيل هذا الرابط"
              : "هذا الرابط غير متاح"}
          </h1>
          <p className="text-sm text-[var(--text-muted)] leading-relaxed">
            هذا الرابط غير متاح أو تم تعطيله من قِبل المالك، أو ربما تم حذف المحتوى الأصلي.
          </p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={handleGoBack}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] text-white px-4 py-2 text-xs font-medium hover:opacity-90 transition cursor-pointer"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              <span>{backLabel}</span>
            </button>
            <Link
              href="/"
              className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] transition"
            >
              العودة لمساحتي
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const canDuplicate = Boolean(data.share.allowDuplicate || data.isOwner);
  const coverUrl = activePage?.cover?.assetId
    ? `/api/share/${encodeURIComponent(token)}/assets/${encodeURIComponent(activePage.cover.assetId)}`
    : null;

  return (
    <div dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex flex-col">
      {/* Sticky Minimal Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/85 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={handleGoBack}
              title={backLabel}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text)] transition cursor-pointer shrink-0"
            >
              <ArrowRight className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{backLabel}</span>
            </button>

            {subpageTree && (
              <button
                type="button"
                onClick={() => setTreeOpen((v) => !v)}
                aria-label="قائمة الصفحات الفرعية"
                className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <PanelRight className="h-4 w-4" />
              </button>
            )}

            <Link
              href={user ? "/" : "/community"}
              className="font-bold text-sm tracking-tight text-[var(--text)] hover:opacity-80 shrink-0"
            >
              نوشه
            </Link>

            <span className="text-[var(--border-strong)]">/</span>

            {data.owner && (
              <div className="flex items-center gap-2 min-w-0">
                {data.owner.accountPrivacy !== "SOLO" && data.owner.username ? (
                  <Link
                    href={`/community/u/${encodeURIComponent(data.owner.username)}`}
                    className="flex items-center gap-2 min-w-0 hover:opacity-85 transition"
                  >
                    <CommunityAvatar user={data.owner} size={26} />
                    <div className="min-w-0 hidden sm:block">
                      <div className="text-xs font-medium truncate leading-tight">
                        {data.owner.name}
                      </div>
                      <div className="text-[11px] text-[var(--text-subtle)] truncate leading-tight">
                        @{data.owner.username}
                      </div>
                    </div>
                  </Link>
                ) : (
                  <div className="flex items-center gap-2 min-w-0">
                    <CommunityAvatar user={data.owner} size={26} />
                    <span className="text-xs font-medium truncate hidden sm:inline">
                      {data.owner.name}
                    </span>
                  </div>
                )}

                {!data.isOwner && data.owner.accountPrivacy !== "SOLO" && (
                  <button
                    type="button"
                    onClick={executeFollow}
                    className={`hidden md:inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                      followStatus === "ACCEPTED"
                        ? "border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]"
                        : followStatus === "PENDING"
                          ? "border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)]"
                          : "bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white"
                    }`}
                  >
                    <UserPlus className="h-3 w-3" />
                    <span>
                      {followStatus === "ACCEPTED"
                        ? "تتابعه"
                        : followStatus === "PENDING"
                          ? "بانتظار القبول"
                          : "متابعة"}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right/End Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Rating Pill */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setRatingOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-2.5 py-1.5 text-xs font-medium transition cursor-pointer"
                title="تقييم الملف"
              >
                <Star
                  className={`h-3.5 w-3.5 ${
                    viewerRating || ratingCount > 0
                      ? "fill-amber-400 text-amber-400"
                      : "text-[var(--text-muted)]"
                  }`}
                />
                <span>{ratingCount > 0 ? ratingAvg.toFixed(1) : "قيّم"}</span>
                {ratingCount > 0 && (
                  <span className="text-[10px] text-[var(--text-subtle)]">
                    ({ratingCount})
                  </span>
                )}
              </button>

              {ratingOpen && (
                <div className="absolute top-10 end-0 z-40 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-lg p-3 w-48 space-y-2">
                  <div className="text-[11px] font-medium text-[var(--text-muted)] text-center">
                    {viewerRating
                      ? `تقييمك الحالي: ${viewerRating} من 5`
                      : "قيّم جودة هذا الملخص"}
                  </div>
                  <div
                    className="flex items-center justify-center gap-1"
                    onMouseLeave={() => setHoverStar(0)}
                  >
                    {[1, 2, 3, 4, 5].map((star) => {
                      const active = star <= (hoverStar || viewerRating || 0);
                      return (
                        <button
                          key={star}
                          type="button"
                          onMouseEnter={() => setHoverStar(star)}
                          onClick={() => executeRate(star)}
                          className="p-1 cursor-pointer transition-transform hover:scale-110"
                          aria-label={`تقييم ${star} نجوم`}
                        >
                          <Star
                            className={`h-5 w-5 ${
                              active
                                ? "fill-amber-400 text-amber-400"
                                : "text-[var(--text-subtle)]"
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Bookmark */}
            <button
              type="button"
              onClick={executeBookmark}
              title={isBookmarked ? "إزالة من المحفوظات" : "حفظ في المحفوظات"}
              className={`h-8 w-8 rounded-xl border border-[var(--border)] flex items-center justify-center transition cursor-pointer ${
                isBookmarked
                  ? "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/30"
                  : "bg-[var(--surface)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? "fill-current" : ""}`} />
            </button>

            {/* Copy Link */}
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard
                  ?.writeText(window.location.href)
                  .catch(() => {});
                setCopiedLink(true);
                setTimeout(() => setCopiedLink(false), 1800);
              }}
              title="نسخ الرابط"
              className="h-8 w-8 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] flex items-center justify-center transition cursor-pointer"
            >
              {copiedLink ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Primary Duplicate CTA */}
            <button
              type="button"
              disabled={!canDuplicate || duplicating}
              onClick={executeDuplicate}
              title={
                canDuplicate
                  ? "نسخ هذا الملف بكل محتوياته إلى مساحتك الخاصة"
                  : "صاحب الملف لم يفعل خيار النسخ"
              }
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                canDuplicate
                  ? "bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer shadow-xs"
                  : "bg-[var(--surface-muted)] text-[var(--text-subtle)] cursor-not-allowed"
              }`}
            >
              <Copy className="h-3.5 w-3.5" />
              <span>
                {duplicating
                  ? "جاري النسخ…"
                  : canDuplicate
                    ? "نسخ إلى مساحتي"
                    : "النسخ غير مفعل"}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Layout */}
      <div className="flex-1 max-w-6xl w-full mx-auto flex">
        {subpageTree && treeOpen && (
          <aside className="w-60 shrink-0 border-e border-[var(--border)] bg-[var(--surface)]/40 p-3 hidden md:block">
            <div className="text-[11px] font-semibold text-[var(--text-subtle)] px-2 mb-2 flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5" />
              <span>الصفحات ({data.pages.length})</span>
            </div>
            <div className="space-y-0.5">
              {(subpageTree.byParent.get("__root__") || []).map((rootP) => (
                <SubpageNode
                  key={rootP.id}
                  page={rootP}
                  byParent={subpageTree.byParent}
                  activePageId={activePage?.id}
                  onSelect={setActivePageId}
                />
              ))}
            </div>
          </aside>
        )}

        <main className="flex-1 min-w-0">
          {/* Cover Image */}
          {coverUrl && (
            <div className="w-full h-48 sm:h-56 overflow-hidden border-b border-[var(--border)] bg-[var(--surface-muted)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={coverUrl}
                alt=""
                className="w-full h-full object-cover"
                style={{
                  objectPosition: `${activePage.cover?.posX ?? 50}% ${activePage.cover?.posY ?? 50}%`,
                }}
              />
            </div>
          )}

          <article className="max-w-3xl mx-auto px-5 sm:px-10 py-8 sm:py-12">
            {/* Shared Badge */}
            <div className="flex flex-wrap items-center gap-2 mb-4 text-xs text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-muted)] px-2.5 py-0.5 font-medium">
                {data.share.targetType === "BLOCK" ? (
                  <>
                    <Layers className="h-3 w-3 text-[var(--accent)]" />
                    <span>مقطع مستقل مشترك</span>
                  </>
                ) : (
                  <>
                    <FileText className="h-3 w-3 text-[var(--accent)]" />
                    <span>صفحة نوشه مشتركة</span>
                  </>
                )}
              </span>
              {forksCount > 0 && (
                <span>· {forksCount} نسخة</span>
              )}
              {data.pages.length > 1 && (
                <span>· {data.pages.length} صفحات</span>
              )}
            </div>

            {/* Mobile Subpages Pills */}
            {subpageTree && (
              <div className="flex md:hidden items-center gap-1.5 overflow-x-auto pb-3 mb-4 border-b border-[var(--border)]">
                {data.pages.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActivePageId(p.id)}
                    className={`shrink-0 inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs cursor-pointer ${
                      activePage?.id === p.id
                        ? "bg-[var(--accent)] text-white"
                        : "bg-[var(--surface-muted)] text-[var(--text-muted)]"
                    }`}
                  >
                    <ChevronLeft className="h-3 w-3 opacity-60" />
                    <span>{p.title || "بدون عنوان"}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Page Title */}
            <div className="flex items-center gap-3 mb-6">
              {activePage?.icon && (
                <PageIcon
                  icon={activePage.icon}
                  imgClassName="h-10 w-10 rounded-lg"
                  emojiClassName="text-4xl leading-none"
                />
              )}
              <h1
                dir={activePage?.titleDirection || "rtl"}
                className="text-2xl sm:text-4xl font-bold tracking-tight text-[var(--text)] leading-tight"
              >
                {activePage?.title || data.share.title || "بدون عنوان"}
              </h1>
            </div>

            {/* Read-Only Tiptap Document + Interactive Read-Only Popups */}
            <div ref={contentContainerRef} className="relative">
              {activeDoc && (
                <NoshaEditor
                  key={activeDoc.id}
                  documentId={activeDoc.id}
                  initialDoc={activeDoc.contentJson}
                  readOnly
                />
              )}
              <ReadOnlyPopupsOverlay
                popups={data.popups || []}
                activeDocumentId={activeDoc?.id}
                containerRef={contentContainerRef}
              />
            </div>
          </article>
        </main>
      </div>

      {/* Subtle Toast */}
      {toast && (
        <div className="fixed bottom-6 start-1/2 -translate-x-1/2 z-50 rounded-xl bg-[var(--text)] text-[var(--bg)] px-4 py-2 text-xs font-medium shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
