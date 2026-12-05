/**
 * Pure recursive helpers for finding and attaching/removing explanation popups
 * on ANY block or nested element inside a Tiptap document JSON tree.
 */

export function findBlockNodeById(node, targetId) {
  if (!node || !targetId) return null;
  if (node.attrs?.id === targetId) return node;
  if (!Array.isArray(node.content)) return null;
  for (const child of node.content) {
    const found = findBlockNodeById(child, targetId);
    if (found) return found;
  }
  return null;
}

export function attachPopupIdToBlock(docJson, targetId, popupId) {
  if (!docJson || !targetId || !popupId) return docJson;

  function visit(node) {
    let changed = false;
    let nextAttrs = node.attrs;

    if (node.attrs?.id === targetId) {
      const prevIds = Array.isArray(node.attrs.popupIds) ? node.attrs.popupIds : [];
      if (!prevIds.includes(popupId)) {
        nextAttrs = { ...node.attrs, popupIds: [...prevIds, popupId] };
        changed = true;
      }
    }

    let nextContent = node.content;
    if (Array.isArray(node.content)) {
      const mapped = node.content.map((child) => visit(child));
      if (mapped.some((m, i) => m !== node.content[i])) {
        nextContent = mapped;
        changed = true;
      }
    }

    if (!changed) return node;
    return {
      ...node,
      ...(nextAttrs !== undefined ? { attrs: nextAttrs } : {}),
      ...(nextContent !== undefined ? { content: nextContent } : {}),
    };
  }

  return visit(docJson);
}

export function removePopupIdFromBlock(docJson, targetId, popupId) {
  if (!docJson || !targetId || !popupId) return docJson;

  function visit(node) {
    let changed = false;
    let nextAttrs = node.attrs;

    if (node.attrs?.id === targetId && Array.isArray(node.attrs.popupIds)) {
      const filtered = node.attrs.popupIds.filter((id) => id !== popupId);
      if (filtered.length !== node.attrs.popupIds.length) {
        nextAttrs = { ...node.attrs, popupIds: filtered };
        changed = true;
      }
    }

    let nextContent = node.content;
    if (Array.isArray(node.content)) {
      const mapped = node.content.map((child) => visit(child));
      if (mapped.some((m, i) => m !== node.content[i])) {
        nextContent = mapped;
        changed = true;
      }
    }

    if (!changed) return node;
    return {
      ...node,
      ...(nextAttrs !== undefined ? { attrs: nextAttrs } : {}),
      ...(nextContent !== undefined ? { content: nextContent } : {}),
    };
  }

  return visit(docJson);
}

export const POPUP_MIN_WIDTH = 360;
export const POPUP_MIN_HEIGHT = 280;

function extractNodeText(node) {
  if (!node || typeof node !== "object") return "";
  if (node.type === "text" && typeof node.text === "string") {
    return node.text;
  }
  if (!Array.isArray(node.content)) return "";
  return node.content.map(extractNodeText).join("");
}

/**
 * Returns true when a block contains non-whitespace text or meaningful non-text media/data
 * (used to gate Ctrl+I popup creation so empty or space-only blocks do not open a popup).
 */
export function hasNonWhitespaceBlockContent(node) {
  if (!node || typeof node !== "object") return false;
  if (extractNodeText(node).trim().length > 0) return true;

  const attrs = node.attrs || {};
  if (
    (node.type === "imageBlock" ||
      node.type === "videoBlock" ||
      node.type === "audioBlock") &&
    Boolean(attrs.assetId || attrs.url)
  ) {
    return true;
  }
  if (node.type === "fileBlock" && Array.isArray(attrs.files) && attrs.files.length > 0) {
    return true;
  }
  if (node.type === "mathBlock" && String(attrs.latex || "").trim().length > 0) {
    return true;
  }
  if (
    (node.type === "bookmarkBlock" || node.type === "embedBlock") &&
    Boolean(attrs.url)
  ) {
    return true;
  }
  return false;
}

/**
 * Clamps a popup window rect to safe viewport bounds while respecting minimum readable dimensions.
 */
