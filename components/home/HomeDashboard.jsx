"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Clock, FileText } from "lucide-react";
import AppShell from "@/components/shell/AppShell.jsx";
import PageIcon from "@/components/common/PageIcon.jsx";
import UserAvatar from "@/components/common/UserAvatar.jsx";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useContextMenu } from "@/components/contextMenu/ContextMenuProvider.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  formatRelativeVisitTime,
  getMenoufiaPrayerPeriod,
} from "@/lib/time/menoufiaPrayerTimes.js";
import { HomeRecentCardsSkeleton } from "@/components/common/Skeleton.jsx";

const MAX_RECENT_PAGES = 10;
let recentPagesCache = { userId: null, items: [] };

export default function HomeDashboard() {
  const { user, lang, t } = useApp();
  const { openContextMenu } = useContextMenu();
  const userId = user?.id || null;
  const hasCachedRecents = Boolean(userId && recentPagesCache.userId === userId);
  const [recentPages, setRecentPages] = useState(() =>
    hasCachedRecents ? recentPagesCache.items : [],
  );
  const [loaded, setLoaded] = useState(() => hasCachedRecents);
  const [now, setNow] = useState(() => Date.now());
  const scrollerRef = useRef(null);

  const loadRecentPages = useCallback(async () => {
    const uid = user?.id;
    if (!uid) return;
    const db = getLocalDb();
    if (!db) {
      setLoaded(true);
      return;
    }

    try {
      const [pages, recents] = await Promise.all([
        db.pages.where("userId").equals(uid).toArray(),
        db.recentPages.where("userId").equals(uid).toArray(),
      ]);

      const activeMap = new Map(
        pages.filter((p) => !p.deletedAt).map((p) => [p.id, p]),
      );

      const items = recents
        .slice()
        .sort((a, b) => b.visitedAt - a.visitedAt)
        .map((r) => {
          const page = activeMap.get(r.pageId);
          return page ? { page, visitedAt: r.visitedAt } : null;
        })
        .filter(Boolean)
        .slice(0, MAX_RECENT_PAGES);

      recentPagesCache = { userId: uid, items };
      setRecentPages(items);
    } finally {
      setLoaded(true);
    }
  }, [user?.id]);

  useEffect(() => {
    const tid = setTimeout(() => {
      void loadRecentPages();
    }, 0);
    const unsub = syncEngine.subscribe(() => {
      void loadRecentPages();
    });
    const onFocus = () => {
      setNow(Date.now());
      void loadRecentPages();
    };
    const onDataChanged = () => {
      void loadRecentPages();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("nosha:data-changed", onDataChanged);
    return () => {
      clearTimeout(tid);
      unsub();
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("nosha:data-changed", onDataChanged);
    };
  }, [loadRecentPages]);

  useEffect(() => {
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => clearInterval(interval);
  }, []);

  // Fallback scrollability affordance for browsers without scroll-driven animations
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || recentPages.length === 0) return;
    if (
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("animation-timeline", "scroll()")
    ) {
      return;
    }

    const first = scroller.firstElementChild;
    const last = scroller.lastElementChild;
    if (!first || !last) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio } of entries) {
          if (target === first) {
            scroller.classList.toggle("more-start", intersectionRatio < 1);
          }
          if (target === last) {
            scroller.classList.toggle("more-end", intersectionRatio < 1);
          }
        }
      },
      { root: scroller, threshold: 1, rootMargin: "1px" },
    );

    observer.observe(first);
    observer.observe(last);

    return () => {
      observer.disconnect();
      scroller.classList.remove("more-start", "more-end");
    };
  }, [recentPages]);

  const period = getMenoufiaPrayerPeriod(new Date(now));
  const greeting = t.home.greetings[period] || t.home.greetings.fajr;

  return (
    <AppShell hideTopbar>
      <div className="mx-auto w-full max-w-[920px] px-5 sm:px-8 pt-24 sm:pt-32 pb-16">
        <h1
          suppressHydrationWarning
          className="text-center text-2xl sm:text-[32px] font-semibold tracking-tight text-[var(--text)]"
        >
          {greeting} 
        </h1>

        <section className="mt-12 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span>{t.home.recentlyVisited}</span>
          </div>

          {!loaded && recentPages.length === 0 ? (
            <HomeRecentCardsSkeleton />
          ) : loaded && recentPages.length === 0 ? (
            <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] px-5 py-6 text-center text-sm text-[var(--text-muted)]">
              {t.home.noRecent}
            </div>
          ) : recentPages.length > 0 ? (
            <div
              ref={scrollerRef}
              className="recent-cards-scroller flex gap-3.5 pb-2"
            >
              {recentPages.map(({ page, visitedAt }) => (
                <Link
                  key={page.id}
                  href={`/page/${page.id}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openContextMenu({
                      x: e.clientX,
                      y: e.clientY,
                      type: page.parentPageId ? "subpage" : "page",
                      data: page,
                    });
                  }}
                  className="w-[144px] sm:w-[152px] h-[144px] shrink-0 rounded-[16px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] transition-colors flex flex-col overflow-hidden shadow-2xs"
                >
                  <div className="h-[44px] w-full bg-[var(--surface-muted)] shrink-0" />

                  <div className="-mt-3.5 ms-3.5 flex items-center">
                    <PageIcon
                      icon={page.icon}
                      imgClassName="h-5 w-5 rounded-[4px]"
                      emojiClassName="text-xl leading-none"
                      fallback={<FileText className="h-5 w-5 text-[var(--text-muted)]" />}
                    />
                  </div>

                  <div className="px-3.5 pt-2 text-[13px] font-medium leading-snug line-clamp-2 text-[var(--text)]">
                    {page.title || t.page.untitled}
                  </div>

                  <div className="mt-auto px-3.5 pb-3 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <UserAvatar
                      user={user}
                      sizeClass="h-4 w-4"
                      textClass="text-[9px]"
                    />
                    <span suppressHydrationWarning className="truncate">
                      {formatRelativeVisitTime(visitedAt, lang, now)}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}
