import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";

function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `blk-${Math.random().toString(36).slice(2, 11)}`;
}

export function isSafeUrl(url) {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return true;
  try {
    const parsed = new URL(trimmed);
    return ["http:", "https:", "mailto:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

const NOSHA_SANITIZE_SCHEMA = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames || []),
    "details",
    "summary",
    "u",
    "s",
    "del",
    "mark",
    "sub",
    "sup",
    "input",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
  ],
  attributes: {
    ...(defaultSchema.attributes || {}),
    details: ["open"],
    summary: [],
    code: [["className", /^language-[a-zA-Z0-9_+-]+$/]],
    pre: [["className", /^language-[a-zA-Z0-9_+-]+$/]],
    input: [
      ["type", "checkbox"],
      "checked",
      "disabled",
    ],
    a: ["href", "title"],
    img: ["src", "alt", "title"],
    th: ["align"],
    td: ["align"],
  },
  protocols: {
    href: ["http", "https", "mailto"],
    src: ["http", "https", "data"],
  },
};

const BLOCK_TAGS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "details",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "hr",
  "table",
  "img",
  "div",
]);

function mergeMarks(existingMarks, newMark) {
  const next = [...existingMarks];
  if (!next.some((m) => m.type === newMark.type)) {
    next.push(newMark);
  }
  return next;
}

function collectInlineNodes(hastNode, activeMarks = [], report = { flattened: [] }) {
  if (!hastNode) return [];
  if (hastNode.type === "text") {
    if (!hastNode.value) return [];
    const node = { type: "text", text: hastNode.value };
    if (activeMarks.length > 0) node.marks = activeMarks;
    return [node];
  }
  if (hastNode.type !== "element") return [];

  const tag = hastNode.tagName?.toLowerCase();
  if (tag === "br") {
    return [{ type: "hardBreak" }];
  }
  if (tag === "strong" || tag === "b") {
    const marks = mergeMarks(activeMarks, { type: "bold" });
    return (hastNode.children || []).flatMap((c) => collectInlineNodes(c, marks, report));
  }
  if (tag === "em" || tag === "i") {
    const marks = mergeMarks(activeMarks, { type: "italic" });
    return (hastNode.children || []).flatMap((c) => collectInlineNodes(c, marks, report));
  }
  if (tag === "u") {
    const marks = mergeMarks(activeMarks, { type: "underline" });
    return (hastNode.children || []).flatMap((c) => collectInlineNodes(c, marks, report));
  }
  if (tag === "s" || tag === "del" || tag === "strike") {
    const marks = mergeMarks(activeMarks, { type: "strike" });
    return (hastNode.children || []).flatMap((c) => collectInlineNodes(c, marks, report));
  }
  if (tag === "code") {
    const marks = mergeMarks(activeMarks, { type: "code" });
    return (hastNode.children || []).flatMap((c) => collectInlineNodes(c, marks, report));
  }
  if (tag === "mark") {
    const marks = mergeMarks(activeMarks, {
      type: "highlight",
      attrs: { color: "#fef08a" },
    });
    return (hastNode.children || []).flatMap((c) => collectInlineNodes(c, marks, report));
  }
  if (tag === "a") {
    const href = hastNode.properties?.href;
    if (isSafeUrl(href)) {
      const marks = mergeMarks(activeMarks, {
        type: "link",
        attrs: { href: String(href) },
      });
      return (hastNode.children || []).flatMap((c) => collectInlineNodes(c, marks, report));
    }
    return (hastNode.children || []).flatMap((c) => collectInlineNodes(c, activeMarks, report));
  }

  // Any other inline container: unwrap preserving text & marks
  if (!BLOCK_TAGS.has(tag)) {
    return (hastNode.children || []).flatMap((c) =>
      collectInlineNodes(c, activeMarks, report),
    );
  }
  return [];
}

function extractTextVerbatim(hastNode) {
  if (!hastNode) return "";
  if (hastNode.type === "text") return hastNode.value || "";
  if (Array.isArray(hastNode.children)) {
    return hastNode.children.map(extractTextVerbatim).join("");
  }
  return "";
}

function makeParagraph(inlineNodes) {
  return {
    type: "paragraph",
    attrs: {
      id: makeId(),
      direction: "rtl",
      alignment: "right",
    },
    content: inlineNodes.filter(Boolean),
  };
}

