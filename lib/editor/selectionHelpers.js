import { getIndexRange } from "@/lib/editor/blockOperations.js";
import { normalizeFlexibleBlockSelection } from "@/lib/editor/blockTree.js";

/**
 * Pure, testable helpers for Notion-faithful Smart & Multi-Block Selection:
 * - Single-block native text selection vs Cross-block drag transition
 * - Scroll-safe Marquee rectangle geometry & 2D bounding-box intersection
 * - Anchor + Focus tracking for Shift+Up / Shift+Down (both expand AND shrink!)
 * - Shift+Click range selection from both typing mode and block-selection mode
 * - 2-stage Esc (select current block -> clear selection)
 * - 2-stage Ctrl/Cmd+A (all text in current block -> all blocks on page)
 */

/**
 * Determines whether a pointer drag starting inside `startBlockId` has crossed
 * into another block and should switch from native text selection to Block Selection Mode.
 * Dragging strictly within a single block (or slightly past its edge without touching
 * any other block) stays in native text selection.
 */
export function shouldEnterCrossBlockSelection({
  startBlockId,
  hoverBlockId = null,
  sweepIds = [],
  distancePx = 0,
  thresholdPx = 4,
}) {
  if (!startBlockId || distancePx < thresholdPx) return false;
  if (hoverBlockId && hoverBlockId !== startBlockId) return true;
  if (Array.isArray(sweepIds)) {
    if (sweepIds.length >= 2) return true;
    if (sweepIds.length === 1 && sweepIds[0] !== startBlockId) return true;
  }
  return false;
}

/**
 * Computes a contiguous visible block range between `startBlockId` and `currentBlockId`
 * in document pre-order, immune to auto-scroll viewport drift.
 */
export function computeCrossBlockRange({
  docJson,
  visibleIds = [],
  startBlockId,
  currentBlockId,
}) {
  if (!startBlockId || !Array.isArray(visibleIds) || visibleIds.length === 0) {
    return [];
  }
  const startPos = visibleIds.indexOf(startBlockId);
  const endPos = currentBlockId ? visibleIds.indexOf(currentBlockId) : startPos;

  if (startPos === -1 && endPos === -1) return [];
  const a = startPos !== -1 ? startPos : endPos;
  const b = endPos !== -1 ? endPos : startPos;

  const rangeIndices = getIndexRange(a, b, visibleIds.length);
  const raw = rangeIndices.map((i) => visibleIds[i]);
  return docJson ? normalizeFlexibleBlockSelection(docJson, raw) : raw;
}

/**
 * Computes the viewport-relative marquee rectangle from scroll-compensated origin coordinates,
 * so auto-scrolling while dragging a marquee keeps the start corner anchored to its document spot.
 */
