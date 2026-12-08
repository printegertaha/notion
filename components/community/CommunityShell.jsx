"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  isModifiedClickEvent,
  scrollMediaPageToTop,
} from "@/lib/community/scrollTop.js";
import {
  buildCommentFailureMessageAr,
  formatCommentPublishErrorAr,
} from "@/lib/community/comments.js";
import { RESTRICTION_META } from "@/lib/moderation/constants.js";
import {
  AlertCircle,
  ArrowRight,
  Ban,
  Bell,
  Bookmark,
  BookOpen,
  Bug,
  Compass,
  Eye,
  Mail,
  Plus,
  Search,
  Settings,
  Shield,
  User as UserIcon,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useSmartUnreadPolling } from "@/hooks/useSmartUnreadPolling.js";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import CreatePostModal from "@/components/community/CreatePostModal.jsx";
import { MediaStatusProvider } from "@/components/community/MediaStatusContext.jsx";
import ModerationUserModal from "@/components/admin/ModerationUserModal.jsx";

function getHeaderTitle(pathname, isAr) {
  if (!pathname || pathname === "/community") return isAr ? "الرئيسية" : "Home";
  if (pathname.startsWith("/community/issues"))
    return isAr ? "المشاكل" : "Issues";
  if (pathname.startsWith("/community/admin"))
    return isAr ? "لوحة الإدارة" : "Admin Panel";
  if (pathname.startsWith("/community/search")) return isAr ? "بحث" : "Search";
  if (pathname.startsWith("/community/messages"))
    return isAr ? "الرسائل" : "Messages";
  if (pathname.startsWith("/community/notifications"))
    return isAr ? "النشاط" : "Activity";
  if (pathname.startsWith("/community/bookmarks"))
    return isAr ? "المحفوظات" : "Bookmarks";
  if (pathname.startsWith("/community/settings"))
    return isAr ? "الإعدادات" : "Settings";
  if (pathname.startsWith("/community/u/"))
    return isAr ? "الملف الشخصي" : "Profile";
  return isAr ? "مجتمع نوشا" : "Nosha Community";
}

