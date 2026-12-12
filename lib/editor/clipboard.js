import {
  collectBlockIdsFromNodes,
  deepCloneBlocksWithPopups,
} from "@/lib/editor/deepClone.js";
import { collectDescendantPopups } from "@/lib/editor/popupHelpers.js";
import {
  importHtmlToTiptap,
  importMarkdownToTiptap,
} from "@/lib/importExport/markdownImporter.js";
import {
  extractFallbackColor,
  resolveHighlightMeta,
} from "@/lib/editor/textColors.js";

export const NOSHA_CLIPBOARD_MIME = "application/x-nosha-blocks+json";

// Tracks cut payloads that have already been pasted once (subsequent pastes downgrade to Copy)
const consumedCutIds = new Set();
// Tracks temporary rescued Toggles created on Ctrl+X so first Ctrl+V can remove the temporary duplicate cleanly
const cutRescueRegistry = new Map();

export function markCutConsumed(cutId) {
  if (cutId) consumedCutIds.add(cutId);
}

export function isCutConsumed(cutId) {
  return Boolean(cutId && consumedCutIds.has(cutId));
}

export function registerCutRescue(cutId, info) {
  if (!cutId || !info) return;
  cutRescueRegistry.set(cutId, {
    sourceDocumentId: info.sourceDocumentId || null,
    rescuedToggleIds: Array.isArray(info.rescuedToggleIds)
      ? [...info.rescuedToggleIds]
      : [],
    createdAt: Date.now(),
  });
}

export function peekCutRescue(cutId) {
  if (!cutId) return null;
  return cutRescueRegistry.get(cutId) || null;
}

