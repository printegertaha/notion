import test from "node:test";
import assert from "node:assert/strict";
import { Node, getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import ListItem from "@tiptap/extension-list-item";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { liftListItem, sinkListItem } from "@tiptap/pm/schema-list";
import { splitBlock } from "@tiptap/pm/commands";
import {
  findHoveredBlockIndex,
  getIndexRange,
  moveBlocksToGap,
  removeBlocksAtIndices,
  resolveDropGapFromRects,
  splicePastedBlocks,
} from "../lib/editor/blockOperations.js";
import {
  buildClipboardPayload,
  isSessionPayloadFresh,
} from "../lib/editor/clipboard.js";
import { convertBlockNodeType } from "../lib/contextMenu/helpers.js";
import {
  NotionBlockBehaviorExtension,
  handleNotionEnter,
  handleNotionShiftTab,
  handleNotionTab,
} from "../lib/editor/extensions/notionBlockBehavior.js";
import { BlockAttributesExtension } from "../lib/editor/extensions/blockAttrs.js";

const HeadlessToggleSummary = Node.create({
  name: "toggleSummary",
  content: "inline*",
  defining: true,
});

const HeadlessToggle = Node.create({
  name: "toggle",
  group: "block",
  content: "toggleSummary block*",
  defining: true,
  addAttributes() {
    return { isOpen: { default: true } };
  },
});

const HeadlessToggleHeading = Node.create({
  name: "toggleHeading",
  group: "block",
  content: "toggleSummary block*",
  defining: true,
  addAttributes() {
    return {
      level: { default: 2 },
      isOpen: { default: true },
    };
  },
});

const HeadlessCallout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return { icon: { default: "💡" }, tone: { default: "neutral" } };
  },
});

test("moveBlocksToGap reorders single and multi-block selections accurately", () => {
  const blocks = [
    { id: "A" },
    { id: "B" },
    { id: "C" },
    { id: "D" },
  ];

  // Move D (idx 3) to top (gap 0)
  const toTop = moveBlocksToGap(blocks, [3], 0);
  assert.equal(toTop.changed, true);
  assert.deepEqual(
    toTop.content.map((b) => b.id),
    ["D", "A", "B", "C"],
  );
  assert.deepEqual(toTop.movedIndices, [0]);

  // Move A (idx 0) after C (gap 3)
  const toMid = moveBlocksToGap(blocks, [0], 3);
  assert.equal(toMid.changed, true);
  assert.deepEqual(
    toMid.content.map((b) => b.id),
    ["B", "C", "A", "D"],
  );
  assert.deepEqual(toMid.movedIndices, [2]);

  // No-op: moving B (idx 1) to gap 1 or gap 2 keeps exact same order
  assert.equal(moveBlocksToGap(blocks, [1], 1).changed, false);
  assert.equal(moveBlocksToGap(blocks, [1], 2).changed, false);

  // Multi-block move: move A & C (0, 2) to the very end (gap 4)
  const multiEnd = moveBlocksToGap(blocks, [2, 0], 4);
  assert.equal(multiEnd.changed, true);
  assert.deepEqual(
    multiEnd.content.map((b) => b.id),
    ["B", "D", "A", "C"],
  );
  assert.deepEqual(multiEnd.movedIndices, [2, 3]);
});

test("removeBlocksAtIndices deletes selected blocks and guarantees an empty paragraph when all deleted", () => {
  const blocks = [{ id: "1" }, { id: "2" }, { id: "3" }];
  const partial = removeBlocksAtIndices(blocks, [1]);
  assert.deepEqual(
    partial.map((b) => b.id),
    ["1", "3"],
  );

  const allDeleted = removeBlocksAtIndices(blocks, [0, 1, 2]);
  assert.equal(allDeleted.length, 1);
  assert.equal(allDeleted[0].type, "paragraph");
});

