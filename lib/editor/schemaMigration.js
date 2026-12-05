export const CURRENT_SCHEMA_VERSION = 1;

const KNOWN_NODE_TYPES = new Set([
  "doc",
  "text",
  "hardBreak",
  "paragraph",
  "heading",
  "toggle",
  "toggleHeading",
  "toggleSummary",
  "bulletList",
  "orderedList",
  "listItem",
  "taskList",
  "taskItem",
  "blockquote",
  "callout",
  "horizontalRule",
  "codeBlock",
  "inlineMath",
  "mathBlock",
  "columns",
  "column",
  "table",
  "tableRow",
  "tableCell",
  "tableHeader",
  "imageBlock",
  "fileBlock",
  "videoBlock",
  "audioBlock",
  "bookmarkBlock",
  "embedBlock",
  "tableOfContents",
  "breadcrumbBlock",
  "linkToPage",
  "inlineDatabase",
  "templateButton",
  "pageMention",
  "blockLink",
  "unsupportedBlock",
]);

const BLOCK_TYPES_WITH_ID = new Set([
  "paragraph",
  "heading",
  "toggle",
  "toggleHeading",
  "bulletList",
  "orderedList",
  "listItem",
  "taskList",
  "taskItem",
  "blockquote",
  "callout",
  "horizontalRule",
  "codeBlock",
  "mathBlock",
  "columns",
  "table",
  "imageBlock",
  "fileBlock",
  "videoBlock",
  "audioBlock",
  "bookmarkBlock",
  "embedBlock",
  "tableOfContents",
  "breadcrumbBlock",
  "linkToPage",
  "inlineDatabase",
  "templateButton",
  "unsupportedBlock",
]);

function nextBlockId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `blk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Migrates older or unknown-node Tiptap documents safely without dropping unknown blocks,
 * and guarantees every block node has a unique non-null `attrs.id`.
 */
export function sanitizeAndMigrateDocument(doc, schemaVersion = 1) {
  if (!doc || typeof doc !== "object" || doc.type !== "doc") {
    return {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { id: nextBlockId(), direction: "rtl", alignment: "right" },
          content: [],
        },
      ],
    };
  }

  const seenIds = new Set();

  function walk(node) {
    if (!node || typeof node !== "object") return null;
    if (!KNOWN_NODE_TYPES.has(node.type)) {
      let uid = node.attrs?.id;
      if (!uid || seenIds.has(uid)) uid = nextBlockId();
      seenIds.add(uid);
      return {
        type: "unsupportedBlock",
        attrs: {
          id: uid,
          originalType: node.type,
          rawPayload: node,
          fallbackText: JSON.stringify(node).slice(0, 120),
        },
      };
    }
    const copy = { ...node };
    if (BLOCK_TYPES_WITH_ID.has(copy.type)) {
      let bid = copy.attrs?.id;
      if (!bid || seenIds.has(bid)) {
        bid = nextBlockId();
      }
      seenIds.add(bid);
      copy.attrs = { ...(copy.attrs || {}), id: bid };
    }
    if (Array.isArray(copy.content)) {
      copy.content = copy.content.map(walk).filter(Boolean);
    }
    return copy;
  }

  return walk(doc);
}
