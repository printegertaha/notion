import { Extension } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { Selection, TextSelection } from "@tiptap/pm/state";

const LIST_ITEM_NAMES = new Set(["listItem", "taskItem"]);
const LIST_WRAPPER_NAMES = new Set(["bulletList", "orderedList", "taskList"]);
const NESTING_CONTAINER_NAMES = new Set([
  "toggle",
  "toggleHeading",
  "callout",
  "blockquote",
]);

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
    if ((prevName === "toggle" || prevName === "toggleHeading") && !prevSibling.attrs?.isOpen) {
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

  if (prevName === "toggle" || prevName === "toggleHeading") {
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

  if (LIST_WRAPPER_NAMES.has(prevName) && $from.parentOffset === 0 && prevSibling.childCount > 0) {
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
  if ((cName === "toggle" || cName === "toggleHeading") && blockIndex === 0) {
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
  const { state } = editor;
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

export function handleNotionEnter(editor) {
  const { state, view } = editor;
  const { selection } = state;
  const { $from, $to } = selection;

  // Only customize Enter when selection is within a single toggleSummary
  if ($from.parent.type.name !== "toggleSummary" || $from.depth < 2) {
    return false;
  }
  if (!$from.sameParent($to)) {
    return false;
  }

  const summaryDepth = $from.depth;
  const toggleDepth = summaryDepth - 1;
  const toggleNode = $from.node(toggleDepth);
  if (
    toggleNode.type.name !== "toggle" &&
    toggleNode.type.name !== "toggleHeading"
  ) {
    return false;
  }

  const summaryNode = $from.parent;
  const summaryEnd = $from.end(summaryDepth);
  const togglePos = $from.before(toggleDepth);
  const toggleEnd = $from.after(toggleDepth);
  const paragraphType = state.schema.nodes.paragraph;
  const summaryType = state.schema.nodes.toggleSummary;

  // 1. Open toggle: Enter enters/creates a line inside the toggle.
  if (toggleNode.attrs?.isOpen) {
    // If the open toggle only has its initial empty placeholder paragraph,
    // move cursor (and any trailing summary text) into it instead of creating a duplicate blank line.
    if (hasOnlyEmptyPlaceholderParagraph(toggleNode)) {
      const trailingContent = summaryNode.content.cut($to.parentOffset);
      const firstBodyPos = togglePos + 1 + summaryNode.nodeSize + 1;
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

    // Otherwise let ProseMirror's default splitBlock create a new paragraph inside the open toggle.
    return false;
  }

  // 2. Closed toggle: Enter creates a new CLOSED toggle immediately underneath it (Notion behavior),
  //    ready to type in the new toggle's title (toggleSummary) and chain further toggles on Enter.
  if (!summaryType) return false;

  const containerDepth = toggleDepth - 1;
  const container = $from.node(containerDepth);
  const toggleIndex = $from.index(containerDepth);

  // If cursor is collapsed at offset 0 of a non-empty closed toggle title, keep the
  // closed toggle's title intact instead of detaching it from its hidden children.
  const keepSummaryIntact =
    selection.empty && $from.parentOffset === 0 && summaryNode.content.size > 0;

  const trailingContent = keepSummaryIntact
    ? Fragment.empty
    : summaryNode.content.cut($to.parentOffset);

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

/**
 * Notion-faithful keyboard behavior for Tiptap / ProseMirror:
 * 1. Backspace at the start (parentOffset === 0) of a heading (h1-h6):
 *    converts it back to a plain paragraph (preserving text & block attrs) instead of jumping up.
 *    So clearing an H1's text and pressing Backspace once more removes the H1 tag and leaves normal text.
 * 2. Backspace at the start of an empty codeBlock converts it to a plain paragraph.
 * 3. Backspace at the start of a blockquote's first child lifts it out to a plain paragraph.
 * 4. Backspace at the start of a callout's first child unwraps the callout into plain block(s).
 * 5. Backspace at the start of a toggle / toggleHeading summary unwraps the toggle into plain block(s).
 * 6. Enter inside a toggle / toggleHeading summary:
 *    - When open: enters / creates a line inside the toggle.
 *    - When closed: creates a new closed toggle underneath it, focused on its title (Notion behavior).
 * 7. Two-stage Mod-a (Ctrl+A / Cmd+A) like Notion:
 *    - 1st press: selects all text inside the current block (if not already fully selected).
 *    - 2nd press: dispatches `nosha:select-all-blocks` so the page enters whole-block selection mode.
 */
export const NotionBlockBehaviorExtension = Extension.create({
  name: "notionBlockBehavior",
  priority: 1000,

  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => {
        const { state, view } = editor;
        const { selection } = state;

        // Let normal text range deletion happen naturally
        if (!selection.empty) return false;

        const { $from } = selection;
        if ($from.parentOffset !== 0) return false;

        const parent = $from.parent;
        const paragraphType = state.schema.nodes.paragraph;
        if (!paragraphType) return false;

        // 1. Heading (h1-h6) at offset 0 -> unwrap to plain paragraph (preserving text & attrs)
        if (parent.type.name === "heading") {
          const pos = $from.before($from.depth);
          const nextAttrs = {
            id: parent.attrs?.id || null,
            direction: parent.attrs?.direction || "rtl",
            alignment: parent.attrs?.alignment || "right",
            blockColor: parent.attrs?.blockColor || null,
            blockBg: parent.attrs?.blockBg || null,
            popupIds: parent.attrs?.popupIds || [],
          };
          const tr = state.tr.setNodeMarkup(pos, paragraphType, nextAttrs);
          view.dispatch(tr);
          return true;
        }

        // 2. Empty codeBlock at offset 0 -> convert back to plain paragraph
        if (parent.type.name === "codeBlock" && parent.content.size === 0) {
          const pos = $from.before($from.depth);
          const tr = state.tr.setNodeMarkup(pos, paragraphType, {
            id: parent.attrs?.id || null,
            direction: "rtl",
            alignment: "right",
          });
          view.dispatch(tr);
          return true;
        }

        // 3. Toggle / ToggleHeading summary at offset 0 -> unwrap toggle into paragraph + children
        if (parent.type.name === "toggleSummary" && $from.depth >= 2) {
          const toggleDepth = $from.depth - 1;
          const toggleNode = $from.node(toggleDepth);
          if (
            toggleNode.type.name === "toggle" ||
            toggleNode.type.name === "toggleHeading"
          ) {
            const togglePos = $from.before(toggleDepth);
            const summaryParagraph = paragraphType.create(
              {
                id: toggleNode.attrs?.id || null,
                direction: toggleNode.attrs?.direction || "rtl",
                alignment: toggleNode.attrs?.alignment || "right",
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

        // 4. First child of Callout at offset 0 -> unwrap callout cleanly
        if ($from.depth >= 2) {
          const containerDepth = $from.depth - 1;
          const container = $from.node(containerDepth);
          if (
            container.type.name === "callout" &&
            $from.index(containerDepth) === 0
          ) {
            const containerPos = $from.before(containerDepth);
            const children = [];
            for (let i = 0; i < container.childCount; i++) {
              children.push(container.child(i));
            }
            const tr = state.tr.replaceWith(
              containerPos,
              containerPos + container.nodeSize,
              children,
            );
            tr.setSelection(TextSelection.create(tr.doc, containerPos + 1));
            view.dispatch(tr);
            return true;
          }

          // 5. First child of Blockquote at offset 0 -> lift out to plain paragraph
          if (
            container.type.name === "blockquote" &&
            $from.index(containerDepth) === 0
          ) {
            return editor.commands.lift("blockquote");
          }
        }

        return false;
      },

      Enter: ({ editor }) => handleNotionEnter(editor),

      Tab: ({ editor }) => handleNotionTab(editor),

      "Shift-Tab": ({ editor }) => handleNotionShiftTab(editor),

      "Mod-a": ({ editor }) => {
        const { state, view } = editor;
        const { selection } = state;
        const { $from } = selection;

        // Find current textblock range
        const blockStart = $from.start($from.depth);
        const blockEnd = $from.end($from.depth);

        // Stage 1: If the current block has text and isn't fully selected yet, select only this block's text
        if (
          blockEnd > blockStart &&
          (selection.from !== blockStart || selection.to !== blockEnd)
        ) {
          const tr = state.tr.setSelection(
            TextSelection.create(state.doc, blockStart, blockEnd),
          );
          view.dispatch(tr);
          return true;
        }

        // Stage 2: Current block is already fully selected (or empty) -> notify BlockControls to select all blocks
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
});