test("getIndexRange and resolveDropGapFromRects compute accurate ranges and drop gaps", () => {
  assert.deepEqual(getIndexRange(3, 1, 5), [1, 2, 3]);
  assert.deepEqual(getIndexRange(1, 3, 5), [1, 2, 3]);

  const rects = [
    { top: 100, bottom: 140, height: 40 },
    { top: 144, bottom: 184, height: 40 },
    { top: 188, bottom: 228, height: 40 },
  ];
  assert.equal(resolveDropGapFromRects(rects, 110, 100).gapIndex, 0);
  assert.equal(resolveDropGapFromRects(rects, 150, 100).gapIndex, 1);
  assert.equal(resolveDropGapFromRects(rects, 175, 100).gapIndex, 2);
  assert.equal(resolveDropGapFromRects(rects, 220, 100).gapIndex, 3);
});

test("Notion Backspace unwraps empty/start heading, codeBlock, callout, and toggle to plain paragraph", () => {
  const extensions = [
    StarterKit,
    HeadlessToggleSummary,
    HeadlessToggle,
    HeadlessCallout,
    BlockAttributesExtension,
    NotionBlockBehaviorExtension,
  ];
  const schema = getSchema(extensions);
  const shortcuts = NotionBlockBehaviorExtension.config.addKeyboardShortcuts.call({});

  function runBackspaceOnDoc(docJson, cursorPos) {
    let state = EditorState.create({
      schema,
      doc: schema.nodeFromJSON(docJson),
    });
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, cursorPos)),
    );
    const fakeEditor = {
      state,
      view: {
        dispatch(tr) {
          state = state.apply(tr);
        },
      },
      commands: {
        lift() {
          return false;
        },
      },
    };
    const handled = shortcuts.Backspace({ editor: fakeEditor });
    return { handled, doc: state.doc.toJSON() };
  }

  // 1. Empty H1 + Backspace -> converts H1 to plain paragraph (keeps id/direction/alignment)
  const emptyH1 = runBackspaceOnDoc(
    {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { id: "h1-id", level: 1, direction: "rtl", alignment: "right" },
          content: [],
        },
      ],
    },
    1,
  );
  assert.equal(emptyH1.handled, true);
  assert.equal(emptyH1.doc.content[0].type, "paragraph");
  assert.equal(emptyH1.doc.content[0].attrs.id, "h1-id");

  // 2. Non-empty H1 with cursor at offset 0 + Backspace -> removes H1 tag and preserves text!
  const textH1 = runBackspaceOnDoc(
    {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { id: "h1-txt", level: 1 },
          content: [{ type: "text", text: "عنوان" }],
        },
      ],
    },
    1,
  );
  assert.equal(textH1.handled, true);
  assert.equal(textH1.doc.content[0].type, "paragraph");
  assert.equal(textH1.doc.content[0].content[0].text, "عنوان");

  // 3. Non-empty H1 with cursor inside text (offset 2) + Backspace -> returns false so normal char delete runs
  const midH1 = runBackspaceOnDoc(
    {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { id: "h1-mid", level: 1 },
          content: [{ type: "text", text: "Hello" }],
        },
      ],
    },
    3,
  );
  assert.equal(midH1.handled, false);

  // 4. Empty codeBlock + Backspace -> converts to plain paragraph
  const emptyCode = runBackspaceOnDoc(
    {
      type: "doc",
      content: [{ type: "codeBlock", attrs: { id: "cb-1" }, content: [] }],
    },
    1,
  );
  assert.equal(emptyCode.handled, true);
  assert.equal(emptyCode.doc.content[0].type, "paragraph");

  // 5. Callout at start of first paragraph + Backspace -> unwraps callout preserving content
  const calloutRes = runBackspaceOnDoc(
    {
      type: "doc",
      content: [
        {
          type: "callout",
          attrs: { id: "co-1", icon: "💡", tone: "neutral" },
          content: [
            {
              type: "paragraph",
              attrs: { id: "co-p1" },
              content: [{ type: "text", text: "Note" }],
            },
          ],
        },
      ],
    },
    2,
  );
  assert.equal(calloutRes.handled, true);
  assert.equal(calloutRes.doc.content[0].type, "paragraph");
  assert.equal(calloutRes.doc.content[0].content[0].text, "Note");

  // 6. Toggle summary at offset 0 + Backspace -> unwraps toggle into paragraph + child
  const toggleRes = runBackspaceOnDoc(
    {
      type: "doc",
      content: [
        {
          type: "toggle",
          attrs: { id: "tg-1", isOpen: true },
          content: [
            { type: "toggleSummary", content: [{ type: "text", text: "Header" }] },
            {
              type: "paragraph",
              attrs: { id: "tg-p1" },
              content: [{ type: "text", text: "Body" }],
            },
          ],
        },
      ],
    },
    2,
  );
  assert.equal(toggleRes.handled, true);
  assert.equal(toggleRes.doc.content[0].type, "paragraph");
  assert.equal(toggleRes.doc.content[0].content[0].text, "Header");
  assert.equal(toggleRes.doc.content[1].type, "paragraph");
  assert.equal(toggleRes.doc.content[1].content[0].text, "Body");
});

