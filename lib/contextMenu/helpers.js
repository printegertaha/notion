/**
 * Pure helpers for Nosha's custom context menu:
 * - Adaptive action specs per element type (page, subpage, block, database)
 * - Viewport-aware menu positioning fallback
 * - Lossless Tiptap JSON block type conversion
 */

export const CONTEXT_MENU_TYPES = ["page", "subpage", "pages_bulk", "block", "database", "editable"];

export const BLOCK_TURN_INTO_OPTIONS = [
  { id: "paragraph", type: "paragraph", labelKey: "paragraph" },
  { id: "heading1", type: "heading", attrs: { level: 1 }, labelKey: "heading1" },
  { id: "heading2", type: "heading", attrs: { level: 2 }, labelKey: "heading2" },
  { id: "heading3", type: "heading", attrs: { level: 3 }, labelKey: "heading3" },
  { id: "toggle", type: "toggle", attrs: { isOpen: false }, labelKey: "toggle" },
  { id: "toggleHeading3", type: "toggleHeading", attrs: { level: 3, isOpen: false }, labelKey: "toggleHeading3" },
  { id: "bulletList", type: "bulletList", labelKey: "bulletList" },
  { id: "orderedList", type: "orderedList", labelKey: "orderedList" },
  { id: "taskList", type: "taskList", labelKey: "taskList" },
  { id: "blockquote", type: "blockquote", labelKey: "quote" },
  { id: "codeBlock", type: "codeBlock", labelKey: "codeBlock" },
];

/**
 * Returns the ordered action IDs for each Nosha element type.
 * - page: open, rename, pin, duplicate, share, delete
 * - subpage: open, rename, pin, duplicate, move, share, delete
 * - block: copy, cut, duplicate, turnInto, delete
 * - database: open, editProperties, duplicate, delete
 */
export function getContextMenuActions(type) {
  switch (type) {
    case "page":
      return ["open", "rename", "pin", "duplicate", "share", "delete"];
    case "subpage":
      return ["open", "rename", "pin", "duplicate", "move", "share", "delete"];
    case "pages_bulk":
      return ["pin", "duplicate", "move", "share", "delete"];
    case "block":
      return ["copy", "cut", "duplicate", "turnInto", "delete"];
    case "database":
      return ["open", "editProperties", "duplicate", "delete"];
    case "editable":
      return ["paste"];
    default:
      return [];
  }
}

/**
 * Computes exact cursor-anchored coordinates while keeping the menu inside the viewport.
 */
export function clampMenuPosition({
  x,
  y,
  menuWidth = 220,
  menuHeight = 260,
  viewportWidth = 1280,
  viewportHeight = 800,
  padding = 8,
}) {
  const maxX = Math.max(padding, viewportWidth - menuWidth - padding);
  const maxY = Math.max(padding, viewportHeight - menuHeight - padding);
  const left = Math.min(Math.max(padding, x), maxX);
  const top = Math.min(Math.max(padding, y), maxY);
  return { left, top };
}

/**
 * Extracts inline text/hardBreak nodes recursively from any Tiptap block node
 * so converting between lists, quotes, toggles, headings, code blocks, and paragraphs
 * preserves user text cleanly.
 */
function extractInlineContent(node) {
  if (!node) return [];
  if (node.type === "text" || node.type === "hardBreak") {
    return [node];
  }
  if (!Array.isArray(node.content)) return [];

  const result = [];
  for (let i = 0; i < node.content.length; i++) {
    const child = node.content[i];
    if (child.type === "text" || child.type === "hardBreak") {
      result.push(child);
    } else {
      const nested = extractInlineContent(child);
      if (nested.length) {
        if (result.length && result[result.length - 1]?.type !== "hardBreak") {
          result.push({ type: "hardBreak" });
        }
        result.push(...nested);
      }
    }
  }
  return result;
}

function extractPlainText(inlineNodes) {
  return inlineNodes
    .map((n) => (n.type === "text" ? n.text || "" : n.type === "hardBreak" ? "\n" : ""))
    .join("");
}

/**
 * Converts a top-level Tiptap block JSON node into another block type while preserving
 * its id, direction, alignment, and text content.
 */
export function convertBlockNodeType(node, targetType, extraAttrs = {}) {
  if (!node || !targetType) return node;
  const baseAttrs = {
    ...(node.attrs || {}),
    id: node.attrs?.id || crypto.randomUUID(),
    direction: node.attrs?.direction || "rtl",
    alignment: node.attrs?.alignment || "right",
  };
  const inline = extractInlineContent(node);

  if (targetType === "toggle" || targetType === "toggleHeading") {
    return {
      type: targetType,
      attrs: { ...baseAttrs, isOpen: false, ...extraAttrs },
      content: [
        {
          type: "toggleSummary",
          content: inline.filter((c) => c.type === "text" || c.type === "hardBreak"),
        },
        {
          type: "paragraph",
          attrs: {
            id: crypto.randomUUID(),
            direction: baseAttrs.direction,
            alignment: baseAttrs.alignment,
          },
          content: [],
        },
      ],
    };
  }

  if (targetType === "bulletList" || targetType === "orderedList") {
    return {
      type: targetType,
      attrs: { ...baseAttrs, ...extraAttrs },
      content: [
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              attrs: {
                id: crypto.randomUUID(),
                direction: baseAttrs.direction,
                alignment: baseAttrs.alignment,
              },
              content: inline,
            },
          ],
        },
      ],
    };
  }

  if (targetType === "taskList") {
    return {
      type: "taskList",
      attrs: { ...baseAttrs, ...extraAttrs },
      content: [
        {
          type: "taskItem",
          attrs: { checked: false },
          content: [
            {
              type: "paragraph",
              attrs: {
                id: crypto.randomUUID(),
                direction: baseAttrs.direction,
                alignment: baseAttrs.alignment,
              },
              content: inline,
            },
          ],
        },
      ],
    };
  }

  if (targetType === "blockquote") {
    return {
      type: "blockquote",
      attrs: { ...baseAttrs, ...extraAttrs },
      content: [
        {
          type: "paragraph",
          attrs: {
            id: crypto.randomUUID(),
            direction: baseAttrs.direction,
            alignment: baseAttrs.alignment,
          },
          content: inline,
        },
      ],
    };
  }

  if (targetType === "codeBlock") {
    const plain = extractPlainText(inline);
    return {
      type: "codeBlock",
      attrs: {
        ...baseAttrs,
        direction: "ltr",
        alignment: "left",
        manualDir: false,
        language: "plaintext",
        ...extraAttrs,
      },
      content: plain ? [{ type: "text", text: plain }] : [],
    };
  }

  return {
    type: targetType,
    attrs: { ...baseAttrs, ...extraAttrs },
    content: inline,
  };
}
