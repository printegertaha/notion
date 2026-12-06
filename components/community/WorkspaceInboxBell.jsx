"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Check,
  Copy,
  ExternalLink,
  Mail,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useSmartUnreadPolling } from "@/hooks/useSmartUnreadPolling.js";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import CommunityAvatar from "@/components/community/CommunityAvatar.jsx";
import { formatRelativeTimeAr } from "@/components/community/timeAgoAr.js";
import {
  renderNotificationText,
  resolveNotificationHref,
} from "@/lib/community/notificationsFormat.js";
import { importDuplicatedBundleToDexie } from "@/lib/local/shareImport.js";

/**
 * Compact Shared-Link Inbox & Notifications Bell for the calm Study Workspace.
 * Uses 90-second smart polling (zero WebSockets) and opens a clean popover
 * for received shared links/messages + notifications without pulling any
 * social feed into the study environment.
 */
export default function WorkspaceInboxBell() {
  const router = useRouter();
  const { user, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("shared"); // "shared" | "notifs"
  const [loading, setLoading] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [duplicatingToken, setDuplicatingToken] = useState(null);
  const triggerRef = useRef(null);
  const [pos, setPos] = useState({ top: 48, left: 16 });

  const { data: unread } = useSmartUnreadPolling({
    enabled: Boolean(user?.id),
    mode: "workspace",
  });

  const totalUnread = Number(unread?.totalUnread || 0);

  async function loadPopoverData() {
    setLoading(true);
    try {
      const [convRes, notifRes] = await Promise.all([
        fetch("/api/community/messages", { cache: "no-store" }),
        fetch("/api/community/notifications?limit=20", { cache: "no-store" }),
      ]);
      if (convRes.ok) {
        const j = await convRes.json();
        setConversations(j.conversations || []);
      }
      if (notifRes.ok) {
        const j = await notifRes.json();
        setNotifications(j.items || []);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  function toggleOpen() {
    if (!open) {
      if (triggerRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        const width = 340;
        const left = Math.min(
          Math.max(12, rect.left),
          Math.max(12, window.innerWidth - width - 12),
        );
        setPos({ top: rect.bottom + 6, left });
      }
      void loadPopoverData();
    }
    setOpen((v) => !v);
  }

  async function handleFollowDecision(followId, action) {
    const res = await fetch(`/api/community/follow/${encodeURIComponent(followId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (res.ok) {
      await loadPopoverData();
      queryClient.invalidateQueries({ queryKey: communityQueryKeys.unreadSummary() });
    }
  }

  async function handleDuplicate(token) {
    if (!token || !user?.id || duplicatingToken) return;
    setDuplicatingToken(token);
    try {
      const res = await fetch(`/api/share/${encodeURIComponent(token)}/duplicate`, {
        method: "POST",
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.clonedRootPageId) {
        await importDuplicatedBundleToDexie(user.id, json);
        setOpen(false);
        router.push(`/page/${json.clonedRootPageId}`);
      }
    } finally {
      setDuplicatingToken(null);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        aria-label={L("صندوق الروابط والإشعارات", "Links & Notifications Inbox")}
        title={L("صندوق الروابط والإشعارات", "Links & Notifications Inbox")}
        className="relative h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors shrink-0"
      >
        <Bell className="h-4 w-4" />
        {totalUnread > 0 && (
          <span
            aria-label={L(
              `${totalUnread} إشعار غير مقروء`,
              `${totalUnread} unread notification${totalUnread === 1 ? "" : "s"}`,
            )}
            className="absolute top-1 end-1 h-2 w-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--sidebar-bg,var(--surface))]"
          />
        )}
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[140]"
          >
            <div
              dir={isAr ? "rtl" : "ltr"}
              onClick={(e) => e.stopPropagation()}
              style={{ top: `${pos.top}px`, left: `${pos.left}px` }}
              className="fixed w-[340px] max-w-[calc(100vw-24px)] rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl overflow-hidden flex flex-col max-h-[70vh]"
            >
              {/* Header */}
              <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between">
                <span className="text-xs font-bold">
                  {L("صندوق الروابط والإشعارات", "Links & Notifications")}
                </span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={L("إغلاق", "Close")}
                  className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* 2 Tabs */}
              <div className="grid grid-cols-2 gap-1 p-1.5 border-b border-[var(--border)] bg-[var(--bg)]">
                <button
                  type="button"
                  onClick={() => setTab("shared")}
                  className={`rounded-lg py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                    tab === "shared"
                      ? "bg-[var(--surface)] text-[var(--accent)] shadow-2xs"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {L("الروابط والرسائل", "Links & Messages")}
                </button>
                <button
                  type="button"
                  onClick={() => setTab("notifs")}
                  className={`rounded-lg py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                    tab === "notifs"
                      ? "bg-[var(--surface)] text-[var(--accent)] shadow-2xs"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {L("إشعارات المجتمع", "Community Activity")}
                </button>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto divide-y divide-[var(--border)]">
                {loading ? (
                  <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                    {L("جاري التحديث…", "Updating…")}
                  </div>
                ) : tab === "shared" ? (
                  conversations.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[var(--text-muted)] space-y-1.5">
                      <Mail className="h-6 w-6 mx-auto text-[var(--text-subtle)]" />
                      <p>
                        {L(
                          "لا توجد روابط أو رسائل واردة حالياً.",
                          "No incoming links or messages right now.",
                        )}
                      </p>
                    </div>
                  ) : (
                    conversations.slice(0, 8).map((c) => (
                      <div key={c.id} className="p-3 space-y-2 hover:bg-[var(--surface-hover)]/40">
                        <div className="flex items-center gap-2">
                          <CommunityAvatar user={c.peer} size={28} />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate">
                              {c.peer?.name}
                            </div>
                            <div className="text-[10px] text-[var(--text-subtle)]">
                              {formatRelativeTimeAr(c.lastMessageAt, lang)}
                            </div>
                          </div>
                          {c.unreadCount > 0 && (
                            <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                          )}
                        </div>

                        {c.lastMessage?.shareCard ? (
                          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5 space-y-1.5">
                            <div className="text-xs font-bold truncate">
                              📎 {c.lastMessage.shareCard.title}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Link
                                href={`/s/${c.lastMessage.shareCard.token}?from=${encodeURIComponent(`/community/messages?c=${c.id}`)}`}
                                onClick={() => setOpen(false)}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-[10px] font-medium hover:bg-[var(--surface-hover)]"
                              >
                                <ExternalLink className="h-2.5 w-2.5" />
                                <span>{L("معاينة", "Preview")}</span>
                              </Link>
                              {c.lastMessage.shareCard.allowDuplicate && (
                                <button
                                  type="button"
                                  disabled={duplicatingToken === c.lastMessage.shareCard.token}
                                  onClick={() => handleDuplicate(c.lastMessage.shareCard.token)}
                                  className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] text-white px-2 py-1 text-[10px] font-medium cursor-pointer"
                                >
                                  <Copy className="h-2.5 w-2.5" />
                                  <span>
                                    {duplicatingToken === c.lastMessage.shareCard.token
                                      ? "…"
                                      : L("نسخ لمساحتي", "Duplicate")}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <Link
                            href={`/community/messages?c=${encodeURIComponent(c.id)}`}
                            onClick={() => setOpen(false)}
                            className="block text-xs text-[var(--text-muted)] truncate hover:text-[var(--text)]"
                          >
                            {c.lastMessage?.body || L("عرض المحادثة", "View conversation")}
                          </Link>
                        )}
                      </div>
                    ))
                  )
                ) : notifications.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                    {L("لا توجد إشعارات جديدة.", "No new notifications.")}
                  </div>
                ) : (
                  notifications.slice(0, 10).map((n) => (
                    <div
                      key={n.id}
                      className={`p-3 space-y-1.5 text-xs ${
                        n.isRead ? "" : "bg-[var(--accent-soft)]/25"
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <CommunityAvatar user={n.actor} size={26} />
                        <div className="min-w-0 flex-1">
                          <Link
                            href={resolveNotificationHref(n)}
                            onClick={() => setOpen(false)}
                            className="leading-snug block hover:underline text-[var(--text)]"
                          >
                            {renderNotificationText(n, lang)}
                          </Link>
                          <div className="text-[10px] text-[var(--text-subtle)] mt-0.5">
                            {formatRelativeTimeAr(n.createdAt, lang)}
                          </div>
                        </div>
                      </div>

                      {n.type === "FOLLOW_REQUEST" && !n.isRead && n.entityId && (
                        <div className="flex items-center gap-1.5 ps-8">
                          <button
                            type="button"
                            onClick={() => handleFollowDecision(n.entityId, "ACCEPT")}
                            className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] text-white px-2.5 py-1 text-[10px] font-medium cursor-pointer"
                          >
                            <Check className="h-3 w-3" />
                            <span>{L("قبول", "Accept")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFollowDecision(n.entityId, "REJECT")}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[10px] text-[var(--text-muted)] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                            <span>{L("رفض", "Decline")}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Footer */}
              <div className="px-3.5 py-2 border-t border-[var(--border)] bg-[var(--bg)]/60 flex items-center justify-between text-[11px]">
                <Link
                  href="/community/messages"
                  onClick={() => setOpen(false)}
                  className="text-[var(--accent)] font-medium hover:underline"
                >
                  {L("فتح كل الرسائل", "View all messages")}
                </Link>
                <Link
                  href="/community/notifications"
                  onClick={() => setOpen(false)}
                  className="text-[var(--text-muted)] hover:text-[var(--text)] hover:underline"
                >
                  {L("كل الإشعارات", "All notifications")}
                </Link>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
