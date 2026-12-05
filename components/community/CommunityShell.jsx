"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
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
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useSmartUnreadPolling } from "@/hooks/useSmartUnreadPolling.js";
import { communityQueryKeys } from "@/lib/community/queryKeys.js";
import CreatePostModal from "@/components/community/CreatePostModal.jsx";
import { MediaStatusProvider } from "@/components/community/MediaStatusContext.jsx";
import ModerationUserModal from "@/components/admin/ModerationUserModal.jsx";

function getHeaderTitle(pathname) {
  if (!pathname || pathname === "/community") return "الرئيسية";
  if (pathname.startsWith("/community/issues")) return "المشاكل";
  if (pathname.startsWith("/community/admin")) return "لوحة الإدارة";
  if (pathname.startsWith("/community/search")) return "بحث";
  if (pathname.startsWith("/community/messages")) return "الرسائل";
  if (pathname.startsWith("/community/notifications")) return "النشاط";
  if (pathname.startsWith("/community/bookmarks")) return "المحفوظات";
  if (pathname.startsWith("/community/settings")) return "الإعدادات";
  if (pathname.startsWith("/community/u/")) return "الملف الشخصي";
  return "مجتمع نوشه";
}

function formatExpiryAr(iso) {
  if (!iso) return "دائم (بدون تاريخ انتهاء)";
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      dateStyle: "long",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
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
  const { user } = useApp();
  const [composerOpen, setComposerOpen] = useState(false);
  const [moderationUserId, setModerationUserId] = useState(null);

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

  const mediaContextValue = useMemo(
    () => ({
      status: mediaStatus || null,
      isLoading: mediaStatusLoading,
      refetch: refetchMediaStatus,
      openUserModeration: isSuperAdmin
        ? (uid) => setModerationUserId(uid)
        : null,
    }),
    [isSuperAdmin, mediaStatus, mediaStatusLoading, refetchMediaStatus],
  );

  // Full Media Ban / Media Deleted / Device Ban Wall (Study Workspace remains 100% open!)
  if (isBlockedFromMedia) {
    const block = mediaStatus?.primaryBlock || {};
    const title =
      block.kind === "DEVICE_BAN"
        ? "تم حظر هذا الجهاز من دخول الميديا"
        : block.kind === "MEDIA_DELETED"
          ? "تم حذف هذا الحساب من الميديا نهائياً"
          : "هذا الحساب محظور حالياً من دخول الميديا";

    return (
      <div
        dir="rtl"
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
              <span className="text-[var(--text-muted)]">المدة / الانتهاء:</span>
              <span className="font-bold text-[var(--text)]">
                {formatExpiryAr(block.expiresAt)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">ملفات ومساحة المذاكرة:</span>
              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                سليمة ومتاحة بالكامل ✓
              </span>
            </div>
          </div>

          <p className="text-[11px] text-[var(--text-subtle)] leading-relaxed">
            هذا الإجراء يشمل الميديا فقط (المجتمع والمشاكل). يمكنك مواصلة المذاكرة والكتابة في ملفاتك وصفحاتك بشكل طبيعي تماماً.
          </p>

          <Link
            href="/"
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-white px-5 py-2.5 text-sm font-semibold hover:opacity-90 transition"
          >
            <BookOpen className="h-4 w-4" />
            <span>العودة إلى مساحة المذاكرة</span>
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
    { id: "feed", href: "/community", label: "الرئيسية", Icon: Compass, exact: true },
    { id: "issues", href: "/community/issues", label: "المشاكل", Icon: Bug },
    { id: "search", href: "/community/search", label: "بحث", Icon: Search },
    ...(canPost
      ? [{ id: "compose", href: "__compose__", label: "نشر جديد", Icon: Plus, isCompose: true }]
      : []),
    {
      id: "messages",
      href: "/community/messages",
      label: "الرسائل",
      Icon: Mail,
      badge: unreadMessages,
    },
    {
      id: "notifications",
      href: "/community/notifications",
      label: "النشاط والإشعارات",
      Icon: Bell,
      badge: unreadNotifs,
    },
    { id: "bookmarks", href: "/community/bookmarks", label: "المحفوظات", Icon: Bookmark },
    { id: "profile", href: profileHref, label: "الملف الشخصي", Icon: UserIcon },
  ];

  function isNavActive(item) {
    if (item.isCompose) return false;
    if (item.id === "profile" && !user?.username) return false;
    if (item.exact) return pathname === item.href;
    return pathname?.startsWith(item.href);
  }

  const pageTitle = getHeaderTitle(pathname);

  return (
    <MediaStatusProvider value={mediaContextValue}>
      <div
        dir="rtl"
        className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex flex-col"
      >
        {/* Desktop Slim Threads Icon Rail (Fixed Start/Right) */}
        <aside className="hidden md:flex fixed inset-y-0 start-0 z-30 w-[76px] flex-col items-center justify-between py-4 px-2">
          {/* Return to Study Workspace */}
          <Link
            href="/"
            title="العودة لمساحة المذاكرة"
            aria-label="العودة لمساحة المذاكرة"
            className="h-11 w-11 rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--text)] transition shadow-2xs"
          >
            <ArrowRight className="h-5 w-5" />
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
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  title={item.label}
                  aria-label={item.label}
                  className={`relative h-11 w-14 rounded-2xl flex items-center justify-center transition ${
                    active
                      ? "text-[var(--text)] bg-[var(--surface-hover)]"
                      : "text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]/70"
                  }`}
                >
                  <Icon className="h-[21px] w-[21px]" strokeWidth={active ? 2.4 : 1.9} />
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
                title={isSuperAdmin ? "لوحة الإدارة" : "لوحة الإشراف"}
                aria-label={isSuperAdmin ? "لوحة الإدارة" : "لوحة الإشراف"}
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
              title="إعدادات المجتمع"
              aria-label="إعدادات المجتمع"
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
            <ArrowRight className="h-3.5 w-3.5" />
            <span>المذاكرة</span>
          </Link>

          <span className="text-sm font-bold">{pageTitle}</span>

          <div className="flex items-center gap-1">
            {canModerate && (
              <Link
                href="/community/admin"
                aria-label="لوحة الإدارة"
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
              aria-label="الإعدادات"
              className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
            >
              <Settings className="h-4 w-4" />
            </Link>
          </div>
        </header>

        {/* Desktop Top Centered Page Header (hidden on full-bleed Messages view) */}
        {!isMessagesRoute && (
          <div className="hidden md:flex sticky top-0 z-20 h-14 items-center justify-center bg-[var(--bg)]/90 backdrop-blur-md ps-[76px]">
            <div className={`w-full ${columnWidthClass} px-4 flex items-center justify-between`}>
              <div className="w-20" />
              <span className="text-[15px] font-bold tracking-tight">{pageTitle}</span>
              <div className="w-20 flex justify-end">
                {!user && (
                  <Link
                    href="/login?next=/community"
                    className="rounded-xl bg-[var(--text)] text-[var(--bg)] px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 transition"
                  >
                    دخول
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
                حسابك في <strong>وضع التصفح فقط</strong> في الميديا حالياً (محظور من النشر والتفاعل حتى{" "}
                {formatExpiryAr(mediaStatus?.restrictionsByType?.MEDIA_READ_ONLY?.expiresAt)}).
              </span>
            </div>
          </div>
        )}

        {/* Main Centered Column (full-bleed split canvas for Messages) */}
        <main
          className={`flex-1 w-full md:ps-[76px] ${
            isMessagesRoute ? "pb-14 md:pb-0 px-0" : "pb-20 md:pb-10 px-0 sm:px-4"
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
            title="منشور جديد"
            aria-label="منشور جديد"
            className="hidden md:flex fixed bottom-6 end-6 z-30 h-14 w-16 rounded-2xl border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text)] items-center justify-center shadow-lg transition hover:scale-[1.03] cursor-pointer"
          >
            <Plus className="h-6 w-6" />
          </button>
        )}

        {/* Mobile Fixed 5-Icon Bottom Bar */}
        <nav className="fixed bottom-0 inset-x-0 z-30 md:hidden border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-md h-14 px-2 flex items-center justify-around">
          {[
            { id: "m-feed", href: "/community", label: "الرئيسية", Icon: Compass, exact: true },
            { id: "m-issues", href: "/community/issues", label: "المشاكل", Icon: Bug },
            ...(canPost
              ? [{ id: "m-compose", href: "__compose__", label: "نشر", Icon: Plus, isCompose: true }]
              : [{ id: "m-search", href: "/community/search", label: "بحث", Icon: Search }]),
            {
              id: "m-messages",
              href: "/community/messages",
              label: "الرسائل",
              Icon: Mail,
              badge: unreadMessages,
            },
            {
              id: "m-profile",
              href: profileHref,
              label: "ملفي",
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
                  aria-label="نشر جديد"
                  className="h-10 w-12 rounded-xl bg-[var(--surface-muted)] text-[var(--text)] flex items-center justify-center cursor-pointer"
                >
                  <Icon className="h-5 w-5" />
                </button>
              );
            }
            const active = isNavActive(tab);
            return (
              <Link
                key={tab.id}
                href={tab.href}
                aria-label={tab.label}
                className={`relative h-10 w-12 flex items-center justify-center ${
                  active ? "text-[var(--text)]" : "text-[var(--text-subtle)]"
                }`}
              >
                <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.4 : 1.9} />
                {tab.badge > 0 && (
                  <span className="absolute top-1.5 end-2 h-2 w-2 rounded-full bg-red-500" />
                )}
              </Link>
            );
          })}
        </nav>

        <CreatePostModal open={composerOpen} onClose={() => setComposerOpen(false)} />

        {isSuperAdmin && (
          <ModerationUserModal
            open={Boolean(moderationUserId)}
            userId={moderationUserId}
            onClose={() => setModerationUserId(null)}
          />
        )}
      </div>
    </MediaStatusProvider>
  );
}
