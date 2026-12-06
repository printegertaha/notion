/**
 * Pure slash-command catalog, fuzzy/alias filtering, and inline `/` or `@` trigger detection.
 * Kept free of React/DOM imports so it can be unit-tested directly under Node.
 */

export const SLASH_CATEGORY_ORDER = ["basic", "media", "advanced", "pages"];

export const SLASH_BLOCK_DEFS = [
  {
    id: "paragraph",
    labelKey: "paragraph",
    category: "basic",
    shortcut: null,
    aliases: ["p", "text", "paragraph", "plain", "نص", "فقرة", "فقره"],
    turnIntoSpec: { targetType: "paragraph", extraAttrs: {} },
  },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    id: `heading${level}`,
    labelKey: `heading${level}`,
    category: "basic",
    shortcut: "#".repeat(level),
    aliases: [
      `h${level}`,
      `heading${level}`,
      `heading ${level}`,
      `title${level}`,
      `title ${level}`,
      `عنوان${level}`,
      `عنوان ${level}`,
      `ع${level}`,
      `هيد${level}`,
    ],
    turnIntoSpec: { targetType: "heading", extraAttrs: { level } },
  })),
  {
    id: "toggle",
    labelKey: "toggle",
    category: "basic",
    shortcut: ">",
    aliases: ["toggle", "collapse", "accordion", "details", "طي", "قائمة طي", "قابل للطي"],
    turnIntoSpec: { targetType: "toggle", extraAttrs: { isOpen: false } },
  },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    id: `toggleHeading${level}`,
    labelKey: `toggleHeading${level}`,
    category: "basic",
    shortcut: `${"#".repeat(level)} >`,
    aliases: [
      `th${level}`,
      `h${level}`,
      `toggle heading ${level}`,
      `toggleheading${level}`,
      `toggle h${level}`,
      `>h${level}`,
      `عنوان طي ${level}`,
      `عنوان قابل للطي ${level}`,
    ],
    turnIntoSpec: { targetType: "toggleHeading", extraAttrs: { level, isOpen: false } },
  })),
  {
    id: "bulletList",
    labelKey: "bulletList",
    category: "basic",
    shortcut: "-",
    aliases: ["ul", "bullet", "bulleted", "list", "نقط", "قائمة نقطية", "نقطية"],
    turnIntoSpec: { targetType: "bulletList", extraAttrs: {} },
  },
  {
    id: "orderedList",
    labelKey: "orderedList",
    category: "basic",
    shortcut: "1.",
    aliases: ["ol", "numbered", "ordered", "number list", "مرقمة", "قائمة مرقمة", "ارقام"],
    turnIntoSpec: { targetType: "orderedList", extraAttrs: {} },
  },
  {
    id: "taskList",
    labelKey: "taskList",
    category: "basic",
    shortcut: "[]",
    aliases: ["todo", "to-do", "task", "checkbox", "check", "مهام", "مهمة", "قائمة مهام"],
    turnIntoSpec: { targetType: "taskList", extraAttrs: {} },
  },
  {
    id: "quote",
    labelKey: "quote",
    category: "basic",
    shortcut: '"',
    aliases: ["quote", "blockquote", "q", "اقتباس"],
    turnIntoSpec: { targetType: "blockquote", extraAttrs: {} },
  },
  {
    id: "callout",
    labelKey: "callout",
    category: "basic",
    shortcut: null,
    aliases: ["callout", "note", "alert", "box", "تنبيه", "ملاحظة"],
    turnIntoSpec: null,
  },
  {
    id: "divider",
    labelKey: "divider",
    category: "basic",
    shortcut: "---",
    aliases: ["hr", "divider", "line", "separator", "فاصل", "خط"],
    turnIntoSpec: null,
  },
  {
    id: "codeBlock",
    labelKey: "codeBlock",
    category: "basic",
    shortcut: "```",
    aliases: ["code", "codeblock", "pre", "snippet", "كود", "برمجة"],
    turnIntoSpec: { targetType: "codeBlock", extraAttrs: {} },
  },
  {
    id: "mathBlock",
    labelKey: "mathBlock",
    category: "advanced",
    shortcut: "$$",
    aliases: ["math", "latex", "equation", "formula", "معادلة", "رياضيات"],
    turnIntoSpec: null,
  },
  {
    id: "columns",
    labelKey: "columns",
    category: "advanced",
    shortcut: null,
    aliases: ["columns", "col", "cols", "grid", "أعمدة", "اعمده"],
    turnIntoSpec: null,
  },
  {
    id: "table",
    labelKey: "table",
    category: "basic",
    shortcut: null,
    aliases: ["table", "grid", "tbl", "جدول"],
    turnIntoSpec: null,
  },
  {
    id: "image",
    labelKey: "image",
    category: "media",
    shortcut: null,
    aliases: ["img", "image", "photo", "pic", "picture", "صورة", "صوره"],
    turnIntoSpec: null,
  },
  {
    id: "file",
    labelKey: "file",
    category: "media",
    shortcut: null,
    aliases: ["file", "pdf", "upload", "attachment", "ملف", "مرفق"],
    turnIntoSpec: null,
  },
  {
    id: "video",
    labelKey: "video",
    category: "media",
    shortcut: null,
    aliases: ["video", "mp4", "movie", "فيديو"],
    turnIntoSpec: null,
  },
  {
    id: "audio",
    labelKey: "audio",
    category: "media",
    shortcut: null,
    aliases: ["audio", "mp3", "sound", "voice", "صوت"],
    turnIntoSpec: null,
  },
  {
    id: "bookmark",
    labelKey: "bookmark",
    category: "media",
    shortcut: null,
    aliases: ["bookmark", "url", "web", "link", "إشارة مرجعية", "مرجع"],
    turnIntoSpec: null,
  },
  {
    id: "embed",
    labelKey: "embed",
    category: "media",
    shortcut: null,
    aliases: ["embed", "iframe", "youtube", "تضمين"],
    turnIntoSpec: null,
  },
  {
    id: "toc",
    labelKey: "toc",
    category: "advanced",
    shortcut: null,
    aliases: ["toc", "contents", "outline", "جدول المحتويات", "فهرس"],
    turnIntoSpec: null,
  },
  {
    id: "breadcrumb",
    labelKey: "breadcrumb",
    category: "advanced",
    shortcut: null,
    aliases: ["breadcrumb", "path", "مسار", "مسار التنقل"],
    turnIntoSpec: null,
  },
  {
    id: "inlineDatabase",
    labelKey: "inlineDatabase",
    category: "advanced",
    shortcut: null,
    aliases: ["db", "database", "inline", "قاعدة بيانات"],
    turnIntoSpec: null,
  },
  {
    id: "templateButton",
    labelKey: "templateButton",
    category: "advanced",
    shortcut: null,
    aliases: ["template", "button", "btn", "قالب", "زر"],
    turnIntoSpec: null,
  },
];

