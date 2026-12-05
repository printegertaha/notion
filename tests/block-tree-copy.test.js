import test from "node:test";
import assert from "node:assert/strict";
import {
  duplicateBlockIdsInDoc,
  extractClipboardNodesFromSelection,
  getSelectableParentId,
  indentBlockIds,
  normalizeSelectedBlockIds,
  outdentBlockIds,
  pasteNodesIntoDoc,
  removeBlockIdsFromDoc,
} from "../lib/editor/blockTree.js";
import { sanitizeAndMigrateDocument } from "../lib/editor/schemaMigration.js";

function makeSampleDoc() {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        attrs: { id: "p-top-1", direction: "ltr", alignment: "left" },
        content: [{ type: "text", text: "/h1" }],
      },
      {
        type: "toggleHeading",
        attrs: { id: "toggle-h1", level: 1, isOpen: true, direction: "ltr", alignment: "left" },
        content: [
          {
            type: "toggleSummary",
            content: [{ type: "text", text: "this is h1 toggle" }],
          },
          {
            type: "bulletList",
            attrs: { id: "ul-1", direction: "ltr", alignment: "left" },
            content: [
              {
                type: "listItem",
                attrs: { id: "li-1" },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: "li-1-p" },
                    content: [{ type: "text", text: "first bullet" }],
                  },
                ],
              },
              {
                type: "listItem",
                attrs: { id: "li-2" },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: "li-2-p" },
                    content: [{ type: "text", text: "second bullet" }],
                  },
                ],
              },
            ],
          },
          {
            type: "paragraph",
            attrs: { id: "nested-p" },
            content: [{ type: "text", text: "nested note" }],
          },
        ],
      },
      {
        type: "horizontalRule",
        attrs: { id: "hr-1" },
      },
      {
        type: "paragraph",
        attrs: { id: "p-top-2", direction: "rtl", alignment: "right" },
        content: [{ type: "text", text: "/ات" }],
      },
    ],
  };
}

test("Notion copy: parent tag with children deduplicates descendants and copies full subtree", () => {
  const doc = makeSampleDoc();
  // Selecting both parent toggle AND its child li-1 must deduplicate to ONLY toggle-h1
  const normalized = normalizeSelectedBlockIds(doc, ["toggle-h1", "li-1", "nested-p"]);
  assert.deepEqual(normalized, ["toggle-h1"]);

  const copied = extractClipboardNodesFromSelection(doc, normalized);
  assert.equal(copied.length, 1);
  assert.equal(copied[0].type, "toggleHeading");
  assert.equal(copied[0].content.length, 3); // summary + bulletList + nested paragraph
  assert.equal(copied[0].content[1].type, "bulletList");
  assert.equal(copied[0].content[1].content.length, 2);
});

test("Notion copy: single or multiple nested tags inside a parent copy cleanly without parent", () => {
  const doc = makeSampleDoc();

  // Single nested listItem -> wrapped in a valid bulletList
  const oneItem = extractClipboardNodesFromSelection(doc, ["li-1"]);
  assert.equal(oneItem.length, 1);
  assert.equal(oneItem[0].type, "bulletList");
  assert.equal(oneItem[0].content.length, 1);
  assert.equal(oneItem[0].content[0].attrs.id, "li-1");

  // Two nested sibling listItems -> grouped into ONE bulletList
  const twoItems = extractClipboardNodesFromSelection(doc, ["li-2", "li-1"]);
  assert.equal(twoItems.length, 1);
  assert.equal(twoItems[0].type, "bulletList");
  assert.deepEqual(
    twoItems[0].content.map((c) => c.attrs.id),
    ["li-1", "li-2"],
  );

  // Single nested paragraph inside toggle
  const nestedP = extractClipboardNodesFromSelection(doc, ["nested-p"]);
  assert.equal(nestedP.length, 1);
  assert.equal(nestedP[0].type, "paragraph");
  assert.equal(nestedP[0].content[0].text, "nested note");
});

test("Notion selection: cross-boundary nested + sibling selection promotes to top-level ancestors", () => {
  const doc = makeSampleDoc();
  // Dragging from nested bullet inside toggle down to hr-1 and p-top-2
  const normalized = normalizeSelectedBlockIds(doc, ["li-2", "hr-1", "p-top-2"]);
  assert.deepEqual(normalized, ["toggle-h1", "hr-1", "p-top-2"]);

  const copied = extractClipboardNodesFromSelection(doc, normalized);
  assert.deepEqual(
    copied.map((n) => n.type),
    ["toggleHeading", "horizontalRule", "paragraph"],
  );
});