export function consumeCutRescue(cutId) {
  if (!cutId) return null;
  const entry = cutRescueRegistry.get(cutId) || null;
  cutRescueRegistry.delete(cutId);
  return entry;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlineMarksToMarkdown(node) {
  if (!node || typeof node !== "object") return "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "pageMention") return node.attrs?.title || "";
  if (node.type === "inlineMath") return `$${node.attrs?.latex || ""}$`;
  if (node.type !== "text") return "";

  let text = node.text || "";
  if (!text) return "";
  const marks = Array.isArray(node.marks) ? node.marks : [];
  for (const mark of marks) {
    if (mark.type === "code") text = `\`${text}\``;
    else if (mark.type === "bold") text = `**${text}**`;
    else if (mark.type === "italic") text = `*${text}*`;
    else if (mark.type === "strike") text = `~~${text}~~`;
    else if (mark.type === "link" && mark.attrs?.href) {
      text = `[${text}](${mark.attrs.href})`;
    }
  }
  return text;
}

function renderNodeToPlainText(node, popupMap, indent = 0) {
  if (!node || typeof node !== "object") return "";
  const pad = "  ".repeat(indent);
  const lines = [];

  if (
    node.type === "text" ||
    node.type === "hardBreak" ||
    node.type === "pageMention" ||
    node.type === "inlineMath"
  ) {
    return renderInlineMarksToMarkdown(node);
  }

  const innerText = Array.isArray(node.content)
    ? node.content.map((c) => renderNodeToPlainText(c, popupMap, indent)).join("")
    : "";

  if (node.type === "paragraph") {
    lines.push(`${pad}${innerText}`);
  } else if (node.type === "heading") {
    const lvl = Math.min(6, Math.max(1, Number(node.attrs?.level || 1)));
    lines.push(`${pad}${"#".repeat(lvl)} ${innerText}`);
  } else if (node.type === "horizontalRule") {
    lines.push(`${pad}---`);
  } else if (node.type === "blockquote") {
    const bodyLines = (node.content || [])
      .map((c) => renderNodeToPlainText(c, popupMap, 0))
      .filter(Boolean)
      .join("\n")
      .split("\n");
    for (const bl of bodyLines) {
      lines.push(`${pad}> ${bl}`);
    }
  } else if (node.type === "callout") {
    const icon = node.attrs?.icon || "💡";
    const bodyLines = (node.content || [])
      .map((c) => renderNodeToPlainText(c, popupMap, 0))
      .filter(Boolean)
      .join("\n")
      .split("\n");
    bodyLines.forEach((bl, idx) => {
      lines.push(`${pad}> ${idx === 0 ? `${icon} ` : ""}${bl}`);
    });
  } else if (node.type === "toggle" || node.type === "toggleHeading") {
    const children = Array.isArray(node.content) ? node.content : [];
    const summaryText = renderNodeToPlainText(children[0], popupMap, 0);
    const headingPrefix =
      node.type === "toggleHeading"
        ? `${"#".repeat(Math.min(6, Math.max(1, Number(node.attrs?.level || 2))))} `
        : "";
    lines.push(`${pad}${headingPrefix}${summaryText}`);
    for (let i = 1; i < children.length; i++) {
      lines.push(renderNodeToPlainText(children[i], popupMap, indent + 1));
    }
  } else if (node.type === "codeBlock") {
    const rawCode = (node.content || []).map((c) => c.text || "").join("");
    lines.push(`${pad}\`\`\`${node.attrs?.language || ""}\n${rawCode}\n${pad}\`\`\``);
  } else if (
    node.type === "bulletList" ||
    node.type === "orderedList" ||
    node.type === "taskList"
  ) {
    (node.content || []).forEach((li, idx) => {
      const prefix =
        node.type === "orderedList"
          ? `${idx + 1}. `
          : node.type === "taskList"
            ? li.attrs?.checked
              ? "- [x] "
              : "- [ ] "
            : "- ";
      const text = (li.content || [])
        .map((c) => renderNodeToPlainText(c, popupMap, indent + 1))
        .filter(Boolean)
        .join("\n");
      lines.push(`${pad}${prefix}${text.trimStart()}`);
    });
  } else if (node.type === "toggleSummary") {
    if (innerText) lines.push(innerText);
  } else {
    if (innerText) lines.push(`${pad}${innerText}`);
  }

  // Include attached explanation popups in plain text/Markdown fallback so knowledge is never dropped
  const blockId = node.attrs?.id;
  const popupIds = Array.isArray(node.attrs?.popupIds) ? node.attrs.popupIds : [];
  const emittedPopupIds = new Set();
  for (const pid of popupIds) {
    const pop = popupMap.get(pid);
    if (pop && !emittedPopupIds.has(pop.id)) {
      emittedPopupIds.add(pop.id);
      lines.push(`${pad}  [${pop.title || "Explanation"}]:`);
      for (const pNode of pop.contentJson?.content || []) {
        const rendered = renderNodeToPlainText(pNode, popupMap, indent + 2);
        if (rendered.trim()) lines.push(rendered);
      }
    }
  }
  if (blockId) {
    for (const pop of popupMap.values()) {
      if (pop.sourceBlockId === blockId && !emittedPopupIds.has(pop.id)) {
        emittedPopupIds.add(pop.id);
        lines.push(`${pad}  [${pop.title || "Explanation"}]:`);
        for (const pNode of pop.contentJson?.content || []) {
          const rendered = renderNodeToPlainText(pNode, popupMap, indent + 2);
          if (rendered.trim()) lines.push(rendered);
        }
      }
    }
  }

  return lines.filter(Boolean).join("\n");
}

function renderNodeToHtml(node, popupMap) {
  if (!node || typeof node !== "object") return "";
  if (node.type === "hardBreak") return "<br />";
  if (node.type === "text") {
    let html = escapeHtml(node.text || "");
    const nodeMarks = node.marks || [];
    const hasExplicitTextColor = nodeMarks.some(
      (m) => m.type === "textStyle" && m.attrs?.color,
    );
    for (const mark of nodeMarks) {
      if (mark.type === "bold") html = `<strong>${html}</strong>`;
      else if (mark.type === "italic") html = `<em>${html}</em>`;
      else if (mark.type === "underline") html = `<u>${html}</u>`;
      else if (mark.type === "strike") html = `<s>${html}</s>`;
      else if (mark.type === "code") html = `<code>${html}</code>`;
      else if (mark.type === "textStyle" && mark.attrs?.color) {
        const resolved = extractFallbackColor(mark.attrs.color);
        html = `<span style="color:${escapeHtml(resolved)}">${html}</span>`;
      } else if (mark.type === "highlight" && mark.attrs?.color) {
        const resolved = extractFallbackColor(mark.attrs.color);
        const meta = resolveHighlightMeta(mark.attrs.color);
        const fgStyle =
          !hasExplicitTextColor && meta.fgLight === "light"
            ? ";color:#fafafa"
            : !hasExplicitTextColor && meta.fgLight === "dark"
              ? ";color:#18181b"
              : "";
        html = `<mark style="background-color:${escapeHtml(resolved)}${fgStyle};border-radius:4px;padding:1px 4px">${html}</mark>`;
      } else if (mark.type === "link" && mark.attrs?.href) {
        html = `<a href="${escapeHtml(mark.attrs.href)}">${html}</a>`;
      }
    }
    return html;
  }

  const childrenHtml = (node.content || [])
    .map((c) => renderNodeToHtml(c, popupMap))
    .join("");

  if (node.type === "toggleSummary") return childrenHtml;

  let mainHtml = "";
  if (node.type === "paragraph") mainHtml = `<p>${childrenHtml}</p>`;
  else if (node.type === "heading") {
    const lvl = Math.min(6, Math.max(1, node.attrs?.level || 1));
    mainHtml = `<h${lvl}>${childrenHtml}</h${lvl}>`;
  } else if (node.type === "toggle" || node.type === "toggleHeading") {
    const children = node.content || [];
    const summaryInner = renderNodeToHtml(children[0], popupMap);
    const lvl = Math.min(6, Math.max(1, Number(node.attrs?.level || 2)));
    const summaryHtml =
      node.type === "toggleHeading"
        ? `<h${lvl}>${summaryInner}</h${lvl}>`
        : summaryInner;
    const bodyHtml = children.slice(1).map((c) => renderNodeToHtml(c, popupMap)).join("");
    const openAttr = node.attrs?.isOpen ? " open" : "";
    mainHtml = `<details${openAttr}><summary>${summaryHtml}</summary>${bodyHtml}</details>`;
  } else if (node.type === "bulletList") mainHtml = `<ul>${childrenHtml}</ul>`;
  else if (node.type === "orderedList") mainHtml = `<ol>${childrenHtml}</ol>`;
  else if (node.type === "taskList") mainHtml = `<ul data-type="taskList">${childrenHtml}</ul>`;
  else if (node.type === "listItem" || node.type === "taskItem") mainHtml = `<li>${childrenHtml}</li>`;
  else if (node.type === "blockquote") mainHtml = `<blockquote>${childrenHtml}</blockquote>`;
  else if (node.type === "codeBlock") {
    const lang = escapeHtml(node.attrs?.language || "text");
    mainHtml = `<pre><code class="language-${lang}">${childrenHtml}</code></pre>`;
  } else if (node.type === "horizontalRule") mainHtml = `<hr />`;
  else mainHtml = `<div>${childrenHtml}</div>`;

  // Render attached popups as <details><summary> fallback for external apps
  const popupIds = Array.isArray(node.attrs?.popupIds) ? node.attrs.popupIds : [];
  for (const pid of popupIds) {
    const pop = popupMap.get(pid);
    if (pop) {
      const popBody = (pop.contentJson?.content || [])
        .map((c) => renderNodeToHtml(c, popupMap))
        .join("");
      mainHtml += `<details><summary>${escapeHtml(pop.title || "Explanation")}</summary>${popBody}</details>`;
    }
  }

  return mainHtml;
}

/**
 * Filters `allPopups` strictly to popups referenced by `nodes` (via `attrs.popupIds` or `sourceBlockId`)
 * plus all of their recursive nested descendant popups so clipboard payloads stay lean and self-contained.
 */
function scopePopupsForNodes(nodes, allPopups = []) {
  if (!Array.isArray(allPopups) || allPopups.length === 0) return [];
  const blockIds = new Set(collectBlockIdsFromNodes(nodes));
  const referencedPopupIds = new Set();

  function walkPopupRefs(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node.attrs?.popupIds)) {
      for (const pid of node.attrs.popupIds) {
        if (pid) referencedPopupIds.add(pid);
      }
    }
    if (Array.isArray(node.content)) {
      for (const c of node.content) walkPopupRefs(c);
    }
  }
  for (const n of nodes || []) walkPopupRefs(n);

  const rootIds = [];
  for (const pop of allPopups) {
    if (!pop?.id) continue;
    if (
      referencedPopupIds.has(pop.id) ||
      (pop.sourceBlockId && blockIds.has(pop.sourceBlockId))
    ) {
      rootIds.push(pop.id);
    }
  }
  if (rootIds.length === 0) return [];
  return collectDescendantPopups(rootIds, allPopups);
}

