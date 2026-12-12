import { Node, mergeAttributes } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { ReactNodeViewRenderer, NodeViewWrapper, NodeViewContent } from "@tiptap/react";
import ListItem from "@tiptap/extension-list-item";
import { BLOCK_BG_MAP, BLOCK_COLOR_MAP } from "@/lib/editor/extensions/blockAttrs.js";
import {
  createToggleInputRule,
  NoshaBlockquote,
} from "@/lib/editor/markdownShortcuts.js";

export { NoshaBlockquote };

function insertToggleAtSelection(state, dispatch, nodeType, attrs = {}) {
  const summaryType = state.schema.nodes.toggleSummary;
  const paragraphType = state.schema.nodes.paragraph;
  if (!summaryType) return false;

  const { $from } = state.selection;
  const baseDir = $from.parent.attrs?.direction || "rtl";
  const baseAlign = $from.parent.attrs?.alignment || "right";
  const toggleId =
    attrs.id ??
    (typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : null);

  const children = [summaryType.create()];
  if (paragraphType) {
    children.push(
      paragraphType.create({
        id: null,
        direction: baseDir,
        alignment: baseAlign,
      }),
    );
  }

  const newToggle = nodeType.create(
    {
      id: toggleId,
      isOpen: false,
      direction: baseDir,
      alignment: baseAlign,
      ...attrs,
    },
    children,
  );

  const isEmptyParagraph =
    $from.parent.type.name === "paragraph" &&
    $from.parent.content.size === 0 &&
    $from.depth >= 1;

  if (isEmptyParagraph) {
    const parentDepth = $from.depth - 1;
    const parent = $from.node(parentDepth);
    const idx = $from.index(parentDepth);
    if (parent.canReplace(idx, idx + 1, Fragment.from(newToggle))) {
      if (!dispatch) return true;
      const paraStart = $from.before($from.depth);
      const paraEnd = $from.after($from.depth);
      const tr = state.tr.replaceWith(paraStart, paraEnd, newToggle);
      tr.setSelection(TextSelection.create(tr.doc, paraStart + 2)).scrollIntoView();
      dispatch(tr);
      return true;
    }
  }

  let startDepth = $from.depth;
  if (
    $from.parent.type.name === "toggleSummary" &&
    $from.depth >= 2 &&
    !$from.node($from.depth - 1).attrs?.isOpen
  ) {
    startDepth = $from.depth - 1;
  }

  for (let d = startDepth; d >= 1; d--) {
    const parent = $from.node(d - 1);
    const idx = $from.index(d - 1);
    if (parent.canReplace(idx + 1, idx + 1, Fragment.from(newToggle))) {
      if (!dispatch) return true;
      const insertPos = $from.after(d);
      const tr = state.tr.insert(insertPos, newToggle);
      tr.setSelection(TextSelection.create(tr.doc, insertPos + 2)).scrollIntoView();
      dispatch(tr);
      return true;
    }
  }

  return false;
}

/**
 * Extended ListItem allowing codeBlock, blockquote, nested lists, and toggles inside list items
 * (Argon #7 for fixtures/cloudinary.md).
 */
export const ExtendedListItem = ListItem.extend({
  content: "block+",
});

