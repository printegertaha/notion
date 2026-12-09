"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import PageIcon from "@/components/common/PageIcon.jsx";
import SignOutConfirmModal from "@/components/common/SignOutConfirmModal.jsx";
import UserAvatar from "@/components/common/UserAvatar.jsx";
import WorkspaceInboxBell from "@/components/community/WorkspaceInboxBell.jsx";
import {
  Archive,
  Bug,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  CopyPlus,
  Database,
  Download,
  FileText,
  FileUp,
  FolderDown,
  Globe,
  Home,
  Link2,
  LogOut,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
  Shield,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useContextMenu } from "@/components/contextMenu/ContextMenuProvider.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import {
  createLocalDatabase,
  createLocalPage,
  duplicateLocalPage,
  movePageInTree,
  resolvePostDeleteRoute,
  softDeleteLocalPage,
  updateLocalPageMeta,
} from "@/lib/local/actions.js";
import {
  buildSidebarTree,
  generateSortKeyBetween,
  isRouteAffectedByDeletedPages,
} from "@/lib/pages/tree.js";
import { clampMenuPosition } from "@/lib/contextMenu/helpers.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  buildSelectedPagesExportFiles,
  buildSelectedPagesZip,
  sanitizeExportFilename,
} from "@/lib/importExport/exporters.js";

const INITIAL_VISIBLE_ROOT_PAGES = 10;

function getExpandedStorageKey(userId) {
  return `nosha:sidebar-expanded:${userId || "default"}`;
}

