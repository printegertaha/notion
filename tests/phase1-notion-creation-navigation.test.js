import test from "node:test";
import assert from "node:assert/strict";
import { Node, getSchema } from "@tiptap/core";
import { EditorState, Selection, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import ListItem from "@tiptap/extension-list-item";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { liftListItem, sinkListItem } from "@tiptap/pm/schema-list";
import {
  BlockAttributesExtension,
} from "../lib/editor/extensions/blockAttrs.js";
import {
  NotionBlockBehaviorExtension,
  handleNotionBackspace,
  handleNotionEnter,
  handleNotionShiftEnter,
  handleNotionShiftTab,
  handleNotionTab,
} from "../lib/editor/extensions/notionBlockBehavior.js";
import {
  NoshaBlockquote,
  createToggleInputRule,
} from "../lib/editor/markdownShortcuts.js";
import {
  collectVisibleTextblocks,
  createNotionNavigationPlugin,
  findAdjacentVisibleTextblock,
  mergePopupIds,
  resolveHorizontalEdgeDirection,
} from "../lib/editor/navigationHelpers.js";
import {
  indentBlockIds,
  outdentBlockIds,
} from "../lib/editor/blockTree.js";

const HeadlessExtendedListItem = ListItem.extend({ content: "block+" });

const HeadlessCallout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return { icon: { default: "💡" }, tone: { default: "neutral" } };
  },
});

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
    return { isOpen: { default: false } };
  },
  addInputRules() {
    return [
      createToggleInputRule({
        find: /^\s*>\s$/,
        type: this.type,
        getExtraAttrs: () => ({ isOpen: false }),
      }),
    ];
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
      isOpen: { default: false },
    };
  },
  addInputRules() {
    return [1, 2, 3, 4, 5, 6].flatMap((level) => [
      createToggleInputRule({
        find: new RegExp(`^>${"#".repeat(level)}\\s$`),
        type: this.type,
        getExtraAttrs: () => ({ level, isOpen: false }),
      }),
      createToggleInputRule({
        find: new RegExp(`^${"#".repeat(level)}\\s>\\s$`),
        type: this.type,
        getExtraAttrs: () => ({ level, isOpen: false }),
      }),
    ]);
  },
});

function buildPhase1Extensions() {
  return [
    StarterKit.configure({
      blockquote: false,
      listItem: false,
      undoRedo: false,
    }),
    NoshaBlockquote,
    HeadlessExtendedListItem,
    TaskList,
    TaskItem.configure({ nested: true }),
    HeadlessToggleSummary,
    HeadlessToggle,
    HeadlessToggleHeading,
    HeadlessCallout,
    BlockAttributesExtension,
    NotionBlockBehaviorExtension,
  ];
}

function createHarness(docJson, cursorPos, cursorTo = cursorPos) {
  const extensions = buildPhase1Extensions();
  const schema = getSchema(extensions);
  let state = EditorState.create({
    schema,
    doc: schema.nodeFromJSON(docJson),
  });
  state = state.apply(
    state.tr.setSelection(
      cursorPos === cursorTo
        ? Selection.near(state.doc.resolve(cursorPos))
        : TextSelection.create(state.doc, cursorPos, cursorTo),
    ),
  );
  let lastTr = null;
  const dispatch = (tr) => {
    lastTr = tr;
    state = state.apply(tr);
  };
  const editor = {
    get state() {
      return state;
    },
    view: { dispatch },
    commands: {
      sinkListItem(name) {
        return sinkListItem(schema.nodes[name])(state, dispatch);
      },
      liftListItem(name) {
        return liftListItem(schema.nodes[name])(state, dispatch);
      },
      lift() {
        return false;
      },
    },
  };
  return {
    schema,
    editor,
    getState: () => state,
    getDoc: () => state.doc.toJSON(),
    getLastTr: () => lastTr,
    setCursor(from, to = from) {
      state = state.apply(
        state.tr.setSelection(TextSelection.create(state.doc, from, to)),
      );
    },
  };
}

function findTextPos(doc, needle, offsetInside = 0) {
  let found = null;
  doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node.isText && node.text.includes(needle)) {
      found = pos + node.text.indexOf(needle) + offsetInside;
      return false;
    }
    return true;
  });
  return found;
}

