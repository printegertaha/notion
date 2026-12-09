import { Extension } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { Selection, TextSelection } from "@tiptap/pm/state";
import {
  collectVisibleTextblocks,
  createNotionNavigationPlugin,
  mergePopupIds,
} from "@/lib/editor/navigationHelpers.js";
import { resolveTwoStageSelectAll } from "@/lib/editor/selectionHelpers.js";

const LIST_ITEM_NAMES = new Set(["listItem", "taskItem"]);
const LIST_WRAPPER_NAMES = new Set(["bulletList", "orderedList", "taskList"]);
const NESTING_CONTAINER_NAMES = new Set([
  "toggle",
  "toggleHeading",
  "callout",
  "blockquote",
]);
const TOGGLE_NAMES = new Set(["toggle", "toggleHeading"]);
const MAX_BLOCK_INDENT = 6;

function isInsideTable($pos) {
  for (let d = $pos.depth; d >= 1; d--) {
    const name = $pos.node(d).type.name;
    if (LIST_ITEM_NAMES.has(name)) return false;
    if (name === "tableCell" || name === "tableHeader") return true;
  }
  return false;
}

function findEnclosingListItem($pos) {
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d);
    if (node.type.name === "tableCell" || node.type.name === "tableHeader") {
      return null;
    }
    if (LIST_ITEM_NAMES.has(node.type.name) && d >= 2) {
      const listNode = $pos.node(d - 1);
      if (LIST_WRAPPER_NAMES.has(listNode.type.name)) {
        return {
          depth: d,
          node,
          pos: $pos.before(d),
          listDepth: d - 1,
          listNode,
          listPos: $pos.before(d - 1),
          itemIndex: $pos.index(d - 1),
        };
      }
    }
  }
  return null;
}

function hasAncestorListItem($pos, aboveDepth) {
  for (let d = aboveDepth - 1; d >= 1; d--) {
    const name = $pos.node(d).type.name;
    if (name === "tableCell" || name === "tableHeader") return false;
    if (LIST_ITEM_NAMES.has(name)) return true;
  }
  return false;
}

function collectRebinds(sourcePopupIds, fromBlockId, toBlockId) {
  if (!Array.isArray(sourcePopupIds) || !sourcePopupIds.length) return [];
  if (!toBlockId || fromBlockId === toBlockId) return [];
  return sourcePopupIds
    .filter((id) => typeof id === "string" && id.length > 0)
    .map((popupId) => ({
      popupId,
      fromBlockId: fromBlockId || null,
      toBlockId,
    }));
}

function attachRebindsMeta(tr, rebinds) {
  if (!rebinds || rebinds.length === 0) return tr;
  const prev = tr.getMeta("noshaPopupRebinds") || [];
  return tr.setMeta("noshaPopupRebinds", [...prev, ...rebinds]);
}

function indentCodeBlock(editor) {
  const { state, view } = editor;
  const { selection } = state;
  const { $from, $to } = selection;
  if ($from.parent.type.name !== "codeBlock" || !$from.sameParent($to)) {
    return false;
  }
  if (selection.empty) {
    view.dispatch(state.tr.insertText("  ", $from.pos, $to.pos).scrollIntoView());
    return true;
  }
  const blockStart = $from.start($from.depth);
  const fullText = $from.parent.textContent;
  const relStart = $from.parentOffset;
  const relEnd = $to.parentOffset;
  const lineStart = fullText.lastIndexOf("\n", Math.max(0, relStart - 1)) + 1;
  const selectedSlice = fullText.slice(lineStart, relEnd);
  const lines = selectedSlice.split("\n");
  const indented = lines.map((line) => `  ${line}`).join("\n");
  const fromAbs = blockStart + lineStart;
  const toAbs = blockStart + relEnd;
  let tr = state.tr.insertText(indented, fromAbs, toAbs);
  const newFrom = Math.min(tr.doc.content.size, $from.pos + 2);
  const newTo = Math.min(tr.doc.content.size, $to.pos + lines.length * 2);
  tr.setSelection(TextSelection.create(tr.doc, newFrom, newTo));
  view.dispatch(tr.scrollIntoView());
  return true;
}

function outdentCodeBlock(editor) {
  const { state, view } = editor;
  const { selection } = state;
  const { $from, $to } = selection;
  if ($from.parent.type.name !== "codeBlock" || !$from.sameParent($to)) {
    return false;
  }
  const blockStart = $from.start($from.depth);
  const fullText = $from.parent.textContent;
  const relStart = $from.parentOffset;
  const relEnd = $to.parentOffset;
  const lineStart = fullText.lastIndexOf("\n", Math.max(0, relStart - 1)) + 1;
  const selectedSlice = fullText.slice(lineStart, relEnd);
  const lines = selectedSlice.split("\n");
  let removedBeforeStart = 0;
  let totalRemoved = 0;
  const outdented = lines
    .map((line, i) => {
      const m = line.match(/^( {1,2}|\t)/);
      if (!m) return line;
      const cut = m[1].length;
      if (i === 0) removedBeforeStart = Math.min(cut, Math.max(0, relStart - lineStart));
      totalRemoved += cut;
      return line.slice(cut);
    })
    .join("\n");

  if (totalRemoved === 0) return true;
  const fromAbs = blockStart + lineStart;
  const toAbs = blockStart + relEnd;
  let tr = state.tr.insertText(outdented, fromAbs, toAbs);
  const newFrom = Math.max(blockStart, $from.pos - removedBeforeStart);
  const newTo = Math.max(newFrom, $to.pos - totalRemoved);
  tr.setSelection(TextSelection.create(tr.doc, newFrom, newTo));
  view.dispatch(tr.scrollIntoView());
  return true;
}