test("convertBlockNodeType to codeBlock enforces LTR and left alignment by default", () => {
  const rtlParagraph = {
    type: "paragraph",
    attrs: { id: "p-rtl", direction: "rtl", alignment: "right" },
    content: [{ type: "text", text: "npm i pubg" }],
  };
  const codeNode = convertBlockNodeType(rtlParagraph, "codeBlock");
  assert.equal(codeNode.type, "codeBlock");
  assert.equal(codeNode.attrs.direction, "ltr");
  assert.equal(codeNode.attrs.alignment, "left");
  assert.equal(codeNode.attrs.manualDir, false);
  assert.equal(codeNode.content[0].text, "npm i pubg");
});

test("splicePastedBlocks replaces empty paragraphs or selected ranges losslessly", () => {
  const emptyP = { type: "paragraph", attrs: { id: "p0" }, content: [] };
  const textP = {
    type: "paragraph",
    attrs: { id: "p1" },
    content: [{ type: "text", text: "Hello" }],
  };
  const pastedToggle = {
    type: "toggleHeading",
    attrs: { id: "t1", level: 1, isOpen: true },
    content: [{ type: "toggleSummary", content: [{ type: "text", text: "this is h1 toggle" }] }],
  };

  // Replaces empty paragraph at targetIndex
  const r1 = splicePastedBlocks([emptyP, textP], {
    targetIndex: 0,
    nodes: [pastedToggle],
  });
  assert.equal(r1.content.length, 2);
  assert.equal(r1.content[0].type, "toggleHeading");
  assert.equal(r1.content[1].attrs.id, "p1");

  // Inserts after non-empty paragraph
  const r2 = splicePastedBlocks([textP], {
    targetIndex: 0,
    nodes: [pastedToggle],
  });
  assert.equal(r2.content.length, 2);
  assert.equal(r2.content[0].attrs.id, "p1");
  assert.equal(r2.content[1].type, "toggleHeading");

  // Replaces multi-block selection cleanly
  const r3 = splicePastedBlocks([emptyP, textP, { type: "paragraph", attrs: { id: "p2" }, content: [] }], {
    selectedIndices: [0, 1],
    nodes: [pastedToggle],
  });
  assert.equal(r3.content.length, 2);
  assert.equal(r3.content[0].type, "toggleHeading");
  assert.equal(r3.content[1].attrs.id, "p2");
});

test("findHoveredBlockIndex shows gutter only on block or start-side gutter and hides away from block", () => {
  const domRect = { left: 200, right: 900, top: 100, bottom: 260 };
  const childrenRects = [
    { top: 100, bottom: 140 },
    { top: 150, bottom: 190 },
  ];

  // RTL: gutter is on the right side [200 .. 956]
  assert.equal(
    findHoveredBlockIndex({ childrenRects, domRect, clientX: 500, clientY: 120, isRtl: true }),
    0,
  );
  assert.equal(
    findHoveredBlockIndex({ childrenRects, domRect, clientX: 930, clientY: 120, isRtl: true }),
    0,
  );
  // Pointer far off to the right margin (outside gutter) -> null!
  assert.equal(
    findHoveredBlockIndex({ childrenRects, domRect, clientX: 990, clientY: 120, isRtl: true }),
    null,
  );
  // Pointer on left margin in RTL (not gutter side) -> null!
  assert.equal(
    findHoveredBlockIndex({ childrenRects, domRect, clientX: 160, clientY: 120, isRtl: true }),
    null,
  );

  // LTR: gutter is on the left side [144 .. 900]
  assert.equal(
    findHoveredBlockIndex({ childrenRects, domRect, clientX: 165, clientY: 170, isRtl: false }),
    1,
  );
  assert.equal(
    findHoveredBlockIndex({ childrenRects, domRect, clientX: 950, clientY: 170, isRtl: false }),
    null,
  );
});

