import Papa from "papaparse";
import JSZip from "jszip";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import {
  importHtmlToTiptap,
  importMarkdownToTiptap,
} from "@/lib/importExport/markdownImporter.js";
import { extractPlainTextFromDoc } from "@/lib/sync/mergeDocuments.js";

const MAX_ZIP_FILES = 500;
const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

function isUnsafeZipPath(entryName) {
  if (!entryName || typeof entryName !== "string") return true;
  if (entryName.startsWith("/") || entryName.startsWith("\\")) return true;
  const parts = entryName.split(/[/\\]/);
  return parts.some((p) => p === "..");
}

export function importPlainTextToTiptap(text) {
  const lines = String(text || "").split(/\r?\n/);
  const content = lines.map((line) => ({
    type: "paragraph",
    attrs: { id: crypto.randomUUID(), direction: "rtl", alignment: "right" },
    content: line ? [{ type: "text", text: line }] : [],
  }));
  return {
    documentJson: {
      type: "doc",
      content: content.length
        ? content
        : [{ type: "paragraph", attrs: { id: crypto.randomUUID(), direction: "rtl", alignment: "right" }, content: [] }],
    },
    importReport: { flattenedTags: [] },
  };
}

export function parseCsvToDatabasePayload(csvText, title = "Imported CSV") {
  const parsed = Papa.parse(String(csvText || ""), {
    header: true,
    skipEmptyLines: true,
  });
  const fields = parsed.meta?.fields || [];
  const rows = parsed.data || [];

  const titleField = fields[0] || "Name";
  const properties = fields.map((f, idx) => ({
    id: crypto.randomUUID(),
    name: f,
    type: idx === 0 ? "title" : "text",
    config: {},
    order: idx,
  }));

  const records = rows.map((row, idx) => {
    const propsJson = {};
    for (let i = 1; i < properties.length; i++) {
      propsJson[properties[i].id] = row[fields[i]] ?? "";
    }
    return {
      title: String(row[titleField] ?? `Row ${idx + 1}`),
      propertiesJson: propsJson,
    };
  });

  return { title, properties, records };
}

export async function importDocxBuffer(buffer, fileName = "Document") {
  const res = await mammoth.convertToHtml({ buffer });
  const converted = importHtmlToTiptap(res.value || "");
  return {
    title: fileName.replace(/\.docx$/i, ""),
    ...converted,
  };
}

export async function importPdfBuffer(buffer, fileName = "Document") {
  const parser = new PDFParse({ data: buffer });
  const textResult = await parser.getText();
  await parser.destroy?.().catch(() => {});
  const text = textResult?.text || "";
  const converted = importPlainTextToTiptap(text);
  return {
    title: fileName.replace(/\.pdf$/i, ""),
    ...converted,
  };
}

/**
 * Remaps all UUIDs inside a Nosha Full Export bundle so importing never collides
 * with existing user IDs while preserving all parent/child, popup, link, and DB relations.
 */
