export function stableStringify(val) {
  if (val instanceof Date) {
    return JSON.stringify(val.toISOString());
  }
  if (val === null || typeof val !== "object") {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => (item === undefined ? "null" : stableStringify(item))).join(",")}]`;
  }
  const keys = Object.keys(val)
    .filter((k) => val[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(val[k])}`).join(",")}}`;
}

export const PAGE_META_FIELDS = [
  "parentPageId",
  "databaseId",
  "title",
  "titleDirection",
  "titleAlignment",
  "icon",
  "cover",
  "sortKey",
  "appearance",
  "propertiesJson",
  "isTemplate",
  "deletedAt",
  "trashGroupId",
  "deletedParentId",
];

function normalizeFieldValue(field, value) {
  if (field === "deletedAt") {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (value === undefined) return null;
  return value;
}

export function pickPageMetaSnapshot(page) {
  if (!page || typeof page !== "object") return null;
  const out = {};
  for (const field of PAGE_META_FIELDS) {
    out[field] = normalizeFieldValue(field, page[field]);
  }
  return out;
}

function mergePlainObject3Way(baseObj, serverObj, clientObj) {
  const s = serverObj && typeof serverObj === "object" && !Array.isArray(serverObj) ? serverObj : {};
  const c = clientObj && typeof clientObj === "object" && !Array.isArray(clientObj) ? clientObj : {};
  const hasBase = Boolean(baseObj && typeof baseObj === "object" && !Array.isArray(baseObj));
  const b = hasBase ? baseObj : {};

  if (stableStringify(s) === stableStringify(c)) {
    return { hasConflict: false, merged: s, conflictingKeys: [] };
  }

  const keys = new Set([...Object.keys(s), ...Object.keys(c), ...Object.keys(b)]);
  const merged = {};
  const conflictingKeys = [];

  for (const key of keys) {
    const sVal = s[key];
    const cVal = c[key];
    const bVal = b[key];
    const sStr = stableStringify(sVal ?? null);
    const cStr = stableStringify(cVal ?? null);
    if (sStr === cStr) {
      if (sVal !== undefined) merged[key] = sVal;
      continue;
    }
    if (hasBase) {
      const bStr = stableStringify(bVal ?? null);
      if (sStr === bStr) {
        if (cVal !== undefined) merged[key] = cVal;
        continue;
      }
      if (cStr === bStr) {
        if (sVal !== undefined) merged[key] = sVal;
        continue;
      }
    }
    conflictingKeys.push(key);
    if (sVal !== undefined) merged[key] = sVal;
  }

  return {
    hasConflict: conflictingKeys.length > 0,
    merged,
    conflictingKeys,
  };
}

/**
 * Field-level 3-way merge for Page metadata (`upsert_page`).
 * Non-overlapping field edits (and non-overlapping keys inside `appearance` and
 * `propertiesJson`) merge cleanly; conflicting edits to the same field return
 * `{ hasConflict: true, conflictingFields, localMeta, serverMeta }`.
 */
export function mergePageMetadata({ baseMeta, serverPage, clientPayload }) {
  const serverMeta = pickPageMetaSnapshot(serverPage) || {};
  const localMeta = {};
  for (const field of PAGE_META_FIELDS) {
    const raw =
      clientPayload && field in clientPayload && clientPayload[field] !== undefined
        ? clientPayload[field]
        : serverMeta[field];
    localMeta[field] = normalizeFieldValue(field, raw);
  }

  if (stableStringify(serverMeta) === stableStringify(localMeta)) {
    return { hasConflict: false, mergedMeta: serverMeta, conflictingFields: [] };
  }

  const hasBase = Boolean(baseMeta && typeof baseMeta === "object");
  const baseNormalized = hasBase ? pickPageMetaSnapshot(baseMeta) : null;
  const mergedMeta = {};
  const conflictingFields = [];

  for (const field of PAGE_META_FIELDS) {
    const sVal = serverMeta[field];
    const cVal = localMeta[field];
    const sStr = stableStringify(sVal);
    const cStr = stableStringify(cVal);

    if (sStr === cStr) {
      mergedMeta[field] = sVal;
      continue;
    }

    if (field === "appearance" || field === "propertiesJson") {
      const objMerge = mergePlainObject3Way(
        hasBase ? baseNormalized[field] : null,
        sVal,
        cVal,
      );
      if (!objMerge.hasConflict) {
        mergedMeta[field] = objMerge.merged;
        continue;
      }
      conflictingFields.push(field);
      mergedMeta[field] = sVal;
      continue;
    }

    if (hasBase) {
      const bStr = stableStringify(baseNormalized[field]);
      if (sStr === bStr) {
        mergedMeta[field] = cVal;
        continue;
      }
      if (cStr === bStr) {
        mergedMeta[field] = sVal;
        continue;
      }
    }

    conflictingFields.push(field);
    mergedMeta[field] = sVal;
  }

  if (conflictingFields.length > 0) {
    return {
      hasConflict: true,
      conflictingFields,
      localMeta,
      serverMeta,
    };
  }

  return {
    hasConflict: false,
    mergedMeta,
    conflictingFields: [],
  };
}

/**
 * 3-way merge for PopupDocument (both `title` and `contentJson`).
 */
export function mergePopupDocuments({
  baseDoc,
  baseTitle,
  serverDoc,
  serverTitle,
  clientDoc,
  clientTitle,
}) {
  const docMerge = mergeTiptapDocuments({
    baseDoc: baseDoc || null,
    serverDoc,
    clientDoc,
  });

  const sTitle = typeof serverTitle === "string" ? serverTitle : "";
  const cTitle = typeof clientTitle === "string" ? clientTitle : sTitle;
  const hasBaseTitle = typeof baseTitle === "string";

  let mergedTitle = sTitle;
  let titleConflict = false;
  if (sTitle === cTitle) {
    mergedTitle = sTitle;
  } else if (hasBaseTitle && sTitle === baseTitle) {
    mergedTitle = cTitle;
  } else if (hasBaseTitle && cTitle === baseTitle) {
    mergedTitle = sTitle;
  } else {
    titleConflict = true;
  }

  const conflictingFields = titleConflict ? ["title"] : [];
  if (docMerge.hasConflict || titleConflict) {
    return {
      hasConflict: true,
      conflictingBlockIds: docMerge.conflictingBlockIds || [],
      conflictingFields,
      localDoc: clientDoc,
      serverDoc,
      localTitle: cTitle,
      serverTitle: sTitle,
    };
  }

  return {
    hasConflict: false,
    conflictingBlockIds: [],
    conflictingFields: [],
    mergedDoc: docMerge.mergedDoc,
    mergedTitle,
  };
}

/**
 * Extracts all plain text recursively from a Tiptap JSON document.
 * Used for search indexing, snippets, and parity checks.
 */
export function extractPlainTextFromDoc(node, parts = []) {
  if (!node || typeof node !== "object") return parts.join(" ");
  if (typeof node.text === "string" && node.text.length > 0) {
    parts.push(node.text);
  }
  if (node.attrs) {
    if (typeof node.attrs.caption === "string" && node.attrs.caption.trim()) {
      parts.push(node.attrs.caption.trim());
    }
    if (typeof node.attrs.title === "string" && node.attrs.title.trim()) {
      parts.push(node.attrs.title.trim());
    }
    if (typeof node.attrs.latex === "string" && node.attrs.latex.trim()) {
      parts.push(node.attrs.latex.trim());
    }
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      extractPlainTextFromDoc(child, parts);
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Extracts all internal PageLink targets (mentions, blockLinks, linkToPage blocks) from a Tiptap JSON document.
 */
export function extractPageLinksFromDoc(doc) {
  const links = [];
  const seen = new Set();

  function walk(node, currentBlockId) {
    if (!node || typeof node !== "object") return;
    const blockId = node.attrs?.id || currentBlockId || "root";

    if (node.type === "pageMention" && node.attrs?.pageId) {
      const key = `${blockId}:${node.attrs.pageId}:mention:`;
      if (!seen.has(key)) {
        seen.add(key);
        links.push({
          sourceBlockId: blockId,
          targetPageId: node.attrs.pageId,
          linkType: "mention",
          targetBlockId: null,
        });
      }
    } else if (node.type === "blockLink" && node.attrs?.pageId) {
      const targetBlockId = node.attrs.blockId || null;
      const key = `${blockId}:${node.attrs.pageId}:block_link:${targetBlockId || ""}`;
      if (!seen.has(key)) {
        seen.add(key);
        links.push({
          sourceBlockId: blockId,
          targetPageId: node.attrs.pageId,
          linkType: "block_link",
          targetBlockId,
        });
      }
    } else if (node.type === "linkToPage" && node.attrs?.pageId) {
      const key = `${blockId}:${node.attrs.pageId}:link_to_page:`;
      if (!seen.has(key)) {
        seen.add(key);
        links.push({
          sourceBlockId: blockId,
          targetPageId: node.attrs.pageId,
          linkType: "link_to_page",
          targetBlockId: null,
        });
      }
    }

    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child, blockId);
      }
    }
  }

  walk(doc, "root");
  return links;
}

/**
 * Extracts all referenced Asset IDs from a Tiptap JSON document.
 */
export function extractAssetRefsFromDoc(doc) {
  const refs = [];
  const seen = new Set();

  function walk(node, currentBlockId) {
    if (!node || typeof node !== "object") return;
    const blockId = node.attrs?.id || currentBlockId || null;

    if (node.attrs?.assetId && typeof node.attrs.assetId === "string") {
      const key = `${node.attrs.assetId}:${blockId || ""}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ assetId: node.attrs.assetId, blockId });
      }
    }
    if (Array.isArray(node.attrs?.files)) {
      for (const f of node.attrs.files) {
        if (f?.assetId && typeof f.assetId === "string") {
          const key = `${f.assetId}:${blockId || ""}`;
          if (!seen.has(key)) {
            seen.add(key);
            refs.push({ assetId: f.assetId, blockId });
          }
        }
      }
    }

    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child, blockId);
      }
    }
  }

  walk(doc, null);
  return refs;
}

