import test from "node:test";
import assert from "node:assert/strict";
import {
  computeCrossBlockRange,
  computeMarqueeRect,
  computeShiftArrowSelection,
  computeShiftClickSelection,
  doesRectIntersectBox,
  resolveEscapeSelectionTransition,
  resolveTwoStageSelectAll,
  shouldEnterCrossBlockSelection,
} from "../lib/editor/selectionHelpers.js";
import { getSelectableOrderedBlockIds } from "../lib/editor/blockTree.js";

function makeSampleDoc() {
  return {
    type: "doc",
    content: [
      { type: "paragraph", attrs: { id: "b1" }, content: [{ type: "text", text: "One" }] },
      { type: "paragraph", attrs: { id: "b2" }, content: [{ type: "text", text: "Two" }] },
      {
        type: "toggle",
        attrs: { id: "b3", isOpen: true },
        content: [
          { type: "toggleSummary", content: [{ type: "text", text: "Toggle" }] },
          { type: "paragraph", attrs: { id: "b3-child" }, content: [{ type: "text", text: "Inside" }] },
        ],
      },
      { type: "paragraph", attrs: { id: "b4" }, content: [{ type: "text", text: "Four" }] },
      { type: "paragraph", attrs: { id: "b5" }, content: [{ type: "text", text: "Five" }] },
    ],
  };
}

test("Phase 2: Single-block drag stays native; crossing into another block enters Cross-Block Selection Mode", () => {
  // Dragging within the SAME block (even large distance) -> stay in native text selection!
  assert.equal(
    shouldEnterCrossBlockSelection({
      startBlockId: "b1",
      hoverBlockId: "b1",
      sweepIds: ["b1"],
      distancePx: 60,
    }),
    false,
  );
  // Dragging slightly past the only/last block with no other block hit -> stay in native text selection!
  assert.equal(
    shouldEnterCrossBlockSelection({
      startBlockId: "b5",
      hoverBlockId: null,
      sweepIds: ["b5"],
      distancePx: 25,
    }),
    false,
  );
  // Crossing into b2 -> immediately switch to Block Selection Mode!
  assert.equal(
    shouldEnterCrossBlockSelection({
      startBlockId: "b1",
      hoverBlockId: "b2",
      sweepIds: ["b1", "b2"],
      distancePx: 12,
    }),
    true,
  );

  // Scroll-safe cross-block range from b1 to b4 includes all blocks in between
  const doc = makeSampleDoc();
  const visible = getSelectableOrderedBlockIds(doc);
  assert.deepEqual(
    computeCrossBlockRange({
      docJson: doc,
      visibleIds: visible,
      startBlockId: "b1",
      currentBlockId: "b4",
    }),
    ["b1", "b2", "b3", "b4"], // b3 absorbs b3-child automatically!
  );
});

test("Phase 2: Marquee Selection compensates for scroll and uses exact 2D bounding-box intersection", () => {
  // Started at client (50, 200) at scrollY=0, scrolled down +150px, pointer now at (300, 250)
  // Original document corner is now at viewport Y = 200 - 150 = 50!
  const box = computeMarqueeRect({
    startClientX: 50,
    startClientY: 200,
    startScrollX: 0,
    startScrollY: 0,
    currentClientX: 300,
    currentClientY: 250,
    currentScrollX: 0,
    currentScrollY: 150,
  });
  assert.deepEqual(box, {
    left: 50,
    top: 50,
    right: 300,
    bottom: 250,
    width: 250,
    height: 200,
  });

  // Intersecting block
  assert.equal(
    doesRectIntersectBox({ left: 100, right: 600, top: 100, bottom: 130, width: 500, height: 30 }, box),
    true,
  );
  // Block strictly outside horizontally (in far margin, untouched by marquee)
  assert.equal(
    doesRectIntersectBox({ left: 400, right: 700, top: 100, bottom: 130, width: 300, height: 30 }, box),
    false,
  );
  // Block strictly outside vertically
  assert.equal(
    doesRectIntersectBox({ left: 100, right: 600, top: 300, bottom: 340, width: 500, height: 40 }, box),
    false,
  );
});

