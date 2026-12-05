import test from "node:test";
import assert from "node:assert/strict";
import {
  POPUP_MIN_HEIGHT,
  POPUP_MIN_WIDTH,
  applyPopupResize,
  attachPopupIdToBlock,
  canStartMarqueeTarget,
  clampPopupRect,
  collectAllBlockIdsFromDoc,
  collectOrphanedPopupCascade,
  computeInitialPopupRect,
  findBlockNodeById,
  hasNonWhitespaceBlockContent,
  hasRemovedBlockIds,
  isPointInTopCenterCloseZone,
  removePopupIdFromBlock,
  resolvePopupsToCloseOnOutsideClick,
} from "../lib/editor/popupHelpers.js";
import { normalizeSelectedBlockIds } from "../lib/editor/blockTree.js";
import { matchEditorShortcut } from "../lib/editor/shortcuts.js";

test("findBlockNodeById locates both top-level blocks and nested list items inside toggleHeading", () => {
  const doc = {
    type: "doc",
    content: [
      {
        type: "toggleHeading",
        attrs: { id: "th-1", level: 1, isOpen: true },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "this is h1 toggle" }] },
          {
            type: "bulletList",
            attrs: { id: "ul-1" },
            content: [
              {
                type: "listItem",
                attrs: { id: "li-1" },
                content: [
                  {
                    type: "paragraph",
                    attrs: { id: "p-inside-li-1" },
                    content: [{ type: "text", text: "li" }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  assert.equal(findBlockNodeById(doc, "th-1")?.type, "toggleHeading");
  assert.equal(findBlockNodeById(doc, "li-1")?.type, "listItem");
  assert.equal(findBlockNodeById(doc, "p-inside-li-1")?.type, "paragraph");
  assert.equal(findBlockNodeById(doc, "non-existent"), null);
});

test("attachPopupIdToBlock and removePopupIdFromBlock work immutably at any nesting depth", () => {
  const doc = {
    type: "doc",
    content: [
      {
        type: "toggleHeading",
        attrs: { id: "th-1", level: 1, isOpen: true, popupIds: [] },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Heading" }] },
          {
            type: "bulletList",
            attrs: { id: "ul-1" },
            content: [
              {
                type: "listItem",
                attrs: { id: "li-1", popupIds: [] },
                content: [{ type: "paragraph", attrs: { id: "p-1" }, content: [] }],
              },
            ],
          },
        ],
      },
    ],
  };

  const withPop = attachPopupIdToBlock(doc, "li-1", "pop-123");
  assert.deepEqual(findBlockNodeById(withPop, "li-1")?.attrs?.popupIds, ["pop-123"]);
  // Immutability & deduplication
  assert.deepEqual(findBlockNodeById(doc, "li-1")?.attrs?.popupIds, []);
  const deduped = attachPopupIdToBlock(withPop, "li-1", "pop-123");
  assert.equal(deduped, withPop);

  const removed = removePopupIdFromBlock(withPop, "li-1", "pop-123");
  assert.deepEqual(findBlockNodeById(removed, "li-1")?.attrs?.popupIds, []);
});

test("hasNonWhitespaceBlockContent rejects empty and whitespace-only blocks", () => {
  assert.equal(hasNonWhitespaceBlockContent(null), false);
  assert.equal(hasNonWhitespaceBlockContent({ type: "paragraph", content: [] }), false);
  assert.equal(
    hasNonWhitespaceBlockContent({
      type: "paragraph",
      content: [{ type: "text", text: "   \n\t  " }],
    }),
    false,
  );
  assert.equal(
    hasNonWhitespaceBlockContent({
      type: "listItem",
      content: [{ type: "paragraph", content: [{ type: "text", text: "   " }] }],
    }),
    false,
  );
  assert.equal(
    hasNonWhitespaceBlockContent({
      type: "paragraph",
      content: [{ type: "text", text: " شرح مهمة " }],
    }),
    true,
  );
  assert.equal(
    hasNonWhitespaceBlockContent({
      type: "imageBlock",
      attrs: { id: "img-1", assetId: "a1" },
    }),
    true,
  );
  assert.equal(
    hasNonWhitespaceBlockContent({
      type: "imageBlock",
      attrs: { id: "img-empty", assetId: "", url: "" },
    }),
    false,
  );
});

test("popup geometry clamps to min dimensions, computes side-by-side layout, and resizes from any edge", () => {
  const smallClamped = clampPopupRect({ x: -100, y: -50, width: 120, height: 100 }, 1280, 800);
  assert.equal(smallClamped.width, POPUP_MIN_WIDTH);
  assert.equal(smallClamped.height, POPUP_MIN_HEIGHT);
  assert.ok(smallClamped.x + smallClamped.width >= 120);
  assert.ok(smallClamped.y >= 8);

  const first = computeInitialPopupRect(0, 1440, 900);
  const second = computeInitialPopupRect(1, 1440, 900);
  assert.ok(first.width >= POPUP_MIN_WIDTH);
  assert.ok(first.height >= POPUP_MIN_HEIGHT);
  assert.notEqual(first.x, second.x);

  const shrunkEast = applyPopupResize(
    { x: 100, y: 100, width: 460, height: 420 },
    "e",
    -300,
    0,
    1280,
    800,
  );
  assert.equal(shrunkEast.width, POPUP_MIN_WIDTH);
  assert.equal(shrunkEast.x, 100);

  const resizedNW = applyPopupResize(
    { x: 200, y: 200, width: 440, height: 360 },
    "nw",
    150,
    150,
    1280,
    800,
  );
  assert.equal(resizedNW.width, POPUP_MIN_WIDTH);
  assert.equal(resizedNW.height, POPUP_MIN_HEIGHT);
  assert.equal(resizedNW.x, 280);
  assert.equal(resizedNW.y, 280);
});

test("isPointInTopCenterCloseZone triggers only inside top middle third", () => {
  assert.equal(isPointInTopCenterCloseZone(600, 20, 1200), true);
  assert.equal(isPointInTopCenterCloseZone(400, 72, 1200), true);
  assert.equal(isPointInTopCenterCloseZone(100, 20, 1200), false);
  assert.equal(isPointInTopCenterCloseZone(1000, 20, 1200), false);
  assert.equal(isPointInTopCenterCloseZone(600, 90, 1200), false);
});

test("matchEditorShortcut maps Ctrl+I to open_block_popup and keeps Ctrl+L unbound", () => {
  const ctrlI = {
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    code: "KeyI",
  };
  assert.equal(matchEditorShortcut(ctrlI), "open_block_popup");

  const ctrlL = {
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    code: "KeyL",
  };
  assert.equal(matchEditorShortcut(ctrlL), null);
});

test("canStartMarqueeTarget isolates marquee drag per popup window and main page", () => {
  assert.equal(
    canStartMarqueeTarget({
      isPopup: true,
      documentId: "pop-1",
      targetPopupBodyId: "pop-1",
      targetPopupWindowId: "pop-1",
      isBlockedTarget: false,
    }),
    true,
  );
  assert.equal(
    canStartMarqueeTarget({
      isPopup: true,
      documentId: "pop-1",
      targetPopupBodyId: "pop-2",
      targetPopupWindowId: "pop-2",
      isBlockedTarget: false,
    }),
    false,
  );
  assert.equal(
    canStartMarqueeTarget({
      isPopup: true,
      documentId: "pop-1",
      targetPopupBodyId: "pop-1",
      targetPopupWindowId: "pop-1",
      isBlockedTarget: true,
    }),
    false,
  );
  assert.equal(
    canStartMarqueeTarget({
      isPopup: false,
      documentId: "page-1",
      targetPopupBodyId: "pop-1",
      targetPopupWindowId: "pop-1",
      isBlockedTarget: false,
    }),
    false,
  );
  assert.equal(
    canStartMarqueeTarget({
      isPopup: false,
      documentId: "page-1",
      targetPopupBodyId: null,
      targetPopupWindowId: null,
      isBlockedTarget: false,
    }),
    true,
  );
});

test("normalizeSelectedBlockIds supports single child, multiple children, parent+children, and multiple parents", () => {
  const popupDoc = {
    type: "doc",
    content: [
      {
        type: "toggleHeading",
        attrs: { id: "th-1", level: 2, isOpen: true },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Parent 1" }] },
          {
            type: "bulletList",
            attrs: { id: "ul-1" },
            content: [
              {
                type: "listItem",
                attrs: { id: "li-1" },
                content: [{ type: "paragraph", attrs: { id: "p-1" }, content: [] }],
              },
              {
                type: "listItem",
                attrs: { id: "li-2" },
                content: [{ type: "paragraph", attrs: { id: "p-2" }, content: [] }],
              },
            ],
          },
        ],
      },
      {
        type: "toggle",
        attrs: { id: "tg-2", isOpen: true },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Parent 2" }] },
          { type: "paragraph", attrs: { id: "p-3" }, content: [] },
        ],
      },
    ],
  };

  assert.deepEqual(normalizeSelectedBlockIds(popupDoc, ["li-1"]), ["li-1"]);
  assert.deepEqual(normalizeSelectedBlockIds(popupDoc, ["li-2", "li-1"]), [
    "li-1",
    "li-2",
  ]);
  assert.deepEqual(normalizeSelectedBlockIds(popupDoc, ["th-1", "li-1", "li-2"]), [
    "th-1",
  ]);
  assert.deepEqual(normalizeSelectedBlockIds(popupDoc, ["th-1", "tg-2"]), [
    "th-1",
    "tg-2",
  ]);
});

test("collectAllBlockIdsFromDoc and hasRemovedBlockIds detect deleted nested blocks", () => {
  const beforeDoc = {
    type: "doc",
    content: [
      {
        type: "toggleHeading",
        attrs: { id: "th-1", isOpen: true },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Topic" }] },
          {
            type: "bulletList",
            attrs: { id: "ul-1" },
            content: [
              {
                type: "listItem",
                attrs: { id: "li-1" },
                content: [{ type: "paragraph", attrs: { id: "p-1" }, content: [] }],
              },
            ],
          },
        ],
      },
    ],
  };
  const nextDoc = {
    type: "doc",
    content: [
      {
        type: "toggleHeading",
        attrs: { id: "th-1", isOpen: true },
        content: [{ type: "toggleSummary", content: [{ type: "text", text: "Topic" }] }],
      },
    ],
  };

  assert.equal(collectAllBlockIdsFromDoc(beforeDoc).has("li-1"), true);
  assert.equal(hasRemovedBlockIds(beforeDoc, beforeDoc), false);
  assert.equal(hasRemovedBlockIds(beforeDoc, nextDoc), true);
});

test("collectOrphanedPopupCascade collects removed block popups plus nested descendants", () => {
  const allUserPopups = [
    { id: "pop-1", sourceDocumentId: "page-1", sourceBlockId: "blk-deleted" },
    {
      id: "pop-1-child",
      sourceDocumentId: "pop-1",
      parentPopupDocumentId: "pop-1",
      sourceBlockId: "inner-li-1",
    },
    {
      id: "pop-1-grandchild",
      sourceDocumentId: "pop-1-child",
      parentPopupDocumentId: "pop-1-child",
      sourceBlockId: "deep-p-1",
    },
    { id: "pop-keep", sourceDocumentId: "page-1", sourceBlockId: "blk-surviving" },
  ];

  const orphaned = collectOrphanedPopupCascade({
    sourceDocumentId: "page-1",
    survivingBlockIds: new Set(["blk-surviving"]),
    allUserPopups,
  });

  assert.deepEqual(
    orphaned.map((p) => p.id),
    ["pop-1", "pop-1-child", "pop-1-grandchild"],
  );
});

test("resolvePopupsToCloseOnOutsideClick honors locks and nested popup hierarchy", () => {
  const stack = [
    {
      id: "pop-parent-unlocked",
      sourceDocumentId: "page-1",
      sourceBlockId: "blk-1",
      isLocked: false,
    },
    {
      id: "pop-child-unlocked",
      sourceDocumentId: "pop-parent-unlocked",
      parentPopupDocumentId: "pop-parent-unlocked",
      sourceBlockId: "li-1",
      isLocked: false,
    },
    {
      id: "pop-locked",
      sourceDocumentId: "page-1",
      sourceBlockId: "blk-2",
      isLocked: true,
    },
  ];

  // Outside click closes unlocked popups, keeps locked open
  assert.deepEqual(resolvePopupsToCloseOnOutsideClick(stack, {}), [
    "pop-parent-unlocked",
    "pop-child-unlocked",
  ]);

  // Clicking inside child popup keeps unlocked parent open too
  assert.deepEqual(
    resolvePopupsToCloseOnOutsideClick(stack, {
      clickedPopupId: "pop-child-unlocked",
    }),
    [],
  );

  // Clicking inside parent popup closes unlocked child popup
  assert.deepEqual(
    resolvePopupsToCloseOnOutsideClick(stack, {
      clickedPopupId: "pop-parent-unlocked",
    }),
    ["pop-child-unlocked"],
  );

  // Clicking blk-1's `i` trigger preserves pop-parent-unlocked instead of closing it
  assert.deepEqual(
    resolvePopupsToCloseOnOutsideClick(stack, {
      clickedTriggerBlockId: "blk-1",
    }),
    ["pop-child-unlocked"],
  );
});
