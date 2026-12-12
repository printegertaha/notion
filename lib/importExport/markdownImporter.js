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
  strip: [
    ...(defaultSchema.strip || []),
    "style",
    "title",
    "head",
    "noscript",
    "template",
    "svg",
  ],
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
    div: [
      ["dataType", "toggle", "toggle-heading", "callout"],
      "dataOpen",
      "dataLevel",
      "dataIcon",
      "dataTone",
      "dir",
      "dataAlign",
    ],
    ul: [["className", "toggle"]],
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

function resolveDirAlign(options = {}) {
  const direction = options?.direction === "ltr" ? "ltr" : "rtl";
  const alignment = ["right", "left", "center", "justify"].includes(options?.alignment)
    ? options.alignment
    : direction === "ltr"
      ? "left"
      : "right";
  return { direction, alignment };
}

function makeParagraph(inlineNodes, options = {}) {
  const { direction, alignment } = resolveDirAlign(options);
  return {
    type: "paragraph",
    attrs: {
      id: makeId(),
      direction,
      alignment,
    },
    content: inlineNodes.filter(Boolean),
  };
}

function hasBlockDescendant(node) {
  if (!node || node.type !== "element") return false;
  if (BLOCK_TAGS.has(node.tagName?.toLowerCase())) return true;
  return (node.children || []).some(hasBlockDescendant);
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
        blocks.push(makeParagraph(nonEmpty, options));
      }
    }
    inlineBuffer = [];
  };

  for (const child of children || []) {
    if (child.type === "element" && BLOCK_TAGS.has(child.tagName?.toLowerCase())) {
      flushInline();
      const converted = convertElementToBlocks(child, options, report);
      blocks.push(...converted);
    } else if (child.type === "element" && hasBlockDescendant(child)) {
      flushInline();
      blocks.push(...wrapMixedChildrenToBlocks(child.children || [], options, report));
    } else {
      inlineBuffer.push(...collectInlineNodes(child, [], report));
    }
  }
  flushInline();
  return blocks;
}

function trimSummaryInlineNodes(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return [];
  const trimmed = [...nodes];
  if (trimmed[0]?.type === "text") {
    trimmed[0] = { ...trimmed[0], text: trimmed[0].text.replace(/^\n+\s*/, "") };
  }
  const lastIdx = trimmed.length - 1;
  if (trimmed[lastIdx]?.type === "text") {
    trimmed[lastIdx] = {
      ...trimmed[lastIdx],
      text: trimmed[lastIdx].text.replace(/\s*\n+$/, ""),
    };
  }
  return trimmed.filter((n) => n.type !== "text" || n.text.length > 0);
}

function convertSummaryNode(summaryEl, report) {
  const children = summaryEl?.children || [];
  let headingLevel = null;
  const inlineContent = [];

  for (const child of children) {
    if (child.type === "element" && /^h([1-6])$/i.test(child.tagName || "")) {
      headingLevel = Number(child.tagName.slice(1));
      inlineContent.push(
        ...collectInlineNodes(
          { type: "element", tagName: "span", children: child.children },
          [],
          report,
        ),
      );
    } else if (
      child.type === "element" &&
      BLOCK_TAGS.has(child.tagName?.toLowerCase())
    ) {
      if (inlineContent.length > 0) {
        inlineContent.push({ type: "text", text: " " });
      }
      inlineContent.push(
        ...collectInlineNodes(
          { type: "element", tagName: "span", children: child.children },
          [],
          report,
        ),
      );
    } else {
      inlineContent.push(...collectInlineNodes(child, [], report));
    }
  }

  return {
    headingLevel,
    summaryNode: {
      type: "toggleSummary",
      content: trimSummaryInlineNodes(inlineContent),
    },
  };
}

function isToggleWrapperUl(el, listItems) {
  const classes = Array.isArray(el.properties?.className)
    ? el.properties.className
    : [];
  if (!classes.includes("toggle") || listItems.length === 0) return false;
  return listItems.every((li) => {
    const meaningful = (li.children || []).filter(
      (c) => c.type !== "text" || (c.value && c.value.trim().length > 0),
    );
    return (
      meaningful.length > 0 &&
      meaningful.every(
        (c) =>
          c.type === "element" &&
          (c.tagName?.toLowerCase() === "details" ||
            c.properties?.dataType === "toggle" ||
            c.properties?.dataType === "toggle-heading"),
      )
    );
  });
}