function wrapMixedChildrenToBlocks(children, options, report) {
  const blocks = [];
  let inlineBuffer = [];

  const flushInline = () => {
    // Discard pure whitespace-only buffers between block tags
    const meaningful = inlineBuffer.filter(
      (n) => n.type !== "text" || n.text.replace(/\s+/g, "") !== "",
    );
    if (meaningful.length > 0) {
      // Trim leading/trailing newlines on first/last text nodes
      const trimmed = [...inlineBuffer];
      if (trimmed[0]?.type === "text") {
        trimmed[0] = { ...trimmed[0], text: trimmed[0].text.replace(/^\n+/, "") };
      }
      const lastIdx = trimmed.length - 1;
      if (trimmed[lastIdx]?.type === "text") {
        trimmed[lastIdx] = {
          ...trimmed[lastIdx],
          text: trimmed[lastIdx].text.replace(/\n+$/, ""),
        };
      }
      const nonEmpty = trimmed.filter((n) => n.type !== "text" || n.text.length > 0);
      if (nonEmpty.length > 0) {
        blocks.push(makeParagraph(nonEmpty));
      }
    }
    inlineBuffer = [];
  };

  for (const child of children || []) {
    if (child.type === "element" && BLOCK_TAGS.has(child.tagName?.toLowerCase())) {
      flushInline();
      const converted = convertElementToBlocks(child, options, report);
      blocks.push(...converted);
    } else {
      inlineBuffer.push(...collectInlineNodes(child, [], report));
    }
  }
  flushInline();
  return blocks;
}

function convertSummaryNode(summaryEl, report) {
  const children = summaryEl?.children || [];
  let headingLevel = null;
  const inlineContent = [];

  for (const child of children) {
    if (child.type === "element" && /^h([1-6])$/i.test(child.tagName || "")) {
      headingLevel = Number(child.tagName.slice(1));
      inlineContent.push(...collectInlineNodes({ type: "element", tagName: "span", children: child.children }, [], report));
    } else {
      inlineContent.push(...collectInlineNodes(child, [], report));
    }
  }

  return {
    headingLevel,
    summaryNode: {
      type: "toggleSummary",
      content: inlineContent,
    },
  };
}

function convertListElement(el, options, report) {
  const tag = el.tagName.toLowerCase();
  const listItems = (el.children || []).filter(
    (c) => c.type === "element" && c.tagName?.toLowerCase() === "li",
  );

  // Detect GFM task list
  const isTaskList = listItems.some((li) =>
    (li.children || []).some(
      (c) =>
        (c.type === "element" && c.tagName === "input" && c.properties?.type === "checkbox") ||
        (c.type === "element" &&
          c.tagName === "p" &&
          c.children?.[0]?.type === "element" &&
          c.children[0].tagName === "input"),
    ),
  );

  if (isTaskList) {
    const taskItems = listItems.map((li) => {
      let checked = false;
      const cleanedChildren = (li.children || []).map((c) => {
        if (c.type === "element" && c.tagName === "input") {
          checked = Boolean(c.properties?.checked);
          return null;
        }
        if (c.type === "element" && c.tagName === "p" && c.children?.[0]?.tagName === "input") {
          checked = Boolean(c.children[0].properties?.checked);
          return { ...c, children: c.children.slice(1) };
        }
        return c;
      }).filter(Boolean);

      const blocks = wrapMixedChildrenToBlocks(cleanedChildren, options, report);
      return {
        type: "taskItem",
        attrs: { id: makeId(), checked, direction: "rtl", alignment: "right" },
        content: blocks.length ? blocks : [makeParagraph([])],
      };
    });

    return [
      {
        type: "taskList",
        attrs: { id: makeId(), direction: "rtl", alignment: "right" },
        content: taskItems,
      },
    ];
  }

  const items = listItems.map((li) => {
    const blocks = wrapMixedChildrenToBlocks(li.children || [], options, report);
    return {
      type: "listItem",
      attrs: { id: makeId(), direction: "rtl", alignment: "right" },
      content: blocks.length ? blocks : [makeParagraph([])],
    };
  });

  return [
    {
      type: tag === "ol" ? "orderedList" : "bulletList",
      attrs: { id: makeId(), direction: "rtl", alignment: "right" },
      content: items.length
        ? items
        : [{ type: "listItem", attrs: { id: makeId() }, content: [makeParagraph([])] }],
    },
  ];
}

