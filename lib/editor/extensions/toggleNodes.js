import { Node, mergeAttributes, textblockTypeInputRule } from "@tiptap/core";
import { ReactNodeViewRenderer, NodeViewWrapper, NodeViewContent } from "@tiptap/react";
import ListItem from "@tiptap/extension-list-item";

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
  const isHeading = node.type.name === "toggleHeading";
  const level = Math.min(6, Math.max(1, Number(node.attrs.level || 3)));
  const toggleLevel = isHeading ? String(level) : "0";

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
      data-toggle-open={isOpen ? "true" : "false"}
      data-toggle-level={toggleLevel}
      className="my-1.5"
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
              isOpen ? "rotate-0" : "-rotate-90 rtl:rotate-90"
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
    return [{ tag: "details" }];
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
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { isOpen: true, ...attrs },
            content: [
              { type: "toggleSummary", content: [] },
              { type: "paragraph", content: [] },
            ],
          }),
    };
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
        (level = 2) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { level, isOpen: true },
            content: [
              { type: "toggleSummary", content: [] },
              { type: "paragraph", content: [] },
            ],
          }),
    };
  },

  addInputRules() {
    return [1, 2, 3, 4, 5, 6].flatMap((level) => [
      textblockTypeInputRule({
        find: new RegExp(`^>${"#".repeat(level)}\\s$`),
        type: this.type,
        getAttributes: { level, isOpen: true },
      }),
      textblockTypeInputRule({
        find: new RegExp(`^${"#".repeat(level)}\\s>\\s$`),
        type: this.type,
        getAttributes: { level, isOpen: true },
      }),
    ]);
  },
});
