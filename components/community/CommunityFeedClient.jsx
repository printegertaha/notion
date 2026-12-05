"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useMediaStatus } from "@/components/community/MediaStatusContext.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import {
  getCommunitySnapshot,
  setCommunitySnapshot,
} from "@/lib/local/communityCache.js";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import CreatePostModal from "@/components/community/CreatePostModal.jsx";
import PostCard from "@/components/community/PostCard.jsx";

function FeedSkeleton() {
  return (
    <div className="divide-y divide-[var(--border)]">
      {[1, 2, 3].map((i) => (
        <div key={i} className="p-5 space-y-3 animate-pulse">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-[var(--surface-muted)]" />
            <div className="space-y-1.5 flex-1">
              <div className="h-3 w-32 rounded bg-[var(--surface-muted)]" />
              <div className="h-2.5 w-20 rounded bg-[var(--surface-muted)]" />
            </div>
          </div>
          <div className="h-3.5 w-5/6 rounded bg-[var(--surface-muted)]" />
          <div className="h-24 w-full rounded-xl bg-[var(--surface-muted)]" />
        </div>
      ))}
    </div>
  );
}

/**
 * Threads.com-style Main Community Feed inside the single elevated Threads column.
 */
export default function CommunityFeedClient() {
  const { user } = useApp();
  const { status: mediaStatus } = useMediaStatus();
  const queryClient = useQueryClient();
  const canPost = mediaStatus ? mediaStatus.canPost !== false : true;
  const [sort, setSort] = useState("latest");
  const [composerOpen, setComposerOpen] = useState(false);
  const [cachedFirstPage, setCachedFirstPage] = useState(null);
  const sentinelRef = useRef(null);

  const cacheKey = `feed:${sort}`;

  useEffect(() => {
    let active = true;
    getCommunitySnapshot(cacheKey, 15 * 60 * 1000).then((snap) => {
      if (active) setCachedFirstPage(snap);
    });
    return () => {
      active = false;
    };
  }, [cacheKey]);

  const queryKey = communityQueryKeys.feed(sort);

  const {
    data,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey,
    initialPageParam: null,
    staleTime: 45_000,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ sort, limit: "15" });
      if (pageParam) params.set("cursor", pageParam);
      const res = await fetch(`/api/community/feed?${params.toString()}`);
      if (!res.ok) throw new Error("FEED_LOAD_FAILED");
      const json = await res.json();
      if (!pageParam) {
        void setCommunitySnapshot(cacheKey, json);
      }
      return json;
    },
    getNextPageParam: (lastPage) => lastPage?.nextCursor || undefined,
  });

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasNextPage) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin: "320px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  const posts = useMemo(() => {
    if (data?.pages?.length) {
      return data.pages.flatMap((p) => p.items || []);
    }
    return cachedFirstPage?.items || [];
  }, [cachedFirstPage, data]);

  function handleMutatePost(postId, patch) {
    queryClient.setQueryData(queryKey, (old) => {
      if (!old?.pages) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: (page.items || []).map((item) =>
            item.id === postId ? { ...item, ...patch } : item,
          ),
        })),
      };
    });
  }

  function handleDeletePost(postId) {
    queryClient.setQueryData(queryKey, (old) => {
      if (!old?.pages) return old;
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: (page.items || []).filter((item) => item.id !== postId),
        })),
      };
    });
  }

  return (
    <>
      <div className="sm:rounded-[28px] sm:border border-[var(--border)] bg-[var(--surface)] overflow-hidden min-h-[76vh]">
        {/* Threads Underline Sort Tabs */}
        <div className="grid grid-cols-3 border-b border-[var(--border)]">
          {[
            { key: "latest", label: "الأحدث" },
            { key: "top", label: "الأعلى تقييمًا" },
            { key: "following", label: "المتابَعون" },
          ].map(({ key, label }) => {
            const active = sort === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSort(key)}
                className={`relative py-3.5 text-[13.5px] font-semibold transition cursor-pointer ${
                  active
                    ? "text-[var(--text)]"
                    : "text-[var(--text-subtle)] hover:text-[var(--text-muted)]"
                }`}
              >
                <span>{label}</span>
                {active && (
                  <span className="absolute bottom-0 inset-x-6 h-[2px] bg-[var(--text)] rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        {/* Threads Quick Compose Strip ("ما الجديد؟") */}
        {user && canPost ? (
          <div
            onClick={() => setComposerOpen(true)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && setComposerOpen(true)}
            className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--surface-hover)]/40 transition"
          >
            <div className="flex items-center gap-3 min-w-0">
              <CommunityAvatar user={user} size={36} />
              <span className="text-sm text-[var(--text-subtle)] truncate">
                شارك ملخصاً من نوشه أو فكرة جديدة…
              </span>
            </div>
            <span className="shrink-0 rounded-xl border border-[var(--border)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text)]">
              نشر
            </span>
          </div>
        ) : user && !canPost && !mediaStatus?.readOnly ? (
          <div className="px-5 py-3 border-b border-[var(--border)] bg-amber-500/8 text-xs text-amber-700 dark:text-amber-400">
            حسابك محظور مؤقتاً من رفع بوستات جديدة في المجتمع. يمكنك التصفح بشكل طبيعي.
          </div>
        ) : null}

        {/* Feed Body */}
        {isLoading && posts.length === 0 ? (
          <FeedSkeleton />
        ) : sort === "following" && !user ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-semibold">سجّل دخولك لمتابعة أصدقائك</p>
            <p className="text-xs text-[var(--text-muted)]">
              عند متابعة أي شخص، ستظهر هنا كل ملفاته وبوستاته الجديدة فور نشرها.
            </p>
            <Link
              href="/login?next=/community"
              className="inline-block rounded-xl bg-[var(--text)] text-[var(--bg)] px-4 py-2 text-xs font-semibold"
            >
              تسجيل الدخول
            </Link>
          </div>
        ) : posts.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <p className="text-sm font-semibold">
              {sort === "following"
                ? "لا توجد منشورات من المتابَعين بعد"
                : "لا توجد منشورات عامة بعد"}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {sort === "following"
                ? "ابحث عن أصدقائك وتابعهم لتصلك ملخصاتهم الجديدة هنا."
                : "كن أول من يشارك ملخصاً أو نصيحة مذاكرة مع مجتمع نوشه!"}
            </p>
          </div>
        ) : (
          <div className="p-4 sm:p-5 space-y-3">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                onMutatePost={handleMutatePost}
                onDeletePost={handleDeletePost}
              />
            ))}
          </div>
        )}

        <div ref={sentinelRef} className="py-4 text-center">
          {isFetchingNextPage && (
            <span className="text-xs text-[var(--text-muted)]">
              جاري تحميل المزيد…
            </span>
          )}
        </div>
      </div>

      <CreatePostModal open={composerOpen} onClose={() => setComposerOpen(false)} />
    </>
  );
}
