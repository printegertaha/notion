function stableStringify(val) {
  return JSON.stringify(val);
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
