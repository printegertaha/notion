"use client";

import { useCallback, useEffect, useState } from "react";
import { History, RotateCcw, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import {
  createPageSnapshotVersion,
  restorePageFromVersion,
} from "@/lib/local/actions.js";
import { extractPlainTextFromDoc } from "@/lib/sync/mergeDocuments.js";
import {
  SkeletonBox,
  SkeletonRegion,
  SkeletonText,
  VersionHistorySkeleton,
} from "@/components/common/Skeleton.jsx";

function computeStructuredDiff(oldVersion, currentDoc, currentPage) {
  const oldBlocks = Array.isArray(oldVersion?.documentJson?.content)
    ? oldVersion.documentJson.content
    : [];
  const newBlocks = Array.isArray(currentDoc?.content) ? currentDoc.content : [];

  const oldMap = new Map(oldBlocks.map((b) => [b.attrs?.id, b]));
  const newMap = new Map(newBlocks.map((b) => [b.attrs?.id, b]));

  const added = [];
  const removed = [];
  const changed = [];
  const nonTextChanges = [];

  for (const b of newBlocks) {
    const id = b.attrs?.id;
    const prev = oldMap.get(id);
    if (!prev) {
      added.push(extractPlainTextFromDoc(b) || b.type);
    } else {
      const oldTxt = extractPlainTextFromDoc(prev);
      const newTxt = extractPlainTextFromDoc(b);
      if (oldTxt !== newTxt) {
        changed.push({ before: oldTxt, after: newTxt });
      }
      if (
        prev.type !== b.type ||
        JSON.stringify(prev.attrs) !== JSON.stringify(b.attrs)
      ) {
        nonTextChanges.push(`${prev.type} → ${b.type}`);
      }
    }
  }

  for (const b of oldBlocks) {
    if (!newMap.has(b.attrs?.id)) {
      removed.push(extractPlainTextFromDoc(b) || b.type);
    }
  }

  if (
    JSON.stringify(oldVersion?.propertiesJson || {}) !==
    JSON.stringify(currentPage?.propertiesJson || {})
  ) {
    nonTextChanges.push("Properties updated");
  }

  return { added, removed, changed, nonTextChanges };
}

export default function VersionHistoryDrawer({
  open,
  onClose,
  pageId,
  currentPage,
  currentDoc,
  onRestored,
}) {
  const { user, t } = useApp();
  const [versions, setVersions] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadVersions = useCallback(async () => {
    const uid = user?.id;
    if (!uid || !pageId) return;
    setLoading(true);
    try {
      const db = getLocalDb();
      let local = [];
      if (db) {
        local = await db.pageVersions.where("pageId").equals(pageId).toArray();
      }
      try {
        const res = await fetch(`/api/pages/${encodeURIComponent(pageId)}/versions`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.versions)) {
            const mergedMap = new Map(local.map((v) => [v.id, v]));
            for (const sv of data.versions) {
              mergedMap.set(sv.id, { ...sv, userId: uid });
              if (db) await db.pageVersions.put({ ...sv, userId: uid });
            }
            local = [...mergedMap.values()];
          }
        }
      } catch {
        // offline
      }
      local.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      setVersions(local);
      setSelected((prev) => prev || local[0] || null);
    } finally {
      setLoading(false);
    }
  }, [pageId, user]);

  useEffect(() => {
    if (!open) return;
    const tid = setTimeout(() => {
      void loadVersions();
    }, 0);
    return () => clearTimeout(tid);
  }, [open, loadVersions]);

  if (!open) return null;

  const diff = selected
    ? computeStructuredDiff(selected, currentDoc, currentPage)
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex justify-end bg-black/35"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[540px] h-full bg-[var(--bg)] border-s border-[var(--border)] flex flex-col shadow-[var(--shadow-popover)] text-[var(--text)]"
      >
        <div className="flex items-center justify-between px-4 h-[45px] border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-2 font-medium text-[14px]">
            <History className="h-4 w-4 text-[var(--text-muted)]" />
            <span>{t.history.title}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={async () => {
                await createPageSnapshotVersion(user.id, pageId, "manual");
                await loadVersions();
              }}
              className="rounded-[5px] border border-[var(--border-strong)] px-2 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              + Snapshot
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
              aria-label={t.common.close}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-1 sm:grid-cols-3">
          <div className="bg-[var(--sidebar-bg)] border-b sm:border-b-0 sm:border-e border-[var(--border)] overflow-y-auto p-2 space-y-0.5">
            {loading && versions.length === 0 ? (
              <VersionHistorySkeleton />
            ) : versions.length === 0 ? (
              <div className="p-4 text-xs text-[var(--text-subtle)] text-center">
                {t.history.empty}
              </div>
            ) : (
              versions.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelected(v)}
                  className={`w-full text-start rounded-[6px] px-2.5 py-2 text-xs cursor-pointer transition-colors ${
                    selected?.id === v.id
                      ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  }`}
                >
                  <div className="truncate">{v.title || t.page.untitled}</div>
                  <div className="text-[11px] text-[var(--text-subtle)] mt-0.5">
                    #{v.revisionNumber} · {new Date(v.createdAt).toLocaleString()}
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="sm:col-span-2 overflow-y-auto p-5 space-y-4">
            {loading && !selected ? (
              <SkeletonRegion local className="space-y-4">
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--border)]">
                  <div className="flex-1 space-y-1.5">
                    <SkeletonText className="text-[15px] font-semibold" width="60%" local />
                    <SkeletonText className="text-xs" width="40%" local />
                  </div>
                  <SkeletonBox className="h-8 w-28 rounded-[6px] shrink-0" local />
                </div>
                <SkeletonText
                  lines={4}
                  widths={["96%", "88%", "92%", "64%"]}
                  className="text-sm leading-relaxed"
                  local
                />
              </SkeletonRegion>
            ) : selected && (
              <>
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--border)]">
                  <div className="min-w-0">
                    <h3 className="font-semibold text-[15px] truncate">
                      {selected.title || t.page.untitled}
                    </h3>
                    <p className="text-xs text-[var(--text-subtle)] mt-0.5">
                      {new Date(selected.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await restorePageFromVersion(user.id, pageId, selected);
                      await loadVersions();
                      onRestored?.(selected);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-3 py-1.5 text-xs font-medium text-white cursor-pointer shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t.history.restoreVersion}</span>
                  </button>
                </div>

                {diff &&
                  (diff.added.length > 0 ||
                    diff.removed.length > 0 ||
                    diff.changed.length > 0 ||
                    diff.nonTextChanges.length > 0) && (
                    <div className="space-y-1.5 text-xs rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-3">
                      {diff.added.map((txt, i) => (
                        <div
                          key={`a-${i}`}
                          className="rounded-[4px] bg-emerald-500/12 px-2 py-1 text-emerald-700 dark:text-emerald-300"
                        >
                          + {t.history.added}: {txt}
                        </div>
                      ))}
                      {diff.removed.map((txt, i) => (
                        <div
                          key={`r-${i}`}
                          className="rounded-[4px] bg-[var(--danger-soft)] px-2 py-1 text-[var(--danger)]"
                        >
                          - {t.history.removed}: {txt}
                        </div>
                      ))}
                      {diff.changed.map((c, i) => (
                        <div
                          key={`c-${i}`}
                          className="rounded-[4px] bg-[var(--surface-muted)] px-2 py-1 space-y-0.5"
                        >
                          <div className="text-[var(--text-muted)]">{t.history.changed}:</div>
                          <div className="line-through text-[var(--danger)]">{c.before}</div>
                          <div className="text-emerald-600 dark:text-emerald-400">{c.after}</div>
                        </div>
                      ))}
                      {diff.nonTextChanges.length > 0 && (
                        <div className="text-[var(--text-muted)]">
                          {t.history.nonTextChanges}: {diff.nonTextChanges.join(", ")}
                        </div>
                      )}
                    </div>
                  )}

                <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 text-[14px] leading-relaxed whitespace-pre-wrap">
                  {extractPlainTextFromDoc(selected.documentJson) || "—"}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
