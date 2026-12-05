import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCalendarGrid,
  collectAllowedPageIds,
  filterAndSortTrashItems,
  formatDateKey,
  getDatePresetRange,
  matchesDateFilter,
} from "../lib/search/filters.js";

test("buildCalendarGrid generates 42-cell Sunday-first matrix matching Dec 2026 layout", () => {
  const cells = buildCalendarGrid(2026, 11); // December 2026
  assert.equal(cells.length, 42);
  assert.equal(cells[0].dateKey, "2026-11-29");
  assert.equal(cells[0].inCurrentMonth, false);
  assert.equal(cells[2].dateKey, "2026-12-01");
  assert.equal(cells[2].inCurrentMonth, true);
  assert.equal(cells[5].dateKey, "2026-12-04");
  assert.equal(cells[41].dateKey, "2027-01-09");
  assert.equal(cells[41].inCurrentMonth, false);
});

test("getDatePresetRange produces inclusive local date ranges for today, last7, and last30", () => {
  const ref = new Date(2026, 11, 4, 15, 30, 0); // Dec 4, 2026 local
  assert.equal(formatDateKey(ref), "2026-12-04");
  assert.deepEqual(getDatePresetRange("today", ref), {
    from: "2026-12-04",
    to: "2026-12-04",
  });
  assert.deepEqual(getDatePresetRange("last7", ref), {
    from: "2026-11-28",
    to: "2026-12-04",
  });
  assert.deepEqual(getDatePresetRange("last30", ref), {
    from: "2026-11-05",
    to: "2026-12-04",
  });
});

test("matchesDateFilter filters accurately by both Last edited and Created fields", () => {
  const page = {
    createdAt: new Date(2026, 10, 10, 12, 0, 0).toISOString(), // Nov 10, 2026
    updatedAt: new Date(2026, 11, 4, 14, 0, 0).toISOString(), // Dec 4, 2026
  };

  assert.equal(
    matchesDateFilter(page, {
      dateField: "edited",
      dateFrom: "2026-12-04",
      dateTo: "2026-12-04",
    }),
    true,
  );
  assert.equal(
    matchesDateFilter(page, {
      dateField: "created",
      dateFrom: "2026-12-04",
      dateTo: "2026-12-04",
    }),
    false,
  );
  assert.equal(
    matchesDateFilter(page, {
      dateField: "created",
      dateFrom: "2026-11-01",
      dateTo: "2026-11-30",
    }),
    true,
  );
});

test("collectAllowedPageIds returns union of selected pages and all nested subpages", () => {
  const pages = [
    { id: "root-a", parentPageId: null },
    { id: "child-a1", parentPageId: "root-a" },
    { id: "grandchild-a1", parentPageId: "child-a1" },
    { id: "root-b", parentPageId: null },
    { id: "root-c", parentPageId: null },
  ];

  assert.equal(collectAllowedPageIds(pages, []), null);

  const allowed = collectAllowedPageIds(pages, ["root-a", "root-c"]);
  assert.deepEqual(
    [...allowed].sort(),
    ["child-a1", "grandchild-a1", "root-a", "root-c"],
  );
});

test("filterAndSortTrashItems defaults to newest deleted first and supports oldest, alphabetical, and date filters", () => {
  const items = [
    { id: "p-old", kind: "page", title: "Beta", deletedAt: "2026-12-01T10:00:00.000Z" },
    { id: "p-mid", kind: "page", title: "Alpha", deletedAt: "2026-12-03T10:00:00.000Z" },
    { id: "db-new", kind: "database", title: "Gamma", deletedAt: "2026-12-04T15:00:00.000Z" },
  ];

  // Default: newest deleted first
  assert.deepEqual(
    filterAndSortTrashItems(items).map((i) => i.id),
    ["db-new", "p-mid", "p-old"],
  );

  // Oldest deleted first
  assert.deepEqual(
    filterAndSortTrashItems(items, { sortBy: "oldest" }).map((i) => i.id),
    ["p-old", "p-mid", "db-new"],
  );

  // Alphabetical A-Z and Z-A
  assert.deepEqual(
    filterAndSortTrashItems(items, { sortBy: "az", locale: "en" }).map((i) => i.id),
    ["p-mid", "p-old", "db-new"],
  );
  assert.deepEqual(
    filterAndSortTrashItems(items, { sortBy: "za", locale: "en" }).map((i) => i.id),
    ["db-new", "p-old", "p-mid"],
  );

  // Date range filter (only Dec 3..Dec 4)
  assert.deepEqual(
    filterAndSortTrashItems(items, {
      dateFrom: "2026-12-03",
      dateTo: "2026-12-04",
    }).map((i) => i.id),
    ["db-new", "p-mid"],
  );
});
