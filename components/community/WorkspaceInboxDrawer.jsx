"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  AtSign,
  Bell,
  Check,
  CheckCheck,
  CircleDot,
  Copy,
  ExternalLink,
  FileText,
  Flag,
  Inbox,
  Link2,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Pin,
  PinOff,
  RefreshCw,
  Reply,
  Send,
  Settings,
  Star,
  Trash2,
  UserCheck,
  UserPlus,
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
import { InboxPopoverSkeleton } from "@/components/common/Skeleton.jsx";

export const WORKSPACE_INBOX_DRAWER_ID = "nosha-workspace-inbox-drawer";

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function getNotificationBadgeMeta(type) {
  switch (type) {
    case "NEW_MESSAGE":
      return { Icon: MessageCircle, cls: "bg-sky-500 text-white" };
    case "FOLLOW_REQUEST":
      return { Icon: UserPlus, cls: "bg-violet-500 text-white" };
    case "NEW_FOLLOW":
    case "FOLLOW_ACCEPTED":
      return { Icon: UserCheck, cls: "bg-emerald-500 text-white" };
    case "NEW_RATING":
      return { Icon: Star, cls: "bg-amber-500 text-white" };
    case "NEW_FORK":
      return { Icon: Copy, cls: "bg-cyan-500 text-white" };
    case "COMMENT_REPLY":
      return { Icon: Reply, cls: "bg-indigo-500 text-white" };
    case "COMMENT_MENTION":
      return { Icon: AtSign, cls: "bg-blue-500 text-white" };
    case "CONTENT_REPORT":
      return { Icon: Flag, cls: "bg-rose-500 text-white" };
    case "NEW_POST":
    default:
      return { Icon: FileText, cls: "bg-[var(--accent)] text-white" };
  }
}

function SkeletonRows({ tab = "shared" }) {
  return <InboxPopoverSkeleton tab={tab} count={4} />;
}

/**
 * Slide-out Links & Notifications Drawer:
 * - Emerges from underneath the Sidebar so it sits flush beside it on desktop
 * - Renders in the browser Top Layer (popover="manual" with fixed z-[210] fallback)
 *   so it overlays above all editors, sticky headers, toolbars, and floating popups
 * - Includes double-checkmark Mark All as Read plus full per-item & bulk action controls
 */
