import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

export const ALL_BLOCK_NODE_TYPES = [
  "paragraph",
  "heading",
  "toggle",
  "toggleHeading",
  "bulletList",
  "orderedList",
  "listItem",
  "taskList",
  "taskItem",
  "blockquote",
  "callout",
  "horizontalRule",
  "codeBlock",
  "mathBlock",
  "columns",
  "table",
  "imageBlock",
  "fileBlock",
  "videoBlock",
  "audioBlock",
  "bookmarkBlock",
  "embedBlock",
  "tableOfContents",
  "breadcrumbBlock",
  "linkToPage",
  "inlineDatabase",
  "templateButton",
  "unsupportedBlock",
];

const NON_CODE_TYPES = ALL_BLOCK_NODE_TYPES.filter((t) => t !== "codeBlock");

export const BLOCK_COLOR_MAP = {
  default: "",
  gray: "text-stone-500 dark:text-stone-400",
  blue: "text-blue-600 dark:text-blue-400",
  green: "text-emerald-600 dark:text-emerald-400",
  amber: "text-amber-600 dark:text-amber-400",
  red: "text-rose-600 dark:text-rose-400",
  purple: "text-purple-600 dark:text-purple-400",
};

export const BLOCK_BG_MAP = {
  default: "",
  gray: "bg-stone-100/80 dark:bg-stone-800/60",
  blue: "bg-blue-50/90 dark:bg-blue-950/40",
  green: "bg-emerald-50/90 dark:bg-emerald-950/40",
  amber: "bg-amber-50/90 dark:bg-amber-950/40",
  red: "bg-rose-50/90 dark:bg-rose-950/40",
  purple: "bg-purple-50/90 dark:bg-purple-950/40",
};

