function makeUuid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Recursively deep-clones an array of Tiptap nodes AND all associated PopupDocuments.
 * Assigns fresh UUIDs to every block and every popup document.
 * Preserves assetId references without duplicating Storage bytes.
 *
 * @param {Array} nodes
 * @param {Array} allSourcePopups
 * @param {string} targetPageId
 * @param {string} userId
 */
export function deepCloneBlocksWithPopups(
  nodes,
  allSourcePopups = [],
  targetPageId = "",
  userId = "",
) {
  const clonedPopups = [];
  const popupById = new Map(allSourcePopups.map((p) => [p.id, p]));
  const popupsByBlockId = new Map();
  for (const pop of allSourcePopups) {
    if (!popupsByBlockId.has(pop.sourceBlockId)) {
      popupsByBlockId.set(pop.sourceBlockId, []);
    }
    popupsByBlockId.get(pop.sourceBlockId).push(pop);
  }

  function clonePopupRecursive(sourcePopup, newSourceDocId, newSourceBlockId, newParentPopupId = null) {
    const newPopupId = makeUuid();
    const newPopup = {
      ...structuredClone(sourcePopup),
      id: newPopupId,
      userId: userId || sourcePopup.userId,
      sourceDocumentId: newSourceDocId,
      sourceBlockId: newSourceBlockId,
      parentPopupDocumentId: newParentPopupId,
      contentJson: {
        type: "doc",
        content: [],
      },
      serverVersion: 1,
      updatedAt: new Date().toISOString(),
    };
    clonedPopups.push(newPopup);

    const innerNodes = Array.isArray(sourcePopup.contentJson?.content)
      ? sourcePopup.contentJson.content
      : [];
    newPopup.contentJson.content = innerNodes.map((child) =>
      cloneNodeRecursive(child, newPopupId),
    );
    return newPopupId;
  }

  function cloneNodeRecursive(node, currentDocId) {
    if (!node || typeof node !== "object") return node;
    const cloned = structuredClone(node);

    if (cloned.attrs && typeof cloned.attrs === "object") {
      const oldBlockId = cloned.attrs.id;
      const newBlockId = makeUuid();
      cloned.attrs.id = newBlockId;

      // Clone any Popups attached via attrs.popupIds or matched by sourceBlockId
      const attachedIds = Array.isArray(cloned.attrs.popupIds)
        ? cloned.attrs.popupIds
        : [];
      const matchedByBlock = oldBlockId ? popupsByBlockId.get(oldBlockId) || [] : [];

      const seenSourceIds = new Set();
      const sourcePopupsToClone = [];
      for (const pid of attachedIds) {
        if (popupById.has(pid) && !seenSourceIds.has(pid)) {
          seenSourceIds.add(pid);
          sourcePopupsToClone.push(popupById.get(pid));
        }
      }
      for (const p of matchedByBlock) {
        if (!seenSourceIds.has(p.id)) {
          seenSourceIds.add(p.id);
          sourcePopupsToClone.push(p);
        }
      }

      if (sourcePopupsToClone.length > 0) {
        const newPopupIds = [];
        for (const srcPop of sourcePopupsToClone) {
          const newPid = clonePopupRecursive(
            srcPop,
            currentDocId,
            newBlockId,
            srcPop.parentPopupDocumentId ? currentDocId : null,
          );
          newPopupIds.push(newPid);
        }
        cloned.attrs.popupIds = newPopupIds;
      }
    }

    if (Array.isArray(cloned.content)) {
      cloned.content = cloned.content.map((child) =>
        cloneNodeRecursive(child, currentDocId),
      );
    }

    return cloned;
  }

  const clonedNodes = (nodes || []).map((n) => cloneNodeRecursive(n, targetPageId));
  return { clonedNodes, clonedPopups };
}

export function collectBlockIdsFromNodes(nodes) {
  const ids = [];
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (node.attrs?.id) ids.push(node.attrs.id);
    if (Array.isArray(node.content)) {
      for (const c of node.content) walk(c);
    }
  }
  for (const n of nodes || []) walk(n);
  return ids;
}
