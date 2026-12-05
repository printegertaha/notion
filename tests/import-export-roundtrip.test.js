import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  buildNoshaFullExportZip,
  exportPageToMarkdown,
} from "../lib/importExport/exporters.js";
import {
  importZipBuffer,
  parseCsvToDatabasePayload,
} from "../lib/importExport/importers.js";
import { importMarkdownToTiptap } from "../lib/importExport/markdownImporter.js";

test("Markdown export -> re-import preserves headings, toggles, and code blocks", () => {
  const page = { id: "p1", title: "Lesson 1" };
  const doc = {
    contentJson: {
      type: "doc",
      content: [
        {
          type: "toggleHeading",
          attrs: { id: "t1", level: 3, isOpen: false },
          content: [
            { type: "toggleSummary", content: [{ type: "text", text: "Topic A" }] },
            { type: "codeBlock", attrs: { id: "c1", language: "js" }, content: [{ type: "text", text: "const x = 1;" }] },
          ],
        },
      ],
    },
  };

  const md = exportPageToMarkdown({ page, doc });
  const reimported = importMarkdownToTiptap(md);
  const toggleH3 = reimported.documentJson.content.find((n) => n.type === "toggleHeading");
  assert.ok(toggleH3);
  assert.equal(toggleH3.attrs.level, 3);
  assert.equal(toggleH3.content[1].type, "codeBlock");
});

test("CSV to database import creates properties and records", () => {
  const res = parseCsvToDatabasePayload("Name,Status\nTask 1,Done\nTask 2,Todo", "Tasks");
  assert.equal(res.properties.length, 2);
  assert.equal(res.records.length, 2);
  assert.equal(res.records[0].title, "Task 1");
});

test("ZIP import blocks Zip Slip path traversal", async () => {
  const zip = new JSZip();
  zip.file("../evil.md", "# Hack");
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  await assert.rejects(() => importZipBuffer(buf, "u1"), /Unsafe ZIP path/);
});

test("Nosha Full Export -> Import remaps all IDs cleanly without collisions", async () => {
  const snapshot = {
    pages: [{ id: "old-p1", title: "Root", parentPageId: null, databaseId: null }],
    pageDocuments: [
      {
        id: "old-p1",
        pageId: "old-p1",
        contentJson: {
          type: "doc",
          content: [{ type: "paragraph", attrs: { id: "old-b1", popupIds: ["old-pop1"] }, content: [{ type: "text", text: "Hi" }] }],
        },
      },
    ],
    popupDocuments: [
      {
        id: "old-pop1",
        sourceDocumentId: "old-p1",
        sourceBlockId: "old-b1",
        parentPopupDocumentId: null,
        title: "Popup",
        contentJson: { type: "doc", content: [] },
      },
    ],
    databases: [{ id: "old-db1", title: "DB" }],
    databaseProperties: [],
    databaseViews: [],
    databaseRelations: [],
    pageLinks: [],
    assets: [],
  };

  const zipBytes = await buildNoshaFullExportZip(snapshot);
  const imported = await importZipBuffer(Buffer.from(zipBytes), "u2");
  assert.equal(imported.kind, "nosha_full");
  const newPageId = imported.bundle.pages[0].id;
  const newPop = imported.bundle.popupDocuments[0];
  assert.notEqual(newPageId, "old-p1");
  assert.equal(newPop.sourceDocumentId, newPageId);
  assert.equal(newPop.sourceBlockId, imported.bundle.pageDocuments[0].contentJson.content[0].attrs.id);
});