/**
 * Detects an active inline `/` or `@` trigger immediately preceding the caret.
 * Must appear at start of textblock or after whitespace so URLs like https://x.com/h1 do not trigger.
 */
export function findTriggerInTextBefore(textBefore, textBlockStartPos) {
  if (typeof textBefore !== "string" || !textBefore.length) return null;

  const slashIdx = textBefore.lastIndexOf("/");
  const atIdx = textBefore.lastIndexOf("@");
  const triggerIdx = Math.max(slashIdx, atIdx);
  if (triggerIdx === -1) return null;

  if (triggerIdx > 0 && !/\s/.test(textBefore[triggerIdx - 1])) {
    return null;
  }

  const char = textBefore[triggerIdx];
  const query = textBefore.slice(triggerIdx + 1);
  if (query.length > 40 || /[\r\n]/.test(query)) {
    return null;
  }
  const spaceCount = (query.match(/\s/g) || []).length;
  if (spaceCount > 2) {
    return null;
  }

  return {
    mode: char === "@" ? "mention" : "slash",
    from: textBlockStartPos + triggerIdx,
    to: textBlockStartPos + textBefore.length,
    query,
  };
}

function scoreBlockMatch(def, label, q) {
  const normLabel = label.toLowerCase();
  const normId = def.id.toLowerCase();
  const normShortcut = (def.shortcut || "").toLowerCase();

  let best = 0;
  for (const rawAlias of def.aliases) {
    const alias = rawAlias.toLowerCase();
    if (alias === q) {
      best = Math.max(best, 100);
    } else if (alias.startsWith(q)) {
      best = Math.max(best, 80);
    } else if (alias.includes(q)) {
      best = Math.max(best, 60);
    }
  }

  if (normId === q) best = Math.max(best, 95);
  else if (normId.startsWith(q)) best = Math.max(best, 75);
  else if (normId.includes(q)) best = Math.max(best, 55);

  if (normLabel === q) best = Math.max(best, 95);
  else if (normLabel.startsWith(q)) best = Math.max(best, 85);
  else if (normLabel.includes(q)) best = Math.max(best, 65);

  if (normShortcut && normShortcut === q) {
    best = Math.max(best, 90);
  }

  return best;
}