function sinkFirstListItemsIntoPrevSibling(editor, listInfo) {
  const { state, view } = editor;
  const { selection } = state;
  const { $from, $to } = selection;
  const { listDepth, listNode, listPos } = listInfo;
  if (listDepth < 1) return false;

  const containerDepth = listDepth - 1;
  const container = $from.node(containerDepth);
  const listIndex = $from.index(containerDepth);
  if (listIndex === 0) return false;

  const prevSibling = container.child(listIndex - 1);
  const prevPos = listPos - prevSibling.nodeSize;
  const prevName = prevSibling.type.name;

  const startIdx = $from.index(listDepth);
  let endIdx = startIdx;
  if (!selection.empty && $to.depth >= listDepth && $to.before(listDepth) === listPos) {
    endIdx = Math.max(startIdx, $to.index(listDepth));
  }

  let itemsStart = listPos + 1;
  for (let i = 0; i < startIdx; i++) {
    itemsStart += listNode.child(i).nodeSize;
  }
  let itemsEnd = itemsStart;
  const movedItems = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const item = listNode.child(i);
    movedItems.push(item);
    itemsEnd += item.nodeSize;
  }
  if (movedItems.length === 0) return false;

  const removeWholeList = startIdx === 0 && endIdx === listNode.childCount - 1;
  const deleteFrom = removeWholeList ? listPos : itemsStart;
  const deleteTo = removeWholeList ? listPos + listNode.nodeSize : itemsEnd;
  const relFrom = Math.max(0, $from.pos - itemsStart);
  const selSpan = Math.max(0, $to.pos - $from.pos);

  if (LIST_WRAPPER_NAMES.has(prevName) && prevSibling.childCount > 0) {
    const prevLastItem = prevSibling.lastChild;
    if (!prevLastItem) return false;
    const nestedWrapper = listNode.type.create(null, movedItems);
    if (!prevLastItem.canReplace(prevLastItem.childCount, prevLastItem.childCount, Fragment.from(nestedWrapper))) {
      return false;
    }

    const trailingSublist =
      prevLastItem.lastChild && prevLastItem.lastChild.type === listNode.type;
    const insertPos = listPos - 2 - (trailingSublist ? 1 : 0);
    const fragment = trailingSublist
      ? Fragment.fromArray(movedItems)
      : Fragment.from(nestedWrapper);
    const extraOpen = trailingSublist ? 0 : 1;

    let tr = state.tr.delete(deleteFrom, deleteTo);
    tr = tr.insert(insertPos, fragment);
    const targetFrom = Math.min(tr.doc.content.size, Math.max(1, insertPos + extraOpen + relFrom));
    if (selection.empty) {
      tr.setSelection(Selection.near(tr.doc.resolve(targetFrom)));
    } else {
      const targetTo = Math.min(tr.doc.content.size, Math.max(targetFrom, targetFrom + selSpan));
      tr.setSelection(TextSelection.between(tr.doc.resolve(targetFrom), tr.doc.resolve(targetTo)));
    }
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  if (NESTING_CONTAINER_NAMES.has(prevName)) {
    const nestedWrapper = listNode.type.create(null, movedItems);
    if (!prevSibling.canReplace(prevSibling.childCount, prevSibling.childCount, Fragment.from(nestedWrapper))) {
      return false;
    }

    const trailingSameList =
      prevSibling.lastChild && prevSibling.lastChild.type === listNode.type;
    const insertPos = listPos - 1 - (trailingSameList ? 1 : 0);
    const fragment = trailingSameList
      ? Fragment.fromArray(movedItems)
      : Fragment.from(nestedWrapper);
    const extraOpen = trailingSameList ? 0 : 1;

    let tr = state.tr.delete(deleteFrom, deleteTo);
    tr = tr.insert(insertPos, fragment);
    if (TOGGLE_NAMES.has(prevName) && !prevSibling.attrs?.isOpen) {
      tr = tr.setNodeMarkup(prevPos, undefined, {
        ...prevSibling.attrs,
        isOpen: true,
      });
    }
    const targetFrom = Math.min(tr.doc.content.size, Math.max(1, insertPos + extraOpen + relFrom));
    if (selection.empty) {
      tr.setSelection(Selection.near(tr.doc.resolve(targetFrom)));
    } else {
      const targetTo = Math.min(tr.doc.content.size, Math.max(targetFrom, targetFrom + selSpan));
      tr.setSelection(TextSelection.between(tr.doc.resolve(targetFrom), tr.doc.resolve(targetTo)));
    }
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  return false;
}

function tryNestBlockAtDepth(editor, blockDepth) {
  const { state, view } = editor;
  const { $from } = state.selection;
  if (blockDepth < 1) return false;

  const parentDepth = blockDepth - 1;
  const parentNode = $from.node(parentDepth);
  const idx = $from.index(parentDepth);
  if (idx === 0) return false;

  const blockNode = $from.node(blockDepth);
  if (blockNode.type.name === "toggleSummary") return false;

  const prevSibling = parentNode.child(idx - 1);
  const prevName = prevSibling.type.name;
  const blockPos = $from.before(blockDepth);
  const blockEnd = $from.after(blockDepth);
  const prevPos = blockPos - prevSibling.nodeSize;
  const relFrom = Math.max(0, $from.pos - blockPos);

  if (TOGGLE_NAMES.has(prevName)) {
    if (!prevSibling.canReplace(prevSibling.childCount, prevSibling.childCount, Fragment.from(blockNode))) {
      return false;
    }
    const insertPos = blockPos - 1;
    let tr = state.tr.delete(blockPos, blockEnd).insert(insertPos, blockNode);
    if (!prevSibling.attrs?.isOpen) {
      tr = tr.setNodeMarkup(prevPos, undefined, {
        ...prevSibling.attrs,
        isOpen: true,
      });
    }
    const nextPos = Math.min(tr.doc.content.size, Math.max(1, insertPos + relFrom));
    tr.setSelection(Selection.near(tr.doc.resolve(nextPos)));
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  if (prevName === "callout" || prevName === "blockquote") {
    if (!prevSibling.canReplace(prevSibling.childCount, prevSibling.childCount, Fragment.from(blockNode))) {
      return false;
    }
    const insertPos = blockPos - 1;
    let tr = state.tr.delete(blockPos, blockEnd).insert(insertPos, blockNode);
    const nextPos = Math.min(tr.doc.content.size, Math.max(1, insertPos + relFrom));
    tr.setSelection(Selection.near(tr.doc.resolve(nextPos)));
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  if (LIST_WRAPPER_NAMES.has(prevName) && prevSibling.childCount > 0) {
    const prevLastItem = prevSibling.lastChild;
    if (
      prevLastItem &&
      prevLastItem.canReplace(prevLastItem.childCount, prevLastItem.childCount, Fragment.from(blockNode))
    ) {
      const insertPos = blockPos - 2;
      let tr = state.tr.delete(blockPos, blockEnd).insert(insertPos, blockNode);
      const nextPos = Math.min(tr.doc.content.size, Math.max(1, insertPos + relFrom));
      tr.setSelection(Selection.near(tr.doc.resolve(nextPos)));
      view.dispatch(tr.scrollIntoView());
      return true;
    }
  }

  // Fallback for non-container siblings (e.g. paragraph under paragraph/heading):
  // increment logical indent level up to prevSibling.indent + 1 (capped at MAX_BLOCK_INDENT)
  if (blockNode.attrs && "indent" in blockNode.attrs) {
    const curIndent = Number(blockNode.attrs.indent || 0);
    const prevIndent = Number(prevSibling.attrs?.indent || 0);
    if (curIndent <= prevIndent && curIndent < MAX_BLOCK_INDENT) {
      const tr = state.tr.setNodeMarkup(blockPos, undefined, {
        ...blockNode.attrs,
        indent: curIndent + 1,
      });
      view.dispatch(tr.scrollIntoView());
      return true;
    }
  }

  return false;
}

function tryLiftBlockFromContainer(editor, blockDepth, minContainerDepth = 1) {
  const { state, view } = editor;
  const { $from } = state.selection;
  const containerDepth = blockDepth - 1;
  if (containerDepth < minContainerDepth) return false;

  const container = $from.node(containerDepth);
  const cName = container.type.name;
  if (!NESTING_CONTAINER_NAMES.has(cName) && !LIST_ITEM_NAMES.has(cName)) {
    return false;
  }

  const blockNode = $from.node(blockDepth);
  const blockIndex = $from.index(containerDepth);
  if (TOGGLE_NAMES.has(cName) && blockIndex === 0) {
    return false;
  }
  if (LIST_ITEM_NAMES.has(cName) && blockIndex === 0) {
    return false;
  }

  const blockPos = $from.before(blockDepth);
  const blockEnd = $from.after(blockDepth);
  const containerPos = $from.before(containerDepth);
  const containerEnd = $from.after(containerDepth);
  const relFrom = Math.max(0, $from.pos - blockPos);
  const grandDepth = containerDepth - 1;
  const grandContainer = $from.node(grandDepth);
  const containerIdxInGrand = $from.index(grandDepth);

  if (LIST_ITEM_NAMES.has(cName)) {
    // Lifting a non-primary block out of a listItem/taskItem:
    // If the list itself is nested inside an outer listItem/taskItem, lift into that outer item;
    // otherwise split the list and place blockNode as a plain sibling block right after the item.
    const listDepth = grandDepth;
    if (listDepth >= 1 && LIST_WRAPPER_NAMES.has(grandContainer.type.name)) {
      const outerDepth = listDepth - 1;
      const outerContainer = $from.node(outerDepth);
      const listIdxInOuter = $from.index(outerDepth);
      const listPos = $from.before(listDepth);
      const listEnd = $from.after(listDepth);

      // Build updated list item without blockNode
      const remainingItemChildren = [];
      for (let i = 0; i < container.childCount; i++) {
        if (i !== blockIndex) remainingItemChildren.push(container.child(i));
      }
      const updatedItem = container.type.create(container.attrs, remainingItemChildren);

      const beforeItems = [];
      for (let i = 0; i < containerIdxInGrand; i++) {
        beforeItems.push(grandContainer.child(i));
      }
      beforeItems.push(updatedItem);

      const afterItems = [];
      for (let i = containerIdxInGrand + 1; i < grandContainer.childCount; i++) {
        afterItems.push(grandContainer.child(i));
      }

      const replacement = [
        grandContainer.type.create(grandContainer.attrs, beforeItems),
        blockNode,
      ];
      if (afterItems.length > 0) {
        replacement.push(
          grandContainer.type.create(
            { ...grandContainer.attrs, id: null, popupIds: [] },
            afterItems,
          ),
        );
      }

      if (
        outerContainer.canReplace(
          listIdxInOuter,
          listIdxInOuter + 1,
          Fragment.fromArray(replacement),
        )
      ) {
        const tr = state.tr.replaceWith(listPos, listEnd, replacement);
        const insertedBlockPos = listPos + replacement[0].nodeSize;
        const nextPos = Math.min(
          tr.doc.content.size,
          Math.max(1, insertedBlockPos + relFrom),
        );
        tr.setSelection(Selection.near(tr.doc.resolve(nextPos)));
        view.dispatch(tr.scrollIntoView());
        return true;
      }
    }

    const wrappedItem = container.type.create(null, blockNode);
    if (!grandContainer.canReplace(containerIdxInGrand + 1, containerIdxInGrand + 1, Fragment.from(wrappedItem))) {
      return false;
    }
    let tr = state.tr.insert(containerEnd, wrappedItem).delete(blockPos, blockEnd);
    const nextPos = Math.min(tr.doc.content.size, Math.max(1, containerEnd - blockNode.nodeSize + 1 + relFrom));
    tr.setSelection(Selection.near(tr.doc.resolve(nextPos)));
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  if (!grandContainer.canReplace(containerIdxInGrand + 1, containerIdxInGrand + 1, Fragment.from(blockNode))) {
    return false;
  }

  if ((cName === "callout" || cName === "blockquote") && container.childCount === 1) {
    let tr = state.tr.replaceWith(containerPos, containerEnd, blockNode);
    const nextPos = Math.min(tr.doc.content.size, Math.max(1, containerPos + relFrom));
    tr.setSelection(Selection.near(tr.doc.resolve(nextPos)));
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  if ((cName === "callout" || cName === "blockquote") && blockIndex === 0) {
    let tr = state.tr.delete(blockPos, blockEnd).insert(containerPos, blockNode);
    const nextPos = Math.min(tr.doc.content.size, Math.max(1, containerPos + relFrom));
    tr.setSelection(Selection.near(tr.doc.resolve(nextPos)));
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  let tr = state.tr.insert(containerEnd, blockNode).delete(blockPos, blockEnd);
  const nextPos = Math.min(tr.doc.content.size, Math.max(1, containerEnd - blockNode.nodeSize + relFrom));
  tr.setSelection(Selection.near(tr.doc.resolve(nextPos)));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/**
 * Peels a listItem or taskItem out of its enclosing bulletList / orderedList / taskList
 * into a plain paragraph (+ any nested child blocks), preserving id, direction, alignment,
 * colors, and ALL popupIds (re-binding listItem popups to the resulting paragraph).
 */
function peelListItemToParagraph(editor, listInfo) {
  const { state, view } = editor;
  const { $from } = state.selection;
  const paragraphType = state.schema.nodes.paragraph;
  if (!paragraphType) return false;

  const { listDepth, listNode, listPos, itemIndex, node: itemNode } = listInfo;
  const primaryPara = itemNode.firstChild;
  if (!primaryPara || primaryPara.type.name !== "paragraph") return false;

  const outerDepth = listDepth - 1;
  const outerContainer = $from.node(outerDepth);
  const listIdxInOuter = $from.index(outerDepth);

  const itemPopups = Array.isArray(itemNode.attrs?.popupIds) ? itemNode.attrs.popupIds : [];
  const paraPopups = Array.isArray(primaryPara.attrs?.popupIds) ? primaryPara.attrs.popupIds : [];
  const mergedPopups = mergePopupIds(itemPopups, paraPopups);

  const survivingId =
    (itemPopups.length > 0 && itemNode.attrs?.id) ||
    primaryPara.attrs?.id ||
    itemNode.attrs?.id ||
    null;

  const peeledPara = paragraphType.create(
    {
      ...primaryPara.attrs,
      id: survivingId,
      direction: itemNode.attrs?.direction || primaryPara.attrs?.direction || "rtl",
      alignment: itemNode.attrs?.alignment || primaryPara.attrs?.alignment || "right",
      indent: itemNode.attrs?.indent || primaryPara.attrs?.indent || 0,
      blockColor: itemNode.attrs?.blockColor ?? primaryPara.attrs?.blockColor ?? null,
      blockBg: itemNode.attrs?.blockBg ?? primaryPara.attrs?.blockBg ?? null,
      popupIds: mergedPopups,
    },
    primaryPara.content,
  );

  // Preserve any nested children of the listItem (sub-lists, nested paragraphs, etc.)
  const extraChildren = [];
  for (let i = 1; i < itemNode.childCount; i++) {
    extraChildren.push(itemNode.child(i));
  }

  const beforeItems = [];
  for (let i = 0; i < itemIndex; i++) {
    beforeItems.push(listNode.child(i));
  }
  const afterItems = [];
  for (let i = itemIndex + 1; i < listNode.childCount; i++) {
    afterItems.push(listNode.child(i));
  }

  const replacement = [];
  if (beforeItems.length > 0) {
    replacement.push(listNode.type.create(listNode.attrs, beforeItems));
  }
  const peeledIdxInReplacement = replacement.length;
  replacement.push(peeledPara, ...extraChildren);
  if (afterItems.length > 0) {
    replacement.push(
      listNode.type.create(
        { ...listNode.attrs, id: null, popupIds: [] },
        afterItems,
      ),
    );
  }

  if (
    !outerContainer.canReplace(
      listIdxInOuter,
      listIdxInOuter + 1,
      Fragment.fromArray(replacement),
    )
  ) {
    return false;
  }

  let tr = state.tr.replaceWith(
    listPos,
    listPos + listNode.nodeSize,
    replacement,
  );

  const rebinds = [
    ...collectRebinds(itemPopups, itemNode.attrs?.id, survivingId),
    ...collectRebinds(paraPopups, primaryPara.attrs?.id, survivingId),
  ];
  tr = attachRebindsMeta(tr, rebinds);

  let peeledPos = listPos;
  for (let i = 0; i < peeledIdxInReplacement; i++) {
    peeledPos += replacement[i].nodeSize;
  }
  tr.setSelection(TextSelection.create(tr.doc, peeledPos + 1)).scrollIntoView();
  view.dispatch(tr);
  return true;
}

/**
 * Finds the selectable owner node and its document position for a textblock at `textblockPos`.
 * For a listItem/taskItem's primary paragraph, the owner is the listItem/taskItem;
 * for a toggleSummary, the owner is the enclosing toggle/toggleHeading;
 * otherwise the textblock node itself.
 */
function resolvePopupOwnerForTextblock(doc, textblockPos) {
  const $pos = doc.resolve(textblockPos + 1);
  const textNode = $pos.parent;

  if (textNode.type.name === "toggleSummary" && $pos.depth >= 2) {
    const parent = $pos.node($pos.depth - 1);
    if (TOGGLE_NAMES.has(parent.type.name)) {
      return { node: parent, pos: $pos.before($pos.depth - 1) };
    }
  }

  if (
    textNode.type.name === "paragraph" &&
    $pos.depth >= 2 &&
    LIST_ITEM_NAMES.has($pos.node($pos.depth - 1).type.name) &&
    $pos.index($pos.depth - 1) === 0
  ) {
    return { node: $pos.node($pos.depth - 1), pos: $pos.before($pos.depth - 1) };
  }

  return { node: textNode, pos: textblockPos };
}

/**
 * Stage 3 Backspace merge: merges a non-indented paragraph into the end of the preceding
 * visible textblock, preserving ALL inline marks, merging popupIds of both blocks without loss,
 * and placing the cursor at the EXACT merge point.
 */
function mergeParagraphWithPreviousBlock(editor) {
  const { state, view } = editor;
  const { $from } = state.selection;
  const blockDepth = $from.depth;
  if (blockDepth < 1) return false;

  const currentParagraph = $from.parent;
  if (currentParagraph.type.name !== "paragraph") return false;

  const containerDepth = blockDepth - 1;
  const container = $from.node(containerDepth);
  const blockIndex = $from.index(containerDepth);
  if (blockIndex === 0) return false;

  const blockPos = $from.before(blockDepth);
  const blockEnd = $from.after(blockDepth);
  const prevSibling = container.child(blockIndex - 1);
  const prevPos = blockPos - prevSibling.nodeSize;

  // Find the last visible textblock strictly inside prevSibling
  const allVisible = collectVisibleTextblocks(state.doc);
  const prevTextblocks = allVisible.filter(
    (tb) => tb.pos >= prevPos && tb.end <= blockPos,
  );
  const target = prevTextblocks[prevTextblocks.length - 1] || null;

  // Non-text atom block before paragraph (e.g. horizontalRule, imageBlock, mathBlock):
  // delete the atom block cleanly while keeping cursor in currentParagraph
  if (!target) {
    const tr = state.tr.delete(prevPos, blockPos);
    const nextCursor = Math.min(tr.doc.content.size, Math.max(1, prevPos + 1));
    tr.setSelection(Selection.near(tr.doc.resolve(nextCursor))).scrollIntoView();
    view.dispatch(tr);
    return true;
  }

  // Merging into a codeBlock: append plain text only so schema stays valid
  const isTargetCode = target.node.type.name === "codeBlock";
  const mergePos = target.end;
  const currentPopups = Array.isArray(currentParagraph.attrs?.popupIds)
    ? currentParagraph.attrs.popupIds
    : [];

  const targetOwner = resolvePopupOwnerForTextblock(state.doc, target.pos);
  const ownerPopups = Array.isArray(targetOwner.node.attrs?.popupIds)
    ? targetOwner.node.attrs.popupIds
    : [];
  const mergedPopups = mergePopupIds(ownerPopups, currentPopups);
  const rebinds = collectRebinds(
    currentPopups,
    currentParagraph.attrs?.id,
    targetOwner.node.attrs?.id,
  );

  let tr = state.tr.delete(blockPos, blockEnd);

  if (currentParagraph.content.size > 0) {
    if (isTargetCode) {
      const plain = currentParagraph.textContent;
      if (plain) {
        tr = tr.insertText(plain, mergePos);
      }
    } else {
      tr = tr.insert(mergePos, currentParagraph.content);
    }
  }

  // Merge popupIds onto the surviving owner block (never lose popups on Backspace merge!)
  if (currentPopups.length > 0 && targetOwner.node.attrs && "popupIds" in targetOwner.node.attrs) {
    const mappedOwnerPos = tr.mapping.map(targetOwner.pos);
    const liveOwner = tr.doc.nodeAt(mappedOwnerPos);
    if (liveOwner) {
      tr = tr.setNodeMarkup(mappedOwnerPos, undefined, {
        ...liveOwner.attrs,
        popupIds: mergedPopups,
      });
      tr = attachRebindsMeta(tr, rebinds);
    }
  }

  // Place caret at the exact merge point!
  const safeMergePos = Math.min(tr.doc.content.size, Math.max(1, mergePos));
  tr.setSelection(TextSelection.create(tr.doc, safeMergePos)).scrollIntoView();
  view.dispatch(tr);
  return true;
}

export function handleNotionTab(editor) {
  const { state } = editor;
  const { $from } = state.selection;

  if ($from.parent.type.name === "codeBlock") {
    return indentCodeBlock(editor);
  }

  const listInfo = findEnclosingListItem($from);
  const initialDepth =
    $from.parent.type.name === "toggleSummary"
      ? Math.max(1, $from.depth - 1)
      : $from.depth;

  if (listInfo) {
    // Check if cursor is inside a nested block (e.g. a toggle) inside a listItem
    if (initialDepth > listInfo.depth + 1) {
      for (let d = initialDepth; d > listInfo.depth; d--) {
        if (tryNestBlockAtDepth(editor, d)) return true;
      }
    }

    const itemTypeName = listInfo.node.type.name;
    if (editor.commands.sinkListItem(itemTypeName)) {
      return true;
    }
    if (sinkFirstListItemsIntoPrevSibling(editor, listInfo)) {
      return true;
    }
    return isInsideTable($from) ? false : true;
  }

  if (isInsideTable($from)) {
    return false;
  }

  for (let d = initialDepth; d >= 1; d--) {
    if (tryNestBlockAtDepth(editor, d)) {
      return true;
    }
    const pName = $from.node(d - 1).type.name;
    if (pName === "doc" || pName === "tableCell" || pName === "tableHeader") {
      break;
    }
  }

  return true;
}

export function handleNotionShiftTab(editor) {
  const { state, view } = editor;
  const { $from } = state.selection;

  if ($from.parent.type.name === "codeBlock") {
    return outdentCodeBlock(editor);
  }

  const listInfo = findEnclosingListItem($from);
  const initialDepth =
    $from.parent.type.name === "toggleSummary"
      ? Math.max(1, $from.depth - 1)
      : $from.depth;

  if (listInfo) {
    // Lift from any inner toggle/callout/blockquote inside the listItem first
    if (initialDepth > listInfo.depth + 1) {
      for (let d = initialDepth; d > listInfo.depth; d--) {
        if (tryLiftBlockFromContainer(editor, d, listInfo.depth)) {
          return true;
        }
      }
    }

    const itemTypeName = listInfo.node.type.name;
    if (editor.commands.liftListItem(itemTypeName)) {
      return true;
    }
    return isInsideTable($from) ? false : true;
  }

  if (isInsideTable($from)) {
    return false;
  }

  // First try decrementing logical indent level on the current block if indented
  const targetBlockNode = $from.node(initialDepth);
  if (targetBlockNode?.attrs && Number(targetBlockNode.attrs.indent || 0) > 0) {
    const pos = $from.before(initialDepth);
    const tr = state.tr.setNodeMarkup(pos, undefined, {
      ...targetBlockNode.attrs,
      indent: Math.max(0, Number(targetBlockNode.attrs.indent || 0) - 1),
    });
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  for (let d = initialDepth; d >= 2; d--) {
    if (tryLiftBlockFromContainer(editor, d, 1)) {
      return true;
    }
  }

  return true;
}

function hasOnlyEmptyPlaceholderParagraph(toggleNode) {
  return (
    toggleNode.childCount === 2 &&
    toggleNode.child(1).type.name === "paragraph" &&
    toggleNode.child(1).content.size === 0 &&
    !(toggleNode.child(1).attrs?.popupIds?.length > 0)
  );
}

/**
 * Shift + Enter: inserts a soft line break inside the current block without creating a new block.
 */
export function handleNotionShiftEnter(editor) {
  const { state, view } = editor;
  const { selection } = state;
  const { $from, $to } = selection;

  if ($from.parent.type.name === "codeBlock") {
    const tr = state.tr.insertText("\n", $from.pos, $to.pos).scrollIntoView();
    view.dispatch(tr);
    return true;
  }

  if (!$from.parent.isTextblock) return false;
  const hardBreakType = state.schema.nodes.hardBreak;
  if (!hardBreakType) return false;

  const activeMarks = state.storedMarks || $from.marks();
  let tr = state.tr;
  if (!selection.empty) {
    tr = tr.delete($from.pos, $to.pos);
  }
  const insertAt = tr.selection.from;
  tr = tr.insert(insertAt, hardBreakType.create());
  if (activeMarks && activeMarks.length > 0) {
    tr = tr.setStoredMarks(activeMarks);
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

export function handleNotionEnter(editor) {
  const { state, view } = editor;
  const { selection } = state;
  const { $from, $to } = selection;

  if (!$from.sameParent($to)) {
    return false;
  }

  const parent = $from.parent;
  const paragraphType = state.schema.nodes.paragraph;
  const summaryType = state.schema.nodes.toggleSummary;

  // 1. Toggle / ToggleHeading summary Enter
  if (parent.type.name === "toggleSummary" && $from.depth >= 2) {
    const summaryDepth = $from.depth;
    const toggleDepth = summaryDepth - 1;
    const toggleNode = $from.node(toggleDepth);
    if (!TOGGLE_NAMES.has(toggleNode.type.name)) {
      return false;
    }

    const summaryEnd = $from.end(summaryDepth);
    const togglePos = $from.before(toggleDepth);
    const toggleEnd = $from.after(toggleDepth);

    // 1a. Open toggle: Enter enters/creates a line inside the toggle.
    if (toggleNode.attrs?.isOpen) {
      if (hasOnlyEmptyPlaceholderParagraph(toggleNode)) {
        const trailingContent = parent.content.cut($to.parentOffset);
        const firstBodyPos = togglePos + 1 + parent.nodeSize + 1;
        let tr = state.tr;
        if ($from.pos < summaryEnd) {
          tr = tr.delete($from.pos, summaryEnd);
        }
        const mappedBodyPos = tr.mapping.map(firstBodyPos);
        if (trailingContent.size > 0) {
          tr = tr.insert(mappedBodyPos, trailingContent);
        }
        tr = tr
          .setSelection(TextSelection.create(tr.doc, mappedBodyPos))
          .scrollIntoView();
        view.dispatch(tr);
        return true;
      }

      // Let ProseMirror's default splitBlock create a new paragraph inside the open toggle.
      return false;
    }

    // 1b. Closed toggle: Enter creates a new CLOSED toggle immediately underneath it (Notion chaining)
    if (!summaryType) return false;

    const containerDepth = toggleDepth - 1;
    const container = $from.node(containerDepth);
    const toggleIndex = $from.index(containerDepth);

    const keepSummaryIntact =
      selection.empty && $from.parentOffset === 0 && parent.content.size > 0;

    const trailingContent = keepSummaryIntact
      ? Fragment.empty
      : parent.content.cut($to.parentOffset);

    const newToggleAttrs = {
      ...toggleNode.attrs,
      id: null,
      isOpen: false,
      blockColor: null,
      blockBg: null,
      popupIds: [],
    };

    const newSummary = summaryType.create(null, trailingContent);
    const newChildren = [newSummary];
    if (paragraphType) {
      newChildren.push(
        paragraphType.create({
          id: null,
          direction: toggleNode.attrs?.direction || "rtl",
          alignment: toggleNode.attrs?.alignment || "right",
        }),
      );
    }

    const newToggle = toggleNode.type.create(newToggleAttrs, newChildren);
    if (
      !container.canReplace(
        toggleIndex + 1,
        toggleIndex + 1,
        Fragment.from(newToggle),
      )
    ) {
      return false;
    }

    let tr = state.tr;
    if (!keepSummaryIntact && $from.pos < summaryEnd) {
      tr = tr.delete($from.pos, summaryEnd);
    }

    const insertPos = tr.mapping.map(toggleEnd);
    tr = tr.insert(insertPos, newToggle);
    tr = tr
      .setSelection(TextSelection.create(tr.doc, insertPos + 2))
      .scrollIntoView();
    view.dispatch(tr);
    return true;
  }

  // 2. Headings (h1-h6): Enter ALWAYS creates a new Paragraph (preserving trailing inline marks!)
  if (parent.type.name === "heading" && paragraphType && $from.depth >= 1) {
    const headingDepth = $from.depth;
    const containerDepth = headingDepth - 1;
    const container = $from.node(containerDepth);
    const headingIndex = $from.index(containerDepth);
    const headingPos = $from.before(headingDepth);
    const headingEnd = $from.after(headingDepth);
    const activeMarks = state.storedMarks || $from.marks();

    const baseParaAttrs = {
      id: null,
      direction: parent.attrs?.direction || "rtl",
      alignment: parent.attrs?.alignment || "right",
      indent: parent.attrs?.indent || 0,
      popupIds: [],
    };

    // Cursor at offset 0 of a non-empty heading -> insert empty paragraph ABOVE, keeping heading & popups intact
    if (selection.empty && $from.parentOffset === 0 && parent.content.size > 0) {
      const abovePara = paragraphType.create(baseParaAttrs);
      if (!container.canReplace(headingIndex, headingIndex, Fragment.from(abovePara))) {
        return false;
      }
      const tr = state.tr.insert(headingPos, abovePara);
      const headingTextStart = headingPos + abovePara.nodeSize + 1;
      tr.setSelection(TextSelection.create(tr.doc, headingTextStart)).scrollIntoView();
      view.dispatch(tr);
      return true;
    }

    // Split heading at cursor: trailing content (with marks) moves into a new Paragraph below
    const trailingContent = parent.content.cut($to.parentOffset);
    const newPara = paragraphType.create(baseParaAttrs, trailingContent);
    if (!container.canReplace(headingIndex + 1, headingIndex + 1, Fragment.from(newPara))) {
      return false;
    }

    let tr = state.tr;
    const textEnd = $from.end(headingDepth);
    if ($from.pos < textEnd) {
      tr = tr.delete($from.pos, textEnd);
    }
    const insertPos = tr.mapping.map(headingEnd);
    tr = tr.insert(insertPos, newPara);
    tr = tr.setSelection(TextSelection.create(tr.doc, insertPos + 1));
    if (activeMarks && activeMarks.length > 0 && trailingContent.size === 0) {
      tr = tr.setStoredMarks(activeMarks);
    }
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  // 3. Lists & To-do items (bulletList / orderedList / taskList)
  if (parent.type.name === "paragraph" && paragraphType) {
    const listInfo = findEnclosingListItem($from);
    if (listInfo && $from.depth === listInfo.depth + 1 && $from.index(listInfo.depth) === 0) {
      const { node: itemNode, pos: itemPos, listDepth, listNode, itemIndex } = listInfo;
      const isEmptyItem =
        selection.empty && parent.content.size === 0 && itemNode.childCount === 1;

      // 3a. Empty list/todo item -> NEVER create a new item!
      //     Outdent if nested; convert to plain Paragraph if at level 1.
      if (isEmptyItem) {
        if (hasAncestorListItem($from, listDepth)) {
          if (editor.commands?.liftListItem?.(itemNode.type.name)) {
            return true;
          }
        }
        return peelListItemToParagraph(editor, listInfo);
      }

      // 3b. Non-empty list/todo item -> split cleanly into a new item of the SAME type,
      //     preserving inline formatting & direction, keeping popupIds ONLY on the first item.
      if (itemNode.childCount === 1) {
        const activeMarks = state.storedMarks || $from.marks();
        const trailingContent = parent.content.cut($to.parentOffset);
        const newPara = paragraphType.create(
          {
            id: null,
            direction: parent.attrs?.direction || itemNode.attrs?.direction || "rtl",
            alignment: parent.attrs?.alignment || itemNode.attrs?.alignment || "right",
            popupIds: [],
          },
          trailingContent,
        );
        const newItemAttrs = {
          ...itemNode.attrs,
          id: null,
          popupIds: [],
          ...(itemNode.type.name === "taskItem" ? { checked: false } : {}),
        };
        const newItem = itemNode.type.create(newItemAttrs, [newPara]);
        if (listNode.canReplace(itemIndex + 1, itemIndex + 1, Fragment.from(newItem))) {
          let tr = state.tr;
          const textEnd = $from.end($from.depth);
          if ($from.pos < textEnd) {
            tr = tr.delete($from.pos, textEnd);
          }
          const insertPos = tr.mapping.map(itemPos + itemNode.nodeSize);
          tr = tr.insert(insertPos, newItem);
          // insertPos + 1 enters listItem/taskItem, + 1 enters its inner paragraph
          tr = tr.setSelection(TextSelection.create(tr.doc, insertPos + 2));
          if (activeMarks && activeMarks.length > 0 && trailingContent.size === 0) {
            tr = tr.setStoredMarks(activeMarks);
          }
          view.dispatch(tr.scrollIntoView());
          return true;
        }
      }

      // Fallback for listItem with nested children: delegate to TipTap splitListItem
      if (editor.commands?.splitListItem?.(itemNode.type.name)) {
        return true;
      }
    }

    // 4. Plain paragraph split (preserving inline formatting, direction/alignment/indent, keeping popupIds ONLY on first)
    if (!listInfo && $from.depth >= 1) {
      const containerDepth = $from.depth - 1;
      const container = $from.node(containerDepth);
      const paraIndex = $from.index(containerDepth);
      const paraEnd = $from.after($from.depth);
      const activeMarks = state.storedMarks || $from.marks();
      const trailingContent = parent.content.cut($to.parentOffset);

      const nextPara = paragraphType.create(
        {
          id: null,
          direction: parent.attrs?.direction || "rtl",
          alignment: parent.attrs?.alignment || "right",
          indent: parent.attrs?.indent || 0,
          blockColor: parent.attrs?.blockColor || null,
          blockBg: parent.attrs?.blockBg || null,
          popupIds: [],
        },
        trailingContent,
      );

      if (container.canReplace(paraIndex + 1, paraIndex + 1, Fragment.from(nextPara))) {
        let tr = state.tr;
        const textEnd = $from.end($from.depth);
        if ($from.pos < textEnd) {
          tr = tr.delete($from.pos, textEnd);
        }
        const insertPos = tr.mapping.map(paraEnd);
        tr = tr.insert(insertPos, nextPara);
        tr = tr.setSelection(TextSelection.create(tr.doc, insertPos + 1));
        if (activeMarks && activeMarks.length > 0 && trailingContent.size === 0) {
          tr = tr.setStoredMarks(activeMarks);
        }
        view.dispatch(tr.scrollIntoView());
        return true;
      }
    }
  }

  return false;
}

/**
 * 3-Stage Notion Backspace Peeling at offset = 0:
 *   Stage 1: Special block (Heading, List, Todo, Quote, Callout, CodeBlock, Toggle) -> Paragraph
 *   Stage 2: Indented / nested Paragraph -> Outdent one level
 *   Stage 3: Non-indented Paragraph -> Merge with end of previous block (merging popupIds cleanly, cursor at exact merge point)
 */
export function handleNotionBackspace(editor) {
  const { state, view } = editor;
  const { selection } = state;

  // Let normal text range deletion happen naturally
  if (!selection.empty) return false;

  const { $from } = selection;
  if ($from.parentOffset !== 0) return false;

  const parent = $from.parent;
  const paragraphType = state.schema.nodes.paragraph;
  if (!paragraphType) return false;

  // ==================== STAGE 1: PEEL SPECIAL BLOCKS TO PARAGRAPH ====================

  // 1a. Heading (h1-h6) at offset 0 -> unwrap to plain paragraph (preserving text, id, attrs & popupIds)
  if (parent.type.name === "heading") {
    const pos = $from.before($from.depth);
    const nextAttrs = {
      id: parent.attrs?.id || null,
      direction: parent.attrs?.direction || "rtl",
      alignment: parent.attrs?.alignment || "right",
      indent: parent.attrs?.indent || 0,
      blockColor: parent.attrs?.blockColor || null,
      blockBg: parent.attrs?.blockBg || null,
      popupIds: parent.attrs?.popupIds || [],
    };
    const tr = state.tr.setNodeMarkup(pos, paragraphType, nextAttrs);
    view.dispatch(tr);
    return true;
  }

  // 1b. Empty codeBlock at offset 0 -> convert back to plain paragraph (preserving id & popupIds)
  if (parent.type.name === "codeBlock" && parent.content.size === 0) {
    const pos = $from.before($from.depth);
    const tr = state.tr.setNodeMarkup(pos, paragraphType, {
      id: parent.attrs?.id || null,
      direction: "rtl",
      alignment: "right",
      indent: parent.attrs?.indent || 0,
      popupIds: parent.attrs?.popupIds || [],
    });
    view.dispatch(tr);
    return true;
  }

  // 1c. Toggle / ToggleHeading summary at offset 0 -> unwrap toggle into paragraph + children
  if (parent.type.name === "toggleSummary" && $from.depth >= 2) {
    const toggleDepth = $from.depth - 1;
    const toggleNode = $from.node(toggleDepth);
    if (TOGGLE_NAMES.has(toggleNode.type.name)) {
      const togglePos = $from.before(toggleDepth);
      const summaryParagraph = paragraphType.create(
        {
          id: toggleNode.attrs?.id || null,
          direction: toggleNode.attrs?.direction || "rtl",
          alignment: toggleNode.attrs?.alignment || "right",
          indent: toggleNode.attrs?.indent || 0,
          blockColor: toggleNode.attrs?.blockColor || null,
          blockBg: toggleNode.attrs?.blockBg || null,
          popupIds: toggleNode.attrs?.popupIds || [],
        },
        parent.content,
      );
      const replacement = [summaryParagraph];
      if (!hasOnlyEmptyPlaceholderParagraph(toggleNode)) {
        for (let i = 1; i < toggleNode.childCount; i++) {
          replacement.push(toggleNode.child(i));
        }
      }
      const tr = state.tr.replaceWith(
        togglePos,
        togglePos + toggleNode.nodeSize,
        replacement,
      );
      tr.setSelection(TextSelection.create(tr.doc, togglePos + 1));
      view.dispatch(tr);
      return true;
    }
  }

  // 1d. List item / To-do item primary paragraph at offset 0 -> peel to Paragraph at same nesting level
  if (parent.type.name === "paragraph") {
    const listInfo = findEnclosingListItem($from);
    if (listInfo && $from.depth === listInfo.depth + 1 && $from.index(listInfo.depth) === 0) {
      if (peelListItemToParagraph(editor, listInfo)) {
        return true;
      }
    }
  }

  // 1e. First child of Callout or Blockquote at offset 0 -> unwrap container cleanly preserving popupIds
  if ($from.depth >= 2) {
    const containerDepth = $from.depth - 1;
    const container = $from.node(containerDepth);
    if (
      container.type.name === "callout" &&
      $from.index(containerDepth) === 0
    ) {
      const containerPos = $from.before(containerDepth);
      const calloutPopups = Array.isArray(container.attrs?.popupIds)
        ? container.attrs.popupIds
        : [];
      const children = [];
      let rebinds = [];
      for (let i = 0; i < container.childCount; i++) {
        let child = container.child(i);
        if (i === 0 && calloutPopups.length > 0 && child.attrs && "popupIds" in child.attrs) {
          const merged = mergePopupIds(calloutPopups, child.attrs.popupIds);
          const targetId = child.attrs.id || container.attrs?.id || null;
          child = child.type.create(
            { ...child.attrs, id: targetId, popupIds: merged },
            child.content,
            child.marks,
          );
          rebinds = collectRebinds(calloutPopups, container.attrs?.id, targetId);
        }
        children.push(child);
      }
      let tr = state.tr.replaceWith(
        containerPos,
        containerPos + container.nodeSize,
        children,
      );
      tr = attachRebindsMeta(tr, rebinds);
      tr.setSelection(TextSelection.create(tr.doc, containerPos + 1));
      view.dispatch(tr);
      return true;
    }

    if (
      container.type.name === "blockquote" &&
      $from.index(containerDepth) === 0
    ) {
      const containerPos = $from.before(containerDepth);
      const quotePopups = Array.isArray(container.attrs?.popupIds)
        ? container.attrs.popupIds
        : [];
      const firstChild = container.firstChild;
      if (firstChild) {
        let liftedFirst = firstChild;
        let rebinds = [];
        if (quotePopups.length > 0 && firstChild.attrs && "popupIds" in firstChild.attrs) {
          const merged = mergePopupIds(quotePopups, firstChild.attrs.popupIds);
          const targetId = firstChild.attrs.id || container.attrs?.id || null;
          liftedFirst = firstChild.type.create(
            { ...firstChild.attrs, id: targetId, popupIds: merged },
            firstChild.content,
            firstChild.marks,
          );
          rebinds = collectRebinds(quotePopups, container.attrs?.id, targetId);
        }

        const replacement = [liftedFirst];
        if (container.childCount > 1) {
          const rest = [];
          for (let i = 1; i < container.childCount; i++) {
            rest.push(container.child(i));
          }
          replacement.push(
            container.type.create(
              { ...container.attrs, id: null, popupIds: [] },
              rest,
            ),
          );
        }
        let tr = state.tr.replaceWith(
          containerPos,
          containerPos + container.nodeSize,
          replacement,
        );
        tr = attachRebindsMeta(tr, rebinds);
        tr.setSelection(TextSelection.create(tr.doc, containerPos + 1));
        view.dispatch(tr);
        return true;
      }
      return editor.commands?.lift?.("blockquote") || false;
    }
  }

  // ==================== STAGE 2: OUTDENT INDENTED PARAGRAPH ====================

  if (parent.type.name === "paragraph") {
    // 2a. Explicit indent level > 0 -> decrement indent by 1
    if (Number(parent.attrs?.indent || 0) > 0) {
      const pos = $from.before($from.depth);
      const tr = state.tr.setNodeMarkup(pos, undefined, {
        ...parent.attrs,
        indent: Math.max(0, Number(parent.attrs.indent || 0) - 1),
      });
      view.dispatch(tr);
      return true;
    }

    // 2b. Structurally nested paragraph:
    //     - First body child inside toggle / toggleHeading (index === 1) -> outdent out of toggle
    //     - Indented paragraph inside listItem / taskItem (index >= 1) -> outdent out of listItem
    if ($from.depth >= 2) {
      const containerDepth = $from.depth - 1;
      const container = $from.node(containerDepth);
      const blockIndex = $from.index(containerDepth);
      if (
        (TOGGLE_NAMES.has(container.type.name) && blockIndex === 1) ||
        (LIST_ITEM_NAMES.has(container.type.name) && blockIndex >= 1)
      ) {
        if (tryLiftBlockFromContainer(editor, $from.depth, 1)) {
          return true;
        }
      }
    }

    // ==================== STAGE 3: MERGE WITH PREVIOUS BLOCK ====================
    if (mergeParagraphWithPreviousBlock(editor)) {
      return true;
    }
  }

  return false;
}

/**
 * Notion-faithful keyboard & navigation behavior for TipTap / ProseMirror:
 * - Enter: split preserving inline marks, Heading -> Paragraph, List/Todo -> same type,
 *   empty List/Todo -> Outdent or Paragraph, closed Toggle chaining.
 * - Shift-Enter: soft line break (`hardBreak` / `\n` in codeBlock).
 * - Backspace at offset 0: 3-stage Peeling -> Outdent -> Popup-safe Merge at exact offset.
 * - Tab / Shift-Tab: structural nesting + logical indent/outdent preserving subtrees.
 * - ArrowUp/Down sticky X-coordinate & RTL/LTR ArrowLeft/Right crossing skipping closed toggles.
 * - Two-stage Mod-a (block text -> all blocks).
 */
export const NotionBlockBehaviorExtension = Extension.create({
  name: "notionBlockBehavior",
  priority: 1000,

  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => handleNotionBackspace(editor),

      Enter: ({ editor }) => handleNotionEnter(editor),

      "Shift-Enter": ({ editor }) => handleNotionShiftEnter(editor),

      Tab: ({ editor }) => handleNotionTab(editor),

      "Shift-Tab": ({ editor }) => handleNotionShiftTab(editor),

      "Mod-a": ({ editor }) => {
        const { state, view } = editor;
        const { selection } = state;
        const { $from } = selection;

        const blockStart = $from.start($from.depth);
        const blockEnd = $from.end($from.depth);

        const decision = resolveTwoStageSelectAll({
          isBlockSelectionMode: false,
          blockStart,
          blockEnd,
          selectionFrom: selection.from,
          selectionTo: selection.to,
          allBlockIds: [],
        });

        // Stage 1: Select all text inside the current block ONLY
        if (decision.stage === 1) {
          const tr = state.tr.setSelection(
            TextSelection.create(state.doc, decision.from, decision.to),
          );
          view.dispatch(tr);
          return true;
        }

        // Stage 2: Select all blocks on the page
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("nosha:select-all-blocks", {
              detail: { dom: editor.view.dom },
            }),
          );
        }
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [createNotionNavigationPlugin()];
  },
});