export function buildClipboardPayload({
  mode = "copy",
  sourcePageId,
  nodes,
  popups = [],
}) {
  const scopedPopups = scopePopupsForNodes(nodes, popups);
  const popupMap = new Map(scopedPopups.map((p) => [p.id, p]));
  const cutId = mode === "cut" ? crypto.randomUUID() : null;

  const html = nodes.map((n) => renderNodeToHtml(n, popupMap)).join("\n");
  const plainText = nodes.map((n) => renderNodeToPlainText(n, popupMap)).join("\n\n");

  const jsonPayload = {
    version: 1,
    mode,
    cutId,
    sourcePageId,
    nodes,
    popups: scopedPopups,
    plainText,
  };

  return {
    mime: NOSHA_CLIPBOARD_MIME,
    cutId,
    jsonString: JSON.stringify(jsonPayload),
    html,
    plainText,
  };
}

function stripMarkdownPrefixes(text) {
  return String(text || "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s+/gm, "")
    .replace(/^-\s+\[[ xX]\]\s+/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/^\d+\.\s+/gm, "")
    .trim();
}

/**
 * Validates that a sessionStorage block-clipboard snapshot still matches the
 * system clipboard's plain text so unrelated external copies are never hijacked.
 */
export function isSessionPayloadFresh(rawJson, clipboardPlainText = "") {
  if (!rawJson) return false;
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed.nodes) || parsed.nodes.length === 0) return false;
    const normClip = String(clipboardPlainText || "").replace(/\r\n/g, "\n").trim();
    if (!normClip) return true;
    const normSaved = String(parsed.plainText || "").replace(/\r\n/g, "\n").trim();
    if (normClip === normSaved) return true;
    const strippedSaved = stripMarkdownPrefixes(normSaved);
    return strippedSaved.length > 0 && normClip === strippedSaved;
  } catch {
    return false;
  }
}