test("Phase 1: Enter splits paragraph preserving bold marks and keeps popupIds ONLY on first block", () => {
  const h = createHarness(
    {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { id: "p-1", direction: "ltr", alignment: "left", popupIds: ["pop-1"] },
          content: [
            { type: "text", text: "Hello ", marks: [{ type: "bold" }] },
            { type: "text", text: "World", marks: [{ type: "bold" }] },
          ],
        },
      ],
    },
    7, // after "Hello "
  );

  assert.equal(handleNotionEnter(h.editor), true);
  const doc = h.getDoc();
  assert.equal(doc.content.length, 2);
  assert.equal(doc.content[0].attrs.id, "p-1");
  assert.deepEqual(doc.content[0].attrs.popupIds, ["pop-1"]);
  assert.equal(doc.content[0].content[0].text, "Hello ");
  assert.equal(doc.content[1].type, "paragraph");
  assert.equal(doc.content[1].attrs.direction, "ltr");
  assert.deepEqual(doc.content[1].attrs.popupIds, []);
  assert.equal(doc.content[1].content[0].text, "World");
  assert.deepEqual(doc.content[1].content[0].marks, [{ type: "bold" }]);
});

test("Phase 1: Enter inside Heading creates Paragraph below (middle/end) or above (start) preserving marks and popups", () => {
  // Middle split of heading -> trailing text with italic mark becomes Paragraph below
  const mid = createHarness(
    {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { id: "h-1", level: 2, direction: "rtl", alignment: "right", popupIds: ["pop-h"] },
          content: [
            { type: "text", text: "Title" },
            { type: "text", text: " Next", marks: [{ type: "italic" }] },
          ],
        },
      ],
    },
    6, // after "Title"
  );

  assert.equal(handleNotionEnter(mid.editor), true);
  const midDoc = mid.getDoc();
  assert.equal(midDoc.content.length, 2);
  assert.equal(midDoc.content[0].type, "heading");
  assert.equal(midDoc.content[0].attrs.level, 2);
  assert.deepEqual(midDoc.content[0].attrs.popupIds, ["pop-h"]);
  assert.equal(midDoc.content[0].content[0].text, "Title");
  assert.equal(midDoc.content[1].type, "paragraph");
  assert.equal(midDoc.content[1].attrs.direction, "rtl");
  assert.deepEqual(midDoc.content[1].attrs.popupIds, []);
  assert.equal(midDoc.content[1].content[0].text, " Next");
  assert.deepEqual(midDoc.content[1].content[0].marks, [{ type: "italic" }]);

  // Start (offset 0) of non-empty heading -> empty paragraph above, heading & popup intact below
  const start = createHarness(
    {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { id: "h-2", level: 1, popupIds: ["pop-h2"] },
          content: [{ type: "text", text: "Main" }],
        },
      ],
    },
    1,
  );
  assert.equal(handleNotionEnter(start.editor), true);
  const startDoc = start.getDoc();
  assert.equal(startDoc.content.length, 2);
  assert.equal(startDoc.content[0].type, "paragraph");
  assert.equal(startDoc.content[1].type, "heading");
  assert.equal(startDoc.content[1].attrs.id, "h-2");
  assert.deepEqual(startDoc.content[1].attrs.popupIds, ["pop-h2"]);
});

