"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronsRight, Menu, WifiOff } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import Sidebar from "@/components/shell/Sidebar.jsx";
import PopupStackManager from "@/components/popups/PopupStackManager.jsx";
import GlobalSearchModal from "@/components/search/GlobalSearchModal.jsx";
import ImportExportModal from "@/components/importExport/ImportExportModal.jsx";
import ConflictResolutionModal from "@/components/shell/ConflictResolutionModal.jsx";
import { WorkspaceShellSkeleton } from "@/components/common/Skeleton.jsx";
import WorkspaceInboxDrawer from "@/components/community/WorkspaceInboxDrawer.jsx";

const WorkspaceShellContext = createContext(null);

export function useWorkspaceShell() {
  return useContext(WorkspaceShellContext);
}

/**
 * Routes that share the single persistent Nosha workspace shell (Sidebar, topbar, modals, popups).
 * Keeping this shell mounted above page routes prevents Sidebar & chrome unmounts on navigation.
 */
export function isWorkspaceRoute(pathname) {
  if (!pathname) return false;
  if (pathname === "/" || pathname === "/settings" || pathname === "/trash") {
    return true;
  }
  if (pathname.startsWith("/database/")) {
    return true;
  }
  if (pathname.startsWith("/page/") && !pathname.endsWith("/print")) {
    return true;
  }
  return false;
}

function extractPageIdFromPath(pathname) {
  if (!pathname || !pathname.startsWith("/page/") || pathname.endsWith("/print")) {
    return null;
  }
  const rest = pathname.slice("/page/".length);
  const seg = rest.split("/")[0];
  return seg ? decodeURIComponent(seg) : null;
}

export default function WorkspaceShellHost({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const isWorkspace = isWorkspaceRoute(pathname);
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

  const scrollContainerRef = useRef(null);
  const [breadcrumbsSlot, setBreadcrumbsSlot] = useState(null);
  const [topbarExtraSlot, setTopbarExtraSlot] = useState(null);
  const [shellConfig, setShellConfig] = useState({
    hideTopbar: null,
    currentPageId: null,
  });

  const updateShellConfig = useCallback((next) => {
    setShellConfig((prev) => {
      const nextHide =
        next && "hideTopbar" in next ? next.hideTopbar : prev.hideTopbar;
      const nextPageId =
        next && "currentPageId" in next ? next.currentPageId : prev.currentPageId;
      if (prev.hideTopbar === nextHide && prev.currentPageId === nextPageId) {
        return prev;
      }
      return { hideTopbar: nextHide, currentPageId: nextPageId };
    });
  }, []);

  useEffect(() => {
    if (!isWorkspace) return;
    if (authReady && !user) {
      router.replace("/login");
    }
  }, [authReady, isWorkspace, router, user]);

  useEffect(() => {
    if (!isWorkspace || !mobileDrawerOpen) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setMobileDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isWorkspace, mobileDrawerOpen, setMobileDrawerOpen]);

  // Reset only the main page scroll container when changing routes (Sidebar scroll stays intact)
  useEffect(() => {
    if (!isWorkspace) return;
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [isWorkspace, pathname]);

  const contextValue = useMemo(
    () =>
      isWorkspace
        ? {
            active: true,
            breadcrumbsSlot,
            topbarExtraSlot,
            updateShellConfig,
          }
        : null,
    [breadcrumbsSlot, isWorkspace, topbarExtraSlot, updateShellConfig],
  );

  if (!isWorkspace) {
    return children;
  }

  if (!authReady || !user) {
    return <WorkspaceShellSkeleton />;
  }

  const routePageId = extractPageIdFromPath(pathname);
  const defaultHideTopbar = !routePageId;
  const effectiveHideTopbar =
    shellConfig.hideTopbar !== null ? shellConfig.hideTopbar : defaultHideTopbar;
  const effectivePageId = shellConfig.currentPageId ?? routePageId;
  const showPageHeader = !effectiveHideTopbar;

  return (
    <WorkspaceShellContext.Provider value={contextValue}>
      <div className="h-dvh overflow-hidden print:h-auto print:overflow-visible flex bg-[var(--bg)] text-[var(--text)]">
        {/* Desktop Collapsible Notion Sidebar — persistently mounted across all workspace routes */}
        <aside
          className={`no-print hidden md:block h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out ${
            sidebarOpen ? "w-[240px]" : "w-0"
          }`}
        >
          <div className="w-[240px] h-full">
            <Sidebar />
          </div>
        </aside>

        {/* Mobile / Tablet Slide-over Drawer */}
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

        <div
          ref={scrollContainerRef}
          className="flex-1 min-w-0 h-full overflow-y-auto print:h-auto print:overflow-visible flex flex-col"
        >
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

                <div ref={setBreadcrumbsSlot} className="min-w-0 truncate" />
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isOffline && (
                  <span className="hidden sm:inline-flex items-center gap-1 rounded-[5px] bg-[var(--surface-muted)] text-[var(--text-muted)] px-2 py-0.5 text-[11px]">
                    <WifiOff className="h-3 w-3" />
                    <span>{t.common.offlineBanner}</span>
                  </span>
                )}
                <div
                  ref={setTopbarExtraSlot}
                  className="flex items-center gap-1 shrink-0"
                />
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

          <main className="flex-1 min-w-0">
            {routePageId ? (
              children
            ) : (
              <div key={pathname} className="nosha-page-enter">
                {children}
              </div>
            )}
          </main>
        </div>

        <PopupStackManager />
        <WorkspaceInboxDrawer />
        <GlobalSearchModal currentPageId={effectivePageId} />
        <ImportExportModal currentPageId={effectivePageId} />
        <ConflictResolutionModal />
      </div>
    </WorkspaceShellContext.Provider>
  );
}