function readPersistedExpandedIds(userId) {
  if (typeof window === "undefined" || !userId) return new Set();
  try {
    const raw = window.localStorage.getItem(getExpandedStorageKey(userId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((id) => typeof id === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

function writePersistedExpandedIds(userId, nextSet, sourceId = null) {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.localStorage.setItem(
      getExpandedStorageKey(userId),
      JSON.stringify(Array.from(nextSet)),
    );
    window.dispatchEvent(
      new CustomEvent("nosha:sidebar-expanded-changed", {
        detail: { userId, ids: Array.from(nextSet), sourceId },
      }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function TreeItem({
  node,
  depth = 0,
  pathname,
  expandedIds,
  toggleExpand,
  onAddSubpage,
  onDragStartPage,
  onDropOnPage,
  activeMenuPageId,
  onTogglePageMenu,
  renamingPageId,
  renameDraft,
  setRenameDraft,
  onCommitRename,
  onCancelRename,
  onOpenContextMenu,
  showCheckboxes,
  selectedPageSet,
  onToggleSelectPage,
  onPageLinkClick,
  setHoveredPageId,
  t,
  onNavigate,
}) {
  const isExpanded = expandedIds.has(node.id);
  const isActive = pathname === `/page/${node.id}`;
  const isMenuOpen = activeMenuPageId === node.id;
  const isRenaming = renamingPageId === node.id;
  const hasChildren =
    (node.children?.length || 0) > 0 || (node.linkShortcuts?.length || 0) > 0;
  const isSelected = Boolean(selectedPageSet?.has(node.id));

  return (
    <div className="relative">
      <div
        draggable={!isRenaming}
        onMouseEnter={() => setHoveredPageId?.(node.id)}
        onMouseLeave={() =>
          setHoveredPageId?.((prev) => (prev === node.id ? null : prev))
        }
        onContextMenu={(e) => {
          if (isRenaming) return;
          e.preventDefault();
          e.stopPropagation();
          onOpenContextMenu(e, node);
        }}
        onDragStart={(e) => {
          e.stopPropagation();
          onDragStartPage(node.id);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onDropOnPage(node.id);
        }}
        style={{ paddingInlineStart: `${6 + depth * 14}px` }}
        className={`group flex items-center gap-1 rounded-[6px] pe-1 h-[28px] text-[14px] transition-colors ${
          isSelected
            ? "bg-[var(--accent-soft)] text-[var(--text)] font-medium"
            : isActive
              ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
              : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        }`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleExpand(node.id);
          }}
          aria-label={isExpanded ? "Collapse" : "Expand"}
          aria-expanded={hasChildren ? isExpanded : undefined}
          className="h-5 w-5 flex items-center justify-center rounded-[4px] hover:bg-[var(--surface-active)] cursor-pointer shrink-0"
        >
          <span className="flex items-center justify-center group-hover:hidden">
            <PageIcon
              icon={node.icon}
              imgClassName="h-4 w-4 rounded-[3px]"
              emojiClassName="text-[14px] leading-none"
              fallback={
                <FileText className="h-4 w-4 text-[var(--text-subtle)]" />
              }
            />
          </span>
          <span className="hidden group-hover:flex items-center justify-center">
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
            )}
          </span>
        </button>

        {showCheckboxes && !isRenaming && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onToggleSelectPage(node.id, { shiftKey: e.shiftKey });
            }}
            aria-pressed={isSelected}
            aria-label={
              isSelected ? t.contextMenu.deselectPage : t.contextMenu.selectPage
            }
            className={`h-4 w-4 shrink-0 flex items-center justify-center rounded-[4px] border transition-colors cursor-pointer ${
              isSelected
                ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                : "border-[var(--border-strong)] bg-[var(--bg)] hover:border-[var(--accent)]"
            }`}
          >
            {isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
          </button>
        )}

        {isRenaming ? (
          <input
            type="text"
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => onCommitRename(node.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onCommitRename(node.id);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onCancelRename();
              }
            }}
            className="flex-1 min-w-0 rounded-[4px] border border-[var(--accent)] bg-[var(--bg)] px-1.5 py-0.5 text-[13px] text-[var(--text)] outline-none"
          />
        ) : (
          <Link
            href={`/page/${node.id}`}
            onClick={(e) => onPageLinkClick(e, node.id)}
            className="flex-1 min-w-0 flex items-center gap-1.5 truncate py-0.5"
          >
            <span className="truncate">{node.title || t.page.untitled}</span>
            {Boolean(node.appearance?.pinned) && (
              <Pin className="h-3 w-3 shrink-0 text-[var(--text-subtle)]" />
            )}
          </Link>
        )}

        {!isRenaming && (
          <div className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                onTogglePageMenu(node, rect);
              }}
              aria-label="Page actions"
              className={`h-5 w-5 flex items-center justify-center rounded-[4px] hover:bg-[var(--surface-active)] cursor-pointer ${
                isMenuOpen ? "bg-[var(--surface-active)]" : ""
              }`}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onAddSubpage(node.id);
              }}
              title={t.sidebar.addSubpage}
              className="h-5 w-5 flex items-center justify-center rounded-[4px] hover:bg-[var(--surface-active)] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {isExpanded && (
        <div className="mt-0.5 space-y-0.5">
          {(node.children || []).map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              pathname={pathname}
              expandedIds={expandedIds}
              toggleExpand={toggleExpand}
              onAddSubpage={onAddSubpage}
              onDragStartPage={onDragStartPage}
              onDropOnPage={onDropOnPage}
              activeMenuPageId={activeMenuPageId}
              onTogglePageMenu={onTogglePageMenu}
              renamingPageId={renamingPageId}
              renameDraft={renameDraft}
              setRenameDraft={setRenameDraft}
              onCommitRename={onCommitRename}
              onCancelRename={onCancelRename}
              onOpenContextMenu={onOpenContextMenu}
              showCheckboxes={showCheckboxes}
              selectedPageSet={selectedPageSet}
              onToggleSelectPage={onToggleSelectPage}
              onPageLinkClick={onPageLinkClick}
              setHoveredPageId={setHoveredPageId}
              t={t}
              onNavigate={onNavigate}
            />
          ))}
          {(node.linkShortcuts || []).map((target) => (
            <Link
              key={`link-${node.id}-${target.id}`}
              href={`/page/${target.id}`}
              onClick={onNavigate}
              style={{ paddingInlineStart: `${24 + (depth + 1) * 14}px` }}
              className="flex items-center gap-1.5 rounded-[6px] pe-2 h-[28px] text-[13px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            >
              <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-subtle)]" />
              <span className="truncate">
                {target.title || t.page.untitled}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

let sidebarTreeCache = {
  userId: null,
  pages: [],
  databases: [],
  pageLinks: [],
  pagesSig: "",
  dbsSig: "",
  linksSig: "",
};

function computePagesSignature(pages) {
  return pages
    .map(
      (p) =>
        `${p.id}:${p.parentPageId || ""}:${p.databaseId || ""}:${p.sortKey || ""}:${p.title || ""}:${p.icon?.value || p.icon?.assetId || ""}:${p.deletedAt || ""}:${p.appearance?.pinned ? 1 : 0}:${p.appearance?.pinnedAt || 0}`,
    )
    .sort()
    .join("|");
}

function computeDbsSignature(dbs) {
  return dbs
    .map(
      (d) =>
        `${d.id}:${d.title || ""}:${d.icon?.value || d.icon?.assetId || ""}:${d.deletedAt || ""}`,
    )
    .sort()
    .join("|");
}

function computeLinksSignature(links) {
  return links
    .map(
      (l) =>
        `${l.id || ""}:${l.sourcePageId || ""}:${l.targetPageId || ""}:${l.linkType || ""}`,
    )
    .sort()
    .join("|");
}

export default function Sidebar({ onCloseMobile }) {
  const router = useRouter();
  const pathname = usePathname();
  const { openContextMenu } = useContextMenu();
  const {
    user,
    lang,
    setLang,
    theme,
    setTheme,
    signOutUser,
    t,
    toggleSidebar,
    setSearchOpen,
    setImportExportOpen,
    closeAllPopups,
  } = useApp();

  const userId = user?.id || null;
  const hasCachedForUser = Boolean(
    userId && sidebarTreeCache.userId === userId,
  );
  const [pages, setPages] = useState(() =>
    hasCachedForUser ? sidebarTreeCache.pages : [],
  );
  const [databases, setDatabases] = useState(() =>
    hasCachedForUser ? sidebarTreeCache.databases : [],
  );
  const [pageLinks, setPageLinks] = useState(() =>
    hasCachedForUser ? sidebarTreeCache.pageLinks : [],
  );
  const pagesSigRef = useRef(hasCachedForUser ? sidebarTreeCache.pagesSig : "");
  const dbsSigRef = useRef(hasCachedForUser ? sidebarTreeCache.dbsSig : "");
  const linksSigRef = useRef(hasCachedForUser ? sidebarTreeCache.linksSig : "");
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [showAllRootPages, setShowAllRootPages] = useState(false);
  const sidebarInstanceId = useId();
  const [expandedIds, setExpandedIds] = useState(() =>
    readPersistedExpandedIds(user?.id),
  );
  const expandedIdsRef = useRef(expandedIds);
  const [draggedPageId, setDraggedPageId] = useState(null);
  const [pageMenu, setPageMenu] = useState(null); // { node, x, y }
  const [workspaceMenuPos, setWorkspaceMenuPos] = useState(null); // { left, bottom }
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const workspaceCloseTimerRef = useRef(null);
  const [renamingPageId, setRenamingPageId] = useState(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [hoveredPageId, setHoveredPageId] = useState(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedPageIds, setSelectedPageIds] = useState([]);
  const [lastSelectedPageId, setLastSelectedPageId] = useState(null);
  const [bulkMenuPos, setBulkMenuPos] = useState(null);
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [folderNameDraft, setFolderNameDraft] = useState("");
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [bulkToast, setBulkToast] = useState(null);
  const bulkToastTimerRef = useRef(null);

  const showBulkToast = useCallback((msg) => {
    setBulkToast(msg);
    if (bulkToastTimerRef.current) {
      clearTimeout(bulkToastTimerRef.current);
    }
    bulkToastTimerRef.current = setTimeout(() => {
      setBulkToast(null);
      bulkToastTimerRef.current = null;
    }, 2200);
  }, []);

  const closeWorkspaceMenu = useCallback(() => {
    setWorkspaceMenuOpen(false);
    if (workspaceCloseTimerRef.current) {
      clearTimeout(workspaceCloseTimerRef.current);
    }
    workspaceCloseTimerRef.current = setTimeout(() => {
      setWorkspaceMenuPos(null);
      workspaceCloseTimerRef.current = null;
    }, 200);
  }, []);

  const openWorkspaceMenu = useCallback((rect) => {
    if (workspaceCloseTimerRef.current) {
      clearTimeout(workspaceCloseTimerRef.current);
      workspaceCloseTimerRef.current = null;
    }
    const menuWidth = Math.min(292, window.innerWidth - 20);
    const isRtl = document.documentElement.dir === "rtl";
    const desiredX = isRtl ? rect.right - menuWidth : rect.left;
    const clampedX = Math.min(
      Math.max(10, desiredX),
      Math.max(10, window.innerWidth - menuWidth - 10),
    );
    const bottom = Math.max(10, window.innerHeight - rect.top + 8);
    setPageMenu(null);
    setWorkspaceMenuPos({ left: clampedX, bottom, width: menuWidth });
    setWorkspaceMenuOpen(true);
  }, []);

  useEffect(() => {
    return () => {
      if (workspaceCloseTimerRef.current) {
        clearTimeout(workspaceCloseTimerRef.current);
      }
      if (bulkToastTimerRef.current) {
        clearTimeout(bulkToastTimerRef.current);
      }
    };
  }, []);

  const loadTree = useCallback(async () => {
    if (!userId) {
      sidebarTreeCache = {
        userId: null,
        pages: [],
        databases: [],
        pageLinks: [],
        pagesSig: "",
        dbsSig: "",
        linksSig: "",
      };
      return;
    }
    const db = getLocalDb();
    if (!db) return;
    const [p, d, l] = await Promise.all([
      db.pages.where("userId").equals(userId).toArray(),
      db.databases.where("userId").equals(userId).toArray(),
      db.pageLinks.where("userId").equals(userId).toArray(),
    ]);
    const activeDbs = d.filter((x) => !x.deletedAt);
    const nextPagesSig = computePagesSignature(p);
    const nextDbsSig = computeDbsSignature(activeDbs);
    const nextLinksSig = computeLinksSignature(l);

    if (nextPagesSig !== pagesSigRef.current) {
      pagesSigRef.current = nextPagesSig;
      setPages(p);
    }
    if (nextDbsSig !== dbsSigRef.current) {
      dbsSigRef.current = nextDbsSig;
      setDatabases(activeDbs);
    }
    if (nextLinksSig !== linksSigRef.current) {
      linksSigRef.current = nextLinksSig;
      setPageLinks(l);
    }

    sidebarTreeCache = {
      userId,
      pages: p,
      databases: activeDbs,
      pageLinks: l,
      pagesSig: nextPagesSig,
      dbsSig: nextDbsSig,
      linksSig: nextLinksSig,
    };
  }, [userId]);

  useEffect(() => {
    const tid = setTimeout(() => {
      void loadTree();
    }, 0);
    const unsub = syncEngine.subscribe(() => {
      void loadTree();
    });
    const onDataChanged = () => {
      void loadTree();
    };
    window.addEventListener("nosha:data-changed", onDataChanged);
    const timer = setInterval(() => {
      void loadTree();
    }, 2500);
    return () => {
      clearTimeout(tid);
      unsub();
      window.removeEventListener("nosha:data-changed", onDataChanged);
      clearInterval(timer);
    };
  }, [loadTree]);

  useEffect(() => {
    if (
      !pageMenu &&
      !workspaceMenuOpen &&
      !bulkMenuPos &&
      !folderDialogOpen &&
      !bulkDeleteConfirmOpen
    ) {
      return;
    }
    const onDown = () => {
      setPageMenu(null);
      setBulkMenuPos(null);
      if (workspaceMenuOpen) closeWorkspaceMenu();
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        setPageMenu(null);
        setBulkMenuPos(null);
        setFolderDialogOpen(false);
        setBulkDeleteConfirmOpen(false);
        if (workspaceMenuOpen) closeWorkspaceMenu();
      }
    };
    window.addEventListener("click", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [
    bulkDeleteConfirmOpen,
    bulkMenuPos,
    closeWorkspaceMenu,
    folderDialogOpen,
    pageMenu,
    workspaceMenuOpen,
  ]);

  const tree = useMemo(
    () => buildSidebarTree(pages, pageLinks),
    [pageLinks, pages],
  );

  const visibleTree = useMemo(() => {
    if (showAllRootPages || tree.length <= INITIAL_VISIBLE_ROOT_PAGES) {
      return tree;
    }
    return tree.slice(0, INITIAL_VISIBLE_ROOT_PAGES);
  }, [showAllRootPages, tree]);

  const filteredPages = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return null;
    return pages.filter(
      (p) =>
        !p.deletedAt &&
        !p.databaseId &&
        (p.title || t.page.untitled).toLowerCase().includes(q),
    );
  }, [filterText, pages, t.page.untitled]);

  const visibleOrderedPageIds = useMemo(() => {
    if (filteredPages) {
      return filteredPages.map((p) => p.id);
    }
    const ids = [];
    const walk = (nodes) => {
      for (const n of nodes) {
        ids.push(n.id);
        if (expandedIds.has(n.id) && n.children?.length) {
          walk(n.children);
        }
      }
    };
    walk(visibleTree);
    return ids;
  }, [expandedIds, filteredPages, visibleTree]);

  const activeSelectedPages = useMemo(() => {
    const selectedSet = new Set(selectedPageIds);
    return pages.filter(
      (p) => !p.deletedAt && !p.databaseId && selectedSet.has(p.id),
    );
  }, [pages, selectedPageIds]);

  const activeSelectedIds = useMemo(
    () => activeSelectedPages.map((p) => p.id),
    [activeSelectedPages],
  );

  const activeSelectedSet = useMemo(
    () => new Set(activeSelectedIds),
    [activeSelectedIds],
  );

  const showCheckboxes = selectionMode || activeSelectedIds.length > 0;
  const allVisibleSelected =
    visibleOrderedPageIds.length > 0 &&
    visibleOrderedPageIds.every((id) => activeSelectedSet.has(id));

  const clearPageSelection = useCallback(() => {
    setSelectedPageIds([]);
    setLastSelectedPageId(null);
    setSelectionMode(false);
    setBulkMenuPos(null);
  }, []);

  const togglePageSelection = useCallback(
    (pageId, { shiftKey = false } = {}) => {
      setSelectedPageIds((prev) => {
        if (shiftKey && lastSelectedPageId) {
          const anchorIdx = visibleOrderedPageIds.indexOf(lastSelectedPageId);
          const targetIdx = visibleOrderedPageIds.indexOf(pageId);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const start = Math.min(anchorIdx, targetIdx);
            const end = Math.max(anchorIdx, targetIdx);
            const nextSet = new Set(prev);
            for (let i = start; i <= end; i += 1) {
              nextSet.add(visibleOrderedPageIds[i]);
            }
            return Array.from(nextSet);
          }
        }
        if (prev.includes(pageId)) {
          return prev.filter((id) => id !== pageId);
        }
        return [...prev, pageId];
      });
      setLastSelectedPageId(pageId);
    },
    [lastSelectedPageId, visibleOrderedPageIds],
  );

  const selectAllVisiblePages = useCallback(() => {
    setSelectedPageIds(Array.from(new Set(visibleOrderedPageIds)));
    if (visibleOrderedPageIds.length > 0) {
      setLastSelectedPageId(visibleOrderedPageIds[0]);
    }
  }, [visibleOrderedPageIds]);

  const handlePageLinkClick = useCallback(
    (e, pageId) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || showCheckboxes) {
        e.preventDefault();
        e.stopPropagation();
        togglePageSelection(pageId, { shiftKey: e.shiftKey });
        return;
      }
      onCloseMobile?.();
    },
    [onCloseMobile, showCheckboxes, togglePageSelection],
  );

  useEffect(() => {
    if (!showCheckboxes) return;
    const onKey = (e) => {
      if (e.key === "Escape") {
        if (bulkMenuPos || folderDialogOpen || bulkDeleteConfirmOpen) return;
        clearPageSelection();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    bulkDeleteConfirmOpen,
    bulkMenuPos,
    clearPageSelection,
    folderDialogOpen,
    showCheckboxes,
  ]);

  useEffect(() => {
    const onF2 = (e) => {
      if (e.key !== "F2" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)
        return;
      const active = document.activeElement;
      const tag = active?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        active?.getAttribute?.("contenteditable") === "true"
      ) {
        return;
      }
      const target =
        activeSelectedPages.length === 1
          ? activeSelectedPages[0]
          : hoveredPageId
            ? pages.find(
                (p) => !p.deletedAt && !p.databaseId && p.id === hoveredPageId,
              )
            : pages.find(
                (p) =>
                  !p.deletedAt && !p.databaseId && pathname === `/page/${p.id}`,
              );
      if (!target) return;
      e.preventDefault();
      setPageMenu(null);
      setRenamingPageId(target.id);
      setRenameDraft(target.title || "");
    };
    window.addEventListener("keydown", onF2);
    return () => window.removeEventListener("keydown", onF2);
  }, [activeSelectedPages, hoveredPageId, pages, pathname]);

  useEffect(() => {
    expandedIdsRef.current = expandedIds;
  }, [expandedIds]);

  const updateExpandedIds = useCallback(
    (updater) => {
      const next = updater(expandedIdsRef.current);
      expandedIdsRef.current = next;
      setExpandedIds(next);
      writePersistedExpandedIds(user?.id, next, sidebarInstanceId);
    },
    [sidebarInstanceId, user?.id],
  );

  useEffect(() => {
    const uid = user?.id;
    if (!uid) return;
    const tid = setTimeout(() => {
      const persisted = readPersistedExpandedIds(uid);
      expandedIdsRef.current = persisted;
      setExpandedIds(persisted);
    }, 0);
    const onExpandedChanged = (e) => {
      if (
        e?.detail?.userId === uid &&
        e?.detail?.sourceId !== sidebarInstanceId &&
        Array.isArray(e.detail.ids)
      ) {
        const next = new Set(e.detail.ids);
        expandedIdsRef.current = next;
        setExpandedIds(next);
      }
    };
    window.addEventListener(
      "nosha:sidebar-expanded-changed",
      onExpandedChanged,
    );
    return () => {
      clearTimeout(tid);
      window.removeEventListener(
        "nosha:sidebar-expanded-changed",
        onExpandedChanged,
      );
    };
  }, [sidebarInstanceId, user?.id]);

  function toggleExpand(id) {
    updateExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleNewPage(parentId = null) {
    if (!user?.id) return;
    const res = await createLocalPage({
      userId: user.id,
      parentPageId: parentId,
    });
    if (res?.page) {
      if (parentId) {
        updateExpandedIds((prev) => new Set([...prev, parentId]));
      }
      await loadTree();
      onCloseMobile?.();
      router.push(`/page/${res.page.id}`);
    }
  }

  async function handleNewDatabase() {
    if (!user?.id) return;
    const res = await createLocalDatabase({ userId: user.id, lang });
    if (res?.database) {
      await loadTree();
      onCloseMobile?.();
      router.push(`/database/${res.database.id}`);
    }
  }

  async function handleDropOnPage(targetParentId) {
    if (!draggedPageId || !user?.id || draggedPageId === targetParentId) return;
    const siblings = pages.filter(
      (p) =>
        (p.parentPageId || null) === (targetParentId || null) && !p.deletedAt,
    );
    const lastKey = siblings[siblings.length - 1]?.sortKey || null;
    const nextSortKey = generateSortKeyBetween(lastKey, null);
    await movePageInTree(user.id, draggedPageId, targetParentId, nextSortKey);
    setDraggedPageId(null);
    if (targetParentId) {
      updateExpandedIds((prev) => new Set([...prev, targetParentId]));
    }
    await loadTree();
  }

  async function handleCommitRename(pageId) {
    const trimmed = renameDraft.trim();
    setRenamingPageId(null);
    if (!user?.id) return;
    await updateLocalPageMeta(
      user.id,
      pageId,
      { title: trimmed },
      { recordUndo: true },
    );
    await loadTree();
  }

  async function handleDuplicatePage(pageId) {
    if (!user?.id) return;
    const copy = await duplicateLocalPage(user.id, pageId);
    await loadTree();
    if (copy) {
      onCloseMobile?.();
      router.push(`/page/${copy.id}`);
    }
  }

  function handleCopyLink(pageId) {
    if (typeof window === "undefined") return;
    const url = `${window.location.origin}/page/${pageId}`;
    navigator.clipboard?.writeText(url).catch(() => {});
  }

  async function handleTrashPage(pageId) {
    if (!user?.id) return;
    const deletedIds = await softDeleteLocalPage(user.id, pageId);
    await loadTree();
    const currentPath =
      typeof window !== "undefined" ? window.location.pathname : pathname;
    if (isRouteAffectedByDeletedPages(currentPath, deletedIds)) {
      closeAllPopups();
      onCloseMobile?.();
      const nextRoute = await resolvePostDeleteRoute(user.id, deletedIds);
      router.replace(nextRoute);
    }
  }

  function triggerBlobDownload(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function loadSelectedPagesExportData() {
    const db = getLocalDb();
    if (!db || !user?.id) return { docs: [], popups: [] };
    const [docs, popups] = await Promise.all([
      db.pageDocuments.where("userId").equals(user.id).toArray(),
      db.popupDocuments.where("userId").equals(user.id).toArray(),
    ]);
    return { docs, popups };
  }

  async function handleBulkCopyPages() {
    if (!activeSelectedPages.length || !user?.id) return;
    setBulkMenuPos(null);
    const { docs, popups } = await loadSelectedPagesExportData();
    const files = buildSelectedPagesExportFiles({
      pages: activeSelectedPages,
      docs,
      popups,
      allPages: pages,
      allDocs: docs,
    });
    if (!files.length) return;
    const combinedHtml = files.map((f) => f.html).join("\n<hr />\n");
    const combinedMd = files.map((f) => f.markdown).join("\n\n---\n\n");
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([combinedHtml], { type: "text/html" }),
            "text/plain": new Blob([combinedMd], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard?.writeText(combinedMd);
      }
      showBulkToast(t.common.copied);
    } catch {
      try {
        await navigator.clipboard?.writeText(combinedMd);
        showBulkToast(t.common.copied);
      } catch {
        // Ignore clipboard errors
      }
    }
  }

  async function handleBulkDuplicatePages() {
    if (!activeSelectedPages.length || !user?.id) return;
    setBulkMenuPos(null);
    for (const p of activeSelectedPages) {
      await duplicateLocalPage(user.id, p.id);
    }
    await loadTree();
    clearPageSelection();
    showBulkToast(t.contextMenu.toastDuplicated);
  }

  async function handleConfirmBulkDelete() {
    if (!activeSelectedPages.length || !user?.id) return;
    const targets = [...activeSelectedPages];
    setBulkDeleteConfirmOpen(false);
    setBulkMenuPos(null);
    const allDeletedIds = [];
    for (const p of targets) {
      const deletedIds = await softDeleteLocalPage(user.id, p.id);
      if (Array.isArray(deletedIds)) {
        allDeletedIds.push(...deletedIds);
      }
    }
    clearPageSelection();
    await loadTree();
    const currentPath =
      typeof window !== "undefined" ? window.location.pathname : pathname;
    if (isRouteAffectedByDeletedPages(currentPath, allDeletedIds)) {
      closeAllPopups();
      onCloseMobile?.();
      const nextRoute = await resolvePostDeleteRoute(user.id, allDeletedIds);
      router.replace(nextRoute);
    }
    showBulkToast(t.contextMenu.toastTrashed);
  }

  async function handleBulkDownloadNormal() {
    if (!activeSelectedPages.length || !user?.id) return;
    setBulkMenuPos(null);
    const { docs, popups } = await loadSelectedPagesExportData();
    const files = buildSelectedPagesExportFiles({
      pages: activeSelectedPages,
      docs,
      popups,
      allPages: pages,
      allDocs: docs,
    });
    files.forEach((f, idx) => {
      setTimeout(() => {
        triggerBlobDownload(
          new Blob([f.html], { type: "text/html;charset=utf-8" }),
          f.fileName,
        );
      }, idx * 120);
    });
    showBulkToast(t.contextMenu.toastDownloaded);
  }

  async function handleBulkDownloadZip() {
    if (!activeSelectedPages.length || !user?.id) return;
    setBulkMenuPos(null);
    const { docs, popups } = await loadSelectedPagesExportData();
    const zipBytes = await buildSelectedPagesZip({
      pages: activeSelectedPages,
      docs,
      popups,
      allPages: pages,
      allDocs: docs,
    });
    const zipBaseName =
      activeSelectedPages.length === 1
        ? sanitizeExportFilename(activeSelectedPages[0].title, "page")
        : sanitizeExportFilename(
            t.contextMenu.folderNameDefault,
            "nosha-pages",
          );
    triggerBlobDownload(
      new Blob([zipBytes], { type: "application/zip" }),
      `${zipBaseName}.zip`,
    );
    showBulkToast(t.contextMenu.toastDownloaded);
  }

  async function handleConfirmFolderDownload(e) {
    e?.preventDefault?.();
    if (!activeSelectedPages.length || !user?.id) return;
    const safeFolderName = sanitizeExportFilename(
      folderNameDraft,
      t.contextMenu.folderNameDefault || "pages",
    );
    const { docs, popups } = await loadSelectedPagesExportData();
    const files = buildSelectedPagesExportFiles({
      pages: activeSelectedPages,
      docs,
      popups,
      allPages: pages,
      allDocs: docs,
    });

    if (
      typeof window !== "undefined" &&
      typeof window.showDirectoryPicker === "function"
    ) {
      try {
        const parentDir = await window.showDirectoryPicker({
          mode: "readwrite",
        });
        const targetDir = await parentDir.getDirectoryHandle(safeFolderName, {
          create: true,
        });
        for (const f of files) {
          const fh = await targetDir.getFileHandle(f.fileName, {
            create: true,
          });
          const writable = await fh.createWritable();
          await writable.write(
            new Blob([f.html], { type: "text/html;charset=utf-8" }),
          );
          await writable.close();
        }
        setFolderDialogOpen(false);
        showBulkToast(t.contextMenu.toastFolderSaved);
        return;
      } catch (err) {
        if (err?.name === "AbortError") {
          return;
        }
      }
    }

    const zipBytes = await buildSelectedPagesZip({
      pages: activeSelectedPages,
      docs,
      popups,
      allPages: pages,
      allDocs: docs,
      folderName: safeFolderName,
    });
    triggerBlobDownload(
      new Blob([zipBytes], { type: "application/zip" }),
      `${safeFolderName}.zip`,
    );
    setFolderDialogOpen(false);
    showBulkToast(t.contextMenu.toastFolderSaved);
  }

  function handlePageContextMenu(e, pageNode) {
    setPageMenu(null);
    const inSelection = activeSelectedSet.has(pageNode.id);
    if (
      (inSelection && activeSelectedPages.length > 1) ||
      (!inSelection && selectionMode && activeSelectedPages.length >= 1)
    ) {
      const bulkPages = inSelection
        ? activeSelectedPages
        : [...activeSelectedPages, pageNode];
      if (!inSelection) {
        setSelectedPageIds(bulkPages.map((p) => p.id));
      }
      openContextMenu({
        x: e.clientX,
        y: e.clientY,
        type: "pages_bulk",
        data: { pages: bulkPages },
        callbacks: {
          onBulkDone: () => {
            clearPageSelection();
            void loadTree();
          },
        },
      });
      return;
    }

    openContextMenu({
      x: e.clientX,
      y: e.clientY,
      type: pageNode.parentPageId ? "subpage" : "page",
      data: pageNode,
      callbacks: {
        onOpen: () => {
          onCloseMobile?.();
          router.push(`/page/${pageNode.id}`);
        },
        onRename: (target) => {
          setRenamingPageId(target.id);
          setRenameDraft(target.title || "");
        },
      },
    });
  }

  function handleDatabaseContextMenu(e, dbItem) {
    e.preventDefault();
    e.stopPropagation();
    setPageMenu(null);
    openContextMenu({
      x: e.clientX,
      y: e.clientY,
      type: "database",
      data: dbItem,
      callbacks: {
        onOpen: () => {
          onCloseMobile?.();
          router.push(`/database/${dbItem.id}`);
        },
      },
    });
  }

  const workspaceDisplay = user?.name?.trim()
    ? lang === "en"
      ? `${user.name.trim()}'s ${t.sidebar.workspaceSuffix}`
      : `${t.sidebar.workspaceSuffix} — ${user.name.trim()}`
    : t.appName;

  return (
    <nav className="flex h-full flex-col bg-[var(--sidebar-bg)] border-e border-[var(--border)] select-none">
      {/* Top Control Row (matches Notion's sidebar top controls) */}
      <div className="h-[44px] px-2.5 flex items-center justify-between gap-1 shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            data-sidebar-toggle="true"
            onClick={toggleSidebar}
            aria-label={t.sidebar.collapseSidebar}
            title={`${t.sidebar.collapseSidebar} (Ctrl+\\)`}
            className="hidden md:flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <span className="md:hidden text-[14px] font-semibold truncate px-1">
            {t.appName}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <WorkspaceInboxBell />
          <button
            type="button"
            onClick={() => handleNewPage(null)}
            aria-label={t.sidebar.newPage}
            title={t.sidebar.newPage}
            className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <SquarePen className="h-4 w-4" />
          </button>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label={t.common.close}
              className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] md:hidden cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Search Pill + Home Row */}
      <div className="px-2 pb-2 space-y-1.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            onCloseMobile?.();
            setSearchOpen(true);
          }}
          className="w-full h-[30px] flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] px-2.5 text-[13px] text-[var(--text-muted)] cursor-pointer transition-colors"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span>{t.sidebar.searchOrAsk}</span>
          </span>
          <kbd className="hidden md:inline rounded-[4px] border border-[var(--border)] px-1 py-0.5 text-[10px] leading-none font-sans text-[var(--text-subtle)]">
            Ctrl+K
          </kbd>
        </button>

        <Link
          href="/"
          onClick={onCloseMobile}
          className={`w-full h-[30px] flex items-center gap-2 rounded-[6px] px-2 text-[14px] transition-colors ${
            pathname === "/"
              ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
              : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          }`}
        >
          <Home className="h-4 w-4 shrink-0" />
          <span>{t.sidebar.home}</span>
        </Link>
      </div>

      {/* Scrollable Private Pages & Databases */}
      <div className="flex-1 overflow-y-auto px-2 py-1 space-y-4">
        <div>
          <div className="group flex items-center justify-between px-2 py-1 text-[11px] font-medium text-[var(--text-subtle)]">
            <span>{t.sidebar.private}</span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => {
                  if (showCheckboxes) {
                    clearPageSelection();
                  } else {
                    setSelectionMode(true);
                  }
                }}
                aria-label={t.contextMenu.selectMode}
                title={t.contextMenu.selectMode}
                className={`h-5 w-5 flex items-center justify-center rounded-[4px] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer ${
                  showCheckboxes
                    ? "text-[var(--accent)] bg-[var(--accent-soft)] opacity-100"
                    : "opacity-100 md:opacity-0 md:group-hover:opacity-100"
                }`}
              >
                <CheckSquare className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setFilterOpen((prev) => {
                    if (prev) setFilterText("");
                    return !prev;
                  });
                }}
                aria-label={t.sidebar.filterPages}
                title={t.sidebar.filterPages}
                className={`h-5 w-5 flex items-center justify-center rounded-[4px] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer ${
                  filterOpen
                    ? "text-[var(--text)] opacity-100"
                    : "opacity-100 md:opacity-0 md:group-hover:opacity-100"
                }`}
              >
                <Search className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => handleNewPage(null)}
                aria-label={t.sidebar.newPage}
                title={t.sidebar.newPage}
                className="h-5 w-5 flex items-center justify-center rounded-[4px] opacity-100 md:opacity-0 md:group-hover:opacity-100 hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {showCheckboxes && (
            <div className="mx-1 mb-1.5 flex items-center justify-between gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-1.5 py-1 text-[11px] text-[var(--text-muted)]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (allVisibleSelected) {
                      setSelectedPageIds([]);
                      setLastSelectedPageId(null);
                    } else {
                      selectAllVisiblePages();
                    }
                  }}
                  aria-label={
                    allVisibleSelected
                      ? t.contextMenu.deselectAll
                      : t.contextMenu.selectAll
                  }
                  title={
                    allVisibleSelected
                      ? t.contextMenu.deselectAll
                      : t.contextMenu.selectAll
                  }
                  className={`inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 transition-colors cursor-pointer ${
                    allVisibleSelected || activeSelectedIds.length > 0
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                      : "hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  <CheckSquare className="h-3.5 w-3.5 shrink-0" />
                  {activeSelectedIds.length > 0 && (
                    <span className="tabular-nums text-[10px]">
                      {activeSelectedIds.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={clearPageSelection}
                  className="rounded-[4px] px-1.5 py-0.5 text-[11px] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
                >
                  {t.contextMenu.clearSelection}
                </button>
              </div>
              <button
                type="button"
                disabled={activeSelectedPages.length === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  if (bulkMenuPos) {
                    setBulkMenuPos(null);
                    return;
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  setPageMenu(null);
                  setBulkMenuPos({ x: rect.left, y: rect.bottom + 4 });
                }}
                aria-label={t.contextMenu.bulkActions}
                title={t.contextMenu.bulkActions}
                className={`h-6 w-6 flex items-center justify-center rounded-[4px] transition-colors ${
                  activeSelectedPages.length === 0
                    ? "opacity-40 cursor-not-allowed"
                    : bulkMenuPos
                      ? "bg-[var(--surface-active)] text-[var(--text)] cursor-pointer"
                      : "hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
                }`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {filterOpen && (
            <div className="px-1 pb-1.5">
              <input
                type="text"
                autoFocus
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={t.sidebar.filterPages}
                className="w-full rounded-[5px] border border-[var(--border-strong)] bg-[var(--bg)] px-2 py-1 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}

          {draggedPageId && (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleDropOnPage(null);
              }}
              className="mb-1 rounded-[6px] border border-dashed border-[var(--accent)] bg-[var(--accent-soft)] px-2 py-1 text-center text-xs text-[var(--accent)]"
            >
              {t.sidebar.moveToRoot}
            </div>
          )}

          {filteredPages ? (
            filteredPages.length === 0 ? (
              <div className="px-2 py-1.5 text-xs text-[var(--text-subtle)]">
                {t.common.empty}
              </div>
            ) : (
              filteredPages.map((p) => {
                const isSelected = activeSelectedSet.has(p.id);
                return (
                  <Link
                    key={p.id}
                    href={`/page/${p.id}`}
                    onClick={(e) => handlePageLinkClick(e, p.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handlePageContextMenu(e, p);
                    }}
                    className={`flex items-center gap-2 rounded-[6px] px-2 h-[28px] text-[14px] transition-colors ${
                      isSelected
                        ? "bg-[var(--accent-soft)] text-[var(--text)] font-medium"
                        : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                    }`}
                  >
                    {showCheckboxes && (
                      <span
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          togglePageSelection(p.id, { shiftKey: e.shiftKey });
                        }}
                        className={`h-4 w-4 shrink-0 flex items-center justify-center rounded-[4px] border transition-colors cursor-pointer ${
                          isSelected
                            ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                            : "border-[var(--border-strong)] bg-[var(--bg)]"
                        }`}
                      >
                        {isSelected && (
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                        )}
                      </span>
                    )}
                    <PageIcon
                      icon={p.icon}
                      imgClassName="h-4 w-4 rounded-[3px]"
                      emojiClassName="text-[15px] leading-none"
                      fallback={
                        <FileText className="h-4 w-4 shrink-0 text-[var(--text-subtle)]" />
                      }
                    />
                    <span className="truncate">
                      {p.title || t.page.untitled}
                    </span>
                  </Link>
                );
              })
            )
          ) : tree.length === 0 ? (
            <div className="px-2 py-1.5 text-xs text-[var(--text-subtle)]">
              {t.sidebar.noPagesYet}
            </div>
          ) : (
            <div className="space-y-0.5">
              {visibleTree.map((node) => (
                <TreeItem
                  key={node.id}
                  node={node}
                  pathname={pathname}
                  expandedIds={expandedIds}
                  toggleExpand={toggleExpand}
                  onAddSubpage={(pid) => handleNewPage(pid)}
                  onDragStartPage={(id) => setDraggedPageId(id)}
                  onDropOnPage={(targetId) => handleDropOnPage(targetId)}
                  activeMenuPageId={pageMenu?.node?.id || null}
                  onTogglePageMenu={(targetNode, rect) => {
                    if (workspaceMenuOpen) closeWorkspaceMenu();
                    setPageMenu((prev) =>
                      prev?.node?.id === targetNode.id
                        ? null
                        : {
                            node: targetNode,
                            x: rect.left,
                            y: rect.bottom + 4,
                          },
                    );
                  }}
                  renamingPageId={renamingPageId}
                  renameDraft={renameDraft}
                  setRenameDraft={setRenameDraft}
                  onCommitRename={handleCommitRename}
                  onCancelRename={() => setRenamingPageId(null)}
                  onOpenContextMenu={handlePageContextMenu}
                  showCheckboxes={showCheckboxes}
                  selectedPageSet={activeSelectedSet}
                  onToggleSelectPage={togglePageSelection}
                  onPageLinkClick={handlePageLinkClick}
                  setHoveredPageId={setHoveredPageId}
                  t={t}
                  onNavigate={onCloseMobile}
                />
              ))}
              {tree.length > INITIAL_VISIBLE_ROOT_PAGES && (
                <button
                  type="button"
                  onClick={() => setShowAllRootPages((prev) => !prev)}
                  className="w-full h-[28px] flex items-center gap-2 rounded-[6px] px-2 text-[13px] text-[var(--text-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-muted)] cursor-pointer"
                >
                  <MoreHorizontal className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {showAllRootPages ? t.sidebar.showLess : t.sidebar.viewAll}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Databases Section */}
        <div>
          <div className="group flex items-center justify-between px-2 py-1 text-[11px] font-medium text-[var(--text-subtle)]">
            <span>{t.sidebar.databases}</span>
            <button
              type="button"
              onClick={handleNewDatabase}
              aria-label={t.sidebar.newDatabase}
              title={t.sidebar.newDatabase}
              className="h-5 w-5 flex items-center justify-center rounded-[4px] opacity-100 md:opacity-0 md:group-hover:opacity-100 hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          {databases.map((dbItem) => (
            <Link
              key={dbItem.id}
              href={`/database/${dbItem.id}`}
              onClick={onCloseMobile}
              onContextMenu={(e) => handleDatabaseContextMenu(e, dbItem)}
              className={`flex items-center gap-2 rounded-[6px] px-2 h-[28px] text-[14px] transition-colors ${
                pathname === `/database/${dbItem.id}`
                  ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
                  : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
              }`}
            >
              {dbItem.icon?.value ? (
                <span className="shrink-0 text-[15px] leading-none">
                  {dbItem.icon.value}
                </span>
              ) : (
                <Database className="h-4 w-4 shrink-0 text-[var(--text-subtle)]" />
              )}
              <span className="truncate">
                {dbItem.title || t.database.untitled}
              </span>
            </Link>
          ))}
        </div>
      </div>

      {/* Bottom Utility Links + Notion Bottom Workspace Row */}
      <div className="px-2 pt-1.5 pb-1 border-t border-[var(--border)] space-y-0.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            onCloseMobile?.();
            setImportExportOpen(true);
          }}
          className="w-full flex items-center gap-2 rounded-[6px] px-2 h-[28px] text-[13px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer transition-colors"
        >
          <FileUp className="h-4 w-4 shrink-0" />
          <span>{t.sidebar.importItem}</span>
        </button>
        <Link
          href="/trash"
          onClick={onCloseMobile}
          className={`flex items-center gap-2 rounded-[6px] px-2 h-[28px] text-[13px] transition-colors ${
            pathname === "/trash"
              ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
              : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          }`}
        >
          <Trash2 className="h-4 w-4 shrink-0" />
          <span>{t.sidebar.trash}</span>
        </Link>
      </div>

      {/* Bottom Account / Workspace Switcher Row (matches Notion bottom-left bar) */}
      <div
        className="relative px-2 py-2 border-t border-[var(--border)] flex items-center justify-between gap-1 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          aria-expanded={workspaceMenuOpen}
          aria-haspopup="menu"
          onClick={(e) => {
            e.stopPropagation();
            if (workspaceMenuOpen) {
              closeWorkspaceMenu();
            } else {
              openWorkspaceMenu(e.currentTarget.getBoundingClientRect());
            }
          }}
          className={`flex-1 min-w-0 h-[30px] flex items-center gap-2 rounded-[6px] px-1.5 transition-colors cursor-pointer ${
            workspaceMenuOpen
              ? "bg-[var(--surface-hover)]"
              : "hover:bg-[var(--surface-hover)]"
          }`}
        >
          <UserAvatar
            user={user}
            sizeClass="h-[20px] w-[20px]"
            textClass="text-[10px]"
          />
          <span className="truncate text-[13px] font-medium text-[var(--text)]">
            {workspaceDisplay}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 ms-auto transition-transform duration-200 ease-out ${
              workspaceMenuOpen
                ? "rotate-180 text-[var(--text)]"
                : "rotate-0 text-[var(--text-subtle)]"
            }`}
          />
        </button>

        <Link
          href="/settings"
          onClick={onCloseMobile}
          title={t.sidebar.settings}
          aria-label={t.sidebar.settings}
          className={`h-7 w-7 flex items-center justify-center rounded-[5px] shrink-0 transition-colors ${
            pathname === "/settings"
              ? "bg-[var(--surface-active)] text-[var(--text)]"
              : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
          }`}
        >
          <Settings className="h-4 w-4" />
        </Link>
      </div>

      {/* Viewport-clamped Top-Layer Portal for Sidebar Page Actions (•••) */}
      {pageMenu &&
        typeof document !== "undefined" &&
        (() => {
          const pos = clampMenuPosition({
            x: pageMenu.x,
            y: pageMenu.y,
            menuWidth: 204,
            menuHeight: 260,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            padding: 10,
          });
          const target = pageMenu.node;
          const targetSelected = activeSelectedSet.has(target.id);
          return createPortal(
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
              className="fixed z-[140] w-[204px] rounded-[8px] bg-[var(--surface)] border border-[var(--border)] p-1 text-[13px] text-[var(--text)] shadow-[var(--shadow-popover)] space-y-0.5"
            >
              <button
                type="button"
                onClick={() => {
                  setPageMenu(null);
                  setSelectionMode(true);
                  togglePageSelection(target.id);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <CheckSquare className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>
                  {targetSelected
                    ? t.contextMenu.deselectPage
                    : t.contextMenu.selectPage}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPageMenu(null);
                  setRenamingPageId(target.id);
                  setRenameDraft(target.title || "");
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{t.common.rename}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPageMenu(null);
                  void handleDuplicatePage(target.id);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{t.common.duplicate}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPageMenu(null);
                  handleCopyLink(target.id);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{t.sidebar.copyLink}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPageMenu(null);
                  void handleNewPage(target.id);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{t.sidebar.addSubpage}</span>
              </button>
              <div className="my-1 border-t border-[var(--border)]" />
              <button
                type="button"
                onClick={() => {
                  setPageMenu(null);
                  void handleTrashPage(target.id);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>{t.sidebar.moveToTrash}</span>
              </button>
            </div>,
            document.body,
          );
        })()}

      {/* Animated Floating Top-Layer Popup for Bottom Workspace Switcher (wider than sidebar) */}
      {workspaceMenuPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="menu"
            data-state={workspaceMenuOpen ? "open" : "closed"}
            onClick={(e) => e.stopPropagation()}
            onTransitionEnd={(e) => {
              if (e.target === e.currentTarget && !workspaceMenuOpen) {
                if (workspaceCloseTimerRef.current) {
                  clearTimeout(workspaceCloseTimerRef.current);
                  workspaceCloseTimerRef.current = null;
                }
                setWorkspaceMenuPos(null);
              }
            }}
            style={{
              left: `${workspaceMenuPos.left}px`,
              bottom: `${workspaceMenuPos.bottom}px`,
              width: `${workspaceMenuPos.width}px`,
            }}
            className="nosha-workspace-popup fixed z-[150] max-h-[calc(100vh-20px)] overflow-y-auto rounded-[10px] bg-[var(--surface)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] p-2 text-[13px] text-[var(--text)] space-y-2"
          >
            <div className="px-2 py-1 border-b border-[var(--border)]">
              <div className="font-medium truncate">
                {user?.name || t.appName}
              </div>
              {user?.hasRealEmail && user?.email && (
                <div
                  dir="ltr"
                  className="text-[11px] text-[var(--text-subtle)] truncate"
                >
                  {user.email}
                </div>
              )}
              {!user?.hasRealEmail && user?.phone && (
                <div
                  dir="ltr"
                  className="text-[11px] text-[var(--text-subtle)] truncate"
                >
                  {user.phone}
                </div>
              )}
            </div>

            {/* Quick Theme Switcher */}
            <div className="px-2 py-0.5 space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--text-subtle)]">
                {t.settings.themeSection}
              </div>
              <div className="grid grid-cols-[1fr_1fr_1.45fr] gap-1 text-[11px]">
                {[
                  { id: "light", label: t.settings.themeLight },
                  { id: "dark", label: t.settings.themeDark },
                  { id: "system", label: t.settings.themeSystem },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTheme(opt.id)}
                    className={`rounded-[5px] py-1.5 px-1.5 text-center whitespace-nowrap truncate transition-colors cursor-pointer ${
                      theme === opt.id
                        ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                        : "hover:bg-[var(--surface-hover)] text-[var(--text-muted)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Language Switcher */}
            <div className="px-2 py-0.5 flex items-center justify-between gap-2 text-xs">
              <span className="text-[11px] font-medium text-[var(--text-subtle)]">
                {t.settings.languageSection}
              </span>
              <div className="inline-flex rounded-[5px] border border-[var(--border)] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setLang("ar");
                    closeWorkspaceMenu();
                  }}
                  className={`px-2 py-0.5 rounded-[4px] text-[11px] transition-colors cursor-pointer ${
                    lang === "ar"
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  عربي
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLang("en");
                    closeWorkspaceMenu();
                  }}
                  className={`px-2 py-0.5 rounded-[4px] text-[11px] transition-colors cursor-pointer ${
                    lang === "en"
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  }`}
                >
                  EN
                </button>
              </div>
            </div>

            <div className="border-t border-[var(--border)] pt-1.5 space-y-0.5">
              <Link
                href="/community/issues"
                onClick={() => {
                  closeWorkspaceMenu();
                  onCloseMobile?.();
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] transition-colors"
              >
                <Bug className="h-3.5 w-3.5 text-amber-500" />
                <span>{t.sidebar.issues}</span>
              </Link>
              <Link
                href="/community"
                onClick={() => {
                  closeWorkspaceMenu();
                  onCloseMobile?.();
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] transition-colors"
              >
                <Globe className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>{t.sidebar.community}</span>
              </Link>
              {user?.canModerate && (
                <Link
                  href="/community/admin"
                  onClick={() => {
                    closeWorkspaceMenu();
                    onCloseMobile?.();
                  }}
                  className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] transition-colors"
                >
                  <Shield className="h-3.5 w-3.5 text-emerald-500" />
                  <span>
                    {user?.isSuperAdmin
                      ? t.sidebar.adminPanel
                      : t.sidebar.moderationPanel}
                  </span>
                </Link>
              )}
              <Link
                href="/settings"
                onClick={() => {
                  closeWorkspaceMenu();
                  onCloseMobile?.();
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] transition-colors"
              >
                <Settings className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span>{t.sidebar.settings}</span>
              </Link>
              <button
                type="button"
                onClick={() => {
                  closeWorkspaceMenu();
                  setSignOutConfirmOpen(true);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-[var(--danger)] hover:bg-[var(--danger-soft)] transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{t.settings.signOut}</span>
              </button>
            </div>
          </div>,
          document.body,
        )}

      {/* Bulk Selected Pages Actions Popover (•••) */}
      {bulkMenuPos &&
        activeSelectedPages.length > 0 &&
        typeof document !== "undefined" &&
        (() => {
          const pos = clampMenuPosition({
            x: bulkMenuPos.x,
            y: bulkMenuPos.y,
            menuWidth: 224,
            menuHeight: 260,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            padding: 10,
          });
          return createPortal(
            <div
              role="menu"
              onClick={(e) => e.stopPropagation()}
              style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
              className="fixed z-[145] w-[224px] rounded-[8px] bg-[var(--surface)] border border-[var(--border)] p-1 text-[13px] text-[var(--text)] shadow-[var(--shadow-popover)] space-y-0.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleBulkCopyPages()}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-start hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{t.contextMenu.copyPages}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleBulkDuplicatePages()}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-start hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <CopyPlus className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{t.common.duplicate}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setBulkMenuPos(null);
                  setBulkDeleteConfirmOpen(true);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-start text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>{t.common.delete}</span>
              </button>
              <div className="my-1 border-t border-[var(--border)]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleBulkDownloadNormal()}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-start hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{t.contextMenu.downloadNormal}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setBulkMenuPos(null);
                  setFolderNameDraft(t.contextMenu.folderNameDefault);
                  setFolderDialogOpen(true);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-start hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <FolderDown className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{t.contextMenu.downloadFolder}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void handleBulkDownloadZip()}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-start hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Archive className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{t.contextMenu.downloadZip}</span>
              </button>
            </div>,
            document.body,
          );
        })()}

      {/* Choose Folder Name Modal for Bulk Download */}
      {folderDialogOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setFolderDialogOpen(false)}
            className="fixed inset-0 z-[160] flex items-center justify-center bg-black/45 p-4"
          >
            <form
              onSubmit={handleConfirmFolderDownload}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[360px] rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-4 text-[var(--text)] shadow-[var(--shadow-popover)] space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  {t.contextMenu.folderNameModalTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setFolderDialogOpen(false)}
                  aria-label={t.common.close}
                  className="h-6 w-6 flex items-center justify-center rounded-[4px] text-[var(--text-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <input
                type="text"
                autoFocus
                value={folderNameDraft}
                onChange={(e) => setFolderNameDraft(e.target.value)}
                placeholder={t.contextMenu.folderNamePlaceholder}
                className="w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFolderDialogOpen(false)}
                  className="rounded-[6px] px-3 py-1.5 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  className="rounded-[6px] bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
                >
                  {t.common.download}
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}

      {/* Bulk Move to Trash Confirmation Modal */}
      {bulkDeleteConfirmOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setBulkDeleteConfirmOpen(false)}
            className="fixed inset-0 z-[160] flex items-center justify-center bg-black/45 p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[380px] rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-4 text-[var(--text)] shadow-[var(--shadow-popover)] space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  {t.contextMenu.confirmTrashMultiTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setBulkDeleteConfirmOpen(false)}
                  aria-label={t.common.close}
                  className="h-6 w-6 flex items-center justify-center rounded-[4px] text-[var(--text-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                {activeSelectedPages.length} —{" "}
                {t.contextMenu.confirmTrashMultiBody}
              </p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setBulkDeleteConfirmOpen(false)}
                  className="rounded-[6px] px-3 py-1.5 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmBulkDelete()}
                  className="rounded-[6px] bg-[var(--danger)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 cursor-pointer"
                >
                  {t.common.delete}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Subtle Bulk Feedback Toast */}
      {bulkToast &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed bottom-5 start-1/2 -translate-x-1/2 z-[185] rounded-[6px] bg-[var(--text)] text-[var(--bg)] px-3 py-1.5 text-xs font-medium shadow-md pointer-events-none">
            {bulkToast}
          </div>,
          document.body,
        )}

      <SignOutConfirmModal
        open={signOutConfirmOpen}
        onClose={() => setSignOutConfirmOpen(false)}
        onConfirm={async () => {
          await signOutUser();
          setSignOutConfirmOpen(false);
          onCloseMobile?.();
          router.replace("/login");
        }}
      />
    </nav>
  );
}
