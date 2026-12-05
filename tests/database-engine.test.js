import test from "node:test";
import assert from "node:assert/strict";
import {
  computeRollupValue,
  evaluateFilterGroup,
  groupResolvedRows,
  isLossyPropertyConversion,
  resolveRecordValues,
  searchDatabaseRecords,
  sortResolvedRows,
} from "../lib/database/engine.js";
import { neutralizeCsvCell } from "../lib/importExport/exporters.js";

test("Database filters, sorts, groups, rollups, and body-excluding DB search", () => {
  const properties = [
    { id: "p_title", databaseId: "db1", name: "Title", type: "title", config: {} },
    { id: "p_score", databaseId: "db1", name: "Score", type: "number", config: {} },
    {
      id: "p_status",
      databaseId: "db1",
      name: "Status",
      type: "status",
      config: { options: [{ id: "todo", name: "To-do" }, { id: "done", name: "Done" }] },
    },
    { id: "p_rel", databaseId: "db1", name: "Parent", type: "relation", config: { targetDatabaseId: "db1" } },
    {
      id: "p_roll",
      databaseId: "db1",
      name: "RelatedSum",
      type: "rollup",
      config: { relationPropertyId: "p_rel", targetPropertyId: "p_score", aggregation: "sum" },
    },
  ];

  const pages = [
    {
      id: "r1",
      databaseId: "db1",
      title: "Alpha Project",
      propertiesJson: { p_score: 40, p_status: "todo" },
      bodyNoteOnly: "SECRET_BODY_KEYWORD",
    },
    {
      id: "r2",
      databaseId: "db1",
      title: "Beta Task",
      propertiesJson: { p_score: 60, p_status: "done" },
    },
  ];

  const allPagesById = new Map(pages.map((p) => [p.id, p]));
  const allPropsById = new Map(properties.map((p) => [p.id, p]));
  const propMap = new Map(properties.map((p) => [p.id, p]));
  const relations = [
    { relationPropertyId: "p_rel", sourcePageId: "r2", targetPageId: "r1" },
  ];

  const rows = pages.map((record) => ({
    record,
    resolved: resolveRecordValues({
      record,
      properties,
      allPagesById,
      allRelations: relations,
      allPropertiesById: allPropsById,
      currentUser: { id: "u1", name: "Taha", hasRealEmail: false },
    }),
  }));

  // Rollup sums r1's score (40) onto r2
  assert.equal(rows[1].resolved.p_roll, 40);

  // Nested AND/OR filter
  const filtered = rows.filter((r) =>
    evaluateFilterGroup(
      r.resolved,
      {
        operator: "and",
        rules: [{ propertyId: "p_score", op: "greater", value: 50 }],
      },
      propMap,
    ),
  );
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].record.id, "r2");

  // Multi sort
  const sorted = sortResolvedRows(
    rows,
    [{ propertyId: "p_score", direction: "desc" }],
    propMap,
  );
  assert.equal(sorted[0].record.id, "r2");

  // Grouping includes empty group
  const groups = groupResolvedRows(rows, "p_status", propMap);
  assert.ok(groups.some((g) => g.isEmptyGroup));

  // Database search searches titles & properties ONLY, not body
  assert.equal(searchDatabaseRecords(rows, properties, "Alpha").length, 1);
  assert.equal(searchDatabaseRecords(rows, properties, "SECRET_BODY_KEYWORD").length, 0);

  assert.equal(computeRollupValue([10, 20, null], "average"), 15);
  assert.equal(isLossyPropertyConversion("text", "number"), true);
  assert.equal(neutralizeCsvCell("=CMD()"), "'=CMD()");
});
