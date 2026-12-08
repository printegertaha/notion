"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileUp, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { createLocalPage } from "@/lib/local/actions.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  importHtmlToTiptap,
  importMarkdownToTiptap,
} from "@/lib/importExport/markdownImporter.js";
import {
  importPlainTextToTiptap,
  parseCsvToDatabasePayload,
} from "@/lib/importExport/importers.js";
import {
  buildNoshaFullExportZip,
  exportPageToHtml,
  exportPageToMarkdown,
} from "@/lib/importExport/exporters.js";

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ImportExportModal({ currentPageId = null }) {
  const router = useRouter();
  const { importExportOpen, setImportExportOpen, user, t } = useApp();
  const [pasteText, setPasteText] = useState("");
  const [includeSubpages, setIncludeSubpages] = useState(true);
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!importExportOpen || !user?.id) return null;

  async function saveNewImportedPage(title, documentJson) {
    const created = await createLocalPage({
      userId: user.id,
      title,
      contentJson: documentJson,
    });
    if (created?.page) {
      setImportExportOpen(false);
      router.push(`/page/${created.page.id}`);
    }
  }

  async function saveCsvDatabase({ title, properties, records }) {
    const db = getLocalDb();
    const databaseId = crypto.randomUUID();
    const now = new Date().toISOString();
    const database = {
      id: databaseId,
      userId: user.id,
      title,
      description: "",
      icon: { type: "emoji", value: "📊" },
      nextUniqueSeq: records.length + 1,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const dbProps = properties.map((p) => ({ ...p, databaseId, userId: user.id }));
    const defaultView = {
      id: crypto.randomUUID(),
      databaseId,
      userId: user.id,
      name: t.database.views.table,
      type: "table",
      config: {
        filters: { operator: "and", rules: [] },
        sorts: [],
        visiblePropertyIds: dbProps.map((p) => p.id),
      },
      order: 0,
    };

    if (db) {
      await db.databases.put(database);
      await db.databaseProperties.bulkPut(dbProps);
      await db.databaseViews.put(defaultView);
    }
    await syncEngine.enqueueOp(user.id, {
      entityType: "database",
      entityId: databaseId,
      opType: "upsert_database",
      payload: database,
    });
    for (const p of dbProps) {
      await syncEngine.enqueueOp(user.id, {
        entityType: "database_property",
        entityId: p.id,
        opType: "upsert_property",
        payload: p,
      });
    }
    await syncEngine.enqueueOp(user.id, {
      entityType: "database_view",
      entityId: defaultView.id,
      opType: "upsert_view",
      payload: defaultView,
    });

    for (const rec of records) {
      await createLocalPage({
        userId: user.id,
        databaseId,
        title: rec.title,
        propertiesJson: rec.propertiesJson,
      });
    }

    setImportExportOpen(false);
    router.push(`/database/${databaseId}`);
  }

  async function saveNoshaBundle(bundle) {
    const db = getLocalDb();
    if (!db) return;
    if (bundle.databases?.length) await db.databases.bulkPut(bundle.databases);
    if (bundle.databaseProperties?.length) await db.databaseProperties.bulkPut(bundle.databaseProperties);
    if (bundle.databaseViews?.length) await db.databaseViews.bulkPut(bundle.databaseViews);
    if (bundle.pages?.length) await db.pages.bulkPut(bundle.pages);
    if (bundle.pageDocuments?.length) await db.pageDocuments.bulkPut(bundle.pageDocuments);
    if (bundle.popupDocuments?.length) await db.popupDocuments.bulkPut(bundle.popupDocuments);
    if (bundle.databaseRelations?.length) await db.databaseRelations.bulkPut(bundle.databaseRelations);

    for (const d of bundle.databases || []) {
      await syncEngine.enqueueOp(user.id, { entityType: "database", entityId: d.id, opType: "upsert_database", payload: d });
    }
    for (const p of bundle.databaseProperties || []) {
      await syncEngine.enqueueOp(user.id, { entityType: "database_property", entityId: p.id, opType: "upsert_property", payload: p });
    }
    for (const v of bundle.databaseViews || []) {
      await syncEngine.enqueueOp(user.id, { entityType: "database_view", entityId: v.id, opType: "upsert_view", payload: v });
    }
    for (const pg of bundle.pages || []) {
      await syncEngine.enqueueOp(user.id, { entityType: "page", entityId: pg.id, opType: "upsert_page", payload: pg });
    }
    for (const doc of bundle.pageDocuments || []) {
      await syncEngine.enqueueOp(user.id, { entityType: "page_document", entityId: doc.pageId, opType: "upsert_document", payload: doc });
    }
    for (const pop of bundle.popupDocuments || []) {
      await syncEngine.enqueueOp(user.id, { entityType: "popup_document", entityId: pop.id, opType: "upsert_popup", payload: pop });
    }

    setImportExportOpen(false);
    if (bundle.pages?.[0]) {
      router.push(`/page/${bundle.pages[0].id}`);
    }
  }

  async function handleFileSelect(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setReport(null);

    try {
      const lower = file.name.toLowerCase();
      // Client-side immediate handling for text formats even when offline
      if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
        const text = await file.text();
        const res = importMarkdownToTiptap(text);
        setReport(res.importReport);
        await saveNewImportedPage(
          res.suggestedTitle || file.name.replace(/\.(md|markdown)$/i, ""),
          res.documentJson,
        );
        return;
      }
      if (lower.endsWith(".txt")) {
        const text = await file.text();
        const res = importPlainTextToTiptap(text);
        await saveNewImportedPage(file.name.replace(/\.txt$/i, ""), res.documentJson);
        return;
      }
      if (lower.endsWith(".html") || lower.endsWith(".htm")) {
        const html = await file.text();
        const res = importHtmlToTiptap(html);
        setReport(res.importReport);
        await saveNewImportedPage(file.name.replace(/\.html?$/i, ""), res.documentJson);
        return;
      }
      if (lower.endsWith(".csv")) {
        const csv = await file.text();
        const payload = parseCsvToDatabasePayload(csv, file.name.replace(/\.csv$/i, ""));
        await saveCsvDatabase(payload);
        return;
      }

      // Binary formats (.docx, .pdf, .zip) via authenticated server route
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/import", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setReport({ error: data.error || "Import failed" });
        return;
      }

      if (data.kind === "page") {
        setReport(data.importReport);
        await saveNewImportedPage(data.title || file.name, data.documentJson);
      } else if (data.kind === "database") {
        await saveCsvDatabase(data);
      } else if (data.kind === "nosha_full") {
        await saveNoshaBundle(data.bundle);
      } else if (data.kind === "standard_zip" && Array.isArray(data.pages)) {
        for (const p of data.pages) {
          await createLocalPage({
            userId: user.id,
            title: p.title,
            contentJson: p.documentJson,
          });
        }
        setImportExportOpen(false);
      }
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  async function handlePasteImport() {
    if (!pasteText.trim()) return;
    const isHtml = /<(h[1-6]|details|p|ul|ol|pre|table)/i.test(pasteText);
    const res = isHtml
      ? importHtmlToTiptap(pasteText)
      : importMarkdownToTiptap(pasteText);
    setReport(res.importReport);
    await saveNewImportedPage(res.suggestedTitle || "Imported Note", res.documentJson);
    setPasteText("");
  }

  async function handleExportPage(format) {
    const db = getLocalDb();
    if (!db) return;
    const [pages, docs, popups] = await Promise.all([
      db.pages.where("userId").equals(user.id).toArray(),
      db.pageDocuments.where("userId").equals(user.id).toArray(),
      db.popupDocuments.where("userId").equals(user.id).toArray(),
    ]);
    const page = pages.find((p) => p.id === currentPageId);
    if (!page) return;
    const doc = docs.find((d) => d.pageId === page.id);
    const pagePopups = popups.filter((p) => p.sourceDocumentId === page.id);

    if (format === "md") {
      const md = exportPageToMarkdown({
        page,
        doc,
        popups: pagePopups,
        allPages: pages,
        allDocs: docs,
        includeSubpages,
      });
      downloadBlob(new Blob([md], { type: "text/markdown;charset=utf-8" }), `${page.title || "page"}.md`);
    } else if (format === "html") {
      const html = exportPageToHtml({
        page,
        doc,
        popups: pagePopups,
        allPages: pages,
        allDocs: docs,
        includeSubpages,
      });
      downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), `${page.title || "page"}.html`);
    } else if (format === "pdf") {
      setImportExportOpen(false);
      window.open(`/page/${page.id}/print`, "_blank");
    }
  }

  async function handleFullExportZip() {
    const db = getLocalDb();
    if (!db) return;
    const [
      pages,
      pageDocuments,
      popupDocuments,
      databases,
      databaseProperties,
      databaseViews,
      databaseRelations,
      pageLinks,
      assets,
    ] = await Promise.all([
      db.pages.where("userId").equals(user.id).toArray(),
      db.pageDocuments.where("userId").equals(user.id).toArray(),
      db.popupDocuments.where("userId").equals(user.id).toArray(),
      db.databases.where("userId").equals(user.id).toArray(),
      db.databaseProperties.where("userId").equals(user.id).toArray(),
      db.databaseViews.where("userId").equals(user.id).toArray(),
      db.databaseRelations.where("userId").equals(user.id).toArray(),
      db.pageLinks.where("userId").equals(user.id).toArray(),
      db.assets.where("userId").equals(user.id).toArray(),
    ]);

    const zipBytes = await buildNoshaFullExportZip({
      pages,
      pageDocuments,
      popupDocuments,
      databases,
      databaseProperties,
      databaseViews,
      databaseRelations,
      pageLinks,
      assets,
    });
    downloadBlob(new Blob([zipBytes], { type: "application/zip" }), "nosha-full-export.zip");
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={() => setImportExportOpen(false)}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[500px] rounded-[12px] bg-[var(--surface)] p-5 shadow-[var(--shadow-popover)] space-y-5 max-h-[88vh] overflow-y-auto text-[var(--text)]"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-[15px]">{t.importExport.importTitle}</h2>
          <button
            type="button"
            onClick={() => setImportExportOpen(false)}
            aria-label={t.common.close}
            className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <label
            aria-busy={busy || undefined}
            className="nosha-skeleton-btn flex flex-col items-center justify-center gap-2 rounded-[8px] border border-dashed border-[var(--border-strong)] bg-[var(--bg)] p-5 text-[13px] text-[var(--text-muted)] hover:border-[var(--accent)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
          >
            <FileUp className="h-5 w-5 text-[var(--text-muted)]" />
            <span>{t.importExport.chooseFile}</span>
            <input
              type="file"
              accept=".md,.markdown,.txt,.html,.htm,.pdf,.docx,.csv,.zip"
              className="hidden"
              disabled={busy}
              onChange={handleFileSelect}
            />
          </label>

          <textarea
            rows={4}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={t.importExport.pasteContent}
            className="w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] p-3 text-[13px] outline-none focus:border-[var(--accent)] placeholder:text-[var(--text-subtle)]"
          />
          <button
            type="button"
            disabled={!pasteText.trim() || busy}
            aria-busy={busy || undefined}
            onClick={handlePasteImport}
            className="nosha-skeleton-btn w-full h-[36px] rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-4 text-[13px] font-medium text-white disabled:opacity-50 cursor-pointer"
          >
            {t.importExport.importAsNewPage}
          </button>

          {report && (
            <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
              <div className="font-medium mb-1">{t.importExport.importReport}</div>
              {report.error ? (
                <div className="text-[var(--danger)]">{report.error}</div>
              ) : (
                <div className="text-[var(--text-muted)]">
                  {t.importExport.flattenedItems}:{" "}
                  {report.flattenedTags?.length ? report.flattenedTags.join(", ") : "0"}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="border-t border-[var(--border)] pt-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-[14px]">{t.importExport.exportTitle}</h3>
            {currentPageId && (
              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSubpages}
                  onChange={(e) => setIncludeSubpages(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>{t.importExport.includeSubpages}</span>
              </label>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[13px]">
            {currentPageId && (
              <>
                <button
                  type="button"
                  onClick={() => handleExportPage("md")}
                  className="flex items-center justify-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-3 h-[36px] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span>{t.importExport.exportMarkdown}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPage("html")}
                  className="flex items-center justify-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-3 h-[36px] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span>{t.importExport.exportHtml}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPage("pdf")}
                  className="flex items-center justify-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] px-3 h-[36px] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span>{t.importExport.exportPdf}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleFullExportZip}
              className="flex items-center justify-center gap-2 rounded-[6px] border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] px-3 h-[36px] font-medium cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t.importExport.exportFullZip}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
