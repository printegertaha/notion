"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ArrowRight,
  Copy,
  FilePlus2,
  FileText,
  History,
  ImageIcon,
  ImagePlus,
  LayoutTemplate,
  MoreHorizontal,
  Share2,
  Smile,
  Trash2,
  UploadCloud,
} from "lucide-react";
import AppShell from "@/components/shell/AppShell.jsx";
import AutoGrowTextarea from "@/components/common/AutoGrowTextarea.jsx";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { useContextMenu } from "@/components/contextMenu/ContextMenuProvider.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import {
  createEmptyDoc,
  createLocalPage,
  duplicateLocalPage,
  resolvePostDeleteRoute,
  softDeleteLocalPage,
  trackRecentPage,
  updateLocalPageMeta,
} from "@/lib/local/actions.js";
import { getPageBreadcrumbs } from "@/lib/pages/tree.js";
import {
  NOTEBOOK_DEFAULT_RATIO,
  NOTEBOOK_MAX_RATIO,
  clampNotebookWidthPx,
  computeCoverDragPosition,
  resolveNotebookWidth,
} from "@/lib/pages/notebookLayout.js";
import { queueAndUploadAsset, resolveAssetUrl } from "@/lib/storage/uploader.js";
import { subscribeUndoEvents } from "@/lib/local/undoManager.js";
import {
  applyBreadcrumbPatch,
  shouldAcceptLoadedPage,
} from "@/lib/editor/stabilityHelpers.js";
import PageIcon from "@/components/common/PageIcon.jsx";
import NoshaEditor from "@/components/editor/NoshaEditor.jsx";
import BacklinksPanel from "@/components/page/BacklinksPanel.jsx";
import VersionHistoryDrawer from "@/components/editor/VersionHistoryDrawer.jsx";
import SharePublishModal from "@/components/share/SharePublishModal.jsx";

const QUICK_EMOJIS = [
  "📄",
  "📝",
  "📚",
  "💡",
  "🧠",
  "🗂️",
  "🚀",
  "✅",
  "🔖",
  "🛡️",
  "⭐",
  "🎯",
  "🔥",
  "💻",
  "🎨",
  "📌",
  "📊",
  "🌿",
];

