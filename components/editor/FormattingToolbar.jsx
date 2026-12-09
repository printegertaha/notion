"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ArrowRight,
  Bold,
  ChevronDown,
  Code,
  Highlighter,
  Italic,
  Link2,
  Palette,
  Sigma,
  Strikethrough,
  Underline,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import {
  applyEditorHighlight,
  applyEditorTextColor,
  NOSHA_COLOR_PALETTE,
  unsetEditorHighlight,
  unsetEditorTextColor,
} from "@/lib/editor/textColors.js";

const TEXT_COLORS = [
  {
    id: "default",
    key: null,
    labelEn: "Default",
    labelAr: "افتراضي",
    shortcut: "Alt+X",
    hex: "inherit",
  },
  ...NOSHA_COLOR_PALETTE.map((c) => ({
    id: c.id,
    key: c.textColor,
    labelEn: c.labelEn,
    labelAr: c.labelAr,
    shortcut: `Alt+${c.key.toUpperCase()}`,
    hex: c.textColor,
  })),
];

const HIGHLIGHT_COLORS = [
  {
    id: "none",
    key: null,
    labelEn: "None",
    labelAr: "بدون خلفية",
    shortcut: "Ctrl+Alt+X",
  },
  ...NOSHA_COLOR_PALETTE.map((c) => ({
    id: c.id,
    key: c.bgColor,
    labelEn: c.labelEn,
    labelAr: c.labelAr,
    shortcut: `Ctrl+Alt+${c.key.toUpperCase()}`,
  })),
];

const LIST_ITEM_NAMES = new Set(["listItem", "taskItem"]);
const LIST_WRAPPER_NAMES = new Set(["bulletList", "orderedList", "taskList"]);

function collectSelectionTargetPositions(state) {
  const { doc, selection } = state;
  const { from, to } = selection;
  const targets = new Map(); // pos -> node
  const listWrapperPositions = new Set();

  const registerFromResolved = ($pos) => {
    for (let depth = $pos.depth; depth >= 1; depth--) {
      const node = $pos.node(depth);
      const name = node.type.name;

      if (name === "toggleSummary" && depth >= 2) {
        const parentNode = $pos.node(depth - 1);
        if (
          parentNode.type.name === "toggle" ||
          parentNode.type.name === "toggleHeading"
        ) {
          targets.set($pos.before(depth - 1), parentNode);
          return;
        }
      }

      if (
        node.attrs &&
        ("direction" in node.attrs ||
          "alignment" in node.attrs ||
          "id" in node.attrs)
      ) {
        targets.set($pos.before(depth), node);

        // If this is the primary paragraph inside a listItem / taskItem, also update the enclosing item
        // (and track its list wrapper so padding/marker direction syncs when all items agree)
        if (
          name === "paragraph" &&
          depth >= 2 &&
          LIST_ITEM_NAMES.has($pos.node(depth - 1).type.name) &&
          $pos.index(depth - 1) === 0
        ) {
          const itemDepth = depth - 1;
          targets.set($pos.before(itemDepth), $pos.node(itemDepth));
          if (
            itemDepth >= 2 &&
            LIST_WRAPPER_NAMES.has($pos.node(itemDepth - 1).type.name)
          ) {
            listWrapperPositions.add($pos.before(itemDepth - 1));
          }
        }
        return;
      }
    }
  };

  if (from === to) {
    registerFromResolved(selection.$from);
  } else {
    doc.nodesBetween(from, to, (node, pos) => {
      if (node.isTextblock) {
        const insidePos = Math.min(doc.content.size, pos + 1);
        registerFromResolved(doc.resolve(insidePos));
        return false;
      }
      return undefined;
    });
    if (targets.size === 0) {
      registerFromResolved(selection.$from);
    }
  }

  return { targets, listWrapperPositions };
}