export function remapNoshaFullExportBundle(rawData, ownerId) {
  const idMap = new Map();
  const mapId = (oldId) => {
    if (!oldId) return null;
    if (!idMap.has(oldId)) idMap.set(oldId, crypto.randomUUID());
    return idMap.get(oldId);
  };

  function remapDocNodes(node) {
    if (!node || typeof node !== "object") return node;
    const copy = structuredClone(node);
    if (copy.attrs) {
      if (copy.attrs.id) copy.attrs.id = mapId(copy.attrs.id);
      if (Array.isArray(copy.attrs.popupIds)) {
        copy.attrs.popupIds = copy.attrs.popupIds.map(mapId);
      }
      if (copy.attrs.pageId) copy.attrs.pageId = mapId(copy.attrs.pageId);
      if (copy.attrs.blockId) copy.attrs.blockId = mapId(copy.attrs.blockId);
      if (copy.attrs.databaseId) copy.attrs.databaseId = mapId(copy.attrs.databaseId);
    }
    if (Array.isArray(copy.content)) {
      copy.content = copy.content.map(remapDocNodes);
    }
    return copy;
  }

  const databases = (rawData.databases || []).map((d) => ({
    ...d,
    id: mapId(d.id),
    ownerId,
    userId: ownerId,
    parentPageId: mapId(d.parentPageId),
    inlineBlockId: mapId(d.inlineBlockId),
  }));

  const databaseProperties = (rawData.databaseProperties || []).map((p) => {
    const nextCfg = structuredClone(p.config || {});
    if (nextCfg.targetDatabaseId) nextCfg.targetDatabaseId = mapId(nextCfg.targetDatabaseId);
    if (nextCfg.pairedPropertyId) nextCfg.pairedPropertyId = mapId(nextCfg.pairedPropertyId);
    if (nextCfg.relationPropertyId) nextCfg.relationPropertyId = mapId(nextCfg.relationPropertyId);
    if (nextCfg.targetPropertyId) nextCfg.targetPropertyId = mapId(nextCfg.targetPropertyId);
    return {
      ...p,
      id: mapId(p.id),
      databaseId: mapId(p.databaseId),
      ownerId,
      userId: ownerId,
      config: nextCfg,
    };
  });

  const databaseViews = (rawData.databaseViews || []).map((v) => ({
    ...v,
    id: mapId(v.id),
    databaseId: mapId(v.databaseId),
    ownerId,
    userId: ownerId,
  }));

  const pages = (rawData.pages || [])
    .filter((p) => !p.deletedAt)
    .map((p) => {
      const remappedProps = {};
      for (const [k, v] of Object.entries(p.propertiesJson || {})) {
        remappedProps[mapId(k)] = v;
      }
      return {
        ...p,
        id: mapId(p.id),
        ownerId,
        userId: ownerId,
        parentPageId: mapId(p.parentPageId),
        databaseId: mapId(p.databaseId),
        propertiesJson: remappedProps,
      };
    });

  const pageDocuments = (rawData.pageDocuments || []).map((d) => {
    const contentJson = remapDocNodes(d.contentJson);
    const newPageId = mapId(d.pageId);
    return {
      ...d,
      id: newPageId,
      pageId: newPageId,
      ownerId,
      userId: ownerId,
      contentJson,
      searchText: extractPlainTextFromDoc(contentJson),
    };
  });

  const popupDocuments = (rawData.popupDocuments || []).map((pop) => {
    const contentJson = remapDocNodes(pop.contentJson);
    return {
      ...pop,
      id: mapId(pop.id),
      ownerId,
      userId: ownerId,
      sourceDocumentId: mapId(pop.sourceDocumentId),
      sourceBlockId: mapId(pop.sourceBlockId),
      parentPopupDocumentId: mapId(pop.parentPopupDocumentId),
      contentJson,
      searchText: extractPlainTextFromDoc(contentJson),
    };
  });

  const databaseRelations = (rawData.databaseRelations || []).map((r) => ({
    ...r,
    id: crypto.randomUUID(),
    ownerId,
    userId: ownerId,
    relationPropertyId: mapId(r.relationPropertyId),
    sourcePageId: mapId(r.sourcePageId),
    targetPageId: mapId(r.targetPageId),
  }));

  return {
    pages,
    pageDocuments,
    popupDocuments,
    databases,
    databaseProperties,
    databaseViews,
    databaseRelations,
  };
}

export async function importZipBuffer(buffer, ownerId) {
  const zip = await JSZip.loadAsync(buffer);
  const entries = Object.values(zip.files);

  if (entries.length > MAX_ZIP_FILES) {
    throw new Error("ZIP contains too many entries");
  }

  let totalUncompressed = 0;
  for (const entry of entries) {
    if (isUnsafeZipPath(entry.name)) {
      throw new Error(`Unsafe ZIP path detected: ${entry.name}`);
    }
    const size = entry._data?.uncompressedSize || 0;
    totalUncompressed += size;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error("ZIP uncompressed size exceeds safety limit");
    }
  }

  const manifestFile = zip.file("manifest.json");
  const dataFile = zip.file("data.json");
  if (manifestFile && dataFile) {
    const manifest = JSON.parse(await manifestFile.async("string"));
    if (manifest?.format === "nosha-full-export") {
      const rawData = JSON.parse(await dataFile.async("string"));
      const remapped = remapNoshaFullExportBundle(rawData, ownerId);
      return { kind: "nosha_full", bundle: remapped };
    }
  }

  // Standard folder/markdown/html ZIP import
  const importedPages = [];
  for (const entry of entries) {
    if (entry.dir) continue;
    const lower = entry.name.toLowerCase();
    if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
      const text = await entry.async("string");
      const res = importMarkdownToTiptap(text);
      importedPages.push({
        path: entry.name,
        title: res.suggestedTitle || entry.name.split("/").pop().replace(/\.(md|markdown)$/i, ""),
        documentJson: res.documentJson,
        importReport: res.importReport,
      });
    } else if (lower.endsWith(".html") || lower.endsWith(".htm")) {
      const html = await entry.async("string");
      const res = importHtmlToTiptap(html);
      importedPages.push({
        path: entry.name,
        title: entry.name.split("/").pop().replace(/\.html?$/i, ""),
        documentJson: res.documentJson,
        importReport: res.importReport,
      });
    } else if (lower.endsWith(".txt")) {
      const text = await entry.async("string");
      const res = importPlainTextToTiptap(text);
      importedPages.push({
        path: entry.name,
        title: entry.name.split("/").pop().replace(/\.txt$/i, ""),
        documentJson: res.documentJson,
        importReport: res.importReport,
      });
    }
  }

  return { kind: "standard_zip", pages: importedPages };
}