test("Notion selection: mixed child types inside same Toggle keep individual listItems selectable", () => {
  const doc = makeSampleDoc();
  // Selecting nested bullet li-2 AND sibling paragraph nested-p inside the SAME toggle-h1
  // keeps li-2 individual (bulletList is transparent), leaving li-1 and toggle-h1 unselected!
  const normalized = normalizeSelectedBlockIds(doc, ["li-2", "nested-p"]);
  assert.deepEqual(normalized, ["li-2", "nested-p"]);
});

test("Notion selection: dragging between Toggle and external bulletList selects only touched li items + Toggle", () => {
  const doc = {
    type: "doc",
    content: [
      {
        type: "bulletList",
        attrs: { id: "ul-top" },
        content: [
          { type: "listItem", attrs: { id: "li-1" }, content: [{ type: "paragraph", attrs: { id: "p-1" }, content: [{ type: "text", text: "one" }] }] },
          { type: "listItem", attrs: { id: "li-2" }, content: [{ type: "paragraph", attrs: { id: "p-2" }, content: [{ type: "text", text: "two" }] }] },
          { type: "listItem", attrs: { id: "li-3" }, content: [{ type: "paragraph", attrs: { id: "p-3" }, content: [{ type: "text", text: "three" }] }] },
          { type: "listItem", attrs: { id: "li-4" }, content: [{ type: "paragraph", attrs: { id: "p-4" }, content: [{ type: "text", text: "four" }] }] },
        ],
      },
      {
        type: "toggle",
        attrs: { id: "tg-main", isOpen: true },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "بسم الله" }] },
          { type: "paragraph", attrs: { id: "tg-child" }, content: [{ type: "text", text: "ببجي" }] },
        ],
      },
    ],
  };

  // Dragging from tg-child inside Toggle up through four (li-4) and three (li-3):
  // promotes tg-child to tg-main while keeping li-3 & li-4 individual (li-1 and li-2 stay unselected!)
  const normalized = normalizeSelectedBlockIds(doc, ["tg-child", "li-4", "li-3"]);
  assert.deepEqual(normalized, ["li-3", "li-4", "tg-main"]);

  // Copying/cutting extracts [bulletList([li-3, li-4]), toggle] cleanly
  const copied = extractClipboardNodesFromSelection(doc, normalized);
  assert.equal(copied.length, 2);
  assert.equal(copied[0].type, "bulletList");
  assert.deepEqual(
    copied[0].content.map((c) => c.attrs.id),
    ["li-3", "li-4"],
  );
  assert.equal(copied[1].type, "toggle");

  // Deleting removes ONLY li-3, li-4, and tg-main, keeping li-1 & li-2 intact!
  const afterDel = removeBlockIdsFromDoc(doc, normalized);
  assert.equal(afterDel.content.length, 1);
  assert.deepEqual(
    afterDel.content[0].content.map((c) => c.attrs.id),
    ["li-1", "li-2"],
  );
});

test("sanitizeAndMigrateDocument assigns unique non-null IDs to all headings, blockquotes, lists, and items", () => {
  const docWithMissingIds = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1, id: null }, content: [{ type: "text", text: "Title" }] },
      {
        type: "blockquote",
        content: [
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [{ type: "paragraph", content: [{ type: "text", text: "Item 1" }] }],
              },
              {
                type: "listItem",
                attrs: { id: "dup" },
                content: [{ type: "paragraph", attrs: { id: "dup" }, content: [{ type: "text", text: "Item 2" }] }],
              },
            ],
          },
        ],
      },
      { type: "horizontalRule" },
    ],
  };

  const migrated = sanitizeAndMigrateDocument(docWithMissingIds);
  const ids = [];
  const collect = (n) => {
    if (n?.attrs?.id) ids.push(n.attrs.id);
    if (Array.isArray(n?.content)) n.content.forEach(collect);
  };
  collect(migrated);

  // h1 + blockquote + bulletList + 2 listItems + 2 inner paragraphs + hr = 8 distinct IDs
  assert.equal(ids.length, 8);
  assert.equal(new Set(ids).size, 8);
});

test("Notion Esc parent expansion walks from nested listItem -> parent toggleHeading -> null", () => {
  const doc = makeSampleDoc();
  assert.equal(getSelectableParentId(doc, "li-1"), "toggle-h1");
  assert.equal(getSelectableParentId(doc, "nested-p"), "toggle-h1");
  assert.equal(getSelectableParentId(doc, "toggle-h1"), null);
});

