import test from "node:test";
import assert from "node:assert/strict";
import {
  DRAG_ACTIVATION_THRESHOLD_PX,
  TOGGLE_AUTO_OPEN_HOVER_MS,
  convertBlockNodeLosslessly,
  moveBlockIdsByStep,
  moveBlockIdsInTree,
  resolveTreeDropTarget,
  turnBlockIdsInto,
} from "../lib/editor/treeDragAndTurnInto.js";

function makeTreeDoc() {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        attrs: { id: "p1", direction: "rtl", alignment: "right", popupIds: ["pop-1"] },
        content: [{ type: "text", text: "أول فقرة", marks: [{ type: "bold" }] }],
      },
      {
        type: "toggle",
        attrs: { id: "tg1", isOpen: false, direction: "rtl", alignment: "right", popupIds: ["pop-tg"] },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "عنوان الطي" }] },
          {
            type: "paragraph",
            attrs: { id: "tg1-c1", direction: "rtl", alignment: "right", popupIds: ["pop-child"] },
            content: [{ type: "text", text: "محتوى داخلي" }],
          },
        ],
      },
      {
        type: "paragraph",
        attrs: { id: "p2", direction: "ltr", alignment: "left", popupIds: ["pop-2"] },
        content: [{ type: "text", text: "Second paragraph" }],
      },
      {
        type: "callout",
        attrs: { id: "co1", icon: "💡", tone: "info", direction: "rtl", alignment: "right", popupIds: ["pop-co"] },
        content: [
          { type: "paragraph", attrs: { id: "co1-p1" }, content: [{ type: "text", text: "Callout text" }] },
        ],
      },
    ],
  };
}

test("Phase 3: Drag thresholds and resolveTreeDropTarget accurately resolve before/after/inside, closed Toggle hover, and cycle guard", () => {
  assert.equal(DRAG_ACTIVATION_THRESHOLD_PX, 5);
  assert.equal(TOGGLE_AUTO_OPEN_HOVER_MS, 400);

  const doc = makeTreeDoc();
  const entries = [
    { id: "p1", type: "paragraph", isOpen: false, depth: 0, rect: { top: 100, bottom: 140, left: 100, right: 700, height: 40 } },
    { id: "tg1", type: "toggle", isOpen: false, depth: 0, rect: { top: 144, bottom: 184, left: 100, right: 700, height: 40 }, headerRect: { top: 144, bottom: 184, left: 100, right: 700, height: 40 } },
    { id: "p2", type: "paragraph", isOpen: false, depth: 0, rect: { top: 188, bottom: 228, left: 100, right: 700, height: 40 } },
  ];

  // Dragging p1 onto middle of closed toggle tg1 -> placement "inside" + hoverClosedToggleId = "tg1" + depth = 1
  const insideClosed = resolveTreeDropTarget({
    docJson: doc,
    targetEntries: entries,
    clientX: 250,
    clientY: 164,
    containerTop: 100,
    isRtl: false,
    draggedIds: ["p1"],
  });
  assert.equal(insideClosed.targetBlockId, "tg1");
  assert.equal(insideClosed.placement, "inside");
  assert.equal(insideClosed.depth, 1);
  assert.equal(insideClosed.indentPx, 24);
  assert.equal(insideClosed.isInsideContainer, true);
  assert.equal(insideClosed.hoverClosedToggleId, "tg1");

  // Top 20% of tg1 -> "before" tg1 (depth 0, not inside)
  const beforeToggle = resolveTreeDropTarget({
    docJson: doc,
    targetEntries: entries,
    clientX: 250,
    clientY: 146,
    containerTop: 100,
    isRtl: false,
    draggedIds: ["p1"],
  });
  assert.equal(beforeToggle.targetBlockId, "tg1");
  assert.equal(beforeToggle.placement, "before");
  assert.equal(beforeToggle.depth, 0);
  assert.equal(beforeToggle.hoverClosedToggleId, null);

  // Cycle guard: dragging tg1 itself skips tg1 AND its child tg1-c1!
  const openDoc = structuredClone(doc);
  openDoc.content[1].attrs.isOpen = true;
  const openEntries = [
    ...entries,
    { id: "tg1-c1", type: "paragraph", isOpen: false, depth: 1, rect: { top: 165, bottom: 185, left: 124, right: 700, height: 20 } },
  ];
  const selfDropAttempt = resolveTreeDropTarget({
    docJson: openDoc,
    targetEntries: openEntries,
    clientX: 250,
    clientY: 170,
    containerTop: 100,
    isRtl: false,
    draggedIds: ["tg1"],
  });
  assert.notEqual(selfDropAttempt?.targetBlockId, "tg1");
  assert.notEqual(selfDropAttempt?.targetBlockId, "tg1-c1");
});

