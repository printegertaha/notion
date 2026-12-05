import { isValidUuid } from "@/lib/storage/validation.js";

const ASSET_PREFIX = "asset:";

/**
 * Parses an `"asset:<uuid>"` string and returns `<uuid>` or null.
 */
export function parseAssetRef(value) {
  if (typeof value !== "string") return null;
  if (!value.startsWith(ASSET_PREFIX)) return null;
  const id = value.slice(ASSET_PREFIX.length).trim();
  return isValidUuid(id) ? id : null;
}

/**
 * Walks any JSON structure (Tiptap contentJson, Page.icon, Page.cover, PopupDocument contentJson)
 * and extracts every referenced Asset UUID, covering:
 * - `"asset:<uuid>"` strings
 * - `{ assetId: "<uuid>" }` objects (imageBlock, videoBlock, audioBlock, fileBlock.files[], icon, cover)
 * - `{ coverAssetId: "<uuid>" }`
 */
export function extractAssetIdsFromJson(value, outSet = new Set()) {
  if (!value) return outSet;

  if (typeof value === "string") {
    const parsed = parseAssetRef(value);
    if (parsed) outSet.add(parsed);
    return outSet;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      extractAssetIdsFromJson(item, outSet);
    }
    return outSet;
  }

  if (typeof value === "object") {
    if (typeof value.assetId === "string" && isValidUuid(value.assetId)) {
      outSet.add(value.assetId);
    }
    if (typeof value.coverAssetId === "string" && isValidUuid(value.coverAssetId)) {
      outSet.add(value.coverAssetId);
    }
    for (const key of Object.keys(value)) {
      if (key === "assetId" || key === "coverAssetId") continue;
      extractAssetIdsFromJson(value[key], outSet);
    }
  }

  return outSet;
}

/**
 * Extracts all unique asset UUIDs across a bundle of pages, pageDocuments, and popupDocuments.
 */
export function extractAssetIdsFromPageBundle({ pages = [], documents = [], popups = [] }) {
  const set = new Set();
  for (const p of pages) {
    if (p?.icon) extractAssetIdsFromJson(p.icon, set);
    if (p?.cover) extractAssetIdsFromJson(p.cover, set);
  }
  for (const d of documents) {
    if (d?.contentJson) extractAssetIdsFromJson(d.contentJson, set);
  }
  for (const pop of popups) {
    if (pop?.contentJson) extractAssetIdsFromJson(pop.contentJson, set);
  }
  return Array.from(set);
}

/**
 * Deeply clones any JSON value and remaps all asset UUID references according to `assetIdMap`
 * (`Map<oldAssetId, newAssetId>` or plain object `{ [oldId]: newId }`).
 * Handles both `"asset:<oldId>"` strings and `{ assetId: "<oldId>" }` fields.
 */
export function remapAssetIdsInJson(value, assetIdMap) {
  if (!value) return value;
  const lookup = (oldId) => {
    if (!oldId) return oldId;
    if (assetIdMap instanceof Map) {
      return assetIdMap.get(oldId) || oldId;
    }
    return assetIdMap?.[oldId] || oldId;
  };

  if (typeof value === "string") {
    const parsed = parseAssetRef(value);
    if (parsed) {
      return `${ASSET_PREFIX}${lookup(parsed)}`;
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => remapAssetIdsInJson(item, assetIdMap));
  }

  if (typeof value === "object") {
    const next = {};
    for (const [key, val] of Object.entries(value)) {
      if (key === "assetId" && typeof val === "string" && isValidUuid(val)) {
        next[key] = lookup(val);
      } else if (key === "coverAssetId" && typeof val === "string" && isValidUuid(val)) {
        next[key] = lookup(val);
      } else {
        next[key] = remapAssetIdsInJson(val, assetIdMap);
      }
    }
    return next;
  }

  return value;
}

/**
 * Deeply clones a Tiptap document JSON and remaps internal page references (`pageId`, `targetPageId`)
 * and `blockId`s if provided, while keeping external/uncloned links intact.
 */
export function remapDocIdsInJson(value, { pageIdMap = new Map(), blockIdMap = new Map() } = {}) {
  if (!value) return value;
  if (Array.isArray(value)) {
    return value.map((item) => remapDocIdsInJson(item, { pageIdMap, blockIdMap }));
  }
  if (typeof value === "object") {
    const next = {};
    for (const [key, val] of Object.entries(value)) {
      if ((key === "pageId" || key === "targetPageId") && typeof val === "string") {
        next[key] = pageIdMap.get(val) || val;
      } else if (key === "id" && typeof val === "string" && blockIdMap.has(val)) {
        next[key] = blockIdMap.get(val);
      } else if (key === "href" && typeof val === "string" && val.startsWith("/page/")) {
        const oldPageId = val.slice("/page/".length).split(/[?#]/)[0];
        const mapped = pageIdMap.get(oldPageId);
        next[key] = mapped ? val.replace(`/page/${oldPageId}`, `/page/${mapped}`) : val;
      } else {
        next[key] = remapDocIdsInJson(val, { pageIdMap, blockIdMap });
      }
    }
    return next;
  }
  return value;
}

/**
 * Extracts a short clean Arabic/English plain-text summary snippet from a Tiptap JSON doc.
 */
export function extractSummarySnippetFromDoc(contentJson, maxLength = 240) {
  const parts = [];
  function walk(node) {
    if (!node || parts.join(" ").length >= maxLength + 40) return;
    if (typeof node.text === "string" && node.text.trim()) {
      parts.push(node.text.trim());
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  }
  walk(contentJson);
  const joined = parts.join(" ").replace(/\s+/g, " ").trim();
  if (!joined) return "";
  if (joined.length <= maxLength) return joined;
  return `${joined.slice(0, maxLength - 1).trim()}…`;
}

/**
 * Extracts a cover assetId from Page.cover or the first imageBlock in contentJson.
 */
export function extractCoverAssetIdFromPage(page, contentJson = null) {
  if (page?.cover && typeof page.cover === "object" && isValidUuid(page.cover.assetId)) {
    return page.cover.assetId;
  }
  if (contentJson) {
    let found = null;
    function walk(node) {
      if (!node || found) return;
      if (node.type === "imageBlock" && isValidUuid(node.attrs?.assetId)) {
        found = node.attrs.assetId;
        return;
      }
      if (Array.isArray(node.content)) {
        for (const child of node.content) walk(child);
      }
    }
    walk(contentJson);
    if (found) return found;
  }
  return null;
}

