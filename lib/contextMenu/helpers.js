/**
 * Pure helpers for Nosha's custom context menu:
 * - Adaptive action specs per element type (page, subpage, block, database)
 * - Viewport-aware menu positioning fallback
 * - Lossless Tiptap JSON block type conversion
 */

import { convertBlockNodeLosslessly } from "@/lib/editor/treeDragAndTurnInto.js";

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
  { id: "callout", type: "callout", attrs: { icon: "💡", tone: "neutral" }, labelKey: "callout" },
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
 * Converts a single Tiptap block JSON node into another block type while preserving
 * its id, direction, alignment, popupIds, inline formatting, and children cleanly.
 */
export function convertBlockNodeType(node, targetType, extraAttrs = {}) {
  if (!node || !targetType) return node;
  const converted = convertBlockNodeLosslessly(node, targetType, extraAttrs);
  const first = converted[0] || node;
  // Preserve backward compatibility for single-node callers expecting list wrapper to carry id
  if (
    (targetType === "bulletList" ||
      targetType === "orderedList" ||
      targetType === "taskList") &&
    node.attrs?.id &&
    first.attrs
  ) {
    const nextContent = Array.isArray(first.content)
      ? first.content.map((item, idx) =>
          idx === 0 && item?.attrs?.id === node.attrs.id
            ? {
                ...item,
                attrs: {
                  ...item.attrs,
                  id:
                    typeof crypto !== "undefined" && crypto.randomUUID
                      ? crypto.randomUUID()
                      : `li-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                },
              }
            : item,
        )
      : first.content;
    return {
      ...first,
      attrs: {
        ...first.attrs,
        id: node.attrs.id,
      },
      content: nextContent,
    };
  }
  return first;
}
