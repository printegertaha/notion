import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import Underline from "@tiptap/extension-underline";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Link from "@tiptap/extension-link";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import ListItem from "@tiptap/extension-list-item";
import { createNodeFromContent, getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { NoshaHighlight } from "../lib/editor/extensions/noshaHighlight.js";
import {
  buildClipboardPayload,
  isRichHtmlClipboard,
  parseExternalPasteToNodes,
  resolveExternalPasteContent,
} from "../lib/editor/clipboard.js";
import { importHtmlToTiptap } from "../lib/importExport/markdownImporter.js";

function createTestEditorSchema() {
  const NoshaCode = Code.extend({ excludes: "code" });
  const ExtendedListItem = ListItem.extend({ content: "block+" });
  const ExtendedTaskItem = TaskItem.extend({ content: "block+" }).configure({
    nested: true,
  });

  return getSchema([
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      code: false,
      listItem: false,
      link: false,
      underline: false,
      undoRedo: false,
    }),
    NoshaCode,
    ExtendedListItem,
    ExtendedTaskItem,
    Underline,
    TextStyle,
    Color,
    NoshaHighlight.configure({ multicolor: true }),
    Link.configure({
      openOnClick: false,
      protocols: ["http", "https", "mailto"],
    }),
    TaskList,
    Table.configure({ resizable: true }),
    TableRow,
    TableCell,
    TableHeader,
  ]);
}

function assertInsertableInSchema(schema, content) {
  const frag = createNodeFromContent(content, schema, {
    errorOnInvalidContent: true,
  });
  const nodes = frag?.content ? frag.content : [frag];
  for (const node of nodes) {
    node.check();
  }
  const state = EditorState.create({ schema });
  const tr = state.tr.replaceWith(0, state.doc.content.size, frag);
  tr.doc.check();
  return tr.doc;
}

