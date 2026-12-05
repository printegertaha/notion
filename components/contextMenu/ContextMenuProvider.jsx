"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  ChevronRight,
  ClipboardPaste,
  Columns3,
  Copy,
  ExternalLink,
  FileText,
  FolderInput,
  Pencil,
  Pin,
  PinOff,
  Scissors,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import {
  duplicateLocalDatabase,
  duplicateLocalPage,
  movePageInTree,
  resolvePostDeleteRoute,
  softDeleteLocalDatabase,
  softDeleteLocalPage,
  togglePinLocalPage,
  updateLocalPageMeta,
} from "@/lib/local/actions.js";
import {
  generateSortKeyBetween,
  isRouteAffectedByDeletedPages,
  wouldCreatePageCycle,
} from "@/lib/pages/tree.js";
import {
  BLOCK_TURN_INTO_OPTIONS,
  clampMenuPosition,
  getContextMenuActions,
} from "@/lib/contextMenu/helpers.js";

const ContextMenuContext = createContext(null);

export function useContextMenu() {
  const ctx = useContext(ContextMenuContext);
  if (!ctx) {
    throw new Error("useContextMenu must be used inside ContextMenuProvider");
  }
  return ctx;
}

/**
 * Light-dismiss fallback for native <dialog closedby="any"> on browsers without closedBy.
 */
function attachDialogLightDismiss(dialog) {
  if (!dialog || "closedBy" in HTMLDialogElement.prototype) return () => {};
  const isOutside = (e) => {
    const r = dialog.getBoundingClientRect();
    return (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    );
  };
  let pressedOutside = false;
  const onDown = (e) => {
    pressedOutside = isOutside(e);
  };
  const onUp = (e) => {
    if (pressedOutside && isOutside(e)) dialog.close("cancel");
  };
  dialog.addEventListener("pointerdown", onDown);
  dialog.addEventListener("pointerup", onUp);
  return () => {
    dialog.removeEventListener("pointerdown", onDown);
    dialog.removeEventListener("pointerup", onUp);
  };
}