function convertListElement(el, options, report) {
  const { direction, alignment } = resolveDirAlign(options);
  const tag = el.tagName.toLowerCase();
  const listItems = (el.children || []).filter(
    (c) => c.type === "element" && c.tagName?.toLowerCase() === "li",
  );

  // Notion HTML clipboard wraps toggles in <ul class="toggle"><li><details>...</details></li></ul>
  // or <ul class="toggle"><li>Title<ul><li>child</li></ul></li></ul>
  if (
    tag === "ul" &&
    Array.isArray(el.properties?.className) &&
    el.properties.className.includes("toggle") &&
    listItems.length > 0
  ) {
    if (isToggleWrapperUl(el, listItems)) {
      return listItems.flatMap((li) =>
        wrapMixedChildrenToBlocks(li.children || [], options, report),
      );
    }
    return listItems.map((li) => {
      const blocks = wrapMixedChildrenToBlocks(li.children || [], options, report);
      const first = blocks[0];
      const summaryContent = first?.type === "paragraph" ? first.content || [] : [];
      const body = first?.type === "paragraph" ? blocks.slice(1) : blocks;
      return {
        type: "toggle",
        attrs: { id: makeId(), isOpen: true, direction, alignment },
        content: [
          { type: "toggleSummary", content: summaryContent },
          ...(body.length ? body : [makeParagraph([], options)]),
        ],
      };
    });
  }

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
        attrs: { id: makeId(), checked, direction, alignment },
        content: blocks.length ? blocks : [makeParagraph([], options)],
      };
    });

    return [
      {
        type: "taskList",
        attrs: { id: makeId(), direction, alignment },
        content: taskItems,
      },
    ];
  }

  const items = listItems.map((li) => {
    const blocks = wrapMixedChildrenToBlocks(li.children || [], options, report);
    return {
      type: "listItem",
      attrs: { id: makeId(), direction, alignment },
      content: blocks.length ? blocks : [makeParagraph([], options)],
    };
  });

  return [
    {
      type: tag === "ol" ? "orderedList" : "bulletList",
      attrs: { id: makeId(), direction, alignment },
      content: items.length
        ? items
        : [{ type: "listItem", attrs: { id: makeId(), direction, alignment }, content: [makeParagraph([], options)] }],
    },
  ];
}

function convertTableElement(tableEl, options, report) {
  const { direction, alignment } = resolveDirAlign(options);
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
      content: cells.map((cell) => {
        const cellBlocks = wrapMixedChildrenToBlocks(cell.children || [], options, report);
        return {
          type: cell.tagName === "th" ? "tableHeader" : "tableCell",
          content: cellBlocks.length ? cellBlocks : [makeParagraph([], options)],
        };
      }),
    };
  });

  if (tiptapRows.length === 0) return [];
  return [
    {
      type: "table",
      attrs: { id: makeId(), direction, alignment },
      content: tiptapRows,
    },
  ];
}

function buildToggleBlockFromElement(el, options, report, forcedHeadingLevel = null) {
  const { direction: defaultDir, alignment: defaultAlign } = resolveDirAlign(options);
  const direction = el.properties?.dir === "ltr" ? "ltr" : el.properties?.dir === "rtl" ? "rtl" : defaultDir;
  const alignment = ["right", "left", "center", "justify"].includes(el.properties?.dataAlign)
    ? el.properties.dataAlign
    : defaultAlign;

  const children = el.children || [];
  const summaryIdx = children.findIndex(
    (c) => c.type === "element" && c.tagName?.toLowerCase() === "summary",
  );
  let summaryNode = { type: "toggleSummary", content: [] };
  let headingLevel = forcedHeadingLevel;
  const bodyChildren = [];

  children.forEach((child, idx) => {
    if (idx === summaryIdx) {
      const res = convertSummaryNode(child, report);
      summaryNode = res.summaryNode;
      if (!headingLevel && res.headingLevel) {
        headingLevel = res.headingLevel;
      }
    } else {
      bodyChildren.push(child);
    }
  });

  const bodyBlocks = wrapMixedChildrenToBlocks(bodyChildren, options, report);
  const isOpen =
    (el.properties?.open !== undefined && el.properties?.open !== false) ||
    el.properties?.dataOpen === "true";

  if (headingLevel) {
    return [
      {
        type: "toggleHeading",
        attrs: {
          id: makeId(),
          level: headingLevel,
          isOpen,
          direction,
          alignment,
        },
        content: [summaryNode, ...(bodyBlocks.length ? bodyBlocks : [makeParagraph([], options)])],
      },
    ];
  }

  return [
    {
      type: "toggle",
      attrs: {
        id: makeId(),
        isOpen,
        direction,
        alignment,
      },
      content: [summaryNode, ...(bodyBlocks.length ? bodyBlocks : [makeParagraph([], options)])],
    },
  ];
}