export function updateCurrentBlockAttr(editor, patch) {
  if (!editor || !patch) return;
  const { state, view } = editor;
  const { targets, listWrapperPositions } = collectSelectionTargetPositions(state);
  if (targets.size === 0) return;

  let tr = state.tr;
  for (const [pos, node] of targets.entries()) {
    const nextAttrs = {
      ...node.attrs,
      ...patch,
      ...(node.type.name === "codeBlock" &&
      ("direction" in patch || "alignment" in patch || patch.manualDir)
        ? { manualDir: true }
        : {}),
    };
    tr = tr.setNodeMarkup(pos, undefined, nextAttrs);
  }

  // Sync enclosing ul/ol/taskList wrapper if all its direct items now share uniform direction/alignment
  for (const listPos of listWrapperPositions) {
    const listNode = tr.doc.nodeAt(listPos);
    if (!listNode || !LIST_WRAPPER_NAMES.has(listNode.type.name)) continue;
    const itemDirs = new Set();
    const itemAligns = new Set();
    listNode.forEach((child) => {
      if (LIST_ITEM_NAMES.has(child.type.name)) {
        itemDirs.add(child.attrs?.direction || "rtl");
        itemAligns.add(child.attrs?.alignment || "right");
      }
    });
    const wrapperPatch = {};
    if ("direction" in patch && itemDirs.size === 1) {
      wrapperPatch.direction = [...itemDirs][0];
    }
    if ("alignment" in patch && itemAligns.size === 1) {
      wrapperPatch.alignment = [...itemAligns][0];
    }
    if (Object.keys(wrapperPatch).length > 0) {
      tr = tr.setNodeMarkup(listPos, undefined, {
        ...listNode.attrs,
        ...wrapperPatch,
      });
    }
  }

  view.dispatch(tr);
}

export function getCurrentBlockAttrs(editor) {
  if (!editor) return { direction: "rtl", alignment: "right" };
  const { targets } = collectSelectionTargetPositions(editor.state);
  if (targets.size === 0) return { direction: "rtl", alignment: "right" };

  const dirs = new Set();
  const aligns = new Set();
  for (const node of targets.values()) {
    if (LIST_ITEM_NAMES.has(node.type.name)) continue;
    if (node.type.name === "codeBlock") {
      const manual = Boolean(node.attrs?.manualDir);
      dirs.add(manual ? node.attrs?.direction || "ltr" : "ltr");
      aligns.add(manual ? node.attrs?.alignment || "left" : "left");
    } else if (node.attrs && ("direction" in node.attrs || "alignment" in node.attrs)) {
      dirs.add(node.attrs.direction || "rtl");
      aligns.add(node.attrs.alignment || "right");
    }
  }

  if (dirs.size === 0 && aligns.size === 0) {
    return { direction: "rtl", alignment: "right" };
  }

  return {
    direction: dirs.size === 1 ? [...dirs][0] : "mixed",
    alignment: aligns.size === 1 ? [...aligns][0] : "mixed",
  };
}

