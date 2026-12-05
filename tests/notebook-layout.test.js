import test from "node:test";
import assert from "node:assert/strict";
import {
  NOTEBOOK_DEFAULT_RATIO,
  NOTEBOOK_MAX_RATIO,
  NOTEBOOK_MIN_WIDTH_PX,
  clampNotebookWidthPx,
  computeCoverDragPosition,
  getNotebookWidthBounds,
  resolveNotebookWidth,
} from "../lib/pages/notebookLayout.js";

test("getNotebookWidthBounds enforces 2/3 default, 3/4 max, and >=708px min on standard & wide screens", () => {
  // Standard laptop (e.g. 1200px workspace after 240px sidebar on 1440px viewport)
  const laptop = getNotebookWidthBounds(1200);
  assert.equal(laptop.isCompactViewport, false);
  assert.equal(laptop.minPx, NOTEBOOK_MIN_WIDTH_PX);
  assert.equal(laptop.defaultPx, 800); // 2/3 of 1200 -> leaves 1/3 empty
  assert.equal(laptop.maxPx, 900); // 3/4 of 1200 -> leaves 1/4 empty

  // Expanded workspace when sidebar is collapsed (1440px workspace)
  const sidebarClosed = getNotebookWidthBounds(1440);
  assert.equal(sidebarClosed.minPx, NOTEBOOK_MIN_WIDTH_PX);
  assert.equal(sidebarClosed.defaultPx, 960);
  assert.equal(sidebarClosed.maxPx, 1080);

  // Ultrawide workspace (2400px -> min scales cleanly to 1/3 = 800px)
  const ultrawide = getNotebookWidthBounds(2400);
  assert.equal(ultrawide.minPx, 800);
  assert.equal(ultrawide.defaultPx, 1600);
  assert.equal(ultrawide.maxPx, 1800);

  // Mobile viewport falls back to compact fluid layout
  const mobile = getNotebookWidthBounds(600);
  assert.equal(mobile.isCompactViewport, true);
});

test("clampNotebookWidthPx and resolveNotebookWidth clamp custom ratios and support fullWidth fallback", () => {
  assert.equal(clampNotebookWidthPx(500, 1200), NOTEBOOK_MIN_WIDTH_PX);
  assert.equal(clampNotebookWidthPx(1180, 1200), 900);
  assert.equal(clampNotebookWidthPx(840, 1200), 840);

  const defaultLayout = resolveNotebookWidth(
    { font: "default", smallText: false, fullWidth: false },
    1200,
  );
  assert.equal(defaultLayout.widthPx, 800);
  assert.ok(Math.abs(defaultLayout.widthRatio - NOTEBOOK_DEFAULT_RATIO) < 0.001);

  const wideLayout = resolveNotebookWidth({ fullWidth: true }, 1200);
  assert.equal(wideLayout.widthPx, 900);
  assert.ok(Math.abs(wideLayout.widthRatio - NOTEBOOK_MAX_RATIO) < 0.001);

  const oversizedSaved = resolveNotebookWidth({ widthRatio: 0.95 }, 1200);
  assert.equal(oversizedSaved.widthPx, 900);

  const undersizedSaved = resolveNotebookWidth({ widthRatio: 0.3 }, 1200);
  assert.equal(undersizedSaved.widthPx, NOTEBOOK_MIN_WIDTH_PX);
});

test("computeCoverDragPosition pans smoothly along X/Y axes and clamps to [0, 100]", () => {
  const dragged = computeCoverDragPosition({ posX: 50, posY: 50 }, 100, -50, 1000, 200);
  assert.deepEqual(dragged, { posX: 40, posY: 75 });

  const clamped = computeCoverDragPosition({ posX: 5, posY: 95 }, 400, -200, 800, 200);
  assert.deepEqual(clamped, { posX: 0, posY: 100 });

  const defaults = computeCoverDragPosition(undefined, 0, 0, 1000, 240);
  assert.deepEqual(defaults, { posX: 50, posY: 50 });
});
