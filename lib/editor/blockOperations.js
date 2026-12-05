/**
 * Pure top-level block array operations for Notion-style drag reordering,
 * multi-block deletion, and index math.
 */

export function makeEmptyParagraph(direction = "rtl", alignment = "right") {
  const id =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `blk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  return {
    type: "paragraph",
    attrs: { id, direction, alignment },
    content: [],
  };
}

/**
 * Moves one or more blocks (identified by their original indices) to a gap
 * `targetGapIndex` in [0 .. blocks.length], where:
 * - 0 means before blocks[0]
 * - blocks.length means after the last block
 *
 * Returns { content, movedIndices, changed }.
 */
export function moveBlocksToGap(blocks, sourceIndices, targetGapIndex) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return { content: [], movedIndices: [], changed: false };
  }

  const uniqueSorted = [...new Set(sourceIndices)]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < blocks.length)
    .sort((a, b) => a - b);

  if (uniqueSorted.length === 0) {
    return { content: [...blocks], movedIndices: [], changed: false };
  }

  const clampedGap = Math.max(0, Math.min(blocks.length, targetGapIndex));
  const selectedSet = new Set(uniqueSorted);

  // Count how many selected items appear strictly before the target gap
  let removedBeforeGap = 0;
  for (const idx of uniqueSorted) {
    if (idx < clampedGap) removedBeforeGap += 1;
  }

  const moving = uniqueSorted.map((i) => blocks[i]);
  const remaining = blocks.filter((_, i) => !selectedSet.has(i));
  const insertAt = Math.max(0, Math.min(remaining.length, clampedGap - removedBeforeGap));

  const next = [
    ...remaining.slice(0, insertAt),
    ...moving,
    ...remaining.slice(insertAt),
  ];

  // Detect no-op when every block stays in the exact same slot
  let changed = false;
  for (let i = 0; i < blocks.length; i++) {
    if (next[i] !== blocks[i]) {
      changed = true;
      break;
    }
  }

  const movedIndices = moving.map((_, offset) => insertAt + offset);
  return { content: next, movedIndices, changed };
}

/**
 * Removes blocks at `targetIndices` and guarantees at least one empty paragraph remains.
 */
export function removeBlocksAtIndices(blocks, targetIndices) {
  if (!Array.isArray(blocks)) return [makeEmptyParagraph()];
  const toRemove = new Set(targetIndices);
  const remaining = blocks.filter((_, i) => !toRemove.has(i));
  return remaining.length > 0 ? remaining : [makeEmptyParagraph()];
}

/**
 * Computes contiguous index range between anchorIdx and targetIdx (inclusive).
 */
export function getIndexRange(anchorIdx, targetIdx, length) {
  if (length <= 0) return [];
  const start = Math.max(0, Math.min(anchorIdx, targetIdx));
  const end = Math.min(length - 1, Math.max(anchorIdx, targetIdx));
  const out = [];
  for (let i = start; i <= end; i++) out.push(i);
  return out;
}

/**
 * Computes the insertion gap index (0..rects.length) for a given pointer clientY
 * against top-level block bounding rects, plus the vertical pixel coordinate of
 * the drop indicator line relative to `containerTop`.
 */
export function resolveDropGapFromRects(rects, clientY, containerTop) {
  if (!Array.isArray(rects) || rects.length === 0) {
    return { gapIndex: 0, lineTop: 0 };
  }

  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const midY = r.top + r.height / 2;
    if (clientY < midY) {
      return {
        gapIndex: i,
        lineTop: Math.max(0, r.top - containerTop - 2),
      };
    }
  }

  const last = rects[rects.length - 1];
  return {
    gapIndex: rects.length,
    lineTop: Math.max(0, last.bottom - containerTop + 2),
  };
}

/**
 * Checks if a top-level Tiptap JSON block is an empty paragraph.
 */
export function isEmptyParagraphNode(node) {
  if (!node || node.type !== "paragraph") return false;
  if (!Array.isArray(node.content) || node.content.length === 0) return true;
  return node.content.every(
    (c) => c.type === "text" && (!c.text || !c.text.trim()),
  );
}

/**
 * Losslessly inserts or replaces top-level block JSON nodes in a document array:
 * - If `selectedIndices` is non-empty, replaces those selected blocks at min(selectedIndices).
 * - Otherwise, if `blocks[targetIndex]` is an empty paragraph, replaces it; else inserts right after it.
 */
export function splicePastedBlocks(
  blocks,
  { targetIndex = 0, selectedIndices = [], nodes = [] } = {},
) {
  const safeBlocks = Array.isArray(blocks) ? [...blocks] : [];
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { content: safeBlocks, insertedIndices: [] };
  }

  const validSelected = [...new Set(selectedIndices)]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < safeBlocks.length)
    .sort((a, b) => a - b);

  if (validSelected.length > 0) {
    const selSet = new Set(validSelected);
    const insertAt = validSelected[0];
    const remaining = safeBlocks.filter((_, i) => !selSet.has(i));
    const clampedAt = Math.min(insertAt, remaining.length);
    const next = [
      ...remaining.slice(0, clampedAt),
      ...nodes,
      ...remaining.slice(clampedAt),
    ];
    return {
      content: next,
      insertedIndices: nodes.map((_, offset) => clampedAt + offset),
    };
  }

  if (safeBlocks.length === 0) {
    return {
      content: [...nodes],
      insertedIndices: nodes.map((_, offset) => offset),
    };
  }

  const clampedTarget = Math.max(0, Math.min(safeBlocks.length - 1, targetIndex));
  if (isEmptyParagraphNode(safeBlocks[clampedTarget])) {
    const next = [
      ...safeBlocks.slice(0, clampedTarget),
      ...nodes,
      ...safeBlocks.slice(clampedTarget + 1),
    ];
    return {
      content: next,
      insertedIndices: nodes.map((_, offset) => clampedTarget + offset),
    };
  }

  const insertAt = clampedTarget + 1;
  const next = [
    ...safeBlocks.slice(0, insertAt),
    ...nodes,
    ...safeBlocks.slice(insertAt),
  ];
  return {
    content: next,
    insertedIndices: nodes.map((_, offset) => insertAt + offset),
  };
}

/**
 * Resolves which top-level block index the pointer is hovering over,
 * strictly within the block itself OR its start-side gutter (+ and ⋮⋮ area).
 * Returns null whenever the pointer is outside that zone.
 */
export function findHoveredBlockIndex({
  childrenRects = [],
  domRect,
  clientX,
  clientY,
  isRtl = false,
  gutterWidth = 56,
}) {
  if (!domRect || !Array.isArray(childrenRects) || childrenRects.length === 0) {
    return null;
  }
  const minX = isRtl ? domRect.left : domRect.left - gutterWidth;
  const maxX = isRtl ? domRect.right + gutterWidth : domRect.right;
  if (clientX < minX || clientX > maxX) {
    return null;
  }

  for (let i = 0; i < childrenRects.length; i++) {
    const r = childrenRects[i];
    if (clientY >= r.top - 2 && clientY <= r.bottom + 2) {
      return i;
    }
  }
  return null;
}