test("Phase 2: Shift + Up / Down expands AND shrinks block selection accurately around anchor", () => {
  const doc = makeSampleDoc();
  const visible = ["b1", "b2", "b3", "b4", "b5"];

  // Anchor at b2, Shift+Down -> [b2, b3]
  const s1 = computeShiftArrowSelection({
    docJson: doc,
    visibleIds: visible,
    selectedIds: ["b2"],
    anchorId: "b2",
    focusId: "b2",
    direction: 1,
  });
  assert.deepEqual(s1, { selectedIds: ["b2", "b3"], anchorId: "b2", focusId: "b3" });

  // Shift+Down again -> [b2, b3, b4]
  const s2 = computeShiftArrowSelection({
    docJson: doc,
    visibleIds: visible,
    selectedIds: s1.selectedIds,
    anchorId: s1.anchorId,
    focusId: s1.focusId,
    direction: 1,
  });
  assert.deepEqual(s2, { selectedIds: ["b2", "b3", "b4"], anchorId: "b2", focusId: "b4" });

  // Shift+Up -> SHRINKS back to [b2, b3] (does NOT jump to b1!)
  const s3 = computeShiftArrowSelection({
    docJson: doc,
    visibleIds: visible,
    selectedIds: s2.selectedIds,
    anchorId: s2.anchorId,
    focusId: s2.focusId,
    direction: -1,
  });
  assert.deepEqual(s3, { selectedIds: ["b2", "b3"], anchorId: "b2", focusId: "b3" });

  // Shift+Up -> shrinks back to anchor [b2]
  const s4 = computeShiftArrowSelection({
    docJson: doc,
    visibleIds: visible,
    selectedIds: s3.selectedIds,
    anchorId: s3.anchorId,
    focusId: s3.focusId,
    direction: -1,
  });
  assert.deepEqual(s4, { selectedIds: ["b2"], anchorId: "b2", focusId: "b2" });

  // Shift+Up again -> crosses anchor upward to [b1, b2]
  const s5 = computeShiftArrowSelection({
    docJson: doc,
    visibleIds: visible,
    selectedIds: s4.selectedIds,
    anchorId: s4.anchorId,
    focusId: s4.focusId,
    direction: -1,
  });
  assert.deepEqual(s5, { selectedIds: ["b1", "b2"], anchorId: "b2", focusId: "b1" });
});

test("Phase 2: Shift + Click works from typing mode across blocks and preserves native Shift+Click inside same block", () => {
  const doc = makeSampleDoc();
  const visible = ["b1", "b2", "b3", "b4", "b5"];

  // Shift+Click inside the SAME active block while typing -> returns null (native text range selection!)
  assert.equal(
    computeShiftClickSelection({
      docJson: doc,
      visibleIds: visible,
      hasBlockSelection: false,
      activeBlockId: "b2",
      clickedBlockId: "b2",
    }),
    null,
  );

  // Shift+Click on b4 while typing in b2 -> selects block range [b2, b3, b4]
  const fromTyping = computeShiftClickSelection({
    docJson: doc,
    visibleIds: visible,
    hasBlockSelection: false,
    activeBlockId: "b2",
    clickedBlockId: "b4",
  });
  assert.deepEqual(fromTyping, {
    selectedIds: ["b2", "b3", "b4"],
    anchorId: "b2",
    focusId: "b4",
  });

  // Subsequent Shift+Click on b1 while in block selection -> re-ranges from anchor b2 up to b1
  const reversed = computeShiftClickSelection({
    docJson: doc,
    visibleIds: visible,
    hasBlockSelection: true,
    activeBlockId: "b2",
    anchorId: fromTyping.anchorId,
    clickedBlockId: "b1",
  });
  assert.deepEqual(reversed, {
    selectedIds: ["b1", "b2"],
    anchorId: "b2",
    focusId: "b1",
  });
});

test("Phase 2: Esc 2-stage (block -> clear) and Ctrl/Cmd+A 2-stage (block text -> all blocks)", () => {
  // 1st Esc while typing in b2 -> selects b2
  assert.deepEqual(
    resolveEscapeSelectionTransition({
      hasBlockSelection: false,
      isEditorFocused: true,
      activeBlockId: "b2",
    }),
    { action: "select_block", selectedIds: ["b2"], anchorId: "b2", focusId: "b2" },
  );

  // 2nd Esc while in block selection -> clears selection
  assert.deepEqual(
    resolveEscapeSelectionTransition({
      hasBlockSelection: true,
      isEditorFocused: false,
      activeBlockId: null,
    }),
    { action: "clear_selection", selectedIds: [], anchorId: null, focusId: null },
  );

  // 1st Ctrl+A inside non-empty block with partial/collapsed caret -> selects block text ONLY
  assert.deepEqual(
    resolveTwoStageSelectAll({
      isBlockSelectionMode: false,
      blockStart: 10,
      blockEnd: 24,
      selectionFrom: 15,
      selectionTo: 15,
      allBlockIds: ["b1", "b2", "b3"],
    }),
    { stage: 1, from: 10, to: 24 },
  );

  // 2nd Ctrl+A when block text is already fully selected -> selects ALL page blocks
  assert.deepEqual(
    resolveTwoStageSelectAll({
      isBlockSelectionMode: false,
      blockStart: 10,
      blockEnd: 24,
      selectionFrom: 10,
      selectionTo: 24,
      allBlockIds: ["b1", "b2", "b3"],
    }),
    { stage: 2, selectedIds: ["b1", "b2", "b3"] },
  );

  // Ctrl+A while already in Block Selection Mode -> selects ALL page blocks
  assert.deepEqual(
    resolveTwoStageSelectAll({
      isBlockSelectionMode: true,
      blockStart: 0,
      blockEnd: 0,
      selectionFrom: 0,
      selectionTo: 0,
      allBlockIds: ["b1", "b2", "b3"],
    }),
    { stage: 2, selectedIds: ["b1", "b2", "b3"] },
  );
});
