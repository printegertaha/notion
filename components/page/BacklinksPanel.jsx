"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, FileText } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import PageIcon from "@/components/common/PageIcon.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";

export default function BacklinksPanel({ pageId }) {
  const { user, t } = useApp();
  const [backlinks, setBacklinks] = useState([]);

  useEffect(() => {
    if (!user?.id || !pageId) return;
    let active = true;

    async function load() {
      const db = getLocalDb();
      if (!db) return;
      const [links, pages] = await Promise.all([
        db.pageLinks.where("targetPageId").equals(pageId).toArray(),
        db.pages.where("userId").equals(user.id).toArray(),
      ]);
      const pMap = new Map(
        pages.filter((p) => !p.deletedAt).map((p) => [p.id, p]),
      );
      const uniqueSources = [];
      const seen = new Set();
      for (const l of links) {
        if (
          l.userId === user.id &&
          pMap.has(l.sourcePageId) &&
          !seen.has(l.sourcePageId)
        ) {
          seen.add(l.sourcePageId);
          uniqueSources.push(pMap.get(l.sourcePageId));
        }
      }
      if (active) setBacklinks(uniqueSources);
    }

    load();
    const unsub = syncEngine.subscribe(() => load());
    return () => {
      active = false;
      unsub();
    };
  }, [pageId, user?.id]);

  if (backlinks.length === 0) return null;

  return (
    <div className="pt-6 mt-6 border-t border-[var(--border)] space-y-1.5 text-xs">
      <div className="font-medium text-[var(--text-subtle)]">
        {t.page.backlinks} ({backlinks.length})
      </div>
      <div className="flex flex-wrap gap-1">
        {backlinks.map((src) => (
          <Link
            key={src.id}
            href={`/page/${src.id}`}
            className="inline-flex items-center gap-1.5 rounded-[5px] px-2 py-1 text-[13px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-colors"
          >
            <PageIcon
              icon={src.icon}
              imgClassName="h-3.5 w-3.5 rounded-[3px]"
              emojiClassName="text-sm leading-none"
              fallback={<FileText className="h-3.5 w-3.5 text-[var(--text-subtle)]" />}
            />
            <span>{src.title || t.page.untitled}</span>
            <ArrowUpRight className="h-3 w-3 text-[var(--text-subtle)]" />
          </Link>
        ))}
      </div>
    </div>
  );
}
