"use client";

import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";

export default function ConflictResolutionModal() {
  const { conflicts, refreshConflicts, user, t } = useApp();
  if (!conflicts.length || !user?.id) return null;

  const conflict = conflicts[0];

  async function resolve(strategy) {
    const db = getLocalDb();
    if (!db) return;

    let chosenDoc = conflict.serverDoc;
    if (strategy === "local") {
      chosenDoc = conflict.localDoc;
    } else if (strategy === "both") {
      const serverBlocks = Array.isArray(conflict.serverDoc?.content)
        ? conflict.serverDoc.content
        : [];
      const localBlocks = Array.isArray(conflict.localDoc?.content)
        ? conflict.localDoc.content
        : [];
      const conflictSet = new Set(conflict.conflictingBlockIds || []);
      const extraLocal = localBlocks
        .filter((b) => b?.attrs?.id && conflictSet.has(b.attrs.id))
        .map((b) => ({
          ...b,
          attrs: { ...(b.attrs || {}), id: crypto.randomUUID() },
        }));
      chosenDoc = {
        type: "doc",
        content: [...serverBlocks, ...extraLocal],
      };
    }

    const existing = await db.pageDocuments.get(conflict.entityId);
    await db.pageDocuments.put({
      id: existing?.id || conflict.entityId,
      pageId: conflict.entityId,
      userId: user.id,
      contentJson: chosenDoc,
      schemaVersion: existing?.schemaVersion ?? 1,
      serverVersion: conflict.serverVersion ?? existing?.serverVersion ?? 1,
      updatedAt: new Date().toISOString(),
    });

    await syncEngine.enqueueOp(user.id, {
      entityType: "page_document",
      entityId: conflict.entityId,
      opType: "upsert_document",
      baseVersion: conflict.serverVersion ?? 1,
      payload: {
        pageId: conflict.entityId,
        contentJson: chosenDoc,
        forceOverwrite: true,
      },
    });

    await db.conflicts.delete(conflict.id);
    await refreshConflicts(user.id);
    window.dispatchEvent(
      new CustomEvent("nosha:doc-resolved", {
        detail: { pageId: conflict.entityId, doc: chosenDoc },
      }),
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-4"
    >
      <div className="w-full max-w-[480px] rounded-[10px] bg-[var(--surface)] p-5 shadow-[var(--shadow-popover)] text-[var(--text)]">
        <h2 className="text-[16px] font-semibold mb-1.5">{t.conflict.title}</h2>
        <p className="text-[13px] text-[var(--text-muted)] mb-5 leading-relaxed">
          {t.conflict.description}
        </p>
        <div className="flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            onClick={() => resolve("local")}
            className="h-[36px] flex-1 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-3 text-[13px] font-medium text-white cursor-pointer"
          >
            {t.conflict.keepLocal}
          </button>
          <button
            type="button"
            onClick={() => resolve("server")}
            className="h-[36px] flex-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] hover:bg-[var(--surface-hover)] px-3 text-[13px] font-medium cursor-pointer"
          >
            {t.conflict.keepServer}
          </button>
          <button
            type="button"
            onClick={() => resolve("both")}
            className="h-[36px] flex-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] hover:bg-[var(--surface-hover)] px-3 text-[13px] font-medium cursor-pointer"
          >
            {t.conflict.mergeManually}
          </button>
        </div>
      </div>
    </div>
  );
}