export default function PageWorkspace({ pageId }) {
  const router = useRouter();
  const { user, t, setImportExportOpen, closeAllPopups } = useApp();
  const { openContextMenu } = useContextMenu();
  const [page, setPage] = useState(null);
  const [doc, setDoc] = useState(null);
  const [subpages, setSubpages] = useState([]);
  const [breadcrumbs, setBreadcrumbs] = useState([]);
  const [notFound, setNotFound] = useState(false);
  const [coverUrl, setCoverUrl] = useState("");
  const [iconImgUrl, setIconImgUrl] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [emojiMenuOpen, setEmojiMenuOpen] = useState(false);
  const [titleDirMenuOpen, setTitleDirMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [shareModal, setShareModal] = useState({
    open: false,
    targetType: "PAGE",
    blockId: null,
  });

  useEffect(() => {
    const onOpenShareBlock = (ev) => {
      const detail = ev?.detail;
      if (!detail || detail.pageId !== pageId || !detail.blockId) return;
      setShareModal({
        open: true,
        targetType: "BLOCK",
        blockId: detail.blockId,
      });
    };
    window.addEventListener("nosha:open-share-block", onOpenShareBlock);
    return () =>
      window.removeEventListener("nosha:open-share-block", onOpenShareBlock);
  }, [pageId]);
  const [dragCoverPos, setDragCoverPos] = useState(null);
  const [headerHovered, setHeaderHovered] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [workspaceWidth, setWorkspaceWidth] = useState(0);
  const [dragWidthRatio, setDragWidthRatio] = useState(null);
  const [isResizingNotebook, setIsResizingNotebook] = useState(false);
  const workspaceMeasureRef = useRef(null);
  const lastPointerPosRef = useRef({ x: -1, y: -1 });
  const titleInputRef = useRef(null);
  const autoFocusedPageRef = useRef(null);
  const redirectingRef = useRef(false);
  const hadLoadedRef = useRef(false);
  const mountedRef = useRef(true);
  const activePageIdRef = useRef(pageId);
  const loadSeqRef = useRef(0);
  const localMetaVersionRef = useRef(0);
  const pendingLocalWritesRef = useRef(0);
  const metaWriteQueueRef = useRef(Promise.resolve());
  const isTitleComposingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activePageIdRef.current = pageId;
    hadLoadedRef.current = false;
    redirectingRef.current = false;
    localMetaVersionRef.current = 0;
    pendingLocalWritesRef.current = 0;
    isTitleComposingRef.current = false;
  }, [pageId]);

  const loadPage = useCallback(async () => {
    const uid = user?.id;
    if (!uid || !pageId) return;
    const db = getLocalDb();
    if (!db) return;

    const seq = ++loadSeqRef.current;
    const startLocalVersion = localMetaVersionRef.current;

    let [p, d, allPages, allDbs] = await Promise.all([
      db.pages.get(pageId),
      db.pageDocuments.get(pageId),
      db.pages.where("userId").equals(uid).toArray(),
      db.databases.where("userId").equals(uid).toArray(),
    ]);

    if (
      !mountedRef.current ||
      seq !== loadSeqRef.current ||
      activePageIdRef.current !== pageId
    ) {
      return;
    }

    if (!p && (typeof navigator === "undefined" || navigator.onLine !== false)) {
      try {
        const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.page) {
            p = { ...data.page, userId: uid };
            await db.pages.put(p);
            if (data.document) {
              d = { ...data.document, userId: uid };
              await db.pageDocuments.put(d);
            }
            if (Array.isArray(data.popups)) {
              for (const pop of data.popups) {
                await db.popupDocuments.put({ ...pop, userId: uid });
              }
            }
            allPages = await db.pages.where("userId").equals(uid).toArray();
          }
        }
      } catch {
        // offline
      }
    }

    if (
      !mountedRef.current ||
      seq !== loadSeqRef.current ||
      activePageIdRef.current !== pageId
    ) {
      return;
    }

    if (p && p.userId === uid && p.deletedAt) {
      setPage(null);
      setDoc(null);
      setMenuOpen(false);
      setHistoryOpen(false);
      closeAllPopups();
      if (!redirectingRef.current) {
        redirectingRef.current = true;
        const nextRoute = await resolvePostDeleteRoute(uid, [pageId]);
        if (mountedRef.current && activePageIdRef.current === pageId) {
          router.replace(nextRoute);
        }
      }
      return;
    }

    if (!p || p.userId !== uid) {
      if (hadLoadedRef.current) {
        setPage(null);
        setDoc(null);
        setMenuOpen(false);
        setHistoryOpen(false);
        closeAllPopups();
        if (!redirectingRef.current) {
          redirectingRef.current = true;
          const nextRoute = await resolvePostDeleteRoute(uid, [pageId]);
          if (mountedRef.current && activePageIdRef.current === pageId) {
            router.replace(nextRoute);
          }
        }
        return;
      }
      setNotFound(true);
      return;
    }

    const decision = shouldAcceptLoadedPage({
      requestSeq: seq,
      latestSeq: loadSeqRef.current,
      startLocalVersion,
      currentLocalVersion: localMetaVersionRef.current,
      pendingLocalWrites: pendingLocalWritesRef.current,
      isTitleComposing: isTitleComposingRef.current,
      hasExistingPage: hadLoadedRef.current,
    });
    if (!decision.accept) return;

    const isInitialLoad = !hadLoadedRef.current;
    hadLoadedRef.current = true;
    redirectingRef.current = false;
    setNotFound(false);

    if (decision.acceptPageMeta) {
      setPage(p);
      setDoc(d?.contentJson || createEmptyDoc());
      setBreadcrumbs(getPageBreadcrumbs(allPages, pageId, allDbs));
    } else {
      if (isInitialLoad) {
        setDoc(d?.contentJson || createEmptyDoc());
      }
      const nextBreadcrumbs = getPageBreadcrumbs(allPages, pageId, allDbs);
      setBreadcrumbs((prev) => {
        const liveCrumb = prev.find((b) => b.id === pageId);
        if (!liveCrumb) return nextBreadcrumbs;
        return applyBreadcrumbPatch(nextBreadcrumbs, pageId, {
          title: liveCrumb.title,
          icon: liveCrumb.icon,
        });
      });
    }

    setSubpages(allPages.filter((x) => x.parentPageId === pageId && !x.deletedAt));
    trackRecentPage(uid, pageId);

    if (decision.acceptPageMeta) {
      if (p.cover?.assetId) {
        resolveAssetUrl(p.cover.assetId).then((r) => {
          if (
            !mountedRef.current ||
            seq !== loadSeqRef.current ||
            activePageIdRef.current !== pageId
          ) {
            return;
          }
          if (r?.url) setCoverUrl(r.url);
        });
      } else {
        setCoverUrl("");
      }
      if (p.icon?.type === "asset" && p.icon.assetId) {
        resolveAssetUrl(p.icon.assetId).then((r) => {
          if (
            !mountedRef.current ||
            seq !== loadSeqRef.current ||
            activePageIdRef.current !== pageId
          ) {
            return;
          }
          if (r?.url) setIconImgUrl(r.url);
        });
      } else {
        setIconImgUrl("");
      }
    }
  }, [closeAllPopups, pageId, router, user]);

  useEffect(() => {
    const tid = setTimeout(() => {
      void loadPage();
    }, 0);
    const onDataChanged = () => {
      if (pendingLocalWritesRef.current > 0) return;
      void loadPage();
    };
    const onPageMerged = (ev) => {
      if (ev?.detail?.pageId !== pageId || !ev?.detail?.page) return;
      if (pendingLocalWritesRef.current > 0 || isTitleComposingRef.current) return;
      setPage(ev.detail.page);
      setBreadcrumbs((prev) =>
        applyBreadcrumbPatch(prev, pageId, {
          title: ev.detail.page.title,
          icon: ev.detail.page.icon,
        }),
      );
    };
    window.addEventListener("nosha:data-changed", onDataChanged);
    window.addEventListener("nosha:page-merged", onPageMerged);
    return () => {
      clearTimeout(tid);
      window.removeEventListener("nosha:data-changed", onDataChanged);
      window.removeEventListener("nosha:page-merged", onPageMerged);
    };
  }, [loadPage]);

  useEffect(() => {
    return subscribeUndoEvents((ev) => {
      if (ev.kind !== "page_meta" || ev.entityId !== pageId || !ev.state) {
        return;
      }
      if (isTitleComposingRef.current) return;
      localMetaVersionRef.current += 1;
      setPage((prev) => (prev ? { ...prev, ...ev.state } : prev));
      setBreadcrumbs((prev) => applyBreadcrumbPatch(prev, pageId, ev.state));
    });
  }, [pageId]);

  useEffect(() => {
    if (!menuOpen && !emojiMenuOpen && !titleDirMenuOpen) return;
    const onDown = () => {
      setMenuOpen(false);
      setEmojiMenuOpen(false);
      setTitleDirMenuOpen(false);
    };
    window.addEventListener("click", onDown);
    return () => window.removeEventListener("click", onDown);
  }, [emojiMenuOpen, menuOpen, titleDirMenuOpen]);

  // Auto-focus page title when opening a newly created / untitled page (Notion UX)
  useEffect(() => {
    if (!page || autoFocusedPageRef.current === page.id) return;
    autoFocusedPageRef.current = page.id;
    if (!page.title?.trim()) {
      requestAnimationFrame(() => {
        titleInputRef.current?.focus();
      });
    }
  }, [page]);

  // Observe available workspace width (from Sidebar edge to viewport end) for responsive notebook bounds
  useEffect(() => {
    const el = workspaceMeasureRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setWorkspaceWidth(w);
    };
    measure();
    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(el);
    }
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [page?.id]);

  function patchPage(patch, recordUndo = true) {
    const uid = user?.id;
    const targetPageId = page?.id || pageId;
    if (!uid || !targetPageId) return Promise.resolve(null);

    setPage((prev) => (prev ? { ...prev, ...patch } : prev));
    if ("title" in patch || "icon" in patch) {
      setBreadcrumbs((prev) => applyBreadcrumbPatch(prev, targetPageId, patch));
    }

    localMetaVersionRef.current += 1;
    pendingLocalWritesRef.current += 1;

    const writePromise = metaWriteQueueRef.current
      .catch(() => {})
      .then(() => updateLocalPageMeta(uid, targetPageId, patch, { recordUndo }))
      .finally(() => {
        if (activePageIdRef.current === targetPageId) {
          pendingLocalWritesRef.current = Math.max(
            0,
            pendingLocalWritesRef.current - 1,
          );
        }
      });

    metaWriteQueueRef.current = writePromise;
    return writePromise;
  }

  async function handleCoverUpload(e) {
    const file = e.target.files?.[0];
    if (!file || !user?.id) return;
    const up = await queueAndUploadAsset(user.id, file);
    setCoverUrl(up.previewUrl);
    await patchPage({ cover: { assetId: up.assetId, posX: 50, posY: 50 } }, false);
    e.target.value = "";
  }

  function handleCoverPointerDown(e) {
    if (e.button !== 0 || !page?.cover) return;
    if (
      e.target instanceof Element &&
      e.target.closest('[data-cover-actions="true"]')
    ) {
      return;
    }
    e.preventDefault();

    const rect = e.currentTarget.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startPos = {
      posX: Number.isFinite(page.cover?.posX) ? page.cover.posX : 50,
      posY: Number.isFinite(page.cover?.posY) ? page.cover.posY : 50,
    };
    let latestPos = startPos;
    let moved = false;
    setDragCoverPos(startPos);

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) >= 2) moved = true;
      latestPos = computeCoverDragPosition(
        startPos,
        dx,
        dy,
        rect.width,
        rect.height,
      );
      setDragCoverPos(latestPos);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDragCoverPos(null);
      if (moved) {
        void patchPage(
          { cover: { ...(page.cover || {}), ...latestPos } },
          false,
        );
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  async function handleIconUpload(e) {
    const file = e.target.files?.[0];
    if (!file || !user?.id) return;
    const up = await queueAndUploadAsset(user.id, file);
    setIconImgUrl(up.previewUrl);
    await patchPage({ icon: { type: "asset", assetId: up.assetId } }, false);
    setEmojiMenuOpen(false);
    e.target.value = "";
  }

  const breadcrumbEl = (
    <div className="flex items-center gap-0.5 text-[14px] text-[var(--text)] truncate">
      {breadcrumbs.map((b, idx) => (
        <span key={b.id} className="inline-flex items-center gap-0.5 min-w-0">
          {idx > 0 && (
            <span className="px-1 text-[var(--text-subtle)] select-none">/</span>
          )}
          <Link
            href={b.kind === "database" ? `/database/${b.id}` : `/page/${b.id}`}
            className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 truncate hover:bg-[var(--surface-hover)] transition-colors"
          >
            <PageIcon
              icon={b.icon}
              imgClassName="h-3.5 w-3.5 rounded-[3px]"
              emojiClassName="text-[14px] leading-none"
            />
            <span className="truncate">{b.title || t.page.untitled}</span>
          </Link>
        </span>
      ))}
    </div>
  );

  const fontClass =
    page?.appearance?.font === "serif"
      ? "font-editor-serif"
      : page?.appearance?.font === "mono"
        ? "font-editor-mono"
        : "";
  const sizeClass = page?.appearance?.smallText ? "text-sm" : "text-base";
  const effectiveAppearance =
    dragWidthRatio !== null
      ? { ...(page?.appearance || {}), widthRatio: dragWidthRatio }
      : page?.appearance;
  const notebookLayout = resolveNotebookWidth(effectiveAppearance, workspaceWidth);
  const notebookBounds = notebookLayout.bounds;
  const currentWidthPct = Math.round(notebookLayout.widthRatio * 100);

  const topbarExtra = page ? (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={() =>
          setShareModal({ open: true, targetType: "PAGE", blockId: null })
        }
        title={t.common.share}
        className="h-7 inline-flex items-center gap-1 rounded-[5px] px-2 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
      >
        <Share2 className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">{t.common.share}</span>
      </button>

      <button
        type="button"
        onClick={() => setHistoryOpen(true)}
        title={t.page.versionHistory}
        aria-label={t.page.versionHistory}
        className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <History className="h-4 w-4" />
      </button>

      <div className="relative" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          aria-label={t.page.appearance}
          className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        {menuOpen && (
          <div className="absolute top-9 end-0 z-50 w-[244px] rounded-[8px] bg-[var(--surface)] shadow-[var(--shadow-popover)] p-2 text-[13px] text-[var(--text)] space-y-2">
            <div className="grid grid-cols-3 gap-1">
              {[
                { key: "default", label: t.page.fontDefault, cls: "" },
                { key: "serif", label: t.page.fontSerif, cls: "font-editor-serif" },
                { key: "mono", label: t.page.fontMono, cls: "font-editor-mono" },
              ].map((f) => {
                const active = (page.appearance?.font || "default") === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() =>
                      patchPage(
                        { appearance: { ...(page.appearance || {}), font: f.key } },
                        false,
                      )
                    }
                    className={`rounded-[6px] py-1.5 px-1 flex flex-col items-center gap-0.5 cursor-pointer transition-colors ${
                      active
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "hover:bg-[var(--surface-hover)] text-[var(--text-muted)]"
                    }`}
                  >
                    <span className={`text-[17px] font-semibold leading-tight ${f.cls}`}>
                      Ag
                    </span>
                    <span className="text-[11px]">{f.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-0.5 border-t border-[var(--border)] pt-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(page.appearance?.smallText)}
                onClick={() =>
                  patchPage(
                    {
                      appearance: {
                        ...(page.appearance || {}),
                        smallText: !page.appearance?.smallText,
                      },
                    },
                    false,
                  )
                }
                className="w-full flex items-center justify-between rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <span>{t.page.smallText}</span>
                <span
                  className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                    page.appearance?.smallText
                      ? "bg-[var(--accent)] justify-end"
                      : "bg-[var(--border-strong)] justify-start"
                  }`}
                >
                  <span className="h-3 w-3 rounded-full bg-white shadow-xs" />
                </span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={
                  notebookBounds.isCompactViewport
                    ? Boolean(page.appearance?.fullWidth)
                    : notebookLayout.widthRatio >= notebookBounds.maxRatio - 0.01
                }
                onClick={() => {
                  const isAtMax = notebookBounds.isCompactViewport
                    ? Boolean(page.appearance?.fullWidth)
                    : notebookLayout.widthRatio >= notebookBounds.maxRatio - 0.01;
                  const targetRatio = isAtMax
                    ? NOTEBOOK_DEFAULT_RATIO
                    : NOTEBOOK_MAX_RATIO;
                  void patchPage(
                    {
                      appearance: {
                        ...(page.appearance || {}),
                        fullWidth: !isAtMax,
                        widthRatio: targetRatio,
                      },
                    },
                    false,
                  );
                }}
                className="w-full flex items-center justify-between rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <span>{t.page.fullWidth}</span>
                <span
                  className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                    (notebookBounds.isCompactViewport
                      ? page.appearance?.fullWidth
                      : notebookLayout.widthRatio >= notebookBounds.maxRatio - 0.01)
                      ? "bg-[var(--accent)] justify-end"
                      : "bg-[var(--border-strong)] justify-start"
                  }`}
                >
                  <span className="h-3 w-3 rounded-full bg-white shadow-xs" />
                </span>
              </button>

              {!notebookBounds.isCompactViewport && (
                <div className="px-2 pt-2 pb-1 space-y-1.5 border-t border-[var(--border)] mt-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>{t.page.notebookWidth}</span>
                    <span dir="ltr" className="font-mono text-[var(--text)]">
                      {currentWidthPct}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={notebookBounds.minRatio}
                    max={notebookBounds.maxRatio}
                    step={0.01}
                    value={notebookLayout.widthRatio}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      void applyNotebookWidthRatio(val);
                    }}
                    className="w-full accent-[var(--accent)] cursor-pointer"
                  />
                  <div className="grid grid-cols-3 gap-1">
                    {[
                      {
                        key: "min",
                        label: t.page.widthMin,
                        ratio: notebookBounds.minRatio,
                      },
                      {
                        key: "default",
                        label: t.page.widthDefault,
                        ratio: notebookBounds.defaultRatio,
                      },
                      {
                        key: "max",
                        label: t.page.widthMax,
                        ratio: notebookBounds.maxRatio,
                      },
                    ].map((preset) => {
                      const active =
                        Math.abs(notebookLayout.widthRatio - preset.ratio) < 0.015;
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() => void applyNotebookWidthRatio(preset.ratio)}
                          className={`rounded-[4px] px-1 py-1 text-[10px] cursor-pointer transition-colors ${
                            active
                              ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                              : "bg-[var(--surface-muted)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-[var(--border)] pt-1.5 space-y-0.5">
              <button
                type="button"
                onClick={async () => {
                  const created = await createLocalPage({
                    userId: user.id,
                    parentPageId: page.id,
                  });
                  setMenuOpen(false);
                  if (created?.page) router.push(`/page/${created.page.id}`);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <FilePlus2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span>{t.sidebar.addSubpage}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await patchPage({ isTemplate: !page.isTemplate }, false);
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <LayoutTemplate className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span>{t.page.saveTemplate}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const copy = await duplicateLocalPage(user.id, page.id);
                  setMenuOpen(false);
                  if (copy) router.push(`/page/${copy.id}`);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span>{t.common.duplicate}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setImportExportOpen(true);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <UploadCloud className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span>{t.page.exportMenu}</span>
              </button>
              <div className="my-1 border-t border-[var(--border)]" />
              <button
                type="button"
                onClick={async () => {
                  const deletedIds = await softDeleteLocalPage(user.id, page.id);
                  setMenuOpen(false);
                  setPage(null);
                  setDoc(null);
                  closeAllPopups();
                  redirectingRef.current = true;
                  const nextRoute = await resolvePostDeleteRoute(
                    user.id,
                    deletedIds,
                  );
                  router.replace(nextRoute);
                }}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t.page.moveToTrash}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  ) : null;

  async function applyNotebookWidthRatio(rawRatio) {
    if (!workspaceWidth || notebookBounds.isCompactViewport) return;
    const clampedPx = clampNotebookWidthPx(
      workspaceWidth * rawRatio,
      workspaceWidth,
    );
    const finalRatio = Number((clampedPx / workspaceWidth).toFixed(4));
    await patchPage(
      {
        appearance: {
          ...(page?.appearance || {}),
          widthRatio: finalRatio,
          fullWidth: finalRatio >= notebookBounds.maxRatio - 0.01,
        },
      },
      false,
    );
  }

  function handleNotebookResizePointerDown(side, e) {
    if (e.button !== 0 || notebookBounds.isCompactViewport || !workspaceWidth) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startWidthPx = notebookLayout.widthPx || notebookBounds.defaultPx;
    let latestRatio = Number((startWidthPx / workspaceWidth).toFixed(4));
    setIsResizingNotebook(true);
    setDragWidthRatio(latestRatio);

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const deltaWidth = side === "right" ? dx * 2 : -dx * 2;
      const nextPx = clampNotebookWidthPx(
        startWidthPx + deltaWidth,
        workspaceWidth,
      );
      latestRatio = Number((nextPx / workspaceWidth).toFixed(4));
      setDragWidthRatio(latestRatio);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setIsResizingNotebook(false);
      setDragWidthRatio(null);
      void applyNotebookWidthRatio(latestRatio);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  const hasIcon = Boolean(iconImgUrl || page?.icon?.value);
  const showHeaderControls =
    emojiMenuOpen || titleDirMenuOpen || (headerHovered && !isTyping);

  function handleWorkspaceKeyDownCapture(e) {
    if (
      e.key === "Shift" ||
      e.key === "Control" ||
      e.key === "Alt" ||
      e.key === "Meta" ||
      e.key === "Tab" ||
      e.key === "Escape"
    ) {
      return;
    }
    const target = e.target;
    if (
      target instanceof HTMLElement &&
      target.closest("[data-page-header-controls]")
    ) {
      return;
    }
    if (
      e.key.length === 1 ||
      e.key === "Backspace" ||
      e.key === "Delete" ||
      e.key === "Enter" ||
      e.key === "Process"
    ) {
      setIsTyping(true);
    }
  }

  return (
    <AppShell
      currentPageId={pageId}
      breadcrumbs={breadcrumbEl}
      topbarExtra={topbarExtra}
    >
      {notFound ? (
        <div className="mx-auto max-w-lg p-12 text-center space-y-2">
          <h1 className="text-xl font-bold">{t.page.localNotFound}</h1>
          <p className="text-sm text-[var(--text-muted)]">{t.page.localNotFoundDesc}</p>
        </div>
      ) : !page ? (
        <div className="p-8 text-sm text-[var(--text-muted)]">{t.common.loading}</div>
      ) : (
        <div
          ref={workspaceMeasureRef}
          className="pb-24 w-full"
          onKeyDownCapture={handleWorkspaceKeyDownCapture}
        >
          {/* Notion Cover — drag anywhere on cover image to reposition freely */}
          {coverUrl && (
            <div
              onPointerDown={handleCoverPointerDown}
              title={t.page.dragCoverHint}
              className="relative h-[200px] sm:h-[240px] w-full overflow-hidden bg-[var(--surface-muted)] group cursor-grab active:cursor-grabbing select-none touch-none"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={coverUrl}
                alt=""
                draggable={false}
                style={{
                  objectPosition: `${dragCoverPos?.posX ?? page.cover?.posX ?? 50}% ${dragCoverPos?.posY ?? page.cover?.posY ?? 50}%`,
                }}
                className="w-full h-full object-cover pointer-events-none select-none"
              />
              <div
                data-cover-actions="true"
                onPointerDown={(e) => e.stopPropagation()}
                className="no-print absolute bottom-3 end-4 flex items-center gap-1 rounded-[6px] bg-[var(--surface)]/95 shadow-[var(--shadow-popover)] p-1 text-[var(--text)] opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity"
              >
                <label
                  title={t.page.changeCover}
                  aria-label={t.page.changeCover}
                  className="h-7 w-7 flex items-center justify-center rounded-[4px] hover:bg-[var(--surface-hover)] cursor-pointer text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  <ImagePlus className="h-4 w-4" />
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleCoverUpload}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => patchPage({ cover: null }, false)}
                  title={t.page.removeCover}
                  aria-label={t.page.removeCover}
                  className="h-7 w-7 flex items-center justify-center rounded-[4px] hover:bg-[var(--danger-soft)] cursor-pointer text-[var(--text-muted)] hover:text-[var(--danger)]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          <div
            style={
              notebookLayout.widthPx
                ? { maxWidth: `${notebookLayout.widthPx}px` }
                : { maxWidth: "clamp(708px, 66.67%, 75%)" }
            }
            className={`relative mx-auto w-full px-6 sm:px-14 pt-10 sm:pt-14 space-y-2 ${fontClass} ${sizeClass}`}
          >
            {!notebookBounds.isCompactViewport && (
              <>
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={t.page.dragResizeHint}
                  title={t.page.dragResizeHint}
                  data-notebook-resize-handle="left"
                  onPointerDown={(e) => handleNotebookResizePointerDown("left", e)}
                  onDoubleClick={() =>
                    void applyNotebookWidthRatio(NOTEBOOK_DEFAULT_RATIO)
                  }
                  className="no-print hidden md:flex group/rail absolute top-8 bottom-0 left-0 -translate-x-1/2 w-4 z-20 cursor-ew-resize items-center justify-center touch-none select-none"
                >
                  <div
                    className={`w-[2px] h-full rounded-full transition-colors ${
                      isResizingNotebook
                        ? "bg-[var(--accent)]"
                        : "bg-transparent group-hover/rail:bg-[var(--border-strong)]"
                    }`}
                  />
                </div>
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={t.page.dragResizeHint}
                  title={t.page.dragResizeHint}
                  data-notebook-resize-handle="right"
                  onPointerDown={(e) => handleNotebookResizePointerDown("right", e)}
                  onDoubleClick={() =>
                    void applyNotebookWidthRatio(NOTEBOOK_DEFAULT_RATIO)
                  }
                  className="no-print hidden md:flex group/rail absolute top-8 bottom-0 right-0 translate-x-1/2 w-4 z-20 cursor-ew-resize items-center justify-center touch-none select-none"
                >
                  <div
                    className={`w-[2px] h-full rounded-full transition-colors ${
                      isResizingNotebook
                        ? "bg-[var(--accent)]"
                        : "bg-transparent group-hover/rail:bg-[var(--border-strong)]"
                    }`}
                  />
                </div>
                {isResizingNotebook && (
                  <div
                    dir="ltr"
                    className="no-print fixed top-14 left-1/2 -translate-x-1/2 z-50 rounded-full border border-[var(--border-strong)] bg-[var(--surface)]/95 px-2.5 py-0.5 text-[11px] font-medium text-[var(--text)] shadow-md pointer-events-none"
                  >
                    {currentWidthPct}% ({notebookLayout.widthPx}px)
                  </div>
                )}
              </>
            )}
            {/* Page Header Hover Group */}
            <div
              className="space-y-2"
              onPointerEnter={(e) => {
                if (e.pointerType === "touch") return;
                lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
                setHeaderHovered(true);
                setIsTyping(false);
              }}
              onPointerMove={(e) => {
                if (e.pointerType === "touch") return;
                const dx = Math.abs(e.clientX - lastPointerPosRef.current.x);
                const dy = Math.abs(e.clientY - lastPointerPosRef.current.y);
                if (dx + dy < 2) return;
                lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
                if (!headerHovered) setHeaderHovered(true);
                if (isTyping) setIsTyping(false);
              }}
              onPointerDown={(e) => {
                if (e.pointerType === "touch") {
                  setHeaderHovered(true);
                  setIsTyping(false);
                }
              }}
              onPointerLeave={() => {
                setHeaderHovered(false);
              }}
            >
              {/* Subtle Notion-style hover controls above title (hidden while typing, reappear on title hover) */}
              <div
                data-page-header-controls="true"
                className={`no-print flex flex-wrap items-center gap-1 text-[13px] text-[var(--text-subtle)] transition-opacity duration-150 ${
                  showHeaderControls
                    ? "opacity-100 pointer-events-auto"
                    : "opacity-0 pointer-events-none"
                }`}
              >
                {!hasIcon && (
                  <div className="relative" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => setEmojiMenuOpen((o) => !o)}
                      className="inline-flex items-center gap-1 rounded-[5px] px-2 py-1 hover:bg-[var(--surface-hover)] hover:text-[var(--text-muted)] cursor-pointer"
                    >
                      <Smile className="h-3.5 w-3.5" />
                      <span>{t.page.addIcon}</span>
                    </button>
                    {emojiMenuOpen && (
                      <div className="absolute top-8 start-0 z-40 w-60 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[var(--shadow-popover)] space-y-2 text-xs text-[var(--text)]">
                        <div className="flex flex-wrap gap-1">
                          {QUICK_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => {
                                setIconImgUrl("");
                                patchPage({ icon: { type: "emoji", value: em } }, false);
                                setEmojiMenuOpen(false);
                              }}
                              className="p-1.5 rounded-[5px] hover:bg-[var(--surface-hover)] text-base cursor-pointer"
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                        <label className="block rounded-[5px] border border-[var(--border)] px-2 py-1 text-center cursor-pointer hover:bg-[var(--surface-hover)]">
                          {t.editor.image.upload}
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={handleIconUpload}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {!coverUrl && (
                  <label className="inline-flex items-center gap-1 rounded-[5px] px-2 py-1 hover:bg-[var(--surface-hover)] hover:text-[var(--text-muted)] cursor-pointer">
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>{t.page.addCover}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleCoverUpload}
                    />
                  </label>
                )}

                {/* Compact Title Direction & Alignment Trigger */}
                <div className="relative ms-auto" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => setTitleDirMenuOpen((o) => !o)}
                    title={
                      (page.titleDirection || "rtl") === "rtl"
                        ? t.page.titleDirRtl
                        : t.page.titleDirLtr
                    }
                    className="inline-flex items-center gap-1 rounded-[5px] px-2 py-1 hover:bg-[var(--surface-hover)] hover:text-[var(--text-muted)] cursor-pointer text-xs"
                  >
                    {(page.titleDirection || "rtl") === "rtl" ? (
                      <ArrowLeft className="h-3 w-3" />
                    ) : (
                      <ArrowRight className="h-3 w-3" />
                    )}
                    <span>{(page.titleDirection || "rtl").toUpperCase()}</span>
                  </button>
                  {titleDirMenuOpen && (
                    <div className="absolute top-8 end-0 z-40 w-44 rounded-[8px] bg-[var(--surface)] p-2 shadow-[var(--shadow-popover)] space-y-2 text-xs text-[var(--text)]">
                      <div dir="ltr" className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          title={t.editor.directionLtr}
                          aria-label={t.editor.directionLtr}
                          aria-pressed={page.titleDirection === "ltr"}
                          onClick={() => patchPage({ titleDirection: "ltr" }, false)}
                          className={`flex items-center justify-center gap-1 rounded-[4px] py-1 cursor-pointer transition-colors ${
                            page.titleDirection === "ltr"
                              ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold ring-1 ring-[var(--accent)]/35"
                              : "hover:bg-[var(--surface-hover)]"
                          }`}
                        >
                          <span>LTR</span>
                          <ArrowRight className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title={t.editor.directionRtl}
                          aria-label={t.editor.directionRtl}
                          aria-pressed={(page.titleDirection || "rtl") === "rtl"}
                          onClick={() => patchPage({ titleDirection: "rtl" }, false)}
                          className={`flex items-center justify-center gap-1 rounded-[4px] py-1 cursor-pointer transition-colors ${
                            (page.titleDirection || "rtl") === "rtl"
                              ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold ring-1 ring-[var(--accent)]/35"
                              : "hover:bg-[var(--surface-hover)]"
                          }`}
                        >
                          <ArrowLeft className="h-3 w-3" />
                          <span>RTL</span>
                        </button>
                      </div>
                      <div dir="ltr" className="grid grid-cols-4 gap-1 border-t border-[var(--border)] pt-1.5">
                        {[
                          { key: "left", Icon: AlignLeft, title: t.editor.alignLeft },
                          { key: "center", Icon: AlignCenter, title: t.editor.alignCenter },
                          { key: "right", Icon: AlignRight, title: t.editor.alignRight },
                          { key: "justify", Icon: AlignJustify, title: t.editor.alignJustify },
                        ].map(({ key, Icon, title }) => (
                          <button
                            key={key}
                            type="button"
                            title={title}
                            aria-label={title}
                            aria-pressed={(page.titleAlignment || "right") === key}
                            onClick={() => patchPage({ titleAlignment: key }, false)}
                            className={`flex items-center justify-center rounded-[4px] py-1 cursor-pointer transition-colors ${
                              (page.titleAlignment || "right") === key
                                ? "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/35"
                                : "hover:bg-[var(--surface-hover)]"
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Inline small editable/removable icon directly before the Page Title */}
              <div
                dir={page.titleDirection || "rtl"}
                className="flex items-start gap-2.5 pb-2"
              >
                {hasIcon && (
                  <div
                    className="relative shrink-0 mt-1 sm:mt-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => setEmojiMenuOpen((o) => !o)}
                      title={t.page.changeIcon}
                      aria-label={t.page.changeIcon}
                      className="h-8 w-8 sm:h-9 sm:w-9 flex items-center justify-center rounded-[6px] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
                    >
                      {iconImgUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={iconImgUrl}
                          alt=""
                          className="h-6 w-6 rounded-[4px] object-cover"
                        />
                      ) : (
                        <span className="text-[24px] leading-none select-none">
                          {page.icon.value}
                        </span>
                      )}
                    </button>
                    {emojiMenuOpen && (
                      <div className="no-print absolute top-full start-0 mt-1.5 z-40 w-60 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[var(--shadow-popover)] space-y-2 text-xs text-[var(--text)]">
                        <div className="flex flex-wrap gap-1">
                          {QUICK_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => {
                                setIconImgUrl("");
                                patchPage(
                                  { icon: { type: "emoji", value: em } },
                                  false,
                                );
                                setEmojiMenuOpen(false);
                              }}
                              className="p-1.5 rounded-[5px] hover:bg-[var(--surface-hover)] text-base cursor-pointer"
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <label className="flex-1 rounded-[5px] border border-[var(--border)] px-2 py-1 text-center cursor-pointer hover:bg-[var(--surface-hover)]">
                            {t.editor.image.upload}
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={handleIconUpload}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setIconImgUrl("");
                              setEmojiMenuOpen(false);
                              void patchPage({ icon: null }, false);
                            }}
                            title={t.page.removeIcon}
                            className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--border)] px-2 py-1 text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>{t.page.removeIcon}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <AutoGrowTextarea
                  ref={titleInputRef}
                  value={page.title || ""}
                  dir={page.titleDirection || "rtl"}
                  style={{ textAlign: page.titleAlignment || "right" }}
                  onCompositionStart={() => {
                    isTitleComposingRef.current = true;
                  }}
                  onCompositionEnd={() => {
                    isTitleComposingRef.current = false;
                  }}
                  onChange={(e) => {
                    setIsTyping(true);
                    patchPage({ title: e.target.value }, true);
                  }}
                  onEnter={() => {
                    const editorEl = document.querySelector(".nosha-prosemirror");
                    if (editorEl instanceof HTMLElement) editorEl.focus();
                  }}
                  placeholder={t.page.newPagePlaceholder}
                  className="flex-1 min-w-0 text-[34px] sm:text-[40px] font-bold leading-[1.2] tracking-[-0.02em] pb-0"
                  textareaClassName="placeholder:text-[var(--text-placeholder)]"
                />
              </div>
            </div>

            {/* Main Block Editor */}
            {doc && <NoshaEditor key={page.id} documentId={page.id} initialDoc={doc} />}

            {/* Understated Subpages (only shown when subpages exist) & Backlinks */}
            {subpages.length > 0 && (
              <div className="no-print pt-6 mt-8 border-t border-[var(--border)] space-y-1.5">
                <div className="flex items-center justify-between text-xs font-medium text-[var(--text-subtle)]">
                  <span>
                    {t.page.subpages} ({subpages.length})
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const created = await createLocalPage({
                        userId: user.id,
                        parentPageId: page.id,
                      });
                      if (created?.page) router.push(`/page/${created.page.id}`);
                    }}
                    className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                    <span>{t.sidebar.addSubpage}</span>
                  </button>
                </div>
                <div className="space-y-0.5">
                  {subpages.map((sp) => (
                    <Link
                      key={sp.id}
                      href={`/page/${sp.id}`}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          type: "subpage",
                          data: sp,
                        });
                      }}
                      className="flex items-center gap-2 rounded-[5px] px-2 py-1.5 text-[14px] hover:bg-[var(--surface-hover)] transition-colors"
                    >
                      <PageIcon
                        icon={sp.icon}
                        imgClassName="h-4 w-4 rounded-[3px]"
                        emojiClassName="text-base leading-none"
                        fallback={
                          <FileText className="h-4 w-4 text-[var(--text-subtle)] shrink-0" />
                        }
                      />
                      <span className="truncate underline decoration-[var(--border-strong)] underline-offset-4">
                        {sp.title || t.page.untitled}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            <div className="no-print">
              <BacklinksPanel pageId={page.id} />
            </div>
          </div>
        </div>
      )}

      <VersionHistoryDrawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        pageId={pageId}
        currentPage={page}
        currentDoc={doc}
        onRestored={() => loadPage()}
      />

      {page && (
        <SharePublishModal
          open={shareModal.open}
          onClose={() =>
            setShareModal((prev) => ({ ...prev, open: false }))
          }
          pageId={page.id}
          pageTitle={page.title || t.page.untitled}
          targetType={shareModal.targetType}
          blockId={shareModal.blockId}
        />
      )}
    </AppShell>
  );
}
