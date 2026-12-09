import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";

export const notionNavigationPluginKey = new PluginKey("noshaNotionNavigation");

const TOGGLE_NODE_NAMES = new Set(["toggle", "toggleHeading"]);

/**
 * Deduplicated, order-preserving merge of one or more popupIds arrays.
 */
export function mergePopupIds(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const id of list) {
      if (typeof id === "string" && id.length > 0 && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

/**
 * Resolves whether ArrowLeft / ArrowRight moves logically backward (toward start / previous block)
 * or forward (toward end / next block) respecting block text direction (RTL / LTR).
 */
export function resolveHorizontalEdgeDirection(key, blockDirection = "rtl") {
  const isRtl = blockDirection === "rtl";
  if (key === "ArrowLeft") {
    return isRtl ? "forward" : "backward";
  }
  if (key === "ArrowRight") {
    return isRtl ? "backward" : "forward";
  }
  return null;
}

/**
 * Walks a ProseMirror document and returns all currently VISIBLE textblocks in document order,
 * strictly skipping hidden body descendants of collapsed toggle / toggleHeading blocks.
 *
 * Each entry: { pos, start, end, node, direction }
 * - `pos` is the position right before the textblock node
 * - `start` is `pos + 1` (first offset inside textblock)
 * - `end` is `pos + node.nodeSize - 1` (last offset inside textblock)
 */
export function collectVisibleTextblocks(doc) {
  const result = [];
  if (!doc) return result;

  function walk(node, nodePos, inheritedDir) {
    const ownDir =
      node.attrs?.direction === "ltr" || node.attrs?.direction === "rtl"
        ? node.attrs.direction
        : inheritedDir;

    if (node.isTextblock) {
      result.push({
        pos: nodePos,
        start: nodePos + 1,
        end: nodePos + node.nodeSize - 1,
        node,
        direction: ownDir,
      });
      return;
    }

    const isClosedToggle =
      TOGGLE_NODE_NAMES.has(node.type.name) && !node.attrs?.isOpen;

    let offset = 0;
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      const childPos = nodePos + 1 + offset;
      offset += child.nodeSize;

      // For a collapsed toggle/toggleHeading, ONLY child 0 (toggleSummary) is visible
      if (isClosedToggle && i > 0) {
        continue;
      }
      walk(child, childPos, ownDir);
    }
  }

  let rootOffset = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i);
    walk(child, rootOffset, "rtl");
    rootOffset += child.nodeSize;
  }

  return result;
}

/**
 * Finds the immediately adjacent visible textblock before (delta = -1) or after (delta = 1)
 * the textblock containing `currentPos`.
 */
export function findAdjacentVisibleTextblock(doc, currentPos, delta) {
  const blocks = collectVisibleTextblocks(doc);
  if (blocks.length === 0) return null;

  let idx = blocks.findIndex((b) => currentPos >= b.start && currentPos <= b.end);
  if (idx === -1) {
    // Fallback if cursor somehow landed inside a hidden closed toggle or gap
    if (delta < 0) {
      for (let i = blocks.length - 1; i >= 0; i--) {
        if (blocks[i].end < currentPos) return blocks[i];
      }
      return null;
    }
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i].start > currentPos) return blocks[i];
    }
    return null;
  }

  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= blocks.length) return null;
  return blocks[nextIdx];
}

/**
 * Determines the effective visual direction ("rtl" | "ltr") of the block at `$pos`,
 * checking node/ancestor attrs first and DOM computed style as fallback.
 */
export function getEffectiveBlockDirection($pos, view = null) {
  if ($pos) {
    for (let d = $pos.depth; d >= 1; d--) {
      const dir = $pos.node(d)?.attrs?.direction;
      if (dir === "rtl" || dir === "ltr") {
        return dir;
      }
    }
  }

  if (view && $pos) {
    try {
      const domAt = view.domAtPos($pos.pos);
      const el =
        domAt.node instanceof Element
          ? domAt.node
          : domAt.node?.parentElement || null;
      if (el && typeof window !== "undefined") {
        const computed = window.getComputedStyle(el).direction;
        if (computed === "rtl" || computed === "ltr") return computed;
      }
    } catch {
      // ignore DOM lookup errors
    }
  }

  return "rtl";
}