function convertTableElement(tableEl, report) {
  const rows = [];
  function gatherRows(node) {
    if (!node || node.type !== "element") return;
    if (node.tagName === "tr") {
      rows.push(node);
      return;
    }
    for (const c of node.children || []) gatherRows(c);
  }
  gatherRows(tableEl);

  const tiptapRows = rows.map((tr) => {
    const cells = (tr.children || []).filter(
      (c) => c.type === "element" && (c.tagName === "th" || c.tagName === "td"),
    );
    return {
      type: "tableRow",
      content: cells.map((cell) => ({
        type: cell.tagName === "th" ? "tableHeader" : "tableCell",
        content: [makeParagraph(collectInlineNodes({ type: "element", tagName: "span", children: cell.children }, [], report))],
      })),
    };
  });

  if (tiptapRows.length === 0) return [];
  return [
    {
      type: "table",
      attrs: { id: makeId(), direction: "rtl", alignment: "right" },
      content: tiptapRows,
    },
  ];
}

function convertElementToBlocks(el, options, report) {
  if (!el || el.type !== "element") return [];
  const tag = el.tagName?.toLowerCase();

  if (tag === "p") {
    const children = el.children || [];
    // If paragraph wraps a single image, promote to imageBlock
    if (children.length === 1 && children[0].type === "element" && children[0].tagName === "img") {
      return convertElementToBlocks(children[0], options, report);
    }
    const inline = collectInlineNodes({ type: "element", tagName: "span", children }, [], report);
    if (inline.length === 0) return [];
    return [makeParagraph(inline)];
  }

  if (/^h([1-6])$/.test(tag)) {
    const level = Number(tag.slice(1));
    const inline = collectInlineNodes({ type: "element", tagName: "span", children: el.children || [] }, [], report);
    return [
      {
        type: "heading",
        attrs: { id: makeId(), level, direction: "rtl", alignment: "right" },
        content: inline,
      },
    ];
  }

  if (tag === "details") {
    const children = el.children || [];
    const summaryIdx = children.findIndex(
      (c) => c.type === "element" && c.tagName?.toLowerCase() === "summary",
    );
    let summaryNode = { type: "toggleSummary", content: [] };
    let headingLevel = null;
    const bodyChildren = [];

    children.forEach((child, idx) => {
      if (idx === summaryIdx) {
        const res = convertSummaryNode(child, report);
        summaryNode = res.summaryNode;
        headingLevel = res.headingLevel;
      } else {
        bodyChildren.push(child);
      }
    });

    const bodyBlocks = wrapMixedChildrenToBlocks(bodyChildren, options, report);
    const isOpen = Boolean(el.properties?.open !== undefined && el.properties?.open !== false);

    if (headingLevel) {
      return [
        {
          type: "toggleHeading",
          attrs: {
            id: makeId(),
            level: headingLevel,
            isOpen,
            direction: "rtl",
            alignment: "right",
          },
          content: [summaryNode, ...(bodyBlocks.length ? bodyBlocks : [makeParagraph([])])],
        },
      ];
    }

    return [
      {
        type: "toggle",
        attrs: {
          id: makeId(),
          isOpen,
          direction: "rtl",
          alignment: "right",
        },
        content: [summaryNode, ...(bodyBlocks.length ? bodyBlocks : [makeParagraph([])])],
      },
    ];
  }

  if (tag === "ul" || tag === "ol") {
    return convertListElement(el, options, report);
  }

  if (tag === "blockquote") {
    const bodyBlocks = wrapMixedChildrenToBlocks(el.children || [], options, report);
    return [
      {
        type: "blockquote",
        attrs: { id: makeId(), direction: "rtl", alignment: "right" },
        content: bodyBlocks.length ? bodyBlocks : [makeParagraph([])],
      },
    ];
  }

  if (tag === "pre") {
    const codeEl = (el.children || []).find(
      (c) => c.type === "element" && c.tagName?.toLowerCase() === "code",
    );
    const classNames = [
      ...(Array.isArray(codeEl?.properties?.className) ? codeEl.properties.className : []),
      ...(Array.isArray(el.properties?.className) ? el.properties.className : []),
    ];
    const langClass = classNames.find((c) => typeof c === "string" && c.startsWith("language-"));
    const language = langClass ? langClass.replace(/^language-/, "") : "plaintext";
    const rawCode = extractTextVerbatim(codeEl || el).replace(/\n$/, "");

    return [
      {
        type: "codeBlock",
        attrs: {
          id: makeId(),
          language,
          direction: "ltr",
          alignment: "left",
          wrap: false,
        },
        content: rawCode ? [{ type: "text", text: rawCode }] : [],
      },
    ];
  }

  if (tag === "hr") {
    return [
      {
        type: "horizontalRule",
        attrs: { id: makeId() },
      },
    ];
  }

  if (tag === "table") {
    return convertTableElement(el, report);
  }

  if (tag === "img") {
    const rawSrc = el.properties?.src || "";
    const resolvedAsset =
      typeof options.resolveImageSrc === "function"
        ? options.resolveImageSrc(rawSrc)
        : null;
    return [
      {
        type: "imageBlock",
        attrs: {
          id: makeId(),
          assetId: resolvedAsset?.assetId || null,
          src: resolvedAsset?.assetId ? null : isSafeUrl(rawSrc) ? rawSrc : null,
          fileName: resolvedAsset?.fileName || el.properties?.alt || "image",
          alt: el.properties?.alt || "",
          caption: el.properties?.title || "",
          widthPercent: 100,
          aspectLocked: true,
          align: "center",
        },
      },
    ];
  }

  if (tag === "div") {
    return wrapMixedChildrenToBlocks(el.children || [], options, report);
  }

  // Fallback for unhandled container elements: preserve text instead of dropping silently
  report.flattened.push(tag);
  return wrapMixedChildrenToBlocks(el.children || [], options, report);
}