test("createExtensions.js disables StarterKit default code mark exclusion via NoshaCode", () => {
  const src = fs.readFileSync("./lib/editor/createExtensions.js", "utf8");
  assert.match(src, /Code\.extend\(\{\s*excludes:\s*["']code["'],?\s*\}\)/);
  assert.match(src, /code:\s*false/);
});

test("Formatted paste with bold+code and italic+code (user Cloudinary snippet) passes ProseMirror check in both HTML and Markdown modes", () => {
  const schema = createTestEditorSchema();

  const markdownSample = `#### 

- **\`signature\`** *(إجباري)*: التوقيع اللي السيرفر ولّده بالـ \`API Secret\`.
- **\`timestamp\`** *(إجباري)*: نفس الـ timestamp بالثواني اللي دخل في حساب التوقيع.
- **\`api_key\`** *(إجباري)*: المفتاح العام بتاع حسابك على Cloudinary (عادي يظهر في الفرونت إند، ومش هو الـ Secret).
- **\`cloudName\`** *(إجباري)*: اسم حسابك عشان المتصفح يعرف يبعت لأي رابط رفع (\`https://api.cloudinary.com/v1_1/<cloudName>/auto/upload\`).
- **أي باراميترات تانية السيرفر حددها أو وقّع عليها** *(مثل \`folder\` أو \`tags\` أو \`public_id\` لو السيرفر هو اللي اختارهم)*: لازم المتصفح يبعتها لـ Cloudinary بنفس القيمة بالضبط، وإلا التوقيع هيفشل.`;

  const htmlSample = `<html><body><!--StartFragment--><h4></h4><ul><li><p><strong><code>signature</code></strong> <em>(إجباري)</em>: التوقيع اللي السيرفر ولّده بالـ <code>API Secret</code>.</p></li><li><p><strong><code>timestamp</code></strong> <em>(إجباري)</em>: نفس الـ timestamp بالثواني اللي دخل في حساب التوقيع.</p></li><li><p><strong><code>api_key</code></strong> <em>(إجباري)</em>: المفتاح العام بتاع حسابك على Cloudinary (عادي يظهر في الفرونت إند، ومش هو الـ Secret).</p></li><li><p><strong><code>cloudName</code></strong> <em>(إجباري)</em>: اسم حسابك عشان المتصفح يعرف يبعت لأي رابط رفع (<code>https://api.cloudinary.com/v1_1/&lt;cloudName&gt;/auto/upload</code>).</p></li><li><p><strong>أي باراميترات تانية السيرفر حددها أو وقّع عليها</strong> <em>(مثل <code>folder</code> أو <code>tags</code> أو <code>public_id</code> لو السيرفر هو اللي اختارهم)</em>: لازم المتصفح يبعتها لـ Cloudinary بنفس القيمة بالضبط، وإلا التوقيع هيفشل.</p></li></ul><!--EndFragment--></body></html>`;

  const resolvedFromHtml = resolveExternalPasteContent({
    html: htmlSample,
    plain: markdownSample,
  });
  assert.ok(resolvedFromHtml);
  assert.equal(resolvedFromHtml.isInline, false);
  const htmlDoc = assertInsertableInSchema(schema, resolvedFromHtml.content);
  assert.equal(htmlDoc.firstChild.type.name, "heading");
  assert.equal(htmlDoc.child(1).type.name, "bulletList");
  assert.equal(htmlDoc.child(1).childCount, 5);

  const resolvedFromMarkdown = resolveExternalPasteContent({
    html: "",
    plain: markdownSample,
  });
  assert.ok(resolvedFromMarkdown);
  assert.equal(resolvedFromMarkdown.isInline, false);
  const mdDoc = assertInsertableInSchema(schema, resolvedFromMarkdown.content);
  assert.equal(mdDoc.firstChild.type.name, "heading");
  assert.equal(mdDoc.child(1).type.name, "bulletList");
  assert.equal(mdDoc.child(1).childCount, 5);
});

test("importHtmlToTiptap handles 4-space indented HTML and strips <head>/<style>/<title> without creating false codeBlocks", () => {
  const schema = createTestEditorSchema();
  const prettyHtml = `<html>
  <head>
    <style>body { color: red; }</style>
    <title>Ignored Title</title>
  </head>
  <body>
    <div>
      <h4>Title</h4>

      <ul>
        <li><strong><code>api_key</code></strong>: قيمة المفتاح</li>
      </ul>
    </div>
  </body>
</html>`;

  const res = importHtmlToTiptap(prettyHtml);
  assert.equal(res.hasContent, true);
  assert.equal(res.documentJson.content[0].type, "heading");
  assert.equal(res.documentJson.content[1].type, "bulletList");
  const jsonStr = JSON.stringify(res.documentJson);
  assert.equal(jsonStr.includes("color: red"), false);
  assert.equal(jsonStr.includes("Ignored Title"), false);
  assertInsertableInSchema(schema, res.documentJson.content);
});

test("Google Docs styled spans normalize cleanly while VSCode Markdown HTML falls back to Markdown parsing", () => {
  const gdocsHtml = `<b id="docs-internal-guid-123" style="font-weight:normal"><p><span style="font-weight:700">Bold Text</span> <span style="font-style:italic">Italic Text</span> <span style="text-decoration:underline">Underlined</span></p></b>`;
  const gdocsResolved = resolveExternalPasteContent({
    html: gdocsHtml,
    plain: "Bold Text Italic Text Underlined",
  });
  assert.ok(gdocsResolved);
  const para = gdocsResolved.content[0];
  assert.equal(para.type, "paragraph");
  assert.deepEqual(para.content[0].marks, [{ type: "bold" }]);
  assert.deepEqual(para.content[2].marks, [{ type: "italic" }]);
  assert.deepEqual(para.content[4].marks, [{ type: "underline" }]);

  // VSCode copies Markdown inside <div><span>... with inline font-weight styles
  const vscodeHtml = `<div style="font-family: monospace;"><div><span style="font-weight: bold;">#### </span></div><br><div><span>- **\`signature\`**: test</span></div></div>`;
  const vscodePlain = "#### \n\n- **`signature`**: test";
  assert.equal(isRichHtmlClipboard(vscodeHtml, vscodePlain), false);
  const vscodeResolved = resolveExternalPasteContent({
    html: vscodeHtml,
    plain: vscodePlain,
  });
  assert.equal(vscodeResolved.content[0].type, "heading");
  assert.equal(vscodeResolved.content[1].type, "bulletList");
});

test("Inline formatted HTML/Markdown pastes inline when inside a non-empty textblock and respects LTR/RTL", () => {
  const inlineHtml = `<strong><code>signature</code></strong>`;
  const inlineRes = resolveExternalPasteContent({
    html: inlineHtml,
    plain: "signature",
    direction: "ltr",
    alignment: "left",
    isInsideNonEmptyTextblock: true,
  });
  assert.equal(inlineRes.isInline, true);
  assert.equal(inlineRes.content[0].type, "text");
  assert.deepEqual(inlineRes.content[0].marks, [
    { type: "bold" },
    { type: "code" },
  ]);

  const inlineMdRes = resolveExternalPasteContent({
    html: "",
    plain: "**`api_key`**",
    direction: "ltr",
    alignment: "left",
    isInsideNonEmptyTextblock: true,
  });
  assert.equal(inlineMdRes.isInline, true);
  assert.equal(inlineMdRes.content[0].text, "api_key");

  // Single-word plain text still returns null so native paste runs
  assert.equal(parseExternalPasteToNodes("signature"), null);

  // LTR direction propagates to Markdown blocks
  const ltrBlocks = parseExternalPasteToNodes("- item 1\n- item 2", {
    direction: "ltr",
    alignment: "left",
  });
  assert.equal(ltrBlocks[0].attrs.direction, "ltr");
  assert.equal(ltrBlocks[0].attrs.alignment, "left");
});

test("Toggle containing <li> bullets preserves toggle container across Nosha text-selection HTML, Block HTML roundtrip, and Notion <ul class=toggle>", () => {
  const schema = createTestEditorSchema();
  const ToggleSummary = schema.nodes.toggleSummary;
  assert.equal(ToggleSummary, undefined); // build schema with toggle nodes below

  // 1. Nosha ProseMirror native text-selection HTML (<div data-pm-slice><div data-type="toggle">)
  const noshaSelectionHtml = `<div data-pm-slice="1 1 []"><div data-type="toggle" data-open="true" dir="rtl" data-align="right"><summary><strong>السيرفر بتاعك بيرجع للمتصفح بيانات التفويض والتوقيع (مش الملف نفسه):</strong></summary><ul><li><p><strong><code>signature</code></strong> <em>(إجباري)</em>: التوقيع</p></li><li><p><strong><code>timestamp</code></strong> <em>(إجباري)</em>: الوقت</p></li></ul></div></div>`;
  const noshaRes = resolveExternalPasteContent({
    html: noshaSelectionHtml,
    plain: "السيرفر بتاعك...",
  });
  assert.ok(noshaRes);
  assert.equal(noshaRes.content.length, 1);
  assert.equal(noshaRes.content[0].type, "toggle");
  assert.equal(noshaRes.content[0].attrs.isOpen, true);
  assert.equal(noshaRes.content[0].content[0].type, "toggleSummary");
  assert.equal(
    noshaRes.content[0].content[0].content[0].text,
    "السيرفر بتاعك بيرجع للمتصفح بيانات التفويض والتوقيع (مش الملف نفسه):",
  );
  assert.equal(noshaRes.content[0].content[1].type, "bulletList");
  assert.equal(noshaRes.content[0].content[1].content.length, 2);

  // 2. Nosha buildClipboardPayload -> renderNodeToHtml -> resolveExternalPasteContent roundtrip
  const origToggle = {
    type: "toggle",
    attrs: { id: "t1", isOpen: true, direction: "rtl", alignment: "right" },
    content: [
      {
        type: "toggleSummary",
        content: [
          {
            type: "text",
            text: "السيرفر بتاعك بيرجع للمتصفح بيانات التفويض والتوقيع:",
            marks: [{ type: "bold" }],
          },
        ],
      },
      {
        type: "bulletList",
        attrs: { id: "bl1" },
        content: [
          {
            type: "listItem",
            attrs: { id: "li1" },
            content: [
              {
                type: "paragraph",
                attrs: { id: "p1" },
                content: [
                  {
                    type: "text",
                    text: "signature",
                    marks: [{ type: "bold" }, { type: "code" }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const payload = buildClipboardPayload({
    mode: "copy",
    sourcePageId: "page-1",
    nodes: [origToggle],
  });
  const htmlRoundtrip = resolveExternalPasteContent({
    html: payload.html,
    plain: payload.plainText,
  });
  assert.equal(htmlRoundtrip.content.length, 1);
  assert.equal(htmlRoundtrip.content[0].type, "toggle");
  assert.equal(htmlRoundtrip.content[0].attrs.isOpen, true);
  assert.equal(
    htmlRoundtrip.content[0].content[0].content[0].text,
    "السيرفر بتاعك بيرجع للمتصفح بيانات التفويض والتوقيع:",
  );
  assert.equal(htmlRoundtrip.content[0].content[1].type, "bulletList");

  // 3. Notion clipboard <ul class="toggle"><li><details open><summary><p><strong>...</strong></p></summary><ul><li>...</li></ul></details></li></ul>
  const notionToggleHtml = `<ul class="toggle"><li><details open=""><summary><p><strong>السيرفر بتاعك بيرجع للمتصفح بيانات التفويض والتوقيع (مش الملف نفسه):</strong></p></summary><ul><li><strong><code>signature</code></strong> <em>(إجباري)</em>: التوقيع</li></ul></details></li></ul>`;
  const notionRes = resolveExternalPasteContent({
    html: notionToggleHtml,
    plain: "",
  });
  assert.equal(notionRes.content.length, 1);
  assert.equal(notionRes.content[0].type, "toggle");
  assert.equal(notionRes.content[0].attrs.isOpen, true);
  assert.equal(
    notionRes.content[0].content[0].content[0].text,
    "السيرفر بتاعك بيرجع للمتصفح بيانات التفويض والتوقيع (مش الملف نفسه):",
  );
  assert.equal(notionRes.content[0].content[1].type, "bulletList");

  // 4. toggleHeading HTML roundtrip preserves level + isOpen + nested list
  const origToggleHeading = {
    type: "toggleHeading",
    attrs: { id: "th1", level: 3, isOpen: true, direction: "rtl", alignment: "right" },
    content: origToggle.content,
  };
  const thPayload = buildClipboardPayload({
    mode: "copy",
    sourcePageId: "page-1",
    nodes: [origToggleHeading],
  });
  const thRoundtrip = resolveExternalPasteContent({
    html: thPayload.html,
    plain: thPayload.plainText,
  });
  assert.equal(thRoundtrip.content[0].type, "toggleHeading");
  assert.equal(thRoundtrip.content[0].attrs.level, 3);
  assert.equal(thRoundtrip.content[0].attrs.isOpen, true);
  assert.equal(thRoundtrip.content[0].content[1].type, "bulletList");

  // 5. <ul class="toggle"> without inner <details> converts cleanly into toggle + bulletList
  const notionUlToggleNoDetails = `<ul class="toggle"><li><strong>العنوان</strong><ul><li>عنصر 1</li></ul></li></ul>`;
  const noDetailsRes = resolveExternalPasteContent({
    html: notionUlToggleNoDetails,
    plain: "",
  });
  assert.equal(noDetailsRes.content.length, 1);
  assert.equal(noDetailsRes.content[0].type, "toggle");
  assert.equal(noDetailsRes.content[0].content[0].content[0].text, "العنوان");
  assert.equal(noDetailsRes.content[0].content[1].type, "bulletList");
});
