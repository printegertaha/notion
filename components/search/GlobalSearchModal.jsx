"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Search,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import {
  buildSnippet,
  matchesParsedQuery,
  normalizeSearchText,
  parseSearchQuery,
  scoreMatch,
} from "@/lib/search/normalize.js";
import {
  buildCalendarGrid,
  collectAllowedPageIds,
  formatDateKey,
  getDatePresetRange,
  matchesDateFilter,
} from "@/lib/search/filters.js";
import { clampMenuPosition } from "@/lib/contextMenu/helpers.js";
import { extractPlainTextFromDoc } from "@/lib/sync/mergeDocuments.js";

const WEEKDAYS_EN = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const WEEKDAYS_AR = ["أحد", "إثن", "ثلا", "أرب", "خمي", "جمع", "سبت"];

function formatShortDateLabel(dateKey, lang) {
  if (!dateKey) return "";
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d);
  try {
    return new Intl.DateTimeFormat(
      lang === "ar" ? "ar-EG-u-nu-latn" : "en-US",
      { month: "short", day: "numeric" },
    ).format(dt);
  } catch {
    return dateKey;
  }
}

export default function GlobalSearchModal({ currentPageId = null }) {
  const router = useRouter();
  const { searchOpen, setSearchOpen, user, lang, t, openPopup } = useApp();

  const [query, setQuery] = useState("");
  const [titleOnly, setTitleOnly] = useState(false);
  const [sort, setSort] = useState("best");

  // Notion "In" filter state (supports selecting 1 or more pages/folders)
  const [selectedInPageIds, setSelectedInPageIds] = useState([]);
  const [inSearch, setInSearch] = useState("");

  // Notion Custom "Date" filter state
  const [dateField, setDateField] = useState("edited"); // "edited" | "created"
  const [datePreset, setDatePreset] = useState(""); // "" | "today" | "last7" | "last30"
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dateFieldMenuOpen, setDateFieldMenuOpen] = useState(false);
  const [calMonth, setCalMonth] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), monthIndex: now.getMonth() };
  });

  // Active filter popover: null | { kind: "in" | "date", x, y }
  const [activePopover, setActivePopover] = useState(null);

  const [allActivePages, setAllActivePages] = useState([]);
  const [recentPages, setRecentPages] = useState([]);
  const [results, setResults] = useState([]);

  const inBtnRef = useRef(null);
  const dateBtnRef = useRef(null);

  const todayKey = useMemo(() => formatDateKey(new Date()), []);
  const calendarCells = useMemo(
    () => buildCalendarGrid(calMonth.year, calMonth.monthIndex),
    [calMonth.monthIndex, calMonth.year],
  );

  const monthHeading = useMemo(() => {
    const dt = new Date(calMonth.year, calMonth.monthIndex, 1);
    try {
      return new Intl.DateTimeFormat(
        lang === "ar" ? "ar-EG-u-nu-latn" : "en-US",
        { month: "short", year: "numeric" },
      ).format(dt);
    } catch {
      return `${calMonth.year}-${calMonth.monthIndex + 1}`;
    }
  }, [calMonth.monthIndex, calMonth.year, lang]);

  // Load recent pages + all active pages for the "In" picker when modal opens
  useEffect(() => {
    if (!searchOpen || !user?.id) return;
    const db = getLocalDb();
    if (!db) return;

    Promise.all([
      db.recentPages.where("userId").equals(user.id).toArray(),
      db.pages.where("userId").equals(user.id).toArray(),
    ]).then(([recents, pages]) => {
      const active = pages.filter((p) => !p.deletedAt);
      const pMap = new Map(active.map((p) => [p.id, p]));
      const list = recents
        .sort((a, b) => b.visitedAt - a.visitedAt)
        .map((r) => pMap.get(r.pageId))
        .filter(Boolean)
        .slice(0, 8);
      setRecentPages(list);

      const standalone = active
        .filter((p) => !p.databaseId)
        .sort((a, b) => {
          if (currentPageId && a.id === currentPageId) return -1;
          if (currentPageId && b.id === currentPageId) return 1;
          return (
            new Date(b.updatedAt || 0).getTime() -
            new Date(a.updatedAt || 0).getTime()
          );
        });
      setAllActivePages(standalone);
    });
  }, [currentPageId, searchOpen, user?.id]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!searchOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        if (dateFieldMenuOpen) {
          e.preventDefault();
          e.stopPropagation();
          setDateFieldMenuOpen(false);
        } else if (activePopover) {
          e.preventDefault();
          e.stopPropagation();
          setActivePopover(null);
        } else {
          setSearchOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [activePopover, dateFieldMenuOpen, searchOpen, setSearchOpen]);

  const hasActiveFilters =
    selectedInPageIds.length > 0 || Boolean(dateFrom || dateTo);

  // Run local + server search whenever query or any filter changes
  useEffect(() => {
    if (!searchOpen || !user?.id) return;
    const trimmed = query.trim();
    if (!trimmed && !hasActiveFilters) {
      return;
    }

    let cancelled = false;
    const parsed = parseSearchQuery(trimmed);
    const hasQuery = parsed.phrases.length > 0 || parsed.terms.length > 0;

    async function runLocalThenServer() {
      const db = getLocalDb();
      if (db) {
        const [pages, docs, popups] = await Promise.all([
          db.pages.where("userId").equals(user.id).toArray(),
          titleOnly || !hasQuery
            ? []
            : db.pageDocuments.where("userId").equals(user.id).toArray(),
          titleOnly || !hasQuery
            ? []
            : db.popupDocuments.where("userId").equals(user.id).toArray(),
        ]);

        const active = pages.filter((p) => !p.deletedAt);
        const allowedIds = collectAllowedPageIds(active, selectedInPageIds);
        const docMap = new Map(docs.map((d) => [d.pageId, d]));
        const pMap = new Map(active.map((p) => [p.id, p]));

        const localHits = [];
        for (const page of active) {
          if (allowedIds && !allowedIds.has(page.id)) continue;
          if (!matchesDateFilter(page, { dateField, dateFrom, dateTo })) continue;

          const docText = hasQuery
            ? docMap.get(page.id)?.searchText ||
              extractPlainTextFromDoc(docMap.get(page.id)?.contentJson)
            : "";
          const pagePopups = hasQuery
            ? popups.filter((pop) => pop.sourceDocumentId === page.id)
            : [];
          const popupHit = hasQuery
            ? pagePopups.find((pop) =>
                matchesParsedQuery(
                  `${pop.title || ""} ${pop.searchText || extractPlainTextFromDoc(pop.contentJson)}`,
                  parsed,
                ),
              )
            : null;
          const combined = hasQuery
            ? [
                docText,
                ...pagePopups.map(
                  (p) =>
                    `${p.title || ""} ${p.searchText || extractPlainTextFromDoc(p.contentJson)}`,
                ),
              ].join(" ")
            : "";

          const matchesText =
            !hasQuery ||
            matchesParsedQuery(page.title || "", parsed) ||
            (!titleOnly && matchesParsedQuery(combined, parsed));

          if (matchesText) {
            const path = [];
            let cur = page.parentPageId;
            const guard = new Set([page.id]);
            while (cur && pMap.has(cur) && !guard.has(cur)) {
              guard.add(cur);
              path.unshift({ id: cur, title: pMap.get(cur).title });
              cur = pMap.get(cur).parentPageId;
            }
            localHits.push({
              pageId: page.id,
              title: page.title,
              icon: page.icon,
              path,
              snippet: hasQuery
                ? popupHit
                  ? buildSnippet(
                      `${popupHit.title}: ${popupHit.searchText || extractPlainTextFromDoc(popupHit.contentJson)}`,
                      parsed,
                    )
                  : buildSnippet(docText, parsed)
                : "",
              matchedPopup: popupHit || null,
              matchedBlockId: popupHit?.sourceBlockId || null,
              score: hasQuery
                ? scoreMatch({
                    title: page.title,
                    contentText: combined,
                    parsed,
                    updatedAt: page.updatedAt,
                  })
                : new Date(page.updatedAt || 0).getTime(),
              createdAt: page.createdAt,
              updatedAt: page.updatedAt,
            });
          }
        }

        localHits.sort((a, b) => {
          if (sort === "edited_desc")
            return new Date(b.updatedAt) - new Date(a.updatedAt);
          if (sort === "edited_asc")
            return new Date(a.updatedAt) - new Date(b.updatedAt);
          if (sort === "created_desc")
            return new Date(b.createdAt) - new Date(a.createdAt);
          if (sort === "created_asc")
            return new Date(a.createdAt) - new Date(b.createdAt);
          return b.score - a.score;
        });

        if (!cancelled) setResults(localHits);
      }

      // Enrich with server search when online
      try {
        const params = new URLSearchParams({ q: trimmed, sort, dateField });
        if (titleOnly) params.set("titleOnly", "1");
        if (selectedInPageIds.length > 0) {
          params.set("inPageIds", selectedInPageIds.join(","));
        }
        if (dateFrom) params.set("dateFrom", dateFrom);
        if (dateTo) params.set("dateTo", dateTo);
        const res = await fetch(`/api/search?${params.toString()}`);
        if (res.ok && !cancelled) {
          const data = await res.json();
          if (Array.isArray(data.results) && data.results.length > 0) {
            setResults((prev) => (prev.length ? prev : data.results));
          }
        }
      } catch {
        // offline
      }
    }

    runLocalThenServer();
    return () => {
      cancelled = true;
    };
  }, [
    dateField,
    dateFrom,
    dateTo,
    hasActiveFilters,
    query,
    searchOpen,
    selectedInPageIds,
    sort,
    titleOnly,
    user?.id,
  ]);

  const pageMapById = useMemo(
    () => new Map(allActivePages.map((p) => [p.id, p])),
    [allActivePages],
  );

  const filteredInPages = useMemo(() => {
    const qNorm = normalizeSearchText(inSearch);
    if (!qNorm) return allActivePages;
    return allActivePages.filter((p) => {
      const titleNorm = normalizeSearchText(p.title || t.page.untitled);
      const parentTitle = p.parentPageId
        ? pageMapById.get(p.parentPageId)?.title || ""
        : "";
      const parentNorm = normalizeSearchText(parentTitle);
      return titleNorm.includes(qNorm) || parentNorm.includes(qNorm);
    });
  }, [allActivePages, inSearch, pageMapById, t.page.untitled]);

  const openPopoverFor = useCallback((kind, btnEl) => {
    setDateFieldMenuOpen(false);
    setActivePopover((prev) => {
      if (prev?.kind === kind) return null;
      const rect = btnEl?.getBoundingClientRect();
      if (!rect) return null;
      return {
        kind,
        x: rect.left,
        right: rect.right,
        y: rect.bottom + 6,
      };
    });
  }, []);

  const toggleInPageSelection = useCallback((pageId) => {
    setSelectedInPageIds((prev) =>
      prev.includes(pageId)
        ? prev.filter((id) => id !== pageId)
        : [...prev, pageId],
    );
  }, []);

  const applyPreset = useCallback((preset) => {
    const range = getDatePresetRange(preset);
    setDatePreset(preset);
    setDateFrom(range.from);
    setDateTo(range.to);
    const now = new Date();
    setCalMonth({ year: now.getFullYear(), monthIndex: now.getMonth() });
  }, []);

  const clearDateSelection = useCallback(() => {
    setDatePreset("");
    setDateFrom("");
    setDateTo("");
  }, []);

  const removeDateFilter = useCallback(() => {
    setDatePreset("");
    setDateFrom("");
    setDateTo("");
    setDateField("edited");
    setDateFieldMenuOpen(false);
    setActivePopover(null);
  }, []);

  const handleCalendarDayClick = useCallback(
    (cell) => {
      setDatePreset("");
      if (!cell.inCurrentMonth) {
        setCalMonth({ year: cell.year, monthIndex: cell.monthIndex });
      }
      if (!dateFrom || (dateFrom && dateTo && dateFrom !== dateTo)) {
        setDateFrom(cell.dateKey);
        setDateTo(cell.dateKey);
      } else if (cell.dateKey === dateFrom) {
        setDateFrom(cell.dateKey);
        setDateTo(cell.dateKey);
      } else if (cell.dateKey < dateFrom) {
        setDateFrom(cell.dateKey);
        setDateTo(dateFrom);
      } else {
        setDateTo(cell.dateKey);
      }
    },
    [dateFrom, dateTo],
  );

  const shiftCalendarMonth = useCallback((delta) => {
    setCalMonth((prev) => {
      const next = new Date(prev.year, prev.monthIndex + delta, 1);
      return { year: next.getFullYear(), monthIndex: next.getMonth() };
    });
  }, []);

  if (!searchOpen) return null;

  async function openResult(res) {
    setActivePopover(null);
    setSearchOpen(false);
    const hash = res.matchedBlockId ? `#block-${res.matchedBlockId}` : "";
    router.push(`/page/${res.pageId}${hash}`);

    if (res.matchedPopup) {
      openPopup({ ...res.matchedPopup, documentId: res.pageId });
    } else if (res.matchedPopupId && user?.id) {
      const db = getLocalDb();
      const pop = await db?.popupDocuments.get(res.matchedPopupId);
      if (pop) openPopup({ ...pop, documentId: res.pageId });
    }
  }

  // Pill labels
  const inPillLabel =
    selectedInPageIds.length === 0
      ? t.search.inFilter
      : selectedInPageIds.length === 1
        ? `${t.search.inFilter}: ${pageMapById.get(selectedInPageIds[0])?.title || t.page.untitled}`
        : `${t.search.inFilter}: ${selectedInPageIds.length} ${t.search.selectedPagesCount}`;

  let datePillLabel = t.search.dateFilter;
  if (datePreset === "today") datePillLabel = t.search.dateToday;
  else if (datePreset === "last7") datePillLabel = t.search.dateLast7;
  else if (datePreset === "last30") datePillLabel = t.search.dateLast30;
  else if (dateFrom && dateTo && dateFrom === dateTo) {
    datePillLabel = formatShortDateLabel(dateFrom, lang);
  } else if (dateFrom && dateTo) {
    datePillLabel = `${formatShortDateLabel(dateFrom, lang)} – ${formatShortDateLabel(dateTo, lang)}`;
  }

  const hasDateActive = Boolean(dateFrom || dateTo);
  const showingFilteredResults = Boolean(query.trim()) || hasActiveFilters;
  const visibleResults = showingFilteredResults ? results : [];
  const weekdays = lang === "ar" ? WEEKDAYS_AR : WEEKDAYS_EN;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={() => {
        if (activePopover) {
          setActivePopover(null);
          setDateFieldMenuOpen(false);
        } else {
          setSearchOpen(false);
        }
      }}
      className="fixed inset-0 z-[85] flex items-start justify-center bg-black/45 p-4 pt-16"
    >
      <div
        onClick={(e) => {
          e.stopPropagation();
          if (activePopover) {
            setActivePopover(null);
            setDateFieldMenuOpen(false);
          }
        }}
        className="w-full max-w-[660px] rounded-[12px] bg-[var(--surface)] shadow-[var(--shadow-popover)] overflow-hidden flex flex-col max-h-[78vh] text-[var(--text)]"
      >
        {/* Top Search Input */}
        <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.search.globalPlaceholder}
            className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--text-subtle)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t.search.dateClear}
              className="p-1 rounded-[5px] text-[var(--text-subtle)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setActivePopover(null);
              setSearchOpen(false);
            }}
            aria-label={t.common.close}
            className="p-1 rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Notion-style Filter Pills Row */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-4 py-2 text-xs bg-[var(--sidebar-bg)]">
          {/* "In" / "في" Page & Folder Scope Filter Pill */}
          <button
            ref={inBtnRef}
            type="button"
            aria-expanded={activePopover?.kind === "in"}
            onClick={(e) => {
              e.stopPropagation();
              setInSearch("");
              openPopoverFor("in", e.currentTarget);
            }}
            className={`h-[28px] max-w-[200px] inline-flex items-center gap-1.5 rounded-full border px-2.5 text-[12px] transition-colors cursor-pointer ${
              selectedInPageIds.length > 0 || activePopover?.kind === "in"
                ? "border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                : "border-[var(--border)] bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-muted)]"
            }`}
          >
            <FileText className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{inPillLabel}</span>
            <ChevronDown
              className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                activePopover?.kind === "in" ? "rotate-180" : ""
              }`}
            />
          </button>

          {/* Custom "Date" / "التاريخ" Calendar Filter Pill */}
          <button
            ref={dateBtnRef}
            type="button"
            aria-expanded={activePopover?.kind === "date"}
            onClick={(e) => {
              e.stopPropagation();
              openPopoverFor("date", e.currentTarget);
            }}
            className={`h-[28px] max-w-[190px] inline-flex items-center gap-1.5 rounded-full border px-2.5 text-[12px] transition-colors cursor-pointer ${
              hasDateActive || activePopover?.kind === "date"
                ? "border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                : "border-[var(--border)] bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-muted)]"
            }`}
          >
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{datePillLabel}</span>
            <ChevronDown
              className={`h-3 w-3 shrink-0 transition-transform duration-150 ${
                activePopover?.kind === "date" ? "rotate-180" : ""
              }`}
            />
          </button>

          {/* Title-only Toggle Pill */}
          <button
            type="button"
            onClick={() => setTitleOnly((prev) => !prev)}
            className={`h-[28px] inline-flex items-center gap-1.5 rounded-full border px-2.5 text-[12px] transition-colors cursor-pointer ${
              titleOnly
                ? "border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                : "border-[var(--border)] bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-muted)]"
            }`}
          >
            <span>{t.search.titleOnly}</span>
          </button>

          {/* Sort Select */}
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="h-[28px] rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 ms-auto text-[12px] text-[var(--text-muted)] outline-none hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <option value="best">{t.search.sortBest}</option>
            <option value="edited_desc">{t.search.sortEditedDesc}</option>
            <option value="edited_asc">{t.search.sortEditedAsc}</option>
            <option value="created_desc">{t.search.sortCreatedDesc}</option>
            <option value="created_asc">{t.search.sortCreatedAsc}</option>
          </select>
        </div>

        {/* Results / Recent Pages */}
        <div className="overflow-y-auto p-2 space-y-0.5 flex-1">
          {!showingFilteredResults ? (
            <div className="p-1 space-y-0.5">
              <div className="text-[11px] font-medium text-[var(--text-subtle)] px-2.5 py-1 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                <span>{t.search.recentPages}</span>
              </div>
              {recentPages.length === 0 ? (
                <div className="p-3 text-xs text-[var(--text-muted)]">
                  {t.home.noRecent}
                </div>
              ) : (
                recentPages.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openResult({ pageId: p.id })}
                    className="w-full text-start rounded-[6px] px-2.5 py-2 hover:bg-[var(--surface-hover)] text-[14px] cursor-pointer flex items-center gap-2"
                  >
                    {p.icon?.value ? (
                      <span className="shrink-0">{p.icon.value}</span>
                    ) : (
                      <FileText className="h-4 w-4 text-[var(--text-subtle)] shrink-0" />
                    )}
                    <span className="truncate">
                      {p.title || t.page.untitled}
                    </span>
                  </button>
                ))
              )}
            </div>
          ) : visibleResults.length === 0 ? (
            <div className="p-6 text-center text-sm text-[var(--text-muted)]">
              {t.search.noResults}
            </div>
          ) : (
            visibleResults.map((r) => (
              <button
                key={r.pageId}
                type="button"
                onClick={() => openResult(r)}
                className="w-full text-start rounded-[6px] px-2.5 py-2 hover:bg-[var(--surface-hover)] space-y-0.5 cursor-pointer"
              >
                <div className="font-medium text-[14px] flex items-center gap-2">
                  {r.icon?.value ? (
                    <span className="shrink-0">{r.icon.value}</span>
                  ) : (
                    <FileText className="h-4 w-4 text-[var(--text-subtle)] shrink-0" />
                  )}
                  <span className="truncate">
                    {r.title || t.page.untitled}
                  </span>
                </div>
                {r.path?.length > 0 && (
                  <div className="text-[11px] text-[var(--text-subtle)] ps-6">
                    {r.path.map((x) => x.title || t.page.untitled).join(" / ")}
                  </div>
                )}
                {r.snippet && (
                  <div className="text-xs text-[var(--text-muted)] line-clamp-2 ps-6">
                    {r.snippet}
                  </div>
                )}
              </button>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-[var(--border)] px-4 py-2 text-[11px] text-[var(--text-subtle)] flex items-center justify-between bg-[var(--sidebar-bg)]">
          <span>Esc {t.common.close}</span>
          <span>Ctrl+K</span>
        </div>
      </div>

      {/* Portal 1: Notion "In" / "في" Searchable Pages & Folders Dropdown */}
      {activePopover?.kind === "in" &&
        typeof document !== "undefined" &&
        (() => {
          const menuWidth = Math.min(286, window.innerWidth - 20);
          const isRtl = document.documentElement.dir === "rtl";
          const desiredX = isRtl
            ? activePopover.right - menuWidth
            : activePopover.x;
          const pos = clampMenuPosition({
            x: desiredX,
            y: activePopover.y,
            menuWidth,
            menuHeight: 360,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            padding: 10,
          });
          return createPortal(
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                left: `${pos.left}px`,
                top: `${pos.top}px`,
                width: `${menuWidth}px`,
              }}
              className="fixed z-[155] rounded-[10px] bg-[var(--surface)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] text-[var(--text)] flex flex-col overflow-hidden"
            >
              {/* Search Pages Input with Notion blue focus ring */}
              <div className="p-2">
                <input
                  type="text"
                  autoFocus
                  value={inSearch}
                  onChange={(e) => setInSearch(e.target.value)}
                  placeholder={t.search.searchPagesPlaceholder}
                  className="w-full h-[34px] rounded-[7px] border border-[var(--accent)] ring-2 ring-[var(--accent)]/35 bg-[var(--bg)] px-2.5 text-[13px] text-[var(--text)] placeholder:text-[var(--text-subtle)] outline-none"
                />
              </div>

              {/* Scrollable Pages / Folders List */}
              <div className="max-h-[280px] overflow-y-auto px-1.5 pb-1.5 space-y-0.5">
                {filteredInPages.length === 0 ? (
                  <div className="px-2.5 py-4 text-center text-xs text-[var(--text-subtle)]">
                    {t.search.noPagesFound}
                  </div>
                ) : (
                  filteredInPages.map((p) => {
                    const isSelected = selectedInPageIds.includes(p.id);
                    const parentTitle = p.parentPageId
                      ? pageMapById.get(p.parentPageId)?.title || t.page.untitled
                      : "";
                    const isUntitled = !p.title?.trim();
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleInPageSelection(p.id)}
                        className={`w-full flex items-start gap-2 rounded-[6px] px-2 py-1.5 text-start transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-[var(--surface-active)]"
                            : "hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        {p.icon?.value ? (
                          <span className="text-[15px] leading-snug shrink-0 mt-0.5">
                            {p.icon.value}
                          </span>
                        ) : (
                          <FileText className="h-4 w-4 text-[var(--text-muted)] shrink-0 mt-0.5" />
                        )}
                        <div className="flex-1 min-w-0">
                          <div
                            className={`text-[13.5px] leading-snug truncate ${
                              isUntitled
                                ? "text-[var(--text-muted)]"
                                : "text-[var(--text)]"
                            }`}
                          >
                            {p.title || t.page.untitled}
                          </div>
                          {parentTitle && (
                            <div className="text-[11.5px] leading-tight text-[var(--text-subtle)] truncate mt-0.5">
                              {parentTitle}
                            </div>
                          )}
                        </div>
                        {isSelected && (
                          <Check className="h-3.5 w-3.5 text-[var(--accent)] shrink-0 mt-1" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              {/* Remove Filter Footer */}
              {selectedInPageIds.length > 0 && (
                <div className="border-t border-[var(--border)] p-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedInPageIds([]);
                      setActivePopover(null);
                    }}
                    className="w-full rounded-[6px] px-2.5 py-1.5 text-start text-[13.5px] text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
                  >
                    {t.search.dateRemove}
                  </button>
                </div>
              )}
            </div>,
            document.body,
          );
        })()}

      {/* Portal 2: Exact Notion Custom Calendar "Date" / "التاريخ" Popover */}
      {activePopover?.kind === "date" &&
        typeof document !== "undefined" &&
        (() => {
          const menuWidth = Math.min(276, window.innerWidth - 20);
          const isRtl = document.documentElement.dir === "rtl";
          const desiredX = isRtl
            ? activePopover.right - menuWidth
            : activePopover.x;
          const pos = clampMenuPosition({
            x: desiredX,
            y: activePopover.y,
            menuWidth,
            menuHeight: 430,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            padding: 10,
          });

          return createPortal(
            <div
              onClick={(e) => {
                e.stopPropagation();
                if (dateFieldMenuOpen) setDateFieldMenuOpen(false);
              }}
              style={{
                left: `${pos.left}px`,
                top: `${pos.top}px`,
                width: `${menuWidth}px`,
              }}
              className="fixed z-[155] rounded-[10px] bg-[var(--surface)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] text-[var(--text)] select-none overflow-hidden"
            >
              {/* Header: "Last edited ⌄" + "Clear" */}
              <div className="flex items-center justify-between px-3 pt-2.5 pb-1.5">
                <div className="relative">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDateFieldMenuOpen((o) => !o);
                    }}
                    className="inline-flex items-center gap-1 rounded-[5px] px-1 py-0.5 text-[13px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer transition-colors"
                  >
                    <span>
                      {dateField === "created"
                        ? t.search.dateFieldCreated
                        : t.search.dateFieldEdited}
                    </span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-150 ${
                        dateFieldMenuOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {dateFieldMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute top-full start-0 mt-1 z-20 w-[156px] rounded-[8px] bg-[var(--surface)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] p-1 text-[13px] space-y-0.5"
                    >
                      {[
                        { id: "edited", label: t.search.dateFieldEdited },
                        { id: "created", label: t.search.dateFieldCreated },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setDateField(opt.id);
                            setDateFieldMenuOpen(false);
                          }}
                          className="w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-start hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                          <span>{opt.label}</span>
                          {dateField === opt.id && (
                            <Check className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={clearDateSelection}
                  className="text-[13px] text-[var(--text-muted)] hover:text-[var(--text)] px-1 py-0.5 rounded-[5px] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
                >
                  {t.search.dateClear}
                </button>
              </div>

              {/* Quick Presets: Today / Last 7 days / Last 30 days */}
              <div className="px-1.5 pb-2 space-y-0.5">
                {[
                  { id: "today", label: t.search.dateToday },
                  { id: "last7", label: t.search.dateLast7 },
                  { id: "last30", label: t.search.dateLast30 },
                ].map((preset) => {
                  const active = datePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.id)}
                      className={`w-full flex items-center justify-between rounded-[6px] px-2.5 py-1.5 text-start text-[14px] transition-colors cursor-pointer ${
                        active
                          ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
                          : "text-[var(--text)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <span>{preset.label}</span>
                      {active && (
                        <Check className="h-3.5 w-3.5 text-[var(--accent)] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Custom Calendar Section */}
              <div className="border-t border-[var(--border)] px-3 pt-2.5 pb-2.5">
                {/* Month / Year & Prev / Next Arrows */}
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[14px] font-medium text-[var(--text)] px-1">
                    {monthHeading}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => shiftCalendarMonth(-1)}
                      aria-label={t.search.prev}
                      className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer transition-colors"
                    >
                      <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
                    </button>
                    <button
                      type="button"
                      onClick={() => shiftCalendarMonth(1)}
                      aria-label={t.search.next}
                      className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer transition-colors"
                    >
                      <ChevronRight className="h-4 w-4 rtl:rotate-180" />
                    </button>
                  </div>
                </div>

                {/* Weekday Headers */}
                <div className="grid grid-cols-7 text-center text-[11.5px] text-[var(--text-subtle)] mb-1">
                  {weekdays.map((wd) => (
                    <div key={wd} className="py-1 font-normal">
                      {wd}
                    </div>
                  ))}
                </div>

                {/* 42-Day Calendar Matrix */}
                <div className="grid grid-cols-7 gap-y-0.5 text-center text-[13px]">
                  {calendarCells.map((cell) => {
                    const isToday = cell.dateKey === todayKey;
                    const isStart = Boolean(dateFrom && cell.dateKey === dateFrom);
                    const isEnd = Boolean(dateTo && cell.dateKey === dateTo);
                    const isSelectedEdge = isStart || isEnd;
                    const isInRange = Boolean(
                      dateFrom &&
                        dateTo &&
                        cell.dateKey > dateFrom &&
                        cell.dateKey < dateTo,
                    );

                    return (
                      <div
                        key={cell.dateKey}
                        className={`h-[32px] flex items-center justify-center ${
                          isInRange ? "bg-[var(--accent-soft)]" : ""
                        } ${
                          isStart && dateTo && dateFrom !== dateTo
                            ? "bg-[var(--accent-soft)] rounded-s-[6px]"
                            : ""
                        } ${
                          isEnd && dateFrom && dateFrom !== dateTo
                            ? "bg-[var(--accent-soft)] rounded-e-[6px]"
                            : ""
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleCalendarDayClick(cell)}
                          className={`h-[28px] w-[28px] flex items-center justify-center text-[13px] transition-colors cursor-pointer ${
                            isSelectedEdge
                              ? "rounded-[6px] bg-[var(--accent)] text-white font-medium"
                              : isToday
                                ? "rounded-full bg-[#eb5757] text-white font-medium"
                                : cell.inCurrentMonth
                                  ? "rounded-[6px] text-[var(--text)] hover:bg-[var(--surface-hover)]"
                                  : "rounded-[6px] text-[var(--text-subtle)] hover:bg-[var(--surface-hover)]"
                          }`}
                        >
                          {cell.day}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Footer: Remove */}
              <div className="border-t border-[var(--border)] p-1.5">
                <button
                  type="button"
                  onClick={removeDateFilter}
                  className="w-full rounded-[6px] px-2.5 py-1.5 text-start text-[14px] text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
                >
                  {t.search.dateRemove}
                </button>
              </div>
            </div>,
            document.body,
          );
        })()}
    </div>
  );
}