function resolvePosInTargetAtGoalX(view, target, goalX, direction) {
  const doc = view.state.doc;
  // Empty textblock: only one valid offset
  if (target.start === target.end) {
    return target.start;
  }

  try {
    const startCoords = view.coordsAtPos(target.start);
    const endCoords = view.coordsAtPos(target.end);
    // Moving up: enter target block on its LAST visual line (bottom).
    // Moving down: enter target block on its FIRST visual line (top).
    const probeY =
      direction === "up"
        ? (endCoords.top + endCoords.bottom) / 2
        : (startCoords.top + startCoords.bottom) / 2;

    const hit = view.posAtCoords({ left: goalX, top: probeY });
    if (hit && hit.pos >= target.start && hit.pos <= target.end) {
      return hit.pos;
    }

    // If goalX was beyond the line's horizontal bounds, pick the closer edge
    const lineRefCoords = direction === "up" ? endCoords : startCoords;
    const isRtl = target.direction === "rtl";
    if (direction === "up") {
      // Compare goalX against visual end of last line
      const distToEnd = Math.abs(goalX - endCoords.left);
      const distToStart = Math.abs(goalX - startCoords.left);
      if (distToEnd <= distToStart) return target.end;
      // Probe slightly closer to the line's x range
      const fallbackHit = view.posAtCoords({
        left: isRtl
          ? Math.min(startCoords.right - 1, Math.max(endCoords.left + 1, goalX))
          : Math.max(startCoords.left + 1, Math.min(endCoords.right - 1, goalX)),
        top: probeY,
      });
      if (fallbackHit && fallbackHit.pos >= target.start && fallbackHit.pos <= target.end) {
        return fallbackHit.pos;
      }
      return target.start;
    }

    // Moving down onto first visual line
    const clampedX = isRtl
      ? Math.min(lineRefCoords.right - 1, goalX)
      : Math.max(lineRefCoords.left + 1, goalX);
    const retryHit = view.posAtCoords({ left: clampedX, top: probeY });
    if (retryHit && retryHit.pos >= target.start && retryHit.pos <= target.end) {
      return retryHit.pos;
    }
    return isRtl
      ? goalX >= startCoords.left
        ? target.start
        : target.end
      : goalX <= startCoords.left
        ? target.start
        : target.end;
  } catch {
    return direction === "up" ? target.end : target.start;
  }
}

/**
 * ProseMirror plugin implementing Notion-like arrow navigation:
 * 1. Vertical ArrowUp / ArrowDown across blocks preserving approximate horizontal
 *    cursor position (Sticky X-coordinate) and skipping collapsed toggle bodies.
 * 2. Horizontal ArrowLeft / ArrowRight crossing smoothly across block boundaries
 *    while respecting RTL / LTR text direction and skipping collapsed toggle bodies.
 */
export function createNotionNavigationPlugin() {
  let stickyGoalX = null;

  return new Plugin({
    key: notionNavigationPluginKey,
    props: {
      handleDOMEvents: {
        pointerdown: () => {
          stickyGoalX = null;
          return false;
        },
        mousedown: () => {
          stickyGoalX = null;
          return false;
        },
      },
      handleKeyDown(view, event) {
        if (event.isComposing || event.keyCode === 229) {
          return false;
        }

        const isVertical = event.key === "ArrowUp" || event.key === "ArrowDown";
        const isHorizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";

        if (!isVertical) {
          stickyGoalX = null;
        }

        // Ignore modified shortcuts (Ctrl/Meta/Alt/Shift handled elsewhere or natively)
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
          return false;
        }

        const { state } = view;
        const { selection } = state;
        if (!selection.empty) return false;

        const { $from } = selection;
        if (!$from.parent.isTextblock) return false;

        // 1. Vertical ArrowUp / ArrowDown with Sticky X-coordinate
        if (isVertical) {
          const dir = event.key === "ArrowUp" ? "up" : "down";
          const delta = dir === "up" ? -1 : 1;

          // Capture goalX on the first vertical move in a streak
          if (stickyGoalX === null) {
            try {
              stickyGoalX = view.coordsAtPos(selection.head).left;
            } catch {
              stickyGoalX = null;
            }
          }

          // Only take over when cursor is on the boundary visual line of the textblock
          let atVerticalEdge = false;
          try {
            atVerticalEdge = view.endOfTextblock(dir);
          } catch {
            atVerticalEdge = false;
          }

          if (!atVerticalEdge) {
            return false;
          }

          const target = findAdjacentVisibleTextblock(state.doc, $from.pos, delta);
          if (!target) {
            return false;
          }

          const targetPos =
            stickyGoalX !== null
              ? resolvePosInTargetAtGoalX(view, target, stickyGoalX, dir)
              : dir === "up"
                ? target.end
                : target.start;

          const tr = state.tr
            .setSelection(TextSelection.create(state.doc, targetPos))
            .scrollIntoView();
          view.dispatch(tr);
          event.preventDefault();
          return true;
        }

        // 2. Horizontal ArrowLeft / ArrowRight across block edges respecting RTL/LTR
        if (isHorizontal) {
          const blockDir = getEffectiveBlockDirection($from, view);
          const logicalDir = resolveHorizontalEdgeDirection(event.key, blockDir);
          if (!logicalDir) return false;

          const atStart = $from.parentOffset === 0;
          const atEnd = $from.parentOffset === $from.parent.content.size;

          let atEdge = false;
          if (logicalDir === "backward" && atStart) {
            atEdge = true;
          } else if (logicalDir === "forward" && atEnd) {
            atEdge = true;
          } else {
            try {
              const pmDir = event.key === "ArrowLeft" ? "left" : "right";
              atEdge = view.endOfTextblock(pmDir) && (atStart || atEnd);
            } catch {
              atEdge = false;
            }
          }

          if (!atEdge) return false;

          const delta = logicalDir === "backward" ? -1 : 1;
          const target = findAdjacentVisibleTextblock(state.doc, $from.pos, delta);
          if (!target) return false;

          const targetPos = delta < 0 ? target.end : target.start;
          const tr = state.tr
            .setSelection(TextSelection.create(state.doc, targetPos))
            .scrollIntoView();
          view.dispatch(tr);
          event.preventDefault();
          return true;
        }

        return false;
      },
    },
  });
}