export default function WorkspaceInboxDrawer() {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const titleId = useId();
  const {
    user,
    lang,
    sidebarOpen,
    searchOpen,
    importExportOpen,
    inboxOpen,
    setInboxOpen,
  } = useApp();

  const isAr = lang === "ar";
  const L = useCallback((ar, en) => (isAr ? ar : en), [isAr]);

  const portalReady = useSyncExternalStore(
    emptySubscribe,
    getClientSnapshot,
    getServerSnapshot,
  );
  const [visualState, setVisualState] = useState("closed"); // "closed" | "open" | "closing"
  const [tab, setTab] = useState("shared"); // "shared" | "notifs"
  const [msgFilter, setMsgFilter] = useState("all"); // "all" | "unread" | "links" | "archived"
  const [notifFilter, setNotifFilter] = useState("all"); // "all" | "unread" | "requests"

  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [busyIds, setBusyIds] = useState({});
  const [duplicatingToken, setDuplicatingToken] = useState(null);
  const [copiedToken, setCopiedToken] = useState(null);
  const [replyConvId, setReplyConvId] = useState(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replySending, setReplySending] = useState(false);
  const [replyError, setReplyError] = useState("");
  const [confirmDeleteConvId, setConfirmDeleteConvId] = useState(null);
  const [feedback, setFeedback] = useState("");

  const layerRef = useRef(null);
  const panelRef = useRef(null);
  const moreMenuRef = useRef(null);
  const closeSeqRef = useRef(0);
  const visualStateRef = useRef("closed");
  const feedbackTimerRef = useRef(null);
  const copyTimerRef = useRef(null);
  const prevPathRef = useRef(pathname);

  const updateVisualState = useCallback((next) => {
    visualStateRef.current = next;
    setVisualState(next);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const showFeedback = useCallback((text) => {
    setFeedback(text);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setFeedback("");
      feedbackTimerRef.current = null;
    }, 2400);
  }, []);

  const closeDrawer = useCallback(
    ({ restoreFocus = false } = {}) => {
      setMoreMenuOpen(false);
      setReplyConvId(null);
      setReplyDraft("");
      setReplyError("");
      setConfirmDeleteConvId(null);
      setInboxOpen(false);
      if (restoreFocus && typeof document !== "undefined") {
        requestAnimationFrame(() => {
          const trigger = document.querySelector('[data-inbox-trigger="true"]');
          if (trigger && typeof trigger.focus === "function") {
            trigger.focus();
          }
        });
      }
    },
    [setInboxOpen],
  );

  // Close drawer automatically on route changes or when modal overlays open
  useEffect(() => {
    if (prevPathRef.current !== pathname) {
      prevPathRef.current = pathname;
      if (inboxOpen) {
        const tid = setTimeout(() => closeDrawer(), 0);
        return () => clearTimeout(tid);
      }
    }
    return undefined;
  }, [closeDrawer, inboxOpen, pathname]);

  useEffect(() => {
    if ((searchOpen || importExportOpen) && inboxOpen) {
      const tid = setTimeout(() => closeDrawer(), 0);
      return () => clearTimeout(tid);
    }
    return undefined;
  }, [closeDrawer, importExportOpen, inboxOpen, searchOpen]);

  // Manage Top-Layer Popover promotion & smooth slide-in / slide-out animation
  useEffect(() => {
    if (!portalReady) return undefined;
    const seq = ++closeSeqRef.current;

    if (inboxOpen) {
      let raf1 = 0;
      let raf2 = 0;

      raf1 = requestAnimationFrame(() => {
        if (closeSeqRef.current !== seq) return;
        const layer = layerRef.current;
        if (layer) {
          const supportsPopover =
            typeof HTMLElement !== "undefined" &&
            Object.hasOwn(HTMLElement.prototype, "popover") &&
            typeof layer.showPopover === "function";

          if (supportsPopover) {
            try {
              if (!layer.matches(":popover-open")) {
                layer.showPopover();
              }
            } catch {
              // ignore if already promoted
            }
          } else {
            layer.setAttribute("data-fallback-open", "true");
          }
        }

        raf2 = requestAnimationFrame(() => {
          if (closeSeqRef.current !== seq) return;
          updateVisualState("open");
          panelRef.current?.focus({ preventScroll: true });
        });
      });

      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    if (visualStateRef.current === "closed") return undefined;

    const rafClose = requestAnimationFrame(() => {
      if (closeSeqRef.current !== seq) return;
      updateVisualState("closing");
    });

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const waitMs = reducedMotion ? 115 : 260;

    let finished = false;
    const finishClose = () => {
      if (finished || closeSeqRef.current !== seq) return;
      finished = true;
      const layer = layerRef.current;
      if (layer) {
        layer.removeAttribute("data-fallback-open");
        if (typeof layer.hidePopover === "function") {
          try {
            if (layer.matches(":popover-open")) {
              layer.hidePopover();
            }
          } catch {
            // ignore
          }
        }
      }
      updateVisualState("closed");
    };

    const timer = setTimeout(finishClose, waitMs);

    return () => {
      cancelAnimationFrame(rafClose);
      clearTimeout(timer);
    };
  }, [inboxOpen, portalReady, updateVisualState]);

  // Escape key & outside click (keeps sidebar Bell toggle & collapse button working cleanly)
  useEffect(() => {
    if (!inboxOpen) return undefined;

    const onKeyDown = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (moreMenuOpen) {
        setMoreMenuOpen(false);
        return;
      }
      if (confirmDeleteConvId) {
        setConfirmDeleteConvId(null);
        return;
      }
      if (replyConvId) {
        setReplyConvId(null);
        setReplyDraft("");
        setReplyError("");
        return;
      }
      closeDrawer({ restoreFocus: true });
    };

    const onPointerDown = (e) => {
      const target = e.target;
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
      if (layerRef.current?.contains(target)) return;
      if (target?.closest?.('[data-inbox-trigger="true"]')) return;
      if (target?.closest?.('[data-sidebar-toggle="true"]')) return;
      closeDrawer();
    };

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [closeDrawer, confirmDeleteConvId, inboxOpen, moreMenuOpen, replyConvId]);

  const { data: unread } = useSmartUnreadPolling({
    enabled: Boolean(user?.id),
    mode: "workspace",
  });

  const {
    data: convData,
    isLoading: convsLoading,
    isFetching: convsFetching,
    refetch: refetchConvs,
  } = useQuery({
    queryKey: communityQueryKeys.conversations(),
    enabled: Boolean(user?.id && inboxOpen),
    staleTime: 15_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const res = await fetch("/api/community/messages", { cache: "no-store" });
      if (res.status === 403) return { conversations: [], blocked: true };
      if (!res.ok) return { conversations: [] };
      return res.json();
    },
  });

  const {
    data: notifData,
    isLoading: notifsLoading,
    isFetching: notifsFetching,
    refetch: refetchNotifs,
  } = useQuery({
    queryKey: communityQueryKeys.notifications(),
    enabled: Boolean(user?.id && inboxOpen),
    staleTime: 15_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const res = await fetch("/api/community/notifications?limit=35", {
        cache: "no-store",
      });
      if (res.status === 403) return { items: [], blocked: true };
      if (!res.ok) return { items: [] };
      return res.json();
    },
  });

  const conversations = useMemo(
    () => (Array.isArray(convData?.conversations) ? convData.conversations : []),
    [convData],
  );
  const notifications = useMemo(
    () => (Array.isArray(notifData?.items) ? notifData.items : []),
    [notifData],
  );
  const isMediaBlocked = Boolean(
    unread?.mediaBanned || convData?.blocked || notifData?.blocked,
  );

  const activeConversations = useMemo(
    () => conversations.filter((c) => !c.isArchived),
    [conversations],
  );
  const archivedConversations = useMemo(
    () => conversations.filter((c) => c.isArchived),
    [conversations],
  );

  const unreadMessagesCount = useMemo(() => {
    if (convData?.conversations) {
      return activeConversations.reduce((acc, c) => acc + (c.unreadCount || 0), 0);
    }
    return Number(unread?.unreadMessages || 0);
  }, [activeConversations, convData?.conversations, unread?.unreadMessages]);

  const unreadConvsCount = useMemo(
    () => activeConversations.filter((c) => (c.unreadCount || 0) > 0).length,
    [activeConversations],
  );

  const sharedLinksCount = useMemo(
    () => activeConversations.filter((c) => Boolean(c.lastMessage?.shareCard)).length,
    [activeConversations],
  );

  const unreadNotifsCount = useMemo(() => {
    if (notifData?.items) {
      return notifications.filter((n) => !n.isRead).length;
    }
    return Number(unread?.unreadNotifications || 0);
  }, [notifData?.items, notifications, unread?.unreadNotifications]);

  const readNotifsCount = useMemo(
    () => notifications.filter((n) => n.isRead).length,
    [notifications],
  );

  const pendingFollowCount = useMemo(
    () =>
      notifications.filter((n) => n.type === "FOLLOW_REQUEST" && !n.isRead && n.entityId)
        .length,
    [notifications],
  );

  const totalUnread = unreadMessagesCount + unreadNotifsCount;
  const hasAnyUnread = totalUnread > 0 || Number(unread?.totalUnread || 0) > 0;
  const isRefreshing = convsFetching || notifsFetching;

  const visibleConversations = useMemo(() => {
    if (msgFilter === "archived") return archivedConversations;
    if (msgFilter === "unread") {
      return activeConversations.filter((c) => (c.unreadCount || 0) > 0);
    }
    if (msgFilter === "links") {
      return activeConversations.filter((c) => Boolean(c.lastMessage?.shareCard));
    }
    return activeConversations;
  }, [activeConversations, archivedConversations, msgFilter]);

  const visibleNotifications = useMemo(() => {
    if (notifFilter === "unread") {
      return notifications.filter((n) => !n.isRead);
    }
    if (notifFilter === "requests") {
      return notifications.filter((n) => n.type === "FOLLOW_REQUEST" && !n.isRead);
    }
    return notifications;
  }, [notifFilter, notifications]);

  const setItemBusy = useCallback((key, val) => {
    setBusyIds((prev) => {
      if (val) return { ...prev, [key]: true };
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const syncUnreadSummary = useCallback(() => {
    return queryClient.invalidateQueries({
      queryKey: communityQueryKeys.unreadSummary(),
    });
  }, [queryClient]);

  async function handleRefresh() {
    await Promise.all([refetchConvs(), refetchNotifs(), syncUnreadSummary()]);
  }

  async function handleMarkAllRead(scope = "all") {
    if (markingAll) return;
    setMoreMenuOpen(false);
    setMarkingAll(true);
    try {
      const res = await fetch("/api/community/notifications/read", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAll: true, scope }),
      });
      if (!res.ok) return;

      if (scope === "all" || scope === "notifications") {
        queryClient.setQueryData(communityQueryKeys.notifications(), (old) =>
          old?.items
            ? { ...old, items: old.items.map((n) => ({ ...n, isRead: true })) }
            : old,
        );
      }
      if (scope === "all" || scope === "messages") {
        queryClient.setQueryData(communityQueryKeys.conversations(), (old) =>
          old?.conversations
            ? {
                ...old,
                conversations: old.conversations.map((c) => ({ ...c, unreadCount: 0 })),
              }
            : old,
        );
      }

      if (scope === "all") {
        queryClient.setQueryData(communityQueryKeys.unreadSummary(), (old) =>
          old
            ? { ...old, unreadNotifications: 0, unreadMessages: 0, totalUnread: 0 }
            : old,
        );
        showFeedback(L("تم تحديد الكل كمقروء", "All marked as read"));
      } else if (scope === "messages") {
        showFeedback(L("تم تحديد كل الرسائل كمقروءة", "All messages marked as read"));
      } else {
        showFeedback(
          L("تم تحديد كل الإشعارات كمقروءة", "All notifications marked as read"),
        );
      }

      await Promise.all([refetchConvs(), refetchNotifs(), syncUnreadSummary()]);
    } finally {
      setMarkingAll(false);
    }
  }

  async function handleToggleNotificationRead(n, targetRead) {
    if (!n?.id || busyIds[`notif:${n.id}`]) return;
    setItemBusy(`notif:${n.id}`, true);
    queryClient.setQueryData(communityQueryKeys.notifications(), (old) =>
      old?.items
        ? {
            ...old,
            items: old.items.map((item) =>
              item.id === n.id ? { ...item, isRead: targetRead } : item,
            ),
          }
        : old,
    );
    try {
      const res = await fetch("/api/community/notifications/read", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [n.id], isRead: targetRead }),
      });
      if (res.ok) {
        await syncUnreadSummary();
      } else {
        await refetchNotifs();
      }
    } finally {
      setItemBusy(`notif:${n.id}`, false);
    }
  }

  async function handleDeleteNotification(n) {
    if (!n?.id || busyIds[`notif-del:${n.id}`]) return;
    setItemBusy(`notif-del:${n.id}`, true);
    queryClient.setQueryData(communityQueryKeys.notifications(), (old) =>
      old?.items
        ? { ...old, items: old.items.filter((item) => item.id !== n.id) }
        : old,
    );
    try {
      const res = await fetch("/api/community/notifications", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: n.id }),
      });
      if (res.ok) {
        showFeedback(L("تم حذف الإشعار", "Notification dismissed"));
        await syncUnreadSummary();
      } else {
        await refetchNotifs();
      }
    } finally {
      setItemBusy(`notif-del:${n.id}`, false);
    }
  }

  async function handleClearReadNotifications() {
    setMoreMenuOpen(false);
    if (readNotifsCount === 0) return;
    const res = await fetch("/api/community/notifications", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clearRead: true }),
    });
    if (res.ok) {
      queryClient.setQueryData(communityQueryKeys.notifications(), (old) =>
        old?.items ? { ...old, items: old.items.filter((n) => !n.isRead) } : old,
      );
      showFeedback(L("تم مسح الإشعارات المقروءة", "Read notifications cleared"));
      await syncUnreadSummary();
    }
  }

  async function handleFollowDecision(n, action) {
    const followId = n?.entityId;
    if (!followId || busyIds[`follow:${followId}`]) return;
    setItemBusy(`follow:${followId}`, true);
    try {
      const res = await fetch(`/api/community/follow/${encodeURIComponent(followId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        queryClient.setQueryData(communityQueryKeys.notifications(), (old) =>
          old?.items
            ? {
                ...old,
                items: old.items.map((item) =>
                  item.id === n.id ? { ...item, isRead: true } : item,
                ),
              }
            : old,
        );
        showFeedback(
          action === "ACCEPT"
            ? L("تم قبول طلب المتابعة", "Follow request accepted")
            : L("تم رفض طلب المتابعة", "Follow request declined"),
        );
        await Promise.all([refetchNotifs(), syncUnreadSummary()]);
      }
    } finally {
      setItemBusy(`follow:${followId}`, false);
    }
  }

  async function handleConversationAction(conv, action) {
    if (!conv?.id || busyIds[`conv:${conv.id}`]) return;
    setItemBusy(`conv:${conv.id}`, true);
    try {
      const res = await fetch(
        `/api/community/messages/${encodeURIComponent(conv.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        },
      );
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        queryClient.setQueryData(communityQueryKeys.conversations(), (old) => {
          if (!old?.conversations) return old;
          return {
            ...old,
            conversations: old.conversations.map((item) => {
              if (item.id !== conv.id) return item;
              if (action === "markRead") return { ...item, unreadCount: 0 };
              if (action === "markUnread") {
                return { ...item, unreadCount: json.unreadCount ?? 1 };
              }
              return {
                ...item,
                isPinned:
                  typeof json.isPinned === "boolean" ? json.isPinned : item.isPinned,
                isArchived:
                  typeof json.isArchived === "boolean"
                    ? json.isArchived
                    : item.isArchived,
              };
            }),
          };
        });

        const feedbackMap = {
          pin: L("تم تثبيت المحادثة", "Conversation pinned"),
          unpin: L("تم إلغاء تثبيت المحادثة", "Conversation unpinned"),
          archive: L("تمت أرشفة المحادثة", "Conversation archived"),
          unarchive: L("تمت استعادة المحادثة", "Conversation unarchived"),
          markRead: L("تم تحديد المحادثة كمقروءة", "Marked as read"),
          markUnread: json.markedUnread
            ? L("تم تحديد المحادثة كغير مقروءة", "Marked as unread")
            : L("لا توجد رسائل واردة لتحديدها كغير مقروءة", "No incoming message to mark unread"),
        };
        if (feedbackMap[action]) showFeedback(feedbackMap[action]);

        if (action === "unarchive" && archivedConversations.length <= 1) {
          setMsgFilter("all");
        }
        await Promise.all([refetchConvs(), syncUnreadSummary()]);
      }
    } finally {
      setItemBusy(`conv:${conv.id}`, false);
    }
  }

  async function handleDeleteConversation(conv) {
    if (!conv?.id || busyIds[`conv-del:${conv.id}`]) return;
    setItemBusy(`conv-del:${conv.id}`, true);
    try {
      const res = await fetch(
        `/api/community/messages/${encodeURIComponent(conv.id)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        setConfirmDeleteConvId(null);
        queryClient.setQueryData(communityQueryKeys.conversations(), (old) =>
          old?.conversations
            ? {
                ...old,
                conversations: old.conversations.filter((item) => item.id !== conv.id),
              }
            : old,
        );
        showFeedback(L("تم حذف المحادثة", "Conversation deleted"));
        if (msgFilter === "archived" && archivedConversations.length <= 1) {
          setMsgFilter("all");
        }
        await syncUnreadSummary();
      }
    } finally {
      setItemBusy(`conv-del:${conv.id}`, false);
    }
  }

  async function handleQuickReplySubmit(e, conv) {
    e.preventDefault();
    const trimmed = replyDraft.trim();
    if (!trimmed || replySending || !conv?.id) return;
    setReplySending(true);
    setReplyError("");
    try {
      const res = await fetch("/api/community/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: conv.id, body: trimmed }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setReplyError(
          json.error === "MEDIA_READ_ONLY"
            ? L("حسابك في وضع التصفح فقط حالياً.", "Your account is currently read-only.")
            : L("تعذّر إرسال الرد.", "Failed to send reply."),
        );
        return;
      }
      setReplyDraft("");
      setReplyConvId(null);
      showFeedback(L("تم إرسال الرد", "Reply sent"));
      await Promise.all([refetchConvs(), syncUnreadSummary()]);
    } finally {
      setReplySending(false);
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
        closeDrawer();
        router.push(`/page/${json.clonedRootPageId}`);
      } else {
        showFeedback(L("تعذّر نسخ الملف حالياً", "Could not duplicate this file"));
      }
    } finally {
      setDuplicatingToken(null);
    }
  }

  async function handleCopyShareLink(token) {
    if (!token || typeof window === "undefined") return;
    const url = `${window.location.origin}/s/${encodeURIComponent(token)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedToken(token);
      showFeedback(L("تم نسخ رابط المشاركة", "Share link copied"));
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedToken(null);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      showFeedback(L("تعذّر نسخ الرابط", "Could not copy link"));
    }
  }

  function handleNotificationNavigate(n) {
    if (!n.isRead && n.id) {
      void handleToggleNotificationRead(n, true);
    }
    closeDrawer();
  }

  function handleConversationOpen(conv) {
    if ((conv.unreadCount || 0) > 0) {
      void handleConversationAction(conv, "markRead");
    }
    closeDrawer();
  }

  const isMountedInDom = inboxOpen || visualState !== "closed";

  if (!portalReady || !user?.id || !isMountedInDom) {
    return null;
  }

  const isPopoverSupported =
    typeof HTMLElement !== "undefined" &&
    Object.hasOwn(HTMLElement.prototype, "popover");

  return createPortal(
    <div
      ref={layerRef}
      id={WORKSPACE_INBOX_DRAWER_ID}
      {...(isPopoverSupported ? { popover: "manual" } : {})}
      dir={isAr ? "rtl" : "ltr"}
      data-sidebar-open={sidebarOpen ? "true" : "false"}
      data-state={visualState}
      className="nosha-inbox-layer no-print"
    >
      {/* Dimmed backdrop covering workspace content beside the Sidebar */}
      <div
        aria-hidden="true"
        onClick={() => closeDrawer()}
        className="nosha-inbox-backdrop"
      />

      {/* Slide-out panel emerging from under the Sidebar edge */}
      <section
        ref={panelRef}
        dir={isAr ? "rtl" : "ltr"}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="nosha-inbox-panel outline-none"
      >
        {/* Header with Double-Checkmark Mark All Read & Utility Actions */}
        <header className="shrink-0 h-[48px] px-3.5 border-b border-[var(--border)] flex items-center justify-between gap-2 bg-[var(--surface)]">
          <div className="flex items-center gap-2 min-w-0">
            <Inbox className="h-4 w-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
            <h2 id={titleId} className="text-[13.5px] font-semibold truncate">
              {L("الإشعارات والرسائل", "Links & Notifications")}
            </h2>
            {totalUnread > 0 && (
              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full bg-[var(--accent)] text-white text-[10px] font-bold leading-none tabular-nums">
                {totalUnread > 99 ? "99+" : totalUnread}
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {/* Double-checkmark Mark All as Read */}
            <button
              type="button"
              onClick={() => handleMarkAllRead("all")}
              disabled={markingAll || !hasAnyUnread}
              aria-busy={markingAll || undefined}
              aria-label={
                hasAnyUnread
                  ? L("تحديد الكل كمقروء", "Mark all as read")
                  : L("كل شيء مقروء", "All caught up")
              }
              title={
                hasAnyUnread
                  ? L("تحديد الكل كمقروء", "Mark all as read")
                  : L("كل شيء مقروء", "All caught up")
              }
              className={`nosha-skeleton-btn h-7 w-7 rounded-[6px] flex items-center justify-center transition-colors ${
                hasAnyUnread
                  ? "text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
                  : "text-[var(--text-subtle)] opacity-50 cursor-default"
              }`}
            >
              <CheckCheck className="h-4 w-4" aria-hidden="true" />
            </button>

            {/* Refresh */}
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing}
              aria-busy={isRefreshing || undefined}
              aria-label={L("تحديث", "Refresh")}
              title={L("تحديث", "Refresh")}
              className="nosha-skeleton-btn h-7 w-7 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {/* Overflow More Actions Menu */}
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                aria-label={L("خيارات إضافية", "More actions")}
                aria-expanded={moreMenuOpen}
                aria-haspopup="menu"
                title={L("خيارات إضافية", "More actions")}
                className={`h-7 w-7 rounded-[6px] flex items-center justify-center transition-colors cursor-pointer ${
                  moreMenuOpen
                    ? "bg-[var(--surface-active)] text-[var(--text)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>

              {moreMenuOpen && (
                <div
                  role="menu"
                  className="absolute top-full end-0 mt-1 z-30 w-56 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-[var(--shadow-popover)] p-1 text-xs text-[var(--text)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={unreadMessagesCount === 0 || markingAll}
                    onClick={() => handleMarkAllRead("messages")}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-start hover:bg-[var(--surface-hover)] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                  >
                    <CheckCheck className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {L("تحديد الرسائل كمقروءة", "Mark messages as read")}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={unreadNotifsCount === 0 || markingAll}
                    onClick={() => handleMarkAllRead("notifications")}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-start hover:bg-[var(--surface-hover)] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                  >
                    <CheckCheck className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {L("تحديد الإشعارات كمقروءة", "Mark notifications as read")}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setTab("shared");
                      setMsgFilter((prev) => (prev === "archived" ? "all" : "archived"));
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-start hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Archive className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {tab === "shared" && msgFilter === "archived"
                        ? L("عرض الرسائل النشطة", "Show active messages")
                        : L("عرض الرسائل المؤرشفة", "View archived messages")}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={readNotifsCount === 0}
                    onClick={handleClearReadNotifications}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-start text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {L("مسح الإشعارات المقروءة", "Clear read notifications")}
                    </span>
                  </button>

                  <div className="my-1 border-t border-[var(--border)]" />

                  <Link
                    role="menuitem"
                    href="/community/settings"
                    onClick={() => closeDrawer()}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-start hover:bg-[var(--surface-hover)]"
                  >
                    <Settings className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {L("إعدادات المجتمع والخصوصية", "Community & privacy settings")}
                    </span>
                  </Link>
                </div>
              )}
            </div>

            {/* Close Drawer */}
            <button
              type="button"
              onClick={() => closeDrawer({ restoreFocus: true })}
              aria-label={L("إغلاق", "Close")}
              title={L("إغلاق (Esc)", "Close (Esc)")}
              className="h-7 w-7 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Primary Tabs */}
        <div
          role="tablist"
          aria-label={L("أقسام الصندوق", "Inbox sections")}
          className="shrink-0 grid grid-cols-2 gap-1 p-1.5 border-b border-[var(--border)] bg-[var(--bg)]/80"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "shared"}
            onClick={() => setTab("shared")}
            className={`rounded-lg py-1.5 px-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              tab === "shared"
                ? "bg-[var(--surface)] text-[var(--accent)] shadow-2xs ring-1 ring-[var(--border)]"
                : "text-[var(--text-muted)] hover:text-[var(--text)]"
            }`}
          >
            <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{L("الروابط والرسائل", "Links & Messages")}</span>
            {unreadMessagesCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-bold leading-none tabular-nums">
                {unreadMessagesCount > 99 ? "99+" : unreadMessagesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "notifs"}
            onClick={() => setTab("notifs")}
            className={`rounded-lg py-1.5 px-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              tab === "notifs"
                ? "bg-[var(--surface)] text-[var(--accent)] shadow-2xs ring-1 ring-[var(--border)]"
                : "text-[var(--text-muted)] hover:text-[var(--text)]"
            }`}
          >
            <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{L("إشعارات المجتمع", "Community Activity")}</span>
            {unreadNotifsCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] font-bold leading-none tabular-nums">
                {unreadNotifsCount > 99 ? "99+" : unreadNotifsCount}
              </span>
            )}
          </button>
        </div>

        {/* Compact Filter Pills */}
        {!isMediaBlocked && (
          <div className="shrink-0 px-3 py-2 border-b border-[var(--border)] flex items-center gap-1.5 overflow-x-auto bg-[var(--surface)]">
            {tab === "shared" ? (
              <>
                <button
                  type="button"
                  onClick={() => setMsgFilter("all")}
                  aria-pressed={msgFilter === "all"}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                    msgFilter === "all"
                      ? "bg-[var(--surface-active)] text-[var(--text)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  {L("الكل", "All")}
                </button>
                <button
                  type="button"
                  onClick={() => setMsgFilter("unread")}
                  aria-pressed={msgFilter === "unread"}
                  className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                    msgFilter === "unread"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  <span>{L("غير مقروء", "Unread")}</span>
                  {unreadConvsCount > 0 && (
                    <span className="tabular-nums opacity-85">({unreadConvsCount})</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setMsgFilter("links")}
                  aria-pressed={msgFilter === "links"}
                  className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                    msgFilter === "links"
                      ? "bg-[var(--surface-active)] text-[var(--text)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  <span>{L("روابط مشتركة", "Shared links")}</span>
                  {sharedLinksCount > 0 && (
                    <span className="tabular-nums opacity-80">({sharedLinksCount})</span>
                  )}
                </button>
                {(archivedConversations.length > 0 || msgFilter === "archived") && (
                  <button
                    type="button"
                    onClick={() => setMsgFilter("archived")}
                    aria-pressed={msgFilter === "archived"}
                    className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                      msgFilter === "archived"
                        ? "bg-[var(--surface-active)] text-[var(--text)]"
                        : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                    }`}
                  >
                    <span>{L("المؤرشفة", "Archived")}</span>
                    <span className="tabular-nums opacity-80">
                      ({archivedConversations.length})
                    </span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setNotifFilter("all")}
                  aria-pressed={notifFilter === "all"}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                    notifFilter === "all"
                      ? "bg-[var(--surface-active)] text-[var(--text)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  {L("الكل", "All")}
                </button>
                <button
                  type="button"
                  onClick={() => setNotifFilter("unread")}
                  aria-pressed={notifFilter === "unread"}
                  className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                    notifFilter === "unread"
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  <span>{L("غير مقروء", "Unread")}</span>
                  {unreadNotifsCount > 0 && (
                    <span className="tabular-nums opacity-85">({unreadNotifsCount})</span>
                  )}
                </button>
                {(pendingFollowCount > 0 || notifFilter === "requests") && (
                  <button
                    type="button"
                    onClick={() => setNotifFilter("requests")}
                    aria-pressed={notifFilter === "requests"}
                    className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                      notifFilter === "requests"
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                    }`}
                  >
                    <span>{L("طلبات المتابعة", "Follow requests")}</span>
                    {pendingFollowCount > 0 && (
                      <span className="tabular-nums opacity-85">
                        ({pendingFollowCount})
                      </span>
                    )}
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {/* Scrollable Content Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {isMediaBlocked ? (
            <div className="p-8 text-center space-y-2 text-xs text-[var(--text-muted)]">
              <Bell className="h-7 w-7 mx-auto text-[var(--text-subtle)]" aria-hidden="true" />
              <p className="font-semibold text-[var(--text)]">
                {L("ميزات المجتمع غير متاحة حالياً", "Community features are currently unavailable")}
              </p>
              <p className="text-[11px] leading-relaxed">
                {L(
                  "يمكنك متابعة استخدام مساحة المذاكرة وملفاتك بشكل طبيعي.",
                  "You can continue using your study workspace and notes normally.",
                )}
              </p>
            </div>
          ) : tab === "shared" ? (
            convsLoading && conversations.length === 0 ? (
              <SkeletonRows tab="shared" />
            ) : visibleConversations.length === 0 ? (
              <div className="p-10 text-center space-y-2 text-xs text-[var(--text-muted)]">
                <Mail className="h-7 w-7 mx-auto text-[var(--text-subtle)]" aria-hidden="true" />
                <p className="font-medium text-[var(--text)]">
                  {msgFilter === "unread"
                    ? L("لا توجد رسائل غير مقروءة", "No unread messages")
                    : msgFilter === "links"
                      ? L("لا توجد روابط مشتركة بعد", "No shared links yet")
                      : msgFilter === "archived"
                        ? L("لا توجد محادثات مؤرشفة", "No archived conversations")
                        : L("لا توجد روابط أو رسائل واردة حالياً", "No incoming links or messages yet")}
                </p>
                {msgFilter !== "all" && (
                  <button
                    type="button"
                    onClick={() => setMsgFilter("all")}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    {L("عرض الكل", "Show all")}
                  </button>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {visibleConversations.map((c) => {
                  const isUnread = (c.unreadCount || 0) > 0;
                  const shareCard = c.lastMessage?.shareCard;
                  const isReplying = replyConvId === c.id;
                  const isConfirmingDelete = confirmDeleteConvId === c.id;
                  const isBusy = Boolean(
                    busyIds[`conv:${c.id}`] || busyIds[`conv-del:${c.id}`],
                  );
                  const sentByMe = c.lastMessage?.senderId === user?.id;

                  return (
                    <li
                      key={c.id}
                      className={`group relative px-3.5 py-3 space-y-2 transition-colors hover:bg-[var(--surface-hover)]/55 ${
                        isUnread ? "bg-[var(--accent-soft)]/25" : ""
                      }`}
                    >
                      {isUnread && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-2 start-0 w-[3px] rounded-e-full bg-[var(--accent)]"
                        />
                      )}

                      {/* Top Row: Avatar, Peer Name, Meta, and Floating Action Bar */}
                      <div className="flex items-start gap-2.5">
                        <Link
                          href={`/community/messages?c=${encodeURIComponent(c.id)}`}
                          onClick={() => handleConversationOpen(c)}
                          className="shrink-0 mt-0.5"
                          aria-label={c.peer?.name || L("فتح المحادثة", "Open conversation")}
                        >
                          <CommunityAvatar user={c.peer} size={32} />
                        </Link>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Link
                                href={`/community/messages?c=${encodeURIComponent(c.id)}`}
                                onClick={() => handleConversationOpen(c)}
                                className="text-[12.5px] font-semibold truncate hover:underline text-[var(--text)]"
                              >
                                {c.peer?.name || L("مستخدم", "User")}
                              </Link>
                              {c.isPinned && (
                                <Pin
                                  className="h-3 w-3 text-[var(--accent)] shrink-0"
                                  aria-label={L("مثبّتة", "Pinned")}
                                />
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {isUnread && (
                                <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--accent)] text-white text-[9.5px] font-bold tabular-nums">
                                  {c.unreadCount > 9 ? "9+" : c.unreadCount}
                                </span>
                              )}
                              <span className="text-[10.5px] text-[var(--text-subtle)] sm:group-hover:opacity-0 sm:group-focus-within:opacity-0 transition-opacity">
                                {formatRelativeTimeAr(c.lastMessageAt, lang)}
                              </span>
                            </div>
                          </div>

                          {/* Preview text when not a share card */}
                          {!shareCard && (
                            <Link
                              href={`/community/messages?c=${encodeURIComponent(c.id)}`}
                              onClick={() => handleConversationOpen(c)}
                              className={`mt-0.5 block text-xs line-clamp-2 leading-snug ${
                                isUnread
                                  ? "text-[var(--text)] font-medium"
                                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
                              }`}
                            >
                              {sentByMe && (
                                <span className="text-[var(--text-subtle)] font-normal">
                                  {L("أنت: ", "You: ")}
                                </span>
                              )}
                              {c.lastMessage?.body || L("عرض المحادثة", "View conversation")}
                            </Link>
                          )}
                        </div>
                      </div>

                      {/* Hover / Focus / Touch Floating Action Controls */}
                      <div className="flex items-center gap-0.5 sm:absolute sm:top-2.5 sm:end-2.5 sm:rounded-lg sm:border sm:border-[var(--border-strong)] sm:bg-[var(--surface)] sm:shadow-sm sm:p-0.5 sm:opacity-0 sm:pointer-events-none sm:group-hover:opacity-100 sm:group-hover:pointer-events-auto sm:group-focus-within:opacity-100 sm:group-focus-within:pointer-events-auto transition-opacity">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handleConversationAction(c, isUnread ? "markRead" : "markUnread")
                          }
                          aria-label={
                            isUnread
                              ? L("تحديد كمقروء", "Mark as read")
                              : L("تحديد كغير مقروء", "Mark as unread")
                          }
                          title={
                            isUnread
                              ? L("تحديد كمقروء", "Mark as read")
                              : L("تحديد كغير مقروء", "Mark as unread")
                          }
                          className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-hover)] cursor-pointer disabled:opacity-40"
                        >
                          {isUnread ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <CircleDot className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteConvId(null);
                            setReplyError("");
                            setReplyDraft("");
                            setReplyConvId((prev) => (prev === c.id ? null : c.id));
                          }}
                          aria-label={L("رد سريع", "Quick reply")}
                          title={L("رد سريع", "Quick reply")}
                          className={`h-6 w-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                            isReplying
                              ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                              : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
                          }`}
                        >
                          <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handleConversationAction(c, c.isPinned ? "unpin" : "pin")
                          }
                          aria-label={
                            c.isPinned ? L("إلغاء التثبيت", "Unpin") : L("تثبيت", "Pin")
                          }
                          title={
                            c.isPinned ? L("إلغاء التثبيت", "Unpin") : L("تثبيت", "Pin")
                          }
                          className={`h-6 w-6 rounded-md flex items-center justify-center cursor-pointer disabled:opacity-40 ${
                            c.isPinned
                              ? "text-[var(--accent)] hover:bg-[var(--surface-hover)]"
                              : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
                          }`}
                        >
                          {c.isPinned ? (
                            <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handleConversationAction(
                              c,
                              c.isArchived ? "unarchive" : "archive",
                            )
                          }
                          aria-label={
                            c.isArchived
                              ? L("إلغاء الأرشفة", "Unarchive")
                              : L("أرشفة", "Archive")
                          }
                          title={
                            c.isArchived
                              ? L("إلغاء الأرشفة", "Unarchive")
                              : L("أرشفة", "Archive")
                          }
                          className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer disabled:opacity-40"
                        >
                          {c.isArchived ? (
                            <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setReplyConvId(null);
                            setConfirmDeleteConvId((prev) =>
                              prev === c.id ? null : c.id,
                            );
                          }}
                          aria-label={L("حذف المحادثة", "Delete conversation")}
                          title={L("حذف المحادثة", "Delete conversation")}
                          className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      {/* Embedded Shared File Card */}
                      {shareCard && (
                        <div className="ms-10 rounded-xl border border-[var(--border)] bg-[var(--bg)]/90 p-2.5 space-y-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <FileText
                              className="h-3.5 w-3.5 text-[var(--accent)] shrink-0"
                              aria-hidden="true"
                            />
                            <span className="text-xs font-semibold truncate">
                              {shareCard.title}
                            </span>
                          </div>
                          {c.lastMessage?.body && (
                            <p className="text-[11px] text-[var(--text-muted)] line-clamp-2">
                              {c.lastMessage.body}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              href={`/s/${shareCard.token}?from=${encodeURIComponent(`/community/messages?c=${c.id}`)}`}
                              onClick={() => handleConversationOpen(c)}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-[10.5px] font-medium hover:bg-[var(--surface-hover)] transition-colors"
                            >
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              <span>{L("معاينة", "Preview")}</span>
                            </Link>
                            {shareCard.allowDuplicate && shareCard.isActive !== false && (
                              <button
                                type="button"
                                disabled={duplicatingToken === shareCard.token}
                                aria-busy={duplicatingToken === shareCard.token || undefined}
                                onClick={() => handleDuplicate(shareCard.token)}
                                className="nosha-skeleton-btn inline-flex items-center gap-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white px-2 py-1 text-[10.5px] font-medium transition-colors cursor-pointer disabled:opacity-60"
                              >
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                <span>{L("نسخ لمساحتي", "Duplicate")}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleCopyShareLink(shareCard.token)}
                              aria-label={L("نسخ الرابط", "Copy link")}
                              title={L("نسخ الرابط", "Copy link")}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                            >
                              {copiedToken === shareCard.token ? (
                                <Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />
                              ) : (
                                <Link2 className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>
                                {copiedToken === shareCard.token
                                  ? L("تم النسخ", "Copied")
                                  : L("رابط", "Link")}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Inline Quick Reply Form */}
                      {isReplying && (
                        <form
                          onSubmit={(e) => handleQuickReplySubmit(e, c)}
                          className="ms-10 pt-1 space-y-1.5"
                        >
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              autoFocus
                              value={replyDraft}
                              onChange={(e) => setReplyDraft(e.target.value)}
                              placeholder={L(
                                `اكتب رداً سريعاً لـ ${c.peer?.name || ""}…`,
                                `Quick reply to ${c.peer?.name || ""}…`,
                              )}
                              className="flex-1 min-w-0 h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 text-xs text-[var(--text)] placeholder:text-[var(--text-subtle)] focus:outline-none focus:border-[var(--accent)]"
                            />
                            <button
                              type="submit"
                              disabled={!replyDraft.trim() || replySending}
                              aria-busy={replySending || undefined}
                              aria-label={L("إرسال الرد", "Send reply")}
                              className="nosha-skeleton-btn h-8 px-2.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                            >
                              <Send className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReplyConvId(null);
                                setReplyDraft("");
                                setReplyError("");
                              }}
                              aria-label={L("إلغاء", "Cancel")}
                              className="h-8 w-8 rounded-lg border border-[var(--border)] flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                          {replyError && (
                            <p className="text-[11px] text-[var(--danger)]">{replyError}</p>
                          )}
                        </form>
                      )}

                      {/* Inline Delete Confirmation */}
                      {isConfirmingDelete && (
                        <div className="ms-10 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[var(--danger)] font-medium">
                            {L("حذف المحادثة لديك فقط؟", "Delete chat for you?")}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={Boolean(busyIds[`conv-del:${c.id}`])}
                              onClick={() => handleDeleteConversation(c)}
                              className="rounded-md bg-[var(--danger)] text-white px-2 py-1 font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
                            >
                              {L("حذف", "Delete")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteConvId(null)}
                              className="rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                            >
                              {L("إلغاء", "Cancel")}
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )
          ) : notifsLoading && notifications.length === 0 ? (
            <SkeletonRows tab="notifs" />
          ) : visibleNotifications.length === 0 ? (
            <div className="p-10 text-center space-y-2 text-xs text-[var(--text-muted)]">
              <Bell className="h-7 w-7 mx-auto text-[var(--text-subtle)]" aria-hidden="true" />
              <p className="font-medium text-[var(--text)]">
                {notifFilter === "unread"
                  ? L("كل إشعاراتك مقروءة", "You're all caught up")
                  : notifFilter === "requests"
                    ? L("لا توجد طلبات متابعة معلّقة", "No pending follow requests")
                    : L("لا توجد إشعارات جديدة", "No notifications yet")}
              </p>
              {notifFilter !== "all" && (
                <button
                  type="button"
                  onClick={() => setNotifFilter("all")}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  {L("عرض كل الإشعارات", "Show all notifications")}
                </button>
              )}
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {visibleNotifications.map((n) => {
                const { Icon: TypeIcon, cls: badgeCls } = getNotificationBadgeMeta(n.type);
                const href = resolveNotificationHref(n);
                const meta = n.metadata || {};
                const isBusy = Boolean(
                  busyIds[`notif:${n.id}`] || busyIds[`notif-del:${n.id}`],
                );
                const followBusy = Boolean(n.entityId && busyIds[`follow:${n.entityId}`]);

                return (
                  <li
                    key={n.id}
                    className={`group relative px-3.5 py-3 space-y-2 text-xs transition-colors hover:bg-[var(--surface-hover)]/55 ${
                      n.isRead ? "" : "bg-[var(--accent-soft)]/25"
                    }`}
                  >
                    {!n.isRead && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-2 start-0 w-[3px] rounded-e-full bg-[var(--accent)]"
                      />
                    )}

                    <div className="flex items-start gap-2.5">
                      <div className="relative shrink-0 mt-0.5">
                        <CommunityAvatar user={n.actor} size={32} />
                        <span
                          aria-hidden="true"
                          className={`absolute -bottom-0.5 -end-0.5 h-4 w-4 rounded-full flex items-center justify-center ring-2 ring-[var(--surface)] ${badgeCls}`}
                        >
                          <TypeIcon className="h-2.5 w-2.5" />
                        </span>
                      </div>

                      <div className="min-w-0 flex-1 pe-1">
                        <Link
                          href={href}
                          onClick={() => handleNotificationNavigate(n)}
                          className={`leading-snug block hover:underline ${
                            n.isRead
                              ? "text-[var(--text-muted)]"
                              : "text-[var(--text)] font-medium"
                          }`}
                        >
                          {renderNotificationText(n, lang)}
                        </Link>
                        <div className="flex items-center gap-1.5 mt-1">
                          {!n.isRead && (
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                            />
                          )}
                          <span className="text-[10.5px] text-[var(--text-subtle)]">
                            {formatRelativeTimeAr(n.createdAt, lang)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Hover / Focus / Touch Floating Action Bar */}
                    <div className="flex items-center gap-0.5 sm:absolute sm:top-2.5 sm:end-2.5 sm:rounded-lg sm:border sm:border-[var(--border-strong)] sm:bg-[var(--surface)] sm:shadow-sm sm:p-0.5 sm:opacity-0 sm:pointer-events-none sm:group-hover:opacity-100 sm:group-hover:pointer-events-auto sm:group-focus-within:opacity-100 sm:group-focus-within:pointer-events-auto transition-opacity">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleToggleNotificationRead(n, !n.isRead)}
                        aria-label={
                          n.isRead
                            ? L("تحديد كغير مقروء", "Mark as unread")
                            : L("تحديد كمقروء", "Mark as read")
                        }
                        title={
                          n.isRead
                            ? L("تحديد كغير مقروء", "Mark as unread")
                            : L("تحديد كمقروء", "Mark as read")
                        }
                        className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--surface-hover)] cursor-pointer disabled:opacity-40"
                      >
                        {n.isRead ? (
                          <CircleDot className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>

                      <Link
                        href={href}
                        onClick={() => handleNotificationNavigate(n)}
                        aria-label={L("فتح", "Open")}
                        title={L("فتح", "Open")}
                        className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteNotification(n)}
                        aria-label={L("حذف الإشعار", "Dismiss notification")}
                        title={L("حذف الإشعار", "Dismiss notification")}
                        className="h-6 w-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Follow Request Accept / Decline */}
                    {n.type === "FOLLOW_REQUEST" && !n.isRead && n.entityId && (
                      <div className="flex items-center gap-1.5 ps-10">
                        <button
                          type="button"
                          disabled={followBusy}
                          onClick={() => handleFollowDecision(n, "ACCEPT")}
                          className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>{L("قبول", "Accept")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={followBusy}
                          onClick={() => handleFollowDecision(n, "REJECT")}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                          <span>{L("رفض", "Decline")}</span>
                        </button>
                      </div>
                    )}

                    {/* Quick Share-Link Actions on Shared File Notifications */}
                    {meta.shareToken && (
                      <div className="flex flex-wrap items-center gap-1.5 ps-10">
                        <Link
                          href={`/s/${encodeURIComponent(meta.shareToken)}`}
                          onClick={() => handleNotificationNavigate(n)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-[10.5px] font-medium hover:bg-[var(--surface-hover)] transition-colors"
                        >
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          <span>{L("معاينة", "Preview")}</span>
                        </Link>
                        {meta.allowDuplicate && (
                          <button
                            type="button"
                            disabled={duplicatingToken === meta.shareToken}
                            aria-busy={duplicatingToken === meta.shareToken || undefined}
                            onClick={() => handleDuplicate(meta.shareToken)}
                            className="nosha-skeleton-btn inline-flex items-center gap-1 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white px-2 py-1 text-[10.5px] font-medium transition-colors cursor-pointer disabled:opacity-60"
                          >
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>{L("نسخ لمساحتي", "Duplicate")}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyShareLink(meta.shareToken)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-[10.5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                        >
                          {copiedToken === meta.shareToken ? (
                            <Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />
                          ) : (
                            <Link2 className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>
                            {copiedToken === meta.shareToken
                              ? L("تم النسخ", "Copied")
                              : L("رابط", "Link")}
                          </span>
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Transient Action Feedback Strip */}
        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 px-3.5 py-1.5 border-t border-[var(--border)] bg-[var(--accent-soft)]/50 text-[var(--accent)] text-[11px] font-medium flex items-center gap-1.5"
          >
            <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{feedback}</span>
          </div>
        )}

        {/* Footer Links */}
        <footer className="shrink-0 px-3.5 py-2.5 border-t border-[var(--border)] bg-[var(--bg)]/80 flex items-center justify-between gap-2 text-[11.5px]">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/community/messages"
              onClick={() => closeDrawer()}
              className="inline-flex items-center gap-1 text-[var(--accent)] font-medium hover:underline truncate"
            >
              <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{L("فتح كل الرسائل", "View all messages")}</span>
            </Link>
            <Link
              href="/community/notifications"
              onClick={() => closeDrawer()}
              className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text)] hover:underline truncate"
            >
              <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{L("كل الإشعارات", "All notifications")}</span>
            </Link>
          </div>
          <Link
            href="/community/settings"
            onClick={() => closeDrawer()}
            aria-label={L("إعدادات المجتمع", "Community settings")}
            title={L("إعدادات المجتمع", "Community settings")}
            className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] shrink-0 transition-colors"
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