test("Notion paste, duplicate, and delete work at nested depth inside parents", () => {
  const doc = makeSampleDoc();

  // Delete ONLY li-1 inside toggle -> toggle & li-2 stay intact
  const afterDel = removeBlockIdsFromDoc(doc, ["li-1"]);
  const ul = afterDel.content[1].content[1];
  assert.equal(ul.type, "bulletList");
  assert.deepEqual(
    ul.content.map((c) => c.attrs.id),
    ["li-2"],
  );

  // Duplicate nested-p right inside toggleHeading
  const cloned = [{ type: "paragraph", attrs: { id: "nested-p-copy" }, content: [{ type: "text", text: "nested note" }] }];
  const dupRes = duplicateBlockIdsInDoc(doc, ["nested-p"], cloned);
  assert.equal(dupRes.doc.content[1].content.length, 4);
  assert.equal(dupRes.doc.content[1].content[3].attrs.id, "nested-p-copy");

  // Paste copied bulletList while cursor is inside li-2 -> unwraps as sibling listItem inside the same bulletList!
  const copiedBullet = [
    {
      type: "bulletList",
      attrs: { id: "ul-copy" },
      content: [
        {
          type: "listItem",
          attrs: { id: "li-pasted" },
          content: [{ type: "paragraph", attrs: { id: "li-pasted-p" }, content: [{ type: "text", text: "pasted item" }] }],
        },
      ],
    },
  ];
  const pasteRes = pasteNodesIntoDoc(doc, {
    cursorBlockId: "li-2-p",
    nodes: copiedBullet,
  });
  const updatedUl = pasteRes.doc.content[1].content[1];
  assert.deepEqual(
    updatedUl.content.map((c) => c.attrs.id),
    ["li-1", "li-2", "li-pasted"],
  );
});

test("Notion Tab / Shift-Tab block tree indentBlockIds and outdentBlockIds nest and lift elements cleanly", () => {
  const doc = makeSampleDoc();

  // 1. Indent selected li-2 inside li-1
  const indented = indentBlockIds(doc, ["li-2"]);
  assert.deepEqual(indented.movedIds, ["li-2"]);
  const ulAfterIndent = indented.doc.content[1].content[1];
  assert.equal(ulAfterIndent.content.length, 1);
  assert.equal(ulAfterIndent.content[0].attrs.id, "li-1");
  assert.equal(ulAfterIndent.content[0].content[1].type, "bulletList");
  assert.equal(ulAfterIndent.content[0].content[1].content[0].attrs.id, "li-2");

  // 2. Outdent nested li-2 back out to sibling of li-1
  const outdented = outdentBlockIds(indented.doc, ["li-2"]);
  assert.deepEqual(outdented.movedIds, ["li-2"]);
  const ulAfterOutdent = outdented.doc.content[1].content[1];
  assert.deepEqual(
    ulAfterOutdent.content.map((c) => c.attrs.id),
    ["li-1", "li-2"],
  );

  // 3. Adjacent separate bulletLists: indenting item of list 2 nests it inside item of list 1
  const twoListsDoc = {
    type: "doc",
    content: [
      {
        type: "bulletList",
        attrs: { id: "ul-a" },
        content: [
          {
            type: "listItem",
            attrs: { id: "a-1" },
            content: [{ type: "paragraph", attrs: { id: "a-1-p" }, content: [{ type: "text", text: "1" }] }],
          },
        ],
      },
      {
        type: "bulletList",
        attrs: { id: "ul-b" },
        content: [
          {
            type: "listItem",
            attrs: { id: "b-1" },
            content: [{ type: "paragraph", attrs: { id: "b-1-p" }, content: [{ type: "text", text: "2" }] }],
          },
        ],
      },
    ],
  };
  const mergedIndent = indentBlockIds(twoListsDoc, ["b-1"]);
  assert.equal(mergedIndent.doc.content.length, 1);
  assert.equal(mergedIndent.doc.content[0].content[0].content[1].type, "bulletList");
  assert.equal(mergedIndent.doc.content[0].content[0].content[1].content[0].attrs.id, "b-1");

  // 4. Outdent nested-p out of toggle-h1 -> placed right after toggle-h1
  const outdentNestedP = outdentBlockIds(doc, ["nested-p"]);
  assert.deepEqual(outdentNestedP.movedIds, ["nested-p"]);
  assert.equal(outdentNestedP.doc.content.length, 5);
  assert.equal(outdentNestedP.doc.content[2].attrs.id, "nested-p");

  // 5. Indent it right back into toggle-h1
  const reindentNestedP = indentBlockIds(outdentNestedP.doc, ["nested-p"]);
  assert.deepEqual(reindentNestedP.movedIds, ["nested-p"]);
  assert.equal(reindentNestedP.doc.content.length, 4);
  assert.equal(reindentNestedP.doc.content[1].content[2].attrs.id, "nested-p");
});