function formatExpiry(iso, isAr) {
  if (!iso) return isAr ? "دائم (بدون تاريخ انتهاء)" : "Permanent (no expiry)";
  try {
    return new Intl.DateTimeFormat(isAr ? "ar-EG" : "en-US", {
      dateStyle: "long",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatCommentPublishErrorEn({
  errorCode = null,
  status = 0,
  restriction = null,
  isNetworkError = false,
  isOffline = false,
} = {}) {
  if (isOffline || isNetworkError) {
    return "No internet connection or could not reach the server.";
  }
  if (errorCode === "UNAUTHORIZED" || status === 401) {
    return "Your session expired. Please sign in again.";
  }
  if (errorCode === "MEDIA_BANNED") {
    return restriction?.reason
      ? `Your account is banned from Media (${restriction.reason}).`
      : "Your account or device is currently banned from Media.";
  }
  if (errorCode === "MEDIA_READ_ONLY") {
    return "Your account is currently in read-only mode and cannot add comments.";
  }
  if (errorCode === "POST_BANNED") {
    return "Your account is temporarily banned from commenting on posts.";
  }
  if (errorCode === "ISSUE_BANNED") {
    return "Your account is temporarily banned from commenting on issues.";
  }
  if (errorCode === "RATE_LIMITED" || status === 429) {
    return "Too many comments sent in a short time. Please try again shortly.";
  }
  if (errorCode === "POST_NOT_FOUND") {
    return "This post no longer exists or has been deleted.";
  }
  if (errorCode === "ISSUE_NOT_FOUND") {
    return "This issue no longer exists or has been deleted.";
  }
  if (
    errorCode === "PARENT_COMMENT_NOT_FOUND" ||
    errorCode === "INVALID_PARENT_COMMENT"
  ) {
    return "The comment you are replying to no longer exists or was deleted.";
  }
  if (errorCode === "VALIDATION_ERROR" || status === 400) {
    return "Comment text is invalid or exceeds the allowed limit.";
  }
  if (errorCode === "DATABASE_NOT_CONFIGURED" || status === 503) {
    return "Service temporarily unavailable. Please try again later.";
  }
  return status
    ? `Server error while saving (code ${status}).`
    : "An unexpected error occurred while posting your comment.";
}

function buildCommentFailureMessageEn({
  body = "",
  isReply = false,
  reason = "",
} = {}) {
  const cleanBody = String(body || "")
    .trim()
    .replace(/\s+/g, " ");
  const snippet =
    cleanBody.length > 55 ? `${cleanBody.slice(0, 55).trimEnd()}…` : cleanBody;
  const prefix = isReply
    ? "Your reply could not be posted"
    : "Your comment could not be posted";
  const quoted = snippet ? ` "${snippet}"` : "";
  return `${prefix}${quoted}: ${reason}`;
}

/**
 * Threads.com-inspired minimal Community Portal Shell:
 * - Enforces Media-only bans (account or device) cleanly while keeping Study Workspace 100% open
 * - Hosts a single shared ModerationUserModal so admin controls never clutter normal browsing
 * - Expands container gracefully on `/community/admin`, stays sleek 640px everywhere else
 */
export default function CommunityShell({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);
  const queryClient = useQueryClient();
  const [composerOpen, setComposerOpen] = useState(false);
  const [moderationUserId, setModerationUserId] = useState(null);
  const homeResetHandlersRef = useRef(new Set());
  const pendingHomeScrollRef = useRef(false);
  const pendingCommentsRef = useRef(new Map());
  const toastPopoverRef = useRef(null);
  const alertTimersRef = useRef(new Map());
  const [commentFailureAlerts, setCommentFailureAlerts] = useState([]);

  const registerHomeResetHandler = useCallback((handler) => {
    if (typeof handler !== "function") return () => {};
    homeResetHandlersRef.current.add(handler);
    return () => {
      homeResetHandlersRef.current.delete(handler);
    };
  }, []);

  const resetHomeToTop = useCallback(
    ({ smooth = true } = {}) => {
      if (typeof window !== "undefined") {
        const hasExtraUrlState = Boolean(
          window.location.search || window.location.hash,
        );
        if (pathname === "/community" && hasExtraUrlState) {
          router.replace("/community", { scroll: false });
        }
      }

      let forceInstant = !smooth;
      for (const handler of homeResetHandlersRef.current) {
        const res = handler();
        if (res?.instantScroll) {
          forceInstant = true;
        }
      }

      scrollMediaPageToTop({ smooth: !forceInstant });
      if (forceInstant && typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          scrollMediaPageToTop({ smooth: false });
        });
      }
    },
    [pathname, router],
  );

  const handleHomeNavClick = useCallback(
    (e) => {
      if (isModifiedClickEvent(e)) return;

      if (!pathname || pathname === "/community") {
        e.preventDefault();
        resetHomeToTop({ smooth: true });
        return;
      }

      pendingHomeScrollRef.current = true;
      scrollMediaPageToTop({ smooth: false });
    },
    [pathname, resetHomeToTop],
  );

  const handleHeaderTitleClick = useCallback(() => {
    scrollMediaPageToTop({ smooth: true });
  }, []);

  useEffect(() => {
    if (pathname === "/community" && pendingHomeScrollRef.current) {
      pendingHomeScrollRef.current = false;
      scrollMediaPageToTop({ smooth: false });
      const frameId = window.requestAnimationFrame(() => {
        scrollMediaPageToTop({ smooth: false });
      });
      return () => window.cancelAnimationFrame(frameId);
    }
    return undefined;
  }, [pathname]);

  const {
    data: mediaStatus,
    isLoading: mediaStatusLoading,
    refetch: refetchMediaStatus,
  } = useQuery({
    queryKey: communityQueryKeys.mediaStatus(),
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch("/api/community/media-status", {
        cache: "no-store",
      });
      if (!res.ok) return null;
      return res.json();
    },
  });

  const isBlockedFromMedia = Boolean(mediaStatus?.blockedFromMedia);
  const isReadOnly = Boolean(mediaStatus?.readOnly);
  const canPost = mediaStatus ? mediaStatus.canPost !== false : true;
  const canModerate = Boolean(mediaStatus?.canModerate || user?.canModerate);
  const isSuperAdmin = Boolean(mediaStatus?.isSuperAdmin || user?.isSuperAdmin);

  const { data: unread } = useSmartUnreadPolling({
    enabled: Boolean(user?.id && !isBlockedFromMedia),
    mode: "community",
  });

  const unreadMessages = Number(unread?.unreadMessages || 0);
  const unreadNotifs = Number(unread?.unreadNotifications || 0);

  const profileHref = user?.username
    ? `/community/u/${encodeURIComponent(user.username)}`
    : "/community/settings";

  const dismissCommentFailureAlert = useCallback((alertId) => {
    const timer = alertTimersRef.current.get(alertId);
    if (timer) {
      clearTimeout(timer);
      alertTimersRef.current.delete(alertId);
    }
    setCommentFailureAlerts((prev) => prev.filter((a) => a.id !== alertId));
  }, []);

  const pushFailureToast = useCallback(
    ({ title, message, targetType, targetId }) => {
      const id = `cfail-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setCommentFailureAlerts((prev) => [
        ...prev.slice(-3),
        { id, title, message, targetType, targetId },
      ]);

      const timer = setTimeout(() => {
        alertTimersRef.current.delete(id);
        setCommentFailureAlerts((prev) => prev.filter((a) => a.id !== id));
      }, 9000);
      alertTimersRef.current.set(id, timer);
    },
    [],
  );

  useEffect(() => {
    const timers = alertTimersRef.current;
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, []);

  const latestAlertId =
    commentFailureAlerts[commentFailureAlerts.length - 1]?.id || null;

  useEffect(() => {
    const el = toastPopoverRef.current;
    if (!el || typeof el.showPopover !== "function") return;
    if (commentFailureAlerts.length > 0) {
      try {
        if (el.matches(":popover-open")) {
          el.hidePopover();
        }
        el.showPopover();
      } catch {
        // ignore if element is not in document or popover API unavailable
      }
    } else {
      try {
        if (el.matches(":popover-open")) {
          el.hidePopover();
        }
      } catch {
        // ignore
      }
    }
  }, [commentFailureAlerts.length, latestAlertId]);

  const syncPostCommentsCountInCaches = useCallback(
    (postId, exactCount) => {
      if (!postId || typeof exactCount !== "number") return;
      const patchPost = (post) =>
        post && post.id === postId
          ? { ...post, commentsCount: exactCount }
          : post;

      queryClient.setQueriesData({ queryKey: ["community", "feed"] }, (old) => {
        if (!old?.pages) return old;
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            items: (page.items || []).map(patchPost),
          })),
        };
      });

      queryClient.setQueriesData(
        { queryKey: ["community", "bookmarks"] },
        (old) => {
          if (!old?.items) return old;
          return {
            ...old,
            items: old.items.map((entry) =>
              entry?.post?.id === postId
                ? { ...entry, post: patchPost(entry.post) }
                : entry,
            ),
          };
        },
      );

      queryClient.setQueriesData(
        { queryKey: ["community", "profile"] },
        (old) => {
          if (!old?.posts) return old;
          return {
            ...old,
            posts: old.posts.map(patchPost),
          };
        },
      );

      queryClient.setQueriesData(
        { queryKey: ["community", "search"] },
        (old) => {
          if (!old?.posts) return old;
          return {
            ...old,
            posts: old.posts.map(patchPost),
          };
        },
      );
    },
    [queryClient],
  );

  const getPendingComments = useCallback((targetType, targetId) => {
    if (!targetType || !targetId) return [];
    return pendingCommentsRef.current.get(`${targetType}:${targetId}`) || [];
  }, []);

  const publishCommentInBackground = useCallback(
    ({
      targetType,
      targetId,
      parentId = null,
      optimisticParentId = null,
      body,
      user: authorUser,
      onCountChange,
    }) => {
      const trimmedBody = String(body || "").trim();
      if (!trimmedBody || !targetType || !targetId || !authorUser?.id) {
        return Promise.resolve({ ok: false });
      }

      const keyStr = `${targetType}:${targetId}`;
      const commentsQueryKey = communityQueryKeys.comments(
        targetType,
        targetId,
      );
      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const nowIso = new Date().toISOString();

      const optimisticComment = {
        id: tempId,
        postId: targetType === "post" ? targetId : null,
        issueId: targetType === "issue" ? targetId : null,
        parentId: optimisticParentId ?? parentId ?? null,
        body: trimmedBody,
        isEdited: false,
        editedAt: null,
        editHistoryCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
        author: {
          id: authorUser.id,
          name: authorUser.name || (isAr ? "أنت" : "You"),
          username: authorUser.username || null,
          avatarUrl: authorUser.image
            ? `/api/community/avatar/${encodeURIComponent(authorUser.id)}`
            : null,
          accountPrivacy: authorUser.accountPrivacy || "PUBLIC",
        },
        isOwner: true,
        canModerate: Boolean(mediaStatus?.canModerate),
        _optimistic: true,
      };

      const existingPending = pendingCommentsRef.current.get(keyStr) || [];
      pendingCommentsRef.current.set(keyStr, [
        ...existingPending,
        optimisticComment,
      ]);

      let optimisticCount = 1;
      queryClient.setQueryData(commentsQueryKey, (old) => {
        const prevItems = Array.isArray(old?.items) ? old.items : [];
        const nextItems = [...prevItems, optimisticComment];
        optimisticCount = nextItems.length;
        return { items: nextItems };
      });

      onCountChange?.(optimisticCount);
      if (targetType === "post") {
        syncPostCommentsCountInCaches(targetId, optimisticCount);
      }

      const removePending = () => {
        const list = pendingCommentsRef.current.get(keyStr) || [];
        const filtered = list.filter((item) => item.id !== tempId);
        if (filtered.length > 0) {
          pendingCommentsRef.current.set(keyStr, filtered);
        } else {
          pendingCommentsRef.current.delete(keyStr);
        }
      };

      const rollbackOptimistic = () => {
        removePending();
        let revertedCount = 0;
        queryClient.setQueryData(commentsQueryKey, (old) => {
          const prevItems = Array.isArray(old?.items) ? old.items : [];
          const nextItems = prevItems.filter((item) => item.id !== tempId);
          revertedCount = nextItems.length;
          return { items: nextItems };
        });
        onCountChange?.(revertedCount);
        if (targetType === "post") {
          syncPostCommentsCountInCaches(targetId, revertedCount);
        }
      };

      return (async () => {
        try {
          if (typeof navigator !== "undefined" && navigator.onLine === false) {
            throw Object.assign(new Error("OFFLINE"), { isOffline: true });
          }

          const payload =
            targetType === "post"
              ? {
                  postId: targetId,
                  parentId: parentId || undefined,
                  body: trimmedBody,
                }
              : {
                  issueId: targetId,
                  parentId: parentId || undefined,
                  body: trimmedBody,
                };

          const res = await fetch("/api/community/comments", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const json = await res.json().catch(() => ({}));

          if (!res.ok || !json?.comment) {
            rollbackOptimistic();
            const errArgs = {
              errorCode: json?.error,
              status: res.status,
              restriction: json?.restriction,
            };
            const reason = isAr
              ? formatCommentPublishErrorAr(errArgs)
              : formatCommentPublishErrorEn(errArgs);
            pushFailureToast({
              title: parentId
                ? isAr
                  ? "تعذّر نشر الرد"
                  : "Failed to post reply"
                : isAr
                  ? "تعذّر نشر التعليق"
                  : "Failed to post comment",
              message: (isAr
                ? buildCommentFailureMessageAr
                : buildCommentFailureMessageEn)({
                body: trimmedBody,
                isReply: Boolean(parentId),
                reason,
              }),
              targetType,
              targetId,
            });
            return { ok: false, reason };
          }

          removePending();
          let finalCount = 0;
          queryClient.setQueryData(commentsQueryKey, (old) => {
            const prevItems = Array.isArray(old?.items) ? old.items : [];
            let replaced = false;
            const mapped = prevItems
              .map((item) => {
                if (item.id === tempId) {
                  replaced = true;
                  return json.comment;
                }
                return item;
              })
              .filter(
                (item, idx, arr) =>
                  arr.findIndex((other) => other.id === item.id) === idx,
              );
            const nextItems = replaced
              ? mapped
              : mapped.some((item) => item.id === json.comment.id)
                ? mapped
                : [...mapped, json.comment];
            finalCount = nextItems.length;
            return { items: nextItems };
          });

          onCountChange?.(finalCount);
          if (targetType === "post") {
            syncPostCommentsCountInCaches(targetId, finalCount);
          }
          return { ok: true, comment: json.comment };
        } catch (err) {
          rollbackOptimistic();
          const errArgs = {
            isOffline:
              Boolean(err?.isOffline) ||
              (typeof navigator !== "undefined" && navigator.onLine === false),
            isNetworkError: true,
          };
          const reason = isAr
            ? formatCommentPublishErrorAr(errArgs)
            : formatCommentPublishErrorEn(errArgs);
          pushFailureToast({
            title: parentId
              ? isAr
                ? "تعذّر نشر الرد"
                : "Failed to post reply"
              : isAr
                ? "تعذّر نشر التعليق"
                : "Failed to post comment",
            message: (isAr
              ? buildCommentFailureMessageAr
              : buildCommentFailureMessageEn)({
              body: trimmedBody,
              isReply: Boolean(parentId),
              reason,
            }),
            targetType,
            targetId,
          });
          return { ok: false, reason };
        }
      })();
    },
    [
      isAr,
      mediaStatus?.canModerate,
      pushFailureToast,
      queryClient,
      syncPostCommentsCountInCaches,
    ],
  );

  const mediaContextValue = useMemo(
    () => ({
      status: mediaStatus || null,
      isLoading: mediaStatusLoading,
      refetch: refetchMediaStatus,
      openUserModeration: isSuperAdmin
        ? (uid) => setModerationUserId(uid)
        : null,
      registerHomeResetHandler,
      publishCommentInBackground,
      getPendingComments,
      commentFailureAlerts,
      dismissCommentFailureAlert,
    }),
    [
      commentFailureAlerts,
      dismissCommentFailureAlert,
      getPendingComments,
      isSuperAdmin,
      mediaStatus,
      mediaStatusLoading,
      publishCommentInBackground,
      refetchMediaStatus,
      registerHomeResetHandler,
    ],
  );

  // Full Media Ban / Media Deleted / Device Ban Wall (Study Workspace remains 100% open!)
  if (isBlockedFromMedia) {
    const block = mediaStatus?.primaryBlock || {};
    const title =
      block.kind === "DEVICE_BAN"
        ? L(
            "تم حظر هذا الجهاز من دخول الميديا",
            "This device is banned from accessing Media",
          )
        : block.kind === "MEDIA_DELETED"
          ? L(
              "تم حذف هذا الحساب من الميديا نهائياً",
              "This account has been permanently removed from Media",
            )
          : L(
              "هذا الحساب محظور حالياً من دخول الميديا",
              "This account is currently banned from accessing Media",
            );

    return (
      <div
        dir={isAr ? "rtl" : "ltr"}
        className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex items-center justify-center p-4"
      >
        <div className="w-full max-w-md rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8 text-center space-y-5 shadow-lg">
          <div className="h-14 w-14 mx-auto rounded-2xl bg-red-500/12 text-red-500 flex items-center justify-center">
            <Ban className="h-7 w-7" />
          </div>

          <div className="space-y-2">
            <h1 className="text-lg font-bold">{title}</h1>
            {block.reason && (
              <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed">
                {block.reason}
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-3.5 text-xs space-y-1.5 text-start">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">
                {L("المدة / الانتهاء:", "Duration / Expires:")}
              </span>
              <span className="font-bold text-[var(--text)]">
                {formatExpiry(block.expiresAt, isAr)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">
                {L("ملفات ومساحة المذاكرة:", "Study files & workspace:")}
              </span>
              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                {L("سليمة ومتاحة بالكامل ✓", "Intact & fully available ✓")}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-[var(--text-subtle)] leading-relaxed">
            {L(
              "هذا الإجراء يشمل الميديا فقط (المجتمع والمشاكل). يمكنك مواصلة المذاكرة والكتابة في ملفاتك وصفحاتك بشكل طبيعي تماماً.",
              "This action applies to Media only (Community & Issues). You can continue studying and writing in your files and pages normally.",
            )}
          </p>

          <Link
            href="/"
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-white px-5 py-2.5 text-sm font-semibold hover:opacity-90 transition"
          >
            <BookOpen className="h-4 w-4" />
            <span>
              {L("العودة إلى مساحة المذاكرة", "Return to Study Workspace")}
            </span>
          </Link>
        </div>
      </div>
    );
  }

  const isAdminRoute = pathname?.startsWith("/community/admin");
  const isMessagesRoute = pathname?.startsWith("/community/messages");
  const columnWidthClass = isAdminRoute
    ? "max-w-5xl"
    : isMessagesRoute
      ? "max-w-none"
      : "max-w-[640px]";

  const railItems = [
    {
      id: "feed",
      href: "/community",
      label: L("الرئيسية", "Home"),
      Icon: Compass,
      exact: true,
    },
    {
      id: "issues",
      href: "/community/issues",
      label: L("المشاكل", "Issues"),
      Icon: Bug,
    },
    {
      id: "search",
      href: "/community/search",
      label: L("بحث", "Search"),
      Icon: Search,
    },
    ...(canPost
      ? [
          {
            id: "compose",
            href: "__compose__",
            label: L("نشر جديد", "New post"),
            Icon: Plus,
            isCompose: true,
          },
        ]
      : []),
    {
      id: "messages",
      href: "/community/messages",
      label: L("الرسائل", "Messages"),
      Icon: Mail,
      badge: unreadMessages,
    },
    {
      id: "notifications",
      href: "/community/notifications",
      label: L("النشاط والإشعارات", "Activity & Notifications"),
      Icon: Bell,
      badge: unreadNotifs,
    },
    {
      id: "bookmarks",
      href: "/community/bookmarks",
      label: L("المحفوظات", "Bookmarks"),
      Icon: Bookmark,
    },
    {
      id: "profile",
      href: profileHref,
      label: L("الملف الشخصي", "Profile"),
      Icon: UserIcon,
    },
  ];

  function isNavActive(item) {
    if (item.isCompose) return false;
    if (item.id === "profile" && !user?.username) return false;
    if (item.exact) return pathname === item.href;
    return pathname?.startsWith(item.href);
  }

  const pageTitle = getHeaderTitle(pathname, isAr);
  const readOnlyLabel = isAr
    ? RESTRICTION_META.MEDIA_READ_ONLY.label
    : RESTRICTION_META.MEDIA_READ_ONLY.labelEn;

  return (
    <MediaStatusProvider value={mediaContextValue}>
      <div
        dir={isAr ? "rtl" : "ltr"}
        className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex flex-col"
      >
        {/* Desktop Slim Threads Icon Rail (Fixed Start/Right) */}
        <aside className="hidden md:flex fixed inset-y-0 start-0 z-30 w-[76px] flex-col items-center justify-between py-4 px-2">
          {/* Return to Study Workspace */}
          <Link
            href="/"
            title={L("العودة لمساحة المذاكرة", "Return to Study Workspace")}
            aria-label={L(
              "العودة لمساحة المذاكرة",
              "Return to Study Workspace",
            )}
            className="h-11 w-11 rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--text)] transition shadow-2xs"
          >
            <ArrowRight className={`h-5 w-5 ${isAr ? "" : "rotate-180"}`} />
          </Link>

          {/* Center Threads Icon Stack */}
          <nav className="flex flex-col items-center gap-1.5">
            {railItems.map((item) => {
              const Icon = item.Icon;
              if (item.isCompose) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.label}
                    aria-label={item.label}
                    onClick={() =>
                      user
                        ? setComposerOpen(true)
                        : router.push("/login?next=/community")
                    }
                    className="h-12 w-14 my-1 rounded-2xl bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text)] flex items-center justify-center transition cursor-pointer"
                  >
                    <Icon className="h-5 w-5" />
                  </button>
                );
              }

              const active = isNavActive(item);
              const isFeedItem = item.id === "feed";
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  scroll={isFeedItem ? false : undefined}
                  onClick={isFeedItem ? handleHomeNavClick : undefined}
                  title={item.label}
                  aria-label={item.label}
                  className={`relative h-11 w-14 rounded-2xl flex items-center justify-center transition ${
                    active
                      ? "text-[var(--text)] bg-[var(--surface-hover)]"
                      : "text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]/70"
                  }`}
                >
                  <Icon
                    className="h-[21px] w-[21px]"
                    strokeWidth={active ? 2.4 : 1.9}
                  />
                  {item.badge > 0 && (
                    <span className="absolute top-2 end-2.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-[var(--bg)]" />
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Bottom Icons: Quiet Admin Hub Icon (Staff Only) + Settings */}
          <div className="flex flex-col items-center gap-1.5">
            {canModerate && (
              <Link
                href="/community/admin"
                title={
                  isSuperAdmin
                    ? L("لوحة الإدارة", "Admin Panel")
                    : L("لوحة الإشراف", "Moderation Panel")
                }
                aria-label={
                  isSuperAdmin
                    ? L("لوحة الإدارة", "Admin Panel")
                    : L("لوحة الإشراف", "Moderation Panel")
                }
                className={`h-10 w-11 rounded-2xl flex items-center justify-center transition ${
                  isAdminRoute
                    ? "text-emerald-600 bg-emerald-500/12"
                    : "text-[var(--text-subtle)] hover:text-emerald-600 hover:bg-[var(--surface-hover)]"
                }`}
              >
                <Shield className="h-[19px] w-[19px]" />
              </Link>
            )}
            <Link
              href="/community/settings"
              title={L("إعدادات المجتمع", "Community Settings")}
              aria-label={L("إعدادات المجتمع", "Community Settings")}
              className={`h-10 w-11 rounded-2xl flex items-center justify-center transition ${
                pathname?.startsWith("/community/settings")
                  ? "text-[var(--text)] bg-[var(--surface-hover)]"
                  : "text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
              }`}
            >
              <Settings className="h-5 w-5" />
            </Link>
          </div>
        </aside>

        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-30 md:hidden border-b border-[var(--border)] bg-[var(--bg)]/90 backdrop-blur-md px-3.5 h-14 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)]"
          >
            <ArrowRight className={`h-3.5 w-3.5 ${isAr ? "" : "rotate-180"}`} />
            <span>{L("المذاكرة", "Study")}</span>
          </Link>

          <button
            type="button"
            onClick={handleHeaderTitleClick}
            title={L("العودة لأول الصفحة", "Back to top")}
            aria-label={pageTitle}
            className="px-2.5 py-1 rounded-xl text-sm font-bold hover:bg-[var(--surface-hover)] active:scale-[0.98] transition cursor-pointer"
          >
            {pageTitle}
          </button>

          <div className="flex items-center gap-1">
            {canModerate && (
              <Link
                href="/community/admin"
                aria-label={L("لوحة الإدارة", "Admin Panel")}
                className={`h-8 w-8 rounded-full flex items-center justify-center ${
                  isAdminRoute
                    ? "text-emerald-600 bg-emerald-500/12"
                    : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                <Shield className="h-4 w-4" />
              </Link>
            )}
            <Link
              href="/community/settings"
              aria-label={L("الإعدادات", "Settings")}
              className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
            >
              <Settings className="h-4 w-4" />
            </Link>
          </div>
        </header>

        {/* Desktop Top Centered Page Header (hidden on full-bleed Messages view) */}
        {!isMessagesRoute && (
          <div className="hidden md:flex sticky top-0 z-20 h-14 items-center justify-center bg-[var(--bg)]/90 backdrop-blur-md ps-[76px]">
            <div
              className={`w-full ${columnWidthClass} px-4 flex items-center justify-between`}
            >
              <div className="w-20" />
              <button
                type="button"
                onClick={handleHeaderTitleClick}
                title={L("العودة لأول الصفحة", "Back to top")}
                aria-label={pageTitle}
                className="px-3 py-1.5 rounded-xl text-[15px] font-bold tracking-tight hover:bg-[var(--surface-hover)] active:scale-[0.98] transition cursor-pointer"
              >
                {pageTitle}
              </button>
              <div className="w-20 flex justify-end">
                {!user && (
                  <Link
                    href="/login?next=/community"
                    className="rounded-xl bg-[var(--text)] text-[var(--bg)] px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 transition"
                  >
                    {L("دخول", "Sign in")}
                  </Link>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Calm Non-Intrusive Read-Only Strip (only when user has MEDIA_READ_ONLY) */}
        {isReadOnly && (
          <div className="w-full md:ps-[76px] px-3 sm:px-4 pb-2">
            <div
              className={`w-full ${columnWidthClass} mx-auto rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400`}
            >
              <Eye className="h-4 w-4 shrink-0" />
              <span>
                {isAr ? (
                  <>
                    حسابك في <strong>{readOnlyLabel}</strong> في الميديا حالياً
                    (محظور من النشر والتفاعل حتى{" "}
                    {formatExpiry(
                      mediaStatus?.restrictionsByType?.MEDIA_READ_ONLY
                        ?.expiresAt,
                      true,
                    )}
                    ).
                  </>
                ) : (
                  <>
                    Your account is currently in{" "}
                    <strong>{readOnlyLabel}</strong> in Media (posting and
                    interactions disabled until{" "}
                    {formatExpiry(
                      mediaStatus?.restrictionsByType?.MEDIA_READ_ONLY
                        ?.expiresAt,
                      false,
                    )}
                    ).
                  </>
                )}
              </span>
            </div>
          </div>
        )}

        {/* Main Centered Column (full-bleed split canvas for Messages) */}
        <main
          className={`flex-1 w-full md:ps-[76px] ${
            isMessagesRoute
              ? "pb-14 md:pb-0 px-0"
              : "pb-20 md:pb-10 px-0 sm:px-4"
          }`}
        >
          <div className={`w-full ${columnWidthClass} mx-auto`}>{children}</div>
        </main>

        {/* Desktop Floating Bottom-End New Post Button (hidden on admin/issues/messages or when post-banned) */}
        {user &&
          canPost &&
          !isAdminRoute &&
          !isMessagesRoute &&
          !pathname?.startsWith("/community/issues") && (
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              title={L("منشور جديد", "New post")}
              aria-label={L("منشور جديد", "New post")}
              className="hidden md:flex fixed bottom-6 end-6 z-30 h-14 w-16 rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text)] items-center justify-center shadow-lg transition hover:scale-[1.03] cursor-pointer"
            >
              <Plus className="h-6 w-6" />
            </button>
          )}

        {/* Mobile Fixed 5-Icon Bottom Bar */}
        <nav className="fixed bottom-0 inset-x-0 z-30 md:hidden border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-md h-14 px-2 flex items-center justify-around">
          {[
            {
              id: "m-feed",
              href: "/community",
              label: L("الرئيسية", "Home"),
              Icon: Compass,
              exact: true,
            },
            {
              id: "m-issues",
              href: "/community/issues",
              label: L("المشاكل", "Issues"),
              Icon: Bug,
            },
            ...(canPost
              ? [
                  {
                    id: "m-compose",
                    href: "__compose__",
                    label: L("نشر", "Post"),
                    Icon: Plus,
                    isCompose: true,
                  },
                ]
              : [
                  {
                    id: "m-search",
                    href: "/community/search",
                    label: L("بحث", "Search"),
                    Icon: Search,
                  },
                ]),
            {
              id: "m-messages",
              href: "/community/messages",
              label: L("الرسائل", "Messages"),
              Icon: Mail,
              badge: unreadMessages,
            },
            {
              id: "m-profile",
              href: profileHref,
              label: L("ملفي", "Profile"),
              Icon: UserIcon,
              badge: unreadNotifs,
            },
          ].map((tab) => {
            const Icon = tab.Icon;
            if (tab.isCompose) {
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() =>
                    user
                      ? setComposerOpen(true)
                      : router.push("/login?next=/community")
                  }
                  aria-label={L("نشر جديد", "New post")}
                  className="h-10 w-12 rounded-xl bg-[var(--surface-muted)] text-[var(--text)] flex items-center justify-center cursor-pointer"
                >
                  <Icon className="h-5 w-5" />
                </button>
              );
            }
            const active = isNavActive(tab);
            const isMobileFeedTab = tab.id === "m-feed";
            return (
              <Link
                key={tab.id}
                href={tab.href}
                scroll={isMobileFeedTab ? false : undefined}
                onClick={isMobileFeedTab ? handleHomeNavClick : undefined}
                aria-label={tab.label}
                className={`relative h-10 w-12 flex items-center justify-center ${
                  active ? "text-[var(--text)]" : "text-[var(--text-subtle)]"
                }`}
              >
                <Icon
                  className="h-[22px] w-[22px]"
                  strokeWidth={active ? 2.4 : 1.9}
                />
                {tab.badge > 0 && (
                  <span className="absolute top-1.5 end-2 h-2 w-2 rounded-full bg-red-500" />
                )}
              </Link>
            );
          })}
        </nav>

        <CreatePostModal
          open={composerOpen}
          onClose={() => setComposerOpen(false)}
        />

        {isSuperAdmin && (
          <ModerationUserModal
            open={Boolean(moderationUserId)}
            userId={moderationUserId}
            onClose={() => setModerationUserId(null)}
          />
        )}

        {/* Top-Layer Manual Popover for Background Comment Publish Errors (renders above open <dialog> modals) */}
        <div
          ref={toastPopoverRef}
          popover="manual"
          role="alert"
          aria-live="assertive"
          dir={isAr ? "rtl" : "ltr"}
          className="nosha-toast-layer"
        >
          {commentFailureAlerts.length > 0 && (
            <div className="space-y-2">
              {commentFailureAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className="pointer-events-auto flex items-start gap-2.5 rounded-2xl border border-red-500/35 bg-[var(--surface)] px-3.5 py-3 shadow-2xl text-xs"
                >
                  <div className="h-7 w-7 rounded-xl bg-red-500/12 text-red-500 flex items-center justify-center shrink-0 mt-0.5">
                    <AlertCircle className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-bold text-red-600 dark:text-red-400">
                      {alert.title}
                    </div>
                    <p className="text-[11.5px] leading-relaxed text-[var(--text)] break-words">
                      {alert.message}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissCommentFailureAlert(alert.id)}
                    aria-label={L("إغلاق التنبيه", "Dismiss alert")}
                    className="h-6 w-6 rounded-lg flex items-center justify-center text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] shrink-0 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </MediaStatusProvider>
  );
}