test("Phase 3: moveBlockIdsInTree moves single/multi blocks into containers, blocks cycle drops, and preserves all popupIds & children", () => {
  const doc = makeTreeDoc();

  // 1. Cycle guard in moveBlockIdsInTree: dropping tg1 into itself or tg1-c1 MUST be a safe no-op!
  const selfRes = moveBlockIdsInTree(doc, ["tg1"], { targetBlockId: "tg1", placement: "inside" });
  assert.equal(selfRes.changed, false);
  const childRes = moveBlockIdsInTree(doc, ["tg1"], { targetBlockId: "tg1-c1", placement: "after" });
  assert.equal(childRes.changed, false);

  // 2. Multi-block drag: drag p1 + p2 INSIDE closed toggle tg1 -> opens tg1, keeps existing tg1-c1 + adds p1 & p2 with popupIds intact!
  const intoToggle = moveBlockIdsInTree(doc, ["p1", "p2"], {
    targetBlockId: "tg1",
    placement: "inside",
    insidePosition: "end",
  });
  assert.equal(intoToggle.changed, true);
  assert.equal(intoToggle.doc.content.length, 2); // tg1 + co1
  const tg = intoToggle.doc.content[0];
  assert.equal(tg.attrs.isOpen, true);
  assert.deepEqual(tg.attrs.popupIds, ["pop-tg"]);
  assert.deepEqual(
    tg.content.slice(1).map((n) => n.attrs.id),
    ["tg1-c1", "p1", "p2"],
  );
  assert.deepEqual(tg.content[2].attrs.popupIds, ["pop-1"]);
  assert.deepEqual(tg.content[3].attrs.popupIds, ["pop-2"]);

  // 3. Drag nested child tg1-c1 OUT of tg1 to before co1 -> preserves id & popupIds!
  const outOfToggle = moveBlockIdsInTree(intoToggle.doc, ["tg1-c1"], {
    targetBlockId: "co1",
    placement: "before",
  });
  assert.equal(outOfToggle.changed, true);
  assert.deepEqual(
    outOfToggle.doc.content.map((n) => n.attrs.id),
    ["tg1", "tg1-c1", "co1"],
  );
  assert.deepEqual(outOfToggle.doc.content[1].attrs.popupIds, ["pop-child"]);
});

test("Phase 3: moveBlockIdsByStep (Ctrl+Shift+Up/Down) moves top-level and nested blocks cleanly", () => {
  const doc = makeTreeDoc();

  // Move p2 up above tg1
  const up1 = moveBlockIdsByStep(doc, ["p2"], -1);
  assert.equal(up1.changed, true);
  assert.deepEqual(
    up1.doc.content.map((n) => n.attrs.id),
    ["p1", "p2", "tg1", "co1"],
  );

  // Move multi-block [p1, p2] down past tg1
  const downMulti = moveBlockIdsByStep(up1.doc, ["p1", "p2"], 1);
  assert.equal(downMulti.changed, true);
  assert.deepEqual(
    downMulti.doc.content.map((n) => n.attrs.id),
    ["tg1", "p1", "p2", "co1"],
  );

  // Move nested child tg1-c1 UP past top of toggle -> lifts cleanly right BEFORE tg1!
  const liftUp = moveBlockIdsByStep(doc, ["tg1-c1"], -1);
  assert.equal(liftUp.changed, true);
  assert.deepEqual(
    liftUp.doc.content.map((n) => n.attrs.id),
    ["p1", "tg1-c1", "tg1", "p2", "co1"],
  );
  assert.deepEqual(liftUp.doc.content[1].attrs.popupIds, ["pop-child"]);
});

