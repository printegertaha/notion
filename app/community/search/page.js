"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock, Search, UserPlus } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import PostCard from "@/components/community/PostCard.jsx";
import { buildAuthRedirectUrl } from "@/lib/community/pendingIntent.js";
import { CommunitySearchSkeleton } from "@/components/common/Skeleton.jsx";

export default function CommunitySearchPage() {
  const router = useRouter();
  const { user, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [users, setUsers] = useState([]);
  const [posts, setPosts] = useState([]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const tid = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const initialQ = params.get("q") || "";
      if (initialQ) setQuery(initialQ);
    }, 0);
    return () => clearTimeout(tid);
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      return undefined;
    }

    const ctrl = new AbortController();
    const tid = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/community/search?q=${encodeURIComponent(q)}`,
          { signal: ctrl.signal },
        );
        if (res.ok) {
          const json = await res.json();
          setUsers(json.users || []);
          setPosts(json.posts || []);
        }
      } catch {
        // aborted
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => {
      clearTimeout(tid);
      ctrl.abort();
    };
  }, [query]);

  async function toggleFollow(targetUser) {
    if (!user) {
      router.push(
        buildAuthRedirectUrl({ next: "/community/search", intent: "follow" }),
      );
      return;
    }
    const res = await fetch("/api/community/follow", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId: targetUser.id }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setUsers((prev) =>
        prev.map((u) =>
          u.id === targetUser.id
            ? { ...u, followStatus: json.status || null }
            : u,
        ),
      );
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h1 className="text-lg font-bold">
          {L("البحث في مجتمع نوشا", "Search Nosha Community")}
        </h1>
        <div className="relative">
          <Search className="h-4 w-4 text-[var(--text-subtle)] absolute top-1/2 -translate-y-1/2 start-3.5" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              const val = e.target.value;
              setQuery(val);
              if (!val.trim()) {
                setUsers([]);
                setPosts([]);
                setLoading(false);
              }
            }}
            placeholder={L(
              "ابحث بالاسم أو @username أو عنوان ملخص أو وسم…",
              "Search by name, @username, summary title, or tag…",
            )}
            className="w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] ps-10 pe-4 py-3 text-sm outline-none focus:border-[var(--accent)]"
          />
        </div>
      </div>

      {loading && <CommunitySearchSkeleton />}

      {!loading && query.trim() && users.length === 0 && posts.length === 0 && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--text-muted)]">
          {isAr
            ? `لا توجد نتائج مطابقة لـ «${query.trim()}»`
            : `No results found for "${query.trim()}"`}
        </div>
      )}

      {users.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-xs font-semibold text-[var(--text-muted)] px-1">
            {L("الأشخاص", "People")} ({users.length})
          </h2>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] divide-y divide-[var(--border)]">
            {users.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between gap-3 p-3.5"
              >
                <Link
                  href={`/community/u/${encodeURIComponent(u.username || u.id)}`}
                  className="flex items-center gap-3 min-w-0 flex-1"
                >
                  <CommunityAvatar user={u} size={42} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold truncate">
                        {u.name}
                      </span>
                      {u.accountPrivacy === "PRIVATE" && (
                        <Lock className="h-3 w-3 text-[var(--text-subtle)] shrink-0" />
                      )}
                    </div>
                    <div
                      dir="ltr"
                      className="inline-block text-xs text-[var(--text-subtle)] truncate max-w-full"
                    >
                      @{u.username}
                    </div>
                    {u.bio && (
                      <div className="text-xs text-[var(--text-muted)] truncate mt-0.5">
                        {u.bio}
                      </div>
                    )}
                  </div>
                </Link>

                <button
                  type="button"
                  onClick={() => toggleFollow(u)}
                  className={`shrink-0 inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    u.followStatus === "ACCEPTED"
                      ? "border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                      : u.followStatus === "PENDING"
                        ? "border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)]"
                        : "bg-[var(--accent)] text-white hover:opacity-90"
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>
                    {u.followStatus === "ACCEPTED"
                      ? L("تتابعه", "Following")
                      : u.followStatus === "PENDING"
                        ? L("بانتظار القبول", "Requested")
                        : u.accountPrivacy === "PRIVATE"
                          ? L("طلب متابعة", "Request to follow")
                          : L("متابعة", "Follow")}
                  </span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {posts.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-[var(--text-muted)] px-1">
            {L("المنشورات والملفات", "Posts & Files")} ({posts.length})
          </h2>
          {posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              onMutatePost={(id, patch) =>
                setPosts((prev) =>
                  prev.map((p) => (p.id === id ? { ...p, ...patch } : p)),
                )
              }
            />
          ))}
        </section>
      )}
    </div>
  );
}
