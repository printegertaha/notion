"use client";

import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, ExternalLink, FileText } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import PostCard from "@/components/community/PostCard.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";

export default function CommunityBookmarksPage() {
  const { user, authReady } = useApp();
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
        <p className="text-sm font-semibold">سجّل دخولك لعرض محفوظاتك</p>
        <Link
          href="/login?next=/community/bookmarks"
          className="inline-block rounded-xl bg-[var(--accent)] text-white px-4 py-2 text-xs font-semibold"
        >
          تسجيل الدخول
        </Link>
      </div>
    );
  }

  const items = data?.items || [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">المحفوظات</h1>
        <span className="text-xs text-[var(--text-muted)]">
          {items.length} عنصر محفوظ
        </span>
      </div>

      {isLoading ? (
        <div className="text-xs text-[var(--text-muted)] text-center py-8">
          جاري تحميل المحفوظات…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center space-y-2">
          <Bookmark className="h-7 w-7 mx-auto text-[var(--text-subtle)]" />
          <p className="text-sm font-semibold">لا توجد عناصر محفوظة بعد</p>
          <p className="text-xs text-[var(--text-muted)]">
            اضغط على أيقونة الحفظ في أي ملخص أو بوست للرجوع إليه وقت المذاكرة.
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
                      بواسطة {item.shareLink.owner?.name}
                    </div>
                  </div>
                </div>
                <Link
                  href={`/s/${item.shareLink.token}?from=${encodeURIComponent("/community/bookmarks")}`}
                  className="shrink-0 inline-flex items-center gap-1 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>فتح</span>
                </Link>
              </div>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}
