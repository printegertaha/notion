import { extractAssetIdsFromJson, extractSummarySnippetFromDoc } from "@/lib/community/assetHelpers.js";

/**
 * Finds a single block node anywhere inside a Tiptap JSON tree by `attrs.id === blockId`.
 * Returns a deep clone of that node or null if not found.
 */
export function findBlockNodeById(node, targetBlockId) {
  if (!node || !targetBlockId) return null;
  if (node.attrs?.id === targetBlockId) {
    return structuredClone(node);
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      const found = findBlockNodeById(child, targetBlockId);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Collects every `attrs.id` present inside a node subtree.
 */
export function collectBlockIdsInSubtree(node, outSet = new Set()) {
  if (!node) return outSet;
  if (typeof node.attrs?.id === "string" && node.attrs.id) {
    outSet.add(node.attrs.id);
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      collectBlockIdsInSubtree(child, outSet);
    }
  }
  return outSet;
}

/**
 * Wraps an isolated block node cleanly in a valid top-level Tiptap `doc`.
 * If the extracted block is a `listItem` or `taskItem`, wraps it in a matching list container.
 */
function wrapExtractedBlockAsDoc(blockNode) {
  if (!blockNode) return { type: "doc", content: [{ type: "paragraph" }] };
  if (blockNode.type === "listItem") {
    return {
      type: "doc",
      content: [{ type: "bulletList", content: [blockNode] }],
    };
  }
  if (blockNode.type === "taskItem") {
    return {
      type: "doc",
      content: [{ type: "taskList", content: [blockNode] }],
    };
  }
  return {
    type: "doc",
    content: [blockNode],
  };
}

/**
 * Extracts a standalone, strictly-isolated Tiptap document for a single shared block
 * (e.g., a Toggle List with all its nested children + any `i` popups attached to blocks
 * INSIDE that subtree, and nested child popups of those popups).
 *
 * Guarantees ZERO leakage of sibling blocks, unrelated popups, or unrelated assets.
 */
export function extractBlockSubtree({ contentJson, blockId, popups = [] }) {
  const targetNode = findBlockNodeById(contentJson, blockId);
  if (!targetNode) return null;

  const doc = wrapExtractedBlockAsDoc(targetNode);
  const allowedBlockIds = collectBlockIdsInSubtree(targetNode, new Set());

  // 1. Direct popups attached to any block inside the extracted subtree
  const includedPopupIds = new Set();
  const queue = [];

  for (const pop of popups) {
    if (
      pop &&
      !pop.parentPopupDocumentId &&
      allowedBlockIds.has(pop.sourceBlockId)
    ) {
      includedPopupIds.add(pop.id);
      queue.push(pop);
    }
  }

  // 2. Recursively include nested child popups whose parent is already included
  while (queue.length > 0) {
    const current = queue.shift();
    for (const pop of popups) {
      if (
        pop &&
        pop.parentPopupDocumentId === current.id &&
        !includedPopupIds.has(pop.id)
      ) {
        includedPopupIds.add(pop.id);
        queue.push(pop);
      }
    }
  }

  const scopedPopups = popups.filter((p) => p && includedPopupIds.has(p.id));

  // 3. Collect ONLY asset IDs referenced inside the extracted subtree or its scoped popups
  const assetSet = new Set();
  extractAssetIdsFromJson(doc, assetSet);
  for (const pop of scopedPopups) {
    extractAssetIdsFromJson(pop.contentJson, assetSet);
  }

  // 4. Derive a clean default title from the first text line of the block
  const derivedTitle = extractSummarySnippetFromDoc(doc, 80) || "مقطع مشترك";

  return {
    doc,
    blockIds: Array.from(allowedBlockIds),
    popups: scopedPopups,
    assetIds: Array.from(assetSet),
    derivedTitle,
  };
}