export const ToggleSummary = Node.create({
  name: "toggleSummary",
  content: "inline*",
  defining: true,
  selectable: false,
  parseHTML() {
    return [{ tag: "summary" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["summary", mergeAttributes(HTMLAttributes), 0];
  },
});

function ToggleNodeView({ node, updateAttributes }) {
  const isOpen = Boolean(node.attrs.isOpen);
  const isRtl = (node.attrs.direction || "rtl") !== "ltr";
  const isHeading = node.type.name === "toggleHeading";
  const level = Math.min(6, Math.max(1, Number(node.attrs.level || 3)));
  const toggleLevel = isHeading ? String(level) : "0";
  const colorClass = node.attrs.blockColor ? BLOCK_COLOR_MAP[node.attrs.blockColor] || "" : "";
  const bgClass = node.attrs.blockBg
    ? `${BLOCK_BG_MAP[node.attrs.blockBg] || ""} rounded px-1.5 py-0.5`
    : "";

  const buttonTopOffset = isHeading
    ? {
        1: "mt-[7px]",
        2: "mt-[4px]",
        3: "mt-[2px]",
        4: "mt-[1px]",
        5: "mt-[1px]",
        6: "mt-[1px]",
      }[level]
    : "mt-[1px]";

  return (
    <NodeViewWrapper
      as="div"
      data-block-id={node.attrs.id || undefined}
      id={node.attrs.id ? `block-${node.attrs.id}` : undefined}
      dir={node.attrs.direction || "rtl"}
      data-align={node.attrs.alignment || "right"}
      data-indent={node.attrs.indent > 0 ? String(node.attrs.indent) : undefined}
      data-toggle-open={isOpen ? "true" : "false"}
      data-toggle-level={toggleLevel}
      className={`my-1.5 ${colorClass} ${bgClass}`.trim()}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          contentEditable={false}
          aria-expanded={isOpen}
          aria-label={isOpen ? "Collapse toggle" : "Expand toggle"}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            updateAttributes({ isOpen: !isOpen });
          }}
          className={`${buttonTopOffset} flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] hover:bg-[var(--surface-hover)] text-[var(--text)]/80 cursor-pointer select-none transition-colors`}
        >
          <svg
            viewBox="0 0 100 100"
            aria-hidden="true"
            className={`h-[10px] w-[10px] fill-current transition-transform duration-150 ease-out ${
              isOpen ? "rotate-0" : isRtl ? "rotate-90" : "-rotate-90"
            }`}
          >
            <polygon points="12,24 88,24 50,82" />
          </svg>
        </button>
        <div
          className={`flex-1 min-w-0 nosha-toggle-body ${
            isOpen ? "nosha-toggle-open" : "nosha-toggle-closed"
          }`}
        >
          <NodeViewContent className="nosha-toggle-content" />
        </div>
      </div>
    </NodeViewWrapper>
  );
}

export const ToggleNode = Node.create({
  name: "toggle",
  group: "block",
  content: "toggleSummary block*",
  defining: true,

  addAttributes() {
    return {
      isOpen: {
        default: false,
        parseHTML: (el) => el.hasAttribute("open") || el.getAttribute("data-open") === "true",
        renderHTML: (attrs) => (attrs.isOpen ? { "data-open": "true" } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="toggle"]' }, { tag: "details" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "toggle" }, HTMLAttributes), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleNodeView);
  },

  addCommands() {
    return {
      setToggle:
        (attrs = {}) =>
        ({ state, dispatch }) =>
          insertToggleAtSelection(state, dispatch, this.type, {
            isOpen: false,
            ...attrs,
          }),
    };
  },

  addInputRules() {
    return [
      createToggleInputRule({
        find: /^\s*>\s$/,
        type: this.type,
        getExtraAttrs: () => ({ isOpen: false }),
      }),
    ];
  },
});

export const ToggleHeadingNode = Node.create({
  name: "toggleHeading",
  group: "block",
  content: "toggleSummary block*",
  defining: true,

  addAttributes() {
    return {
      level: {
        default: 2,
        parseHTML: (el) => Number(el.getAttribute("data-level") || 2),
        renderHTML: (attrs) => ({ "data-level": attrs.level || 2 }),
      },
      isOpen: {
        default: false,
        parseHTML: (el) => el.hasAttribute("open") || el.getAttribute("data-open") === "true",
        renderHTML: (attrs) => (attrs.isOpen ? { "data-open": "true" } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="toggle-heading"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes({ "data-type": "toggle-heading" }, HTMLAttributes),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleNodeView);
  },

  addCommands() {
    return {
      setToggleHeading:
        (level = 2, attrs = {}) =>
        ({ state, dispatch }) =>
          insertToggleAtSelection(state, dispatch, this.type, {
            level,
            isOpen: false,
            ...attrs,
          }),
    };
  },

  addInputRules() {
    return [1, 2, 3, 4, 5, 6].flatMap((level) => [
      createToggleInputRule({
        find: new RegExp(`^>${"#".repeat(level)}\\s$`),
        type: this.type,
        getExtraAttrs: () => ({ level, isOpen: false }),
      }),
      createToggleInputRule({
        find: new RegExp(`^${"#".repeat(level)}\\s>\\s$`),
        type: this.type,
        getExtraAttrs: () => ({ level, isOpen: false }),
      }),
    ]);
  },
});
