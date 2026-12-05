import { isEmptyParagraphNode, makeEmptyParagraph } from "@/lib/editor/blockOperations.js";

const LIST_CONTAINER_TYPES = new Set(["bulletList", "orderedList", "taskList"]);
const LIST_ITEM_TYPES = new Set(["listItem", "taskItem"]);
const TOGGLE_TYPES = new Set(["toggle", "toggleHeading"]);
const CONTAINER_BLOCK_TYPES = new Set([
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

function getEffectiveAncestors(byId, entry) {
  if (!entry) return [];
  return entry.ancestorIds.filter(
    (ancId) => !LIST_CONTAINER_TYPES.has(byId.get(ancId)?.type),
  );
}

export function getEffectiveParentId(byId, entry) {
  const effAnc = getEffectiveAncestors(byId, entry);
  return effAnc.length > 0 ? effAnc[effAnc.length - 1] : null;
}

export function isListContainerType(type) {
  return LIST_CONTAINER_TYPES.has(type);
}

function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `blk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Walks a Tiptap document JSON and indexes every block node with its ancestors,
 * parent container type, depth, and pre-order position.
 */
export function buildBlockTreeIndex(docJson) {
  const byId = new Map();
  const orderedIds = [];

  function walk(nodes, parentId = null, parentNode = null, ancestors = [], depth = 0) {
    if (!Array.isArray(nodes)) return;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node || typeof node !== "object") continue;
      if (node.type === "toggleSummary" || node.type === "text" || node.type === "hardBreak") {
        continue;
      }

      const id = node.attrs?.id || null;
      const isListItemPrimaryParagraph =
        parentNode &&
        LIST_ITEM_TYPES.has(parentNode.type) &&
        node.type === "paragraph" &&
        i === 0;

      const nextAncestors = id ? [...ancestors, id] : ancestors;

      if (id && !isListItemPrimaryParagraph) {
        byId.set(id, {
          id,
          node,
          type: node.type,
          parentId,
          parentType: parentNode?.type || "doc",
          parentNode,
          ancestorIds: ancestors,
          depth,
          indexInParent: i,
        });
        orderedIds.push(id);
      } else if (id && isListItemPrimaryParagraph) {
        // Still record for cursor lookup, mapped back to its owning listItem
        byId.set(id, {
          id,
          node,
          type: node.type,
          parentId,
          parentType: parentNode?.type || "doc",
          parentNode,
          ancestorIds: ancestors,
          depth,
          indexInParent: i,
          owningBlockId: parentId,
        });
      }

      if (Array.isArray(node.content) && CONTAINER_BLOCK_TYPES.has(node.type)) {
        walk(node.content, id || parentId, node, nextAncestors, depth + 1);
      }
    }
  }

  walk(docJson?.content || [], null, docJson, [], 0);
  return { byId, orderedIds };
}

/**
 * Maps any internal block ID (such as the inner paragraph of a listItem)
 * to its user-selectable Notion block ID.
 */
export function resolveSelectableBlockId(docJson, rawBlockId) {
  if (!rawBlockId) return null;
  const { byId } = buildBlockTreeIndex(docJson);
  const entry = byId.get(rawBlockId);
  if (!entry) return null;
  return entry.owningBlockId || entry.id;
}

/**
 * Returns the nearest selectable parent block ID for Esc-expansion (Notion behavior:
 * 1st Esc selects nested block -> 2nd Esc expands up to parent toggle/callout/list).
 */
export function getSelectableParentId(docJson, blockId) {
  const { byId } = buildBlockTreeIndex(docJson);
  const entry = byId.get(blockId);
  if (!entry) return null;

  for (let i = entry.ancestorIds.length - 1; i >= 0; i--) {
    const ancId = entry.ancestorIds[i];
    const anc = byId.get(ancId);
    if (!anc) continue;
    // Skip transparent bulletList/orderedList/taskList wrapper if inside a toggle/callout,
    // OR select the list container if it is top-level
    if (LIST_CONTAINER_TYPES.has(anc.type) && anc.depth > 0) {
      continue;
    }
    return anc.id;
  }
  return null;
}

/**
 * Normalizes a set of raw selected block IDs following exact Notion tree rules:
 * 1. Maps inner listItem paragraphs to their owning listItem.
 * 2. Deduplicates descendants whenever an ancestor is already selected (parent absorbs children).
 * 3. If selection spans across different containers (e.g. a nested child inside a toggle
 *    AND an outside sibling block), promotes nested items up to their top-level ancestor
 *    so the copied/deleted selection is always structurally clean like Notion.
 * 4. Returns IDs in strict document pre-order.
 */
export function normalizeSelectedBlockIds(docJson, rawSelectedIds = []) {
  if (!Array.isArray(rawSelectedIds) || rawSelectedIds.length === 0) return [];
  const { byId, orderedIds } = buildBlockTreeIndex(docJson);

  const mapped = [];
  for (const rawId of rawSelectedIds) {
    const entry = byId.get(rawId);
    if (!entry) continue;
    const resolvedId = entry.owningBlockId || entry.id;
    if (resolvedId && !mapped.includes(resolvedId)) {
      mapped.push(resolvedId);
    }
  }
  if (mapped.length === 0) return [];

  // Step 1: Drop any node whose ancestor is also selected (parent already includes children)
  const mappedSet = new Set(mapped);
  let deduped = mapped.filter((id) => {
    const entry = byId.get(id);
    if (!entry) return false;
    return !entry.ancestorIds.some((ancId) => mappedSet.has(ancId));
  });

  // Step 2: Ensure selected blocks share a single effective Notion container cleanly.
  // List wrappers (bulletList / orderedList / taskList) are transparent so individual list items
  // can be selected alongside sibling blocks (or a toggle) without swallowing the entire list.
  // Crossing a real Notion container boundary (toggle, toggleHeading, callout, blockquote, parent listItem)
  // promotes nested items only up to the direct children of their Lowest Common Ancestor container.
  const parentIds = new Set(
    deduped.map((id) => getEffectiveParentId(byId, byId.get(id))),
  );
  if (parentIds.size > 1) {
    const firstEffAnc = getEffectiveAncestors(byId, byId.get(deduped[0]));
    let lcaId = null;
    for (let k = firstEffAnc.length - 1; k >= 0; k--) {
      const candidate = firstEffAnc[k];
      if (deduped.every((id) => getEffectiveAncestors(byId, byId.get(id)).includes(candidate))) {
        lcaId = candidate;
        break;
      }
    }

    const promoted = new Set();
    for (const id of deduped) {
      const entry = byId.get(id);
      if (!entry) continue;
      const effAnc = getEffectiveAncestors(byId, entry);
      if (lcaId) {
        const lcaIdx = effAnc.indexOf(lcaId);
        const childOfLca =
          lcaIdx !== -1 && lcaIdx + 1 < effAnc.length
            ? effAnc[lcaIdx + 1]
            : entry.id;
        promoted.add(childOfLca);
      } else {
        const topId = effAnc.length > 0 ? effAnc[0] : entry.id;
        promoted.add(topId);
      }
    }
    deduped = [...promoted];
  }

  // Step 3: Return strictly in pre-order document sequence
  const finalSet = new Set(deduped);
  return orderedIds.filter((id) => finalSet.has(id));
}

/**
 * Extracts valid top-level/pasteable Tiptap JSON nodes for Copy / Cut / Duplicate
 * from any combination of parent blocks, nested blocks, nested list items, or parent+children.
 * - Selected parent blocks (toggle, toggleHeading, callout, blockquote, list) include ALL children.
 * - Contiguous selected listItem / taskItem nodes are automatically wrapped in their matching
 *   bulletList / orderedList / taskList container so pasting works anywhere in any page or toggle.
 */
export function extractClipboardNodesFromSelection(docJson, rawSelectedIds = []) {
  const normalizedIds = normalizeSelectedBlockIds(docJson, rawSelectedIds);
  if (normalizedIds.length === 0) return [];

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
      // Group contiguous sibling list items from the same list container into one valid list node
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

/**
 * Recursively removes selected block IDs from anywhere in the document tree
 * (top-level or nested) while keeping the Tiptap schema 100% valid.
 */
export function removeBlockIdsFromDoc(docJson, rawSelectedIds = []) {
  const normalizedIds = normalizeSelectedBlockIds(docJson, rawSelectedIds);
  if (normalizedIds.length === 0) return deepClone(docJson);
  const removeSet = new Set(normalizedIds);

  function pruneList(nodes) {
    if (!Array.isArray(nodes)) return [];
    const out = [];
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      if (node.attrs?.id && removeSet.has(node.attrs.id)) {
        continue;
      }

      if (Array.isArray(node.content) && CONTAINER_BLOCK_TYPES.has(node.type)) {
        if (TOGGLE_TYPES.has(node.type)) {
          const [summary, ...body] = node.content;
          const nextBody = pruneList(body);
          out.push({
            ...node,
            content: summary ? [summary, ...nextBody] : nextBody,
          });
        } else if (LIST_CONTAINER_TYPES.has(node.type)) {
          const nextItems = pruneList(node.content);
          if (nextItems.length > 0) {
            out.push({ ...node, content: nextItems });
          }
        } else if (LIST_ITEM_TYPES.has(node.type)) {
          const nextChildren = pruneList(node.content);
          if (nextChildren.length > 0) {
            out.push({ ...node, content: nextChildren });
          }
        } else {
          // callout / blockquote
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

  const nextContent = pruneList(deepClone(docJson?.content || []));
  return {
    type: "doc",
    content: nextContent.length > 0 ? nextContent : [makeEmptyParagraph()],
  };
}

/**
 * Unwraps cloned wrapper lists into raw listItems when inserting inside a matching list container.
 */
function adaptNodesForParent(nodes, parentType) {
  if (!LIST_CONTAINER_TYPES.has(parentType)) return nodes;
  const adapted = [];
  for (const n of nodes) {
    if (n.type === parentType && Array.isArray(n.content)) {
      adapted.push(...n.content);
    } else if (LIST_ITEM_TYPES.has(n.type)) {
      adapted.push(n);
    } else {
      const itemType = parentType === "taskList" ? "taskItem" : "listItem";
      adapted.push({
        type: itemType,
        attrs: { id: makeId(), ...(itemType === "taskItem" ? { checked: false } : {}) },
        content: [n],
      });
    }
  }
  return adapted;
}

/**
 * Duplicates selected blocks right after the last selected sibling inside the same parent
 * (works identically for top-level blocks, nested blocks inside toggles/callouts, and list items).
 */
export function duplicateBlockIdsInDoc(docJson, rawSelectedIds = [], clonedNodes = []) {
  const normalizedIds = normalizeSelectedBlockIds(docJson, rawSelectedIds);
  if (normalizedIds.length === 0 || !clonedNodes.length) {
    return { doc: deepClone(docJson), insertedIds: [] };
  }

  const lastId = normalizedIds[normalizedIds.length - 1];
  const hasMixedNonList = clonedNodes.some((n) => !LIST_CONTAINER_TYPES.has(n.type));
  let insertedIds = [];

  function insertAfterLast(nodes, parentType = "doc") {
    if (!Array.isArray(nodes)) return { nodes, inserted: false };
    const idx = nodes.findIndex((n) => n?.attrs?.id === lastId);
    if (idx !== -1) {
      const toInsert = adaptNodesForParent(deepClone(clonedNodes), parentType);
      insertedIds = toInsert.map((n) => n.attrs?.id).filter(Boolean);
      return {
        nodes: [...nodes.slice(0, idx + 1), ...toInsert, ...nodes.slice(idx + 1)],
        inserted: true,
      };
    }

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (
        hasMixedNonList &&
        LIST_CONTAINER_TYPES.has(n?.type) &&
        !LIST_CONTAINER_TYPES.has(parentType) &&
        Array.isArray(n.content)
      ) {
        const itemIdx = n.content.findIndex((item) => item?.attrs?.id === lastId);
        if (itemIdx !== -1) {
          const toInsert = deepClone(clonedNodes);
          insertedIds = toInsert.map((x) => x.attrs?.id).filter(Boolean);
          const beforeItems = n.content.slice(0, itemIdx + 1);
          const afterItems = n.content.slice(itemIdx + 1);
          const replacement = [{ ...n, content: beforeItems }, ...toInsert];
          if (afterItems.length > 0) {
            replacement.push({ ...n, attrs: { ...(n.attrs || {}), id: makeId() }, content: afterItems });
          }
          return {
            nodes: [...nodes.slice(0, i), ...replacement, ...nodes.slice(i + 1)],
            inserted: true,
          };
        }
      }

      if (Array.isArray(n?.content) && CONTAINER_BLOCK_TYPES.has(n.type)) {
        const res = insertAfterLast(n.content, n.type);
        if (res.inserted) {
          const copy = [...nodes];
          copy[i] = { ...n, content: res.nodes };
          return { nodes: copy, inserted: true };
        }
      }
    }
    return { nodes, inserted: false };
  }

  const res = insertAfterLast(deepClone(docJson?.content || []), "doc");
  return {
    doc: { type: "doc", content: res.nodes },
    insertedIds,
  };
}

/**
 * Pastes copied/cut block nodes into the document tree at ANY nesting depth:
 * - When `selectedIds` is non-empty: replaces the selected blocks in-place inside their parent.
 * - Otherwise, locates `cursorBlockId` anywhere in the tree (top-level or nested inside
 *   toggle / toggleHeading / callout / blockquote / listItem):
 *   - Replaces an empty paragraph (or empty listItem) with the pasted nodes.
 *   - Otherwise inserts the pasted nodes immediately after the cursor's block inside that container.
 */
export function pasteNodesIntoDoc(
  docJson,
  { selectedIds = [], cursorBlockId = null, nodes = [] } = {},
) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { doc: deepClone(docJson), insertedIds: [] };
  }

  const normalizedSel = normalizeSelectedBlockIds(docJson, selectedIds);
  const cloned = deepClone(nodes);
  let insertedIds = [];

  // Mode 1: Replace selected blocks in-place inside their owning container
  if (normalizedSel.length > 0) {
    const selSet = new Set(normalizedSel);
    const firstId = normalizedSel[0];

    function replaceSelectedInList(list, parentType = "doc") {
      if (!Array.isArray(list)) return { list, replaced: false };
      const firstIdx = list.findIndex((n) => n?.attrs?.id === firstId);
      if (firstIdx !== -1) {
        const adapted = adaptNodesForParent(cloned, parentType);
        insertedIds = adapted.map((n) => n.attrs?.id).filter(Boolean);
        const out = [];
        for (let i = 0; i < list.length; i++) {
          const item = list[i];
          if (i === firstIdx) {
            out.push(...adapted);
          }
          if (!selSet.has(item?.attrs?.id)) {
            out.push(item);
          }
        }
        return { list: out, replaced: true };
      }

      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        if (Array.isArray(n?.content) && CONTAINER_BLOCK_TYPES.has(n.type)) {
          const res = replaceSelectedInList(n.content, n.type);
          if (res.replaced) {
            const copy = [...list];
            copy[i] = { ...n, content: res.list };
            return { list: copy, replaced: true };
          }
        }
      }
      return { list, replaced: false };
    }

    const res = replaceSelectedInList(deepClone(docJson?.content || []), "doc");
    if (res.replaced) {
      return {
        doc: {
          type: "doc",
          content: res.list.length > 0 ? res.list : [makeEmptyParagraph()],
        },
        insertedIds,
      };
    }
  }

  // Mode 2: Insert at cursor block's exact nesting level
  const resolvedCursorId = resolveSelectableBlockId(docJson, cursorBlockId);

  function insertAtCursor(list, parentType = "doc") {
    if (!Array.isArray(list)) return { list, inserted: false };
    const idx = resolvedCursorId
      ? list.findIndex((n) => n?.attrs?.id === resolvedCursorId)
      : -1;

    if (idx !== -1) {
      const target = list[idx];
      const adapted = adaptNodesForParent(cloned, parentType);
      insertedIds = adapted.map((n) => n.attrs?.id).filter(Boolean);

      const isEmptyListItem =
        LIST_ITEM_TYPES.has(target.type) &&
        Array.isArray(target.content) &&
        target.content.length === 1 &&
        isEmptyParagraphNode(target.content[0]);

      if (isEmptyParagraphNode(target) || isEmptyListItem) {
        return {
          list: [...list.slice(0, idx), ...adapted, ...list.slice(idx + 1)],
          inserted: true,
        };
      }

      return {
        list: [...list.slice(0, idx + 1), ...adapted, ...list.slice(idx + 1)],
        inserted: true,
      };
    }

    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (Array.isArray(n?.content) && CONTAINER_BLOCK_TYPES.has(n.type)) {
        const res = insertAtCursor(n.content, n.type);
        if (res.inserted) {
          const copy = [...list];
          copy[i] = { ...n, content: res.list };
          return { list: copy, inserted: true };
        }
      }
    }
    return { list, inserted: false };
  }

  const baseContent = deepClone(docJson?.content || []);
  const res = insertAtCursor(baseContent, "doc");
  if (res.inserted) {
    return { doc: { type: "doc", content: res.list }, insertedIds };
  }

  // Fallback: append at root
  insertedIds = cloned.map((n) => n.attrs?.id).filter(Boolean);
  return {
    doc: { type: "doc", content: [...baseContent, ...cloned] },
    insertedIds,
  };
}

function findContainerChain(rootDoc, targetParentId) {
  if (!targetParentId) return [rootDoc];
  function walk(node, chain) {
    if (!Array.isArray(node?.content)) return null;
    for (const child of node.content) {
      if (!child || typeof child !== "object") continue;
      if (child.attrs?.id === targetParentId) {
        return [...chain, child];
      }
      if (CONTAINER_BLOCK_TYPES.has(child.type)) {
        const res = walk(child, [...chain, child]);
        if (res) return res;
      }
    }
    return null;
  }
  return walk(rootDoc, [rootDoc]);
}

function appendItemsIntoSublist(targetItem, listType, listAttrs, items) {
  if (!Array.isArray(targetItem.content)) targetItem.content = [];
  const last = targetItem.content[targetItem.content.length - 1];
  if (last && last.type === listType && Array.isArray(last.content)) {
    last.content.push(...items);
  } else {
    targetItem.content.push({
      type: listType,
      attrs: { ...(listAttrs || {}), id: makeId() },
      content: items,
    });
  }
}

/**
 * Indents (nests) selected sibling blocks into the preceding sibling item or toggle/callout,
 * mirroring Notion's Tab behavior for whole-block selections.
 */
export function indentBlockIds(docJson, rawSelectedIds = []) {
  const normalizedIds = normalizeSelectedBlockIds(docJson, rawSelectedIds);
  if (normalizedIds.length === 0) return { doc: docJson, movedIds: [] };

  const { byId } = buildBlockTreeIndex(docJson);
  const firstEntry = byId.get(normalizedIds[0]);
  if (!firstEntry) return { doc: docJson, movedIds: [] };

  const commonParentId = firstEntry.parentId || null;
  if (!normalizedIds.every((id) => (byId.get(id)?.parentId || null) === commonParentId)) {
    return { doc: docJson, movedIds: [] };
  }

  const nextDoc = deepClone(docJson);
  const chain = findContainerChain(nextDoc, commonParentId);
  if (!chain) return { doc: docJson, movedIds: [] };

  const container = chain[chain.length - 1];
  const grand = chain.length >= 2 ? chain[chain.length - 2] : null;
  if (!Array.isArray(container.content)) return { doc: docJson, movedIds: [] };

  const selectedSet = new Set(normalizedIds);
  const indices = [];
  const selectedNodes = [];
  container.content.forEach((n, idx) => {
    if (selectedSet.has(n?.attrs?.id)) {
      indices.push(idx);
      selectedNodes.push(n);
    }
  });
  if (indices.length === 0) return { doc: docJson, movedIds: [] };

  const startIdx = indices[0];
  const movedIds = selectedNodes.map((n) => n.attrs?.id).filter(Boolean);

  if (LIST_CONTAINER_TYPES.has(container.type)) {
    if (startIdx > 0) {
      const prevItem = container.content[startIdx - 1];
      container.content = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
      appendItemsIntoSublist(prevItem, container.type, container.attrs, selectedNodes);
      return { doc: nextDoc, movedIds };
    }

    if (grand && Array.isArray(grand.content)) {
      const containerIdx = grand.content.indexOf(container);
      if (containerIdx > 0) {
        const prevBlock = grand.content[containerIdx - 1];
        if (LIST_CONTAINER_TYPES.has(prevBlock.type) && prevBlock.content?.length > 0) {
          container.content = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
          if (container.content.length === 0) {
            grand.content.splice(containerIdx, 1);
          }
          const prevLastItem = prevBlock.content[prevBlock.content.length - 1];
          appendItemsIntoSublist(prevLastItem, container.type, container.attrs, selectedNodes);
          return { doc: nextDoc, movedIds };
        }

        if (
          TOGGLE_TYPES.has(prevBlock.type) ||
          prevBlock.type === "callout" ||
          prevBlock.type === "blockquote"
        ) {
          if (TOGGLE_TYPES.has(prevBlock.type)) {
            prevBlock.attrs = { ...(prevBlock.attrs || {}), isOpen: true };
          }
          container.content = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
          if (container.content.length === 0) {
            grand.content.splice(containerIdx, 1);
          }
          appendItemsIntoSublist(prevBlock, container.type, container.attrs, selectedNodes);
          return { doc: nextDoc, movedIds };
        }
      }
    }
    return { doc: docJson, movedIds: [] };
  }

  if (startIdx > 0) {
    const prevBlock = container.content[startIdx - 1];
    if (TOGGLE_TYPES.has(prevBlock.type)) {
      prevBlock.attrs = { ...(prevBlock.attrs || {}), isOpen: true };
      container.content = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
      if (!Array.isArray(prevBlock.content)) prevBlock.content = [];
      prevBlock.content.push(...selectedNodes);
      return { doc: nextDoc, movedIds };
    }
    if (prevBlock.type === "callout" || prevBlock.type === "blockquote") {
      container.content = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
      if (!Array.isArray(prevBlock.content)) prevBlock.content = [];
      prevBlock.content.push(...selectedNodes);
      return { doc: nextDoc, movedIds };
    }
    if (LIST_CONTAINER_TYPES.has(prevBlock.type) && prevBlock.content?.length > 0) {
      const prevLastItem = prevBlock.content[prevBlock.content.length - 1];
      container.content = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
      if (!Array.isArray(prevLastItem.content)) prevLastItem.content = [];
      prevLastItem.content.push(...selectedNodes);
      return { doc: nextDoc, movedIds };
    }
  }

  return { doc: docJson, movedIds: [] };
}

/**
 * Outdents (lifts) selected nested blocks one level up toward their parent container,
 * mirroring Notion's Shift+Tab behavior for whole-block selections.
 */
export function outdentBlockIds(docJson, rawSelectedIds = []) {
  const normalizedIds = normalizeSelectedBlockIds(docJson, rawSelectedIds);
  if (normalizedIds.length === 0) return { doc: docJson, movedIds: [] };

  const { byId } = buildBlockTreeIndex(docJson);
  const firstEntry = byId.get(normalizedIds[0]);
  if (!firstEntry) return { doc: docJson, movedIds: [] };

  const commonParentId = firstEntry.parentId || null;
  if (!normalizedIds.every((id) => (byId.get(id)?.parentId || null) === commonParentId)) {
    return { doc: docJson, movedIds: [] };
  }

  const nextDoc = deepClone(docJson);
  const chain = findContainerChain(nextDoc, commonParentId);
  if (!chain || chain.length < 2) return { doc: docJson, movedIds: [] };

  const container = chain[chain.length - 1];
  const grand = chain[chain.length - 2];
  const greatGrand = chain.length >= 3 ? chain[chain.length - 3] : null;
  if (!Array.isArray(container.content) || !Array.isArray(grand.content)) {
    return { doc: docJson, movedIds: [] };
  }

  const selectedSet = new Set(normalizedIds);
  const indices = [];
  const selectedNodes = [];
  container.content.forEach((n, idx) => {
    if (selectedSet.has(n?.attrs?.id)) {
      indices.push(idx);
      selectedNodes.push(n);
    }
  });
  if (indices.length === 0) return { doc: docJson, movedIds: [] };

  const startIdx = indices[0];
  const endIdx = indices[indices.length - 1];
  const movedIds = selectedNodes.map((n) => n.attrs?.id).filter(Boolean);

  if (LIST_CONTAINER_TYPES.has(container.type)) {
    const beforeItems = container.content.slice(0, startIdx);
    const trailingItems = container.content.slice(endIdx + 1);
    const middleGapUnselected = [];
    for (let i = startIdx + 1; i < endIdx; i++) {
      const n = container.content[i];
      if (!selectedSet.has(n?.attrs?.id)) middleGapUnselected.push(n);
    }
    const afterItems = [...middleGapUnselected, ...trailingItems];

    if (LIST_ITEM_TYPES.has(grand.type) && greatGrand && Array.isArray(greatGrand.content)) {
      const containerIdxInGrand = grand.content.indexOf(container);
      const grandIdxInGreat = greatGrand.content.indexOf(grand);
      if (beforeItems.length > 0) {
        container.content = beforeItems;
      } else {
        grand.content.splice(containerIdxInGrand, 1);
      }

      if (afterItems.length > 0) {
        const lastMoved = selectedNodes[selectedNodes.length - 1];
        if (!Array.isArray(lastMoved.content)) lastMoved.content = [];
        lastMoved.content.push({
          type: container.type,
          attrs: { ...(container.attrs || {}), id: makeId() },
          content: afterItems,
        });
      }

      if (selectedNodes[0]?.type === grand.type) {
        greatGrand.content.splice(grandIdxInGreat + 1, 0, ...selectedNodes);
        return { doc: nextDoc, movedIds };
      }

      const adapted = adaptNodesForParent(selectedNodes, greatGrand.type);
      const adaptedIds = adapted.map((n) => n.attrs?.id).filter(Boolean);
      greatGrand.content.splice(grandIdxInGreat + 1, 0, ...adapted);
      return { doc: nextDoc, movedIds: adaptedIds };
    }

    // Top-level list inside doc / toggle / callout: lift selected items out as blocks
    const containerIdx = grand.content.indexOf(container);
    const replacement = [];
    if (beforeItems.length > 0) {
      replacement.push({ ...container, content: beforeItems });
    }
    const unwrappedIds = [];
    for (const item of selectedNodes) {
      for (const child of item.content || []) {
        if (!child.attrs?.id) {
          child.attrs = { ...(child.attrs || {}), id: makeId() };
        }
        unwrappedIds.push(child.attrs.id);
        replacement.push(child);
      }
    }
    if (afterItems.length > 0) {
      replacement.push({
        ...container,
        attrs: { ...(container.attrs || {}), id: makeId() },
        content: afterItems,
      });
    }
    grand.content.splice(containerIdx, 1, ...replacement);
    return { doc: nextDoc, movedIds: unwrappedIds };
  }

  if (
    TOGGLE_TYPES.has(container.type) ||
    container.type === "callout" ||
    container.type === "blockquote"
  ) {
    const containerIdx = grand.content.indexOf(container);
    container.content = container.content.filter((n) => !selectedSet.has(n?.attrs?.id));
    if (
      (container.type === "callout" || container.type === "blockquote") &&
      container.content.length === 0
    ) {
      grand.content.splice(containerIdx, 1, ...selectedNodes);
    } else {
      grand.content.splice(containerIdx + 1, 0, ...selectedNodes);
    }
    return { doc: nextDoc, movedIds };
  }

  return { doc: docJson, movedIds: [] };
}
