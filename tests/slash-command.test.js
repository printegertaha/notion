import test from "node:test";
import assert from "node:assert/strict";
import {
  filterSlashCommands,
  findTriggerInTextBefore,
  SLASH_CATEGORY_ORDER,
} from "../lib/editor/slashCommands.js";
import { DICTIONARIES } from "../lib/i18n/dictionaries.js";
import { convertBlockNodeType } from "../lib/contextMenu/helpers.js";

test("filterSlashCommands for 'h1' produces exact Heading 1 & Toggle Heading 1 + Turn into variants", () => {
  const results = filterSlashCommands({
    query: "h1",
    blocksDict: DICTIONARIES.en.editor.blocks,
    turnIntoLabel: DICTIONARIES.en.editor.turnInto,
    linkToPageLabel: DICTIONARIES.en.editor.blocks.linkToPage,
    untitledLabel: DICTIONARIES.en.page.untitled,
    pages: [],
  });

  assert.equal(results.length, 4);
  assert.deepEqual(
    results.map((r) => ({
      kind: r.kind,
      id: r.id,
      label: r.label,
      shortcut: r.shortcut,
      turnIntoSuffix: r.turnIntoSuffix,
    })),
    [
      {
        kind: "block",
        id: "heading1",
        label: "Heading 1",
        shortcut: "#",
        turnIntoSuffix: null,
      },
      {
        kind: "block",
        id: "toggleHeading1",
        label: "Toggle Heading 1",
        shortcut: "# >",
        turnIntoSuffix: null,
      },
      {
        kind: "turnInto",
        id: "heading1",
        label: "Heading 1",
        shortcut: null,
        turnIntoSuffix: "Turn into",
      },
      {
        kind: "turnInto",
        id: "toggleHeading1",
        label: "Toggle Heading 1",
        shortcut: null,
        turnIntoSuffix: "Turn into",
      },
    ],
  );
});

test("filterSlashCommands supports English shorthands (h2, th1, todo, code) and Arabic queries", () => {
  const enBlocks = DICTIONARIES.en.editor.blocks;
  const arBlocks = DICTIONARIES.ar.editor.blocks;

  const th1 = filterSlashCommands({
    query: "th1",
    blocksDict: enBlocks,
    turnIntoLabel: "Turn into",
  });
  assert.equal(th1[0].id, "toggleHeading1");
  assert.equal(th1[0].shortcut, "# >");

  const todo = filterSlashCommands({
    query: "todo",
    blocksDict: enBlocks,
    turnIntoLabel: "Turn into",
  });
  assert.equal(todo[0].id, "taskList");
  assert.equal(todo[0].shortcut, "[]");

  const code = filterSlashCommands({
    query: "code",
    blocksDict: enBlocks,
    turnIntoLabel: "Turn into",
  });
  assert.equal(code[0].id, "codeBlock");

  const arH1 = filterSlashCommands({
    query: "عنوان 1",
    blocksDict: arBlocks,
    turnIntoLabel: DICTIONARIES.ar.editor.turnInto,
  });
  assert.equal(arH1[0].id, "heading1");
  assert.equal(arH1[0].label, "عنوان 1");
});

test("findTriggerInTextBefore detects inline / and @ triggers and ignores URLs", () => {
  assert.deepEqual(findTriggerInTextBefore("/h1", 10), {
    mode: "slash",
    from: 10,
    to: 13,
    query: "h1",
  });

  assert.deepEqual(findTriggerInTextBefore("hello /h2", 5), {
    mode: "slash",
    from: 11,
    to: 14,
    query: "h2",
  });

  assert.deepEqual(findTriggerInTextBefore("see @proj", 1), {
    mode: "mention",
    from: 5,
    to: 10,
    query: "proj",
  });

  // URLs must NOT trigger slash menu
  assert.equal(findTriggerInTextBefore("https://example.com/h1", 1), null);
  assert.equal(findTriggerInTextBefore("foo/bar", 1), null);
  assert.equal(findTriggerInTextBefore("/one two three four", 1), null);
});

test("convertBlockNodeType converts paragraph into level-1 toggleHeading cleanly", () => {
  const para = {
    type: "paragraph",
    attrs: { id: "blk-1", direction: "rtl", alignment: "right" },
    content: [{ type: "text", text: "عنوان مهم" }],
  };
  const converted = convertBlockNodeType(para, "toggleHeading", { level: 1, isOpen: true });
  assert.equal(converted.type, "toggleHeading");
  assert.equal(converted.attrs.level, 1);
  assert.equal(converted.attrs.id, "blk-1");
  assert.equal(converted.content[0].type, "toggleSummary");
  assert.equal(converted.content[0].content[0].text, "عنوان مهم");
});

test("empty slash query keeps h1-h6 and toggleHeading1-6 contiguous in basic and ordered by SLASH_CATEGORY_ORDER", () => {
  const results = filterSlashCommands({
    query: "",
    blocksDict: DICTIONARIES.en.editor.blocks,
    turnIntoLabel: DICTIONARIES.en.editor.turnInto,
    linkToPageLabel: DICTIONARIES.en.editor.blocks.linkToPage,
    untitledLabel: DICTIONARIES.en.page.untitled,
    pages: [{ id: "p1", title: "Alpha" }],
  });

  const ids = results.map((r) => r.id);
  const h1Index = ids.indexOf("heading1");
  assert.deepEqual(ids.slice(h1Index, h1Index + 6), [
    "heading1",
    "heading2",
    "heading3",
    "heading4",
    "heading5",
    "heading6",
  ]);
  for (let i = 0; i < 6; i++) {
    assert.equal(results[h1Index + i].category, "basic");
  }

  const th1Index = ids.indexOf("toggleHeading1");
  assert.deepEqual(ids.slice(th1Index, th1Index + 6), [
    "toggleHeading1",
    "toggleHeading2",
    "toggleHeading3",
    "toggleHeading4",
    "toggleHeading5",
    "toggleHeading6",
  ]);
  for (let i = 0; i < 6; i++) {
    assert.equal(results[th1Index + i].category, "basic");
  }

  const categoryRanks = results.map((r) => SLASH_CATEGORY_ORDER.indexOf(r.category));
  for (let i = 1; i < categoryRanks.length; i++) {
    assert.ok(categoryRanks[i] >= categoryRanks[i - 1]);
  }
});