export function computeMarqueeRect({
  startClientX,
  startClientY,
  startScrollX = 0,
  startScrollY = 0,
  currentClientX,
  currentClientY,
  currentScrollX = 0,
  currentScrollY = 0,
}) {
  const originX = startClientX - (currentScrollX - startScrollX);
  const originY = startClientY - (currentScrollY - startScrollY);
  const left = Math.min(originX, currentClientX);
  const top = Math.min(originY, currentClientY);
  const right = Math.max(originX, currentClientX);
  const bottom = Math.max(originY, currentClientY);
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * Exact 2D axis-aligned bounding-box intersection test for Marquee Selection.
 */
export function doesRectIntersectBox(rect, box) {
  if (!rect || !box) return false;
  if (rect.width <= 0 || rect.height <= 0) return false;
  return (
    rect.right >= box.left &&
    rect.left <= box.right &&
    rect.bottom >= box.top &&
    rect.top <= box.bottom
  );
}

/**
 * Computes Shift + ArrowUp / ArrowDown block selection by advancing `focusId`
 * relative to `anchorId`, so selection BOTH expands away from anchor AND shrinks
 * back toward anchor accurately (mirroring Notion).
 */
export function computeShiftArrowSelection({
  docJson,
  visibleIds = [],
  selectedIds = [],
  anchorId = null,
  focusId = null,
  direction = 1, // -1 for ArrowUp, +1 for ArrowDown
}) {
  if (!Array.isArray(visibleIds) || visibleIds.length === 0) {
    return { selectedIds: [], anchorId: null, focusId: null };
  }

  const validSelectedPositions = (selectedIds || [])
    .map((id) => visibleIds.indexOf(id))
    .filter((i) => i !== -1)
    .sort((a, b) => a - b);

  if (validSelectedPositions.length === 0 && !anchorId) {
    return { selectedIds: [], anchorId: null, focusId: null };
  }

  const resolvedAnchorId =
    typeof anchorId === "string" && visibleIds.includes(anchorId)
      ? anchorId
      : visibleIds[validSelectedPositions[0]];
  const anchorPos = visibleIds.indexOf(resolvedAnchorId);

  let resolvedFocusId =
    typeof focusId === "string" && visibleIds.includes(focusId) ? focusId : null;
  if (!resolvedFocusId) {
    if (validSelectedPositions.length > 0) {
      const firstPos = validSelectedPositions[0];
      const lastPos = validSelectedPositions[validSelectedPositions.length - 1];
      resolvedFocusId =
        anchorPos === firstPos ? visibleIds[lastPos] : visibleIds[firstPos];
    } else {
      resolvedFocusId = resolvedAnchorId;
    }
  }

  const currentFocusPos = visibleIds.indexOf(resolvedFocusId);
  const nextFocusPos = Math.max(
    0,
    Math.min(visibleIds.length - 1, currentFocusPos + (direction < 0 ? -1 : 1)),
  );
  const nextFocusId = visibleIds[nextFocusPos];
  const range = getIndexRange(anchorPos, nextFocusPos, visibleIds.length);
  const rawIds = range.map((i) => visibleIds[i]);
  const nextSelectedIds = docJson
    ? normalizeFlexibleBlockSelection(docJson, rawIds)
    : rawIds;

  return {
    selectedIds: nextSelectedIds,
    anchorId: resolvedAnchorId,
    focusId: nextFocusId,
  };
}

/**
 * Computes Shift + Click block range selection from either:
 * - active typing block (`activeBlockId`) when not yet in Block Selection Mode, or
 * - existing selection `anchorId` when already in Block Selection Mode.
 * Returns null if `clickedBlockId === activeBlockId` while not in block selection mode
 * (allowing native intra-block Shift+Click text range selection!).
 */
export function computeShiftClickSelection({
  docJson,
  visibleIds = [],
  hasBlockSelection = false,
  activeBlockId = null,
  anchorId = null,
  clickedBlockId = null,
}) {
  if (!clickedBlockId || !Array.isArray(visibleIds) || visibleIds.length === 0) {
    return null;
  }

  if (!hasBlockSelection && activeBlockId && clickedBlockId === activeBlockId) {
    // Stay in native single-block text selection when Shift+Clicking inside the same block
    return null;
  }

  const resolvedAnchorId =
    hasBlockSelection && typeof anchorId === "string" && visibleIds.includes(anchorId)
      ? anchorId
      : activeBlockId && visibleIds.includes(activeBlockId)
        ? activeBlockId
        : clickedBlockId;

  const anchorPos = visibleIds.indexOf(resolvedAnchorId);
  const clickedPos = visibleIds.indexOf(clickedBlockId);
  if (anchorPos === -1 || clickedPos === -1) return null;

  const range = getIndexRange(anchorPos, clickedPos, visibleIds.length);
  const rawIds = range.map((i) => visibleIds[i]);
  const nextSelectedIds = docJson
    ? normalizeFlexibleBlockSelection(docJson, rawIds)
    : rawIds;

  return {
    selectedIds: nextSelectedIds,
    anchorId: resolvedAnchorId,
    focusId: clickedBlockId,
  };
}

/**
 * Resolves 2-stage Esc selection transitions:
 * - While typing in a block -> selects that entire block (Block Selection Mode).
 * - While in Block Selection Mode -> clears selection completely.
 */
export function resolveEscapeSelectionTransition({
  hasBlockSelection = false,
  isEditorFocused = false,
  activeBlockId = null,
}) {
  if (hasBlockSelection) {
    return {
      action: "clear_selection",
      selectedIds: [],
      anchorId: null,
      focusId: null,
    };
  }
  if (isEditorFocused && activeBlockId) {
    return {
      action: "select_block",
      selectedIds: [activeBlockId],
      anchorId: activeBlockId,
      focusId: activeBlockId,
    };
  }
  return { action: "noop" };
}

/**
 * Resolves 2-stage Ctrl/Cmd + A selection:
 * - Stage 1: inside a non-empty block whose text is not yet fully selected -> select all text in that block ONLY.
 * - Stage 2: block text is already fully selected, OR block is empty, OR already in Block Selection Mode -> select all page blocks.
 */
export function resolveTwoStageSelectAll({
  isBlockSelectionMode = false,
  blockStart = 0,
  blockEnd = 0,
  selectionFrom = 0,
  selectionTo = 0,
  allBlockIds = [],
}) {
  if (
    !isBlockSelectionMode &&
    blockEnd > blockStart &&
    (selectionFrom !== blockStart || selectionTo !== blockEnd)
  ) {
    return {
      stage: 1,
      from: blockStart,
      to: blockEnd,
    };
  }

  return {
    stage: 2,
    selectedIds: Array.isArray(allBlockIds) ? [...allBlockIds] : [],
  };
}
