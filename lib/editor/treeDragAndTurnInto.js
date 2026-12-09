import { isEmptyParagraphNode, makeEmptyParagraph } from "@/lib/editor/blockOperations.js";
import {
  buildBlockTreeIndex,
  normalizeFlexibleBlockSelection,
} from "@/lib/editor/blockTree.js";
import { mergePopupIds } from "@/lib/editor/navigationHelpers.js";

export const DRAG_ACTIVATION_THRESHOLD_PX = 5;
export const TOGGLE_AUTO_OPEN_HOVER_MS = 400;

const LIST_CONTAINER_TYPES = new Set(["bulletList", "orderedList", "taskList"]);
const LIST_ITEM_TYPES = new Set(["listItem", "taskItem"]);
const TOGGLE_TYPES = new Set(["toggle", "toggleHeading"]);
const DROP_CONTAINER_TYPES = new Set([
  "toggle",
  "toggleHeading",
  "callout",
  "blockquote",
]);
const STRUCTURAL_CONTAINER_TYPES = new Set([
  "toggle",
  "toggleHeading",
  "callout",
  "blockquote",
  "bulletList",
  "orderedList",
  "taskList",
  "listItem",
  "taskItem",
]);

function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `blk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function deepClone(obj) {
  return structuredClone(obj);
}

/**
 * Cycle / self-drop guard: returns true if `candidateId` is one of the dragged IDs
 * OR descends from any dragged ID.
 */
export function isDescendantOrSelf(byId, candidateId, draggedSet) {
  if (!candidateId || !draggedSet || draggedSet.size === 0) return false;
  if (draggedSet.has(candidateId)) return true;
  const entry = byId.get(candidateId);
  if (!entry) return false;
  return entry.ancestorIds.some((ancId) => draggedSet.has(ancId));
}

/**
 * Resolves the exact tree-aware drop target (before / after / inside) and visual drop indicator
 * geometry from visible block bounding rects.
 *
 * - Strictly excludes dragged blocks and all their descendants (cycle guard).
 * - Supports dropping above a block ("before"), below a block ("after"),
 *   or inside a container ("inside" for toggle, toggleHeading, callout, blockquote).
 * - Reports `hoverClosedToggleId` when hovering over a collapsed toggle/toggleHeading
 *   so the UI can auto-expand it after ~400ms.
 */
export function resolveTreeDropTarget({
  docJson,
  targetEntries = [],
  clientX = 0,
  clientY = 0,
  containerTop = 0,
  isRtl = false,
  draggedIds = [],
}) {
  if (!docJson || !Array.isArray(targetEntries) || targetEntries.length === 0) {
    return null;
  }

  const normalizedDragged = normalizeFlexibleBlockSelection(docJson, draggedIds);
  const draggedSet = new Set(normalizedDragged);
  const { byId } = buildBlockTreeIndex(docJson);

  const validEntries = targetEntries.filter(
    (e) =>
      e &&
      e.id &&
      e.rect &&
      e.rect.height > 0 &&
      !isDescendantOrSelf(byId, e.id, draggedSet),
  );
  if (validEntries.length === 0) return null;

  // Find the entry whose active vertical band contains clientY, or the closest one vertically
  let chosen = null;
  let bestDist = Infinity;

  for (const entry of validEntries) {
    const band = entry.headerRect || entry.rect;
    if (clientY >= band.top && clientY <= band.bottom) {
      // Prefer deeper (more specific) nested block when rects overlap
      if (!chosen || entry.depth >= chosen.depth) {
        chosen = entry;
        bestDist = 0;
      }
      continue;
    }
    const dist =
      clientY < band.top ? band.top - clientY : clientY - band.bottom;
    if (dist < bestDist) {
      bestDist = dist;
      chosen = entry;
    }
  }

  if (!chosen) return null;

  const band = chosen.headerRect || chosen.rect;
  const relY = (clientY - band.top) / Math.max(1, band.height);
  const isContainer = DROP_CONTAINER_TYPES.has(chosen.type);
  const isToggle = TOGGLE_TYPES.has(chosen.type);
  const isClosedToggle = isToggle && !chosen.isOpen;

  // Check if pointer is horizontally indented toward the container's inner edge
  const horizontalIndentIntoBlock = isRtl
    ? chosen.rect.right - clientX >= 28
    : clientX - chosen.rect.left >= 28;

  if (isContainer) {
    // Top 25% of header -> drop BEFORE container as sibling
    if (relY < 0.25 && clientY < band.bottom) {
      return {
        targetBlockId: chosen.id,
        placement: "before",
        insidePosition: null,
        depth: chosen.depth,
        indentPx: chosen.depth * 24,
        lineTop: Math.max(0, band.top - containerTop - 2),
        isInsideContainer: false,
        hoverClosedToggleId: null,
      };
    }

    // Middle band (25%..75%) of container header/box, OR hovering a closed toggle body,
    // OR hovering bottom edge of an open toggle that already has children below:
    // drop INSIDE the container!
    const inInsideZone =
      (relY >= 0.25 && relY <= 0.75) ||
      (isToggle && chosen.isOpen && relY > 0.75) ||
      (isClosedToggle && horizontalIndentIntoBlock && relY >= 0.25 && relY <= 0.9);

    if (inInsideZone) {
      const nextDepth = chosen.depth + 1;
      const lineTop = isToggle
        ? Math.max(0, band.bottom - containerTop + 1)
        : Math.max(0, chosen.rect.bottom - containerTop - 3);
      return {
        targetBlockId: chosen.id,
        placement: "inside",
        insidePosition: isToggle && chosen.isOpen ? "start" : "end",
        depth: nextDepth,
        indentPx: nextDepth * 24,
        lineTop,
        isInsideContainer: true,
        hoverClosedToggleId: isClosedToggle ? chosen.id : null,
      };
    }

    // Bottom 25% of closed toggle / callout / blockquote -> drop AFTER container as sibling
    return {
      targetBlockId: chosen.id,
      placement: "after",
      insidePosition: null,
      depth: chosen.depth,
      indentPx: chosen.depth * 24,
      lineTop: Math.max(0, chosen.rect.bottom - containerTop + 2),
      isInsideContainer: false,
      hoverClosedToggleId: null,
    };
  }

  // Non-container block: top half -> before, bottom half -> after at exact block depth
  const midY = band.top + band.height / 2;
  if (clientY < midY) {
    return {
      targetBlockId: chosen.id,
      placement: "before",
      insidePosition: null,
      depth: chosen.depth,
      indentPx: chosen.depth * 24,
      lineTop: Math.max(0, band.top - containerTop - 2),
      isInsideContainer: false,
      hoverClosedToggleId: null,
    };
  }

  return {
    targetBlockId: chosen.id,
    placement: "after",
    insidePosition: null,
    depth: chosen.depth,
    indentPx: chosen.depth * 24,
    lineTop: Math.max(0, chosen.rect.bottom - containerTop + 2),
    isInsideContainer: false,
    hoverClosedToggleId: null,
  };
}

/**
 * Adapts extracted nodes for insertion into `parentType`:
 * - Inside a list container (bulletList/orderedList/taskList), unwraps matching wrapper lists
 *   into raw items and wraps non-list blocks into listItem/taskItem.
 * - Outside a list container, leaves full block nodes intact.
 */
function adaptNodesForContainer(nodes, parentType) {
  if (!LIST_CONTAINER_TYPES.has(parentType)) return nodes;
  const itemType = parentType === "taskList" ? "taskItem" : "listItem";
  const out = [];
  for (const n of nodes) {
    if (LIST_CONTAINER_TYPES.has(n.type) && Array.isArray(n.content)) {
      for (const child of n.content) {
        if (child.type === itemType) {
          out.push(child);
        } else {
          out.push({
            type: itemType,
            attrs: {
              ...(child.attrs || {}),
              id: child.attrs?.id || makeId(),
              ...(itemType === "taskItem" ? { checked: Boolean(child.attrs?.checked) } : {}),
            },
            content: child.content || [makeEmptyParagraph()],
          });
        }
      }
    } else if (LIST_ITEM_TYPES.has(n.type)) {
      out.push(
        n.type === itemType
          ? n
          : {
              type: itemType,
              attrs: {
                ...(n.attrs || {}),
                id: n.attrs?.id || makeId(),
                ...(itemType === "taskItem" ? { checked: Boolean(n.attrs?.checked) } : {}),
              },
              content: n.content || [makeEmptyParagraph()],
            },
      );
    } else {
      out.push({
        type: itemType,
        attrs: {
          id: makeId(),
          direction: n.attrs?.direction || "rtl",
          alignment: n.attrs?.alignment || "right",
          ...(itemType === "taskItem" ? { checked: false } : {}),
        },
        content: [n],
      });
    }
  }
  return out;
}

/**
 * Extracts dragged block nodes in strict document pre-order, grouping contiguous
 * sibling list items into their parent list wrapper so they remain valid anywhere.
 */
function extractNodesForMove(docJson, normalizedIds) {
  const { byId } = buildBlockTreeIndex(docJson);
  const result = [];
  let i = 0;
  while (i < normalizedIds.length) {
    const entry = byId.get(normalizedIds[i]);
    if (!entry) {
      i += 1;
      continue;
    }
    if (LIST_ITEM_TYPES.has(entry.type) && LIST_CONTAINER_TYPES.has(entry.parentType)) {
      const parentList = entry.parentNode;
      const items = [deepClone(entry.node)];
      let j = i + 1;
      while (j < normalizedIds.length) {
        const nextEntry = byId.get(normalizedIds[j]);
        if (
          nextEntry &&
          LIST_ITEM_TYPES.has(nextEntry.type) &&
          nextEntry.parentId === entry.parentId
        ) {
          items.push(deepClone(nextEntry.node));
          j += 1;
        } else {
          break;
        }
      }
      result.push({
        type: parentList.type,
        attrs: {
          ...(parentList.attrs || {}),
          id: makeId(),
          popupIds: [],
        },
        content: items,
      });
      i = j;
    } else {
      result.push(deepClone(entry.node));
      i += 1;
    }
  }
  return result;
}

function removeNodesWithoutEmptyFallback(docJson, removeSet) {
  function pruneList(nodes) {
    if (!Array.isArray(nodes)) return [];
    const out = [];
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      if (node.attrs?.id && removeSet.has(node.attrs.id)) {
        continue;
      }
      if (Array.isArray(node.content) && STRUCTURAL_CONTAINER_TYPES.has(node.type)) {
        if (TOGGLE_TYPES.has(node.type)) {
          const [summary, ...body] = node.content;
          const nextBody = pruneList(body);
          out.push({
            ...node,
            content: summary ? [summary, ...nextBody] : nextBody,
          });
        } else {
          const nextChildren = pruneList(node.content);
          if (nextChildren.length > 0) {
            out.push({ ...node, content: nextChildren });
          }
        }
      } else {
        out.push(node);
      }
    }
    return out;
  }

  return {
    type: "doc",
    content: pruneList(deepClone(docJson?.content || [])),
  };
}

function isEmptyPlaceholderParagraph(node) {
  return (
    isEmptyParagraphNode(node) &&
    !(Array.isArray(node?.attrs?.popupIds) && node.attrs.popupIds.length > 0)
  );
}

/**
 * Atomically moves one or more blocks (including nested blocks and their full subtrees)
 * to `dropTarget` (`{ targetBlockId, placement: "before" | "after" | "inside", insidePosition }`).
 *
 * - Enforces ancestry cycle guard (blocks cannot drop into themselves or their descendants).
 * - Preserves EVERY block `id`, `popupIds`, direction/alignment, formatting, and child subtree.
 * - Opens collapsed toggles automatically when dropping `"inside"`.
 */
export function moveBlockIdsInTree(docJson, rawDraggedIds = [], dropTarget = null) {
  if (!docJson || !dropTarget?.targetBlockId || !dropTarget?.placement) {
    return { doc: docJson, movedIds: [], changed: false };
  }

  const normalizedIds = normalizeFlexibleBlockSelection(docJson, rawDraggedIds);
  if (normalizedIds.length === 0) {
    return { doc: docJson, movedIds: [], changed: false };
  }

  const { byId } = buildBlockTreeIndex(docJson);
  const draggedSet = new Set(normalizedIds);
  const { targetBlockId, placement, insidePosition = "end" } = dropTarget;

  // Cycle / self-drop protection
  if (isDescendantOrSelf(byId, targetBlockId, draggedSet)) {
    return { doc: docJson, movedIds: [], changed: false };
  }
  if (!byId.has(targetBlockId)) {
    return { doc: docJson, movedIds: [], changed: false };
  }

  const extractedNodes = extractNodesForMove(docJson, normalizedIds);
  if (extractedNodes.length === 0) {
    return { doc: docJson, movedIds: [], changed: false };
  }

  const prunedDoc = removeNodesWithoutEmptyFallback(docJson, draggedSet);
  let inserted = false;

  function insertIntoList(nodes, parentType = "doc") {
    if (!Array.isArray(nodes)) return nodes;
    const idx = nodes.findIndex((n) => n?.attrs?.id === targetBlockId);

    if (idx !== -1) {
      const targetNode = nodes[idx];
      inserted = true;

      if (placement === "inside" && DROP_CONTAINER_TYPES.has(targetNode.type)) {
        const adapted = adaptNodesForContainer(deepClone(extractedNodes), targetNode.type);
        const nextTarget = deepClone(targetNode);
        if (TOGGLE_TYPES.has(nextTarget.type)) {
          nextTarget.attrs = { ...(nextTarget.attrs || {}), isOpen: true };
          const [summary, ...body] = Array.isArray(nextTarget.content)
            ? nextTarget.content
            : [{ type: "toggleSummary", content: [] }];
          const cleanBody =
            body.length === 1 && isEmptyPlaceholderParagraph(body[0]) ? [] : body;
          const nextBody =
            insidePosition === "start"
              ? [...adapted, ...cleanBody]
              : [...cleanBody, ...adapted];
          nextTarget.content = [summary, ...nextBody];
        } else {
          // callout / blockquote
          const existing = Array.isArray(nextTarget.content) ? nextTarget.content : [];
          const cleanBody =
            existing.length === 1 && isEmptyPlaceholderParagraph(existing[0])
              ? []
              : existing;
          nextTarget.content =
            insidePosition === "start"
              ? [...adapted, ...cleanBody]
              : [...cleanBody, ...adapted];
        }
        return [...nodes.slice(0, idx), nextTarget, ...nodes.slice(idx + 1)];
      }

      // "before" or "after" relative to targetBlockId inside its parent container
      const adapted = adaptNodesForContainer(deepClone(extractedNodes), parentType);
      const insertIdx = placement === "before" ? idx : idx + 1;
      return [...nodes.slice(0, insertIdx), ...adapted, ...nodes.slice(insertIdx)];
    }

    return nodes.map((n) => {
      if (inserted || !Array.isArray(n?.content) || !STRUCTURAL_CONTAINER_TYPES.has(n.type)) {
        return n;
      }
      const nextContent = insertIntoList(n.content, n.type);
      if (nextContent !== n.content) {
        return { ...n, content: nextContent };
      }
      return n;
    });
  }

  const nextContent = insertIntoList(prunedDoc.content, "doc");
  if (!inserted) {
    return { doc: docJson, movedIds: [], changed: false };
  }

  const nextDoc = {
    type: "doc",
    content: nextContent.length > 0 ? nextContent : [makeEmptyParagraph()],
  };

  const changed = JSON.stringify(docJson) !== JSON.stringify(nextDoc);
  return {
    doc: changed ? nextDoc : docJson,
    movedIds: normalizedIds,
    changed,
  };
}

/**
 * Tree-aware keyboard move (Ctrl/Cmd + Shift + Up / Down):
 * Moves one or more selected blocks up (`direction = -1`) or down (`direction = 1`)
 * within their parent container (top-level doc, toggle body, callout, blockquote, or list).
 * When at the top/bottom edge of a nested container (toggle/callout/blockquote),
 * lifts out above/below the parent container cleanly just like Notion!
 */
export function moveBlockIdsByStep(docJson, rawTargetIds = [], direction = -1) {
  if (!docJson) return { doc: docJson, movedIds: [], changed: false };
  const normalizedIds = normalizeFlexibleBlockSelection(docJson, rawTargetIds);
  if (normalizedIds.length === 0) {
    return { doc: docJson, movedIds: [], changed: false };
  }

  const { byId } = buildBlockTreeIndex(docJson);
  const firstEntry = byId.get(normalizedIds[0]);
  if (!firstEntry) return { doc: docJson, movedIds: [], changed: false };

  const parentId = firstEntry.parentId || null;
  const sameParent = normalizedIds.every(
    (id) => (byId.get(id)?.parentId || null) === parentId,
  );

  // If mixed-parent selection, promote cleanly to common root via moveBlockIdsInTree relative to first/last
  if (!sameParent) {
    return { doc: docJson, movedIds: normalizedIds, changed: false };
  }

  const nextDoc = deepClone(docJson);
  const selectedSet = new Set(normalizedIds);

  function locateChain(root, targetParentId) {
    if (!targetParentId) return [root];
    function walk(node, chain) {
      if (!Array.isArray(node?.content)) return null;
      for (const child of node.content) {
        if (!child || typeof child !== "object") continue;
        if (child.attrs?.id === targetParentId) return [...chain, child];
        if (STRUCTURAL_CONTAINER_TYPES.has(child.type)) {
          const res = walk(child, [...chain, child]);
          if (res) return res;
        }
      }
      return null;
    }
    return walk(root, [root]);
  }

  const chain = locateChain(nextDoc, parentId);
  if (!chain) return { doc: docJson, movedIds: [], changed: false };

  const container = chain[chain.length - 1];
  if (!Array.isArray(container.content)) {
    return { doc: docJson, movedIds: [], changed: false };
  }

  const isToggle = TOGGLE_TYPES.has(container.type);
  const minMovableIdx = isToggle ? 1 : 0;

  const indices = [];
  const movingNodes = [];
  container.content.forEach((n, idx) => {
    if (selectedSet.has(n?.attrs?.id)) {
      indices.push(idx);
      movingNodes.push(n);
    }
  });
  if (indices.length === 0) return { doc: docJson, movedIds: [], changed: false };

  const firstIdx = indices[0];
  const lastIdx = indices[indices.length - 1];

  // Move UP inside same container
  if (direction < 0) {
    if (firstIdx > minMovableIdx) {
      const anchorBefore = container.content[firstIdx - 1];
      const remaining = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
      const anchorPosInRemaining = remaining.indexOf(anchorBefore);
      remaining.splice(anchorPosInRemaining, 0, ...movingNodes);
      container.content = remaining;
      return { doc: nextDoc, movedIds: normalizedIds, changed: true };
    }

    // At top edge of a nested container (toggle/callout/blockquote): lift right BEFORE the container
    if (
      chain.length >= 2 &&
      DROP_CONTAINER_TYPES.has(container.type)
    ) {
      const grand = chain[chain.length - 2];
      const cIdx = grand.content.indexOf(container);
      if (cIdx !== -1) {
        const remaining = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
        if (!isToggle && remaining.length === 0) {
          grand.content.splice(cIdx, 1, ...movingNodes);
        } else {
          container.content = remaining;
          grand.content.splice(cIdx, 0, ...movingNodes);
        }
        return { doc: nextDoc, movedIds: normalizedIds, changed: true };
      }
    }

    return { doc: docJson, movedIds: normalizedIds, changed: false };
  }

  // Move DOWN inside same container
  if (lastIdx < container.content.length - 1) {
    const anchorAfter = container.content[lastIdx + 1];
    const remaining = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
    const anchorPosInRemaining = remaining.indexOf(anchorAfter);
    remaining.splice(anchorPosInRemaining + 1, 0, ...movingNodes);
    container.content = remaining;
    return { doc: nextDoc, movedIds: normalizedIds, changed: true };
  }

  // At bottom edge of a nested container (toggle/callout/blockquote): lift right AFTER the container
  if (chain.length >= 2 && DROP_CONTAINER_TYPES.has(container.type)) {
    const grand = chain[chain.length - 2];
    const cIdx = grand.content.indexOf(container);
    if (cIdx !== -1) {
      const remaining = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
      if (!isToggle && remaining.length === 0) {
        grand.content.splice(cIdx, 1, ...movingNodes);
      } else {
        container.content = remaining;
        grand.content.splice(cIdx + 1, 0, ...movingNodes);
      }
      return { doc: nextDoc, movedIds: normalizedIds, changed: true };
    }
  }

  return { doc: docJson, movedIds: normalizedIds, changed: false };
}

/* ============================================================================
 * Lossless Single & Multi-Block Turn Into Engine (preserves marks, direction,
 * alignment, children/subtrees, and ALL popupIds!)
 * ============================================================================ */

function extractAllInlineNodes(node) {
  if (!node || typeof node !== "object") return [];
  if (
    node.type === "text" ||
    node.type === "hardBreak" ||
    node.type === "inlineMath" ||
    node.type === "pageMention" ||
    node.type === "blockLink"
  ) {
    return [deepClone(node)];
  }
  if (!Array.isArray(node.content)) return [];
  const out = [];
  for (const child of node.content) {
    if (
      child.type === "text" ||
      child.type === "hardBreak" ||
      child.type === "inlineMath" ||
      child.type === "pageMention" ||
      child.type === "blockLink"
    ) {
      out.push(deepClone(child));
    } else {
      const nested = extractAllInlineNodes(child);
      if (nested.length > 0) {
        if (out.length > 0 && out[out.length - 1]?.type !== "hardBreak") {
          out.push({ type: "hardBreak" });
        }
        out.push(...nested);
      }
    }
  }
  return out;
}

function extractPlainTextFromInline(inlineNodes) {
  return (inlineNodes || [])
    .map((n) =>
      n.type === "text"
        ? n.text || ""
        : n.type === "hardBreak"
          ? "\n"
          : n.type === "pageMention"
            ? n.attrs?.title || ""
            : "",
    )
    .join("");
}

/**
 * Splits a block node into its primary line inline content, its preserved child blocks,
 * and its merged attributes (preserving id, direction, alignment, indent, colors, popupIds).
 */
function decomposeBlockForTurnInto(node) {
  const attrs = node.attrs || {};
  const id = attrs.id || makeId();
  const direction = attrs.direction || "rtl";
  const alignment = attrs.alignment || "right";
  const indent = Number(attrs.indent || 0);
  const blockColor = attrs.blockColor ?? null;
  const blockBg = attrs.blockBg ?? null;
  let popupIds = Array.isArray(attrs.popupIds) ? [...attrs.popupIds] : [];
  let primaryInline = [];
  let childBlocks = [];

  if (TOGGLE_TYPES.has(node.type)) {
    const content = Array.isArray(node.content) ? node.content : [];
    const summary = content[0]?.type === "toggleSummary" ? content[0] : null;
    primaryInline = summary ? extractAllInlineNodes(summary) : [];
    const rawBody = summary ? content.slice(1) : content;
    childBlocks =
      rawBody.length === 1 && isEmptyPlaceholderParagraph(rawBody[0])
        ? []
        : deepClone(rawBody);
  } else if (LIST_ITEM_TYPES.has(node.type)) {
    const content = Array.isArray(node.content) ? node.content : [];
    const first = content[0];
    if (first && (first.type === "paragraph" || first.type === "heading")) {
      primaryInline = extractAllInlineNodes(first);
      popupIds = mergePopupIds(popupIds, first.attrs?.popupIds);
      childBlocks = deepClone(content.slice(1));
    } else {
      primaryInline = [];
      childBlocks = deepClone(content);
    }
  } else if (node.type === "callout" || node.type === "blockquote") {
    const content = Array.isArray(node.content) ? node.content : [];
    const first = content[0];
    if (first && (first.type === "paragraph" || first.type === "heading")) {
      primaryInline = extractAllInlineNodes(first);
      popupIds = mergePopupIds(popupIds, first.attrs?.popupIds);
      childBlocks = deepClone(content.slice(1));
    } else {
      primaryInline = [];
      childBlocks = deepClone(content);
    }
  } else if (LIST_CONTAINER_TYPES.has(node.type)) {
    const items = Array.isArray(node.content) ? node.content : [];
    if (items.length === 1) {
      const inner = decomposeBlockForTurnInto(items[0]);
      primaryInline = inner.primaryInline;
      childBlocks = inner.childBlocks;
      popupIds = mergePopupIds(popupIds, inner.baseAttrs.popupIds);
    } else {
      primaryInline = extractAllInlineNodes(node);
    }
  } else {
    // paragraph, heading, codeBlock, etc.
    primaryInline = extractAllInlineNodes(node);
  }

  return {
    baseAttrs: {
      id,
      direction,
      alignment,
      indent,
      blockColor,
      blockBg,
      popupIds,
    },
    primaryInline,
    childBlocks,
  };
}

/**
 * Converts a single block node into one or more valid TipTap nodes of `targetType`
 * while preserving text, ALL inline marks, direction (RTL/LTR), alignment, indent,
 * children (Subtree), and ALL popupIds without loss.
 *
 * Returns an array of replacement nodes (1 node for container targets or childless leaves;
 * `[convertedLeaf, ...childBlocks]` when converting a container with children into a leaf block
 * so NO child block or child popup is ever lost!).
 */
export function convertBlockNodeLosslessly(node, targetType, extraAttrs = {}) {
  if (!node || !targetType) return [node];

  // List container -> List container conversion (e.g. bulletList -> orderedList / taskList):
  // preserve EVERY listItem/taskItem's id, popupIds, direction, alignment, marks & sublists!
  if (LIST_CONTAINER_TYPES.has(node.type) && LIST_CONTAINER_TYPES.has(targetType)) {
    const targetItemType = targetType === "taskList" ? "taskItem" : "listItem";
    const items = (node.content || []).map((item) => ({
      type: targetItemType,
      attrs: {
        ...(item.attrs || {}),
        id: item.attrs?.id || makeId(),
        ...(targetItemType === "taskItem"
          ? { checked: Boolean(item.attrs?.checked) }
          : {}),
      },
      content: deepClone(item.content || [makeEmptyParagraph()]),
    }));
    return [
      {
        type: targetType,
        attrs: { ...(node.attrs || {}), ...extraAttrs },
        content: items,
      },
    ];
  }

  const { baseAttrs, primaryInline, childBlocks } = decomposeBlockForTurnInto(node);
  const { direction, alignment } = baseAttrs;

  if (targetType === "toggle" || targetType === "toggleHeading") {
    const toggleAttrs = {
      ...baseAttrs,
      isOpen:
        typeof extraAttrs.isOpen === "boolean"
          ? extraAttrs.isOpen
          : TOGGLE_TYPES.has(node.type)
            ? Boolean(node.attrs?.isOpen)
            : childBlocks.length > 0,
      ...(targetType === "toggleHeading"
        ? { level: extraAttrs.level || node.attrs?.level || 2 }
        : {}),
      ...extraAttrs,
    };
    const body =
      childBlocks.length > 0
        ? childBlocks
        : [makeEmptyParagraph(direction, alignment)];
    return [
      {
        type: targetType,
        attrs: toggleAttrs,
        content: [
          {
            type: "toggleSummary",
            content: primaryInline,
          },
          ...body,
        ],
      },
    ];
  }

  if (targetType === "callout") {
    const firstPara = {
      type: "paragraph",
      attrs: { id: makeId(), direction, alignment, popupIds: [] },
      content: primaryInline,
    };
    return [
      {
        type: "callout",
        attrs: {
          ...baseAttrs,
          icon: extraAttrs.icon || node.attrs?.icon || "💡",
          tone: extraAttrs.tone || node.attrs?.tone || "neutral",
          ...extraAttrs,
        },
        content: [firstPara, ...childBlocks],
      },
    ];
  }

  if (targetType === "blockquote") {
    const firstPara = {
      type: "paragraph",
      attrs: { id: makeId(), direction, alignment, popupIds: [] },
      content: primaryInline,
    };
    return [
      {
        type: "blockquote",
        attrs: { ...baseAttrs, ...extraAttrs },
        content: [firstPara, ...childBlocks],
      },
    ];
  }

  if (LIST_CONTAINER_TYPES.has(targetType)) {
    const itemType = targetType === "taskList" ? "taskItem" : "listItem";
    const itemNode = {
      type: itemType,
      attrs: {
        ...baseAttrs,
        ...(itemType === "taskItem"
          ? { checked: Boolean(node.attrs?.checked || extraAttrs.checked) }
          : {}),
      },
      content: [
        {
          type: "paragraph",
          attrs: { id: makeId(), direction, alignment, popupIds: [] },
          content: primaryInline,
        },
        ...childBlocks,
      ],
    };
    return [
      {
        type: targetType,
        attrs: {
          id: makeId(),
          direction,
          alignment,
          popupIds: [],
          ...extraAttrs,
        },
        content: [itemNode],
      },
    ];
  }

  if (targetType === "codeBlock") {
    const plain = extractPlainTextFromInline(primaryInline);
    const codeNode = {
      type: "codeBlock",
      attrs: {
        id: baseAttrs.id,
        popupIds: baseAttrs.popupIds,
        indent: baseAttrs.indent,
        direction: "ltr",
        alignment: "left",
        manualDir: false,
        language: extraAttrs.language || node.attrs?.language || "plaintext",
        ...extraAttrs,
      },
      content: plain ? [{ type: "text", text: plain }] : [],
    };
    return [codeNode, ...childBlocks];
  }

  // Leaf block target (paragraph, heading)
  const leafNode = {
    type: targetType,
    attrs: {
      ...baseAttrs,
      ...(targetType === "heading"
        ? { level: extraAttrs.level || node.attrs?.level || 1 }
        : {}),
      ...extraAttrs,
    },
    content: primaryInline,
  };
  return [leafNode, ...childBlocks];
}

/**
 * Turns ONE or MULTIPLE selected blocks (top-level or nested, including listItems/taskItems)
 * into `targetType` in a single atomic tree transform:
 * - Preserves text, inline marks, RTL/LTR direction, alignment, children, and ALL popupIds.
 * - Merges consecutive newly-created lists of the same type cleanly into a single list.
 * - Handles partial listItem selection inside an existing list by splitting the list cleanly.
 */
export function turnBlockIdsInto(
  docJson,
  rawTargetIds = [],
  targetType = "paragraph",
  extraAttrs = {},
) {
  if (!docJson || !targetType) {
    return { doc: docJson, convertedIds: [], changed: false };
  }
  const normalizedIds = normalizeFlexibleBlockSelection(docJson, rawTargetIds);
  if (normalizedIds.length === 0) {
    return { doc: docJson, convertedIds: [], changed: false };
  }

  const targetSet = new Set(normalizedIds);
  let changed = false;

  function mergeAdjacentSameLists(nodes) {
    const merged = [];
    for (const node of nodes) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        LIST_CONTAINER_TYPES.has(prev.type) &&
        prev.type === node?.type &&
        Array.isArray(prev.content) &&
        Array.isArray(node.content) &&
        !(prev.attrs?.popupIds?.length > 0) &&
        !(node.attrs?.popupIds?.length > 0)
      ) {
        prev.content.push(...node.content);
      } else {
        merged.push(node);
      }
    }
    return merged;
  }

  function transformList(nodes, parentType = "doc") {
    if (!Array.isArray(nodes)) return nodes;
    const out = [];

    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;

      // Case 1: List wrapper whose child listItem/taskItem(s) are directly targeted
      if (
        LIST_CONTAINER_TYPES.has(node.type) &&
        Array.isArray(node.content) &&
        node.content.some((li) => li?.attrs?.id && targetSet.has(li.attrs.id))
      ) {
        changed = true;
        let pendingKeptItems = [];
        const flushKept = () => {
          if (pendingKeptItems.length > 0) {
            out.push({
              ...node,
              attrs: {
                ...(node.attrs || {}),
                id: out.some((x) => x.attrs?.id === node.attrs?.id)
                  ? makeId()
                  : node.attrs?.id || makeId(),
              },
              content: pendingKeptItems,
            });
            pendingKeptItems = [];
          }
        };

        for (const item of node.content) {
          if (item?.attrs?.id && targetSet.has(item.attrs.id)) {
            flushKept();
            const converted = convertBlockNodeLosslessly(item, targetType, extraAttrs);
            out.push(...converted);
          } else {
            // Recurse into unselected item's nested children just in case
            const updatedItem = Array.isArray(item?.content)
              ? { ...item, content: transformList(item.content, item.type) }
              : item;
            pendingKeptItems.push(updatedItem);
          }
        }
        flushKept();
        continue;
      }

      // Case 2: Node itself is directly targeted
      if (node.attrs?.id && targetSet.has(node.attrs.id)) {
        changed = true;
        const converted = convertBlockNodeLosslessly(node, targetType, extraAttrs);
        if (LIST_CONTAINER_TYPES.has(parentType)) {
          out.push(...adaptNodesForContainer(converted, parentType));
        } else {
          out.push(...converted);
        }
        continue;
      }

      // Case 3: Recurse into structural containers
      if (Array.isArray(node.content) && STRUCTURAL_CONTAINER_TYPES.has(node.type)) {
        if (TOGGLE_TYPES.has(node.type)) {
          const [summary, ...body] = node.content;
          const nextBody = transformList(body, node.type);
          out.push({
            ...node,
            content: summary ? [summary, ...nextBody] : nextBody,
          });
        } else {
          out.push({
            ...node,
            content: transformList(node.content, node.type),
          });
        }
        continue;
      }

      out.push(node);
    }

    return LIST_CONTAINER_TYPES.has(parentType) ? out : mergeAdjacentSameLists(out);
  }

  const nextContent = transformList(deepClone(docJson.content || []), "doc");
  if (!changed) {
    return { doc: docJson, convertedIds: [], changed: false };
  }

  return {
    doc: {
      type: "doc",
      content: nextContent.length > 0 ? nextContent : [makeEmptyParagraph()],
    },
    convertedIds: normalizedIds,
    changed: true,
  };
}