/**
 * Performs block-ID-based 3-way merge of Tiptap JSON documents.
 * If non-overlapping blocks changed, returns { hasConflict: false, mergedDoc }.
 * If the same block ID changed incompatibly on both client & server, returns { hasConflict: true, conflictingBlockIds, localDoc, serverDoc }.
 */
export function mergeTiptapDocuments({ baseDoc, serverDoc, clientDoc }) {
  const serverBlocks = Array.isArray(serverDoc?.content) ? serverDoc.content : [];
  const clientBlocks = Array.isArray(clientDoc?.content) ? clientDoc.content : [];
  const baseBlocks = Array.isArray(baseDoc?.content) ? baseDoc.content : null;

  if (stableStringify(serverBlocks) === stableStringify(clientBlocks)) {
    return { hasConflict: false, mergedDoc: serverDoc };
  }

  const baseMap = new Map();
  if (baseBlocks) {
    for (const b of baseBlocks) {
      if (b?.attrs?.id) baseMap.set(b.attrs.id, b);
    }
  }

  const serverMap = new Map();
  for (const b of serverBlocks) {
    if (b?.attrs?.id) serverMap.set(b.attrs.id, b);
  }

  const clientMap = new Map();
  for (const b of clientBlocks) {
    if (b?.attrs?.id) clientMap.set(b.attrs.id, b);
  }

  const conflictingBlockIds = [];
  const mergedBlocks = [];
  const consumed = new Set();

  // Walk server blocks in order, applying clean client updates or insertions
  for (const sBlock of serverBlocks) {
    const id = sBlock?.attrs?.id;
    if (!id) {
      mergedBlocks.push(sBlock);
      continue;
    }
    consumed.add(id);

    const cBlock = clientMap.get(id);
    const bBlock = baseMap.get(id);

    if (!cBlock) {
      // Client deleted this block, or didn't have it. If base had it and server modified it -> conflict; if server didn't modify -> delete it
      if (baseBlocks && bBlock && stableStringify(sBlock) !== stableStringify(bBlock)) {
        conflictingBlockIds.push(id);
        mergedBlocks.push(sBlock);
      } else if (!baseBlocks) {
        // Without base snapshot, preserve server block rather than silent drop
        mergedBlocks.push(sBlock);
      }
      continue;
    }

    const sStr = stableStringify(sBlock);
    const cStr = stableStringify(cBlock);
    if (sStr === cStr) {
      mergedBlocks.push(sBlock);
      continue;
    }

    if (baseBlocks && bBlock) {
      const bStr = stableStringify(bBlock);
      if (sStr === bStr) {
        mergedBlocks.push(cBlock);
        continue;
      }
      if (cStr === bStr) {
        mergedBlocks.push(sBlock);
        continue;
      }
    }

    // Both modified the same block differently
    conflictingBlockIds.push(id);
    mergedBlocks.push(sBlock);
  }

  // Append newly added client blocks that weren't in server (and weren't in base)
  for (const cBlock of clientBlocks) {
    const id = cBlock?.attrs?.id;
    if (!id) continue;
    if (consumed.has(id)) continue;
    if (baseBlocks && baseMap.has(id)) {
      // Deleted on server; if client modified it, flag conflict
      const bBlock = baseMap.get(id);
      if (stableStringify(cBlock) !== stableStringify(bBlock)) {
        conflictingBlockIds.push(id);
      }
      continue;
    }
    mergedBlocks.push(cBlock);
  }

  if (conflictingBlockIds.length > 0) {
    return {
      hasConflict: true,
      conflictingBlockIds,
      localDoc: clientDoc,
      serverDoc,
    };
  }

  return {
    hasConflict: false,
    mergedDoc: {
      type: "doc",
      content: mergedBlocks,
    },
  };
}
