import test from "node:test";
import assert from "node:assert/strict";
import { mergeTiptapDocuments } from "../lib/sync/mergeDocuments.js";
import {
  matchesParsedQuery,
  normalizeSearchText,
  parseSearchQuery,
} from "../lib/search/normalize.js";

test("3-way merge combines non-overlapping block edits cleanly", () => {
  const baseDoc = {
    type: "doc",
    content: [
      { type: "paragraph", attrs: { id: "b1" }, content: [{ type: "text", text: "One" }] },
      { type: "paragraph", attrs: { id: "b2" }, content: [{ type: "text", text: "Two" }] },
    ],
  };
  const serverDoc = {
    type: "doc",
    content: [
      { type: "paragraph", attrs: { id: "b1" }, content: [{ type: "text", text: "One edited on server" }] },
      { type: "paragraph", attrs: { id: "b2" }, content: [{ type: "text", text: "Two" }] },
    ],
  };
  const clientDoc = {
    type: "doc",
    content: [
      { type: "paragraph", attrs: { id: "b1" }, content: [{ type: "text", text: "One" }] },
      { type: "paragraph", attrs: { id: "b2" }, content: [{ type: "text", text: "Two edited on client" }] },
    ],
  };

  const res = mergeTiptapDocuments({ baseDoc, serverDoc, clientDoc });
  assert.equal(res.hasConflict, false);
  assert.equal(res.mergedDoc.content[0].content[0].text, "One edited on server");
  assert.equal(res.mergedDoc.content[1].content[0].text, "Two edited on client");
});

test("3-way merge detects true same-block conflict without silent overwrite", () => {
  const baseDoc = {
    type: "doc",
    content: [{ type: "paragraph", attrs: { id: "b1" }, content: [{ type: "text", text: "Base" }] }],
  };
  const serverDoc = {
    type: "doc",
    content: [{ type: "paragraph", attrs: { id: "b1" }, content: [{ type: "text", text: "Server edit" }] }],
  };
  const clientDoc = {
    type: "doc",
    content: [{ type: "paragraph", attrs: { id: "b1" }, content: [{ type: "text", text: "Client edit" }] }],
  };

  const res = mergeTiptapDocuments({ baseDoc, serverDoc, clientDoc });
  assert.equal(res.hasConflict, true);
  assert.deepEqual(res.conflictingBlockIds, ["b1"]);
});

test("Arabic/English normalization and quoted exact search", () => {
  assert.equal(normalizeSearchText("إدارة المعرفة"), normalizeSearchText("اداره المعرفه"));
  const parsed = parseSearchQuery('"my projects"');
  assert.equal(matchesParsedQuery("All of my projects here", parsed), true);
  assert.equal(matchesParsedQuery("projects my", parsed), false);
});