test("Phase 1: Enter on lists creates same item type when non-empty, outdents empty nested item, and converts empty level-1 item to Paragraph", () => {
  // 1. Non-empty taskItem split -> creates unchecked taskItem below without copying popupIds
  const todo = createHarness(
    {
      type: "doc",
      content: [
        {
          type: "taskList",
          attrs: { id: "tl-1" },
          content: [
            {
              type: "taskItem",
              attrs: { id: "ti-1", checked: true, popupIds: ["pop-t"] },
              content: [
                {
                  type: "paragraph",
                  attrs: { id: "tp-1" },
                  content: [{ type: "text", text: "Task One" }],
                },
              ],
            },
          ],
        },
      ],
    },
    7, // after "Task" (doc=0, taskList=1, taskItem=2, p=3 -> "Task" is 3..7)
  );
  assert.equal(handleNotionEnter(todo.editor), true);
  const todoDoc = todo.getDoc();
  assert.equal(todoDoc.content[0].type, "taskList");
  assert.equal(todoDoc.content[0].content.length, 2);
  assert.equal(todoDoc.content[0].content[0].attrs.checked, true);
  assert.deepEqual(todoDoc.content[0].content[0].attrs.popupIds, ["pop-t"]);
  assert.equal(todoDoc.content[0].content[1].type, "taskItem");
  assert.equal(todoDoc.content[0].content[1].attrs.checked, false);
  assert.deepEqual(todoDoc.content[0].content[1].attrs.popupIds, []);
  assert.equal(todoDoc.content[0].content[1].content[0].content[0].text, " One");

  // 2. Empty NESTED bullet listItem + Enter -> outdents one level (does NOT create a new empty item)
  const nestedEmpty = createHarness(
    {
      type: "doc",
      content: [
        {
          type: "bulletList",
          attrs: { id: "ul-1" },
          content: [
            {
              type: "listItem",
              attrs: { id: "li-parent" },
              content: [
                { type: "paragraph", attrs: { id: "p-parent" }, content: [{ type: "text", text: "Parent" }] },
                {
                  type: "bulletList",
                  attrs: { id: "ul-sub" },
                  content: [
                    {
                      type: "listItem",
                      attrs: { id: "li-empty" },
                      content: [{ type: "paragraph", attrs: { id: "p-empty" }, content: [] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    1,
  );
  // Find position inside empty nested paragraph
  let emptyPos = null;
  nestedEmpty.getState().doc.descendants((node, pos) => {
    if (node.attrs?.id === "p-empty") {
      emptyPos = pos + 1;
      return false;
    }
    return true;
  });
  nestedEmpty.setCursor(emptyPos);
  assert.equal(handleNotionEnter(nestedEmpty.editor), true);
  const afterOutdent = nestedEmpty.getDoc();
  assert.equal(afterOutdent.content.length, 1);
  assert.equal(afterOutdent.content[0].type, "bulletList");
  assert.equal(afterOutdent.content[0].content.length, 2); // lifted to level 1 sibling!

  // 3. Pressing Enter AGAIN on that now level-1 empty listItem -> converts to plain Paragraph!
  assert.equal(handleNotionEnter(nestedEmpty.editor), true);
  const afterConvert = nestedEmpty.getDoc();
  assert.equal(afterConvert.content.length, 2);
  assert.equal(afterConvert.content[0].type, "bulletList");
  assert.equal(afterConvert.content[1].type, "paragraph");
});

test("Phase 1: Shift + Enter adds soft line break inside same block without creating a new block", () => {
  const h = createHarness(
    {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { id: "p-1" },
          content: [{ type: "text", text: "Line1Line2" }],
        },
      ],
    },
    6, // between Line1 and Line2
  );

  assert.equal(handleNotionShiftEnter(h.editor), true);
  const doc = h.getDoc();
  assert.equal(doc.content.length, 1);
  assert.equal(doc.content[0].content.length, 3);
  assert.equal(doc.content[0].content[0].text, "Line1");
  assert.equal(doc.content[0].content[1].type, "hardBreak");
  assert.equal(doc.content[0].content[2].text, "Line2");
});

test("Phase 1: 3-stage Backspace peeling (Special -> Outdent -> Merge) merges popupIds and places cursor at exact merge point", () => {
  // 1. Nested listItem full 3-stage peeling
  const nested = createHarness(
    {
      type: "doc",
      content: [
        {
          type: "bulletList",
          attrs: { id: "ul-1" },
          content: [
            {
              type: "listItem",
              attrs: { id: "li-1", popupIds: ["pop-1"] },
              content: [
                { type: "paragraph", attrs: { id: "p-1" }, content: [{ type: "text", text: "Parent" }] },
                {
                  type: "bulletList",
                  attrs: { id: "ul-2" },
                  content: [
                    {
                      type: "listItem",
                      attrs: { id: "li-2", popupIds: ["pop-2"] },
                      content: [
                        { type: "paragraph", attrs: { id: "p-2" }, content: [{ type: "text", text: "Child" }] },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    1,
  );
  const childPos = findTextPos(nested.getState().doc, "Child", 0);
  nested.setCursor(childPos);

  // Stage 1: Nested listItem -> indented Paragraph inside li-1 (preserving pop-2!)
  assert.equal(handleNotionBackspace(nested.editor), true);
  const stage1 = nested.getDoc();
  assert.equal(stage1.content[0].content[0].content[1].type, "paragraph");
  assert.deepEqual(stage1.content[0].content[0].content[1].attrs.popupIds, ["pop-2"]);

  // Stage 2: Indented Paragraph inside li-1 -> outdents out of li-1 to top level!
  assert.equal(handleNotionBackspace(nested.editor), true);
  const stage2 = nested.getDoc();
  assert.equal(stage2.content.length, 2);
  assert.equal(stage2.content[1].type, "paragraph");
  assert.equal(stage2.content[1].content[0].text, "Child");
  assert.deepEqual(stage2.content[1].attrs.popupIds, ["pop-2"]);

  // Stage 3: Top-level non-indented Paragraph -> merges with "Parent", merges popupIds ["pop-1", "pop-2"], cursor at exact merge point!
  assert.equal(handleNotionBackspace(nested.editor), true);
  const stage3 = nested.getDoc();
  assert.equal(stage3.content.length, 1);
  assert.equal(stage3.content[0].content[0].content[0].content[0].text, "ParentChild");
  assert.deepEqual(stage3.content[0].content[0].attrs.popupIds, ["pop-1", "pop-2"]);
  const rebinds = nested.getLastTr().getMeta("noshaPopupRebinds");
  assert.ok(Array.isArray(rebinds) && rebinds.some((r) => r.popupId === "pop-2" && r.toBlockId === "li-1"));
  // Caret must sit right between "Parent" (len 6) and "Child"
  assert.equal(nested.getState().selection.$from.parentOffset, 6);

  // 2. Explicit logical indent peeling (indent 1 -> 0 -> merge)
  const indented = createHarness(
    {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { id: "pa", popupIds: ["pop-a"] },
          content: [{ type: "text", text: "First" }],
        },
        {
          type: "paragraph",
          attrs: { id: "pb", indent: 1, popupIds: ["pop-b"] },
          content: [{ type: "text", text: "Second", marks: [{ type: "bold" }] }],
        },
      ],
    },
    1,
  );
  indented.setCursor(findTextPos(indented.getState().doc, "Second", 0));

  // First Backspace: Outdent indent 1 -> 0
  assert.equal(handleNotionBackspace(indented.editor), true);
  assert.equal(indented.getDoc().content.length, 2);
  assert.equal(indented.getDoc().content[1].attrs.indent, 0);

  // Second Backspace: Merge "Second" into "First", keeping bold mark + both popupIds + cursor at offset 5
  assert.equal(handleNotionBackspace(indented.editor), true);
  const merged = indented.getDoc();
  assert.equal(merged.content.length, 1);
  assert.equal(merged.content[0].content[0].text, "First");
  assert.equal(merged.content[0].content[1].text, "Second");
  assert.deepEqual(merged.content[0].content[1].marks, [{ type: "bold" }]);
  assert.deepEqual(merged.content[0].attrs.popupIds, ["pop-a", "pop-b"]);
  assert.equal(indented.getState().selection.$from.parentOffset, 5);
});

test("Phase 1: Markdown auto-shortcuts map > to Toggle, \" to Quote, [] to Todo, --- to Divider, and headings/lists cleanly", () => {
  const extensions = buildPhase1Extensions();
  const schema = getSchema(extensions);

  // Extract input rules from every extension cleanly
  function collectRules() {
    const allRules = [];
    for (const ext of extensions) {
      const type = schema.nodes[ext.name] || schema.marks[ext.name] || null;
      const addRules = ext.config?.addInputRules;
      if (typeof addRules === "function") {
        const ctx = {
          name: ext.name,
          type,
          options: ext.options || {},
          editor: { schema },
        };
        const rules = addRules.call(ctx) || [];
        allRules.push(...rules.map((r) => ({ extName: ext.name, rule: r })));
      }
      // Also check sub-extensions inside StarterKit
      const addExts = ext.config?.addExtensions;
      if (typeof addExts === "function") {
        const subExts = addExts.call({ options: ext.options || {} }) || [];
        for (const sub of subExts) {
          const subType = schema.nodes[sub.name] || schema.marks[sub.name] || null;
          if (typeof sub.config?.addInputRules === "function") {
            const subRules =
              sub.config.addInputRules.call({
                name: sub.name,
                type: subType,
                options: sub.options || {},
                editor: { schema },
              }) || [];
            allRules.push(...subRules.map((r) => ({ extName: sub.name, rule: r })));
          }
        }
      }
    }
    return allRules;
  }

  const rules = collectRules();
  const matchRule = (inputText) =>
    rules.filter(({ rule }) => {
      const find = rule.find;
      if (find instanceof RegExp) return find.test(inputText);
      return false;
    });

  // `> ` MUST match ONLY toggle (and NOT blockquote!)
  const gtMatches = matchRule("> ");
  assert.deepEqual(
    gtMatches.map((m) => m.extName),
    ["toggle"],
  );

  // `" ` MUST match blockquote (Quote)
  const quoteMatches = matchRule('" ');
  assert.deepEqual(
    quoteMatches.map((m) => m.extName),
    ["blockquote"],
  );

  // `[] ` MUST match taskItem
  const todoMatches = matchRule("[] ");
  assert.deepEqual(
    todoMatches.map((m) => m.extName),
    ["taskItem"],
  );

  // Headings #, ##, ###
  assert.equal(matchRule("# ")[0]?.extName, "heading");
  assert.equal(matchRule("## ")[0]?.extName, "heading");
  assert.equal(matchRule("### ")[0]?.extName, "heading");

  // Lists -, *, 1.
  assert.equal(matchRule("- ")[0]?.extName, "bulletList");
  assert.equal(matchRule("* ")[0]?.extName, "bulletList");
  assert.equal(matchRule("1. ")[0]?.extName, "orderedList");

  // Divider ---
  assert.equal(matchRule("---")[0]?.extName, "horizontalRule");

  // Verify `> ` toggle InputRule handler actually builds a valid toggle preserving popupIds & id
  let state = EditorState.create({
    schema,
    doc: schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { id: "p-tog", direction: "rtl", alignment: "right", popupIds: ["pop-1"] },
          content: [{ type: "text", text: "> Title" }],
        },
      ],
    }),
  });
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)));
  const tr = state.tr;
  const chainState = {
    doc: state.doc,
    schema: state.schema,
    selection: state.selection,
    tr,
  };
  const toggleRule = gtMatches[0].rule;
  toggleRule.handler({
    state: chainState,
    range: { from: 1, to: 3 },
    match: ["> "],
  });
  state = state.apply(tr);
  const resDoc = state.doc.toJSON();
  assert.equal(resDoc.content[0].type, "toggle");
  assert.equal(resDoc.content[0].attrs.id, "p-tog");
  assert.deepEqual(resDoc.content[0].attrs.popupIds, ["pop-1"]);
  assert.equal(resDoc.content[0].content[0].type, "toggleSummary");
  assert.equal(resDoc.content[0].content[0].content[0].text, "Title");
});

test("Phase 1: Tab / Shift+Tab indents and outdents non-container paragraphs and multi-block selections", () => {
  const h = createHarness(
    {
      type: "doc",
      content: [
        { type: "paragraph", attrs: { id: "p-1" }, content: [{ type: "text", text: "First" }] },
        { type: "paragraph", attrs: { id: "p-2" }, content: [{ type: "text", text: "Second" }] },
      ],
    },
    1,
  );
  h.setCursor(findTextPos(h.getState().doc, "Second", 2));
  assert.equal(handleNotionTab(h.editor), true);
  assert.equal(h.getDoc().content[1].attrs.indent, 1);

  assert.equal(handleNotionShiftTab(h.editor), true);
  assert.equal(h.getDoc().content[1].attrs.indent, 0);

  // Multi-block indentBlockIds / outdentBlockIds for non-container siblings
  const docJson = {
    type: "doc",
    content: [
      { type: "paragraph", attrs: { id: "a", indent: 0 }, content: [{ type: "text", text: "A" }] },
      { type: "paragraph", attrs: { id: "b", indent: 0 }, content: [{ type: "text", text: "B" }] },
      { type: "paragraph", attrs: { id: "c", indent: 0 }, content: [{ type: "text", text: "C" }] },
    ],
  };
  const ind = indentBlockIds(docJson, ["b", "c"]);
  assert.deepEqual(ind.movedIds, ["b", "c"]);
  assert.equal(ind.doc.content[1].attrs.indent, 1);
  assert.equal(ind.doc.content[2].attrs.indent, 1);

  const out = outdentBlockIds(ind.doc, ["b", "c"]);
  assert.deepEqual(out.movedIds, ["b", "c"]);
  assert.equal(out.doc.content[1].attrs.indent, 0);
  assert.equal(out.doc.content[2].attrs.indent, 0);
});

test("Phase 1: Arrow navigation skips closed toggle bodies, respects RTL/LTR, and maintains sticky X-coordinate", () => {
  assert.equal(resolveHorizontalEdgeDirection("ArrowLeft", "ltr"), "backward");
  assert.equal(resolveHorizontalEdgeDirection("ArrowRight", "ltr"), "forward");
  assert.equal(resolveHorizontalEdgeDirection("ArrowRight", "rtl"), "backward");
  assert.equal(resolveHorizontalEdgeDirection("ArrowLeft", "rtl"), "forward");
  assert.deepEqual(mergePopupIds(["a", "b"], ["b", "c"], null), ["a", "b", "c"]);

  const schema = getSchema(buildPhase1Extensions());
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      { type: "paragraph", attrs: { id: "p-1", direction: "rtl" }, content: [{ type: "text", text: "أول سطر" }] },
      {
        type: "toggle",
        attrs: { id: "tg-closed", isOpen: false, direction: "rtl" },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "عنوان مغلق" }] },
          { type: "paragraph", attrs: { id: "p-hidden" }, content: [{ type: "text", text: "مخفي" }] },
        ],
      },
      { type: "paragraph", attrs: { id: "p-3", direction: "ltr" }, content: [{ type: "text", text: "Last line" }] },
    ],
  });

  const visible = collectVisibleTextblocks(doc);
  assert.deepEqual(
    visible.map((v) => v.node.textContent),
    ["أول سطر", "عنوان مغلق", "Last line"],
  );

  // Moving forward from closed toggle summary skips "مخفي" and lands on "Last line"
  const afterClosed = findAdjacentVisibleTextblock(doc, visible[1].end, 1);
  assert.equal(afterClosed.node.textContent, "Last line");

  // Moving backward from "Last line" skips "مخفي" and lands on "عنوان مغلق"
  const beforeLast = findAdjacentVisibleTextblock(doc, visible[2].start, -1);
  assert.equal(beforeLast.node.textContent, "عنوان مغلق");

  // Plugin test: RTL ArrowLeft at end of "أول سطر" crosses to start of "عنوان مغلق",
  // and ArrowDown with mocked coords preserves sticky X-coordinate across blocks
  const navPlugin = createNotionNavigationPlugin();
  let state = EditorState.create({ schema, doc, plugins: [navPlugin] });
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, visible[0].end)));

  const fakeView = {
    get state() {
      return state;
    },
    endOfTextblock: () => true,
    coordsAtPos: (pos) => {
      if (pos === visible[0].end) return { left: 240, right: 240, top: 10, bottom: 30 };
      if (pos === visible[1].start) return { left: 300, right: 300, top: 40, bottom: 60 };
      if (pos === visible[1].end) return { left: 180, right: 180, top: 40, bottom: 60 };
      if (pos === visible[2].start) return { left: 100, right: 100, top: 70, bottom: 90 };
      return { left: 280, right: 280, top: 70, bottom: 90 };
    },
    posAtCoords: ({ left, top }) => {
      // Verify sticky X = 240 is passed on BOTH first ArrowDown AND second ArrowDown!
      assert.equal(left, 240);
      if (top >= 40 && top <= 60) return { pos: visible[1].start + 3 };
      if (top >= 70 && top <= 90) return { pos: visible[2].start + 4 };
      return null;
    },
    dispatch(tr) {
      state = state.apply(tr);
    },
  };

  let prevented = false;
  const makeEvent = (key) => {
    prevented = false;
    return {
      key,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: false,
      keyCode: 0,
      preventDefault() {
        prevented = true;
      },
    };
  };

  // 1. ArrowDown from p-1 (goalX=240) -> lands inside tg-closed summary at +3
  assert.equal(navPlugin.props.handleKeyDown(fakeView, makeEvent("ArrowDown")), true);
  assert.equal(prevented, true);
  assert.equal(state.selection.from, visible[1].start + 3);

  // 2. Second ArrowDown (keeps sticky goalX=240!) -> skips hidden body -> lands inside p-3 at +4
  assert.equal(navPlugin.props.handleKeyDown(fakeView, makeEvent("ArrowDown")), true);
  assert.equal(state.selection.from, visible[2].start + 4);

  // 3. RTL horizontal crossing: ArrowLeft at end of RTL p-1 -> start of tg-closed summary
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, visible[0].end)));
  assert.equal(navPlugin.props.handleKeyDown(fakeView, makeEvent("ArrowLeft")), true);
  assert.equal(state.selection.from, visible[1].start);

  // 4. LTR horizontal crossing: ArrowLeft at start of LTR p-3 -> end of tg-closed summary (skipping hidden!)
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, visible[2].start)));
  assert.equal(navPlugin.props.handleKeyDown(fakeView, makeEvent("ArrowLeft")), true);
  assert.equal(state.selection.from, visible[1].end);
});