export function clampPopupRect(rect, viewportW = 1280, viewportH = 800) {
  const safeW = Math.max(260, viewportW || 1280);
  const safeH = Math.max(240, viewportH || 800);
  const minW = Math.min(POPUP_MIN_WIDTH, Math.max(240, safeW - 16));
  const minH = Math.min(POPUP_MIN_HEIGHT, Math.max(220, safeH - 16));
  const maxW = Math.max(minW, safeW - 16);
  const maxH = Math.max(minH, safeH - 16);

  const width = Math.min(maxW, Math.max(minW, Math.round(rect?.width ?? 580)));
  const height = Math.min(maxH, Math.max(minH, Math.round(rect?.height ?? 500)));

  const minX = 8 - width + 120;
  const maxX = Math.max(8, safeW - 120);
  const x = Math.min(maxX, Math.max(minX, Math.round(rect?.x ?? 8)));

  const maxY = Math.max(8, safeH - 48);
  const y = Math.min(maxY, Math.max(8, Math.round(rect?.y ?? 48)));

  return { x, y, width, height };
}

/**
 * Computes initial cascading floating window position and size for popup layer `index`.
 */
export function computeInitialPopupRect(index = 0, viewportW = 1280, viewportH = 800) {
  const safeW = Math.max(260, viewportW || 1280);
  const safeH = Math.max(240, viewportH || 800);
  const width = Math.min(620, Math.max(POPUP_MIN_WIDTH, safeW - 32));
  const height = Math.min(540, Math.max(POPUP_MIN_HEIGHT, safeH - 96));
  const cascade = (Math.max(0, index) % 6) * 28;
  const baseX = Math.max(16, Math.round((safeW - width) / 2) + cascade - 28);
  const baseY = Math.max(48, Math.round((safeH - height) / 2) + cascade - 20);
  return clampPopupRect({ x: baseX, y: baseY, width, height }, safeW, safeH);
}

/**
 * Resizes a popup window across any of 8 edges/corners while enforcing minimum size limits.
 */
export function applyPopupResize(
  startRect,
  edge,
  dx,
  dy,
  viewportW = 1280,
  viewportH = 800,
) {
  const safeW = Math.max(260, viewportW || 1280);
  const safeH = Math.max(240, viewportH || 800);
  const minW = Math.min(POPUP_MIN_WIDTH, Math.max(240, safeW - 16));
  const minH = Math.min(POPUP_MIN_HEIGHT, Math.max(220, safeH - 16));
  const maxW = Math.max(minW, safeW - 16);
  const maxH = Math.max(minH, safeH - 16);

  let { x, y, width, height } = startRect;

  if (edge.includes("w")) {
    const right = startRect.x + startRect.width;
    const maxWestW = Math.min(maxW, Math.max(minW, right - 8));
    width = Math.min(maxWestW, Math.max(minW, Math.round(startRect.width - dx)));
    x = right - width;
  } else if (edge.includes("e")) {
    const maxEastW = Math.min(maxW, Math.max(minW, safeW - 8 - startRect.x));
    width = Math.min(maxEastW, Math.max(minW, Math.round(startRect.width + dx)));
  }

  if (edge.includes("n")) {
    const bottom = startRect.y + startRect.height;
    const maxNorthH = Math.min(maxH, Math.max(minH, bottom - 8));
    height = Math.min(maxNorthH, Math.max(minH, Math.round(startRect.height - dy)));
    y = bottom - height;
  } else if (edge.includes("s")) {
    const maxSouthH = Math.min(maxH, Math.max(minH, safeH - 8 - startRect.y));
    height = Math.min(maxSouthH, Math.max(minH, Math.round(startRect.height + dy)));
  }

  return { x, y, width, height };
}

/**
 * Returns true when the pointer hovers in the top-center middle third close-all zone.
 */
export function isPointInTopCenterCloseZone(clientX, clientY, viewportW) {
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY) || !viewportW) {
    return false;
  }
  return (
    clientY >= 0 &&
    clientY <= 72 &&
    clientX >= viewportW / 3 &&
    clientX <= (viewportW * 2) / 3
  );
}

/**
 * Determines whether a rubber-band marquee drag starting outside text blocks
 * belongs to this editor instance (keeps popups and main page isolated).
 */
export function canStartMarqueeTarget({
  isPopup,
  documentId,
  targetPopupBodyId,
  targetPopupWindowId,
  isBlockedTarget,
}) {
  if (isBlockedTarget) return false;
  if (isPopup) {
    return Boolean(documentId && targetPopupBodyId === documentId);
  }
  return !targetPopupWindowId;
}

/**
 * Collects every block ID present anywhere inside a Tiptap document JSON tree.
 */