/**
 * Produces flat ordered slash menu items (filtered with Turn-into variants when searching,
 * or categorized when empty).
 */
export function filterSlashCommands({
  query = "",
  blocksDict = {},
  turnIntoLabel = "Turn into",
  linkToPageLabel = "Link to Page",
  untitledLabel = "Untitled",
  pages = [],
}) {
  const q = query.trim().toLowerCase();

  if (!q) {
    const items = [];
    for (const def of SLASH_BLOCK_DEFS) {
      const label = blocksDict[def.labelKey] || def.id;
      items.push({
        key: def.id,
        kind: "block",
        id: def.id,
        category: def.category,
        label,
        shortcut: def.shortcut || null,
        turnIntoSuffix: null,
        turnIntoSpec: null,
      });
    }
    for (const p of pages.slice(0, 6)) {
      items.push({
        key: `l2p-${p.id}`,
        kind: "page",
        id: "linkToPage",
        category: "pages",
        label: `${linkToPageLabel}: ${p.title || untitledLabel}`,
        pageId: p.id,
        pageTitle: p.title || untitledLabel,
        shortcut: null,
        turnIntoSuffix: null,
        turnIntoSpec: null,
      });
    }
    const categoryRank = new Map(SLASH_CATEGORY_ORDER.map((c, i) => [c, i]));
    items.sort(
      (a, b) => (categoryRank.get(a.category) ?? 99) - (categoryRank.get(b.category) ?? 99),
    );
    return items;
  }

  const scored = [];
  for (let idx = 0; idx < SLASH_BLOCK_DEFS.length; idx++) {
    const def = SLASH_BLOCK_DEFS[idx];
    const label = blocksDict[def.labelKey] || def.id;
    const score = scoreBlockMatch(def, label, q);
    if (score > 0) {
      scored.push({ def, label, score, order: idx });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.order - b.order;
  });

  const primaryItems = scored.map(({ def, label }) => ({
    key: def.id,
    kind: "block",
    id: def.id,
    category: "filtered",
    label,
    shortcut: def.shortcut || null,
    turnIntoSuffix: null,
    turnIntoSpec: null,
  }));

  const turnIntoItems = scored
    .filter(({ def }) => Boolean(def.turnIntoSpec))
    .map(({ def, label }) => ({
      key: `turnInto-${def.id}`,
      kind: "turnInto",
      id: def.id,
      category: "filtered",
      label,
      shortcut: null,
      turnIntoSuffix: turnIntoLabel,
      turnIntoSpec: def.turnIntoSpec,
    }));

  const pageItems = pages
    .filter((p) => (p.title || untitledLabel).toLowerCase().includes(q))
    .slice(0, 6)
    .map((p) => ({
      key: `l2p-${p.id}`,
      kind: "page",
      id: "linkToPage",
      category: "filtered",
      label: `${linkToPageLabel}: ${p.title || untitledLabel}`,
      pageId: p.id,
      pageTitle: p.title || untitledLabel,
      shortcut: null,
      turnIntoSuffix: null,
      turnIntoSpec: null,
    }));

  return [...primaryItems, ...turnIntoItems, ...pageItems];
}
