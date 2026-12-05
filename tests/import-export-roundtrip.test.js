import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  buildNoshaFullExportZip,
  buildSelectedPagesExportFiles,
  buildSelectedPagesZip,
  exportPageToMarkdown,
  sanitizeExportFilename,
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

test("sanitizeExportFilename removes invalid characters and trims whitespace", () => {
  assert.equal(sanitizeExportFilename('  My/Page:Name*?"<>|  '), "My_Page_Name______");
  assert.equal(sanitizeExportFilename("   ", "fallback"), "fallback");
});

test("buildSelectedPagesExportFiles deduplicates filenames and preserves callout, taskList, and RTL/LTR HTML", () => {
  const pages = [
    { id: "p1", title: "Notes", titleDirection: "rtl" },
    { id: "p2", title: "Notes", titleDirection: "ltr" },
  ];
  const docs = [
    {
      pageId: "p1",
      contentJson: {
        type: "doc",
        content: [
          {
            type: "callout",
            attrs: { icon: "💡", direction: "rtl", alignment: "right" },
            content: [
              {
                type: "paragraph",
                attrs: { direction: "rtl", alignment: "right" },
                content: [
                  {
                    type: "text",
                    text: "ملاحظة مهمة",
                    marks: [
                      { type: "textStyle", attrs: { color: "#2563eb" } },
                      { type: "highlight", attrs: { color: "#fef08a" } },
                    ],
                  },
                ],
              },
            ],
          },
          {
            type: "taskList",
            content: [
              {
                type: "taskItem",
                attrs: { checked: true },
                content: [{ type: "paragraph", content: [{ type: "text", text: "Done" }] }],
              },
            ],
          },
        ],
      },
    },
    {
      pageId: "p2",
      contentJson: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { direction: "ltr", alignment: "left" },
            content: [{ type: "text", text: "English RTL test" }],
          },
        ],
      },
    },
  ];

  const files = buildSelectedPagesExportFiles({ pages, docs, popups: [] });
  assert.equal(files.length, 2);
  assert.equal(files[0].fileName, "Notes.html");
  assert.equal(files[1].fileName, "Notes (2).html");
  assert.match(files[0].html, /class="callout"/);
  assert.match(files[0].html, /class="task-list"/);
  assert.match(files[0].html, /checked/);
  assert.match(files[0].html, /color:#2563eb/);
  assert.match(files[0].html, /background-color:#fef08a/);
  assert.match(files[1].html, /dir="ltr"/);
});

test("buildSelectedPagesZip packs pages either at ZIP root or inside a named folder", async () => {
  const pages = [
    { id: "p1", title: "Alpha" },
    { id: "p2", title: "Beta" },
  ];
  const docs = [
    { pageId: "p1", contentJson: { type: "doc", content: [] } },
    { pageId: "p2", contentJson: { type: "doc", content: [] } },
  ];

  const flatBytes = await buildSelectedPagesZip({ pages, docs });
  const flatZip = await JSZip.loadAsync(flatBytes);
  assert.ok(flatZip.file("Alpha.html"));
  assert.ok(flatZip.file("Beta.html"));

  const folderBytes = await buildSelectedPagesZip({
    pages,
    docs,
    folderName: "My/Export",
  });
  const folderZip = await JSZip.loadAsync(folderBytes);
  assert.ok(folderZip.file("My_Export/Alpha.html"));
  assert.ok(folderZip.file("My_Export/Beta.html"));
});
