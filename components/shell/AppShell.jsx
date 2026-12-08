"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ChevronsRight, Menu, WifiOff } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useWorkspaceShell } from "@/components/shell/WorkspaceShellHost.jsx";
import Sidebar from "@/components/shell/Sidebar.jsx";
import PopupStackManager from "@/components/popups/PopupStackManager.jsx";
import GlobalSearchModal from "@/components/search/GlobalSearchModal.jsx";
import ImportExportModal from "@/components/importExport/ImportExportModal.jsx";
import ConflictResolutionModal from "@/components/shell/ConflictResolutionModal.jsx";
import { WorkspaceShellSkeleton } from "@/components/common/Skeleton.jsx";
import WorkspaceInboxDrawer from "@/components/community/WorkspaceInboxDrawer.jsx";

function StandaloneAppShell({
  children,
  currentPageId = null,
  breadcrumbs = null,
  topbarExtra = null,
  hideTopbar = false,
}) {
  const router = useRouter();
  const {
    user,
    authReady,
    t,
    sidebarOpen,
    toggleSidebar,
    mobileDrawerOpen,
    setMobileDrawerOpen,
    isOffline,
  } = useApp();

  useEffect(() => {
    if (authReady && !user) {
      router.replace("/login");
    }
  }, [authReady, router, user]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") setMobileDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileDrawerOpen, setMobileDrawerOpen]);

  if (!authReady || !user) {
    return <WorkspaceShellSkeleton />;
  }

  const showPageHeader = !hideTopbar && Boolean(breadcrumbs || topbarExtra);

  return (
    <div className="h-dvh overflow-hidden print:h-auto print:overflow-visible flex bg-[var(--bg)] text-[var(--text)]">
      <aside
        className={`no-print hidden md:block h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out ${
          sidebarOpen ? "w-[240px]" : "w-0"
        }`}
      >
        <div className="w-[240px] h-full">
          <Sidebar />
        </div>
      </aside>

      {mobileDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setMobileDrawerOpen(false)}
          className="fixed inset-0 z-50 md:hidden bg-black/40 flex"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[260px] max-w-[82vw] h-full shadow-2xl"
          >
            <Sidebar onCloseMobile={() => setMobileDrawerOpen(false)} />
          </div>
        </div>
      )}

      <div className="flex-1 min-w-0 h-full overflow-y-auto print:h-auto print:overflow-visible flex flex-col">
        {showPageHeader ? (
          <header className="no-print sticky top-0 z-30 h-[45px] shrink-0 bg-[var(--bg)]/95 backdrop-blur px-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Open menu"
                className="md:hidden h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
              >
                <Menu className="h-4 w-4" />
              </button>

              {!sidebarOpen && (
                <button
                  type="button"
                  data-sidebar-toggle="true"
                  onClick={toggleSidebar}
                  aria-label={t.sidebar.expandSidebar}
                  title={`${t.sidebar.expandSidebar} (Ctrl+\\)`}
                  className="hidden md:flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
                >
                  <ChevronsRight className="h-4 w-4 rtl:rotate-180" />
                </button>
              )}

              {breadcrumbs && <div className="min-w-0 truncate">{breadcrumbs}</div>}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {isOffline && (
                <span className="hidden sm:inline-flex items-center gap-1 rounded-[5px] bg-[var(--surface-muted)] text-[var(--text-muted)] px-2 py-0.5 text-[11px]">
                  <WifiOff className="h-3 w-3" />
                  <span>{t.common.offlineBanner}</span>
                </span>
              )}
              {topbarExtra}
            </div>
          </header>
        ) : (
          <>
            {!mobileDrawerOpen && (
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Open menu"
                className="no-print md:hidden fixed top-2.5 start-2.5 z-30 h-8 w-8 flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
              >
                <Menu className="h-4 w-4" />
              </button>
            )}

            {!sidebarOpen && (
              <button
                type="button"
                data-sidebar-toggle="true"
                onClick={toggleSidebar}
                aria-label={t.sidebar.expandSidebar}
                title={`${t.sidebar.expandSidebar} (Ctrl+\\)`}
                className="no-print hidden md:flex fixed top-2.5 start-2.5 z-30 h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-muted)] opacity-70 hover:opacity-100 hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition cursor-pointer"
              >
                <ChevronsRight className="h-4 w-4 rtl:rotate-180" />
              </button>
            )}

            {isOffline && (
              <span className="no-print fixed top-2.5 end-3 z-30 hidden sm:inline-flex items-center gap-1 rounded-[5px] bg-[var(--surface-muted)] text-[var(--text-muted)] px-2 py-0.5 text-[11px]">
                <WifiOff className="h-3 w-3" />
                <span>{t.common.offlineBanner}</span>
              </span>
            )}
          </>
        )}

        <main className="flex-1 min-w-0">{children}</main>
      </div>

      <PopupStackManager />
      <WorkspaceInboxDrawer />
      <GlobalSearchModal currentPageId={currentPageId} />
      <ImportExportModal currentPageId={currentPageId} />
      <ConflictResolutionModal />
    </div>
  );
}

/**
 * Workspace shell wrapper.
 * When inside the persistent RootLayout WorkspaceShellHost, portals breadcrumbs & topbarExtra
 * into the already-mounted topbar so Sidebar, modals, popups, and page chrome NEVER unmount
 * across route transitions.
 */
export default function AppShell({
  children,
  currentPageId = null,
  breadcrumbs = null,
  topbarExtra = null,
  hideTopbar = false,
}) {
  const host = useWorkspaceShell();
  const hasHeaderContent = Boolean(breadcrumbs || topbarExtra);
  const effectiveHideTopbar = Boolean(hideTopbar || !hasHeaderContent);

  useEffect(() => {
    if (!host?.active) return undefined;
    host.updateShellConfig({
      hideTopbar: effectiveHideTopbar,
      currentPageId,
    });
    return () => {
      host.updateShellConfig({
        hideTopbar: null,
        currentPageId: null,
      });
    };
  }, [currentPageId, effectiveHideTopbar, host]);

  if (!host?.active) {
    return (
      <StandaloneAppShell
        currentPageId={currentPageId}
        breadcrumbs={breadcrumbs}
        topbarExtra={topbarExtra}
        hideTopbar={hideTopbar}
      >
        {children}
      </StandaloneAppShell>
    );
  }

  return (
    <>
      {!effectiveHideTopbar && breadcrumbs && host.breadcrumbsSlot
        ? createPortal(breadcrumbs, host.breadcrumbsSlot)
        : null}
      {!effectiveHideTopbar && topbarExtra && host.topbarExtraSlot
        ? createPortal(topbarExtra, host.topbarExtraSlot)
        : null}
      {children}
    </>
  );
}
