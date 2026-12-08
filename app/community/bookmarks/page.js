"use client";

import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, ExternalLink, FileText } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import PostCard from "@/components/community/PostCard.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import {
  PostCardSkeleton,
  SkeletonRegion,
  SkeletonText,
} from "@/components/common/Skeleton.jsx";

export default function CommunityBookmarksPage() {
  const { user, authReady, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: communityQueryKeys.bookmarks(),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const res = await fetch("/api/community/bookmarks", { cache: "no-store" });
      if (!res.ok) throw new Error("FAILED");
      return res.json();
    },
  });

  if (authReady && !user) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center space-y-3">
        <Bookmark className="h-7 w-7 mx-auto text-[var(--text-muted)]" />
        <p className="text-sm font-semibold">{L("سجّل دخولك لعرض محفوظاتك", "Sign in to view your bookmarks")}</p>
        <Link
          href="/login?next=/community/bookmarks"
          className="inline-block rounded-xl bg-[var(--accent)] text-white px-4 py-2 text-xs font-semibold"
        >
          {L("تسجيل الدخول", "Sign in")}
        </Link>
      </div>
    );
  }

  const items = data?.items || [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">{L("المحفوظات", "Bookmarks")}</h1>
        {!authReady || isLoading ? (
          <SkeletonText inline className="text-xs" width="5.5rem" />
        ) : (
          <span className="text-xs text-[var(--text-muted)]">
            {isAr
              ? `${items.length} عنصر محفوظ`
              : `${items.length} ${items.length === 1 ? "saved item" : "saved items"}`}
          </span>
        )}
      </div>

      {!authReady || isLoading ? (
        <SkeletonRegion className="space-y-3">
          <PostCardSkeleton withCover />
          <PostCardSkeleton compact />
          <PostCardSkeleton compact />
        </SkeletonRegion>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center space-y-2">
          <Bookmark className="h-7 w-7 mx-auto text-[var(--text-subtle)]" />
          <p className="text-sm font-semibold">{L("لا توجد عناصر محفوظة بعد", "No bookmarks yet")}</p>
          <p className="text-xs text-[var(--text-muted)]">
            {L(
              "اضغط على أيقونة الحفظ في أي ملخص أو بوست للرجوع إليه وقت المذاكرة.",
              "Click the bookmark icon on any summary or post to save it for later study.",
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) =>
            item.kind === "POST" && item.post ? (
              <PostCard
                key={item.bookmarkId}
                post={item.post}
                onMutatePost={(postId, patch) => {
                  if (patch.isBookmarked === false) {
                    queryClient.setQueryData(communityQueryKeys.bookmarks(), (old) => ({
                      items: (old?.items || []).filter(
                        (x) => x.post?.id !== postId,
                      ),
                    }));
                  }
                }}
              />
            ) : item.shareLink ? (
              <div
                key={item.bookmarkId}
                className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CommunityAvatar user={item.shareLink.owner} size={36} />
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate flex items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                      <span className="truncate">{item.shareLink.title}</span>
                    </div>
                    <div className="text-xs text-[var(--text-muted)]">
                      {L("بواسطة", "By")} {item.shareLink.owner?.name}
                    </div>
                  </div>
                </div>
                <Link
                  href={`/s/${item.shareLink.token}?from=${encodeURIComponent("/community/bookmarks")}`}
                  className="shrink-0 inline-flex items-center gap-1 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>{L("فتح", "Open")}</span>
                </Link>
              </div>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}