export default function ContextMenuProvider({ children }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, t, closeAllPopups } = useApp();

  const menuId = useId();
  const confirmTitleId = useId();
  const renameTitleId = useId();
  const moveTitleId = useId();

  const anchorRef = useRef(null);
  const popoverRef = useRef(null);
  const confirmDialogRef = useRef(null);
  const renameDialogRef = useRef(null);
  const moveDialogRef = useRef(null);
  const toastTimerRef = useRef(null);
  const editableTargetRef = useRef(null);

  // Active context menu state: { x, y, type, data, callbacks }
  const [menu, setMenu] = useState(null);
  const [turnIntoOpen, setTurnIntoOpen] = useState(false);
  const [toast, setToast] = useState("");

  // Modal states (driven via native <dialog>.showModal())
  const [confirmState, setConfirmState] = useState(null);
  const [renameState, setRenameState] = useState(null);
  const [moveState, setMoveState] = useState(null);

  const showToast = useCallback((message) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 1800);
  }, []);

  const closeMenu = useCallback(() => {
    const pop = popoverRef.current;
    if (pop && typeof pop.hidePopover === "function") {
      try {
        if (pop.matches(":popover-open")) {
          pop.hidePopover();
        }
      } catch {
        // ignore if already hidden or unsupported
      }
    }
    setMenu(null);
    setTurnIntoOpen(false);
  }, []);

  const openContextMenu = useCallback((payload) => {
    setTurnIntoOpen(false);
    setMenu(payload);
  }, []);

  // Close menu on route change
  useEffect(() => {
    const tid = setTimeout(() => {
      closeMenu();
    }, 0);
    return () => clearTimeout(tid);
  }, [closeMenu, pathname]);

  // Position and show native popover when menu opens
  useLayoutEffect(() => {
    if (!menu) return;
    const pop = popoverRef.current;
    const anchor = anchorRef.current;
    if (!pop) return;

    const supportsAnchor =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("anchor-name: --a");

    if (anchor) {
      anchor.style.left = `${menu.x}px`;
      anchor.style.top = `${menu.y}px`;
    }

    const supportsPopover = typeof pop.showPopover === "function";

    if (supportsPopover) {
      try {
        if (pop.matches(":popover-open")) {
          pop.hidePopover();
        }
        if (supportsAnchor && anchor) {
          pop.style.removeProperty("left");
          pop.style.removeProperty("top");
          pop.showPopover({ source: anchor });
        } else {
          pop.showPopover();
        }
      } catch {
        // fallback handled below
      }
    }

    // Clamp position manually when CSS Anchor Positioning is not supported
    if (!supportsAnchor) {
      const rect = pop.getBoundingClientRect();
      const { left, top } = clampMenuPosition({
        x: menu.x,
        y: menu.y,
        menuWidth: rect.width || 224,
        menuHeight: rect.height || 260,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
    }

    // Focus first enabled button for keyboard accessibility
    const firstBtn = pop.querySelector('button[role="menuitem"]:not(:disabled)');
    if (firstBtn instanceof HTMLElement) {
      firstBtn.focus({ preventScroll: true });
    }
  }, [menu]);

  // Sync React state when native popover is light-dismissed (outside click / Escape)
  useEffect(() => {
    const pop = popoverRef.current;
    if (!pop) return;
    const onToggle = (e) => {
      if (e.newState === "closed") {
        setMenu(null);
        setTurnIntoOpen(false);
      }
    };
    pop.addEventListener("toggle", onToggle);
    return () => pop.removeEventListener("toggle", onToggle);
  }, []);

  // Right-click Paste menu on any writable input, textarea, or editable field
  useEffect(() => {
    const onEditableContextMenu = (e) => {
      if (e.defaultPrevented) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const inputEl = target.closest(
        'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="hidden"]):not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly])',
      );
      const ceEl = !inputEl ? target.closest('[contenteditable="true"]') : null;
      if (!inputEl && !ceEl) return;

      const sel = window.getSelection();
      editableTargetRef.current = {
        el: inputEl || ceEl,
        isInput: Boolean(inputEl),
        selStart: inputEl ? inputEl.selectionStart : null,
        selEnd: inputEl ? inputEl.selectionEnd : null,
        range:
          ceEl && sel && sel.rangeCount > 0
            ? sel.getRangeAt(0).cloneRange()
            : null,
      };

      e.preventDefault();
      openContextMenu({
        x: e.clientX,
        y: e.clientY,
        type: "editable",
        data: { title: t.contextMenu.paste },
      });
    };

    window.addEventListener("contextmenu", onEditableContextMenu);
    return () => window.removeEventListener("contextmenu", onEditableContextMenu);
  }, [openContextMenu, t.contextMenu.paste]);

  // Outside click, Escape, and resize dismissal (popover="manual" prevents right-click release from auto-closing)
  useEffect(() => {
    if (!menu) return;
    let active = false;
    const rafId = requestAnimationFrame(() => {
      active = true;
    });

    const onPointerDown = (e) => {
      if (!active) return;
      const pop = popoverRef.current;
      if (pop && !pop.contains(e.target)) {
        closeMenu();
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
      }
    };
    const onResize = () => closeMenu();

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
    };
  }, [closeMenu, menu]);

  // Open/close native <dialog> modals cleanly
  useEffect(() => {
    const dlg = confirmDialogRef.current;
    if (!dlg) return;
    if (confirmState && !dlg.open) {
      dlg.returnValue = "";
      dlg.showModal();
    } else if (!confirmState && dlg.open) {
      dlg.close();
    }
    return attachDialogLightDismiss(dlg);
  }, [confirmState]);

  useEffect(() => {
    const dlg = renameDialogRef.current;
    if (!dlg) return;
    if (renameState && !dlg.open) {
      dlg.returnValue = "";
      dlg.showModal();
    } else if (!renameState && dlg.open) {
      dlg.close();
    }
    return attachDialogLightDismiss(dlg);
  }, [renameState]);

  useEffect(() => {
    const dlg = moveDialogRef.current;
    if (!dlg) return;
    if (moveState && !dlg.open) {
      dlg.returnValue = "";
      dlg.showModal();
    } else if (!moveState && dlg.open) {
      dlg.close();
    }
    return attachDialogLightDismiss(dlg);
  }, [moveState]);

  // Arrow-key navigation inside the context menu
  const handleMenuKeyDown = (e) => {
    const pop = popoverRef.current;
    if (!pop) return;
    const items = Array.from(
      pop.querySelectorAll('button[role="menuitem"]:not(:disabled)'),
    );
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = items[(idx + 1) % items.length];
      next?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = items[(idx - 1 + items.length) % items.length];
      prev?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  // --- Action Handlers ---

  const handleEditablePaste = useCallback(async () => {
    const targetInfo = editableTargetRef.current;
    closeMenu();
    if (!targetInfo?.el || !document.contains(targetInfo.el)) return;
    targetInfo.el.focus({ preventScroll: true });

    let clipText = "";
    try {
      clipText = (await navigator.clipboard?.readText?.()) ?? "";
    } catch {
      clipText = "";
    }

    if (!clipText) {
      let pastedNative = false;
      try {
        pastedNative = document.execCommand("paste");
      } catch {
        pastedNative = false;
      }
      if (!pastedNative) {
        showToast(t.contextMenu.pasteFailed);
      }
      return;
    }

    if (targetInfo.isInput) {
      const el = targetInfo.el;
      const start =
        typeof targetInfo.selStart === "number"
          ? targetInfo.selStart
          : el.value.length;
      const end =
        typeof targetInfo.selEnd === "number"
          ? targetInfo.selEnd
          : el.value.length;
      const nextVal = el.value.slice(0, start) + clipText + el.value.slice(end);
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) {
        setter.call(el, nextVal);
      } else {
        el.value = nextVal;
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
      const caret = start + clipText.length;
      try {
        el.setSelectionRange(caret, caret);
      } catch {
        // ignore for inputs that do not support selection ranges
      }
    } else {
      const sel = window.getSelection();
      if (targetInfo.range && sel) {
        sel.removeAllRanges();
        sel.addRange(targetInfo.range);
      }
      document.execCommand("insertText", false, clipText);
    }
  }, [closeMenu, showToast, t.contextMenu.pasteFailed]);

  const handleOpen = useCallback(() => {
    if (!menu) return;
    const { type, data, callbacks } = menu;
    closeMenu();
    if (callbacks?.onOpen) {
      callbacks.onOpen();
      return;
    }
    if (type === "page" || type === "subpage") {
      router.push(`/page/${data.id}`);
    } else if (type === "database") {
      router.push(`/database/${data.id}`);
    }
  }, [closeMenu, menu, router]);

  const handleRename = useCallback(() => {
    if (!menu) return;
    const { type, data, callbacks } = menu;
    closeMenu();
    if (callbacks?.onRename) {
      callbacks.onRename(data);
      return;
    }
    if (type === "page" || type === "subpage") {
      setRenameState({
        kind: "page",
        id: data.id,
        value: data.title || "",
      });
    }
  }, [closeMenu, menu]);

  const handlePinToggle = useCallback(async () => {
    if (!menu || !user?.id) return;
    const { type, data, callbacks } = menu;
    closeMenu();
    if (type === "pages_bulk") {
      const list = Array.isArray(data?.pages) ? data.pages : [];
      if (!list.length) return;
      const shouldPin = list.some((p) => !p.appearance?.pinned);
      for (const p of list) {
        const isPinnedNow = Boolean(p.appearance?.pinned);
        if (isPinnedNow !== shouldPin) {
          await togglePinLocalPage(user.id, p.id);
        }
      }
      await callbacks?.onBulkDone?.();
      showToast(
        shouldPin ? t.contextMenu.toastPinned : t.contextMenu.toastUnpinned,
      );
      return;
    }
    const updated = await togglePinLocalPage(user.id, data.id);
    if (updated) {
      showToast(
        updated.appearance?.pinned
          ? t.contextMenu.toastPinned
          : t.contextMenu.toastUnpinned,
      );
    }
  }, [closeMenu, menu, showToast, t.contextMenu.toastPinned, t.contextMenu.toastUnpinned, user]);

  const handleDuplicate = useCallback(async () => {
    if (!menu || !user?.id) return;
    const { type, data, callbacks } = menu;
    closeMenu();
    if (callbacks?.onDuplicate) {
      await callbacks.onDuplicate();
      showToast(t.contextMenu.toastDuplicated);
      return;
    }
    if (type === "pages_bulk") {
      const list = Array.isArray(data?.pages) ? data.pages : [];
      for (const p of list) {
        await duplicateLocalPage(user.id, p.id);
      }
      await callbacks?.onBulkDone?.();
      showToast(t.contextMenu.toastDuplicated);
      return;
    }
    if (type === "page" || type === "subpage") {
      const copy = await duplicateLocalPage(user.id, data.id);
      if (copy) {
        showToast(t.contextMenu.toastDuplicated);
        router.push(`/page/${copy.id}`);
      }
    } else if (type === "database") {
      const copy = await duplicateLocalDatabase(user.id, data.id);
      if (copy) {
        showToast(t.contextMenu.toastDuplicated);
        router.push(`/database/${copy.id}`);
      }
    }
  }, [closeMenu, menu, router, showToast, t.contextMenu.toastDuplicated, user]);

  const handleShare = useCallback(async () => {
    if (!menu) return;
    const { type, data } = menu;
    closeMenu();
    if (typeof window === "undefined") return;
    const textToCopy =
      type === "pages_bulk"
        ? (data?.pages || [])
            .map((p) => `${window.location.origin}/page/${p.id}`)
            .join("\n")
        : `${window.location.origin}/page/${data.id}`;
    try {
      await navigator.clipboard?.writeText(textToCopy);
      showToast(t.contextMenu.toastLinkCopied);
    } catch {
      showToast(t.contextMenu.toastLinkCopied);
    }
  }, [closeMenu, menu, showToast, t.contextMenu.toastLinkCopied]);

  const handleOpenMoveDialog = useCallback(async () => {
    if (!menu || !user?.id) return;
    const { type, data, callbacks } = menu;
    closeMenu();
    const db = getLocalDb();
    if (!db) return;
    const allPages = await db.pages.where("userId").equals(user.id).toArray();
    const activePages = allPages.filter((p) => !p.deletedAt && !p.databaseId);

    if (type === "pages_bulk") {
      const bulkPages = Array.isArray(data?.pages) ? data.pages : [];
      const bulkIds = new Set(bulkPages.map((p) => p.id));
      const validDestinations = activePages.filter(
        (candidate) =>
          !bulkIds.has(candidate.id) &&
          bulkPages.every(
            (src) => !wouldCreatePageCycle(activePages, src.id, candidate.id),
          ),
      );
      setMoveState({
        bulkPages,
        page: bulkPages[0] || { id: "", parentPageId: null },
        destinations: validDestinations,
        siblings: [],
        currentIndex: -1,
        onBulkDone: callbacks?.onBulkDone,
      });
      return;
    }

    const pageData = data;
    const validDestinations = activePages.filter(
      (candidate) =>
        candidate.id !== pageData.id &&
        !wouldCreatePageCycle(activePages, pageData.id, candidate.id),
    );
    const siblings = activePages
      .filter((p) => (p.parentPageId || null) === (pageData.parentPageId || null))
      .sort((a, b) => (a.sortKey || "").localeCompare(b.sortKey || ""));
    const currentIndex = siblings.findIndex((p) => p.id === pageData.id);

    setMoveState({
      page: pageData,
      destinations: validDestinations,
      siblings,
      currentIndex,
    });
  }, [closeMenu, menu, user]);

  const handleMoveToParent = useCallback(
    async (targetParentId) => {
      if (!moveState || !user?.id) return;
      const db = getLocalDb();
      if (!db) return;
      const allPages = await db.pages.where("userId").equals(user.id).toArray();
      const siblings = allPages
        .filter(
          (p) =>
            (p.parentPageId || null) === (targetParentId || null) &&
            !p.deletedAt &&
            !p.databaseId,
        )
        .sort((a, b) => (a.sortKey || "").localeCompare(b.sortKey || ""));
      let lastKey = siblings[siblings.length - 1]?.sortKey || null;

      if (Array.isArray(moveState.bulkPages) && moveState.bulkPages.length > 0) {
        let movedAny = false;
        for (const p of moveState.bulkPages) {
          const nextSortKey = generateSortKeyBetween(lastKey, null);
          lastKey = nextSortKey;
          const ok = await movePageInTree(
            user.id,
            p.id,
            targetParentId,
            nextSortKey,
          );
          if (ok) movedAny = true;
        }
        await moveState.onBulkDone?.();
        setMoveState(null);
        if (movedAny) showToast(t.contextMenu.toastMoved);
        return;
      }

      const nextSortKey = generateSortKeyBetween(lastKey, null);
      const ok = await movePageInTree(
        user.id,
        moveState.page.id,
        targetParentId,
        nextSortKey,
      );
      setMoveState(null);
      if (ok) showToast(t.contextMenu.toastMoved);
    },
    [moveState, showToast, t.contextMenu.toastMoved, user],
  );

  const handleReorderSibling = useCallback(
    async (direction) => {
      if (!moveState || !user?.id) return;
      const { siblings, currentIndex, page } = moveState;
      if (currentIndex === -1) return;
      const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
      if (targetIndex < 0 || targetIndex >= siblings.length) return;

      const reordered = siblings.filter((s) => s.id !== page.id);
      reordered.splice(targetIndex, 0, page);
      const prevKey = reordered[targetIndex - 1]?.sortKey || null;
      const nextKey = reordered[targetIndex + 1]?.sortKey || null;
      const newSortKey = generateSortKeyBetween(prevKey, nextKey);

      await movePageInTree(user.id, page.id, page.parentPageId || null, newSortKey);
      setMoveState(null);
      showToast(t.contextMenu.toastMoved);
    },
    [moveState, showToast, t.contextMenu.toastMoved, user],
  );

  const handleEditDatabaseProps = useCallback(() => {
    if (!menu) return;
    const { data, callbacks } = menu;
    closeMenu();
    if (callbacks?.onEditProperties) {
      callbacks.onEditProperties();
      return;
    }
    if (pathname === `/database/${data.id}`) {
      window.dispatchEvent(
        new CustomEvent("nosha:open-db-props", { detail: { databaseId: data.id } }),
      );
    } else {
      router.push(`/database/${data.id}?panel=props`);
    }
  }, [closeMenu, menu, pathname, router]);

  const handleBlockCopy = useCallback(async () => {
    if (!menu) return;
    const fn = menu.callbacks?.onCopy;
    closeMenu();
    if (fn) {
      await fn();
      showToast(t.contextMenu.toastBlockCopied);
    }
  }, [closeMenu, menu, showToast, t.contextMenu.toastBlockCopied]);

  const handleBlockCut = useCallback(async () => {
    if (!menu) return;
    const fn = menu.callbacks?.onCut;
    closeMenu();
    if (fn) {
      await fn();
      showToast(t.contextMenu.toastBlockCut);
    }
  }, [closeMenu, menu, showToast, t.contextMenu.toastBlockCut]);

  const handleBlockTurnInto = useCallback(
    async (opt) => {
      if (!menu) return;
      const fn = menu.callbacks?.onTurnInto;
      closeMenu();
      if (fn) {
        await fn(opt.type, opt.attrs || {});
      }
    },
    [closeMenu, menu],
  );

  const handleRequestDelete = useCallback(() => {
    if (!menu) return;
    const { type, data, callbacks } = menu;
    closeMenu();

    if (type === "pages_bulk") {
      const bulkPages = Array.isArray(data?.pages) ? data.pages : [];
      if (!bulkPages.length) return;
      setConfirmState({
        kind: "pages_bulk",
        title: t.contextMenu.confirmTrashMultiTitle,
        body: `${bulkPages.length} — ${t.contextMenu.confirmTrashMultiBody}`,
        confirmLabel: t.contextMenu.moveToTrash,
        onConfirm: async () => {
          if (!user?.id) return;
          if (callbacks?.onDelete) {
            await callbacks.onDelete();
          } else {
            const allDeleted = new Set();
            for (const p of bulkPages) {
              if (allDeleted.has(p.id)) continue;
              const deletedIds = await softDeleteLocalPage(user.id, p.id);
              for (const did of deletedIds) allDeleted.add(did);
            }
            const deletedList = [...allDeleted];
            await callbacks?.onBulkDone?.();
            const currentPath =
              typeof window !== "undefined" ? window.location.pathname : pathname;
            if (isRouteAffectedByDeletedPages(currentPath, deletedList)) {
              closeAllPopups();
              const nextRoute = await resolvePostDeleteRoute(
                user.id,
                deletedList,
              );
              router.replace(nextRoute);
            }
          }
          showToast(t.contextMenu.toastTrashed);
        },
      });
    } else if (type === "page" || type === "subpage") {
      setConfirmState({
        kind: "page",
        title: t.contextMenu.confirmTrashPageTitle,
        body: t.contextMenu.confirmTrashPageBody,
        confirmLabel: t.contextMenu.moveToTrash,
        onConfirm: async () => {
          if (!user?.id) return;
          if (callbacks?.onDelete) {
            await callbacks.onDelete();
          } else {
            const deletedIds = await softDeleteLocalPage(user.id, data.id);
            const currentPath =
              typeof window !== "undefined" ? window.location.pathname : pathname;
            if (isRouteAffectedByDeletedPages(currentPath, deletedIds)) {
              closeAllPopups();
              const nextRoute = await resolvePostDeleteRoute(user.id, deletedIds);
              router.replace(nextRoute);
            }
          }
          showToast(t.contextMenu.toastTrashed);
        },
      });
    } else if (type === "database") {
      setConfirmState({
        kind: "database",
        title: t.contextMenu.confirmTrashDbTitle,
        body: t.contextMenu.confirmTrashDbBody,
        confirmLabel: t.contextMenu.moveToTrash,
        onConfirm: async () => {
          if (!user?.id) return;
          if (callbacks?.onDelete) {
            await callbacks.onDelete();
          } else {
            const res = await softDeleteLocalDatabase(user.id, data.id);
            const deletedPageIds = Array.isArray(res?.deletedPageIds)
              ? res.deletedPageIds
              : [];
            const currentPath =
              typeof window !== "undefined" ? window.location.pathname : pathname;
            if (
              currentPath === `/database/${data.id}` ||
              isRouteAffectedByDeletedPages(currentPath, deletedPageIds)
            ) {
              closeAllPopups();
              const nextRoute = await resolvePostDeleteRoute(
                user.id,
                deletedPageIds,
              );
              router.replace(nextRoute);
            }
          }
          showToast(t.contextMenu.toastTrashed);
        },
      });
    } else if (type === "block") {
      setConfirmState({
        kind: "block",
        title: t.contextMenu.confirmDeleteBlockTitle,
        body: t.contextMenu.confirmDeleteBlockBody,
        confirmLabel: t.contextMenu.delete,
        onConfirm: async () => {
          if (callbacks?.onDelete) {
            await callbacks.onDelete();
            showToast(t.contextMenu.toastBlockDeleted);
          }
        },
      });
    }
  }, [
    closeAllPopups,
    closeMenu,
    menu,
    pathname,
    router,
    showToast,
    t.contextMenu,
    user,
  ]);

  const handleConfirmDialogClose = async (e) => {
    const dlg = e.currentTarget;
    const val = dlg.returnValue;
    dlg.returnValue = "";
    const pending = confirmState;
    setConfirmState(null);
    if (val === "confirm" && pending?.onConfirm) {
      await pending.onConfirm();
    }
  };

  const handleRenameDialogClose = async (e) => {
    const dlg = e.currentTarget;
    const val = dlg.returnValue;
    dlg.returnValue = "";
    const pending = renameState;
    setRenameState(null);
    if (val === "save" && pending && user?.id) {
      await updateLocalPageMeta(
        user.id,
        pending.id,
        { title: pending.value.trim() },
        { recordUndo: true },
      );
    }
  };

  const actions = useMemo(
    () => (menu ? getContextMenuActions(menu.type) : []),
    [menu],
  );

  const isPinned =
    menu?.type === "pages_bulk"
      ? (menu?.data?.pages || []).length > 0 &&
        (menu?.data?.pages || []).every((p) => Boolean(p.appearance?.pinned))
      : Boolean(menu?.data?.appearance?.pinned);

  const value = useMemo(
    () => ({
      openContextMenu,
      closeMenu,
      isOpen: Boolean(menu),
    }),
    [closeMenu, menu, openContextMenu],
  );

  return (
    <ContextMenuContext.Provider value={value}>
      {children}

      {/* Invisible fixed cursor anchor for CSS Anchor Positioning */}
      <span ref={anchorRef} className="context-menu-anchor" aria-hidden="true" />

      {/* Native Popover Context Menu (manual mode prevents right-click release from dismissing) */}
      <div
        ref={popoverRef}
        id={menuId}
        popover="manual"
        role="menu"
        aria-label={t.contextMenu.ariaLabel}
        onKeyDown={handleMenuKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        className="nosha-context-menu w-[228px] rounded-[8px] bg-[var(--surface)] p-1 text-[13px] text-[var(--text)] shadow-[var(--shadow-popover)] select-none"
      >
        {menu && (
          <div className="space-y-0.5">
            <div className="flex items-center justify-between gap-2 px-2 py-1 border-b border-[var(--border)] mb-0.5">
              <span className="truncate text-[11px] font-medium text-[var(--text-subtle)]">
                {menu.type === "block"
                  ? t.contextMenu.ariaLabel
                  : menu.type === "pages_bulk"
                    ? `${menu.data?.pages?.length || 0} ${t.contextMenu.selectedCountLabel}`
                    : menu.data?.title ||
                      (menu.type === "database"
                        ? t.database.untitled
                        : t.page.untitled)}
              </span>
              <button
                type="button"
                onClick={closeMenu}
                aria-label={t.common.close}
                title={t.common.close}
                className="h-5 w-5 flex items-center justify-center rounded-[4px] text-[var(--text-subtle)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {actions.map((actionId) => {
              if (actionId === "open") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handleOpen}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>{t.contextMenu.open}</span>
                  </button>
                );
              }

              if (actionId === "rename") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handleRename}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>{t.contextMenu.rename}</span>
                  </button>
                );
              }

              if (actionId === "pin") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handlePinToggle}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    {isPinned ? (
                      <PinOff className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    ) : (
                      <Pin className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    )}
                    <span>
                      {isPinned ? t.contextMenu.unpin : t.contextMenu.pin}
                    </span>
                  </button>
                );
              }

              if (actionId === "duplicate") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handleDuplicate}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>{t.contextMenu.duplicate}</span>
                  </button>
                );
              }

              if (actionId === "move") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handleOpenMoveDialog}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    <FolderInput className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>{t.contextMenu.move}</span>
                  </button>
                );
              }

              if (actionId === "share") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handleShare}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    <Share2 className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>{t.contextMenu.share}</span>
                  </button>
                );
              }

              if (actionId === "editProperties") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handleEditDatabaseProps}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    <Columns3 className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>{t.contextMenu.editProperties}</span>
                  </button>
                );
              }

              if (actionId === "copy") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handleBlockCopy}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>{t.contextMenu.copy}</span>
                  </button>
                );
              }

              if (actionId === "cut") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handleBlockCut}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    <Scissors className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>{t.contextMenu.cut}</span>
                  </button>
                );
              }

              if (actionId === "paste") {
                return (
                  <button
                    key={actionId}
                    type="button"
                    role="menuitem"
                    onClick={handleEditablePaste}
                    className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <ClipboardPaste className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                      <span>{t.contextMenu.paste}</span>
                    </span>
                    <kbd className="text-[10px] text-[var(--text-subtle)] font-sans">
                      Ctrl+V
                    </kbd>
                  </button>
                );
              }

              if (actionId === "turnInto") {
                return (
                  <div key={actionId} className="space-y-0.5">
                    <button
                      type="button"
                      role="menuitem"
                      aria-expanded={turnIntoOpen}
                      onClick={() => setTurnIntoOpen((prev) => !prev)}
                      className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <ArrowRightLeft className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                        <span>{t.contextMenu.turnInto}</span>
                      </span>
                      <ChevronRight
                        className={`h-3.5 w-3.5 text-[var(--text-subtle)] transition-transform ${
                          turnIntoOpen ? "rotate-90" : "rtl:rotate-180"
                        }`}
                      />
                    </button>

                    {turnIntoOpen && (
                      <div className="ms-2 border-s border-[var(--border)] ps-1.5 py-0.5 max-h-48 overflow-y-auto space-y-0.5">
                        {BLOCK_TURN_INTO_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            role="menuitem"
                            onClick={() => handleBlockTurnInto(opt)}
                            className="w-full rounded-[5px] px-2 py-1 text-start text-[12px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus:bg-[var(--surface-hover)] focus:outline-none cursor-pointer"
                          >
                            {t.editor.blocks[opt.labelKey] || opt.id}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              if (actionId === "delete") {
                return (
                  <div key={actionId}>
                    <div className="my-1 border-t border-[var(--border)]" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleRequestDelete}
                      className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start text-[var(--danger)] hover:bg-[var(--danger-soft)] focus:bg-[var(--danger-soft)] focus:outline-none cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                      <span>{t.contextMenu.delete}</span>
                    </button>
                  </div>
                );
              }

              return null;
            })}
          </div>
        )}
      </div>

      {/* Native <dialog> Delete Confirmation Modal */}
      <dialog
        ref={confirmDialogRef}
        closedby="any"
        aria-labelledby={confirmTitleId}
        onClose={handleConfirmDialogClose}
        className="nosha-dialog w-full max-w-[400px] rounded-[10px] bg-[var(--surface)] p-5 shadow-[var(--shadow-popover)] text-[var(--text)]"
      >
        {confirmState && (
          <div className="space-y-4">
            <h1 id={confirmTitleId} className="font-semibold text-[15px]">
              {confirmState.title}
            </h1>
            <p className="text-[13px] text-[var(--text-muted)] leading-relaxed">
              {confirmState.body}
            </p>
            <form method="dialog" className="flex justify-end gap-2">
              <button
                type="submit"
                value="cancel"
                autoFocus
                className="h-[34px] rounded-[6px] border border-[var(--border-strong)] px-3.5 text-[13px] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                value="confirm"
                className="h-[34px] rounded-[6px] bg-[var(--danger)] px-3.5 text-[13px] font-medium text-white hover:opacity-95 cursor-pointer"
              >
                {confirmState.confirmLabel}
              </button>
            </form>
          </div>
        )}
      </dialog>

      {/* Native <dialog> Rename Modal */}
      <dialog
        ref={renameDialogRef}
        closedby="any"
        aria-labelledby={renameTitleId}
        onClose={handleRenameDialogClose}
        className="nosha-dialog w-full max-w-[380px] rounded-[10px] bg-[var(--surface)] p-5 shadow-[var(--shadow-popover)] text-[var(--text)]"
      >
        {renameState && (
          <form method="dialog" className="space-y-4">
            <h1 id={renameTitleId} className="font-semibold text-[15px]">
              {t.contextMenu.renameDialogTitle}
            </h1>
            <input
              type="text"
              autoFocus
              value={renameState.value}
              onChange={(e) =>
                setRenameState((prev) =>
                  prev ? { ...prev, value: e.target.value } : null,
                )
              }
              placeholder={t.contextMenu.renamePlaceholder}
              className="w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-3 py-2 text-[14px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="submit"
                value="cancel"
                className="h-[34px] rounded-[6px] border border-[var(--border-strong)] px-3.5 text-[13px] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                value="save"
                className="h-[34px] rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-3.5 text-[13px] font-medium text-white cursor-pointer"
              >
                {t.common.save}
              </button>
            </div>
          </form>
        )}
      </dialog>

      {/* Native <dialog> Move Subpage Modal */}
      <dialog
        ref={moveDialogRef}
        closedby="any"
        aria-labelledby={moveTitleId}
        onClose={() => setMoveState(null)}
        className="nosha-dialog w-full max-w-[420px] rounded-[10px] bg-[var(--surface)] p-5 shadow-[var(--shadow-popover)] text-[var(--text)]"
      >
        {moveState && (
          <div className="space-y-4">
            <div className="space-y-1">
              <h1 id={moveTitleId} className="font-semibold text-[15px]">
                {t.contextMenu.moveDialogTitle}
              </h1>
              <p className="text-[12px] text-[var(--text-muted)]">
                {t.contextMenu.moveDialogDesc}
              </p>
            </div>

            {/* Sibling Reordering */}
            {moveState.siblings.length > 1 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--text-subtle)]">
                  {t.contextMenu.reorderLabel}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={moveState.currentIndex <= 0}
                    onClick={() => handleReorderSibling("up")}
                    className="flex items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] px-2.5 py-1.5 text-[12px] hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                    <span>{t.contextMenu.moveUp}</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      moveState.currentIndex === -1 ||
                      moveState.currentIndex >= moveState.siblings.length - 1
                    }
                    onClick={() => handleReorderSibling("down")}
                    className="flex items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] px-2.5 py-1.5 text-[12px] hover:bg-[var(--surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                    <span>{t.contextMenu.moveDown}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Destination Parent Picker */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--text-subtle)]">
                {t.contextMenu.moveDestinationLabel}
              </div>
              <div className="max-h-56 overflow-y-auto rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-1 space-y-0.5">
                <button
                  type="button"
                  onClick={() => handleMoveToParent(null)}
                  className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start text-[13px] hover:bg-[var(--surface-hover)] cursor-pointer font-medium"
                >
                  <FolderInput className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                  <span>{t.contextMenu.rootLevel}</span>
                </button>
                {moveState.destinations.map((dest) => (
                  <button
                    key={dest.id}
                    type="button"
                    disabled={dest.id === moveState.page.parentPageId}
                    onClick={() => handleMoveToParent(dest.id)}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-start text-[13px] hover:bg-[var(--surface-hover)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {dest.icon?.value ? (
                      <span className="text-sm leading-none shrink-0">
                        {dest.icon.value}
                      </span>
                    ) : (
                      <FileText className="h-3.5 w-3.5 text-[var(--text-subtle)] shrink-0" />
                    )}
                    <span className="truncate">
                      {dest.title || t.page.untitled}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <form method="dialog" className="flex justify-end">
              <button
                type="submit"
                value="cancel"
                autoFocus
                className="h-[34px] rounded-[6px] border border-[var(--border-strong)] px-3.5 text-[13px] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                {t.common.cancel}
              </button>
            </form>
          </div>
        )}
      </dialog>

      {/* Subtle, non-intrusive Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 end-4 z-[120] rounded-[7px] border border-[var(--border-strong)] bg-[var(--surface)]/95 backdrop-blur-xs text-[var(--text-muted)] px-3 py-1.5 text-[12px] shadow-sm pointer-events-none"
        >
          {toast}
        </div>
      )}
    </ContextMenuContext.Provider>
  );
}
