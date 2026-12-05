"use client";

import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { normalizeSearchText } from "@/lib/search/normalize.js";
import { extractPlainTextFromDoc } from "@/lib/sync/mergeDocuments.js";

/**
 * Ctrl + F in-page search across ALL blocks, collapsed toggles, AND attached Popups.
 */
export default function PageSearchBar({ pageId, editor }) {
  const { inPageSearchOpen, setInPageSearchOpen, user, t, openPopup } = useApp();
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState([]);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (!inPageSearchOpen || !query.trim() || !editor) {
      return;
    }

    const normQ = normalizeSearchText(query);
    if (!normQ) {
      return;
    }

    async function findMatches() {
      const found = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.isTextblock && normalizeSearchText(node.textContent).includes(normQ)) {
          // Resolve nearest block id
          let blockId = node.attrs?.id || null;
          if (!blockId) {
            const $pos = editor.state.doc.resolve(pos);
            for (let d = $pos.depth; d >= 1; d--) {
              if ($pos.node(d).attrs?.id) {
                blockId = $pos.node(d).attrs.id;
                break;
              }
            }
          }
          found.push({ kind: "block", pos, blockId, text: node.textContent });
        }
      });

      // Also search attached Explanation Popups
      const db = getLocalDb();
      if (db && user?.id && pageId) {
        const pops = await db.popupDocuments
          .where("[userId+sourceDocumentId]")
          .equals([user.id, pageId])
          .toArray();
        for (const pop of pops) {
          const text = `${pop.title || ""} ${extractPlainTextFromDoc(pop.contentJson)}`;
          if (normalizeSearchText(text).includes(normQ)) {
            found.push({ kind: "popup", popup: pop, blockId: pop.sourceBlockId });
          }
        }
      }

      setMatches(found);
      setActiveIdx(0);
    }

    void findMatches();
  }, [editor, inPageSearchOpen, pageId, query, user?.id]);

  if (!inPageSearchOpen) return null;

  const displayedMatches = query.trim() ? matches : [];

  function goToMatch(idx) {
    if (!displayedMatches.length || !editor) return;
    const wrapped = (idx + displayedMatches.length) % displayedMatches.length;
    setActiveIdx(wrapped);
    const m = displayedMatches[wrapped];

    if (m.kind === "popup") {
      openPopup({ ...m.popup, documentId: pageId });
      return;
    }

    // Auto-expand collapsed ancestor toggles
    const $pos = editor.state.doc.resolve(Math.min(m.pos + 1, editor.state.doc.content.size));
    let tr = editor.state.tr;
    let changed = false;
    for (let d = $pos.depth; d >= 1; d--) {
      const anc = $pos.node(d);
      if ((anc.type.name === "toggle" || anc.type.name === "toggleHeading") && !anc.attrs.isOpen) {
        tr = tr.setNodeMarkup($pos.before(d), undefined, { ...anc.attrs, isOpen: true });
        changed = true;
      }
    }
    if (changed) editor.view.dispatch(tr);

    requestAnimationFrame(() => {
      if (m.blockId) {
        const el = document.getElementById(`block-${m.blockId}`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  }

  return (
    <div className="no-print fixed top-12 end-4 z-50 h-[36px] flex items-center gap-1 rounded-[8px] bg-[var(--surface)] px-2.5 shadow-[var(--shadow-popover)] text-[13px] text-[var(--text)]">
      <input
        type="text"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            goToMatch(e.shiftKey ? activeIdx - 1 : activeIdx + 1);
          } else if (e.key === "Escape") {
            setInPageSearchOpen(false);
          }
        }}
        placeholder={t.search.inPageSearchPlaceholder}
        className="w-44 sm:w-52 bg-transparent outline-none text-[13px] placeholder:text-[var(--text-subtle)]"
      />
      <span className="text-[11px] text-[var(--text-subtle)] tabular-nums px-1">
        {displayedMatches.length ? `${activeIdx + 1}/${displayedMatches.length}` : `0 ${t.search.matches}`}
      </span>
      <button
        type="button"
        onClick={() => goToMatch(activeIdx - 1)}
        title={t.search.prev}
        className="h-6 w-6 flex items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <ChevronUp className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => goToMatch(activeIdx + 1)}
        title={t.search.next}
        className="h-6 w-6 flex items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setInPageSearchOpen(false)}
        title={t.common.close}
        className="h-6 w-6 flex items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
