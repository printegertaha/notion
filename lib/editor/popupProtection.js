import { makeEmptyParagraph } from "@/lib/editor/blockOperations.js";
import { collectAllBlockIdsFromDoc } from "@/lib/editor/popupHelpers.js";

function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `blk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Collects every popupId referenced in `attrs.popupIds` across the entire document tree
 * in strict document pre-order (supporting multiple popupIds on a single block AND
 * deeply nested subtrees).
 */
export function collectAllPopupIdsFromDoc(docJson) {
  const ordered = [];
  const seen = new Set();

  function walk(node) {
    if (!node || typeof node !== "object") return;
    const pids = node.attrs?.popupIds;
    if (Array.isArray(pids)) {
      for (const pid of pids) {
        if (typeof pid === "string" && pid.length > 0 && !seen.has(pid)) {
          seen.add(pid);
          ordered.push(pid);
        }
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  }

  walk(docJson);
  return ordered;
}

/**
 * Collects every popupId referenced inside any block whose `attrs.id` is in `targetBlockIds`
 * (including all descendants inside those blocks).
 */
export function collectPopupIdsWithinBlockIds(docJson, targetBlockIds = []) {
  const targetSet = new Set((targetBlockIds || []).filter(Boolean));
  if (!docJson || targetSet.size === 0) return [];

  const found = [];
  const seen = new Set();

  function walk(node, insideTarget) {
    if (!node || typeof node !== "object") return;
    const isMatch = Boolean(node.attrs?.id && targetSet.has(node.attrs.id));
    const active = insideTarget || isMatch;
    if (active && Array.isArray(node.attrs?.popupIds)) {
      for (const pid of node.attrs.popupIds) {
        if (typeof pid === "string" && pid.length > 0 && !seen.has(pid)) {
          seen.add(pid);
          found.push(pid);
        }
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child, active);
      }
    }
  }

  walk(docJson, false);
  return found;
}

/**
 * Fast pure check: returns true if any popupId in `beforeDoc` is missing from `nextDoc`.
 */
export function hasMissingDirectPopupIds(beforeDoc, nextDoc) {
  if (!beforeDoc || !nextDoc) return false;
  const prev = collectAllPopupIdsFromDoc(beforeDoc);
  if (prev.length === 0) return false;
  const nextSet = new Set(collectAllPopupIdsFromDoc(nextDoc));
  return prev.some((pid) => !nextSet.has(pid));
}

/**
 * Collects every block ID in strict document pre-order.
 */
function collectOrderedBlockIdsFromDoc(docJson) {
  const ordered = [];
  const seen = new Set();

  function walk(node) {
    if (!node || typeof node !== "object") return;
    const bid = node.attrs?.id;
    if (typeof bid === "string" && bid.length > 0 && !seen.has(bid)) {
      seen.add(bid);
      ordered.push(bid);
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  }

  walk(docJson);
  return ordered;
}

/**
 * Computes the exact ordered list of popupIds that DISAPPEARED from the document
 * between `beforeDoc` and `nextDoc` (`prevPopupIds - nextPopupIds`):
 * - Strictly excludes `manuallyDeletedPopupIds` (explicit manual user deletion of a Popup).
 * - Strictly excludes `skipPopupIds`.
 * - NEVER triggers on Drag & Drop, Turn Into, Indent/Outdent, or Backspace merge because
 *   all `popupIds` remain present in `nextDoc`!
 * - Supports multiple `popupIds` on the same block AND nested subtrees in document pre-order.
 * - Includes fallback detection for legacy DB popups linked only by `sourceBlockId`
 *   when that `sourceBlockId` disappeared from `nextDoc`.
 */
export function findMissingPopupIds({
  beforeDoc,
  nextDoc,
  documentId = null,
  documentPopups = [],
  manuallyDeletedPopupIds = [],
  skipPopupIds = [],
}) {
  if (!beforeDoc || !nextDoc) return [];

  const manualSet = new Set((manuallyDeletedPopupIds || []).filter(Boolean));
  const skipSet = new Set((skipPopupIds || []).filter(Boolean));
  const nextPopupSet = new Set(collectAllPopupIdsFromDoc(nextDoc));
  const prevPopupIds = collectAllPopupIdsFromDoc(beforeDoc);

  const missing = [];
  const seenMissing = new Set();

  // 1. Primary detection: `prevPopupIds - nextPopupIds` in strict document pre-order
  for (const pid of prevPopupIds) {
    if (!nextPopupSet.has(pid) && !manualSet.has(pid) && !skipSet.has(pid)) {
      seenMissing.add(pid);
      missing.push(pid);
    }
  }

  // 2. Fallback detection: popups in DB tied to `sourceBlockId` that vanished from `nextDoc`
  if (documentId && Array.isArray(documentPopups) && documentPopups.length > 0) {
    const beforeOrderedBlocks = collectOrderedBlockIdsFromDoc(beforeDoc);
    const nextBlockSet = collectAllBlockIdsFromDoc(nextDoc);
    const removedBlockOrder = new Map();
    beforeOrderedBlocks.forEach((bid, idx) => {
      if (!nextBlockSet.has(bid)) {
        removedBlockOrder.set(bid, idx);
      }
    });

    if (removedBlockOrder.size > 0) {
      const legacyCandidates = documentPopups
        .filter(
          (p) =>
            p?.id &&
            p.sourceDocumentId === documentId &&
            p.sourceBlockId &&
            removedBlockOrder.has(p.sourceBlockId) &&
            !nextPopupSet.has(p.id) &&
            !manualSet.has(p.id) &&
            !skipSet.has(p.id) &&
            !seenMissing.has(p.id),
        )
        .toSorted(
          (a, b) =>
            (removedBlockOrder.get(a.sourceBlockId) ?? 0) -
            (removedBlockOrder.get(b.sourceBlockId) ?? 0),
        );

      for (const pop of legacyCandidates) {
        seenMissing.add(pop.id);
        missing.push(pop.id);
      }
    }
  }

  return missing;
}

/**
 * Formats the rescued Toggle title starting strictly with `ⓘ ` followed by the
 * original Info Popup title (e.g. `ⓘ العنوان`).
 */
export function formatRescuedToggleTitle(rawTitle, fallbackTitle = "Info") {
  const trimmed = String(rawTitle || "").trim();
  const base = trimmed || String(fallbackTitle || "Info").trim() || "Info";
  if (base.startsWith("ⓘ ")) return base;
  if (base.startsWith("ⓘ")) return `ⓘ ${base.slice(1).trim()}`;
  return `ⓘ ${base}`;
}

/**
 * Converts a single PopupDocument record into a valid TipTap `toggle` block node
 * preserving its title (`ⓘ <Title>`) and ALL body content in exact original order.
 * Avoids block ID collisions with `existingBlockIds` while tracking `blockIdRemap`
 * so any nested Level-2 popups attached to blocks inside this popup remain valid.
 */
export function buildRescuedToggleForPopup(
  popupRecord,
  {
    existingBlockIds = new Set(),
    defaultDirection = "rtl",
    defaultAlignment = "right",
    fallbackTitle = "Info",
  } = {},
) {
  const usedIds = new Set(existingBlockIds);
  const blockIdRemap = new Map();

  function cloneAndEnsureUniqueIds(node) {
    if (!node || typeof node !== "object") return node;
    const copy = structuredClone(node);
    if (copy.attrs && typeof copy.attrs === "object" && "id" in copy.attrs) {
      const oldId = copy.attrs.id;
      if (!oldId || usedIds.has(oldId)) {
        const freshId = makeId();
        if (oldId) blockIdRemap.set(oldId, freshId);
        copy.attrs.id = freshId;
        usedIds.add(freshId);
      } else {
        usedIds.add(oldId);
      }
    }
    if (Array.isArray(copy.content)) {
      copy.content = copy.content.map(cloneAndEnsureUniqueIds);
    }
    return copy;
  }

  const rawBody = Array.isArray(popupRecord?.contentJson?.content)
    ? popupRecord.contentJson.content
    : [];
  const clonedBody = rawBody.map(cloneAndEnsureUniqueIds).filter(Boolean);

  const firstDir = clonedBody[0]?.attrs?.direction || defaultDirection;
  const firstAlign = clonedBody[0]?.attrs?.alignment || defaultAlignment;
  const toggleId = makeId();
  usedIds.add(toggleId);

  const titleText = formatRescuedToggleTitle(popupRecord?.title, fallbackTitle);
  const toggleNode = {
    type: "toggle",
    attrs: {
      id: toggleId,
      isOpen: false,
      direction: firstDir,
      alignment: firstAlign,
      popupIds: [],
    },
    content: [
      {
        type: "toggleSummary",
        content: [{ type: "text", text: titleText }],
      },
      ...(clonedBody.length > 0
        ? clonedBody
        : [makeEmptyParagraph(firstDir, firstAlign)]),
    ],
  };

  return {
    toggleNode,
    toggleId,
    blockIdRemap,
    usedIds,
  };
}

/**
 * Pure Info Popup Protection transform:
 * Detects every Info Popup whose parent block was deleted (`prevPopupIds - nextPopupIds`)
 * and converts each one atomically into a `toggle` block appended at the end of `nextDoc`
 * (works identically for main pages AND `isPopup` documents).
 *
 * Returns:
 * - `doc`: updated document JSON with rescued `toggle` node(s) appended at the end
 * - `rescuedCount`: number of rescued popups
 * - `rescuedToggleIds`: IDs of newly appended Toggle nodes
 * - `removedPopups`: full snapshots of converted PopupDocument records (for atomic Undo!)
 * - `updatedPopups`: `{ before, after }` pairs for any nested Level-2 popups re-parented into `documentId`
 */
export function rescueMissingPopupsIntoDoc({
  beforeDoc,
  nextDoc,
  documentId,
  parentPopupId = null,
  documentPopups = [],
  allUserPopups = [],
  manuallyDeletedPopupIds = [],
  skipPopupIds = [],
  fallbackTitle = "Info",
}) {
  const missingIds = findMissingPopupIds({
    beforeDoc,
    nextDoc,
    documentId,
    documentPopups,
    manuallyDeletedPopupIds,
    skipPopupIds,
  });

  if (missingIds.length === 0) {
    return {
      doc: nextDoc,
      rescuedCount: 0,
      rescuedToggleIds: [],
      removedPopups: [],
      updatedPopups: [],
    };
  }

  const popupById = new Map();
  for (const p of allUserPopups || []) {
    if (p?.id) popupById.set(p.id, p);
  }
  for (const p of documentPopups || []) {
    if (p?.id) popupById.set(p.id, p);
  }

  const existingIds = collectAllBlockIdsFromDoc(nextDoc);
  const rescuedToggles = [];
  const rescuedToggleIds = [];
  const removedPopups = [];
  const updatedPopups = [];
  const allPops =
    allUserPopups && allUserPopups.length > 0 ? allUserPopups : documentPopups;

  for (const pid of missingIds) {
    const popupRecord = popupById.get(pid);
    if (!popupRecord) continue;

    const { toggleNode, toggleId, blockIdRemap, usedIds } =
      buildRescuedToggleForPopup(popupRecord, {
        existingBlockIds: existingIds,
        fallbackTitle,
      });

    for (const id of usedIds) existingIds.add(id);
    rescuedToggles.push(toggleNode);
    rescuedToggleIds.push(toggleId);
    removedPopups.push(structuredClone(popupRecord));

    // Re-parent any direct nested Level-2 popups inside `popupRecord` so they stay
    // alive and attached to their rescued blocks inside `documentId`!
    for (const childPop of allPops || []) {
      if (!childPop?.id || childPop.id === popupRecord.id) continue;
      if (
        childPop.sourceDocumentId === popupRecord.id ||
        childPop.parentPopupDocumentId === popupRecord.id
      ) {
        const remappedBlockId =
          blockIdRemap.get(childPop.sourceBlockId) || childPop.sourceBlockId;
        const afterChild = {
          ...structuredClone(childPop),
          sourceDocumentId:
            childPop.sourceDocumentId === popupRecord.id
              ? documentId
              : childPop.sourceDocumentId,
          parentPopupDocumentId:
            childPop.parentPopupDocumentId === popupRecord.id
              ? parentPopupId
              : childPop.parentPopupDocumentId,
          sourceBlockId: remappedBlockId,
          localRevision: (childPop.localRevision || 0) + 1,
          updatedAt: new Date().toISOString(),
        };
        updatedPopups.push({
          before: structuredClone(childPop),
          after: afterChild,
        });
      }
    }
  }

  if (rescuedToggles.length === 0) {
    return {
      doc: nextDoc,
      rescuedCount: 0,
      rescuedToggleIds: [],
      removedPopups: [],
      updatedPopups: [],
    };
  }

  const baseContent = Array.isArray(nextDoc?.content)
    ? structuredClone(nextDoc.content)
    : [];

  return {
    doc: {
      ...nextDoc,
      type: "doc",
      content: [...baseContent, ...rescuedToggles],
    },
    rescuedCount: rescuedToggles.length,
    rescuedToggleIds,
    removedPopups,
    updatedPopups,
  };
}
