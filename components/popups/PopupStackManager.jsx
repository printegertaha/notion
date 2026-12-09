"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info, Lock, Trash2, Unlock, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { enqueueEntityWrite } from "@/lib/local/writeQueue.js";
import { safeIdbWrite } from "@/lib/local/vault.js";
import {
  deletePopupSubtreeLocal,
  markPopupManuallyDeleted,
} from "@/lib/local/popupCleanup.js";
import { pushUndoEntry } from "@/lib/local/undoManager.js";
import { extractPlainTextFromDoc } from "@/lib/sync/mergeDocuments.js";
import {
  applyPopupResize,
  clampPopupRect,
  computeInitialPopupRect,
  isPointInTopCenterCloseZone,
  removePopupIdFromBlock,
  resolvePopupsToCloseOnOutsideClick,
} from "@/lib/editor/popupHelpers.js";
import NoshaEditor from "@/components/editor/NoshaEditor.jsx";
import AutoGrowTextarea from "@/components/common/AutoGrowTextarea.jsx";

const RESIZE_HANDLES = [
  { edge: "n", className: "top-0 inset-x-2 h-1.5 cursor-ns-resize" },
  { edge: "s", className: "bottom-0 inset-x-2 h-1.5 cursor-ns-resize" },
  { edge: "w", className: "left-0 inset-y-2 w-1.5 cursor-ew-resize" },
  { edge: "e", className: "right-0 inset-y-2 w-1.5 cursor-ew-resize" },
  { edge: "nw", className: "top-0 left-0 h-3 w-3 cursor-nwse-resize" },
  { edge: "ne", className: "top-0 right-0 h-3 w-3 cursor-nesw-resize" },
  { edge: "sw", className: "bottom-0 left-0 h-3 w-3 cursor-nesw-resize" },
  { edge: "se", className: "bottom-0 right-0 h-3 w-3 cursor-nwse-resize" },
];

/**
 * Floating Desktop-Style Multi-Popup Window Manager.
 * - Non-modal windows: multiple popups can stay open side-by-side anywhere on screen.
 * - Drag header bar to move, drag any of 8 edges/corners to resize with safe minimum dimensions.
 * - Clicking any lower popup brings it to the front without re-mounting editors.
 * - Hovering the top-center middle third reveals a prominent Close-All `X` button.
 */
