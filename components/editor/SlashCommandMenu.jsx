"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TextSelection } from "@tiptap/pm/state";
import {
  Bookmark,
  CheckSquare,
  ChevronRight,
  Code2,
  Columns2,
  Database,
  FileText,
  Film,
  Image as ImageIcon,
  List,
  ListOrdered,
  Minus,
  Music,
  Paperclip,
  Quote,
  Sigma,
  Sparkles,
  Table,
  Text,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { createLocalDatabase } from "@/lib/local/actions.js";
import { convertBlockNodeType } from "@/lib/contextMenu/helpers.js";
import { filterSlashCommands, SLASH_CATEGORY_ORDER } from "@/lib/editor/slashCommands.js";

function HeadingGlyph({ level, toggle = false }) {
  return (
    <span
      dir="ltr"
      aria-hidden="true"
      className="inline-flex items-center justify-center w-5 h-5 shrink-0 text-[var(--text-muted)] font-semibold select-none leading-none"
    >
      {toggle && <span className="text-[9px] mr-[1px] opacity-85">▸</span>}
      <span className="text-[13px] tracking-tight">H</span>
      <span className="text-[9px] font-bold translate-y-[2.5px]">{level}</span>
    </span>
  );
}

function CommandIcon({ id }) {
  if (id.startsWith("heading")) {
    const level = Number(id.replace("heading", "")) || 1;
    return <HeadingGlyph level={level} />;
  }
  if (id.startsWith("toggleHeading")) {
    const level = Number(id.replace("toggleHeading", "")) || 1;
    return <HeadingGlyph level={level} toggle />;
  }

  const cls = "h-4 w-4 text-[var(--text-muted)] shrink-0";
  const wrap = (icon) => (
    <span className="inline-flex items-center justify-center w-5 h-5 shrink-0">
      {icon}
    </span>
  );

  if (id === "paragraph") return wrap(<Text className={cls} />);
  if (id === "toggle") return wrap(<ChevronRight className={cls} />);
  if (id === "bulletList") return wrap(<List className={cls} />);
  if (id === "orderedList") return wrap(<ListOrdered className={cls} />);
  if (id === "taskList") return wrap(<CheckSquare className={cls} />);
  if (id === "quote") return wrap(<Quote className={cls} />);
  if (id === "callout") return wrap(<Sparkles className={cls} />);
  if (id === "divider") return wrap(<Minus className={cls} />);
  if (id === "codeBlock") return wrap(<Code2 className={cls} />);
  if (id === "mathBlock") return wrap(<Sigma className={cls} />);
  if (id === "columns") return wrap(<Columns2 className={cls} />);
  if (id === "table") return wrap(<Table className={cls} />);
  if (id === "image") return wrap(<ImageIcon className={cls} />);
  if (id === "file") return wrap(<Paperclip className={cls} />);
  if (id === "video") return wrap(<Film className={cls} />);
  if (id === "audio") return wrap(<Music className={cls} />);
  if (id === "bookmark") return wrap(<Bookmark className={cls} />);
  if (id === "inlineDatabase") return wrap(<Database className={cls} />);
  return wrap(<FileText className={cls} />);
}

function placeCursorInReplacedBlock(tr, blockStart) {
  const found = TextSelection.findFrom(tr.doc.resolve(blockStart), 1);
  if (found) {
    const endPos = found.$from.end();
    tr.setSelection(TextSelection.create(tr.doc, endPos));
  }
}

export default function SlashCommandMenu({
  editor,
  pageId,
  trigger,
  onClose,
  keyHandlerRef,
}) {
  const { user, lang, t } = useApp();
  const [pages, setPages] = useState([]);
  const [selection, setSelection] = useState({ queryKey: "", index: 0 });
  const [coords, setCoords] = useState(null);
  const menuRef = useRef(null);
  const itemRefs = useRef([]);

  const mode = trigger?.mode || "slash";
  const query = trigger?.query || "";
  const queryKey = `${mode}:${trigger?.from ?? ""}:${query}`;
  const activeIndex = selection.queryKey === queryKey ? selection.index : 0;

  const setActiveIndex = useCallback(
    (updater) => {
      setSelection((prev) => {
        const cur = prev.queryKey === queryKey ? prev.index : 0;
        const next = typeof updater === "function" ? updater(cur) : updater;
        return { queryKey, index: next };
      });
    },
    [queryKey],
  );

  useEffect(() => {
    if (!user?.id) return;
    const db = getLocalDb();
    if (!db) return;
    db.pages
      .where("userId")
      .equals(user.id)
      .toArray()
      .then((all) => setPages(all.filter((p) => !p.deletedAt)));
  }, [user?.id]);

  // Anchor menu below the inline `/` or `@` trigger pill (flipping above if near bottom)
  useEffect(() => {
    if (!editor || editor.isDestroyed || trigger?.from == null) return;

    const updatePosition = () => {
      try {
        const view = editor.view;
        if (!view) return;
        const docSize = editor.state.doc.content.size;
        const safePos = Math.min(Math.max(0, trigger.from), docSize);
        const caretRect = view.coordsAtPos(safePos);
        const menuWidth = Math.min(280, window.innerWidth - 24);
        const menuHeight = menuRef.current?.offsetHeight || 320;

        let left = caretRect.left;
        if (lang === "ar") {
          left = caretRect.right - menuWidth;
        }
        left = Math.max(12, Math.min(left, window.innerWidth - menuWidth - 12));

        let top = caretRect.bottom + 8;
        if (top + menuHeight > window.innerHeight - 12 && caretRect.top - menuHeight - 8 > 12) {
          top = caretRect.top - menuHeight - 8;
        }
        top = Math.max(12, Math.min(top, window.innerHeight - 80));

        setCoords({ left, top });
      } catch {
        // Ignore transient coordinate measurement before mount
      }
    };

    const raf = requestAnimationFrame(updatePosition);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [editor, lang, trigger?.from, trigger?.to, query]);

  // Close reliably when clicking or tapping anywhere outside the menu (capture phase)
  useEffect(() => {
    const onPointerDown = (e) => {
      if (menuRef.current && e.target instanceof Node && !menuRef.current.contains(e.target)) {
        onClose(trigger, { restoreFocus: false });
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [onClose, trigger]);

  const qLower = query.trim().toLowerCase();

  const filteredPages = useMemo(
    () =>
      pages.filter(
        (p) => !qLower || (p.title || t.page.untitled).toLowerCase().includes(qLower),
      ),
    [pages, qLower, t.page.untitled],
  );

  const slashItems = useMemo(
    () =>
      mode === "slash"
        ? filterSlashCommands({
            query,
            blocksDict: t.editor.blocks,
            turnIntoLabel: t.editor.turnInto,
            linkToPageLabel: t.editor.blocks.linkToPage,
            untitledLabel: t.page.untitled,
            pages,
          })
        : [],
    [mode, pages, query, t.editor.blocks, t.editor.turnInto, t.page.untitled],
  );

  const totalItems = mode === "mention" ? filteredPages.length : slashItems.length;
  const safeIdx = totalItems > 0 ? Math.min(activeIndex, totalItems - 1) : 0;

  useEffect(() => {
    itemRefs.current[safeIdx]?.scrollIntoView({ block: "nearest" });
  }, [safeIdx, queryKey]);

  const executeBlockItem = useCallback(
    async (item) => {
      if (!editor || !trigger) return;

      // 1. Delete inline `/query` trigger first
      editor.chain().focus().deleteRange({ from: trigger.from, to: trigger.to }).run();

      // 2. Turn into converts the current block in place (preserving existing text)
      if (item.kind === "turnInto" && item.turnIntoSpec) {
        const { state, view, schema } = editor;
        const { $from } = state.selection;
        if ($from.depth >= 1) {
          const topIdx = $from.index(0);
          const blockNode = state.doc.child(topIdx);
          const blockStart = $from.before(1);
          const blockEnd = blockStart + blockNode.nodeSize;
          const convertedJson = convertBlockNodeType(
            blockNode.toJSON(),
            item.turnIntoSpec.targetType,
            item.turnIntoSpec.extraAttrs,
          );
          const pmNode = schema.nodeFromJSON(convertedJson);
          const tr = state.tr.replaceWith(blockStart, blockEnd, pmNode);
          placeCursorInReplacedBlock(tr, blockStart);
          view.dispatch(tr.scrollIntoView());
          view.focus();
        }
        return;
      }

      if (item.kind === "page") {
        editor
          .chain()
          .focus()
          .insertContent({
            type: "linkToPage",
            attrs: {
              id: crypto.randomUUID(),
              pageId: item.pageId,
              title: item.pageTitle,
            },
          })
          .run();
        return;
      }

      const id = item.id;
      const { state } = editor;
      const { $from } = state.selection;
      const isEmptyParagraph =
        $from.parent.type.name === "paragraph" && $from.parent.content.size === 0;

      if (id === "paragraph") {
        editor.chain().focus().setParagraph().run();
        return;
      }

      if (id.startsWith("heading")) {
        const level = Number(id.replace("heading", "")) || 1;
        if (isEmptyParagraph) {
          editor.chain().focus().setHeading({ level }).run();
        } else {
          editor
            .chain()
            .focus()
            .insertContent({ type: "heading", attrs: { level } })
            .run();
        }
        return;
      }

      if (id === "toggle" || id.startsWith("toggleHeading")) {
        const isHeading = id.startsWith("toggleHeading");
        const level = isHeading ? Number(id.replace("toggleHeading", "")) || 1 : 3;
        const nodeJson = isHeading
          ? {
              type: "toggleHeading",
              attrs: { id: crypto.randomUUID(), level, isOpen: true },
              content: [
                { type: "toggleSummary", content: [] },
                { type: "paragraph", content: [] },
              ],
            }
          : {
              type: "toggle",
              attrs: { id: crypto.randomUUID(), isOpen: true },
              content: [
                { type: "toggleSummary", content: [] },
                { type: "paragraph", content: [] },
              ],
            };

        if (isEmptyParagraph && $from.depth >= 1) {
          const blockStart = $from.before(1);
          const blockNode = state.doc.child($from.index(0));
          const pmNode = editor.schema.nodeFromJSON(nodeJson);
          const tr = state.tr.replaceWith(blockStart, blockStart + blockNode.nodeSize, pmNode);
          const found = TextSelection.findFrom(tr.doc.resolve(blockStart), 1);
          if (found) tr.setSelection(found);
          editor.view.dispatch(tr.scrollIntoView());
          editor.view.focus();
        } else {
          editor.chain().focus().insertContent(nodeJson).run();
        }
        return;
      }

      if (id === "bulletList") {
        editor.chain().focus().toggleBulletList().run();
      } else if (id === "orderedList") {
        editor.chain().focus().toggleOrderedList().run();
      } else if (id === "taskList") {
        editor.chain().focus().toggleTaskList().run();
      } else if (id === "quote") {
        editor.chain().focus().toggleBlockquote().run();
      } else if (id === "callout") {
        editor
          .chain()
          .focus()
          .insertContent({
            type: "callout",
            attrs: {
              id: crypto.randomUUID(),
              icon: "💡",
              tone: "neutral",
              direction: lang === "ar" ? "rtl" : "ltr",
              alignment: lang === "ar" ? "right" : "left",
            },
            content: [
              {
                type: "paragraph",
                attrs: {
                  id: crypto.randomUUID(),
                  direction: lang === "ar" ? "rtl" : "ltr",
                  alignment: lang === "ar" ? "right" : "left",
                },
              },
            ],
          })
          .run();
      } else if (id === "divider") {
        editor.chain().focus().setHorizontalRule().run();
      } else if (id === "codeBlock") {
        editor.chain().focus().setCodeBlock().run();
      } else if (id === "mathBlock") {
        editor
          .chain()
          .focus()
          .insertContent({
            type: "mathBlock",
            attrs: {
              id: crypto.randomUUID(),
              latex: "\\sum_{i=1}^n i = \\frac{n(n+1)}{2}",
            },
          })
          .run();
      } else if (id === "columns") {
        editor
          .chain()
          .focus()
          .insertContent({
            type: "columns",
            attrs: { id: crypto.randomUUID() },
            content: [
              {
                type: "column",
                attrs: { widthPercent: 50 },
                content: [
                  {
                    type: "paragraph",
                    attrs: {
                      id: crypto.randomUUID(),
                      direction: lang === "ar" ? "rtl" : "ltr",
                      alignment: lang === "ar" ? "right" : "left",
                    },
                  },
                ],
              },
              {
                type: "column",
                attrs: { widthPercent: 50 },
                content: [
                  {
                    type: "paragraph",
                    attrs: {
                      id: crypto.randomUUID(),
                      direction: lang === "ar" ? "rtl" : "ltr",
                      alignment: lang === "ar" ? "right" : "left",
                    },
                  },
                ],
              },
            ],
          })
          .run();
      } else if (id === "table") {
        editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
      } else if (id === "image") {
        editor
          .chain()
          .focus()
          .insertContent({ type: "imageBlock", attrs: { id: crypto.randomUUID() } })
          .run();
      } else if (id === "file") {
        editor
          .chain()
          .focus()
          .insertContent({ type: "fileBlock", attrs: { id: crypto.randomUUID(), files: [] } })
          .run();
      } else if (id === "video") {
        editor
          .chain()
          .focus()
          .insertContent({ type: "videoBlock", attrs: { id: crypto.randomUUID() } })
          .run();
      } else if (id === "audio") {
        editor
          .chain()
          .focus()
          .insertContent({ type: "audioBlock", attrs: { id: crypto.randomUUID() } })
          .run();
      } else if (id === "bookmark") {
        editor
          .chain()
          .focus()
          .insertContent({ type: "bookmarkBlock", attrs: { id: crypto.randomUUID() } })
          .run();
      } else if (id === "embed") {
        editor
          .chain()
          .focus()
          .insertContent({ type: "embedBlock", attrs: { id: crypto.randomUUID() } })
          .run();
      } else if (id === "toc") {
        editor
          .chain()
          .focus()
          .insertContent({ type: "tableOfContents", attrs: { id: crypto.randomUUID() } })
          .run();
      } else if (id === "breadcrumb") {
        editor
          .chain()
          .focus()
          .insertContent({ type: "breadcrumbBlock", attrs: { id: crypto.randomUUID() } })
          .run();
      } else if (id === "inlineDatabase") {
        if (!user?.id) return;
        const inlineBlockId = crypto.randomUUID();
        const created = await createLocalDatabase({
          userId: user.id,
          parentPageId: pageId,
          inlineBlockId,
          lang,
        });
        if (created?.database) {
          editor
            .chain()
            .focus()
            .insertContent({
              type: "inlineDatabase",
              attrs: { id: inlineBlockId, databaseId: created.database.id },
            })
            .run();
        }
      } else if (id === "templateButton") {
        editor
          .chain()
          .focus()
          .insertContent({
            type: "templateButton",
            attrs: {
              id: crypto.randomUUID(),
              label: t.editor.blocks.templateButton,
            },
          })
          .run();
      }
    },
    [editor, lang, pageId, t.editor.blocks.templateButton, trigger, user],
  );

  const executeMention = useCallback(
    (p, asLinkToPage = false) => {
      if (!editor || !trigger || !p) return;
      const chain = editor.chain().focus().deleteRange({ from: trigger.from, to: trigger.to });
      if (asLinkToPage) {
        chain
          .insertContent({
            type: "linkToPage",
            attrs: {
              id: crypto.randomUUID(),
              pageId: p.id,
              title: p.title || t.page.untitled,
            },
          })
          .run();
      } else {
        chain
          .insertContent({
            type: "pageMention",
            attrs: { pageId: p.id, title: p.title || t.page.untitled },
          })
          .run();
      }
    },
    [editor, t.page.untitled, trigger],
  );

  const executeSelected = useCallback(async () => {
    if (mode === "mention") {
      const p = filteredPages[safeIdx];
      if (p) executeMention(p, false);
      return;
    }
    const item = slashItems[safeIdx];
    if (item) {
      await executeBlockItem(item);
    }
  }, [executeBlockItem, executeMention, filteredPages, mode, safeIdx, slashItems]);

  // Register keyboard interception for NoshaEditor handleKeyDown
  useEffect(() => {
    if (!keyHandlerRef) return;
    keyHandlerRef.current = (event) => {
      if (event.key === "Escape") {
        onClose(trigger);
        return true;
      }
      if (event.key === "ArrowDown") {
        if (totalItems > 0) setActiveIndex((i) => (i + 1) % totalItems);
        return true;
      }
      if (event.key === "ArrowUp") {
        if (totalItems > 0) setActiveIndex((i) => (i - 1 + totalItems) % totalItems);
        return true;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        void executeSelected();
        return true;
      }
      return false;
    };
    return () => {
      keyHandlerRef.current = null;
    };
  }, [executeSelected, keyHandlerRef, onClose, setActiveIndex, totalItems, trigger]);

  if (!editor || !trigger || typeof document === "undefined") return null;

  const isFiltered = qLower.length > 0;
  const categoriesOrder = SLASH_CATEGORY_ORDER;

  return createPortal(
    <div
      ref={menuRef}
      role="listbox"
      aria-label="Command menu"
      style={
        coords
          ? { left: `${coords.left}px`, top: `${coords.top}px` }
          : { left: "50%", top: "6rem", transform: "translateX(-50%)" }
      }
      className="fixed z-[180] w-[min(280px,calc(100vw-24px))] flex flex-col rounded-[10px] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-popover)] overflow-hidden text-[var(--text)]"
    >
      <div className="relative flex-1 min-h-0">
        <div className="max-h-[300px] overflow-y-auto p-1.5 pb-3 space-y-0.5 text-[13px]">
        {mode === "mention" ? (
          filteredPages.length === 0 ? (
            <div className="px-2.5 py-3 text-xs text-[var(--text-muted)] text-center">
              {t.editor.slashMenu.noResults}
            </div>
          ) : (
            <>
              <div className="px-2 pt-1 pb-1 text-[11px] font-medium text-[var(--text-subtle)]">
                {isFiltered ? t.editor.slashMenu.filteredResults : t.editor.slashMenu.categories.pages}
              </div>
              {filteredPages.map((p, idx) => (
                <div
                  key={p.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  className={`flex items-center justify-between gap-1 rounded-[6px] px-1 ${
                    idx === safeIdx ? "bg-[var(--surface-hover)]" : ""
                  }`}
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => executeMention(p, false)}
                    className="flex-1 flex items-center gap-2 text-start px-1.5 py-1.5 rounded-[6px] cursor-pointer truncate"
                  >
                    <span className="shrink-0 text-sm">{p.icon?.value || "📄"}</span>
                    <span className="truncate">{p.title || t.page.untitled}</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeMention(p, true)}
                    className="text-[11px] text-[var(--accent)] px-1.5 py-0.5 rounded-[4px] hover:bg-[var(--accent-soft)] cursor-pointer shrink-0"
                  >
                    {t.editor.blocks.linkToPage}
                  </button>
                </div>
              ))}
            </>
          )
        ) : slashItems.length === 0 ? (
          <div className="px-2.5 py-3 text-xs text-[var(--text-muted)] text-center">
            {t.editor.slashMenu.noResults}
          </div>
        ) : isFiltered ? (
          <>
            <div className="px-2 pt-1 pb-1 text-[11px] font-medium text-[var(--text-subtle)]">
              {t.editor.slashMenu.filteredResults}
            </div>
            {slashItems.map((item, idx) => (
              <button
                key={item.key}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                aria-selected={idx === safeIdx}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => void executeBlockItem(item)}
                className={`w-full flex items-center justify-between gap-2 text-start rounded-[6px] px-2 py-1.5 cursor-pointer transition-colors ${
                  idx === safeIdx
                    ? "bg-[var(--surface-hover)]"
                    : "hover:bg-[var(--surface-hover)]"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <CommandIcon id={item.id} />
                  <span className="truncate">
                    <span>{item.label}</span>
                    {item.turnIntoSuffix && (
                      <span className="text-[var(--text-subtle)]">
                        {" "}
                        · {item.turnIntoSuffix}
                      </span>
                    )}
                  </span>
                </span>
                {item.shortcut && (
                  <kbd
                    dir="ltr"
                    className="font-sans text-[11px] text-[var(--text-subtle)] shrink-0"
                  >
                    {item.shortcut}
                  </kbd>
                )}
              </button>
            ))}
          </>
        ) : (
          categoriesOrder.map((cat) => {
            const catItems = slashItems
              .map((item, idx) => ({ item, idx }))
              .filter(({ item }) => item.category === cat);
            if (catItems.length === 0) return null;
            return (
              <div key={cat} className="pt-1 first:pt-0">
                <div className="px-2 pt-1 pb-1 text-[11px] font-medium text-[var(--text-subtle)]">
                  {t.editor.slashMenu.categories[cat]}
                </div>
                {catItems.map(({ item, idx }) => (
                  <button
                    key={item.key}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={idx === safeIdx}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => void executeBlockItem(item)}
                    className={`w-full flex items-center justify-between gap-2 text-start rounded-[6px] px-2 py-1.5 cursor-pointer transition-colors ${
                      idx === safeIdx
                        ? "bg-[var(--surface-hover)]"
                        : "hover:bg-[var(--surface-hover)]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <CommandIcon id={item.id} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.shortcut && (
                      <kbd
                        dir="ltr"
                        className="font-sans text-[11px] text-[var(--text-subtle)] shrink-0"
                      >
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                ))}
              </div>
            );
          })
        )}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-[var(--surface)] to-transparent"
        />
      </div>

      <div className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)] p-1">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onClose(trigger, { restoreFocus: true })}
          className="w-full flex items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-[13px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer transition-colors"
        >
          <span>{t.editor.slashMenu.closeMenu}</span>
          <kbd dir="ltr" className="font-sans text-[11px] text-[var(--text-subtle)]">
            esc
          </kbd>
        </button>
      </div>
    </div>,
    document.body,
  );
}
