import { deepCloneBlocksWithPopups } from "@/lib/editor/deepClone.js";

export const NOSHA_CLIPBOARD_MIME = "application/x-nosha-blocks+json";

// Tracks cut payloads that have already been pasted once (Argon #6: subsequent pastes must downgrade to Copy)
const consumedCutIds = new Set();

export function markCutConsumed(cutId) {
  if (cutId) consumedCutIds.add(cutId);
}

export function isCutConsumed(cutId) {
  return Boolean(cutId && consumedCutIds.has(cutId));
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderNodeToPlainText(node, popupMap, indent = 0) {
  if (!node || typeof node !== "object") return "";
  const pad = "  ".repeat(indent);
  const lines = [];

  if (node.type === "text") {
    return node.text || "";
  }

  const innerText = Array.isArray(node.content)
    ? node.content.map((c) => renderNodeToPlainText(c, popupMap, indent)).join("")
    : "";

  if (node.type === "paragraph" || node.type === "heading") {
    lines.push(`${pad}${innerText}`);
  } else if (node.type === "toggle" || node.type === "toggleHeading") {
    const children = Array.isArray(node.content) ? node.content : [];
    const summaryText = renderNodeToPlainText(children[0], popupMap, 0);
    lines.push(`${pad}${summaryText}`);
    for (let i = 1; i < children.length; i++) {
      lines.push(renderNodeToPlainText(children[i], popupMap, indent + 1));
    }
  } else if (node.type === "codeBlock") {
    lines.push(`${pad}\`\`\`${node.attrs?.language || ""}\n${innerText}\n${pad}\`\`\``);
  } else if (node.type === "bulletList" || node.type === "orderedList" || node.type === "taskList") {
    for (const li of node.content || []) {
      const prefix = node.type === "orderedList" ? "1. " : node.type === "taskList" ? (li.attrs?.checked ? "[x] " : "[ ] ") : "- ";
      const text = (li.content || [])
        .map((c) => renderNodeToPlainText(c, popupMap, indent + 1))
        .join("\n");
      lines.push(`${pad}${prefix}${text.trimStart()}`);
    }
  } else {
    if (innerText) lines.push(`${pad}${innerText}`);
  }

  // Include attached explanation popups in plain text fallback so knowledge is never dropped
  const blockId = node.attrs?.id;
  const popupIds = Array.isArray(node.attrs?.popupIds) ? node.attrs.popupIds : [];
  for (const pid of popupIds) {
    const pop = popupMap.get(pid);
    if (pop) {
      lines.push(`${pad}  [${pop.title || "Explanation"}]:`);
      for (const pNode of pop.contentJson?.content || []) {
        const rendered = renderNodeToPlainText(pNode, popupMap, indent + 2);
        if (rendered.trim()) lines.push(rendered);
      }
    }
  }
  if (blockId && !popupIds.length) {
    for (const pop of popupMap.values()) {
      if (pop.sourceBlockId === blockId) {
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
  if (node.type === "text") {
    let html = escapeHtml(node.text || "");
    for (const mark of node.marks || []) {
      if (mark.type === "bold") html = `<strong>${html}</strong>`;
      else if (mark.type === "italic") html = `<em>${html}</em>`;
      else if (mark.type === "underline") html = `<u>${html}</u>`;
      else if (mark.type === "strike") html = `<s>${html}</s>`;
      else if (mark.type === "code") html = `<code>${html}</code>`;
      else if (mark.type === "link" && mark.attrs?.href) {
        html = `<a href="${escapeHtml(mark.attrs.href)}">${html}</a>`;
      }
    }
    return html;
  }

  const childrenHtml = (node.content || [])
    .map((c) => renderNodeToHtml(c, popupMap))
    .join("");

  let mainHtml = "";
  if (node.type === "paragraph") mainHtml = `<p>${childrenHtml}</p>`;
  else if (node.type === "heading") {
    const lvl = Math.min(6, Math.max(1, node.attrs?.level || 1));
    mainHtml = `<h${lvl}>${childrenHtml}</h${lvl}>`;
  } else if (node.type === "toggle" || node.type === "toggleHeading") {
    const children = node.content || [];
    const summaryHtml = renderNodeToHtml(children[0], popupMap);
    const bodyHtml = children.slice(1).map((c) => renderNodeToHtml(c, popupMap)).join("");
    mainHtml = `<details><summary>${summaryHtml}</summary>${bodyHtml}</details>`;
  } else if (node.type === "bulletList") mainHtml = `<ul>${childrenHtml}</ul>`;
  else if (node.type === "orderedList") mainHtml = `<ol>${childrenHtml}</ol>`;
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

export function buildClipboardPayload({
  mode = "copy",
  sourcePageId,
  nodes,
  popups = [],
}) {
  const popupMap = new Map(popups.map((p) => [p.id, p]));
  const cutId = mode === "cut" ? crypto.randomUUID() : null;

  const html = nodes.map((n) => renderNodeToHtml(n, popupMap)).join("\n");
  const plainText = nodes.map((n) => renderNodeToPlainText(n, popupMap)).join("\n\n");

  const jsonPayload = {
    version: 1,
    mode,
    cutId,
    sourcePageId,
    nodes,
    popups,
    plainText,
  };

  return {
    mime: NOSHA_CLIPBOARD_MIME,
    jsonString: JSON.stringify(jsonPayload),
    html,
    plainText,
  };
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
    return normClip === normSaved;
  } catch {
    return false;
  }
}

/**
 * Resolves a Nosha clipboard JSON payload for pasting into targetPageId.
 * - If mode === 'cut' and NOT yet consumed: preserves IDs for atomic move & marks consumed.
 * - Otherwise (copy or second paste of cut): deep-clones with fresh UUIDs!
 */
export function resolveClipboardPaste({ rawJson, targetPageId, userId }) {
  const parsed = JSON.parse(rawJson);
  const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
  const popups = Array.isArray(parsed.popups) ? parsed.popups : [];

  const isFirstCut =
    parsed.mode === "cut" &&
    parsed.cutId &&
    !isCutConsumed(parsed.cutId) &&
    parsed.sourcePageId;

  if (isFirstCut) {
    markCutConsumed(parsed.cutId);
    return {
      isAtomicMove: true,
      sourcePageId: parsed.sourcePageId,
      nodes,
      popups,
    };
  }

  const { clonedNodes, clonedPopups } = deepCloneBlocksWithPopups(
    nodes,
    popups,
    targetPageId,
    userId,
  );
  return {
    isAtomicMove: false,
    sourcePageId: parsed.sourcePageId,
    nodes: clonedNodes,
    popups: clonedPopups,
  };
}