export default function PopupStackManager() {
  const {
    popupStack,
    closePopup,
    closeAllPopups,
    bringPopupToFront,
    togglePopupLock,
    user,
    t,
  } = useApp();

  const [showCloseAll, setShowCloseAll] = useState(false);
  const hoveringCloseAllRef = useRef(false);
  const popupStackRef = useRef(popupStack);

  useEffect(() => {
    popupStackRef.current = popupStack;
  }, [popupStack]);

  useEffect(() => {
    if (popupStack.length === 0) return;

    const onPointerMove = (e) => {
      const inZone = isPointInTopCenterCloseZone(
        e.clientX,
        e.clientY,
        window.innerWidth,
      );
      setShowCloseAll(hoveringCloseAllRef.current || inZone);
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, [popupStack.length]);

  // Close unlocked popups when clicking outside of them; locked popups ignore outside clicks
  useEffect(() => {
    if (popupStack.length === 0) return undefined;

    const onOutsidePointerDown = (e) => {
      if (e.button !== 0) return;
      const target = e.target;
      if (!(target instanceof Element)) return;

      if (
        target.closest(
          '[role="listbox"], .nosha-block-menu-popup, [data-nosha-floating-ui="true"], [role="dialog"][aria-modal="true"], [data-popup-close-all="true"]',
        )
      ) {
        return;
      }

      const clickedPopupId =
        target
          .closest("[data-popup-window-id]")
          ?.getAttribute("data-popup-window-id") || null;
      const clickedTriggerBlockId =
        target
          .closest("[data-popup-trigger-block-id]")
          ?.getAttribute("data-popup-trigger-block-id") || null;

      const toClose = resolvePopupsToCloseOnOutsideClick(popupStackRef.current, {
        clickedPopupId,
        clickedTriggerBlockId,
      });
      if (!toClose.length) return;

      if (toClose.length >= popupStackRef.current.length) {
        hoveringCloseAllRef.current = false;
        setShowCloseAll(false);
      }
      for (const id of toClose) {
        closePopup(id);
      }
    };

    window.addEventListener("pointerdown", onOutsidePointerDown, true);
    return () => {
      window.removeEventListener("pointerdown", onOutsidePointerDown, true);
    };
  }, [closePopup, popupStack.length]);

  const rankById = useMemo(() => {
    const sorted = [...popupStack].sort(
      (a, b) => (a.zOrder ?? 0) - (b.zOrder ?? 0),
    );
    const map = new Map();
    sorted.forEach((p, idx) => map.set(p.id, idx));
    return map;
  }, [popupStack]);

  if (!popupStack.length) return null;

  return (
    <>
      <div className="fixed inset-0 z-[70] pointer-events-none">
        {popupStack.map((popup, index) => {
          const rank = rankById.get(popup.id) ?? index;
          const isFocused = rank === popupStack.length - 1;

          return (
            <PopupWindow
              key={popup.id}
              popup={popup}
              level={index + 1}
              zIndex={70 + rank * 2}
              isFocused={isFocused}
              initialIndex={index}
              userId={user?.id}
              t={t}
              onFocusWindow={() => bringPopupToFront(popup.id)}
              onToggleLock={() => togglePopupLock(popup.id)}
              onCloseWindow={() => {
                if (popupStack.length <= 1) {
                  hoveringCloseAllRef.current = false;
                  setShowCloseAll(false);
                }
                closePopup(popup.id);
              }}
            />
          );
        })}
      </div>

      {typeof document !== "undefined" &&
        createPortal(
          <button
            type="button"
            data-popup-close-all="true"
            onPointerEnter={() => {
              hoveringCloseAllRef.current = true;
              setShowCloseAll(true);
            }}
            onPointerLeave={() => {
              hoveringCloseAllRef.current = false;
            }}
            onClick={() => {
              hoveringCloseAllRef.current = false;
              setShowCloseAll(false);
              closeAllPopups({ focusOrigin: true });
            }}
            aria-label={t.popup.closeAll}
            title={t.popup.closeAll}
            className={`fixed top-3 left-1/2 -translate-x-1/2 z-[170] h-12 w-12 rounded-full border border-[var(--border-strong)] bg-[var(--surface)]/95 text-[var(--text)] shadow-xl flex items-center justify-center transition-all duration-150 cursor-pointer hover:bg-[var(--danger)] hover:text-white hover:border-[var(--danger)] hover:scale-105 ${
              showCloseAll
                ? "opacity-100 translate-y-0 pointer-events-auto"
                : "opacity-0 -translate-y-3 pointer-events-none"
            }`}
          >
            <X className="h-6 w-6 stroke-[2.25]" />
          </button>,
          document.body,
        )}
    </>
  );
}

function PopupWindow({
  popup,
  level,
  zIndex,
  isFocused,
  initialIndex,
  userId,
  t,
  onFocusWindow,
  onToggleLock,
  onCloseWindow,
}) {
  const [title, setTitle] = useState(popup.title || "");
  const titleRef = useRef(popup.title || "");
  const titleInputRef = useRef(null);
  const bodyScrollRef = useRef(null);

  const [rect, setRect] = useState(() =>
    computeInitialPopupRect(
      initialIndex,
      typeof window !== "undefined" ? window.innerWidth : 1280,
      typeof window !== "undefined" ? window.innerHeight : 800,
    ),
  );

  // Auto-focus the "Info" title input when the popup opens
  useEffect(() => {
    const tid = requestAnimationFrame(() => {
      titleInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(tid);
  }, []);

  // Sync popup title when server merges or conflict resolves a popup document
  useEffect(() => {
    const onPopupUpdated = (ev) => {
      const targetId = ev?.detail?.entityId || ev?.detail?.pageId;
      if (ev?.detail?.entityType !== "popup_document" || targetId !== popup.id) {
        return;
      }
      if (typeof ev.detail.title === "string" && ev.detail.title !== titleRef.current) {
        titleRef.current = ev.detail.title;
        setTitle(ev.detail.title);
      }
    };
    window.addEventListener("nosha:doc-merged", onPopupUpdated);
    window.addEventListener("nosha:doc-resolved", onPopupUpdated);
    return () => {
      window.removeEventListener("nosha:doc-merged", onPopupUpdated);
      window.removeEventListener("nosha:doc-resolved", onPopupUpdated);
    };
  }, [popup.id]);

  // Keep popup clamped inside viewport on browser resize
  useEffect(() => {
    const onResize = () => {
      setRect((prev) =>
        clampPopupRect(prev, window.innerWidth, window.innerHeight),
      );
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const startDrag = useCallback(
    (e) => {
      if (e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest("button")) return;
      e.preventDefault();
      onFocusWindow();

      const startX = e.clientX;
      const startY = e.clientY;
      const startRect = rect;

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        setRect(
          clampPopupRect(
            {
              ...startRect,
              x: startRect.x + dx,
              y: startRect.y + dy,
            },
            window.innerWidth,
            window.innerHeight,
          ),
        );
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [onFocusWindow, rect],
  );

  const startResize = useCallback(
    (edge, e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      onFocusWindow();

      const startX = e.clientX;
      const startY = e.clientY;
      const startRect = rect;

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        setRect(
          applyPopupResize(
            startRect,
            edge,
            dx,
            dy,
            window.innerWidth,
            window.innerHeight,
          ),
        );
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [onFocusWindow, rect],
  );

  async function savePopup(
    nextContent,
    { recordUndo = true, beforeDoc = null, atomic = false, popupEffects = null } = {},
  ) {
    if (!userId) return;
    const latestTitle = titleRef.current;
    let undoEntry = null;

    await enqueueEntityWrite(`popup_document:${popup.id}`, async () => {
      const db = getLocalDb();
      const existing = db ? await db.popupDocuments.get(popup.id) : popup;
      const baseVersion = existing?.serverVersion ?? 1;
      const nextLocalRevision = (existing?.localRevision || 0) + 1;
      const updated = {
        ...(existing || popup),
        userId,
        title: latestTitle,
        contentJson: nextContent,
        searchText: extractPlainTextFromDoc(nextContent),
        serverVersion: baseVersion,
        localRevision: nextLocalRevision,
        updatedAt: new Date().toISOString(),
      };
      if (db) {
        await safeIdbWrite(userId, () => db.popupDocuments.put(updated));
      }
      if (recordUndo && beforeDoc) {
        undoEntry = {
          kind: "popup_document",
          entityId: popup.id,
          groupKey: atomic || popupEffects ? null : `popup:${popup.id}`,
          before: { title: existing?.title || latestTitle, contentJson: beforeDoc },
          after: { title: latestTitle, contentJson: nextContent },
          popupEffects: popupEffects || null,
        };
      }
      await syncEngine.enqueueOp(userId, {
        entityType: "popup_document",
        entityId: popup.id,
        opType: "upsert_popup",
        baseVersion,
        baseDoc: existing?.contentJson || null,
        baseMeta: { title: existing?.title ?? "" },
        localRevision: nextLocalRevision,
        payload: updated,
      });
      syncEngine.broadcastLocalUpdate?.({
        userId,
        entityType: "popup_document",
        entityId: popup.id,
        localRevision: nextLocalRevision,
      });
    });

    if (undoEntry) {
      await pushUndoEntry(userId, undoEntry);
    }
  }

  async function saveTitle(nextTitle) {
    titleRef.current = nextTitle;
    setTitle(nextTitle);
    if (!userId) return;

    await enqueueEntityWrite(`popup_document:${popup.id}`, async () => {
      const db = getLocalDb();
      const existing = db ? await db.popupDocuments.get(popup.id) : popup;
      const baseVersion = existing?.serverVersion ?? 1;
      const nextLocalRevision = (existing?.localRevision || 0) + 1;
      const updated = {
        ...(existing || popup),
        userId,
        title: nextTitle,
        serverVersion: baseVersion,
        localRevision: nextLocalRevision,
        updatedAt: new Date().toISOString(),
      };
      if (db) {
        await safeIdbWrite(userId, () => db.popupDocuments.put(updated));
      }
      await syncEngine.enqueueOp(userId, {
        entityType: "popup_document",
        entityId: popup.id,
        opType: "upsert_popup",
        baseVersion,
        baseDoc: existing?.contentJson || null,
        baseMeta: { title: existing?.title ?? "" },
        localRevision: nextLocalRevision,
        payload: updated,
      });
      syncEngine.broadcastLocalUpdate?.({
        userId,
        entityType: "popup_document",
        entityId: popup.id,
        localRevision: nextLocalRevision,
      });
    });
  }

  async function deletePopup() {
    if (!userId) return;
    // Explicitly mark as manual user deletion so the Info Popup rescue guard never converts it to a Toggle
    markPopupManuallyDeleted(popup.id);
    const db = getLocalDb();
    if (db && popup.sourceDocumentId && popup.sourceBlockId) {
      const pageDoc = await db.pageDocuments.get(popup.sourceDocumentId);
      if (pageDoc?.contentJson) {
        const updatedJson = removePopupIdFromBlock(
          pageDoc.contentJson,
          popup.sourceBlockId,
          popup.id,
        );
        const nextLocalRevision = (pageDoc.localRevision || 0) + 1;
        const searchText = extractPlainTextFromDoc(updatedJson);
        await db.pageDocuments.put({
          ...pageDoc,
          contentJson: updatedJson,
          searchText,
          localRevision: nextLocalRevision,
          updatedAt: new Date().toISOString(),
        });
        await syncEngine.enqueueOp(userId, {
          entityType: "page_document",
          entityId: popup.sourceDocumentId,
          opType: "upsert_document",
          baseVersion: pageDoc.serverVersion ?? 1,
          baseDoc: pageDoc.contentJson || null,
          localRevision: nextLocalRevision,
          payload: {
            id: pageDoc.id || popup.sourceDocumentId,
            pageId: popup.sourceDocumentId,
            contentJson: updatedJson,
            searchText,
            schemaVersion: pageDoc.schemaVersion ?? 1,
          },
        });
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("nosha:doc-merged", {
              detail: {
                entityType: "page_document",
                entityId: popup.sourceDocumentId,
                doc: updatedJson,
                baseClientDoc: pageDoc.contentJson,
              },
            }),
          );
        }
      } else {
        const parentPop = await db.popupDocuments.get(popup.sourceDocumentId);
        if (parentPop?.contentJson) {
          const updatedJson = removePopupIdFromBlock(
            parentPop.contentJson,
            popup.sourceBlockId,
            popup.id,
          );
          const nextLocalRevision = (parentPop.localRevision || 0) + 1;
          const searchText = extractPlainTextFromDoc(updatedJson);
          const updatedParentPop = {
            ...parentPop,
            contentJson: updatedJson,
            searchText,
            localRevision: nextLocalRevision,
            updatedAt: new Date().toISOString(),
          };
          await db.popupDocuments.put(updatedParentPop);
          await syncEngine.enqueueOp(userId, {
            entityType: "popup_document",
            entityId: parentPop.id,
            opType: "upsert_popup",
            baseVersion: parentPop.serverVersion ?? 1,
            baseDoc: parentPop.contentJson || null,
            baseMeta: { title: parentPop.title || "" },
            localRevision: nextLocalRevision,
            payload: updatedParentPop,
          });
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("nosha:doc-merged", {
                detail: {
                  entityType: "popup_document",
                  entityId: parentPop.id,
                  doc: updatedJson,
                  baseClientDoc: parentPop.contentJson,
                },
              }),
            );
          }
        }
      }
    }
    await deletePopupSubtreeLocal(userId, [popup.id], {
      sourceDocumentId: popup.sourceDocumentId,
    });
    onCloseWindow();
  }

  return (
    <div
      role="dialog"
      data-popup-window-id={popup.id}
      aria-label={title || t.popup.titlePlaceholder}
      style={{
        position: "fixed",
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        zIndex,
      }}
      onPointerDownCapture={onFocusWindow}
      className={`pointer-events-auto flex flex-col rounded-[12px] border bg-[var(--bg)] overflow-hidden transition-shadow ${
        isFocused
          ? "border-[var(--border-strong)] shadow-[var(--shadow-popover)]"
          : "border-[var(--border)] shadow-lg opacity-[0.97]"
      }`}
    >
      {/* 8-directional resize handles */}
      {RESIZE_HANDLES.map(({ edge, className }) => (
        <div
          key={edge}
          data-popup-resize-handle={edge}
          onPointerDown={(e) => startResize(edge, e)}
          aria-hidden="true"
          className={`absolute z-30 touch-none ${className}`}
        />
      ))}

      {/* Draggable Desktop Window Titlebar */}
      <div
        data-popup-titlebar="true"
        onPointerDown={startDrag}
        className="flex items-center justify-between gap-2 px-3.5 h-[42px] border-b border-[var(--border)] bg-[var(--surface)] cursor-grab active:cursor-grabbing select-none shrink-0"
      >
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
            <Info className="h-3.5 w-3.5" />
          </span>
          <span className="shrink-0 rounded-[4px] bg-[var(--surface-muted)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
            {t.popup.level} {level}
          </span>
          <span className="truncate text-[13px] font-medium text-[var(--text-muted)]">
            {title || t.popup.titlePlaceholder}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleLock();
            }}
            aria-pressed={Boolean(popup.isLocked)}
            title={popup.isLocked ? t.popup.unlockPopup : t.popup.lockPopup}
            aria-label={popup.isLocked ? t.popup.unlockPopup : t.popup.lockPopup}
            className={`h-7 w-7 flex items-center justify-center rounded-[5px] cursor-pointer transition-colors ${
              popup.isLocked
                ? "bg-[var(--surface-hover)] text-[var(--text)] ring-1 ring-[var(--border-strong)]"
                : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            {popup.isLocked ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Unlock className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={deletePopup}
            title={t.common.delete}
            aria-label={t.common.delete}
            className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onCloseWindow}
            title={t.popup.closeTop}
            aria-label={t.common.close}
            className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Independent full mini-page scroll container per popup window */}
      <div
        ref={bodyScrollRef}
        data-popup-body-id={popup.id}
        className="flex-1 min-h-0 overflow-y-auto ps-14 pe-10 py-5 pb-24"
      >
        <AutoGrowTextarea
          ref={titleInputRef}
          value={title}
          onChange={(e) => saveTitle(e.target.value)}
          onEnter={() => {
            const editorEl =
              bodyScrollRef.current?.querySelector(".nosha-prosemirror");
            if (editorEl instanceof HTMLElement) {
              editorEl.focus();
            }
          }}
          placeholder={t.popup.titlePlaceholder}
          className="w-full mb-4 text-2xl font-bold tracking-tight"
          textareaClassName="placeholder:text-[var(--text-subtle)]"
        />
        <NoshaEditor
          documentId={popup.id}
          initialDoc={popup.contentJson}
          isPopup
          parentPopupId={popup.id}
          onSavePopupDoc={savePopup}
        />
      </div>
    </div>
  );
}