test("isSessionPayloadFresh accepts matching copied blocks and rejects unrelated external clipboard text", () => {
  const payload = buildClipboardPayload({
    mode: "copy",
    sourcePageId: "page-1",
    nodes: [
      {
        type: "heading",
        attrs: { id: "h1", level: 1 },
        content: [{ type: "text", text: "Cloud" }],
      },
    ],
  });

  assert.equal(isSessionPayloadFresh(payload.jsonString, "Cloud"), true);
  assert.equal(isSessionPayloadFresh(payload.jsonString, ""), true);
  assert.equal(isSessionPayloadFresh(payload.jsonString, "Different external text"), false);
});

test("Notion Tab and Shift-Tab nest and lift list items, separate adjacent lists, and toggle blocks", () => {
  const HeadlessExtendedListItem = ListItem.extend({ content: "block+" });
  const schema = getSchema([
    StarterKit.configure({ listItem: false, undoRedo: false }),
    HeadlessExtendedListItem,
    TaskList,
    TaskItem.configure({ nested: true }),
    HeadlessToggleSummary,
    HeadlessToggle,
    HeadlessCallout,
    BlockAttributesExtension,
    NotionBlockBehaviorExtension,
  ]);

  function runKey(key, docJson, findText) {
    let state = EditorState.create({
      schema,
      doc: schema.nodeFromJSON(docJson),
    });
    let cursorPos = 1;
    state.doc.descendants((n, pos) => {
      if (n.isText && n.text.includes(findText)) {
        cursorPos = pos + 1;
        return false;
      }
      return undefined;
    });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, cursorPos)));
    const dispatch = (tr) => {
      state = state.apply(tr);
    };
    const fakeEditor = {
      state,
      view: { dispatch },
      commands: {
        sinkListItem(name) {
          return sinkListItem(schema.nodes[name])(state, dispatch);
        },
        liftListItem(name) {
          return liftListItem(schema.nodes[name])(state, dispatch);
        },
      },
    };
    const handled =
      key === "Tab" ? handleNotionTab(fakeEditor) : handleNotionShiftTab(fakeEditor);
    return { handled, doc: state.doc.toJSON() };
  }

  // 1. Two listItems in same bulletList -> Tab on Item 2 nests it inside Item 1; Shift-Tab lifts it back
  const singleListDoc = {
    type: "doc",
    content: [
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Item 1" }] }] },
          { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Item 2" }] }] },
        ],
      },
    ],
  };
  const nestedRes = runKey("Tab", singleListDoc, "Item 2");
  assert.equal(nestedRes.handled, true);
  assert.equal(nestedRes.doc.content[0].content.length, 1);
  assert.equal(nestedRes.doc.content[0].content[0].content[1].type, "bulletList");
  assert.equal(
    nestedRes.doc.content[0].content[0].content[1].content[0].content[0].content[0].text,
    "Item 2",
  );

  const liftedRes = runKey("Shift-Tab", nestedRes.doc, "Item 2");
  assert.equal(liftedRes.handled, true);
  assert.equal(liftedRes.doc.content[0].content.length, 2);

  // 2. Two SEPARATE adjacent taskLists -> Tab on Task 2 nests it inside Task 1!
  const separateTasksDoc = {
    type: "doc",
    content: [
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Task 1" }] }] },
        ],
      },
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Task 2" }] }] },
        ],
      },
    ],
  };
  const taskNested = runKey("Tab", separateTasksDoc, "Task 2");
  assert.equal(taskNested.handled, true);
  assert.equal(taskNested.doc.content.length, 1);
  assert.equal(taskNested.doc.content[0].content[0].content[1].type, "taskList");
  assert.equal(
    taskNested.doc.content[0].content[0].content[1].content[0].content[0].content[0].text,
    "Task 2",
  );

  // 3. Paragraph following closed Toggle -> Tab nests inside Toggle and sets isOpen = true; Shift-Tab lifts out
  const toggleAndPara = {
    type: "doc",
    content: [
      {
        type: "toggle",
        attrs: { isOpen: false },
        content: [{ type: "toggleSummary", content: [{ type: "text", text: "Toggle Title" }] }],
      },
      {
        type: "paragraph",
        content: [{ type: "text", text: "Child Note" }],
      },
    ],
  };
  const insideToggle = runKey("Tab", toggleAndPara, "Child Note");
  assert.equal(insideToggle.handled, true);
  assert.equal(insideToggle.doc.content.length, 1);
  assert.equal(insideToggle.doc.content[0].attrs.isOpen, true);
  assert.equal(insideToggle.doc.content[0].content[1].content[0].text, "Child Note");

  const outToggle = runKey("Shift-Tab", insideToggle.doc, "Child Note");
  assert.equal(outToggle.handled, true);
  assert.equal(outToggle.doc.content.length, 2);
  assert.equal(outToggle.doc.content[1].content[0].text, "Child Note");
});

