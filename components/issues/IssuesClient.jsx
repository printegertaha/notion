"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Bug, Plus, Search, ShieldAlert } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import IssueCard from "@/components/issues/IssueCard.jsx";
import ImageLightboxDialog from "@/components/issues/ImageLightboxDialog.jsx";

function formatExpiryAr(iso, isAr = true) {
  if (!iso) return isAr ? "دائم" : "Permanent";
  try {
    return new Intl.DateTimeFormat(isAr ? "ar-EG" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function IssuesClient() {
  const router = useRouter();
  const { user, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const { status: mediaStatus } = useMediaStatus();
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState("all");
  const [searchDraft, setSearchDraft] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [lightboxState, setLightboxState] = useState({
    open: false,
    images: [],
    index: 0,
  });

  const queryKey = communityQueryKeys.issues(statusFilter, searchQuery);

  const {
    data,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useInfiniteQuery({
    queryKey,
    initialPageParam: null,
    staleTime: 30_000,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({
        status: statusFilter,
        limit: "15",
      });
      if (searchQuery) params.set("q", searchQuery);
      if (pageParam) params.set("cursor", pageParam);
      const res = await fetch(`/api/community/issues?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("ISSUES_LOAD_FAILED");
      return res.json();
    },
    getNextPageParam: (lastPage) => lastPage?.nextCursor || undefined,
  });

  const issues = useMemo(
    () => (data?.pages ? data.pages.flatMap((p) => p.items || []) : []),
    [data],
  );
  const counts = data?.pages?.[0]?.counts || { all: 0, open: 0, resolved: 0 };

  const issueRestriction =
    mediaStatus?.restrictionsByType?.ISSUE_BAN ||
    mediaStatus?.restrictionsByType?.MEDIA_READ_ONLY ||
    null;
  const canCreateIssue = mediaStatus ? mediaStatus.canCreateIssue !== false : true;

  function handleSearchSubmit(e) {
    e.preventDefault();
    setSearchQuery(searchDraft.trim());
  }

  function handleIssueCreated(newIssue) {
    if (statusFilter === "resolved") {
      setStatusFilter("all");
    }
    queryClient.invalidateQueries({ queryKey: ["community", "issues"] });
    if (newIssue) {
      queryClient.setQueryData(
        communityQueryKeys.issues(statusFilter === "resolved" ? "all" : statusFilter, searchQuery),
        (old) => {
          if (!old?.pages?.length) return old;
          const [first, ...rest] = old.pages;
          return {
            ...old,
            pages: [{ ...first, items: [newIssue, ...(first.items || [])] }, ...rest],
          };
        },
      );
    }
  }

  function handleIssueUpdated(issueId, patch) {
    queryClient.setQueryData(queryKey, (old) => {
      if (!old?.pages) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: (page.items || []).map((item) =>
            item.id === issueId ? { ...item, ...patch } : item,
          ),
        })),
      };
    });
    queryClient.invalidateQueries({ queryKey: ["community", "issues"] });
  }

  function handleIssueDeleted(issueId) {
    queryClient.setQueryData(queryKey, (old) => {
      if (!old?.pages) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: (page.items || []).filter((item) => item.id !== issueId),
        })),
      };
    });
    void refetch();
  }

  return (
    <>
      <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden min-h-[76vh]">
        {/* Header Hero Bar */}
        <div className="px-5 py-4 border-b border-[var(--border)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="h-9 w-9 rounded-xl bg-amber-500/12 text-amber-500 flex items-center justify-center shrink-0 mt-0.5">
              <Bug className="h-4 w-4" />
            </div>
            <div className="space-y-0.5 min-w-0">
              <h1 className="text-[15px] font-bold leading-snug">
                {L("مشاكل الموقع والاقتراحات", "Site Issues & Suggestions")}
              </h1>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(user && !canCreateIssue)}
            onClick={() => {
              if (!user) {
                router.push("/login?next=/community/issues/new");
                return;
              }
              if (canCreateIssue) router.push("/community/issues/new");
            }}
            className="self-start sm:self-center shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] text-white px-4 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition"
          >
            <Plus className="h-4 w-4" />
            <span>{L("الإبلاغ عن مشكلة", "Report an issue")}</span>
          </button>
        </div>

        {/* Specific Issue-Ban or Read-Only Notice */}
        {user && !canCreateIssue && (
          <div className="mx-4 sm:mx-5 mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs">
            <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-amber-700 dark:text-amber-400">
                {mediaStatus?.readOnly
                  ? L(
                      "حسابك في وضع التصفح فقط حالياً",
                      "Your account is currently in read-only mode",
                    )
                  : L(
                      "حسابك محظور حالياً من تسجيل مشاكل جديدة",
                      "Your account is currently banned from submitting new issues",
                    )}
              </p>
              {issueRestriction?.reason && (
                <p className="text-[var(--text-muted)]">
                  {L("السبب:", "Reason:")} {issueRestriction.reason}
                </p>
              )}
              <p className="text-[11px] text-[var(--text-subtle)]">
                {isAr
                  ? `ينتهي التقييد: ${formatExpiryAr(issueRestriction?.expiresAt, true)} · يمكنك تصفح المشاكل المنشورة بشكل طبيعي.`
                  : `Restriction expires: ${formatExpiryAr(issueRestriction?.expiresAt, false)} · You can still browse published issues normally.`}
              </p>
            </div>
          </div>
        )}

        {/* Filter Tabs */}
        <div className="grid grid-cols-3 border-b border-[var(--border)]">
          {[
            { key: "all", label: L("الكل", "All"), count: counts.all },
            { key: "open", label: L("لم تُحل بعد", "Open"), count: counts.open },
            { key: "resolved", label: L("تم الحل", "Resolved"), count: counts.resolved },
          ].map(({ key, label, count }) => {
            const active = statusFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`relative py-3 text-[13px] font-semibold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                  active
                    ? "text-[var(--text)]"
                    : "text-[var(--text-subtle)] hover:text-[var(--text-muted)]"
                }`}
              >
                <span>{label}</span>
                <span className="text-[11px] opacity-65 tabular-nums">({count})</span>
                {active && (
                  <span className="absolute bottom-0 inset-x-5 h-[2px] bg-[var(--text)] rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* Search Strip */}
        <form
          onSubmit={handleSearchSubmit}
          className="px-4 sm:px-5 py-3 border-b border-[var(--border)] flex items-center gap-2"
        >
          <div className="relative flex-1">
            <Search className="h-3.5 w-3.5 text-[var(--text-subtle)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchDraft}
              onChange={(e) => {
                setSearchDraft(e.target.value);
                if (!e.target.value.trim()) setSearchQuery("");
              }}
              placeholder={L(
                "ابحث في المشاكل بالعنوان أو الوصف…",
                "Search issues by title or description…",
              )}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] ps-9 pe-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl border border-[var(--border)] px-3.5 py-2 text-xs font-semibold hover:bg-[var(--surface-hover)] cursor-pointer transition"
          >
            {L("بحث", "Search")}
          </button>
        </form>

        {/* Issues Feed */}
        {isLoading && issues.length === 0 ? (
          <div className="p-5 space-y-3 animate-pulse">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="rounded-2xl border border-[var(--border)] p-4 space-y-3"
              >
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-full bg-[var(--surface-muted)]" />
                  <div className="space-y-1.5 flex-1">
                    <div className="h-3 w-28 rounded bg-[var(--surface-muted)]" />
                    <div className="h-2.5 w-20 rounded bg-[var(--surface-muted)]" />
                  </div>
                </div>
                <div className="h-4 w-2/3 rounded bg-[var(--surface-muted)]" />
                <div className="h-12 w-full rounded bg-[var(--surface-muted)]" />
              </div>
            ))}
          </div>
        ) : issues.length === 0 ? (
          <div className="p-12 text-center space-y-2.5">
            <AlertCircle className="h-8 w-8 mx-auto text-[var(--text-subtle)] opacity-60" />
            <p className="text-sm font-semibold">
              {L("لا توجد مشاكل مطابقة حالياً", "No matching issues right now")}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {statusFilter === "resolved"
                ? L(
                    "لم يتم تحديد مشاكل كـ «تم الحل» بعد.",
                    'No issues have been marked as "Resolved" yet.',
                  )
                : L(
                    "إذا واجهتك أي مشكلة في الموقع يمكنك الإبلاغ عنها مع صور توضيحية.",
                    "If you encounter any issue on the site, you can report it with screenshots.",
                  )}
            </p>
          </div>
        ) : (
          <div className="p-4 sm:p-5 space-y-3">
            {issues.map((issue) => (
              <IssueCard
                key={issue.id}
                issue={issue}
                onOpenLightbox={(imgs, idx) =>
                  setLightboxState({ open: true, images: imgs, index: idx })
                }
                onUpdated={handleIssueUpdated}
                onDeleted={handleIssueDeleted}
              />
            ))}
          </div>
        )}

        {hasNextPage && (
          <div className="pb-5 text-center">
            <button
              type="button"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
              className="rounded-xl border border-[var(--border)] px-5 py-2 text-xs font-semibold hover:bg-[var(--surface-hover)] cursor-pointer transition"
            >
              {isFetchingNextPage
                ? L("جاري التحميل…", "Loading…")
                : L("عرض المزيد من المشاكل", "Load more issues")}
            </button>
          </div>
        )}
      </div>

      <ImageLightboxDialog
        open={lightboxState.open}
        images={lightboxState.images}
        activeIndex={lightboxState.index}
        onChangeIndex={(idx) => setLightboxState((s) => ({ ...s, index: idx }))}
        onClose={() => setLightboxState((s) => ({ ...s, open: false }))}
      />
    </>
  );
}
