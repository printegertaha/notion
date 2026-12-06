"use client";

import { useEffect, useMemo, useState } from "react";
import { Info, X, ChevronLeft } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import NoshaEditor from "@/components/editor/NoshaEditor.jsx";

/**
 * Interactive Read-Only `i` Popup Viewer for `/s/[token]`.
 * Lets visitors click any `i` popup attached to a block in the shared document
 * and drill into nested child popups without needing write access or Dexie.
 */
export default function ReadOnlyPopupsOverlay({
  popups = [],
  activeDocumentId = null,
  containerRef = null,
}) {
  const { lang } = useApp();
  const isAr = lang === "ar";
  const L = (ar, en) => (isAr ? ar : en);

  const [openStack, setOpenStack] = useState([]);
  const [indicators, setIndicators] = useState([]);

  const docPopups = useMemo(() => {
    if (!activeDocumentId) return [];
    return popups.filter(
      (p) => p.sourceDocumentId === activeDocumentId && !p.parentPopupDocumentId,
    );
  }, [activeDocumentId, popups]);

  const byBlock = useMemo(() => {
    const map = new Map();
    for (const p of docPopups) {
      if (!map.has(p.sourceBlockId)) map.set(p.sourceBlockId, []);
      map.get(p.sourceBlockId).push(p);
    }
    return map;
  }, [docPopups]);

  const childrenByParent = useMemo(() => {
    const map = new Map();
    for (const p of popups) {
      if (!p.parentPopupDocumentId) continue;
      if (!map.has(p.parentPopupDocumentId)) map.set(p.parentPopupDocumentId, []);
      map.get(p.parentPopupDocumentId).push(p);
    }
    return map;
  }, [popups]);

  useEffect(() => {
    const rootEl = containerRef?.current;
    if (!rootEl || byBlock.size === 0) {
      setIndicators([]);
      return undefined;
    }

    const measure = () => {
      const rootRect = rootEl.getBoundingClientRect();
      const next = [];
      for (const [blockId, pops] of byBlock.entries()) {
        const el = rootEl.querySelector(
          `[data-block-id="${String(blockId).replace(/["\\]/g, "\\$&")}"]`,
        );
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (!rect.width && !rect.height) continue;
        next.push({
          blockId,
          top: Math.max(0, rect.top - rootRect.top + 4),
          popups: pops,
        });
      }
      setIndicators(next);
    };

    const tid = setTimeout(measure, 120);
    const observer = new ResizeObserver(measure);
    observer.observe(rootEl);
    window.addEventListener("resize", measure);
    return () => {
      clearTimeout(tid);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [byBlock, containerRef]);

  const currentPopup = openStack[openStack.length - 1] || null;
  const childPopups = currentPopup ? childrenByParent.get(currentPopup.id) || [] : [];

  return (
    <>
      {indicators.map((ind) => (
        <button
          key={ind.blockId}
          type="button"
          onClick={() => setOpenStack([ind.popups[0]])}
          style={{ top: `${ind.top}px` }}
          title={ind.popups[0]?.title || L("عرض الشرح الإضافي", "View additional note")}
          aria-label={L("عرض الشرح الإضافي", "View additional note")}
          className="absolute -end-8 z-20 inline-flex h-6 w-6 items-center justify-center rounded-full border border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white transition cursor-pointer shadow-xs"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      ))}

      {/* Compact strip below document if any popups exist so mobile users can also browse them easily */}
      {docPopups.length > 0 && (
        <div className="mt-8 border-t border-[var(--border)] pt-4">
          <div className="text-xs font-medium text-[var(--text-muted)] mb-2 flex items-center gap-1.5">
            <Info className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>{L(`الشروحات والبطاقات التوضيحية (${docPopups.length})`, `Notes & explanations (${docPopups.length})`)}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {docPopups.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setOpenStack([p])}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-3 py-1.5 text-xs text-[var(--text)] transition cursor-pointer"
              >
                <Info className="h-3 w-3 text-[var(--accent)]" />
                <span>{p.title || L(`شرح إضافي #${idx + 1}`, `Note #${idx + 1}`)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {currentPopup && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setOpenStack([])}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            dir={isAr ? "rtl" : "ltr"}
            className="w-full max-w-2xl max-h-[80vh] rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border)]">
              <div className="flex items-center gap-2 min-w-0">
                {openStack.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setOpenStack((prev) => prev.slice(0, -1))}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <ChevronLeft className={`h-3.5 w-3.5 ${isAr ? "rotate-180" : ""}`} />
                    <span>{L("رجوع", "Back")}</span>
                  </button>
                )}
                <Info className="h-4 w-4 text-[var(--accent)] shrink-0" />
                <h3 className="text-sm font-semibold text-[var(--text)] truncate">
                  {currentPopup.title || L("شرح إضافي", "Additional note")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpenStack([])}
                aria-label={L("إغلاق", "Close")}
                className="h-7 w-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <NoshaEditor
                key={currentPopup.id}
                documentId={currentPopup.id}
                initialDoc={currentPopup.contentJson}
                isPopup
                readOnly
              />

              {childPopups.length > 0 && (
                <div className="mt-4 pt-3 border-t border-[var(--border)]">
                  <div className="text-xs text-[var(--text-muted)] mb-2">
                    {L(`شروحات متفرعة (${childPopups.length})`, `Nested notes (${childPopups.length})`)}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {childPopups.map((cp, i) => (
                      <button
                        key={cp.id}
                        type="button"
                        onClick={() => setOpenStack((prev) => [...prev, cp])}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-hover)] px-3 py-1 text-xs text-[var(--text)] cursor-pointer"
                      >
                        <Info className="h-3 w-3 text-[var(--accent)]" />
                        <span>{cp.title || L(`تفصيل #${i + 1}`, `Detail #${i + 1}`)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