/**
 * Pure AST Markdown + Embedded HTML -> Tiptap JSON importer.
 * Never runs raw Regex before code-fence AST parsing (Argon #7).
 */
export function importMarkdownToTiptap(markdownText, options = {}) {
  const report = { flattened: [] };
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, NOSHA_SANITIZE_SCHEMA);

  const mdAst = processor.parse(String(markdownText || ""));
  const hastTree = processor.runSync(mdAst);
  const blocks = wrapMixedChildrenToBlocks(hastTree.children || [], options, report);

  // Extract first H1 as suggested page title if available
  const firstH1 = blocks.find((b) => b.type === "heading" && b.attrs?.level === 1);
  const suggestedTitle = firstH1
    ? (firstH1.content || []).map((c) => c.text || "").join("").trim()
    : "";

  return {
    documentJson: {
      type: "doc",
      content: blocks.length
        ? blocks
        : [makeParagraph([])],
    },
    suggestedTitle,
    hastTree,
    importReport: {
      flattenedTags: [...new Set(report.flattened)],
    },
  };
}

/**
 * Imports sanitized HTML directly (e.g. .html file or AI Clipboard text/html).
 */
export function importHtmlToTiptap(htmlText, options = {}) {
  const report = { flattened: [] };
  const processor = unified()
    .use(remarkParse)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, NOSHA_SANITIZE_SCHEMA);

  // Wrap raw HTML as markdown HTML block input so rehype-raw parses full document cleanly
  const mdAst = processor.parse(String(htmlText || ""));
  const hastTree = processor.runSync(mdAst);
  const blocks = wrapMixedChildrenToBlocks(hastTree.children || [], options, report);

  return {
    documentJson: {
      type: "doc",
      content: blocks.length ? blocks : [makeParagraph([])],
    },
    importReport: {
      flattenedTags: [...new Set(report.flattened)],
    },
  };
}

/**
 * Extracts normalized plain text from a HAST tree (excluding HTML syntax tags)
 * for text-node parity testing against the imported Tiptap document.
 */
export function extractPlainTextFromHast(hastNode, parts = []) {
  if (!hastNode) return "";
  if (hastNode.type === "text" && hastNode.value) {
    parts.push(hastNode.value);
  }
  if (Array.isArray(hastNode.children)) {
    for (const child of hastNode.children) {
      extractPlainTextFromHast(child, parts);
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}
