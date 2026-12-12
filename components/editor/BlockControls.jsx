"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckSquare,
  ChevronRight,
  ClipboardPaste,
  Copy,
  GripVertical,
  Info,
  Link2,
  MessageSquarePlus,
  Plus,
  Scissors,
  Search,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { deepCloneBlocksWithPopups } from "@/lib/editor/deepClone.js";
import {
  buildClipboardPayload,
  consumeCutRescue,
  isSessionPayloadFresh,
  NOSHA_CLIPBOARD_MIME,
  resolveClipboardPaste,
  resolveExternalPasteContent,
} from "@/lib/editor/clipboard.js";
import {
  findHoveredBlockIndex,
  removeBlocksAtIndices,
} from "@/lib/editor/blockOperations.js";
import {
  applyBlockAttrsToIds,
  buildBlockTreeIndex,
  duplicateBlockIdsInDoc,
  extractClipboardNodesFromSelection,
  findAdjacentSurvivingBlockId,
  getSelectableOrderedBlockIds,
  getSelectionDirAlignState,
  indentBlockIds,
  normalizeFlexibleBlockSelection,
  outdentBlockIds,
  pasteNodesIntoDoc,
  removeBlockIdsFromDoc,
  resolveSelectableBlockId,
} from "@/lib/editor/blockTree.js";
import {
  collectAllPopupIdsFromDoc,
  collectPopupIdsWithinBlockIds,
} from "@/lib/editor/popupProtection.js";
import {
  cleanupCrossDocCutRescuedToggles,
  commitPopupEffectsLocal,
} from "@/lib/local/popupCleanup.js";
import {
  DRAG_ACTIVATION_THRESHOLD_PX,
  TOGGLE_AUTO_OPEN_HOVER_MS,
  moveBlockIdsByStep,
  moveBlockIdsInTree,
  resolveTreeDropTarget,
  turnBlockIdsInto,
} from "@/lib/editor/treeDragAndTurnInto.js";
import {
  captureBlockRelativeSelection,
  resolveRestoredSelectionRange,
} from "@/lib/editor/stabilityHelpers.js";
import {
  computeCrossBlockRange,
  computeMarqueeRect,
  computeShiftArrowSelection,
  computeShiftClickSelection,
  doesRectIntersectBox,
  resolveEscapeSelectionTransition,
  shouldEnterCrossBlockSelection,
} from "@/lib/editor/selectionHelpers.js";
import { TextSelection } from "@tiptap/pm/state";
import { clampMenuPosition } from "@/lib/contextMenu/helpers.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  BLOCK_BG_MAP,
  BLOCK_COLOR_MAP,
} from "@/lib/editor/extensions/blockAttrs.js";
import { extractPlainTextFromDoc } from "@/lib/sync/mergeDocuments.js";
import {
  attachPopupIdToBlock,
  canStartMarqueeTarget,
  collectAllBlockIdsFromDoc,
  findBlockNodeById,
  hasNonWhitespaceBlockContent,
} from "@/lib/editor/popupHelpers.js";

function getSafeEditorView(editor) {
  if (!editor || editor.isDestroyed) return null;
  try {
    return editor.view || null;
  } catch {
    return null;
  }
}

function getSafeEditorDom(editor) {
  const view = getSafeEditorView(editor);
  if (!view) return null;
  try {
    return view.dom || null;
  } catch {
    return null;
  }
}

