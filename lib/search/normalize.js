/**
 * Normalizes Arabic and English text for search matching ONLY.
 * Never alters displayed content.
 *
 * @param {string} input
 * @returns {string}
 */
export function normalizeSearchText(input) {
  if (!input || typeof input !== "string") return "";
  return input
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // Remove Tashkeel & Tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses a search query supporting quoted exact phrases like `"my projects"`
 * alongside free terms.
 */
export function parseSearchQuery(rawQuery) {
  const query = (rawQuery || "").trim();
  const phrases = [];
  const rest = query.replace(/"([^"]+)"/g, (_, phrase) => {
    const norm = normalizeSearchText(phrase);
    if (norm) phrases.push({ raw: phrase.trim(), norm });
    return " ";
  });

  const terms = rest
    .split(/\s+/)
    .map((t) => ({ raw: t, norm: normalizeSearchText(t) }))
    .filter((t) => t.norm.length > 0);

  return {
    raw: query,
    normFull: normalizeSearchText(query.replace(/"/g, "")),
    phrases,
    terms,
  };
}

export function matchesParsedQuery(text, parsed) {
  const normText = normalizeSearchText(text);
  if (!parsed.phrases.length && !parsed.terms.length) return false;
  for (const p of parsed.phrases) {
    if (!normText.includes(p.norm)) return false;
  }
  for (const t of parsed.terms) {
    if (!normText.includes(t.norm)) return false;
  }
  return true;
}

export function buildSnippet(text, parsed, maxLen = 140) {
  if (!text) return "";
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const target =
    parsed.phrases[0]?.raw || parsed.terms[0]?.raw || "";
  if (!target) return clean.slice(0, maxLen) + "…";

  const idx = normalizeSearchText(clean).indexOf(normalizeSearchText(target));
  if (idx === -1) return clean.slice(0, maxLen) + "…";
  const start = Math.max(0, idx - 45);
  const end = Math.min(clean.length, start + maxLen);
  return (start > 0 ? "…" : "") + clean.slice(start, end) + (end < clean.length ? "…" : "");
}

export function scoreMatch({ title, contentText, parsed, updatedAt }) {
  const normTitle = normalizeSearchText(title || "");
  const normContent = normalizeSearchText(contentText || "");
  let score = 0;

  if (parsed.normFull && normTitle === parsed.normFull) {
    score += 1000;
  } else if (parsed.normFull && normTitle.startsWith(parsed.normFull)) {
    score += 700;
  } else if (matchesParsedQuery(title, parsed)) {
    score += 450;
  }

  if (matchesParsedQuery(contentText, parsed)) {
    score += 150;
  }

  // Exact phrase bonus
  for (const p of parsed.phrases) {
    if (normTitle.includes(p.norm)) score += 120;
    if (normContent.includes(p.norm)) score += 60;
  }

  // Recency tie-breaker (small weight compared to title/content relevance)
  const ageDays = Math.max(
    0,
    (Date.now() - new Date(updatedAt || Date.now()).getTime()) / 86400000,
  );
  score += Math.max(0, 30 - Math.min(30, ageDays));
  return score;
}