/**
 * Resolves a Nosha clipboard JSON payload for pasting into targetPageId.
 * - If mode === 'cut' and NOT yet consumed and `!forceCloneIds`: preserves IDs for atomic move & marks consumed.
 * - Otherwise (copy, second paste of cut, or `forceCloneIds: true`): deep-clones with fresh independent UUIDs!
 */
export function resolveClipboardPaste({
  rawJson,
  targetPageId,
  userId,
  forceCloneIds = false,
}) {
  const parsed = JSON.parse(rawJson);
  const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const popups = Array.isArray(parsed.popups) ? parsed.popups : [];
  const cutId = parsed.cutId || null;

  const isFirstCut =
    parsed.mode === "cut" &&
    cutId &&
    !isCutConsumed(cutId) &&
    parsed.sourcePageId;

  if (isFirstCut) {
    markCutConsumed(cutId);
    if (!forceCloneIds) {
      return {
        isAtomicMove: true,
        cutId,
        sourcePageId: parsed.sourcePageId,
        nodes,
        popups,
      };
    }
  }

  const { clonedNodes, clonedPopups } = deepCloneBlocksWithPopups(
    nodes,
    popups,
    targetPageId,
    userId,
  );
  return {
    isAtomicMove: Boolean(isFirstCut),
    cutId: isFirstCut ? cutId : null,
    sourcePageId: parsed.sourcePageId,
    nodes: clonedNodes,
    popups: clonedPopups,
  };
}

const RICH_HTML_TAG_RE =
  /<(h[1-6]|details|pre|ul|ol|table|blockquote|strong|b|em|i|u|s|del|mark|code|a|hr)\b/i;
const BLOCK_HTML_TAG_RE =
  /<(p|div|h[1-6]|ul|ol|li|blockquote|pre|table|details|hr)\b/i;