function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `blk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Adds stable UUID `id`, independent manual `direction` (rtl|ltr),
 * physical `alignment` (right|left|center|justify), colors, and `popupIds`.
 * Also guarantees every block node has a unique UUID via appendTransaction.
 */
export const BlockAttributesExtension = Extension.create({
  name: "blockAttributes",

  addGlobalAttributes() {
    return [
      {
        types: NON_CODE_TYPES,
        attributes: {
          id: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-block-id") || null,
            renderHTML: (attrs) =>
              attrs.id
                ? { "data-block-id": attrs.id, id: `block-${attrs.id}` }
                : {},
          },
          direction: {
            default: "rtl",
            parseHTML: (el) =>
              el.getAttribute("dir") === "ltr" ? "ltr" : "rtl",
            renderHTML: (attrs) => ({
              dir: attrs.direction === "ltr" ? "ltr" : "rtl",
            }),
          },
          alignment: {
            default: "right",
            parseHTML: (el) => {
              const a = el.getAttribute("data-align");
              return ["right", "left", "center", "justify"].includes(a)
                ? a
                : "right";
            },
            renderHTML: (attrs) => ({
              "data-align": ["right", "left", "center", "justify"].includes(
                attrs.alignment,
              )
                ? attrs.alignment
                : "right",
            }),
          },
          indent: {
            default: 0,
            parseHTML: (el) => {
              const raw = Number(el.getAttribute("data-indent") || 0);
              return Number.isFinite(raw) ? Math.max(0, Math.min(6, Math.trunc(raw))) : 0;
            },
            renderHTML: (attrs) => {
              const level = Number(attrs.indent || 0);
              return level > 0
                ? { "data-indent": String(Math.min(6, Math.trunc(level))) }
                : {};
            },
          },
          blockColor: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-block-color") || null,
            renderHTML: (attrs) =>
              attrs.blockColor
                ? {
                    "data-block-color": attrs.blockColor,
                    class: BLOCK_COLOR_MAP[attrs.blockColor] || "",
                  }
                : {},
          },
          blockBg: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-block-bg") || null,
            renderHTML: (attrs) =>
              attrs.blockBg
                ? {
                    "data-block-bg": attrs.blockBg,
                    class: `${BLOCK_BG_MAP[attrs.blockBg] || ""} rounded px-1.5 py-0.5`,
                  }
                : {},
          },
          popupIds: {
            default: [],
            parseHTML: (el) => {
              const raw = el.getAttribute("data-popup-ids");
              if (!raw) return [];
              try {
                const parsed = JSON.parse(raw);
                return Array.isArray(parsed) ? parsed : [];
              } catch {
                return [];
              }
            },
            renderHTML: (attrs) =>
              Array.isArray(attrs.popupIds) && attrs.popupIds.length > 0
                ? { "data-popup-ids": JSON.stringify(attrs.popupIds) }
                : {},
          },
        },
      },
      {
        // Argon #2: Code Block defaults strictly to direction = "ltr" and alignment = "left"
        types: ["codeBlock"],
        attributes: {
          id: {
            default: null,
            parseHTML: (el) => el.getAttribute("data-block-id") || null,
            renderHTML: (attrs) =>
              attrs.id
                ? { "data-block-id": attrs.id, id: `block-${attrs.id}` }
                : {},
          },
          direction: {
            default: "ltr",
            parseHTML: (el) =>
              el.getAttribute("dir") === "rtl" ? "rtl" : "ltr",
            renderHTML: (attrs) => ({
              dir: attrs.direction === "rtl" ? "rtl" : "ltr",
            }),
          },
          alignment: {
            default: "left",
            parseHTML: (el) => {
              const a = el.getAttribute("data-align");
              return ["right", "left", "center", "justify"].includes(a)
                ? a
                : "left";
            },
            renderHTML: (attrs) => ({
              "data-align": ["right", "left", "center", "justify"].includes(
                attrs.alignment,
              )
                ? attrs.alignment
                : "left",
            }),
          },
          manualDir: {
            default: false,
            parseHTML: (el) => el.getAttribute("data-manual-dir") === "true",
            renderHTML: (attrs) =>
              attrs.manualDir ? { "data-manual-dir": "true" } : {},
          },
          indent: {
            default: 0,
            parseHTML: (el) => {
              const raw = Number(el.getAttribute("data-indent") || 0);
              return Number.isFinite(raw) ? Math.max(0, Math.min(6, Math.trunc(raw))) : 0;
            },
            renderHTML: (attrs) => {
              const level = Number(attrs.indent || 0);
              return level > 0
                ? { "data-indent": String(Math.min(6, Math.trunc(level))) }
                : {};
            },
          },
          popupIds: {
            default: [],
          },
        },
      },
    ];
  },

  onCreate() {
    if (!this.editor?.state?.doc) return;
    const typeSet = new Set(ALL_BLOCK_NODE_TYPES);
    const seen = new Set();
    let tr = this.editor.state.tr;
    let modified = false;

    this.editor.state.doc.descendants((node, pos) => {
      if (!typeSet.has(node.type.name)) return;
      const currentId = node.attrs?.id;
      if (!currentId || seen.has(currentId)) {
        const nextId = makeId();
        seen.add(nextId);
        tr = tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          id: nextId,
        });
        modified = true;
      } else {
        seen.add(currentId);
      }
    });

    if (modified) {
      this.editor.view.dispatch(tr);
    }
  },

  addProseMirrorPlugins() {
    const typeSet = new Set(ALL_BLOCK_NODE_TYPES);
    return [
      new Plugin({
        key: new PluginKey("noshaUniqueBlockIds"),
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          const seen = new Set();
          let tr = newState.tr;
          let modified = false;

          newState.doc.descendants((node, pos) => {
            if (!typeSet.has(node.type.name)) return;
            const currentId = node.attrs?.id;
            const isDuplicate = Boolean(currentId && seen.has(currentId));
            if (!currentId || isDuplicate) {
              const nextId = makeId();
              seen.add(nextId);
              tr = tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                id: nextId,
                // When ProseMirror splits a block (duplicating its id), NEVER copy popupIds onto the new split sibling
                ...(isDuplicate ? { popupIds: [] } : {}),
              });
              modified = true;
            } else {
              seen.add(currentId);
            }
          });

          return modified ? tr : null;
        },
      }),
    ];
  },
});
