"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  Calendar,
  Check,
  ChevronDown,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import AppShell from "@/components/shell/AppShell.jsx";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import {
  notifyLocalDataChanged,
  permanentDeleteLocalPage,
  restoreLocalPage,
} from "@/lib/local/actions.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  filterAndSortTrashItems,
  getDatePresetRange,
} from "@/lib/search/filters.js";

function TrashFilterDropdown({
  icon: Icon,
  value,
  options,
  onChange,
  ariaLabel,
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const activeOption = options.find((o) => o.value === value) || options[0];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={ariaLabel}
        aria-expanded={open}
        className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 h-[30px] text-xs transition-colors cursor-pointer ${
          open
            ? "border-[var(--accent)] bg-[var(--surface-active)] text-[var(--text)]"
            : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-hover)]"
        }`}
      >
        <Icon className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
        <span>{activeOption?.label}</span>
        <ChevronDown
          className={`h-3 w-3 text-[var(--text-subtle)] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute start-0 top-full mt-1 z-40 min-w-[175px] rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-1 shadow-[var(--shadow-popover)] space-y-0.5"
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-start text-xs transition-colors cursor-pointer ${
                  selected
                    ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
                    : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                }`}
              >
                <span>{opt.label}</span>
                {selected && (
                  <Check className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function TrashView() {
  const { user, lang, t } = useApp();
  const [trashedPages, setTrashedPages] = useState([]);
  const [trashedDbs, setTrashedDbs] = useState([]);
  const [filterText, setFilterText] = useState("");
  const [sortBy, setSortBy] = useState("newest"); // newest | oldest | az | za
  const [typeFilter, setTypeFilter] = useState("all"); // all | page | database
  const [datePreset, setDatePreset] = useState("all"); // all | today | last7 | last30 | custom
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmItem, setConfirmItem] = useState(null);
  const [selectedKeys, setSelectedKeys] = useState([]);

  const loadTrash = useCallback(async () => {
    const uid = user?.id;
    if (!uid) return;
    const db = getLocalDb();
    if (!db) return;
    const [pages, dbs] = await Promise.all([
      db.pages.where("userId").equals(uid).toArray(),
      db.databases.where("userId").equals(uid).toArray(),
    ]);
    setTrashedPages(pages.filter((p) => Boolean(p.deletedAt)));
    setTrashedDbs(dbs.filter((d) => Boolean(d.deletedAt)));
  }, [user]);

  useEffect(() => {
    const tid = setTimeout(() => {
      void loadTrash();
    }, 0);
    return () => clearTimeout(tid);
  }, [loadTrash]);

  async function handleRestorePage(pageId) {
    const res = await restoreLocalPage(user.id, pageId);
    if (res?.restoredToRoot) {
      setNotice(t.trash.orphanRestored);
    } else {
      setNotice("");
    }
    await loadTrash();
  }

  async function handleRestoreDatabase(dbId) {
    const db = getLocalDb();
    if (!db) return;
    const rec = await db.databases.get(dbId);
    if (rec) {
      await db.databases.put({ ...rec, deletedAt: null, trashGroupId: null });
      const dbPages = await db.pages.where("userId").equals(user.id).toArray();
      for (const p of dbPages.filter((x) => x.databaseId === dbId)) {
        await db.pages.put({ ...p, deletedAt: null, trashGroupId: null });
      }
      await syncEngine.enqueueOp(user.id, {
        entityType: "database",
        entityId: dbId,
        opType: "upsert_database",
        payload: { ...rec, deletedAt: null },
      });
      notifyLocalDataChanged();
    }
    await loadTrash();
  }

  async function deleteSingleItem(item) {
    if (item.kind === "page") {
      await permanentDeleteLocalPage(user.id, item.id);
    } else {
      const db = getLocalDb();
      if (db) {
        const dbPages = await db.pages.where("userId").equals(user.id).toArray();
        const ids = dbPages
          .filter((x) => x.databaseId === item.id)
          .map((x) => x.id);
        await db.pages.bulkDelete(ids);
        await db.databases.delete(item.id);
      }
      await fetch("/api/trash", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "database", id: item.id }),
      }).catch(() => {});
      notifyLocalDataChanged();
    }
  }

  async function handleConfirmPermanentDelete() {
    if (!confirmItem || !user?.id) return;
    if (confirmItem.mode === "bulk") {
      for (const item of confirmItem.items) {
        await deleteSingleItem(item);
      }
      setSelectedKeys([]);
    } else {
      await deleteSingleItem(confirmItem);
      const key = `${confirmItem.kind}:${confirmItem.id}`;
      setSelectedKeys((prev) => prev.filter((k) => k !== key));
    }
    setConfirmItem(null);
    await loadTrash();
  }

  function handleDatePresetChange(nextPreset) {
    setDatePreset(nextPreset);
    if (nextPreset === "all") {
      setDateFrom("");
      setDateTo("");
    } else if (nextPreset !== "custom") {
      const range = getDatePresetRange(nextPreset);
      setDateFrom(range.from);
      setDateTo(range.to);
    }
  }

  function handleClearFilters() {
    setFilterText("");
    setSortBy("newest");
    setTypeFilter("all");
    setDatePreset("all");
    setDateFrom("");
    setDateTo("");
  }

  const allItems = useMemo(
    () => [
      ...trashedPages.map((p) => ({ ...p, kind: "page" })),
      ...trashedDbs.map((d) => ({ ...d, kind: "database" })),
    ],
    [trashedDbs, trashedPages],
  );

  const visibleItems = useMemo(
    () =>
      filterAndSortTrashItems(allItems, {
        query: filterText,
        sortBy,
        typeFilter,
        dateFrom,
        dateTo,
        untitledPageLabel: t.page.untitled,
        untitledDbLabel: t.database.untitled,
        locale: lang === "ar" ? "ar" : "en",
      }),
    [
      allItems,
      dateFrom,
      dateTo,
      filterText,
      lang,
      sortBy,
      t.database.untitled,
      t.page.untitled,
      typeFilter,
    ],
  );

  const hasActiveFilters = Boolean(
    filterText.trim() ||
      sortBy !== "newest" ||
      typeFilter !== "all" ||
      datePreset !== "all" ||
      dateFrom ||
      dateTo,
  );

  const visibleKeySet = useMemo(
    () => new Set(visibleItems.map((item) => `${item.kind}:${item.id}`)),
    [visibleItems],
  );
  const activeSelectedKeys = useMemo(
    () => selectedKeys.filter((k) => visibleKeySet.has(k)),
    [selectedKeys, visibleKeySet],
  );
  const activeSelectedSet = useMemo(
    () => new Set(activeSelectedKeys),
    [activeSelectedKeys],
  );
  const selectedItems = useMemo(
    () => visibleItems.filter((item) => activeSelectedSet.has(`${item.kind}:${item.id}`)),
    [activeSelectedSet, visibleItems],
  );
  const allVisibleSelected =
    visibleItems.length > 0 && activeSelectedKeys.length === visibleItems.length;

  function toggleItemSelection(itemKey) {
    setSelectedKeys((prev) =>
      prev.includes(itemKey) ? prev.filter((k) => k !== itemKey) : [...prev, itemKey],
    );
  }

  function handleSelectAllToggle() {
    if (allVisibleSelected) {
      setSelectedKeys([]);
    } else {
      setSelectedKeys(visibleItems.map((item) => `${item.kind}:${item.id}`));
    }
  }

  return (
    <AppShell hideTopbar>
      <div className="mx-auto max-w-[740px] px-6 sm:px-10 pt-14 pb-16 space-y-5">
        <div className="space-y-1">
          <h1 className="text-[22px] font-semibold tracking-tight">
            {t.trash.title}
          </h1>
          <p className="text-[13px] text-[var(--text-muted)]">
            {t.trash.subtitle}
          </p>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 h-[36px]">
            <Search className="h-4 w-4 text-[var(--text-subtle)] shrink-0" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder={t.trash.searchPlaceholder}
              className="flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-subtle)]"
            />
            {filterText && (
              <button
                type="button"
                onClick={() => setFilterText("")}
                aria-label="Clear search"
                className="text-[var(--text-subtle)] hover:text-[var(--text)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Sort & Filter Controls */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <TrashFilterDropdown
              icon={ArrowUpDown}
              value={sortBy}
              onChange={setSortBy}
              ariaLabel="Sort trash"
              options={[
                { value: "newest", label: t.trash.sortNewest },
                { value: "oldest", label: t.trash.sortOldest },
                { value: "az", label: t.trash.sortAZ },
                { value: "za", label: t.trash.sortZA },
              ]}
            />

            <TrashFilterDropdown
              icon={Calendar}
              value={datePreset}
              onChange={handleDatePresetChange}
              ariaLabel="Filter trash by date"
              options={[
                { value: "all", label: t.trash.allDates },
                { value: "today", label: t.trash.today },
                { value: "last7", label: t.trash.last7 },
                { value: "last30", label: t.trash.last30 },
                { value: "custom", label: t.trash.customDate },
              ]}
            />

            {trashedDbs.length > 0 && (
              <div className="inline-flex items-center rounded-[6px] border border-[var(--border)] bg-[var(--surface)] p-0.5">
                {[
                  { key: "all", label: t.trash.allTypes },
                  { key: "page", label: t.trash.pagesOnly },
                  { key: "database", label: t.trash.databasesOnly },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setTypeFilter(opt.key)}
                    className={`rounded-[4px] px-2 py-0.5 transition-colors cursor-pointer ${
                      typeFilter === opt.key
                        ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
                        : "text-[var(--text-muted)] hover:text-[var(--text)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex items-center gap-1 rounded-[6px] px-2 h-[30px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                <span>{t.trash.clearFilters}</span>
              </button>
            )}
          </div>

          {datePreset === "custom" && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-[30px] rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <span>—</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-[30px] rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}
        </div>

        {notice && (
          <div className="rounded-[6px] border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3.5 py-2.5 text-[13px] text-[var(--text)]">
            {notice}
          </div>
        )}

        {activeSelectedKeys.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3 py-2 text-xs">
            <span className="font-medium text-[var(--text)]">
              {t.trash.selectedCount.replace("{count}", String(activeSelectedKeys.length))}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSelectAllToggle}
                className="rounded-[5px] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                {allVisibleSelected ? t.trash.deselectAll : t.trash.selectAll}
              </button>
              <button
                type="button"
                onClick={() =>
                  setConfirmItem({ mode: "bulk", items: selectedItems })
                }
                className="inline-flex items-center gap-1.5 rounded-[5px] bg-[var(--danger)] px-2.5 py-1 text-xs font-medium text-white hover:opacity-95 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>
                  {allVisibleSelected ? t.trash.deleteAll : t.trash.deleteSelected}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedKeys([])}
                aria-label={t.common.cancel}
                className="rounded-[5px] p-1 text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {visibleItems.length === 0 ? (
          <div className="py-12 text-center text-[14px] text-[var(--text-muted)]">
            {hasActiveFilters ? t.trash.noResults : t.trash.empty}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border)] border-t border-b border-[var(--border)]">
            {visibleItems.map((item) => {
              const isDb = item.kind === "database";
              const fallbackTitle = isDb ? t.database.untitled : t.page.untitled;
              const itemKey = `${item.kind}:${item.id}`;
              const isSelected = activeSelectedSet.has(itemKey);
              const showBox = isSelected || activeSelectedKeys.length > 0;
              return (
                <div
                  key={`${item.kind}-${item.id}`}
                  className={`group flex flex-wrap items-center justify-between gap-3 py-2.5 px-1.5 rounded-[5px] transition-colors ${
                    isSelected
                      ? "bg-[var(--accent-soft)]"
                      : "hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => toggleItemSelection(itemKey)}
                      aria-pressed={isSelected}
                      aria-label={item.title || fallbackTitle}
                      className={`h-4 w-4 shrink-0 flex items-center justify-center rounded-[4px] border transition-all cursor-pointer ${
                        isSelected
                          ? "border-[var(--accent)] bg-[var(--accent)] text-white opacity-100"
                          : showBox
                            ? "border-[var(--border-strong)] bg-[var(--surface)] opacity-100 hover:border-[var(--accent)]"
                            : "border-[var(--border-strong)] bg-[var(--surface)] opacity-100 md:opacity-0 md:group-hover:opacity-100 hover:border-[var(--accent)]"
                      }`}
                    >
                      {isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </button>
                    <span className="text-base">
                      {item.icon?.value || (isDb ? "🗂️" : "📄")}
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium text-[14px] truncate">
                        {item.title || fallbackTitle}
                      </div>
                      <div className="text-[11px] text-[var(--text-subtle)]">
                        {new Date(item.deletedAt).toLocaleString()}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        isDb
                          ? handleRestoreDatabase(item.id)
                          : handleRestorePage(item.id)
                      }
                      title={t.trash.restore}
                      className="inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-active)] cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>{t.trash.restore}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmItem({
                          kind: item.kind,
                          id: item.id,
                          title: item.title,
                        })
                      }
                      title={t.trash.deletePermanently}
                      className="inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t.trash.deletePermanently}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {confirmItem && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setConfirmItem(null)}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[400px] rounded-[10px] bg-[var(--surface)] p-5 shadow-[var(--shadow-popover)] space-y-4 text-[var(--text)]"
          >
            <h2 className="font-semibold text-[15px]">
              {confirmItem.mode === "bulk"
                ? t.trash.confirmDeleteMultiTitle.replace(
                    "{count}",
                    String(confirmItem.items.length),
                  )
                : t.trash.confirmDeleteTitle}
            </h2>
            <p className="text-[13px] text-[var(--text-muted)] leading-relaxed">
              {confirmItem.mode === "bulk"
                ? t.trash.confirmDeleteMultiBody
                : t.trash.confirmDeleteBody}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmItem(null)}
                className="h-[34px] rounded-[6px] border border-[var(--border-strong)] px-3.5 text-[13px] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                onClick={handleConfirmPermanentDelete}
                className="h-[34px] rounded-[6px] bg-[var(--danger)] px-3.5 text-[13px] font-medium text-white hover:opacity-95 cursor-pointer"
              >
                {t.trash.deletePermanently}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
