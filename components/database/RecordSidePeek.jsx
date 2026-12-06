"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Maximize2, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { createEmptyDoc, updateLocalPageMeta } from "@/lib/local/actions.js";
import NoshaEditor from "@/components/editor/NoshaEditor.jsx";
import PropertyCellEditor from "@/components/database/PropertyCellEditor.jsx";
import AutoGrowTextarea from "@/components/common/AutoGrowTextarea.jsx";

export default function RecordSidePeek({
  recordId,
  properties,
  resolvedValues,
  allPages,
  allRelations,
  onUpdateTitle,
  onUpdateProp,
  onUpdateRelations,
  onRunButtonAction,
  onOpenFormulaEditor,
  onClose,
}) {
  const { user, t } = useApp();
  const [record, setRecord] = useState(null);
  const [doc, setDoc] = useState(null);

  useEffect(() => {
    if (!recordId) return;
    const db = getLocalDb();
    if (!db) return;
    Promise.all([db.pages.get(recordId), db.pageDocuments.get(recordId)]).then(
      ([p, d]) => {
        setRecord(p || null);
        setDoc(d?.contentJson || createEmptyDoc());
      },
    );
  }, [recordId]);

  if (!recordId || !record) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-[60] flex justify-end bg-black/30"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[600px] h-full bg-[var(--bg)] border-s border-[var(--border)] flex flex-col shadow-[var(--shadow-popover)] overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 h-[45px] border-b border-[var(--border)] bg-[var(--bg)]">
          <Link
            href={`/page/${record.id}`}
            className="inline-flex items-center gap-1.5 rounded-[5px] px-2 py-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>{t.database.openFullPage}</span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 sm:px-8 py-6 space-y-5">
          <AutoGrowTextarea
            value={record.title || ""}
            onChange={(e) => {
              const val = e.target.value;
              setRecord((r) => ({ ...r, title: val }));
              onUpdateTitle?.(record.id, val);
            }}
            onBlur={() =>
              updateLocalPageMeta(user?.id, record.id, { title: record.title }, { recordUndo: false })
            }
            placeholder={t.page.untitled}
            className="w-full text-[28px] font-bold leading-[1.2]"
            textareaClassName="placeholder:text-[var(--text-subtle)]"
          />

          <div className="space-y-2 text-sm">
            {properties
              .filter((p) => p.type !== "title")
              .map((prop) => (
                <div
                  key={prop.id}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center"
                >
                  <div className="text-xs font-medium text-[var(--text-muted)]">
                    {prop.name}
                  </div>
                  <div className="sm:col-span-2">
                    <PropertyCellEditor
                      record={record}
                      prop={prop}
                      value={resolvedValues?.[prop.id]}
                      userId={user?.id}
                      allPages={allPages}
                      allRelations={allRelations}
                      onUpdateTitle={onUpdateTitle}
                      onUpdateProp={onUpdateProp}
                      onUpdateRelations={onUpdateRelations}
                      onRunButtonAction={onRunButtonAction}
                      onOpenFormulaEditor={onOpenFormulaEditor}
                    />
                  </div>
                </div>
              ))}
          </div>

          <div className="pt-2 border-t border-[var(--border)]">
            {doc && (
              <NoshaEditor documentId={record.id} initialDoc={doc} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
