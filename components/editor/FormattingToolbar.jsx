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

const TEXT_COLORS = [
  { key: null, label: "Default", hex: "inherit" },
  { key: "#787774", label: "Gray", hex: "#787774" },
  { key: "#2383e2", label: "Blue", hex: "#2383e2" },
  { key: "#448361", label: "Green", hex: "#448361" },
  { key: "#d9730d", label: "Orange", hex: "#d9730d" },
  { key: "#d44c47", label: "Red", hex: "#d44c47" },
  { key: "#9065b0", label: "Purple", hex: "#9065b0" },
];

const HIGHLIGHT_COLORS = [
  { key: null, label: "None" },
  { key: "rgba(251, 243, 219, 0.9)", label: "Yellow" },
  { key: "rgba(231, 243, 248, 0.9)", label: "Blue" },
  { key: "rgba(237, 243, 236, 0.9)", label: "Green" },
  { key: "rgba(253, 235, 236, 0.9)", label: "Pink" },
  { key: "rgba(244, 240, 247, 0.9)", label: "Purple" },
];

export function updateCurrentBlockAttr(editor, patch) {
  if (!editor) return;
  const { state, view } = editor;
  const { $from } = state.selection;
  for (let depth = $from.depth; depth >= 1; depth--) {
    const node = $from.node(depth);
    if (
      node.attrs &&
      ("direction" in node.attrs ||
        "alignment" in node.attrs ||
        "id" in node.attrs)
    ) {
      const pos = $from.before(depth);
      const tr = state.tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        ...patch,
      });
      view.dispatch(tr);
      return;
    }
  }
}

export function getCurrentBlockAttrs(editor) {
  if (!editor) return { direction: "rtl", alignment: "right" };
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth >= 1; depth--) {
    const node = $from.node(depth);
    if (
      node.attrs &&
      ("direction" in node.attrs || "alignment" in node.attrs)
    ) {
      return {
        direction: node.attrs.direction || "rtl",
        alignment: node.attrs.alignment || "right",
      };
    }
  }
  return { direction: "rtl", alignment: "right" };
}

export default function FormattingToolbar({ editor }) {
  const { t } = useApp();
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
          <div className="absolute top-9 end-0 z-50 w-48 rounded-[8px] bg-[var(--surface)] p-2.5 shadow-[var(--shadow-popover)] space-y-2 text-xs">
            <div className="font-medium text-[var(--text-muted)]">
              {t.editor.textColor}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {TEXT_COLORS.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => {
                    if (c.key) editor.chain().focus().setColor(c.key).run();
                    else editor.chain().focus().unsetColor().run();
                    setColorMenu(false);
                  }}
                  className="h-6 w-6 rounded-[4px] border border-[var(--border)] flex items-center justify-center cursor-pointer font-semibold hover:bg-[var(--surface-hover)]"
                  style={{ color: c.hex }}
                  title={c.label}
                >
                  A
                </button>
              ))}
            </div>
            <div className="font-medium text-[var(--text-muted)] pt-1">
              {t.editor.highlightColor}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {HIGHLIGHT_COLORS.map((h) => (
                <button
                  key={h.label}
                  type="button"
                  onClick={() => {
                    if (h.key)
                      editor
                        .chain()
                        .focus()
                        .toggleHighlight({ color: h.key })
                        .run();
                    else editor.chain().focus().unsetHighlight().run();
                    setColorMenu(false);
                  }}
                  className="h-6 w-6 rounded-[4px] border border-[var(--border)] flex items-center justify-center cursor-pointer"
                  style={{ backgroundColor: h.key || "transparent" }}
                  title={h.label}
                >
                  {!h.key && <Highlighter className="h-3 w-3" />}
                </button>
              ))}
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
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => updateCurrentBlockAttr(editor, { direction: "rtl" })}
                className={`flex items-center justify-center gap-1 rounded-[4px] py-1 cursor-pointer ${
                  direction === "rtl"
                    ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                    : "hover:bg-[var(--surface-hover)]"
                }`}
              >
                <ArrowLeft className="h-3 w-3" />
                <span>RTL</span>
              </button>
              <button
                type="button"
                onClick={() => updateCurrentBlockAttr(editor, { direction: "ltr" })}
                className={`flex items-center justify-center gap-1 rounded-[4px] py-1 cursor-pointer ${
                  direction === "ltr"
                    ? "bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                    : "hover:bg-[var(--surface-hover)]"
                }`}
              >
                <ArrowRight className="h-3 w-3" />
                <span>LTR</span>
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1 border-t border-[var(--border)] pt-1.5">
              {[
                { key: "right", Icon: AlignRight, title: t.editor.alignRight },
                { key: "center", Icon: AlignCenter, title: t.editor.alignCenter },
                { key: "left", Icon: AlignLeft, title: t.editor.alignLeft },
                { key: "justify", Icon: AlignJustify, title: t.editor.alignJustify },
              ].map(({ key, Icon, title }) => (
                <button
                  key={key}
                  type="button"
                  title={title}
                  onClick={() => updateCurrentBlockAttr(editor, { alignment: key })}
                  className={`flex items-center justify-center rounded-[4px] py-1 cursor-pointer ${
                    alignment === key
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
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
