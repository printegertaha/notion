"use client";

import { use, useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import NoshaEditor from "@/components/editor/NoshaEditor.jsx";
import { PrintablePageSkeleton } from "@/components/common/Skeleton.jsx";

export default function PrintablePageView({ params }) {
  const { pageId } = use(params);
  const { user, t } = useApp();
  const [page, setPage] = useState(null);
  const [doc, setDoc] = useState(null);

  useEffect(() => {
    if (!user?.id || !pageId) return;
    const db = getLocalDb();
    if (!db) return;
    Promise.all([db.pages.get(pageId), db.pageDocuments.get(pageId)]).then(
      ([p, d]) => {
        setPage(p || null);
        setDoc(d?.contentJson || { type: "doc", content: [] });
      },
    );
  }, [pageId, user?.id]);

  if (!page || !doc) {
    return <PrintablePageSkeleton />;
  }

  return (
    <div className="print-container mx-auto max-w-3xl p-6 sm:p-10 space-y-6 bg-white text-black">
      <div className="no-print flex items-center justify-end gap-2 border-b pb-3">
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white cursor-pointer"
        >
          <Printer className="h-4 w-4" />
          <span>{t.importExport.exportPdf}</span>
        </button>
      </div>

      <h1
        dir={page.titleDirection || "rtl"}
        style={{ textAlign: page.titleAlignment || "right" }}
        className="text-3xl font-bold"
      >
        {page.title || t.page.untitled}
      </h1>

      <NoshaEditor documentId={page.id} initialDoc={doc} readOnly />
    </div>
  );
}