test("Phase 3: Turn Into converts single & multiple blocks while preserving marks, RTL/LTR, children, and popupIds", () => {
  const doc = makeTreeDoc();

  // 1. Turn Toggle (with child + popupIds on both parent & child) into ToggleHeading H2 -> preserves child AND both popups!
  const toggleToTH2 = turnBlockIdsInto(doc, ["tg1"], "toggleHeading", { level: 2 });
  assert.equal(toggleToTH2.changed, true);
  const th = toggleToTH2.doc.content[1];
  assert.equal(th.type, "toggleHeading");
  assert.equal(th.attrs.level, 2);
  assert.equal(th.attrs.id, "tg1");
  assert.equal(th.attrs.direction, "rtl");
  assert.deepEqual(th.attrs.popupIds, ["pop-tg"]);
  assert.equal(th.content.length, 2);
  assert.equal(th.content[1].attrs.id, "tg1-c1");
  assert.deepEqual(th.content[1].attrs.popupIds, ["pop-child"]);

  // 2. Turn Toggle into Heading H1 -> converts summary to H1 (keeping id & pop-tg) AND lifts child tg1-c1 right after (keeping pop-child)!
  const toggleToH1 = turnBlockIdsInto(doc, ["tg1"], "heading", { level: 1 });
  assert.equal(toggleToH1.changed, true);
  assert.equal(toggleToH1.doc.content[1].type, "heading");
  assert.equal(toggleToH1.doc.content[1].attrs.id, "tg1");
  assert.deepEqual(toggleToH1.doc.content[1].attrs.popupIds, ["pop-tg"]);
  assert.equal(toggleToH1.doc.content[2].attrs.id, "tg1-c1");
  assert.deepEqual(toggleToH1.doc.content[2].attrs.popupIds, ["pop-child"]);

  // 3. Multi-block Turn Into: convert p1 (RTL, bold, pop-1) AND p2 (LTR, pop-2) together into Heading H3!
  const multiH3 = turnBlockIdsInto(doc, ["p1", "p2"], "heading", { level: 3 });
  assert.equal(multiH3.changed, true);
  assert.equal(multiH3.doc.content[0].type, "heading");
  assert.equal(multiH3.doc.content[0].attrs.direction, "rtl");
  assert.deepEqual(multiH3.doc.content[0].attrs.popupIds, ["pop-1"]);
  assert.deepEqual(multiH3.doc.content[0].content[0].marks, [{ type: "bold" }]);

  assert.equal(multiH3.doc.content[2].type, "heading");
  assert.equal(multiH3.doc.content[2].attrs.direction, "ltr");
  assert.deepEqual(multiH3.doc.content[2].attrs.popupIds, ["pop-2"]);

  // 4. Multi-block consecutive paragraphs -> bulletList merges into ONE list keeping each item's id, direction & popupIds!
  const twoParas = {
    type: "doc",
    content: [doc.content[0], doc.content[2]],
  };
  const toList = turnBlockIdsInto(twoParas, ["p1", "p2"], "bulletList");
  assert.equal(toList.doc.content.length, 1);
  assert.equal(toList.doc.content[0].type, "bulletList");
  assert.equal(toList.doc.content[0].content.length, 2);
  assert.equal(toList.doc.content[0].content[0].attrs.id, "p1");
  assert.deepEqual(toList.doc.content[0].content[0].attrs.popupIds, ["pop-1"]);
  assert.equal(toList.doc.content[0].content[1].attrs.id, "p2");
  assert.deepEqual(toList.doc.content[0].content[1].attrs.popupIds, ["pop-2"]);

  // 5. Turn Callout into Toggle -> preserves id, popupIds, direction & text
  const coToToggle = convertBlockNodeLosslessly(doc.content[3], "toggle")[0];
  assert.equal(coToToggle.type, "toggle");
  assert.equal(coToToggle.attrs.id, "co1");
  assert.deepEqual(coToToggle.attrs.popupIds, ["pop-co"]);
  assert.equal(coToToggle.content[0].content[0].text, "Callout text");
});