export default function FormattingToolbar({ editor }) {
  const { t, lang } = useApp();
  const isAr = lang === "ar";
  const [coords, setCoords] = useState(null);
  const [colorMenu, setColorMenu] = useState(false);
  const [dirMenu, setDirMenu] = useState(false);

  const updatePosition = useCallback(() => {
    if (!editor || editor.isDestroyed || !editor.isEditable) {
      setCoords(null);
      return;
    }
    const { selection } = editor.state;
    if (selection.empty) {
      setCoords(null);
      setColorMenu(false);
      setDirMenu(false);
      return;
    }

    const domSelection = window.getSelection();
    if (!domSelection || domSelection.rangeCount === 0) {
      setCoords(null);
      return;
    }
    const range = domSelection.getRangeAt(0);
    let editorDom = null;
    try {
      editorDom = editor.view?.dom || null;
    } catch {
      editorDom = null;
    }
    if (!editorDom || !editorDom.contains(range.commonAncestorContainer)) {
      setCoords(null);
      return;
    }

    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      setCoords(null);
      return;
    }

    const toolbarWidth = 360;
    const margin = 12;
    const rawCenter = rect.left + rect.width / 2;
    const clampedLeft = Math.max(
      margin + toolbarWidth / 2,
      Math.min(window.innerWidth - margin - toolbarWidth / 2, rawCenter),
    );
    const placeBelow = rect.top < 56;
    const top = placeBelow ? rect.bottom + 8 : rect.top - 42;

    setCoords({ top, left: clampedLeft });
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const onSelectionChange = () => updatePosition();
    const onBlur = () => {
      setTimeout(() => {
        if (!editor.isFocused) {
          setCoords(null);
          setColorMenu(false);
          setDirMenu(false);
        }
      }, 150);
    };

    editor.on("selectionUpdate", onSelectionChange);
    editor.on("transaction", onSelectionChange);
    editor.on("blur", onBlur);
    window.addEventListener("resize", onSelectionChange);
    window.addEventListener("scroll", onSelectionChange, true);

    return () => {
      editor.off("selectionUpdate", onSelectionChange);
      editor.off("transaction", onSelectionChange);
      editor.off("blur", onBlur);
      window.removeEventListener("resize", onSelectionChange);
      window.removeEventListener("scroll", onSelectionChange, true);
    };
  }, [editor, updatePosition]);

  if (!editor || !coords) return null;

  const { direction, alignment } = getCurrentBlockAttrs(editor);

  function addLink() {
    const prev = editor.getAttributes("link").href || "";
    const url = window.prompt("URL (https://...)", prev);
    if (url === null) return;
    if (!url.trim()) {
      editor.chain().focus().unsetLink().run();
      return;
    }
    if (/^https?:\/\/|^mailto:|^\/(page|database)\//i.test(url.trim())) {
      editor.chain().focus().setLink({ href: url.trim() }).run();
    }
  }

  function insertInlineMath() {
    const latex = window.prompt("LaTeX", "x^2 + y^2");
    if (!latex) return;
    editor
      .chain()
      .focus()
      .insertContent({ type: "inlineMath", attrs: { latex } })
      .run();
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      data-nosha-floating-ui="true"
      style={{
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        transform: "translateX(-50%)",
      }}
      onMouseDown={(e) => e.preventDefault()}
      className="no-print fixed z-[175] h-[34px] flex items-center gap-0.5 rounded-[6px] bg-[var(--surface)] px-1 shadow-[var(--shadow-popover)] text-[var(--text)]"
    >
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleBold().run()}
        aria-pressed={editor.isActive("bold")}
        title={t.editor.bold}
        className={`h-[26px] w-[26px] flex items-center justify-center rounded-[4px] cursor-pointer ${
          editor.isActive("bold")
            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
            : "hover:bg-[var(--surface-hover)]"
        }`}
      >
        <Bold className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleItalic().run()}
        aria-pressed={editor.isActive("italic")}
        title={t.editor.italic}
        className={`h-[26px] w-[26px] flex items-center justify-center rounded-[4px] cursor-pointer ${
          editor.isActive("italic")
            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
            : "hover:bg-[var(--surface-hover)]"
        }`}
      >
        <Italic className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleUnderline().run()}
        aria-pressed={editor.isActive("underline")}
        title={t.editor.underline}
        className={`h-[26px] w-[26px] flex items-center justify-center rounded-[4px] cursor-pointer ${
          editor.isActive("underline")
            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
            : "hover:bg-[var(--surface-hover)]"
        }`}
      >
        <Underline className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleStrike().run()}
        aria-pressed={editor.isActive("strike")}
        title={t.editor.strike}
        className={`h-[26px] w-[26px] flex items-center justify-center rounded-[4px] cursor-pointer ${
          editor.isActive("strike")
            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
            : "hover:bg-[var(--surface-hover)]"
        }`}
      >
        <Strikethrough className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => editor.chain().focus().toggleCode().run()}
        aria-pressed={editor.isActive("code")}
        title={t.editor.inlineCode}
        className={`h-[26px] w-[26px] flex items-center justify-center rounded-[4px] cursor-pointer ${
          editor.isActive("code")
            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
            : "hover:bg-[var(--surface-hover)]"
        }`}
      >
        <Code className="h-3.5 w-3.5" />
      </button>

      <span className="mx-0.5 h-4 w-px bg-[var(--border)]" />

      <button
        type="button"
        onClick={addLink}
        title={t.editor.link}
        className={`h-[26px] w-[26px] flex items-center justify-center rounded-[4px] cursor-pointer ${
          editor.isActive("link")
            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
            : "hover:bg-[var(--surface-hover)]"
        }`}
      >
        <Link2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={insertInlineMath}
        title={t.editor.math}
        className="h-[26px] w-[26px] flex items-center justify-center rounded-[4px] hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <Sigma className="h-3.5 w-3.5" />
      </button>

      {/* Text Color & Highlight */}
      <div className="relative">
        <button
          type="button"
          onClick={() => {
            setDirMenu(false);
            setColorMenu((v) => !v);
          }}
          title={t.editor.color}
          className="h-[26px] px-1 flex items-center gap-0.5 rounded-[4px] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          <Palette className="h-3.5 w-3.5" />
          <ChevronDown className="h-3 w-3 text-[var(--text-subtle)]" />
        </button>
        {colorMenu && (
          <div className="absolute top-9 end-0 z-50 w-56 rounded-[8px] bg-[var(--surface)] p-2.5 shadow-[var(--shadow-popover)] space-y-2 text-xs">
            <div className="font-medium text-[var(--text-muted)]">
              {t.editor.textColor}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {TEXT_COLORS.map((c) => {
                const label = isAr ? c.labelAr : c.labelEn;
                const chipBg =
                  c.id === "white"
                    ? "#27272a"
                    : c.id === "black"
                      ? "#f4f4f5"
                      : undefined;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      if (c.key) applyEditorTextColor(editor, c.key);
                      else unsetEditorTextColor(editor);
                      setColorMenu(false);
                    }}
                    className="h-6 w-6 rounded-[4px] border border-[var(--border)] flex items-center justify-center cursor-pointer font-semibold hover:bg-[var(--surface-hover)]"
                    style={{
                      color: c.hex,
                      ...(chipBg ? { backgroundColor: chipBg } : {}),
                    }}
                    title={`${label} (${c.shortcut})`}
                    aria-label={`${label} (${c.shortcut})`}
                  >
                    A
                  </button>
                );
              })}
            </div>
            <div className="font-medium text-[var(--text-muted)] pt-1">
              {t.editor.highlightColor}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {HIGHLIGHT_COLORS.map((h) => {
                const label = isAr ? h.labelAr : h.labelEn;
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      if (h.key) applyEditorHighlight(editor, h.key);
                      else unsetEditorHighlight(editor);
                      setColorMenu(false);
                    }}
                    className="h-6 w-6 rounded-[4px] border border-[var(--border)] flex items-center justify-center cursor-pointer"
                    style={{ backgroundColor: h.key || "transparent" }}
                    title={`${label} (${h.shortcut})`}
                    aria-label={`${label} (${h.shortcut})`}
                  >
                    {!h.key && <Highlighter className="h-3 w-3" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <span className="mx-0.5 h-4 w-px bg-[var(--border)]" />

      {/* Direction & Physical Alignment */}
      <div className="relative">
        <button
          type="button"
          onClick={() => {
            setColorMenu(false);
            setDirMenu((v) => !v);
          }}
          title={direction === "rtl" ? t.editor.directionRtl : t.editor.directionLtr}
          className="h-[26px] px-1.5 flex items-center gap-0.5 rounded-[4px] hover:bg-[var(--surface-hover)] cursor-pointer text-[11px] font-medium"
        >
          {direction === "rtl" ? (
            <ArrowLeft className="h-3.5 w-3.5" />
          ) : (
            <ArrowRight className="h-3.5 w-3.5" />
          )}
          <ChevronDown className="h-3 w-3 text-[var(--text-subtle)]" />
        </button>
        {dirMenu && (
          <div className="absolute top-9 end-0 z-50 w-44 rounded-[8px] bg-[var(--surface)] p-2 shadow-[var(--shadow-popover)] space-y-2 text-xs">
            <div dir="ltr" className="grid grid-cols-2 gap-1">
              <button
                type="button"
                title={t.editor.directionLtr}
                aria-label={t.editor.directionLtr}
                aria-pressed={direction === "ltr"}
                onClick={() => updateCurrentBlockAttr(editor, { direction: "ltr" })}
                className={`flex items-center justify-center gap-1 rounded-[4px] py-1 cursor-pointer transition-colors ${
                  direction === "ltr"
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
                aria-pressed={direction === "rtl"}
                onClick={() => updateCurrentBlockAttr(editor, { direction: "rtl" })}
                className={`flex items-center justify-center gap-1 rounded-[4px] py-1 cursor-pointer transition-colors ${
                  direction === "rtl"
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
                  aria-pressed={alignment === key}
                  onClick={() => updateCurrentBlockAttr(editor, { alignment: key })}
                  className={`flex items-center justify-center rounded-[4px] py-1 cursor-pointer transition-colors ${
                    alignment === key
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
    </div>,
    document.body,
  );
}