function convertElementToBlocks(el, options, report) {
  if (!el || el.type !== "element") return [];
  const { direction, alignment } = resolveDirAlign(options);
  const tag = el.tagName?.toLowerCase();

  if (tag === "p") {
    const children = el.children || [];
    // If paragraph wraps a single image, promote to imageBlock
    if (children.length === 1 && children[0].type === "element" && children[0].tagName === "img") {
      return convertElementToBlocks(children[0], options, report);
    }
    const inline = collectInlineNodes({ type: "element", tagName: "span", children }, [], report);
    if (inline.length === 0) return [];
    return [makeParagraph(inline, options)];
  }

  if (/^h([1-6])$/.test(tag)) {
    const level = Number(tag.slice(1));
    const inline = collectInlineNodes({ type: "element", tagName: "span", children: el.children || [] }, [], report);
    return [
      {
        type: "heading",
        attrs: { id: makeId(), level, direction, alignment },
        content: inline,
      },
    ];
  }

  if (tag === "details") {
    return buildToggleBlockFromElement(el, options, report);
  }

  if (tag === "ul" || tag === "ol") {
    return convertListElement(el, options, report);
  }

  if (tag === "blockquote") {
    const bodyBlocks = wrapMixedChildrenToBlocks(el.children || [], options, report);
    return [
      {
        type: "blockquote",
        attrs: { id: makeId(), direction, alignment },
        content: bodyBlocks.length ? bodyBlocks : [makeParagraph([], options)],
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
    return convertTableElement(el, options, report);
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
    const dataType = el.properties?.dataType;
    if (dataType === "toggle") {
      return buildToggleBlockFromElement(el, options, report);
    }
    if (dataType === "toggle-heading") {
      const level = Math.min(6, Math.max(1, Number(el.properties?.dataLevel || 2)));
      return buildToggleBlockFromElement(el, options, report, level);
    }
    if (dataType === "callout") {
      const bodyBlocks = wrapMixedChildrenToBlocks(el.children || [], options, report);
      return [
        {
          type: "callout",
          attrs: {
            id: makeId(),
            icon: el.properties?.dataIcon || "💡",
            tone: el.properties?.dataTone || "neutral",
            direction,
            alignment,
          },
          content: bodyBlocks.length ? bodyBlocks : [makeParagraph([], options)],
        },
      ];
    }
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
        : [makeParagraph([], options)],
    },
    hasContent: blocks.length > 0,
    suggestedTitle,
    hastTree,
    importReport: {
      flattenedTags: [...new Set(report.flattened)],
    },
  };
}

/**
 * Normalizes semantic CSS inline styles on HAST elements BEFORE rehype-sanitize strips `style`:
 * - Unwraps Google Docs `<b style="font-weight:normal">` / `<strong style="font-weight:400">`
 * - Promotes `<span style="font-weight:bold|600..900">`, `font-style:italic`, `text-decoration:underline|line-through`
 */
function normalizeInlineStylesInHast(node) {
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node.children)) {
    node.children = node.children.map(normalizeInlineStylesInHast);
  }
  if (node.type !== "element") return node;

  const tag = node.tagName?.toLowerCase();
  const style = String(node.properties?.style || "");
  if (!style) return node;

  if (
    (tag === "b" || tag === "strong") &&
    /font-weight\s*:\s*(normal|400)\b/i.test(style)
  ) {
    return { ...node, tagName: "span" };
  }
  if (
    (tag === "i" || tag === "em") &&
    /font-style\s*:\s*normal\b/i.test(style)
  ) {
    return { ...node, tagName: "span" };
  }

  if (tag === "span") {
    let wrappedChildren = node.children || [];
    if (/text-decoration[^;]*\bline-through\b/i.test(style)) {
      wrappedChildren = [{ type: "element", tagName: "s", properties: {}, children: wrappedChildren }];
    }
    if (/text-decoration[^;]*\bunderline\b/i.test(style)) {
      wrappedChildren = [{ type: "element", tagName: "u", properties: {}, children: wrappedChildren }];
    }
    if (/font-style\s*:\s*italic\b/i.test(style)) {
      wrappedChildren = [{ type: "element", tagName: "em", properties: {}, children: wrappedChildren }];
    }
    if (/font-weight\s*:\s*(bold|[6-9]00)\b/i.test(style)) {
      wrappedChildren = [{ type: "element", tagName: "strong", properties: {}, children: wrappedChildren }];
    }
    if (wrappedChildren !== node.children) {
      return { ...node, children: wrappedChildren };
    }
  }

  return node;
}

/**
 * Imports sanitized HTML directly (e.g. .html file or AI Clipboard text/html).
 * Parses raw HTML straight into HAST without `remarkParse` so 4-space-indented HTML tags
 * after blank lines are never misparsed as Markdown code blocks.
 */
export function importHtmlToTiptap(htmlText, options = {}) {
  const report = { flattened: [] };
  const rawProcessor = unified().use(rehypeRaw);
  const sanitizeProcessor = unified().use(rehypeSanitize, NOSHA_SANITIZE_SCHEMA);

  const rawHast = rawProcessor.runSync({
    type: "root",
    children: [{ type: "raw", value: String(htmlText || "") }],
  });
  const normalizedHast = normalizeInlineStylesInHast(rawHast);
  const hastTree = sanitizeProcessor.runSync(normalizedHast);
  const blocks = wrapMixedChildrenToBlocks(hastTree.children || [], options, report);

  return {
    documentJson: {
      type: "doc",
      content: blocks.length ? blocks : [makeParagraph([], options)],
    },
    hasContent: blocks.length > 0,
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
