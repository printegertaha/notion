"use client";

import { Bell } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useSmartUnreadPolling } from "@/hooks/useSmartUnreadPolling.js";
import { WORKSPACE_INBOX_DRAWER_ID } from "@/components/community/WorkspaceInboxDrawer.jsx";

/**
 * Compact Shared-Link Inbox & Notifications trigger button in the Sidebar top bar.
 * Opens the Top-Layer slide-out WorkspaceInboxDrawer right beside the Sidebar.
 */
export default function WorkspaceInboxBell() {
  const { user, lang, inboxOpen, setInboxOpen, setMobileDrawerOpen } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);

  const { data: unread } = useSmartUnreadPolling({
    enabled: Boolean(user?.id),
    mode: "workspace",
  });

  const totalUnread = Number(unread?.totalUnread || 0);

  function handleToggle() {
    const nextOpen = !inboxOpen;
    setInboxOpen(nextOpen);
    if (nextOpen && typeof window !== "undefined" && window.innerWidth < 768) {
      setMobileDrawerOpen(false);
    }
  }

  return (
    <button
      type="button"
      data-inbox-trigger="true"
      onClick={handleToggle}
      aria-expanded={inboxOpen}
      aria-controls={WORKSPACE_INBOX_DRAWER_ID}
      aria-label={L("صندوق الإشعارات والرسائل", "Links & Notifications Inbox")}
      title={L("صندوق الإشعارات والرسائل", "Links & Notifications Inbox")}
      className={`relative h-7 w-7 flex items-center justify-center rounded-[5px] cursor-pointer transition-colors shrink-0 ${
        inboxOpen
          ? "bg-[var(--surface-active)] text-[var(--text)]"
          : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
      }`}
    >
      <Bell className="h-4 w-4" aria-hidden="true" />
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
  );
}