export function looksLikeMarkdownText(text) {
  if (!text || typeof text !== "string") return false;
  if (
    /^(#{1,6}\s|[-*+]\s(\[[ xX]\]\s)?|\d+\.\s|```|>\s|<details>|---|\|.*\|)/m.test(
      text,
    )
  ) {
    return true;
  }
  return /(\*\*[^\s*][^*\n]*?\*\*|`[^`\n]+`|~~[^\s~][^~\n]*?~~|\[[^\]\n]+\]\((?:https?:\/\/|mailto:|\/)[^)\s]+\))/.test(
    text,
  );
}

export function isRichHtmlClipboard(html, plain = "") {
  if (!html || typeof html !== "string" || !html.trim()) return false;
  if (RICH_HTML_TAG_RE.test(html)) return true;
  if (!looksLikeMarkdownText(plain)) {
    return (
      /docs-internal-guid/i.test(html) ||
      /font-weight\s*:\s*(bold|[6-9]00)|font-style\s*:\s*italic/i.test(html)
    );
  }
  return false;
}

/**
 * Converts external plain text / Markdown into structured TipTap block JSON nodes:
 * - Markdown (headings, bullet/numbered/todo lists, quotes, code fences, dividers, tables)
 *   is parsed via the unified/remark AST importer.
 * - Multi-line plain text is cleanly split into separate paragraph blocks preserving direction/alignment.
 * - Single-line plain text returns null so native inline insertion runs inside the current block.
 */
export function parseExternalPasteToNodes(
  plainText,
  { direction = "rtl", alignment = "right" } = {},
) {
  if (!plainText || typeof plainText !== "string") return null;
  const normalized = plainText.replace(/\r\n/g, "\n");

  if (looksLikeMarkdownText(normalized)) {
    const imported = importMarkdownToTiptap(normalized, { direction, alignment });
    if (
      imported?.hasContent !== false &&
      Array.isArray(imported?.documentJson?.content) &&
      imported.documentJson.content.length > 0
    ) {
      return imported.documentJson.content;
    }
  }

  if (normalized.includes("\n")) {
    const lines = normalized.split("\n");
    const nonEmptyLines = lines.filter((line, idx) => {
      // Preserve intentional blank spacing only between paragraphs, drop trailing empty newline
      if (idx === lines.length - 1 && line === "") return false;
      return line.trim().length > 0;
    });
    if (nonEmptyLines.length >= 2) {
      return nonEmptyLines.map((line) => ({
        type: "paragraph",
        attrs: {
          id:
            typeof crypto !== "undefined" && crypto.randomUUID
              ? crypto.randomUUID()
              : `blk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          direction,
          alignment,
          popupIds: [],
        },
        content: [{ type: "text", text: line }],
      }));
    }
  }

  return null;
}

/**
 * Resolves external clipboard paste (rich HTML first, then Markdown / multi-line plain text)
 * into TipTap-ready blocks or inline nodes when pasting inline inside a non-empty textblock.
 */
export function resolveExternalPasteContent({
  html = "",
  plain = "",
  direction = "rtl",
  alignment = "right",
  isInsideNonEmptyTextblock = false,
} = {}) {
  if (isRichHtmlClipboard(html, plain)) {
    const imported = importHtmlToTiptap(html, { direction, alignment });
    const blocks = imported?.documentJson?.content;
    if (imported?.hasContent && Array.isArray(blocks) && blocks.length > 0) {
      if (
        isInsideNonEmptyTextblock &&
        blocks.length === 1 &&
        blocks[0].type === "paragraph" &&
        !BLOCK_HTML_TAG_RE.test(html)
      ) {
        const inline = blocks[0].content || [];
        if (inline.length > 0) {
          return { content: inline, isInline: true };
        }
      }
      return { content: blocks, isInline: false };
    }
  }

  if (plain) {
    const externalNodes = parseExternalPasteToNodes(plain, {
      direction,
      alignment,
    });
    if (Array.isArray(externalNodes) && externalNodes.length > 0) {
      const normalized = String(plain).replace(/\r\n/g, "\n");
      if (
        isInsideNonEmptyTextblock &&
        externalNodes.length === 1 &&
        externalNodes[0].type === "paragraph" &&
        !normalized.includes("\n")
      ) {
        const inline = externalNodes[0].content || [];
        if (inline.length > 0) {
          return { content: inline, isInline: true };
        }
      }
      return { content: externalNodes, isInline: false };
    }
  }

  return null;
}
