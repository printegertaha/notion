import { collectSubtreeIds } from "@/lib/pages/tree.js";

/**
 * Formats a Date into a local YYYY-MM-DD key without UTC timezone drift.
 */
export function formatDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Parses a YYYY-MM-DD key into local start-of-day epoch ms (00:00:00.000).
 */
export function parseLocalDateStartMs(dateKey) {
  if (!dateKey || typeof dateKey !== "string") return null;
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

/**
 * Parses a YYYY-MM-DD key into local end-of-day epoch ms (23:59:59.999).
 */
export function parseLocalDateEndMs(dateKey) {
  if (!dateKey || typeof dateKey !== "string") return null;
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
}

/**
 * Computes inclusive local YYYY-MM-DD ranges for Notion-style quick date presets.
 */
export function getDatePresetRange(preset, now = new Date()) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const to = formatDateKey(end);
  if (preset === "today") {
    return { from: to, to };
  }
  if (preset === "last7") {
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
    return { from: formatDateKey(start), to };
  }
  if (preset === "last30") {
    const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 29);
    return { from: formatDateKey(start), to };
  }
  return { from: "", to: "" };
}

/**
 * Builds a 42-cell (6x7) Sunday-first calendar grid matching Notion's Date filter picker.
 */
export function buildCalendarGrid(year, monthIndex) {
  const firstOfMonth = new Date(year, monthIndex, 1);
  const startOffset = firstOfMonth.getDay(); // 0 = Sunday .. 6 = Saturday
  const gridStart = new Date(year, monthIndex, 1 - startOffset);

  const cells = [];
  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + i,
    );
    cells.push({
      dateKey: formatDateKey(cellDate),
      day: cellDate.getDate(),
      year: cellDate.getFullYear(),
      monthIndex: cellDate.getMonth(),
      inCurrentMonth:
        cellDate.getFullYear() === year && cellDate.getMonth() === monthIndex,
    });
  }
  return cells;
}

/**
 * Evaluates whether a page matches the active Date filter (Last edited or Created).
 */
export function matchesDateFilter(
  page,
  { dateField = "edited", dateFrom = "", dateTo = "" } = {},
) {
  if (!dateFrom && !dateTo) return true;
  const raw = dateField === "created" ? page?.createdAt : page?.updatedAt;
  const ts = raw ? new Date(raw).getTime() : NaN;
  if (!Number.isFinite(ts)) return false;

  const fromMs = parseLocalDateStartMs(dateFrom);
  const toMs = parseLocalDateEndMs(dateTo);
  if (fromMs != null && ts < fromMs) return false;
  if (toMs != null && ts > toMs) return false;
  return true;
}

/**
 * Returns the union Set of all selected page IDs and their descendant subtrees,
 * or null if no scope pages are selected.
 */
export function collectAllowedPageIds(pages = [], selectedPageIds = []) {
  if (!Array.isArray(selectedPageIds) || selectedPageIds.length === 0) {
    return null;
  }
  const allowed = new Set();
  for (const id of selectedPageIds) {
    if (!id) continue;
    for (const subId of collectSubtreeIds(pages, id)) {
      allowed.add(subId);
    }
  }
  return allowed.size > 0 ? allowed : null;
}

/**
 * Filters and sorts trashed pages & databases.
 * Defaults to newest-deleted first (`sortBy: "newest"`).
 */
export function filterAndSortTrashItems(
  items = [],
  {
    query = "",
    sortBy = "newest",
    typeFilter = "all",
    dateFrom = "",
    dateTo = "",
    untitledPageLabel = "Untitled",
    untitledDbLabel = "Untitled",
    locale = "ar",
  } = {},
) {
  const q = query.trim().toLowerCase();
  const fromMs = parseLocalDateStartMs(dateFrom);
  const toMs = parseLocalDateEndMs(dateTo);

  const filtered = items.filter((item) => {
    if (!item || !item.deletedAt) return false;
    if (typeFilter !== "all" && item.kind !== typeFilter) return false;

    const fallbackTitle =
      item.kind === "database" ? untitledDbLabel : untitledPageLabel;
    const title = (item.title || fallbackTitle).toLowerCase();
    if (q && !title.includes(q)) return false;

    if (fromMs != null || toMs != null) {
      const ts = new Date(item.deletedAt).getTime();
      if (!Number.isFinite(ts)) return false;
      if (fromMs != null && ts < fromMs) return false;
      if (toMs != null && ts > toMs) return false;
    }

    return true;
  });

  const getTitle = (item) =>
    item.title ||
    (item.kind === "database" ? untitledDbLabel : untitledPageLabel);
  const getDeletedMs = (item) => {
    const ts = new Date(item.deletedAt).getTime();
    return Number.isFinite(ts) ? ts : 0;
  };

  return [...filtered].sort((a, b) => {
    if (sortBy === "oldest") {
      return getDeletedMs(a) - getDeletedMs(b);
    }
    if (sortBy === "az") {
      return getTitle(a).localeCompare(getTitle(b), locale, {
        sensitivity: "base",
      });
    }
    if (sortBy === "za") {
      return getTitle(b).localeCompare(getTitle(a), locale, {
        sensitivity: "base",
      });
    }
    // Default: "newest" (most recently deleted first)
    return getDeletedMs(b) - getDeletedMs(a);
  });
}
