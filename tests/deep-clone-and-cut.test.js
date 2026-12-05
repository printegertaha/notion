import test from "node:test";
import assert from "node:assert/strict";
import { deepCloneBlocksWithPopups } from "../lib/editor/deepClone.js";
import {
  buildClipboardPayload,
  resolveClipboardPaste,
} from "../lib/editor/clipboard.js";

test("Deep clone creates new UUIDs for all nested blocks and recursive popups while sharing assetId", () => {
  const nodes = [
    {
      type: "toggle",
      attrs: { id: "tog-1", isOpen: false, popupIds: ["pop-1"] },
      content: [
        { type: "toggleSummary", content: [{ type: "text", text: "Closed toggle" }] },
        {
          type: "imageBlock",
          attrs: { id: "img-1", assetId: "asset-shared-1", caption: "Diagram" },
        },
      ],
    },
  ];
  const popups = [
    {
      id: "pop-1",
      userId: "u1",
      sourceDocumentId: "page-a",
      sourceBlockId: "tog-1",
      parentPopupDocumentId: null,
      title: "Level 1",
      contentJson: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { id: "p-inner", popupIds: ["pop-2"] },
            content: [{ type: "text", text: "Inside level 1" }],
          },
        ],
      },
    },
    {
      id: "pop-2",
      userId: "u1",
      sourceDocumentId: "pop-1",
      sourceBlockId: "p-inner",
      parentPopupDocumentId: "pop-1",
      title: "Level 2",
      contentJson: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { id: "p-deep" },
            content: [{ type: "text", text: "Inside level 2" }],
          },
        ],
      },
    },
  ];

  const { clonedNodes, clonedPopups } = deepCloneBlocksWithPopups(
    nodes,
    popups,
    "page-b",
    "u1",
  );

  assert.notEqual(clonedNodes[0].attrs.id, "tog-1");
  assert.notEqual(clonedNodes[0].content[1].attrs.id, "img-1");
  assert.equal(clonedNodes[0].content[1].attrs.assetId, "asset-shared-1");
  assert.equal(clonedNodes[0].attrs.isOpen, false);
  assert.equal(clonedPopups.length, 2);
  assert.notEqual(clonedPopups[0].id, "pop-1");
  assert.notEqual(clonedPopups[1].id, "pop-2");
  assert.equal(clonedPopups[0].sourceBlockId, clonedNodes[0].attrs.id);
});

test("Cut paste preserves IDs on first paste and downgrades second paste to Copy", () => {
  const payload = buildClipboardPayload({
    mode: "cut",
    sourcePageId: "page-1",
    nodes: [
      {
        type: "paragraph",
        attrs: { id: "blk-cut-1", popupIds: ["pop-cut-1"] },
        content: [{ type: "text", text: "Cut text" }],
      },
    ],
    popups: [
      {
        id: "pop-cut-1",
        sourceDocumentId: "page-1",
        sourceBlockId: "blk-cut-1",
        title: "Note",
        contentJson: {
          type: "doc",
          content: [{ type: "paragraph", attrs: { id: "inner-1" }, content: [{ type: "text", text: "Hidden explanation" }] }],
        },
      },
    ],
  });

  // Plain text fallback must include explanation popup text
  assert.ok(payload.plainText.includes("Hidden explanation"));
  assert.ok(payload.html.includes("<details>"));

  const firstPaste = resolveClipboardPaste({
    rawJson: payload.jsonString,
    targetPageId: "page-2",
    userId: "u1",
  });
  assert.equal(firstPaste.isAtomicMove, true);
  assert.equal(firstPaste.nodes[0].attrs.id, "blk-cut-1");

  const secondPaste = resolveClipboardPaste({
    rawJson: payload.jsonString,
    targetPageId: "page-3",
    userId: "u1",
  });
  assert.equal(secondPaste.isAtomicMove, false);
  assert.notEqual(secondPaste.nodes[0].attrs.id, "blk-cut-1");
  assert.notEqual(secondPaste.popups[0].id, "pop-cut-1");
});