test("Enter on closed toggle/toggleHeading title creates a new closed toggle underneath (chaining like Notion); Enter on open toggle goes inside", () => {
  const schema = getSchema([
    StarterKit.configure({ undoRedo: false }),
    HeadlessToggleSummary,
    HeadlessToggle,
    HeadlessToggleHeading,
    BlockAttributesExtension,
    NotionBlockBehaviorExtension,
  ]);

  function runEnter(docJson, cursorPos, cursorTo = cursorPos) {
    let state = EditorState.create({
      schema,
      doc: schema.nodeFromJSON(docJson),
    });
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, cursorPos, cursorTo)),
    );
    const dispatch = (tr) => {
      state = state.apply(tr);
    };
    const fakeEditor = {
      state,
      view: { dispatch },
    };
    const handled = handleNotionEnter(fakeEditor);
    if (!handled) {
      splitBlock(state, dispatch);
    }
    return {
      handled,
      state,
      doc: state.doc.toJSON(),
      selection: state.selection,
    };
  }

  // 1. Closed toggle at end of title + Enter -> keeps closed toggle & hidden children intact,
  //    inserts a new CLOSED toggle below, cursor inside new toggle's toggleSummary ready to type & chain!
  const closedToggleDoc = {
    type: "doc",
    content: [
      {
        type: "toggle",
        attrs: { id: "tg-1", isOpen: false, direction: "rtl", alignment: "right", popupIds: ["pop-1"] },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Topic 1" }] },
          { type: "paragraph", attrs: { id: "p-secret" }, content: [{ type: "text", text: "Hidden" }] },
        ],
      },
    ],
  };
  // pos: 0(doc) 1(toggle) 2..9("Topic 1") => end of summary is 9
  const resClosedEnd = runEnter(closedToggleDoc, 9);
  assert.equal(resClosedEnd.handled, true);
  assert.equal(resClosedEnd.doc.content.length, 2);
  assert.equal(resClosedEnd.doc.content[0].attrs.isOpen, false);
  assert.equal(resClosedEnd.doc.content[0].content.length, 2);
  assert.equal(resClosedEnd.doc.content[0].content[0].content[0].text, "Topic 1");
  assert.equal(resClosedEnd.doc.content[0].content[1].content[0].text, "Hidden");

  const newToggle = resClosedEnd.doc.content[1];
  assert.equal(newToggle.type, "toggle");
  assert.equal(newToggle.attrs.isOpen, false);
  assert.equal(newToggle.attrs.direction, "rtl");
  assert.deepEqual(newToggle.attrs.popupIds, []);
  assert.equal(newToggle.content[0].type, "toggleSummary");
  assert.equal(resClosedEnd.selection.$from.parent.type.name, "toggleSummary");
  assert.equal(resClosedEnd.selection.$from.node(resClosedEnd.selection.$from.depth - 1).attrs.isOpen, false);
  assert.equal(resClosedEnd.selection.$from.index(0), 1);

  // 1b. Chaining consecutive Enters: Toggle 1 -> Toggle 2 -> Toggle 3 -> Toggle 4 (all closed, cursor in title)
  let chainState = resClosedEnd.state;
  const chainDispatch = (tr) => {
    chainState = chainState.apply(tr);
  };
  // Type title in Toggle 2 then press Enter -> creates closed Toggle 3
  chainDispatch(chainState.tr.insertText("Topic 2"));
  assert.equal(handleNotionEnter({ state: chainState, view: { dispatch: chainDispatch } }), true);
  // Type title in Toggle 3 then press Enter -> creates closed Toggle 4
  chainDispatch(chainState.tr.insertText("Topic 3"));
  assert.equal(handleNotionEnter({ state: chainState, view: { dispatch: chainDispatch } }), true);
  const chainedDoc = chainState.doc.toJSON();
  assert.equal(chainedDoc.content.length, 4);
  assert.deepEqual(
    chainedDoc.content.map((n) => ({
      type: n.type,
      isOpen: n.attrs.isOpen,
      title: n.content[0].content?.[0]?.text || "",
    })),
    [
      { type: "toggle", isOpen: false, title: "Topic 1" },
      { type: "toggle", isOpen: false, title: "Topic 2" },
      { type: "toggle", isOpen: false, title: "Topic 3" },
      { type: "toggle", isOpen: false, title: "" },
    ],
  );
  assert.equal(chainState.selection.$from.parent.type.name, "toggleSummary");
  assert.equal(chainState.selection.$from.index(0), 3);

  // 2. Closed toggleHeading (level 2) + Enter -> creates new CLOSED toggleHeading (level 2) below
  const closedHeadingDoc = {
    type: "doc",
    content: [
      {
        type: "toggleHeading",
        attrs: { id: "th-1", level: 2, isOpen: false, direction: "ltr", alignment: "left", blockColor: "blue" },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Section 1" }] },
          { type: "paragraph", content: [{ type: "text", text: "Inside" }] },
        ],
      },
    ],
  };
  const resClosedHeading = runEnter(closedHeadingDoc, 11);
  assert.equal(resClosedHeading.handled, true);
  assert.equal(resClosedHeading.doc.content.length, 2);
  assert.equal(resClosedHeading.doc.content[0].attrs.isOpen, false);
  assert.equal(resClosedHeading.doc.content[1].type, "toggleHeading");
  assert.equal(resClosedHeading.doc.content[1].attrs.level, 2);
  assert.equal(resClosedHeading.doc.content[1].attrs.isOpen, false);
  assert.equal(resClosedHeading.doc.content[1].attrs.direction, "ltr");
  assert.equal(resClosedHeading.doc.content[1].attrs.blockColor, null);
  assert.equal(resClosedHeading.selection.$from.parent.type.name, "toggleSummary");
  assert.equal(resClosedHeading.selection.$from.index(0), 1);

  // 3. Closed toggle with cursor in MIDDLE of title ("Hello| World") -> splits title into new closed toggle below
  const closedMidDoc = {
    type: "doc",
    content: [
      {
        type: "toggle",
        attrs: { id: "tg-mid", isOpen: false },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Hello World" }] },
          { type: "paragraph", content: [{ type: "text", text: "Hidden child" }] },
        ],
      },
    ],
  };
  // 2 + 5 = 7 ("Hello| World")
  const resClosedMid = runEnter(closedMidDoc, 7);
  assert.equal(resClosedMid.handled, true);
  assert.equal(resClosedMid.doc.content.length, 2);
  assert.equal(resClosedMid.doc.content[0].attrs.isOpen, false);
  assert.equal(resClosedMid.doc.content[0].content[0].content[0].text, "Hello");
  assert.equal(resClosedMid.doc.content[0].content[1].content[0].text, "Hidden child");
  assert.equal(resClosedMid.doc.content[1].attrs.isOpen, false);
  assert.equal(resClosedMid.doc.content[1].content[0].content[0].text, " World");
  assert.equal(resClosedMid.selection.$from.parent.type.name, "toggleSummary");
  assert.equal(resClosedMid.selection.$from.parentOffset, 0);

  // 4. Closed toggle with cursor at START of non-empty title ("|Topic 1") -> keeps closed title intact, inserts empty closed toggle below
  const resClosedStart = runEnter(closedToggleDoc, 2);
  assert.equal(resClosedStart.handled, true);
  assert.equal(resClosedStart.doc.content.length, 2);
  assert.equal(resClosedStart.doc.content[0].content[0].content[0].text, "Topic 1");
  assert.equal(resClosedStart.doc.content[0].content[1].content[0].text, "Hidden");
  assert.equal(resClosedStart.doc.content[1].attrs.isOpen, false);
  assert.equal(resClosedStart.doc.content[1].content[0].content, undefined);
  assert.equal(resClosedStart.selection.$from.parent.type.name, "toggleSummary");
  assert.equal(resClosedStart.selection.$from.index(0), 1);

  // 5. Nested closed toggle inside an open outer toggle + Enter -> inserts new closed sibling toggle inside outer toggle
  const nestedDoc = {
    type: "doc",
    content: [
      {
        type: "toggle",
        attrs: { id: "outer", isOpen: true },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Outer" }] },
          {
            type: "toggle",
            attrs: { id: "inner", isOpen: false },
            content: [
              { type: "toggleSummary", content: [{ type: "text", text: "Inner" }] },
              { type: "paragraph", content: [{ type: "text", text: "Deep" }] },
            ],
          },
        ],
      },
    ],
  };
  // outer: 0..1, outer summary: 1..8 ("Outer"), inner: 8..9, inner summary: 9..16 ("Inner" => 10..15)
  const resNested = runEnter(nestedDoc, 15);
  assert.equal(resNested.handled, true);
  assert.equal(resNested.doc.content.length, 1);
  assert.equal(resNested.doc.content[0].content.length, 3);
  assert.equal(resNested.doc.content[0].content[1].attrs.isOpen, false);
  assert.equal(resNested.doc.content[0].content[2].type, "toggle");
  assert.equal(resNested.doc.content[0].content[2].attrs.isOpen, false);
  assert.equal(resNested.selection.$from.parent.type.name, "toggleSummary");

  // 6. OPEN toggle with existing non-empty child + Enter -> inserts new line INSIDE toggle (does NOT create a new toggle)
  const openWithBodyDoc = {
    type: "doc",
    content: [
      {
        type: "toggle",
        attrs: { id: "tg-open", isOpen: true },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Open Title" }] },
          { type: "paragraph", content: [{ type: "text", text: "Line 1" }] },
        ],
      },
    ],
  };
  const resOpenBody = runEnter(openWithBodyDoc, 12);
  assert.equal(resOpenBody.handled, false);
  assert.equal(resOpenBody.doc.content.length, 1);
  assert.equal(resOpenBody.doc.content[0].content.length, 3);
  assert.equal(resOpenBody.doc.content[0].content[1].type, "paragraph");
  assert.equal(resOpenBody.doc.content[0].content[2].content[0].text, "Line 1");
  assert.equal(resOpenBody.selection.$from.parent.type.name, "paragraph");

  // 7. OPEN toggle with ONLY a single empty placeholder paragraph + Enter -> moves cursor inside that empty paragraph without duplicating it
  const openFreshDoc = {
    type: "doc",
    content: [
      {
        type: "toggle",
        attrs: { id: "tg-fresh", isOpen: true },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "New Title" }] },
          { type: "paragraph", content: [] },
        ],
      },
    ],
  };
  const resOpenFresh = runEnter(openFreshDoc, 11);
  assert.equal(resOpenFresh.handled, true);
  assert.equal(resOpenFresh.doc.content.length, 1);
  assert.equal(resOpenFresh.doc.content[0].content.length, 2);
  assert.equal(resOpenFresh.selection.$from.parent.type.name, "paragraph");
  assert.equal(resOpenFresh.selection.$from.node(resOpenFresh.selection.$from.depth - 1).type.name, "toggle");
});
