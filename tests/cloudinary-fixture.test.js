import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  extractPlainTextFromHast,
  importMarkdownToTiptap,
} from "../lib/importExport/markdownImporter.js";
import { extractPlainTextFromDoc } from "../lib/sync/mergeDocuments.js";

test("fixtures/cloudinary.md AST regression & 100% text-node parity", () => {
  const md = fs.readFileSync("./fixtures/cloudinary.md", "utf8");
  const res = importMarkdownToTiptap(md);

  let h1 = 0;
  let toggles = 0;
  let toggleH3 = 0;
  let boldSummaries = 0;
  let maxDepth = 0;
  let codeBlocks = 0;
  let blockquotes = 0;
  let dividers = 0;
  const langs = [];
  const links = [];
  const inlineCodeTexts = [];
  const codeBlockTexts = [];

  function walk(node, depth = 0) {
    if (!node) return;
    if (node.type === "heading" && node.attrs?.level === 1) h1++;
    if (node.type === "toggle" || node.type === "toggleHeading") {
      toggles++;
      const nextDepth = depth + 1;
      if (nextDepth > maxDepth) maxDepth = nextDepth;
      if (node.type === "toggleHeading" && node.attrs?.level === 3) {
        toggleH3++;
      }
      const summary = node.content?.[0];
      if (
        node.type === "toggle" &&
        summary?.content?.some((c) => c.marks?.some((m) => m.type === "bold"))
      ) {
        boldSummaries++;
      }
      for (const c of node.content || []) walk(c, nextDepth);
      return;
    }
    if (node.type === "codeBlock") {
      codeBlocks++;
      langs.push(node.attrs?.language);
      codeBlockTexts.push((node.content || []).map((c) => c.text || "").join(""));
      return;
    }
    if (node.type === "blockquote") blockquotes++;
    if (node.type === "horizontalRule") dividers++;
    if (node.type === "text") {
      for (const m of node.marks || []) {
        if (m.type === "link" && m.attrs?.href) links.push(m.attrs.href);
        if (m.type === "code") inlineCodeTexts.push(node.text);
      }
    }
    for (const c of node.content || []) walk(c, depth);
  }

  walk(res.documentJson);

  assert.equal(h1, 1);
  assert.equal(toggles, 15);
  assert.equal(toggleH3, 4);
  assert.equal(boldSummaries, 3);
  assert.equal(maxDepth, 3);
  assert.equal(codeBlocks, 10);
  assert.ok(langs.includes("javascript"));
  assert.ok(langs.includes("bash"));
  assert.ok(langs.includes("jsx"));
  assert.equal(blockquotes, 3);
  assert.equal(dividers, 4);
  assert.equal(res.importReport.flattenedTags.length, 0);

  // Edge cases from Argon audit
  assert.ok(links.includes("https://share.gemini.google/JiKqnKgG2ZpP"));
  assert.ok(inlineCodeTexts.includes("<canvas>"));
  const allCode = codeBlockTexts.join("\n");
  assert.ok(allCode.includes("<YOUR_CLOUD_NAME>"));
  assert.ok(allCode.includes("<Image"));

  // 100% text-node parity check
  const hastText = extractPlainTextFromHast(res.hastTree);
  const docText = extractPlainTextFromDoc(res.documentJson);
  assert.equal(docText, hastText);
});
