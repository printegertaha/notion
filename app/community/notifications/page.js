"use client";

import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Check, CheckCheck, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { formatRelativeTimeAr } from "@/components/community/timeAgoAr.js";

function renderNotificationText(n) {
  const actor = n.actor?.name || "أحد المستخدمين";
  const meta = n.metadata || {};
  switch (n.type) {
    case "NEW_POST":
      return `${actor} نشر ملفاً جديداً: «${meta.postTitle || "ملخص جديد"}»`;
    case "NEW_MESSAGE":
      return meta.shareTitle
        ? `${actor} أرسل لك ملفاً: «${meta.shareTitle}»`
        : `${actor} أرسل لك رسالة: ${meta.preview || ""}`;
    case "NEW_FOLLOW":
      return `بدأ ${actor} بمتابعتك`;
    case "FOLLOW_REQUEST":
      return `${actor} يطلب متابعة حسابك`;
    case "FOLLOW_ACCEPTED":
      return `قبل ${actor} طلب متابعتك`;
    case "NEW_RATING":
      return `قيّم ${actor} «${meta.title || "ملفك"}» بـ ${meta.stars || 5} نجوم`;
    case "NEW_FORK":
      return `نسخ ${actor} «${meta.sourceTitle || "ملفك"}» إلى مساحته`;
    default:
      return `إشعار جديد من ${actor}`;
  }
}

function resolveNotificationHref(n) {
  const meta = n.metadata || {};
  if (n.type === "NEW_MESSAGE") return `/community/messages?c=${encodeURIComponent(n.entityId || "")}`;
  if (meta.shareToken) return `/s/${meta.shareToken}`;
  if (n.actor?.username) return `/community/u/${encodeURIComponent(n.actor.username)}`;
  return "/community";
}

export default function CommunityNotificationsPage() {
  const { user, authReady } = useApp();
  const queryClient = useQueryClient();

  const { data, isLoading, refetch } = useQuery({
    queryKey: communityQueryKeys.notifications(),
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const res = await fetch("/api/community/notifications?limit=40", {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("FAILED");
      return res.json();
    },
  });

  if (authReady && !user) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center space-y-3">
        <Bell className="h-7 w-7 mx-auto text-[var(--text-muted)]" />
        <p className="text-sm font-semibold">سجّل دخولك لعرض إشعاراتك</p>
        <Link
          href="/login?next=/community/notifications"
          className="inline-block rounded-xl bg-[var(--accent)] text-white px-4 py-2 text-xs font-semibold"
        >
          تسجيل الدخول
        </Link>
      </div>
    );
  }

  const items = data?.items || [];

  async function markAllRead() {
    await fetch("/api/community/notifications/read", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAll: true }),
    });
    await Promise.all([
      refetch(),
      queryClient.invalidateQueries({ queryKey: communityQueryKeys.unreadSummary() }),
    ]);
  }

  async function handleFollowDecision(followId, action) {
    if (!followId) return;
    const res = await fetch(`/api/community/follow/${encodeURIComponent(followId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (res.ok) {
      await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: communityQueryKeys.unreadSummary() }),
      ]);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-bold">الإشعارات</h1>
        {items.some((i) => !i.isRead) && (
          <button
            type="button"
            onClick={markAllRead}
            className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span>تحديد الكل كمقروء</span>
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="text-xs text-[var(--text-muted)] text-center py-8">
          جاري تحميل الإشعارات…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center space-y-2">
          <Bell className="h-7 w-7 mx-auto text-[var(--text-subtle)]" />
          <p className="text-sm font-semibold">لا توجد إشعارات بعد</p>
        </div>
      ) : (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] divide-y divide-[var(--border)] overflow-hidden">
          {items.map((n) => (
            <div
              key={n.id}
              className={`p-3.5 flex items-start gap-3 transition ${
                n.isRead ? "" : "bg-[var(--accent-soft)]/30"
              }`}
            >
              <CommunityAvatar user={n.actor} size={36} />
              <div className="flex-1 min-w-0 space-y-1">
                <Link
                  href={resolveNotificationHref(n)}
                  className="text-sm text-[var(--text)] hover:underline block leading-snug"
                >
                  {renderNotificationText(n)}
                </Link>
                <div className="text-[11px] text-[var(--text-subtle)]">
                  {formatRelativeTimeAr(n.createdAt)}
                </div>

                {n.type === "FOLLOW_REQUEST" && !n.isRead && n.entityId && (
                  <div className="flex items-center gap-2 pt-1.5">
                    <button
                      type="button"
                      onClick={() => handleFollowDecision(n.entityId, "ACCEPT")}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] text-white px-3 py-1 text-xs font-medium hover:opacity-90 cursor-pointer"
                    >
                      <Check className="h-3 w-3" />
                      <span>قبول</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleFollowDecision(n.entityId, "REJECT")}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      <span>رفض</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