export function collectAllBlockIdsFromDoc(docJson) {
  const ids = new Set();
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (typeof node.attrs?.id === "string" && node.attrs.id.length > 0) {
      ids.add(node.attrs.id);
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  }
  walk(docJson);
  return ids;
}

/**
 * Returns true if any block ID from `beforeDoc` no longer exists in `nextDoc`.
 */
export function hasRemovedBlockIds(beforeDoc, nextDoc) {
  if (!beforeDoc || !nextDoc) return false;
  const beforeIds = collectAllBlockIdsFromDoc(beforeDoc);
  if (beforeIds.size === 0) return false;
  const nextIds = collectAllBlockIdsFromDoc(nextDoc);
  for (const id of beforeIds) {
    if (!nextIds.has(id)) return true;
  }
  return false;
}

/**
 * Given root popup IDs, finds all those popups plus every nested child/grandchild popup
 * whose `parentPopupDocumentId` or `sourceDocumentId` descends from them.
 */
export function collectDescendantPopups(rootPopupIds, allUserPopups = []) {
  const roots = Array.from(rootPopupIds || []).filter(Boolean);
  if (!roots.length || !Array.isArray(allUserPopups) || !allUserPopups.length) {
    return [];
  }

  const seenIds = new Set(roots);
  const queue = [...roots];
  const byId = new Map();

  for (const pop of allUserPopups) {
    if (pop?.id && seenIds.has(pop.id)) {
      byId.set(pop.id, pop);
    }
  }

  while (queue.length > 0) {
    const parentId = queue.shift();
    for (const pop of allUserPopups) {
      if (!pop?.id || seenIds.has(pop.id)) continue;
      if (
        pop.parentPopupDocumentId === parentId ||
        pop.sourceDocumentId === parentId
      ) {
        seenIds.add(pop.id);
        byId.set(pop.id, pop);
        queue.push(pop.id);
      }
    }
  }

  return Array.from(byId.values());
}

/**
 * Computes all orphaned popups for `sourceDocumentId` (plus nested child popups)
 * after blocks were deleted from that document.
 */
export function collectOrphanedPopupCascade({
  sourceDocumentId,
  survivingBlockIds,
  allUserPopups = [],
}) {
  if (!sourceDocumentId || !Array.isArray(allUserPopups) || !allUserPopups.length) {
    return [];
  }
  const surviving =
    survivingBlockIds instanceof Set
      ? survivingBlockIds
      : new Set(survivingBlockIds || []);

  const rootOrphanIds = allUserPopups
    .filter(
      (p) =>
        p?.sourceDocumentId === sourceDocumentId &&
        p?.sourceBlockId &&
        !surviving.has(p.sourceBlockId),
    )
    .map((p) => p.id)
    .filter(Boolean);

  if (!rootOrphanIds.length) return [];
  return collectDescendantPopups(rootOrphanIds, allUserPopups);
}

/**
 * Determines which open popups should close on an outside pointerdown.
 * - Locked popups (`isLocked === true`) never close on outside click.
 * - Clicking inside a popup protects that popup and its ancestor popups in the stack.
 * - Clicking a block's `i` trigger avoids immediately closing its own popup before click runs.
 */
export function resolvePopupsToCloseOnOutsideClick(
  popupStack = [],
  { clickedPopupId = null, clickedTriggerBlockId = null } = {},
) {
  if (!Array.isArray(popupStack) || popupStack.length === 0) return [];

  const byId = new Map();
  for (const p of popupStack) {
    if (p?.id) byId.set(p.id, p);
  }

  const protectedIds = new Set();
  let cursor = clickedPopupId;
  while (cursor && !protectedIds.has(cursor)) {
    protectedIds.add(cursor);
    const cur = byId.get(cursor);
    if (!cur) break;
    const parentCandidate =
      cur.parentPopupDocumentId && byId.has(cur.parentPopupDocumentId)
        ? cur.parentPopupDocumentId
        : cur.sourceDocumentId && byId.has(cur.sourceDocumentId)
          ? cur.sourceDocumentId
          : null;
    cursor = parentCandidate;
  }

  return popupStack
    .filter(
      (p) =>
        p?.id &&
        !p.isLocked &&
        !protectedIds.has(p.id) &&
        !(clickedTriggerBlockId && p.sourceBlockId === clickedTriggerBlockId),
    )
    .map((p) => p.id);
}