export default function BlockControls({
  editor,
  documentId,
  parentPopupId = null,
  onPersistDoc,
  onOpenSlash,
}) {
  const { user, t, openPopup } = useApp();
  const [blocks, setBlocks] = useState([]);
  const [blockOffsets, setBlockOffsets] = useState([]);
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [hoveredChild, setHoveredChild] = useState(null); // { id, top } | null
  const [focusedIdx, setFocusedIdx] = useState(0);
  const [selectedIds, setSelectedIds] = useState([]);
  const [selectionAnchorIdx, setSelectionAnchorIdx] = useState(null);
  // Top-layer floating Block Action Menu popup state: { blockId, idx, x, y } | null
  const [menuState, setMenuState] = useState(null);
  const [menuQuery, setMenuQuery] = useState("");
  const [, setMenuRefreshTick] = useState(0);
  const [moveTargets, setMoveTargets] = useState([]);
  const [showMoveFor, setShowMoveFor] = useState(null);
  const [popupsMap, setPopupsMap] = useState({});
  const [popupIndicators, setPopupIndicators] = useState([]);
  const [highlightedOriginBlockId, setHighlightedOriginBlockId] = useState(null);
  const [hoveredIndicatorBlockId, setHoveredIndicatorBlockId] = useState(null);
  const [copyToast, setCopyToast] = useState(false);
  const [viewMountTick, setViewMountTick] = useState(0);

  // Pointer-based drag state (Notion-style blue drop indicator + ghost badge)
  const [dragState, setDragState] = useState(null);
  // Canvas marquee selection rectangle
  const [marquee, setMarquee] = useState(null);

  const containerRef = useRef(null);
  const blocksRef = useRef(blocks);
  const selectedIdsRef = useRef(selectedIds);
  const focusedIdxRef = useRef(focusedIdx);
  const menuStateRef = useRef(menuState);
  const dragStateRef = useRef(dragState);
  const selectionAnchorRef = useRef(selectionAnchorIdx);
  const selectionFocusIdRef = useRef(null);
  const popupsMapRef = useRef(popupsMap);
  const lastHoverPointerRef = useRef({ x: -1, y: -1 });
  const suppressHoverUntilMoveRef = useRef(false);
  const didDragRef = useRef(false);
  const hoverClosedToggleTimerRef = useRef(null);
  const hoverClosedToggleIdRef = useRef(null);

  useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);
  useEffect(() => {
    selectedIdsRef.current = selectedIds;
  }, [selectedIds]);
  useEffect(() => {
    focusedIdxRef.current = focusedIdx;
  }, [focusedIdx]);
  useEffect(() => {
    menuStateRef.current = menuState;
  }, [menuState]);
  useEffect(() => {
    dragStateRef.current = dragState;
  }, [dragState]);
  useEffect(() => {
    selectionAnchorRef.current = selectionAnchorIdx;
  }, [selectionAnchorIdx]);
  useEffect(() => {
    popupsMapRef.current = popupsMap;
  }, [popupsMap]);

  const closeMenu = useCallback(() => {
    setMenuState(null);
    setMenuQuery("");
    setShowMoveFor(null);
  }, []);

  const openBlockMenuAt = useCallback((blockId, idx, x, y) => {
    setMenuQuery("");
    setShowMoveFor(null);
    setMenuState({ blockId, idx, x, y });
  }, []);

  const measurePopupIndicators = useCallback(
    (mapArg) => {
      const dom = getSafeEditorDom(editor);
      const container = containerRef.current;
      if (!dom || !container) {
        setPopupIndicators([]);
        return;
      }

      const map = mapArg || popupsMapRef.current || {};
      const entries = Object.entries(map).filter(
        ([, list]) => Array.isArray(list) && list.length > 0,
      );
      if (!entries.length) {
        setPopupIndicators([]);
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const topBlocks = blocksRef.current || [];
      const nextIndicators = [];

      for (const [blockId, pops] of entries) {
        const escapedId =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(blockId)
            : blockId;
        let el = dom.querySelector(`[data-block-id="${escapedId}"]`);
        if (!el) {
          const topIdx = topBlocks.findIndex((b) => b?.attrs?.id === blockId);
          if (topIdx >= 0 && dom.children[topIdx]) {
            el = dom.children[topIdx];
          }
        }
        if (!el) continue;

        const firstLineEl =
          (el.matches("li")
            ? el.querySelector(":scope > p") ||
              el.querySelector(":scope > div > p") ||
              el.querySelector(":scope > div")
            : el.querySelector(
                "summary, :scope > p, :scope > div > .nosha-toggle-body summary, :scope > h1, :scope > h2, :scope > h3",
              )) || el;

        const firstLineRect = firstLineEl.getBoundingClientRect();
        if (!firstLineRect.height && !firstLineRect.width) continue;

        const cs = window.getComputedStyle(firstLineEl);
        const parsedLH = Number.parseFloat(cs.lineHeight);
        const parsedFS = Number.parseFloat(cs.fontSize) || 16;
        const lh = Number.isFinite(parsedLH) ? parsedLH : parsedFS * 1.4;
        const clampedLineH = Math.min(lh, firstLineRect.height || lh);
        const top =
          firstLineRect.top -
          containerRect.top +
          Math.max(0, clampedLineH / 2 - 11);

        nextIndicators.push({
          blockId,
          top,
          count: pops.length,
          popup: pops[0],
        });
      }

      setPopupIndicators(nextIndicators);
    },
    [editor],
  );

  const measureOffsets = useCallback(() => {
    const dom = getSafeEditorDom(editor);
    if (!dom) return;
    const children = Array.from(dom.children);
    const json = editor.getJSON();
    const top = Array.isArray(json?.content) ? json.content : [];
    const next = top.map((node, idx) => ({
      id: node.attrs?.id || `idx-${idx}`,
      idx,
      top: children[idx]?.offsetTop ?? 0,
    }));
    setBlockOffsets(next);
    measurePopupIndicators();
  }, [editor, measurePopupIndicators]);

  const refreshBlocksAndPopups = useCallback(async () => {
    if (!editor || editor.isDestroyed) return;
    const json = editor.getJSON();
    const top = Array.isArray(json?.content) ? json.content : [];
    setBlocks(top);

    const uid = user?.id;
    let byBlock = {};
    if (uid && documentId) {
      const db = getLocalDb();
      if (db) {
        const pops = await db.popupDocuments
          .where("[userId+sourceDocumentId]")
          .equals([uid, documentId])
          .toArray();
        for (const p of pops) {
          if (!byBlock[p.sourceBlockId]) byBlock[p.sourceBlockId] = [];
          byBlock[p.sourceBlockId].push(p);
        }
        popupsMapRef.current = byBlock;
        setPopupsMap(byBlock);
      }
    }

    requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      measureOffsets();
      measurePopupIndicators(byBlock);
    });
  }, [documentId, editor, measureOffsets, measurePopupIndicators, user]);

  // Apply Notion visual selection & drag dimming classes onto actual DOM block nodes (top-level AND nested)
  const syncVisualSelectionClasses = useCallback(
    (activeSelIds = selectedIdsRef.current, activeDragIds = dragStateRef.current?.sourceIds || []) => {
      const dom = getSafeEditorDom(editor);
      if (!dom) return;
      const selectedSet = new Set(activeSelIds);
      const draggingSet = new Set(activeDragIds);

      const allBlockEls = dom.querySelectorAll("[data-block-id]");
      allBlockEls.forEach((el) => {
        const bid = el.getAttribute("data-block-id");
        const isSelected = Boolean(bid && selectedSet.has(bid));
        const isDragging = Boolean(bid && draggingSet.has(bid));
        el.classList.toggle("nosha-block-selected", isSelected);
        el.classList.toggle("nosha-block-dragging", isDragging);
      });

      // Also handle top-level children that might not carry data-block-id on their outer NodeView wrapper
      const curBlocks = blocksRef.current;
      Array.from(dom.children).forEach((child, idx) => {
        if (child.hasAttribute("data-block-id")) return;
        const bid = curBlocks[idx]?.attrs?.id || null;
        const isSelected = Boolean(bid && selectedSet.has(bid));
        const isDragging = Boolean(bid && draggingSet.has(bid));
        child.classList.toggle("nosha-block-selected", isSelected);
        child.classList.toggle("nosha-block-dragging", isDragging);
      });
    },
    [editor],
  );

  useEffect(() => {
    const dragIds = dragState?.sourceIds || [];
    syncVisualSelectionClasses(selectedIds, dragIds);
    if (!editor) return;
    const onTx = () => {
      if (selectedIdsRef.current.length > 0 || dragStateRef.current) {
        requestAnimationFrame(() =>
          syncVisualSelectionClasses(
            selectedIdsRef.current,
            dragStateRef.current?.sourceIds || [],
          ),
        );
      }
    };
    editor.on("transaction", onTx);
    return () => {
      editor.off("transaction", onTx);
    };
  }, [blocks, dragState?.sourceIds, editor, selectedIds, syncVisualSelectionClasses]);

  const duplicateBlockIds = useCallback(
    async (targetIds) => {
      if (!editor || !user?.id || !targetIds?.length) return;
      const db = getLocalDb();
      const json = editor.getJSON();
      const sourceNodes = extractClipboardNodesFromSelection(json, targetIds);
      if (!sourceNodes.length) return;

      const allPopups = db
        ? await db.popupDocuments.where("userId").equals(user.id).toArray()
        : [];

      const { clonedNodes, clonedPopups } = deepCloneBlocksWithPopups(
        sourceNodes,
        allPopups,
        documentId,
        user.id,
      );

      const targetPopups = (clonedPopups || []).map((pop) => ({
        ...pop,
        sourceDocumentId: pop.parentPopupDocumentId
          ? pop.sourceDocumentId
          : documentId,
        parentPopupDocumentId: pop.parentPopupDocumentId
          ? pop.parentPopupDocumentId
          : parentPopupId,
      }));

      // Pre-create independent popupDocuments in IndexedDB BEFORE inserting nodes into TipTap
      if (targetPopups.length > 0) {
        await commitPopupEffectsLocal(
          user.id,
          { createdPopups: targetPopups },
          { sourceDocumentId: documentId },
        );
      }

      const { doc: nextDoc, insertedIds } = duplicateBlockIdsInDoc(
        json,
        targetIds,
        clonedNodes,
      );
      editor.commands.setContent(nextDoc, { emitUpdate: false });
      await onPersistDoc?.(nextDoc, {
        atomic: true,
        createdPopups: targetPopups,
      });
      closeMenu();
      setSelectedIds(insertedIds);
    },
    [closeMenu, documentId, editor, onPersistDoc, parentPopupId, user],
  );

  const deleteBlockIds = useCallback(
    async (targetIds, { cutIdForRescue = null } = {}) => {
      if (!editor || !targetIds?.length) return;
      const json = editor.getJSON();
      const adjacent = findAdjacentSurvivingBlockId(json, targetIds);
      const nextDoc = removeBlockIdsFromDoc(json, targetIds);
      editor.commands.setContent(nextDoc, { emitUpdate: false });
      await onPersistDoc?.(nextDoc, { atomic: true, cutIdForRescue });
      closeMenu();
      setSelectedIds([]);
      setSelectionAnchorIdx(null);
      selectionFocusIdRef.current = null;

      // Transfer focus smoothly to the adjacent surviving block in a single step
      if (editor && !editor.isDestroyed && editor.view) {
        let targetPos = null;
        if (adjacent?.blockId) {
          editor.state.doc.descendants((node, pos) => {
            if (targetPos !== null) return false;
            if (node.attrs?.id === adjacent.blockId) {
              if (node.isTextblock) {
                targetPos =
                  adjacent.edge === "end"
                    ? pos + node.nodeSize - 1
                    : pos + 1;
              } else {
                const startSel = TextSelection.findFrom(
                  editor.state.doc.resolve(pos + 1),
                  1,
                );
                if (startSel) {
                  targetPos =
                    adjacent.edge === "end"
                      ? startSel.$from.end()
                      : startSel.$from.start();
                }
              }
              return false;
            }
            return true;
          });
        }
        try {
          if (targetPos !== null) {
            const clamped = Math.max(
              0,
              Math.min(targetPos, editor.state.doc.content.size),
            );
            const $pos = editor.state.doc.resolve(clamped);
            const sel =
              TextSelection.findFrom($pos, 1) ||
              TextSelection.findFrom($pos, -1) ||
              TextSelection.near($pos);
            if (sel) {
              editor.view.dispatch(
                editor.state.tr
                  .setSelection(sel)
                  .setMeta("preventUpdate", true)
                  .scrollIntoView(),
              );
              editor.view.focus();
            }
          } else {
            editor.commands.focus("start");
          }
        } catch {
          editor.commands.focus();
        }
      }
    },
    [closeMenu, editor, onPersistDoc],
  );

  const moveBlockIdsDirection = useCallback(
    async (targetIds, direction, keepSelection = false) => {
      if (!editor || !targetIds?.length) return;
      const wasFocused = Boolean(editor.isFocused);
      const savedSel = !keepSelection && wasFocused
        ? captureBlockRelativeSelection(editor)
        : null;

      const json = editor.getJSON();
      const { doc: nextDoc, movedIds, changed } = moveBlockIdsByStep(
        json,
        targetIds,
        direction,
      );
      if (!changed) return;

      editor.commands.setContent(nextDoc, { emitUpdate: false });
      await onPersistDoc?.(nextDoc, { atomic: true });

      if (keepSelection && movedIds.length > 0) {
        setSelectedIds(movedIds);
        setSelectionAnchorIdx(movedIds[0]);
        selectionFocusIdRef.current = movedIds[movedIds.length - 1];
      } else if (savedSel && editor.state?.doc && editor.view) {
        const range = resolveRestoredSelectionRange(editor.state.doc, savedSel);
        if (range) {
          try {
            const $from = editor.state.doc.resolve(range.from);
            const $to = editor.state.doc.resolve(range.to);
            const tr = editor.state.tr
              .setSelection(TextSelection.between($from, $to))
              .setMeta("preventUpdate", true)
              .scrollIntoView();
            editor.view.dispatch(tr);
            editor.view.focus();
          } catch {
            // ignore fallback
          }
        }
      }
    },
    [editor, onPersistDoc],
  );

  const clearHoverToggleTimer = useCallback(() => {
    if (hoverClosedToggleTimerRef.current) {
      clearTimeout(hoverClosedToggleTimerRef.current);
      hoverClosedToggleTimerRef.current = null;
    }
    hoverClosedToggleIdRef.current = null;
  }, []);

  useEffect(() => clearHoverToggleTimer, [clearHoverToggleTimer]);

  const autoOpenCollapsedToggle = useCallback(
    (toggleBlockId) => {
      if (!editor || editor.isDestroyed || !toggleBlockId) return;
      const { state, view } = editor;
      let targetPos = null;
      let targetNode = null;
      state.doc.descendants((node, pos) => {
        if (targetNode) return false;
        if (
          node.attrs?.id === toggleBlockId &&
          (node.type.name === "toggle" || node.type.name === "toggleHeading") &&
          !node.attrs.isOpen
        ) {
          targetPos = pos;
          targetNode = node;
          return false;
        }
        return true;
      });
      if (targetNode && targetPos !== null) {
        const tr = state.tr
          .setNodeMarkup(targetPos, undefined, {
            ...targetNode.attrs,
            isOpen: true,
          })
          .setMeta("noshaSkipUndo", true);
        view.dispatch(tr);
      }
    },
    [editor],
  );

  const copyOrCutBlockIds = useCallback(
    async (mode, targetIds, nativeClipboardData = null) => {
      if (!editor || !targetIds?.length) return;
      const db = getLocalDb();
      const json = editor.getJSON();
      const nodes = extractClipboardNodesFromSelection(json, targetIds);
      if (!nodes.length) return;

      const allPopups =
        db && user?.id
          ? await db.popupDocuments.where("userId").equals(user.id).toArray()
          : [];
      const payload = buildClipboardPayload({
        mode,
        sourcePageId: documentId,
        nodes,
        popups: allPopups,
      });

      if (nativeClipboardData?.setData) {
        try {
          nativeClipboardData.setData("text/plain", payload.plainText);
          nativeClipboardData.setData("text/html", payload.html);
          nativeClipboardData.setData(NOSHA_CLIPBOARD_MIME, payload.jsonString);
        } catch {
          // ignore
        }
      } else if (
        navigator.clipboard?.write &&
        typeof ClipboardItem !== "undefined"
      ) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/plain": new Blob([payload.plainText], { type: "text/plain" }),
              "text/html": new Blob([payload.html], { type: "text/html" }),
            }),
          ]);
        } catch {
          await navigator.clipboard?.writeText(payload.plainText).catch(() => {});
        }
      } else {
        await navigator.clipboard?.writeText(payload.plainText).catch(() => {});
      }

      try {
        sessionStorage.setItem(NOSHA_CLIPBOARD_MIME, payload.jsonString);
      } catch {
        // ignore
      }

      if (mode === "cut") {
        await deleteBlockIds(targetIds, { cutIdForRescue: payload.cutId });
      }
      closeMenu();
    },
    [closeMenu, deleteBlockIds, documentId, editor, user],
  );

  const pasteSelectedBlocks = useCallback(
    async (clipboardData = null) => {
      if (!editor || !user?.id) return false;
      const clipPlain = clipboardData?.getData?.("text/plain") || "";
      const directMime = clipboardData?.getData?.(NOSHA_CLIPBOARD_MIME) || "";
      const internalJson =
        directMime ||
        (() => {
          try {
            const stored = sessionStorage.getItem(NOSHA_CLIPBOARD_MIME);
            return isSessionPayloadFresh(stored, clipPlain) ? stored : null;
          } catch {
            return null;
          }
        })();

      if (internalJson) {
        try {
          const pasted = resolveClipboardPaste({
            rawJson: internalJson,
            targetPageId: documentId,
            userId: user.id,
            forceCloneIds: true,
          });
          if (!pasted.nodes.length) return false;

          const targetPopups = (pasted.popups || []).map((pop) => ({
            ...pop,
            sourceDocumentId: pop.parentPopupDocumentId
              ? pop.sourceDocumentId
              : documentId,
            parentPopupDocumentId: pop.parentPopupDocumentId
              ? pop.parentPopupDocumentId
              : parentPopupId,
          }));

          // Pre-create independent popupDocuments in IndexedDB BEFORE inserting nodes into TipTap
          if (targetPopups.length > 0) {
            await commitPopupEffectsLocal(
              user.id,
              { createdPopups: targetPopups },
              { sourceDocumentId: documentId },
            );
          }

          let baseJson = editor.getJSON();
          let activeSelection = [...selectedIdsRef.current];
          let skipRescuePopupIds = [];
          let extraRemovedPopups = [];
          const cutRescue = pasted.cutId ? consumeCutRescue(pasted.cutId) : null;

          if (cutRescue?.rescuedToggleIds?.length > 0) {
            if (cutRescue.sourceDocumentId === documentId) {
              skipRescuePopupIds = collectPopupIdsWithinBlockIds(
                baseJson,
                cutRescue.rescuedToggleIds,
              );
              if (skipRescuePopupIds.length > 0) {
                const db = getLocalDb();
                if (db) {
                  const allPops = await db.popupDocuments
                    .where("userId")
                    .equals(user.id)
                    .toArray();
                  const skipSet = new Set(skipRescuePopupIds);
                  extraRemovedPopups = allPops.filter((p) => skipSet.has(p.id));
                  if (extraRemovedPopups.length > 0) {
                    await commitPopupEffectsLocal(
                      user.id,
                      { removedPopups: extraRemovedPopups },
                      { sourceDocumentId: documentId },
                    );
                  }
                }
              }
              baseJson = removeBlockIdsFromDoc(
                baseJson,
                cutRescue.rescuedToggleIds,
              );
              activeSelection = activeSelection.filter(
                (id) => !cutRescue.rescuedToggleIds.includes(id),
              );
            } else {
              await cleanupCrossDocCutRescuedToggles(user.id, cutRescue);
            }
          }

          const { doc: nextDoc, insertedIds } = pasteNodesIntoDoc(baseJson, {
            selectedIds: activeSelection,
            nodes: pasted.nodes,
          });
          editor.commands.setContent(nextDoc, { emitUpdate: false });
          await onPersistDoc?.(nextDoc, {
            atomic: true,
            createdPopups: targetPopups,
            extraRemovedPopups,
            skipRescuePopupIds,
          });

          setSelectedIds(insertedIds);
          return true;
        } catch {
          return false;
        }
      }

      // External paste while in Block Selection Mode (rich HTML, Markdown, or multi-line plain text)
      const clipHtml = clipboardData?.getData?.("text/html") || "";
      const resolvedExternal = resolveExternalPasteContent({
        html: clipHtml,
        plain: clipPlain,
        direction: "rtl",
        alignment: "right",
        isInsideNonEmptyTextblock: false,
      });
      let externalNodes = resolvedExternal?.content || null;
      if (!externalNodes && clipPlain && clipPlain.trim().length > 0) {
        externalNodes = [
          {
            type: "paragraph",
            attrs: {
              id: crypto.randomUUID(),
              direction: "rtl",
              alignment: "right",
              popupIds: [],
            },
            content: [{ type: "text", text: clipPlain }],
          },
        ];
      }

      if (externalNodes && externalNodes.length > 0) {
        const { doc: nextDoc, insertedIds } = pasteNodesIntoDoc(
          editor.getJSON(),
          {
            selectedIds: selectedIdsRef.current,
            nodes: externalNodes,
          },
        );
        editor.commands.setContent(nextDoc, { emitUpdate: false });
        await onPersistDoc?.(nextDoc, { atomic: true });
        setSelectedIds(insertedIds);
        return true;
      }

      return false;
    },
    [documentId, editor, onPersistDoc, parentPopupId, user],
  );

  const turnBlocksInto = useCallback(
    (targetIds, targetType, extraAttrs = {}, keepSelection = false) => {
      if (!editor) return;
      const ids = Array.isArray(targetIds) ? targetIds : [targetIds];
      if (!ids.length) return;
      const json = editor.getJSON();
      const { doc: nextDoc, convertedIds, changed } = turnBlockIdsInto(
        json,
        ids,
        targetType,
        extraAttrs,
      );
      if (!changed) {
        closeMenu();
        return;
      }
      editor.commands.setContent(nextDoc, { emitUpdate: false });
      void onPersistDoc?.(nextDoc, { atomic: true });
      if (keepSelection && convertedIds.length > 0) {
        setSelectedIds(convertedIds);
      }
      closeMenu();
    },
    [closeMenu, editor, onPersistDoc],
  );

  // Shared Notion tree sweep collector (used by hover, margin marquee, and cross-block pointer drag)
  const collectBlocksInSweep = useCallback(
    (
      dom,
      docJson,
      { top, bottom, left = -Infinity, right = Infinity, strict2D = false },
    ) => {
      const { byId } = buildBlockTreeIndex(docJson);
      const rawHits = [];

      const box = strict2D
        ? { left, right, top, bottom }
        : { left: left - 120, right: right + 120, top, bottom };
      const overlaps = (r) => doesRectIntersectBox(r, box);

      const blockEls = dom.querySelectorAll("[data-block-id]");
      blockEls.forEach((el) => {
        const bid = el.getAttribute("data-block-id");
        if (!bid) return;
        const entry = byId.get(bid);
        if (!entry || entry.owningBlockId) return;

        // List & blockquote containers are transparent so individual items inside them can be selected
        // (normalizeSelectedBlockIds will promote them cleanly if selection crosses outside)
        if (
          entry.type === "bulletList" ||
          entry.type === "orderedList" ||
          entry.type === "taskList" ||
          entry.type === "blockquote"
        ) {
          return;
        }

        // Expanded toggles only match if sweep touches their summary header;
        // otherwise nested children inside the open toggle can be selected individually
        if (
          (entry.type === "toggle" || entry.type === "toggleHeading") &&
          entry.node?.attrs?.isOpen
        ) {
          const summaryEl = el.querySelector("summary");
          const summaryRect = summaryEl?.getBoundingClientRect();
          if (summaryRect && overlaps(summaryRect)) {
            rawHits.push(bid);
          }
          return;
        }

        // Parent list items with nested sub-lists match on their own header row so
        // individual child list items below can be selected independently
        if (
          (entry.type === "listItem" || entry.type === "taskItem") &&
          el.querySelector(
            ":scope > ul, :scope > ol, :scope > div > ul, :scope > div > ol",
          )
        ) {
          const headerEl = el.querySelector(":scope > p, :scope > div > p") || el;
          const headerRect = headerEl.getBoundingClientRect();
          if (overlaps(headerRect)) {
            rawHits.push(bid);
          }
          return;
        }

        // Callout with multiple children: if sweep stays strictly inside the callout body,
        // allow selecting individual children inside it rather than swallowing them into the callout
        if (
          entry.type === "callout" &&
          Array.isArray(entry.node?.content) &&
          entry.node.content.length > 1
        ) {
          const r = el.getBoundingClientRect();
          if (overlaps(r)) {
            const coversWholeCallout =
              top <= r.top + 8 || bottom >= r.bottom - 8;
            if (coversWholeCallout) {
              rawHits.push(bid);
            }
          }
          return;
        }

        const r = el.getBoundingClientRect();
        if (overlaps(r)) {
          rawHits.push(bid);
        }
      });

      return normalizeFlexibleBlockSelection(docJson, rawHits);
    },
    [],
  );

  // Notify DOM-dependent effects once <EditorContent> mounts editor.view
  useEffect(() => {
    if (!editor || editor.isDestroyed) return undefined;
    const bump = () => setViewMountTick((t) => t + 1);
    editor.on("mount", bump);
    let raf = 0;
    if (!getSafeEditorDom(editor)) {
      raf = requestAnimationFrame(() => {
        if (!editor.isDestroyed && getSafeEditorDom(editor)) {
          bump();
        }
      });
    }
    return () => {
      cancelAnimationFrame(raf);
      editor.off("mount", bump);
    };
  }, [editor]);

  // Track editor updates, strict block+gutter hover, selection, clicking inside text, AND right-click on any block
  useEffect(() => {
    const dom = getSafeEditorDom(editor);
    if (!editor || !dom) return undefined;
    const tid = setTimeout(() => {
      void refreshBlocksAndPopups();
    }, 0);

    const onSelection = () => {
      const { $from } = editor.state.selection;
      if ($from.depth >= 1) {
        setFocusedIdx($from.index(0));
      } else {
        setFocusedIdx(0);
      }
      measureOffsets();
    };

    const findBlockIndexFromEvent = (e) => {
      const children = Array.from(dom.children);
      for (let i = 0; i < children.length; i++) {
        if (children[i].contains(e.target)) return i;
      }
      for (let i = 0; i < children.length; i++) {
        const rect = children[i].getBoundingClientRect();
        if (e.clientY >= rect.top - 4 && e.clientY <= rect.bottom + 4) {
          return i;
        }
      }
      return null;
    };

    // Show + and drag handle ONLY when pointer hovers directly over a block or its start-side gutter
    const onWindowPointerMove = (e) => {
      if (e.pointerType === "touch") return;
      if (menuStateRef.current || dragStateRef.current) return;

      const dx = Math.abs(e.clientX - lastHoverPointerRef.current.x);
      const dy = Math.abs(e.clientY - lastHoverPointerRef.current.y);
      if (suppressHoverUntilMoveRef.current) {
        if (dx + dy < 2) return;
        suppressHoverUntilMoveRef.current = false;
      }
      lastHoverPointerRef.current = { x: e.clientX, y: e.clientY };

      const target = e.target;
      const isPopupEditor = Boolean(parentPopupId);
      const targetPopupWindowId =
        target instanceof Element
          ? target
              .closest("[data-popup-window-id]")
              ?.getAttribute("data-popup-window-id") || null
          : null;

      if (isPopupEditor) {
        if (targetPopupWindowId !== documentId) {
          setHoveredIdx(null);
          setHoveredChild(null);
          return;
        }
      } else if (targetPopupWindowId) {
        setHoveredIdx(null);
        setHoveredChild(null);
        return;
      }

      if (
        target instanceof Element &&
        target.closest(".nosha-gutter-handle")
      ) {
        return;
      }

      const domRect = dom.getBoundingClientRect();
      const childrenRects = Array.from(dom.children).map((el) =>
        el.getBoundingClientRect(),
      );
      const isRtl =
        typeof document !== "undefined" &&
        document.documentElement.dir === "rtl";

      const found = findHoveredBlockIndex({
        childrenRects,
        domRect,
        clientX: e.clientX,
        clientY: e.clientY,
        isRtl,
        gutterWidth: 56,
      });
      setHoveredIdx(found);

      if (found === null) {
        setHoveredChild(null);
      } else {
        const topBlockId = blocksRef.current[found]?.attrs?.id || null;
        const hitsAtY = collectBlocksInSweep(dom, editor.getJSON(), {
          top: e.clientY - 2,
          bottom: e.clientY + 2,
        });
        const deepId = hitsAtY[0] || null;
        if (deepId && deepId !== topBlockId) {
          const childEl = dom.querySelector(`[data-block-id="${deepId}"]`);
          const containerRect =
            containerRef.current?.parentElement?.getBoundingClientRect() ||
            domRect;
          if (childEl) {
            const childRect = childEl.getBoundingClientRect();
            setHoveredChild({
              id: deepId,
              top: Math.max(0, childRect.top - containerRect.top),
            });
          } else {
            setHoveredChild(null);
          }
        } else {
          setHoveredChild(null);
        }
      }
    };

    const onDocumentMouseLeave = () => {
      if (!menuStateRef.current && !dragStateRef.current) {
        setHoveredIdx(null);
        setHoveredChild(null);
      }
    };

    const onEditorTypingKeyDown = (e) => {
      if (
        e.key.length === 1 ||
        e.key === "Backspace" ||
        e.key === "Delete" ||
        e.key === "Enter" ||
        e.key === "Process"
      ) {
        suppressHoverUntilMoveRef.current = true;
        setHoveredIdx(null);
        setHoveredChild(null);
      }
    };

    const onDomPointerDown = (e) => {
      if (e.button !== 0) return;
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("nosha:block-selection-owner", {
            detail: { ownerId: documentId },
          }),
        );
      }

      // Shift+Click selects block range from active block (typing mode) OR anchor block (block-selection mode);
      // Ctrl/Cmd+Click toggles individual blocks while in block-selection mode.
      if (
        e.shiftKey ||
        (selectedIdsRef.current.length > 0 && (e.ctrlKey || e.metaKey))
      ) {
        const targetEl = e.target instanceof Element ? e.target : null;
        if (
          targetEl &&
          !targetEl.closest('button, a, input, textarea, select, [contenteditable="false"]')
        ) {
          const docJson = editor.getJSON();
          const closestBlockEl = targetEl.closest("[data-block-id]");
          const rawBid = closestBlockEl?.getAttribute("data-block-id") || null;
          let clickedBid = rawBid ? resolveSelectableBlockId(docJson, rawBid) : null;
          const sweepHit = collectBlocksInSweep(dom, docJson, {
            top: e.clientY - 2,
            bottom: e.clientY + 2,
          });
          if (sweepHit.length === 1 && sweepHit[0] !== clickedBid) {
            clickedBid = sweepHit[0];
          }

          if (clickedBid) {
            if (e.shiftKey) {
              const visibleIds = getSelectableOrderedBlockIds(docJson);
              // Determine active typing block ID when starting Shift+Click from text mode
              let activeBlockId = null;
              const { $from } = editor.state.selection;
              for (let d = $from.depth; d >= 1; d--) {
                const candidate = $from.node(d);
                if (candidate?.attrs?.id) {
                  activeBlockId =
                    resolveSelectableBlockId(docJson, candidate.attrs.id) ||
                    candidate.attrs.id;
                  break;
                }
              }
              const anchorId =
                typeof selectionAnchorRef.current === "string"
                  ? selectionAnchorRef.current
                  : selectedIdsRef.current.find((id) => visibleIds.includes(id)) ||
                    activeBlockId;

              const result = computeShiftClickSelection({
                docJson,
                visibleIds,
                hasBlockSelection: selectedIdsRef.current.length > 0,
                activeBlockId,
                anchorId,
                clickedBlockId: clickedBid,
              });
              if (result && result.selectedIds.length > 0) {
                e.preventDefault();
                window.getSelection()?.removeAllRanges();
                editor.commands.blur();
                closeMenu();
                setSelectedIds(result.selectedIds);
                setSelectionAnchorIdx(result.anchorId);
                selectionFocusIdRef.current = result.focusId;
                return;
              }
              // Returning without clearing when Shift+Clicking inside same block lets native text selection work
              if (selectedIdsRef.current.length === 0) {
                return;
              }
            }
            if (selectedIdsRef.current.length > 0 && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              editor.commands.blur();
              closeMenu();
              setSelectedIds((prev) => {
                const nextRaw = prev.includes(clickedBid)
                  ? prev.filter((x) => x !== clickedBid)
                  : [...prev, clickedBid];
                return normalizeFlexibleBlockSelection(docJson, nextRaw);
              });
              setSelectionAnchorIdx(clickedBid);
              selectionFocusIdRef.current = clickedBid;
              return;
            }
          }
        }
      }

      if (selectedIdsRef.current.length > 0) {
        setSelectedIds([]);
        setSelectionAnchorIdx(null);
        selectionFocusIdRef.current = null;
      }
      if (menuStateRef.current) {
        closeMenu();
      }
    };

    // Right-click on any block (top-level OR nested, main page OR Explanation Popups) opens the Block Action Popup
    const onContextMenu = (e) => {
      const json = editor.getJSON();
      const targetEl = e.target instanceof Element ? e.target : null;
      const closestBlockEl = targetEl?.closest?.("[data-block-id]");
      let rawBid = closestBlockEl?.getAttribute?.("data-block-id") || null;
      const topIdx = findBlockIndexFromEvent(e);
      if (!rawBid && topIdx !== null) {
        rawBid = blocksRef.current[topIdx]?.attrs?.id || null;
      }
      if (!rawBid) return;

      const bid = resolveSelectableBlockId(json, rawBid) || rawBid;
      const { byId } = buildBlockTreeIndex(json);
      const entry = byId.get(bid);

      e.preventDefault();
      e.stopPropagation();

      const curSel = selectedIdsRef.current;
      const alreadyCoveredBySelection =
        curSel.includes(bid) ||
        Boolean(entry?.ancestorIds?.some((ancId) => curSel.includes(ancId)));

      if (!alreadyCoveredBySelection) {
        setSelectedIds([bid]);
        setSelectionAnchorIdx(bid);
        selectionFocusIdRef.current = bid;
      }
      openBlockMenuAt(bid, topIdx ?? 0, e.clientX, e.clientY);
    };

    const onSelectAllBlocks = (ev) => {
      if (ev.detail?.dom && ev.detail.dom !== dom) return;
      const allIds = blocksRef.current
        .map((b) => b.attrs?.id)
        .filter(Boolean);
      if (allIds.length > 0) {
        window.getSelection()?.removeAllRanges();
        editor.commands.blur();
        setSelectedIds(allIds);
        setSelectionAnchorIdx(allIds[0]);
        selectionFocusIdRef.current = allIds[allIds.length - 1];
      }
    };

    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        measureOffsets();
      });
      ro.observe(dom);
    }

    editor.on("update", refreshBlocksAndPopups);
    editor.on("selectionUpdate", onSelection);
    window.addEventListener("pointermove", onWindowPointerMove);
    document.addEventListener("mouseleave", onDocumentMouseLeave);
    dom.addEventListener("keydown", onEditorTypingKeyDown);
    dom.addEventListener("pointerdown", onDomPointerDown);
    dom.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("resize", measureOffsets);
    window.addEventListener("nosha:select-all-blocks", onSelectAllBlocks);

    return () => {
      clearTimeout(tid);
      ro?.disconnect();
      editor.off("update", refreshBlocksAndPopups);
      editor.off("selectionUpdate", onSelection);
      window.removeEventListener("pointermove", onWindowPointerMove);
      document.removeEventListener("mouseleave", onDocumentMouseLeave);
      dom.removeEventListener("keydown", onEditorTypingKeyDown);
      dom.removeEventListener("pointerdown", onDomPointerDown);
      dom.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("resize", measureOffsets);
      window.removeEventListener("nosha:select-all-blocks", onSelectAllBlocks);
    };
  }, [
    closeMenu,
    collectBlocksInSweep,
    documentId,
    editor,
    measureOffsets,
    openBlockMenuAt,
    parentPopupId,
    refreshBlocksAndPopups,
    viewMountTick,
  ]);

  // Capture Escape first when Block Action Menu popup is open so underlying Explanation Popup stays open
  useEffect(() => {
    if (!menuState) return;
    const onCaptureKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
      }
    };
    window.addEventListener("keydown", onCaptureKey, true);
    return () => window.removeEventListener("keydown", onCaptureKey, true);
  }, [closeMenu, menuState]);

  // Notion-style global keyboard shortcuts & native clipboard for whole-block operations (parent & nested)
  useEffect(() => {
    if (!editor) return;

    const getDeepestFocusedBlockId = () => {
      const json = editor.getJSON();
      const { $from } = editor.state.selection;
      for (let d = $from.depth; d >= 1; d--) {
        const candidate = $from.node(d);
        if (candidate?.attrs?.id) {
          return resolveSelectableBlockId(json, candidate.attrs.id) || candidate.attrs.id;
        }
      }
      const curBlocks = blocksRef.current;
      const idx = Math.min(focusedIdxRef.current, curBlocks.length - 1);
      return idx >= 0 ? curBlocks[idx]?.attrs?.id || null : null;
    };

    const getSelectedOrFocusedBlockIds = () => {
      const curSel = selectedIdsRef.current;
      if (curSel.length > 0) return curSel;
      if (editor.isFocused) {
        const bid = getDeepestFocusedBlockId();
        return bid ? [bid] : [];
      }
      return [];
    };

    const onKeyDown = (e) => {
      if (menuStateRef.current) return;
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      const inPlainInput = activeTag === "input" || activeTag === "textarea";
      if (inPlainInput) return;

      const curBlocks = blocksRef.current;
      const curSel = selectedIdsRef.current;
      const hasBlockSelection = curSel.length > 0;
      const mod = e.ctrlKey || e.metaKey;

      // Escape: Notion 2-stage (typing in block -> select entire block; block selected -> clear selection)
      if (e.key === "Escape") {
        const activeBid = editor.isFocused ? getDeepestFocusedBlockId() : null;
        const transition = resolveEscapeSelectionTransition({
          hasBlockSelection,
          isEditorFocused: editor.isFocused && curBlocks.length > 0,
          activeBlockId: activeBid,
        });
        if (transition.action === "clear_selection") {
          e.preventDefault();
          e.stopPropagation();
          setSelectedIds([]);
          setSelectionAnchorIdx(null);
          selectionFocusIdRef.current = null;
          return;
        }
        if (transition.action === "select_block") {
          e.preventDefault();
          e.stopPropagation();
          window.getSelection()?.removeAllRanges();
          editor.commands.blur();
          setSelectedIds(transition.selectedIds);
          setSelectionAnchorIdx(transition.anchorId);
          selectionFocusIdRef.current = transition.focusId;
        }
        return;
      }

      // Ctrl/Cmd + A while already in Block Selection Mode selects all page blocks cleanly
      if (hasBlockSelection && mod && e.code === "KeyA" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const allIds = curBlocks.map((b) => b.attrs?.id).filter(Boolean);
        if (allIds.length > 0) {
          setSelectedIds(allIds);
          setSelectionAnchorIdx(allIds[0]);
          selectionFocusIdRef.current = allIds[allIds.length - 1];
        }
        return;
      }

      // Enter while a single block is selected focuses that block for editing
      if (hasBlockSelection && curSel.length === 1 && e.key === "Enter" && !mod && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        const targetId = curSel[0];
        setSelectedIds([]);
        setSelectionAnchorIdx(null);
        selectionFocusIdRef.current = null;
        let targetPos = null;
        editor.state.doc.descendants((node, pos) => {
          if (targetPos !== null) return false;
          if (node.attrs?.id === targetId) {
            if (node.isTextblock) {
              targetPos = pos + node.nodeSize - 1;
            } else {
              const found = TextSelection.findFrom(editor.state.doc.resolve(pos + 1), 1);
              if (found) targetPos = found.$from.end();
            }
            return false;
          }
          return true;
        });
        if (targetPos !== null) {
          editor.chain().focus(targetPos).run();
        } else {
          editor.commands.focus();
        }
        return;
      }

      if (hasBlockSelection && e.key === "Tab" && !mod && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const json = editor.getJSON();
        const result = e.shiftKey
          ? outdentBlockIds(json, curSel)
          : indentBlockIds(json, curSel);
        if (result.movedIds.length > 0) {
          editor.commands.setContent(result.doc, { emitUpdate: false });
          void onPersistDoc?.(result.doc);
          setSelectedIds(result.movedIds);
        }
        return;
      }

      if (hasBlockSelection && (e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault();
        void deleteBlockIds(curSel);
        return;
      }

      if (hasBlockSelection && mod && e.code === "KeyC" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        void copyOrCutBlockIds("copy", curSel);
        return;
      }

      if (hasBlockSelection && mod && e.code === "KeyX" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        void copyOrCutBlockIds("cut", curSel);
        return;
      }

      // Let Ctrl/Cmd+V flow through to the native `paste` listener (`onNativePaste`) so
      // `e.clipboardData` carries both internal Nosha MIME and external HTML/Markdown/plain text.
      if (mod && e.code === "KeyD" && !e.shiftKey && !e.altKey) {
        const ids = getSelectedOrFocusedBlockIds();
        if (ids.length > 0) {
          e.preventDefault();
          void duplicateBlockIds(ids);
        }
        return;
      }

      if (mod && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        if (hasBlockSelection || editor.isFocused) {
          const ids = getSelectedOrFocusedBlockIds();
          if (ids.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            const dir = e.key === "ArrowUp" ? -1 : 1;
            void moveBlockIdsDirection(ids, dir, hasBlockSelection);
          }
        }
        return;
      }

      if (
        hasBlockSelection &&
        e.shiftKey &&
        !mod &&
        (e.key === "ArrowUp" || e.key === "ArrowDown")
      ) {
        e.preventDefault();
        const docJson = editor.getJSON();
        const visibleIds = getSelectableOrderedBlockIds(docJson);
        if (!visibleIds.length) return;

        const next = computeShiftArrowSelection({
          docJson,
          visibleIds,
          selectedIds: curSel,
          anchorId:
            typeof selectionAnchorRef.current === "string"
              ? selectionAnchorRef.current
              : typeof selectionAnchorRef.current === "number"
                ? curBlocks[selectionAnchorRef.current]?.attrs?.id || null
                : null,
          focusId: selectionFocusIdRef.current,
          direction: e.key === "ArrowDown" ? 1 : -1,
        });
        if (next.selectedIds.length > 0) {
          setSelectedIds(next.selectedIds);
          setSelectionAnchorIdx(next.anchorId);
          selectionFocusIdRef.current = next.focusId;
        }
      }
    };

    const onNativeCopy = (e) => {
      if (menuStateRef.current) return;
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      if (activeTag === "input" || activeTag === "textarea") return;
      if (selectedIdsRef.current.length === 0) return;
      e.preventDefault();
      void copyOrCutBlockIds("copy", selectedIdsRef.current, e.clipboardData);
    };

    const onNativeCut = (e) => {
      if (menuStateRef.current) return;
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      if (activeTag === "input" || activeTag === "textarea") return;
      if (selectedIdsRef.current.length === 0) return;
      e.preventDefault();
      void copyOrCutBlockIds("cut", selectedIdsRef.current, e.clipboardData);
    };

    const onNativePaste = (e) => {
      if (menuStateRef.current) return;
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      if (activeTag === "input" || activeTag === "textarea") return;
      if (selectedIdsRef.current.length === 0) return;
      e.preventDefault();
      void pasteSelectedBlocks(e.clipboardData);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("copy", onNativeCopy);
    window.addEventListener("cut", onNativeCut);
    window.addEventListener("paste", onNativePaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("copy", onNativeCopy);
      window.removeEventListener("cut", onNativeCut);
      window.removeEventListener("paste", onNativePaste);
    };
  }, [
    copyOrCutBlockIds,
    deleteBlockIds,
    duplicateBlockIds,
    editor,
    moveBlockIdsDirection,
    onPersistDoc,
    pasteSelectedBlocks,
  ]);

  // Notion cross-block pointer drag selection INSIDE the editor:
  // Dragging within one block selects text normally; crossing into another block
  // switches to live whole-block blue selection across any number of blocks/nested items.
  useEffect(() => {
    const dom = getSafeEditorDom(editor);
    if (!dom) return undefined;

    const findBlockIdAtPoint = (docJson, x, y) => {
      const el = document.elementFromPoint(x, y)?.closest?.("[data-block-id]");
      if (el && dom.contains(el)) {
        const raw = el.getAttribute("data-block-id");
        const resolved = resolveSelectableBlockId(docJson, raw);
        if (resolved) return resolved;
      }
      const hits = collectBlocksInSweep(dom, docJson, { top: y - 2, bottom: y + 2 });
      return hits[0] || null;
    };

    const onEditorPointerDown = (e) => {
      if (e.button !== 0 || menuStateRef.current) return;
      if (
        selectedIdsRef.current.length > 0 &&
        (e.ctrlKey || e.metaKey || e.shiftKey)
      ) {
        return;
      }
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(
          'button, a, input, textarea, select, [contenteditable="false"]',
        )
      ) {
        return;
      }

      const startEl = target.closest("[data-block-id]");
      const rawStartId = startEl?.getAttribute("data-block-id") || null;

      // Empty gap or blank canvas inside `.nosha-prosemirror`: fall back to scroll-safe rubber-band marquee sweep
      if (!rawStartId) {
        const popupScroller = dom.closest("[data-popup-body-id]");
        const startX = e.clientX;
        const startY = e.clientY;
        const startScrollX = popupScroller ? popupScroller.scrollLeft : window.scrollX;
        const startScrollY = popupScroller ? popupScroller.scrollTop : window.scrollY;
        let active = false;

        const onEmptyMove = (ev) => {
          const curScrollX = popupScroller ? popupScroller.scrollLeft : window.scrollX;
          const curScrollY = popupScroller ? popupScroller.scrollTop : window.scrollY;
          const rect = computeMarqueeRect({
            startClientX: startX,
            startClientY: startY,
            startScrollX,
            startScrollY,
            currentClientX: ev.clientX,
            currentClientY: ev.clientY,
            currentScrollX: curScrollX,
            currentScrollY: curScrollY,
          });
          if (!active && Math.hypot(rect.width, rect.height) < 5) return;
          if (!active) {
            active = true;
            dom.classList.add("nosha-selecting-blocks");
            window.getSelection()?.removeAllRanges();
            editor.commands.blur();
          }
          ev.preventDefault();
          window.getSelection()?.removeAllRanges();

          setMarquee({
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          });

          const normalized = collectBlocksInSweep(dom, editor.getJSON(), {
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            right: rect.right,
            strict2D: true,
          });
          setSelectedIds(normalized);
          setSelectionAnchorIdx(normalized[0] || null);
          selectionFocusIdRef.current = normalized[normalized.length - 1] || null;
        };

        const onEmptyUp = () => {
          window.removeEventListener("pointermove", onEmptyMove);
          window.removeEventListener("pointerup", onEmptyUp);
          dom.classList.remove("nosha-selecting-blocks");
          setMarquee(null);
        };

        window.addEventListener("pointermove", onEmptyMove);
        window.addEventListener("pointerup", onEmptyUp);
        return;
      }

      const docJson = editor.getJSON();
      let startBlockId = resolveSelectableBlockId(docJson, rawStartId);
      if (!startBlockId) return;

      // If pointerdown landed in container padding (e.g. open Toggle left/right gutter),
      // resolve down to the child block at e.clientY if one sits under that row.
      const sweepStart = collectBlocksInSweep(dom, docJson, {
        top: e.clientY - 2,
        bottom: e.clientY + 2,
      });
      if (sweepStart.length === 1 && sweepStart[0] !== startBlockId) {
        startBlockId = sweepStart[0];
      }

      const startX = e.clientX;
      const startY = e.clientY;
      let crossBlockMode = false;
      let lastHoverId = startBlockId;

      const onMove = (ev) => {
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (dist < 4) return;
        const latestDoc = editor.getJSON();
        const hoverId = findBlockIdAtPoint(latestDoc, ev.clientX, ev.clientY);

        if (!crossBlockMode) {
          const sweepCheck = collectBlocksInSweep(dom, latestDoc, {
            top: Math.min(startY, ev.clientY),
            bottom: Math.max(startY, ev.clientY),
          });
          const shouldSwitch = shouldEnterCrossBlockSelection({
            startBlockId,
            hoverBlockId: hoverId,
            sweepIds: sweepCheck,
            distancePx: dist,
            thresholdPx: 4,
          });
          if (!shouldSwitch) {
            return;
          }
          crossBlockMode = true;
          dom.classList.add("nosha-selecting-blocks");
          window.getSelection()?.removeAllRanges();
          editor.commands.blur();
        }

        ev.preventDefault();
        window.getSelection()?.removeAllRanges();

        if (hoverId) {
          lastHoverId = hoverId;
        }
        const visibleIds = getSelectableOrderedBlockIds(latestDoc);
        const normalized = computeCrossBlockRange({
          docJson: latestDoc,
          visibleIds,
          startBlockId,
          currentBlockId: lastHoverId,
        });
        if (normalized.length > 0) {
          setSelectedIds(normalized);
          setSelectionAnchorIdx(startBlockId);
          selectionFocusIdRef.current = lastHoverId;
        }

        const popupScroller = dom.closest("[data-popup-body-id]");
        if (popupScroller) {
          const scRect = popupScroller.getBoundingClientRect();
          if (ev.clientY < scRect.top + 40) {
            popupScroller.scrollBy({ top: -10, behavior: "auto" });
          } else if (ev.clientY > scRect.bottom - 40) {
            popupScroller.scrollBy({ top: 10, behavior: "auto" });
          }
        } else if (ev.clientY < 70) {
          window.scrollBy({ top: -10, behavior: "auto" });
        } else if (ev.clientY > window.innerHeight - 70) {
          window.scrollBy({ top: 10, behavior: "auto" });
        }
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        dom.classList.remove("nosha-selecting-blocks");
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };

    dom.addEventListener("pointerdown", onEditorPointerDown);
    return () => {
      dom.removeEventListener("pointerdown", onEditorPointerDown);
      dom.classList.remove("nosha-selecting-blocks");
    };
  }, [collectBlocksInSweep, editor, viewMountTick]);

  // Rubber-band / Marquee selection when dragging from empty margin beside the editor (page or popup)
  useEffect(() => {
    const dom = getSafeEditorDom(editor);
    if (!dom) return undefined;

    const isPopupEditor = Boolean(parentPopupId);

    const onPointerDown = (e) => {
      if (e.button !== 0 || menuStateRef.current) return;
      const target = e.target;
      if (!(target instanceof Element)) return;

      const isBlockedTarget = Boolean(
        target.closest(
          "button, a, input, textarea, select, nav, aside, header, .nosha-prosemirror, .nosha-gutter-handle, .nosha-block-menu-popup, [data-popup-resize-handle], [data-popup-titlebar], [data-notebook-resize-handle], [role='dialog'][aria-modal='true']",
        ),
      );
      const targetPopupBodyId =
        target
          .closest("[data-popup-body-id]")
          ?.getAttribute("data-popup-body-id") || null;
      const targetPopupWindowId =
        target
          .closest("[data-popup-window-id]")
          ?.getAttribute("data-popup-window-id") || null;

      if (
        !canStartMarqueeTarget({
          isPopup: isPopupEditor,
          documentId,
          targetPopupBodyId,
          targetPopupWindowId,
          isBlockedTarget,
        })
      ) {
        return;
      }

      const domRect = dom.getBoundingClientRect();
      if (
        !isPopupEditor &&
        (e.clientY < domRect.top - 80 || e.clientY > domRect.bottom + 240)
      ) {
        return;
      }

      const popupScroller = dom.closest("[data-popup-body-id]");
      const startX = e.clientX;
      const startY = e.clientY;
      const startScrollX = popupScroller ? popupScroller.scrollLeft : window.scrollX;
      const startScrollY = popupScroller ? popupScroller.scrollTop : window.scrollY;
      let active = false;

      const onMove = (ev) => {
        const curScrollX = popupScroller ? popupScroller.scrollLeft : window.scrollX;
        const curScrollY = popupScroller ? popupScroller.scrollTop : window.scrollY;
        const rect = computeMarqueeRect({
          startClientX: startX,
          startClientY: startY,
          startScrollX,
          startScrollY,
          currentClientX: ev.clientX,
          currentClientY: ev.clientY,
          currentScrollX: curScrollX,
          currentScrollY: curScrollY,
        });
        if (!active && Math.hypot(rect.width, rect.height) < 6) return;
        if (!active) {
          active = true;
          dom.classList.add("nosha-selecting-blocks");
          window.getSelection()?.removeAllRanges();
          editor.commands.blur();
        }
        ev.preventDefault();
        window.getSelection()?.removeAllRanges();

        setMarquee({
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        });

        const docJson = editor.getJSON();
        const normalized = collectBlocksInSweep(dom, docJson, {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          strict2D: true,
        });
        setSelectedIds(normalized);
        setSelectionAnchorIdx(normalized[0] || null);
        selectionFocusIdRef.current = normalized[normalized.length - 1] || null;

        if (popupScroller) {
          const scRect = popupScroller.getBoundingClientRect();
          if (ev.clientY < scRect.top + 36) {
            popupScroller.scrollBy({ top: -10, behavior: "auto" });
          } else if (ev.clientY > scRect.bottom - 36) {
            popupScroller.scrollBy({ top: 10, behavior: "auto" });
          }
        } else if (ev.clientY < 70) {
          window.scrollBy({ top: -10, behavior: "auto" });
        } else if (ev.clientY > window.innerHeight - 70) {
          window.scrollBy({ top: 10, behavior: "auto" });
        }
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        dom.classList.remove("nosha-selecting-blocks");
        setMarquee(null);
        if (!active && selectedIdsRef.current.length > 0) {
          setSelectedIds([]);
          setSelectionAnchorIdx(null);
          selectionFocusIdRef.current = null;
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };

    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [collectBlocksInSweep, documentId, editor, parentPopupId, viewMountTick]);

  // Keep only one editor holding whole-block blue selection across Main Page and all Popups
  useEffect(() => {
    const onSelectionOwner = (ev) => {
      if (ev?.detail?.ownerId && ev.detail.ownerId !== documentId) {
        if (selectedIdsRef.current.length > 0) {
          setSelectedIds([]);
          setSelectionAnchorIdx(null);
          selectionFocusIdRef.current = null;
        }
        if (menuStateRef.current) {
          closeMenu();
        }
      }
    };
    window.addEventListener("nosha:block-selection-owner", onSelectionOwner);
    return () =>
      window.removeEventListener("nosha:block-selection-owner", onSelectionOwner);
  }, [closeMenu, documentId]);

  useEffect(() => {
    if (selectedIds.length > 0 && typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("nosha:block-selection-owner", {
          detail: { ownerId: documentId },
        }),
      );
    }
  }, [documentId, selectedIds.length]);

  const addOrOpenExplanationPopup = useCallback(
    async (blockNodeOrId) => {
      const blockId =
        typeof blockNodeOrId === "string"
          ? blockNodeOrId
          : blockNodeOrId?.attrs?.id;
      if (!user?.id || !blockId || !editor) return;

      const db = getLocalDb();
      let existing = popupsMapRef.current[blockId]?.[0] || null;
      if (!existing && db && documentId) {
        const pops = await db.popupDocuments
          .where("[userId+sourceDocumentId]")
          .equals([user.id, documentId])
          .toArray();
        existing = pops.find((p) => p.sourceBlockId === blockId) || null;
      }

      const escapedId =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(blockId)
          : blockId;
      const originTrigger =
        typeof document !== "undefined"
          ? containerRef.current?.querySelector(
              `[data-popup-trigger-block-id="${escapedId}"]`,
            ) || null
          : null;

      if (existing) {
        const fresh = db ? (await db.popupDocuments.get(existing.id)) || existing : existing;
        openPopup(
          { ...fresh, documentId },
          {
            originBlockId: blockId,
            originDocumentId: documentId,
            originElement: originTrigger,
          },
        );
        closeMenu();
        return;
      }

      const popupId = crypto.randomUUID();
      const newPopup = {
        id: popupId,
        userId: user.id,
        sourceDocumentId: documentId,
        sourceBlockId: blockId,
        parentPopupDocumentId: parentPopupId,
        title: "",
        contentJson: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              attrs: {
                id: crypto.randomUUID(),
                direction: "rtl",
                alignment: "right",
              },
              content: [],
            },
          ],
        },
        searchText: "",
        schemaVersion: 1,
        serverVersion: 1,
        updatedAt: new Date().toISOString(),
      };

      if (db) {
        await db.popupDocuments.put(newPopup);
      }

      const json = editor.getJSON();
      const nextDoc = attachPopupIdToBlock(json, blockId, popupId);
      editor.commands.setContent(nextDoc, { emitUpdate: false });
      await onPersistDoc?.(nextDoc);

      await syncEngine.enqueueOp(user.id, {
        entityType: "popup_document",
        entityId: popupId,
        opType: "upsert_popup",
        baseVersion: 1,
        payload: newPopup,
      });

      await refreshBlocksAndPopups();
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("nosha:popups-changed", {
            detail: { documentId, blockId },
          }),
        );
      }

      openPopup(
        { ...newPopup, documentId },
        {
          originBlockId: blockId,
          originDocumentId: documentId,
          originElement: originTrigger,
        },
      );
      closeMenu();
    },
    [
      closeMenu,
      documentId,
      editor,
      onPersistDoc,
      openPopup,
      parentPopupId,
      refreshBlocksAndPopups,
      user,
    ],
  );

  // Sync cross-component popup changes & handle return-focus highlight on origin `i`
  useEffect(() => {
    if (!editor) return undefined;

    const onPopupsChanged = () => {
      void refreshBlocksAndPopups();
    };

    let highlightTimer = null;
    const onFocusOrigin = (ev) => {
      const detail = ev?.detail || {};
      if (!detail.originBlockId) return;
      if (detail.originDocumentId && detail.originDocumentId !== documentId) {
        return;
      }
      const escapedId =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(detail.originBlockId)
          : detail.originBlockId;
      const btn = containerRef.current?.querySelector(
        `[data-popup-trigger-block-id="${escapedId}"]`,
      );
      if (btn) {
        btn.scrollIntoView({ behavior: "smooth", block: "center" });
        btn.focus({ preventScroll: true });
        setHighlightedOriginBlockId(detail.originBlockId);
        clearTimeout(highlightTimer);
        highlightTimer = setTimeout(() => {
          setHighlightedOriginBlockId(null);
        }, 1400);
      }
    };

    window.addEventListener("nosha:popups-changed", onPopupsChanged);
    window.addEventListener("nosha:focus-popup-origin", onFocusOrigin);
    return () => {
      clearTimeout(highlightTimer);
      window.removeEventListener("nosha:popups-changed", onPopupsChanged);
      window.removeEventListener("nosha:focus-popup-origin", onFocusOrigin);
    };
  }, [documentId, editor, refreshBlocksAndPopups]);

  // Handle Ctrl+I on non-empty focused block (inside editor) or selected block (via gutter/marquee)
  useEffect(() => {
    const dom = getSafeEditorDom(editor);
    if (!editor || !dom) return undefined;

    const triggerCtrlIForCurrentBlock = () => {
      const json = editor.getJSON();
      let candidateId = selectedIdsRef.current?.[0] || null;
      if (!candidateId) {
        const { $from } = editor.state.selection;
        for (let d = $from.depth; d >= 1; d -= 1) {
          const nodeAtD = $from.node(d);
          if (nodeAtD?.attrs?.id) {
            candidateId = nodeAtD.attrs.id;
            break;
          }
        }
      }
      if (!candidateId) return false;

      const resolvedId = resolveSelectableBlockId(json, candidateId) || candidateId;
      const targetNode =
        findBlockNodeById(json, resolvedId) || findBlockNodeById(json, candidateId);
      if (!targetNode || !hasNonWhitespaceBlockContent(targetNode)) {
        return false;
      }

      void addOrOpenExplanationPopup(targetNode);
      return true;
    };

    const onDomCtrlI = () => {
      triggerCtrlIForCurrentBlock();
    };

    const onWindowKeyDown = (e) => {
      if (
        !editor.isFocused &&
        selectedIdsRef.current.length > 0 &&
        (e.ctrlKey || e.metaKey) &&
        e.code === "KeyI" &&
        !e.shiftKey &&
        !e.altKey
      ) {
        if (triggerCtrlIForCurrentBlock()) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };

    dom.addEventListener("nosha:open-block-popup-shortcut", onDomCtrlI);
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      dom.removeEventListener("nosha:open-block-popup-shortcut", onDomCtrlI);
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [addOrOpenExplanationPopup, editor, viewMountTick]);

  if (!editor) return null;

  // Unified tree-aware pointer drag & click handler for ⋮⋮ handle (top-level AND nested blocks!)
  function handleGripPointerDown(e, block, idx) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const bid = typeof block === "string" ? block : block?.attrs?.id;
    if (!bid) return;

    const btnRect = e.currentTarget.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const initialDoc = editor.getJSON();
    const { byId: initialById } = buildBlockTreeIndex(initialDoc);
    const curBlocks = blocksRef.current;
    const curSel = selectedIdsRef.current;

    const entry = initialById.get(bid);
    const inMultiSel =
      curSel.length > 1 &&
      (curSel.includes(bid) ||
        Boolean(entry?.ancestorIds?.some((a) => curSel.includes(a))));

    const sourceIds = inMultiSel
      ? normalizeFlexibleBlockSelection(initialDoc, curSel)
      : [bid];
    const sourceNode = entry?.node || block;

    const previewText =
      sourceIds.length > 1
        ? `${sourceIds.length} ${t.editor.multiSelected}`
        : extractPlainTextFromDoc(sourceNode).slice(0, 32) ||
          sourceNode?.type ||
          "block";

    let isDragging = false;
    let latestDropTarget = null;
    didDragRef.current = false;

    const collectTargetEntries = (dom, docJson) => {
      const visibleIds = getSelectableOrderedBlockIds(docJson);
      const { byId } = buildBlockTreeIndex(docJson);
      const entries = [];
      for (const id of visibleIds) {
        const treeEntry = byId.get(id);
        if (!treeEntry) continue;
        const escapedId =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(id)
            : id;
        const el = dom.querySelector(`[data-block-id="${escapedId}"]`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (!rect.height && !rect.width) continue;
        const isToggle =
          treeEntry.type === "toggle" || treeEntry.type === "toggleHeading";
        const headerEl = isToggle ? el.querySelector("summary") : null;
        const headerRect = headerEl ? headerEl.getBoundingClientRect() : rect;
        const effectiveDepth = treeEntry.ancestorIds.filter((ancId) => {
          const ancType = byId.get(ancId)?.type;
          return (
            ancType !== "bulletList" &&
            ancType !== "orderedList" &&
            ancType !== "taskList"
          );
        }).length;
        entries.push({
          id,
          rect,
          headerRect,
          type: treeEntry.type,
          isOpen: Boolean(treeEntry.node?.attrs?.isOpen),
          depth: effectiveDepth,
        });
      }
      return entries;
    };

    const onMove = (ev) => {
      const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!isDragging && dist < DRAG_ACTIVATION_THRESHOLD_PX) return;
      if (!isDragging) {
        isDragging = true;
        didDragRef.current = true;
        closeMenu();
      }

      const dom = getSafeEditorDom(editor);
      if (!dom) return;
      const latestDoc = editor.getJSON();
      const containerTop =
        containerRef.current?.parentElement?.getBoundingClientRect().top ??
        dom.getBoundingClientRect().top;
      const isRtl =
        typeof document !== "undefined" &&
        document.documentElement.dir === "rtl";

      const targetEntries = collectTargetEntries(dom, latestDoc);
      const dropTarget = resolveTreeDropTarget({
        docJson: latestDoc,
        targetEntries,
        clientX: ev.clientX,
        clientY: ev.clientY,
        containerTop,
        isRtl,
        draggedIds: sourceIds,
      });
      latestDropTarget = dropTarget;

      // Auto-open collapsed Toggle after ~400ms continuous hover during drag
      const hoverToggleId = dropTarget?.hoverClosedToggleId || null;
      if (hoverToggleId !== hoverClosedToggleIdRef.current) {
        clearHoverToggleTimer();
        if (hoverToggleId) {
          hoverClosedToggleIdRef.current = hoverToggleId;
          hoverClosedToggleTimerRef.current = setTimeout(() => {
            autoOpenCollapsedToggle(hoverToggleId);
            hoverClosedToggleTimerRef.current = null;
          }, TOGGLE_AUTO_OPEN_HOVER_MS);
        }
      }

      if (dropTarget) {
        setDragState({
          sourceIndices: idx >= 0 ? [idx] : [],
          sourceIds,
          label: previewText,
          clientX: ev.clientX,
          clientY: ev.clientY,
          lineTop: dropTarget.lineTop,
          indentPx: dropTarget.indentPx,
          depth: dropTarget.depth,
          placement: dropTarget.placement,
          isInsideContainer: dropTarget.isInsideContainer,
          targetBlockId: dropTarget.targetBlockId,
        });
      } else {
        setDragState({
          sourceIndices: idx >= 0 ? [idx] : [],
          sourceIds,
          label: previewText,
          clientX: ev.clientX,
          clientY: ev.clientY,
          lineTop: null,
          indentPx: 0,
          depth: 0,
          placement: null,
          isInsideContainer: false,
          targetBlockId: null,
        });
      }

      const popupScroller = dom.closest("[data-popup-body-id]");
      if (popupScroller) {
        const scRect = popupScroller.getBoundingClientRect();
        if (ev.clientY < scRect.top + 40) {
          popupScroller.scrollBy({ top: -12, behavior: "auto" });
        } else if (ev.clientY > scRect.bottom - 40) {
          popupScroller.scrollBy({ top: 12, behavior: "auto" });
        }
      } else if (ev.clientY < 70) {
        window.scrollBy({ top: -12, behavior: "auto" });
      } else if (ev.clientY > window.innerHeight - 70) {
        window.scrollBy({ top: 12, behavior: "auto" });
      }
    };

    const cleanupDragListeners = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      clearHoverToggleTimer();
    };

    const onCancel = () => {
      cleanupDragListeners();
      setDragState(null);
      if (isDragging) {
        didDragRef.current = true;
        setTimeout(() => {
          didDragRef.current = false;
        }, 0);
      }
    };

    const onUp = (ev) => {
      cleanupDragListeners();

      if (isDragging) {
        setDragState(null);
        didDragRef.current = true;
        setTimeout(() => {
          didDragRef.current = false;
        }, 0);
        if (latestDropTarget) {
          const latestDoc = editor.getJSON();
          const res = moveBlockIdsInTree(latestDoc, sourceIds, latestDropTarget);
          if (res.changed) {
            editor.commands.setContent(res.doc, { emitUpdate: false });
            void onPersistDoc?.(res.doc, { atomic: true });
            if (inMultiSel && res.movedIds.length > 0) {
              setSelectedIds(res.movedIds);
              setSelectionAnchorIdx(res.movedIds[0]);
              selectionFocusIdRef.current = res.movedIds[res.movedIds.length - 1];
            }
          }
        }
        return;
      }

      // Quick click (distance < 5px) on ⋮⋮ handle
      if (ev.shiftKey && selectionAnchorRef.current !== null) {
        const docJson = editor.getJSON();
        const visibleIds = getSelectableOrderedBlockIds(docJson);
        const anchorId =
          typeof selectionAnchorRef.current === "string" &&
          visibleIds.includes(selectionAnchorRef.current)
            ? selectionAnchorRef.current
            : typeof selectionAnchorRef.current === "number"
              ? curBlocks[selectionAnchorRef.current]?.attrs?.id || bid
              : selectedIdsRef.current.find((id) => visibleIds.includes(id)) || bid;
        const result = computeShiftClickSelection({
          docJson,
          visibleIds,
          hasBlockSelection: true,
          activeBlockId: anchorId,
          anchorId,
          clickedBlockId: bid,
        });
        if (result && result.selectedIds.length > 0) {
          setSelectedIds(result.selectedIds);
          setSelectionAnchorIdx(result.anchorId);
          selectionFocusIdRef.current = result.focusId;
          closeMenu();
          return;
        }
      }

      if (ev.ctrlKey || ev.metaKey) {
        const docJson = editor.getJSON();
        setSelectedIds((prev) => {
          const nextRaw = prev.includes(bid)
            ? prev.filter((x) => x !== bid)
            : [...prev, bid];
          return normalizeFlexibleBlockSelection(docJson, nextRaw);
        });
        setSelectionAnchorIdx(bid);
        selectionFocusIdRef.current = bid;
        closeMenu();
        return;
      }

      // Normal click: select block (preserving multi-selection if already selected) & open Block Action Popup
      editor.commands.blur();
      if (menuStateRef.current?.blockId === bid) {
        closeMenu();
        setSelectedIds([]);
        setSelectionAnchorIdx(null);
        selectionFocusIdRef.current = null;
      } else {
        const docJson = editor.getJSON();
        const { byId } = buildBlockTreeIndex(docJson);
        const curEntry = byId.get(bid);
        const curSelNow = selectedIdsRef.current;
        const alreadyCovered =
          curSelNow.includes(bid) ||
          Boolean(curEntry?.ancestorIds?.some((a) => curSelNow.includes(a)));
        if (!alreadyCovered) {
          setSelectedIds([bid]);
          setSelectionAnchorIdx(bid);
          selectionFocusIdRef.current = bid;
        }
        openBlockMenuAt(bid, idx, btnRect.left, btnRect.bottom + 6);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  async function moveBlocksToPage(targetIndices, targetPageId) {
    if (!user?.id || !targetPageId || targetPageId === documentId) return;
    const db = getLocalDb();
    if (!db) return;

    const json = editor.getJSON();
    const top = [...(json.content || [])];
    const movingNodes = targetIndices.map((i) => top[i]).filter(Boolean);
    const movingIds = movingNodes.map((n) => n.attrs?.id).filter(Boolean);
    if (!movingNodes.length) return;

    const nextSourceDoc = {
      type: "doc",
      content: removeBlocksAtIndices(top, targetIndices),
    };

    const targetDocRec = await db.pageDocuments.get(targetPageId);
    const targetContent = Array.isArray(targetDocRec?.contentJson?.content)
      ? [...targetDocRec.contentJson.content]
      : [];
    const nextTargetDoc = {
      type: "doc",
      content: [...targetContent, ...movingNodes],
    };

    await db.pageDocuments.put({
      ...(targetDocRec || {
        id: targetPageId,
        pageId: targetPageId,
        userId: user.id,
      }),
      contentJson: nextTargetDoc,
      searchText: extractPlainTextFromDoc(nextTargetDoc),
      updatedAt: new Date().toISOString(),
    });
    const movingSubDoc = { type: "doc", content: movingNodes };
    const movingBlockSet = collectAllBlockIdsFromDoc(movingSubDoc);
    const movingPopupIdSet = new Set(collectAllPopupIdsFromDoc(movingSubDoc));
    const pops = await db.popupDocuments
      .where("[userId+sourceDocumentId]")
      .equals([user.id, documentId])
      .toArray();
    for (const p of pops) {
      if (movingBlockSet.has(p.sourceBlockId) || movingPopupIdSet.has(p.id)) {
        movingPopupIdSet.add(p.id);
        const movedPop = {
          ...p,
          sourceDocumentId: targetPageId,
          localRevision: (p.localRevision || 0) + 1,
          updatedAt: new Date().toISOString(),
        };
        await db.popupDocuments.put(movedPop);
        await syncEngine.enqueueOp(user.id, {
          entityType: "popup_document",
          entityId: movedPop.id,
          opType: "upsert_popup",
          baseVersion: p.serverVersion ?? 1,
          baseDoc: p.contentJson || null,
          baseMeta: { title: p.title || "" },
          localRevision: movedPop.localRevision,
          payload: movedPop,
        });
      }
    }

    editor.commands.setContent(nextSourceDoc, { emitUpdate: false });
    await onPersistDoc?.(nextSourceDoc, {
      atomic: true,
      skipRescuePopupIds: Array.from(movingPopupIdSet),
    });

    await syncEngine.enqueueOp(user.id, {
      entityType: "move_blocks",
      entityId: documentId,
      opType: "move_blocks",
      payload: {
        sourcePageId: documentId,
        targetPageId,
        blockIds: movingIds,
        sourceDocJson: nextSourceDoc,
        targetDocJson: nextTargetDoc,
      },
    });

    closeMenu();
    setSelectedIds([]);
  }

  function updateBlockAttrs(targetIds, patch) {
    if (!editor) return;
    const ids = Array.isArray(targetIds) ? targetIds : [targetIds];
    if (!ids.length) return;
    const json = editor.getJSON();
    const { doc: nextDoc, changed } = applyBlockAttrsToIds(json, ids, patch);
    if (!changed) return;
    editor.commands.setContent(nextDoc, { emitUpdate: false });
    setBlocks(nextDoc.content || []);
    setMenuRefreshTick((tick) => tick + 1);
    onPersistDoc?.(nextDoc);
  }

  const activeIdx =
    menuState !== null
      ? Math.max(
          0,
          blocks.findIndex((b) => b.attrs?.id === menuState.blockId),
        )
      : hoveredIdx !== null && hoveredIdx < blocks.length
        ? hoveredIdx
        : Math.min(focusedIdx, Math.max(0, blocks.length - 1));

  const activeBlock = blocks[activeIdx] || null;
  const activeBid = activeBlock?.attrs?.id || null;
  const activePopups = activeBid ? popupsMap[activeBid] || [] : [];

  // Desktop + and ⋮⋮ gutter handle ONLY appears when hovering a block/gutter (parent or child), dragging, or menu is open
  const desktopGutterIdx =
    menuState !== null
      ? blocks.findIndex((b) => b.attrs?.id === menuState.blockId)
      : dragState !== null
        ? (dragState.sourceIndices[0] ?? -1)
        : hoveredIdx !== null && hoveredIdx < blocks.length
          ? hoveredIdx
          : -1;
  const desktopGutterIsChild =
    menuState === null && dragState === null && Boolean(hoveredChild?.id);
  const desktopGutterBlock = desktopGutterIsChild
    ? { attrs: { id: hoveredChild.id } }
    : desktopGutterIdx >= 0
      ? blocks[desktopGutterIdx] || null
      : null;
  const desktopGutterBid = desktopGutterIsChild
    ? hoveredChild.id
    : desktopGutterBlock?.attrs?.id || null;
  const desktopGutterTop = desktopGutterIsChild
    ? hoveredChild.top
    : desktopGutterIdx >= 0
      ? (blockOffsets[desktopGutterIdx]?.top ?? 0)
      : 0;

  function renderBlockMenuPortal() {
    if (!menuState || typeof document === "undefined") return null;
    const docJson = editor.getJSON();
    const { byId } = buildBlockTreeIndex(docJson);
    const treeEntry = byId.get(menuState.blockId) || null;
    const idx = blocks.findIndex((b) => b.attrs?.id === menuState.blockId);
    const block = treeEntry?.node || (idx !== -1 ? blocks[idx] : null);
    if (!block) return null;

    const bid = block.attrs?.id;
    const attachedPopups = popupsMap[bid] || [];
    const isSelected = selectedIds.includes(bid);

    const menuBlockIds =
      selectedIds.length > 0 &&
      (selectedIds.includes(bid) ||
        Boolean(treeEntry?.ancestorIds?.some((a) => selectedIds.includes(a))))
        ? selectedIds
        : [bid];
    const {
      direction: dir,
      alignment: align,
      blockColor: activeBlockColor,
    } = getSelectionDirAlignState(docJson, menuBlockIds);
    const menuIndices =
      menuBlockIds
        .map((id) => blocks.findIndex((b) => b.attrs?.id === id))
        .filter((i) => i !== -1)
        .sort((a, b) => a - b);
    const isTopLevelBlock = idx !== -1;

    const q = menuQuery.trim().toLowerCase();
    const matches = (keywords) =>
      !q || keywords.toLowerCase().includes(q);

    const showPopupAction = matches(
      `${t.editor.addPopup} ${t.editor.openPopup} popup شرح منبثق`,
    );
    const showDelete = matches(`${t.editor.deleteBlock} delete حذف مسح del`);
    const showDuplicate = matches(`${t.editor.duplicateBlock} duplicate تكرار`);
    const showCopy = matches(`${t.common.copy} copy نسخ`);
    const showCut = matches(`cut قص`);
    const showPaste = matches(`${t.contextMenu.paste} paste لصق`);
    const showSelect = matches(`${t.editor.selectBlock} select تحديد`);
    const showMoveUp =
      menuBlockIds.length > 0 &&
      matches(`${t.editor.moveUp} move up أعلى تحريك`);
    const showMoveDown =
      menuBlockIds.length > 0 &&
      matches(`${t.editor.moveDown} move down أسفل تحريك`);
    const showCopyLink = matches(`${t.editor.copyBlockLink} link رابط نسخ`);
    const showMoveTo =
      isTopLevelBlock &&
      menuIndices.length > 0 &&
      matches(`${t.editor.moveBlockTo} move to page نقل صفحة`);
    const showTurnInto =
      menuBlockIds.length > 0 &&
      matches(
        `${t.editor.turnInto} turn into تحويل p h1 h2 h3 toggle list todo quote callout code كود عنوان قائمة اقتباس تنبيه`,
      );
    const showDirAlign = matches(
      `rtl ltr direction alignment اتجاه محاذاة يمين يسار وسط`,
    );
    const showColor = matches(`${t.editor.color} color background لون خلفية`);

    const { left, top } = clampMenuPosition({
      x: menuState.x,
      y: menuState.y,
      menuWidth: 268,
      menuHeight: 460,
      viewportWidth: typeof window !== "undefined" ? window.innerWidth : 1280,
      viewportHeight: typeof window !== "undefined" ? window.innerHeight : 800,
      padding: 12,
    });

    return createPortal(
      <div
        className="fixed inset-0 z-[185]"
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.target === e.currentTarget) {
            closeMenu();
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (e.target === e.currentTarget) {
            closeMenu();
          }
        }}
      >
        <div
          role="dialog"
          aria-label="Block actions"
          style={{ left: `${left}px`, top: `${top}px` }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="nosha-block-menu-popup fixed w-[268px] max-h-[min(520px,calc(100vh-24px))] flex flex-col rounded-[10px] bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-popover)] border border-[var(--border)] overflow-hidden text-[13px]"
        >
          {/* Top Search + Close Header */}
          <div className="flex items-center gap-1.5 px-2.5 py-2 border-b border-[var(--border)] shrink-0">
            <Search className="h-3.5 w-3.5 text-[var(--text-subtle)] shrink-0" />
            <input
              type="text"
              autoFocus
              value={menuQuery}
              onChange={(e) => setMenuQuery(e.target.value)}
              placeholder={t.editor.searchActions}
              className="flex-1 min-w-0 bg-transparent text-[13px] outline-none placeholder:text-[var(--text-subtle)]"
            />
            <button
              type="button"
              onClick={closeMenu}
              aria-label={t.common.close}
              title={t.common.close}
              className="h-6 w-6 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Scrollable Actions List */}
          <div className="overflow-y-auto p-1 space-y-0.5">
            {menuBlockIds.length > 1 && (
              <div className="px-2 py-1 text-[11px] font-medium text-[var(--accent)] bg-[var(--accent-soft)]/60 rounded-[5px] mb-1">
                {menuBlockIds.length} {t.editor.multiSelected}
              </div>
            )}
            {showPopupAction && (
              <button
                type="button"
                onClick={() => addOrOpenExplanationPopup(block)}
                className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer text-[var(--accent)] font-medium"
              >
                <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {attachedPopups.length > 0
                    ? t.editor.openPopup
                    : t.editor.addPopup}
                </span>
              </button>
            )}

            {(showDelete || showDuplicate || showCopy || showCut || showPaste) && (
              <div className="border-t border-[var(--border)] my-1 pt-1 space-y-0.5">
                {showDelete && (
                  <button
                    type="button"
                    onClick={() => void deleteBlockIds(menuBlockIds)}
                    className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                      <span>{t.editor.deleteBlock}</span>
                    </span>
                    <kbd className="text-[10px] opacity-70 font-sans">Del</kbd>
                  </button>
                )}

                {showDuplicate && (
                  <button
                    type="button"
                    onClick={() => void duplicateBlockIds(menuBlockIds)}
                    className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Copy className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                      <span>{t.editor.duplicateBlock}</span>
                    </span>
                    <kbd className="text-[10px] text-[var(--text-subtle)] font-sans">
                      Ctrl+D
                    </kbd>
                  </button>
                )}

                {showCopy && (
                  <button
                    type="button"
                    onClick={() => void copyOrCutBlockIds("copy", menuBlockIds)}
                    className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Copy className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                      <span>{t.common.copy}</span>
                    </span>
                    <kbd className="text-[10px] text-[var(--text-subtle)] font-sans">
                      Ctrl+C
                    </kbd>
                  </button>
                )}

                {showCut && (
                  <button
                    type="button"
                    onClick={() => void copyOrCutBlockIds("cut", menuBlockIds)}
                    className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Scissors className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                      <span>Cut</span>
                    </span>
                    <kbd className="text-[10px] text-[var(--text-subtle)] font-sans">
                      Ctrl+X
                    </kbd>
                  </button>
                )}

                {showPaste && (
                  <button
                    type="button"
                    onClick={async () => {
                      closeMenu();
                      const pastedBlocks = await pasteSelectedBlocks();
                      if (!pastedBlocks) {
                        try {
                          const txt = await navigator.clipboard?.readText?.();
                          if (txt) {
                            const parentNode = editor?.state?.selection?.$from?.parent;
                            const parentAttrs = parentNode?.attrs || {};
                            const resolved = resolveExternalPasteContent({
                              plain: txt,
                              direction: parentAttrs.direction || "rtl",
                              alignment: parentAttrs.alignment || "right",
                              isInsideNonEmptyTextblock: Boolean(
                                parentNode?.isTextblock && parentNode?.content?.size > 0,
                              ),
                            });
                            editor
                              .chain()
                              .focus()
                              .insertContent(resolved?.content || txt)
                              .run();
                          }
                        } catch {
                          // ignore if clipboard permission blocked
                        }
                      }
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <ClipboardPaste className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                      <span>{t.contextMenu.paste}</span>
                    </span>
                    <kbd className="text-[10px] text-[var(--text-subtle)] font-sans">
                      Ctrl+V
                    </kbd>
                  </button>
                )}
              </div>
            )}

            {(showSelect ||
              showMoveUp ||
              showMoveDown ||
              showCopyLink ||
              showMoveTo) && (
              <div className="border-t border-[var(--border)] my-1 pt-1 space-y-0.5">
                {showSelect && (
                  <button
                    type="button"
                    onClick={() => {
                      const latestDoc = editor.getJSON();
                      setSelectedIds((prev) => {
                        const nextRaw = prev.includes(bid)
                          ? prev.filter((x) => x !== bid)
                          : [...prev, bid];
                        return normalizeFlexibleBlockSelection(latestDoc, nextRaw);
                      });
                      setSelectionAnchorIdx(bid);
                      closeMenu();
                    }}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <CheckSquare className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>
                      {isSelected ? t.common.cancel : t.editor.selectBlock}
                    </span>
                  </button>
                )}

                {showMoveUp && (
                  <button
                    type="button"
                    onClick={() => {
                      void moveBlockIdsDirection(menuBlockIds, -1, selectedIds.length > 0);
                      closeMenu();
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <ArrowUp className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                      <span>{t.editor.moveUp}</span>
                    </span>
                    <kbd className="text-[10px] text-[var(--text-subtle)] font-sans">
                      Ctrl+⇧+↑
                    </kbd>
                  </button>
                )}

                {showMoveDown && (
                  <button
                    type="button"
                    onClick={() => {
                      void moveBlockIdsDirection(menuBlockIds, 1, selectedIds.length > 0);
                      closeMenu();
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <ArrowDown className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                      <span>{t.editor.moveDown}</span>
                    </span>
                    <kbd className="text-[10px] text-[var(--text-subtle)] font-sans">
                      Ctrl+⇧+↓
                    </kbd>
                  </button>
                )}

                {showCopyLink && (
                  <button
                    type="button"
                    onClick={async () => {
                      const url = `${window.location.origin}/page/${documentId}#block-${bid}`;
                      await navigator.clipboard?.writeText(url).catch(() => {});
                      setCopyToast(true);
                      setTimeout(() => setCopyToast(false), 1400);
                      closeMenu();
                    }}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Link2 className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                    <span>{t.editor.copyBlockLink}</span>
                  </button>
                )}

                {showCopyLink && !parentPopupId && (
                  <button
                    type="button"
                    onClick={() => {
                      window.dispatchEvent(
                        new CustomEvent("nosha:open-share-block", {
                          detail: { pageId: documentId, blockId: bid },
                        }),
                      );
                      closeMenu();
                    }}
                    className="w-full flex items-center gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Share2 className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                    <span>مشاركة هذا الجزء كملف مستقل</span>
                  </button>
                )}

                {showMoveTo && (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        const db = getLocalDb();
                        if (db && user?.id) {
                          const all = await db.pages
                            .where("userId")
                            .equals(user.id)
                            .toArray();
                          setMoveTargets(
                            all.filter((p) => !p.deletedAt && p.id !== documentId),
                          );
                        }
                        setShowMoveFor(showMoveFor === idx ? null : idx);
                      }}
                      className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      <span>{t.editor.moveBlockTo}</span>
                      <ChevronRight className="h-3.5 w-3.5 text-[var(--text-subtle)] rtl:rotate-180" />
                    </button>

                    {showMoveFor === idx && (
                      <div className="max-h-32 overflow-y-auto border-t border-[var(--border)] pt-1 space-y-0.5">
                        {moveTargets.map((mp) => (
                          <button
                            key={mp.id}
                            type="button"
                            onClick={() => moveBlocksToPage(menuIndices, mp.id)}
                            className="w-full text-start px-2 py-1 rounded-[5px] hover:bg-[var(--surface-hover)] truncate cursor-pointer text-xs"
                          >
                            → {mp.title || t.page.untitled}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {showTurnInto && (
              <div className="border-t border-[var(--border)] my-1 pt-1 px-2 py-1 space-y-1">
                <div className="text-[11px] font-medium text-[var(--text-subtle)]">
                  {t.editor.turnInto}
                </div>
                <div className="flex flex-wrap gap-1">
                  {[
                    {
                      label: "P",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "paragraph",
                          {},
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "H1",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "heading",
                          { level: 1 },
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "H2",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "heading",
                          { level: 2 },
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "H3",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "heading",
                          { level: 3 },
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "• List",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "bulletList",
                          {},
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "1. List",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "orderedList",
                          {},
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "To-do",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "taskList",
                          {},
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "Toggle",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "toggle",
                          {},
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "Toggle H3",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "toggleHeading",
                          { level: 3 },
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "Quote",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "blockquote",
                          {},
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "Callout",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "callout",
                          { icon: "💡", tone: "neutral" },
                          selectedIds.length > 0,
                        ),
                    },
                    {
                      label: "Code",
                      fn: () =>
                        turnBlocksInto(
                          menuBlockIds,
                          "codeBlock",
                          {},
                          selectedIds.length > 0,
                        ),
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={item.fn}
                      className="px-1.5 py-0.5 rounded-[4px] border border-[var(--border)] text-[11px] hover:bg-[var(--surface-hover)] cursor-pointer"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {showDirAlign && (
              <div className="border-t border-[var(--border)] my-1 pt-1 px-2 py-1 space-y-1.5">
                <div dir="ltr" className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    title={t.editor.directionLtr}
                    aria-label={t.editor.directionLtr}
                    aria-pressed={dir === "ltr"}
                    onClick={() =>
                      updateBlockAttrs(menuBlockIds, {
                        direction: "ltr",
                        manualDir: true,
                      })
                    }
                    className={`flex items-center justify-center gap-1 rounded-[4px] py-1 text-[11px] cursor-pointer transition-colors ${
                      dir === "ltr"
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
                    aria-pressed={dir === "rtl"}
                    onClick={() =>
                      updateBlockAttrs(menuBlockIds, {
                        direction: "rtl",
                        manualDir: true,
                      })
                    }
                    className={`flex items-center justify-center gap-1 rounded-[4px] py-1 text-[11px] cursor-pointer transition-colors ${
                      dir === "rtl"
                        ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold ring-1 ring-[var(--accent)]/35"
                        : "hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    <ArrowLeft className="h-3 w-3" />
                    <span>RTL</span>
                  </button>
                </div>
                <div dir="ltr" className="grid grid-cols-4 gap-1">
                  {[
                    { key: "left", Icon: AlignLeft, title: t.editor.alignLeft },
                    { key: "center", Icon: AlignCenter, title: t.editor.alignCenter },
                    { key: "right", Icon: AlignRight, title: t.editor.alignRight },
                    {
                      key: "justify",
                      Icon: AlignJustify,
                      title: t.editor.alignJustify,
                    },
                  ].map(({ key, Icon, title }) => (
                    <button
                      key={key}
                      type="button"
                      title={title}
                      aria-label={title}
                      aria-pressed={align === key}
                      onClick={() =>
                        updateBlockAttrs(menuBlockIds, {
                          alignment: key,
                          manualDir: true,
                        })
                      }
                      className={`flex items-center justify-center rounded-[4px] py-1 cursor-pointer transition-colors ${
                        align === key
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

            {showColor && (
              <div className="border-t border-[var(--border)] my-1 pt-1 px-2 py-1">
                <div className="text-[11px] font-medium text-[var(--text-subtle)] mb-1">
                  {t.editor.color}
                </div>
                <div className="flex gap-1.5">
                  {Object.keys(BLOCK_COLOR_MAP).map((ck) => {
                    const isActiveColor =
                      (ck === "default" && activeBlockColor === null) ||
                      activeBlockColor === ck;
                    return (
                      <button
                        key={ck}
                        type="button"
                        aria-pressed={isActiveColor}
                        onClick={() => {
                          updateBlockAttrs(menuBlockIds, {
                            blockColor: ck === "default" ? null : ck,
                            blockBg: ck === "default" ? null : ck,
                          });
                          closeMenu();
                        }}
                        className={`h-4 w-4 rounded-full border cursor-pointer transition-transform ${
                          isActiveColor
                            ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/40 scale-110"
                            : "border-[var(--border-strong)]"
                        } ${BLOCK_BG_MAP[ck] || ""}`}
                        title={ck}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return (
    <div ref={containerRef} className="no-print">
      {/* Attribute-level selection styles immune to ProseMirror Placeholder / class reconciliation */}
      {selectedIds.length > 0 && (
        <style>
          {selectedIds
            .map((id) => {
              const safe = String(id).replace(/["\\]/g, "\\$&");
              return [
                `.nosha-prosemirror [data-block-id="${safe}"]:not(hr) { background-color: var(--nosha-select-bg) !important; border-radius: 4px; }`,
                `.nosha-prosemirror hr[data-block-id="${safe}"] { padding-block: 6px; background-color: var(--nosha-select-bg) !important; background-image: linear-gradient(var(--border), var(--border)); background-size: 100% 1px; background-position: center; background-repeat: no-repeat; background-clip: border-box; border-radius: 4px; }`,
                `.nosha-prosemirror .nosha-code-block[data-block-id="${safe}"], .nosha-prosemirror [data-type="callout"][data-block-id="${safe}"] { position: relative; }`,
                `.nosha-prosemirror .nosha-code-block[data-block-id="${safe}"]::after, .nosha-prosemirror [data-type="callout"][data-block-id="${safe}"]::after { content: ""; position: absolute; inset: 0; border-radius: inherit; background-color: var(--nosha-select-bg); pointer-events: none; z-index: 15; }`,
              ].join("\n");
            })
            .join("\n")}
        </style>
      )}
      {hoveredIndicatorBlockId && (
        <style>
          {`.nosha-prosemirror [data-block-id="${String(hoveredIndicatorBlockId).replace(/["\\]/g, "\\$&")}"] { outline: 1px solid var(--border-strong); outline-offset: 2px; border-radius: 5px; transition: outline-color 120ms ease; }`}
        </style>
      )}
      {dragState?.isInsideContainer && dragState?.targetBlockId && (
        <style>
          {`.nosha-prosemirror [data-block-id="${String(dragState.targetBlockId).replace(/["\\]/g, "\\$&")}"] { outline: 2px dashed var(--accent); outline-offset: 2px; border-radius: 6px; background-color: var(--accent-soft); }`}
        </style>
      )}
      {/* Top-layer Block Action Popup Portal (always renders above Explanation Popups) */}
      {renderBlockMenuPortal()}

      {/* Subtle Copy Feedback Pill */}
      {copyToast &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed bottom-5 start-1/2 -translate-x-1/2 z-[185] rounded-[6px] bg-[var(--text)] text-[var(--bg)] px-3 py-1.5 text-xs font-medium shadow-md pointer-events-none">
            {t.common.copied}
          </div>,
          document.body,
        )}

      {/* Notion Rubber-Band Marquee Selection Box */}
      {marquee &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            style={{
              left: `${marquee.left}px`,
              top: `${marquee.top}px`,
              width: `${marquee.width}px`,
              height: `${marquee.height}px`,
            }}
            className="fixed pointer-events-none z-[172] rounded-[3px] border border-[var(--accent)]/60 bg-[var(--accent)]/12"
          />,
          document.body,
        )}

      {/* Notion 3px Blue Horizontal Drop Indicator Line (indented to target tree depth!) */}
      {dragState && dragState.lineTop !== null && (
        <div
          style={{
            top: `${dragState.lineTop}px`,
            insetInlineStart: `${dragState.indentPx || 0}px`,
            insetInlineEnd: 0,
          }}
          className="pointer-events-none absolute z-40 flex items-center"
        >
          <span className="h-2 w-2 rounded-full bg-[var(--accent)] -ms-1 shrink-0" />
          <div className="h-[3px] flex-1 bg-[var(--accent)] rounded-full" />
        </div>
      )}

      {/* Floating Drag Ghost Pill */}
      {dragState &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            style={{
              left: `${dragState.clientX + 14}px`,
              top: `${dragState.clientY + 12}px`,
            }}
            className="fixed pointer-events-none z-[185] max-w-[240px] truncate rounded-[6px] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text)] shadow-[var(--shadow-popover)]"
          >
            {dragState.label}
          </div>,
          document.body,
        )}

      {/* Desktop Notion Gutter Handle (+ and ⋮⋮) — ONLY visible when hovering the block or its gutter */}
      {desktopGutterBlock && desktopGutterBid && (
        <div
          style={{ top: `${desktopGutterTop + 2}px` }}
          className="nosha-gutter-handle hidden sm:flex absolute -start-11 z-30 items-center gap-0.5 transition-[top] duration-75"
        >
          <button
            type="button"
            onClick={() => {
              onOpenSlash?.(desktopGutterBid);
            }}
            aria-label={t.common.add}
            title="/ commands"
            className="h-6 w-5 flex items-center justify-center rounded-[4px] text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              if (didDragRef.current) {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
            onPointerDown={(e) => {
              handleGripPointerDown(e, desktopGutterBlock, desktopGutterIdx);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const docJson = editor.getJSON();
              const { byId } = buildBlockTreeIndex(docJson);
              const entry = byId.get(desktopGutterBid);
              const curSel = selectedIdsRef.current;
              const alreadyCovered =
                curSel.includes(desktopGutterBid) ||
                Boolean(entry?.ancestorIds?.some((a) => curSel.includes(a)));
              if (!alreadyCovered) {
                setSelectedIds([desktopGutterBid]);
                setSelectionAnchorIdx(desktopGutterBid);
              }
              openBlockMenuAt(
                desktopGutterBid,
                desktopGutterIdx,
                e.clientX,
                e.clientY,
              );
            }}
            aria-label="Drag to move or click to open block menu"
            title="Drag to move · Click or right-click for menu"
            className="h-6 w-5 flex items-center justify-center rounded-[4px] text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-grab active:cursor-grabbing touch-none"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Persistent `i` indicators at the end of the first line of ANY block (top-level or nested) with Explanation Popups */}
      {popupIndicators.map((ind) => {
        const isOriginHighlighted = highlightedOriginBlockId === ind.blockId;
        return (
          <button
            key={`pop-ind-${ind.blockId}`}
            type="button"
            data-popup-trigger-block-id={ind.blockId}
            style={{ top: `${ind.top}px` }}
            onPointerEnter={() => setHoveredIndicatorBlockId(ind.blockId)}
            onPointerLeave={() =>
              setHoveredIndicatorBlockId((cur) =>
                cur === ind.blockId ? null : cur,
              )
            }
            onClick={(e) => {
              e.stopPropagation();
              setHoveredIndicatorBlockId(null);
              void addOrOpenExplanationPopup(ind.blockId);
            }}
            title={t.editor.openPopup}
            aria-label={t.editor.openPopup}
            className={`inline-flex absolute -end-7 z-20 items-center justify-center gap-0.5 min-w-[22px] h-[22px] rounded-full px-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-all ${
              isOriginHighlighted
                ? "ring-1 ring-[var(--border-strong)] bg-[var(--surface-hover)] text-[var(--text)] scale-110"
                : ""
            }`}
          >
            <Info className="h-3.5 w-3.5 shrink-0" />
            {ind.count > 1 && <span className="font-medium">{ind.count}</span>}
          </button>
        );
      })}

      {/* Mobile compact active-block action bar */}
      {activeBlock && activeBid && (
        <div className="sm:hidden mb-2 flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                onOpenSlash?.(activeBid);
              }}
              className="h-7 px-2 inline-flex items-center gap-1 rounded-[5px] border border-[var(--border)] bg-[var(--surface)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>/</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                setSelectedIds([activeBid]);
                setSelectionAnchorIdx(activeIdx);
                openBlockMenuAt(activeBid, activeIdx, rect.left, rect.bottom + 6);
              }}
              className="h-7 px-2 inline-flex items-center gap-1 rounded-[5px] border border-[var(--border)] bg-[var(--surface)]"
            >
              <GripVertical className="h-3.5 w-3.5" />
            </button>
          </div>

          {activePopups.length > 0 && (
            <button
              type="button"
              onClick={() => void addOrOpenExplanationPopup(activeBid)}
              title={t.editor.openPopup}
              className="h-7 px-2 inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] font-medium"
            >
              <Info className="h-3.5 w-3.5" />
              {activePopups.length > 1 && <span>{activePopups.length}</span>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
