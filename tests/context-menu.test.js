import test from "node:test";
import assert from "node:assert/strict";
import {
  clampMenuPosition,
  convertBlockNodeType,
  getContextMenuActions,
} from "@/lib/contextMenu/helpers.js";
import { buildSidebarTree } from "@/lib/pages/tree.js";
import { userPreferencesSchema } from "@/lib/auth/schemas.js";

test("getContextMenuActions returns the exact adaptive actions per Nosha element type", () => {
  assert.deepEqual(getContextMenuActions("page"), [
    "open",
    "rename",
    "pin",
    "duplicate",
    "share",
    "delete",
  ]);
  assert.deepEqual(getContextMenuActions("subpage"), [
    "open",
    "rename",
    "pin",
    "duplicate",
    "move",
    "share",
    "delete",
  ]);
  assert.deepEqual(getContextMenuActions("pages_bulk"), [
    "pin",
    "duplicate",
    "move",
    "share",
    "delete",
  ]);
  assert.deepEqual(getContextMenuActions("block"), [
    "copy",
    "cut",
    "duplicate",
    "turnInto",
    "delete",
  ]);
  assert.deepEqual(getContextMenuActions("database"), [
    "open",
    "editProperties",
    "duplicate",
    "delete",
  ]);
  assert.deepEqual(getContextMenuActions("editable"), ["paste"]);
  assert.deepEqual(getContextMenuActions("unknown"), []);
});

test("clampMenuPosition keeps menu at exact cursor when room exists and clamps near edges", () => {
  const normal = clampMenuPosition({
    x: 300,
    y: 250,
    menuWidth: 220,
    menuHeight: 240,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.deepEqual(normal, { left: 300, top: 250 });

  const bottomRight = clampMenuPosition({
    x: 1260,
    y: 780,
    menuWidth: 220,
    menuHeight: 240,
    viewportWidth: 1280,
    viewportHeight: 800,
    padding: 8,
  });
  assert.deepEqual(bottomRight, { left: 1052, top: 552 });

  const negative = clampMenuPosition({
    x: -20,
    y: -10,
    menuWidth: 220,
    menuHeight: 240,
    viewportWidth: 1280,
    viewportHeight: 800,
    padding: 8,
  });
  assert.deepEqual(negative, { left: 8, top: 8 });
});

test("convertBlockNodeType preserves text and block id across headings, lists, toggles, quotes, and code blocks", () => {
  const paragraph = {
    type: "paragraph",
    attrs: { id: "blk-1", direction: "rtl", alignment: "right" },
    content: [{ type: "text", text: "مرحبا بنوشا" }],
  };

  const h2 = convertBlockNodeType(paragraph, "heading", { level: 2 });
  assert.equal(h2.type, "heading");
  assert.equal(h2.attrs.id, "blk-1");
  assert.equal(h2.attrs.level, 2);
  assert.equal(h2.content[0].text, "مرحبا بنوشا");

  const toggle = convertBlockNodeType(h2, "toggle");
  assert.equal(toggle.type, "toggle");
  assert.equal(toggle.attrs.id, "blk-1");
  assert.equal(toggle.content[0].type, "toggleSummary");
  assert.equal(toggle.content[0].content[0].text, "مرحبا بنوشا");

  const taskList = convertBlockNodeType(toggle, "taskList");
  assert.equal(taskList.type, "taskList");
  assert.equal(taskList.content[0].type, "taskItem");
  assert.equal(taskList.content[0].content[0].content[0].text, "مرحبا بنوشا");

  const codeBlock = convertBlockNodeType(taskList, "codeBlock");
  assert.equal(codeBlock.type, "codeBlock");
  assert.equal(codeBlock.content[0].text, "مرحبا بنوشا");

  const quote = convertBlockNodeType(codeBlock, "blockquote");
  assert.equal(quote.type, "blockquote");
  assert.equal(quote.content[0].type, "paragraph");
  assert.equal(quote.content[0].content[0].text, "مرحبا بنوشا");

  const backToPara = convertBlockNodeType(quote, "paragraph");
  assert.equal(backToPara.type, "paragraph");
  assert.equal(backToPara.attrs.id, "blk-1");
  assert.equal(backToPara.content[0].text, "مرحبا بنوشا");
});

test("buildSidebarTree places pinned pages at top of Private ordered oldest-pinned first", () => {
  const pages = [
    {
      id: "unpinned-1",
      sortKey: "000010",
      appearance: { pinned: false },
    },
    {
      id: "pinned-newer",
      sortKey: "000020",
      appearance: { pinned: true, pinnedAt: 2000 },
    },
    {
      id: "pinned-older",
      sortKey: "000030",
      appearance: { pinned: true, pinnedAt: 1000 },
    },
    {
      id: "unpinned-2",
      sortKey: "000015",
      appearance: { pinned: false },
    },
  ];

  const roots = buildSidebarTree(pages, []);
  assert.deepEqual(
    roots.map((r) => r.id),
    ["pinned-older", "pinned-newer", "unpinned-1", "unpinned-2"],
  );
});

test("userPreferencesSchema validates profile image asset or null removal", () => {
  assert.equal(
    userPreferencesSchema.safeParse({
      image: "asset:11111111-1111-4111-8111-111111111111",
    }).success,
    true,
  );
  assert.equal(userPreferencesSchema.safeParse({ image: null }).success, true);
});
