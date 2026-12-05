/**
 * Computes a lexicographic fractional sortKey between two sibling keys.
 */
export function generateSortKeyBetween(prevKey, nextKey) {
  if (!prevKey && !nextKey) return "000100";
  const a = prevKey ? parseInt(prevKey, 36) : 0;
  const b = nextKey ? parseInt(nextKey, 36) : a + 200;
  if (!Number.isNaN(a) && !Number.isNaN(b) && b - a > 1) {
    const mid = Math.floor((a + b) / 2);
    return mid.toString(36).padStart(6, "0");
  }
  return `${prevKey || "000100"}m`;
}

export function wouldCreatePageCycle(pages, pageId, candidateParentId) {
  if (!candidateParentId) return false;
  if (candidateParentId === pageId) return true;
  const byId = new Map(pages.map((p) => [p.id, p]));
  let curr = candidateParentId;
  const visited = new Set([pageId]);
  while (curr) {
    if (visited.has(curr)) return true;
    visited.add(curr);
    curr = byId.get(curr)?.parentPageId || null;
  }
  return false;
}

/**
 * Builds the sidebar Page Tree:
 * - Excludes deleted pages
 * - Excludes database record rows (databaseId != null) from root Page Tree (Argon #6)
 * - Includes Link to Page shortcuts under source pages without altering target parentPageId
 */
export function buildSidebarTree(pages, pageLinks = []) {
  const active = pages.filter((p) => !p.deletedAt && !p.databaseId);
  const byId = new Map(active.map((p) => [p.id, { ...p, children: [], linkShortcuts: [] }]));

  const linkMap = new Map();
  for (const link of pageLinks) {
    if (link.linkType === "link_to_page" && byId.has(link.sourcePageId)) {
      const target = active.find((p) => p.id === link.targetPageId);
      if (target) {
        if (!linkMap.has(link.sourcePageId)) linkMap.set(link.sourcePageId, []);
        const list = linkMap.get(link.sourcePageId);
        if (!list.some((x) => x.id === target.id)) {
          list.push(target);
        }
      }
    }
  }

  const roots = [];
  for (const node of byId.values()) {
    node.linkShortcuts = linkMap.get(node.id) || [];
    if (node.parentPageId && byId.has(node.parentPageId)) {
      byId.get(node.parentPageId).children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortNodes = (arr) => {
    arr.sort((a, b) => {
      const aPinned = Boolean(a.appearance?.pinned);
      const bPinned = Boolean(b.appearance?.pinned);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      if (aPinned && bPinned) {
        const aTime = Number(a.appearance?.pinnedAt) || 0;
        const bTime = Number(b.appearance?.pinnedAt) || 0;
        if (aTime !== bTime) return aTime - bTime;
      }
      return (a.sortKey || "").localeCompare(b.sortKey || "");
    });
    for (const item of arr) {
      if (item.children.length) sortNodes(item.children);
    }
  };
  sortNodes(roots);
  return roots;
}

export function getPageBreadcrumbs(pages, pageId, databases = []) {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const dbById = new Map(databases.map((d) => [d.id, d]));
  const trail = [];
  let curr = byId.get(pageId);
  const visited = new Set();

  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    trail.unshift({
      kind: "page",
      id: curr.id,
      title: curr.title,
      icon: curr.icon,
    });
    if (curr.databaseId && dbById.has(curr.databaseId)) {
      const db = dbById.get(curr.databaseId);
      trail.unshift({
        kind: "database",
        id: db.id,
        title: db.title,
        icon: db.icon,
      });
      curr = db.parentPageId ? byId.get(db.parentPageId) : null;
    } else {
      curr = curr.parentPageId ? byId.get(curr.parentPageId) : null;
    }
  }
  return trail;
}

export function collectSubtreeIds(pages, rootPageId) {
  const ids = [rootPageId];
  const queue = [rootPageId];
  while (queue.length) {
    const curr = queue.shift();
    for (const p of pages) {
      if (p.parentPageId === curr && !ids.includes(p.id)) {
        ids.push(p.id);
        queue.push(p.id);
      }
    }
  }
  return ids;
}

/**
 * Picks the most recently active remaining standalone page after a deletion.
 * Considers both visit history (recentPages.visitedAt) and page updatedAt/createdAt.
 * Returns null when no remaining active non-database pages exist (caller should route to "/").
 */
export function pickFallbackPageId(
  pages = [],
  recentPages = [],
  excludedPageIds = [],
) {
  const excluded = new Set(excludedPageIds);
  const visitMap = new Map();
  for (const r of recentPages) {
    if (r?.pageId && typeof r.visitedAt === "number") {
      const prev = visitMap.get(r.pageId) || 0;
      if (r.visitedAt > prev) visitMap.set(r.pageId, r.visitedAt);
    }
  }

  const candidates = pages.filter(
    (p) => p && !p.deletedAt && !p.databaseId && !excluded.has(p.id),
  );
  if (candidates.length === 0) return null;

  const parseTs = (val) => {
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string") {
      const parsed = Date.parse(val);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  };

  candidates.sort((a, b) => {
    const scoreA = Math.max(
      visitMap.get(a.id) || 0,
      parseTs(a.updatedAt),
      parseTs(a.createdAt),
    );
    const scoreB = Math.max(
      visitMap.get(b.id) || 0,
      parseTs(b.updatedAt),
      parseTs(b.createdAt),
    );
    if (scoreB !== scoreA) return scoreB - scoreA;
    const createdDiff = parseTs(b.createdAt) - parseTs(a.createdAt);
    if (createdDiff !== 0) return createdDiff;
    return String(b.id).localeCompare(String(a.id));
  });

  return candidates[0].id;
}

/**
 * Checks whether a given pathname currently displays any of the deleted page IDs.
 */
export function isRouteAffectedByDeletedPages(pathname, deletedPageIds = []) {
  if (!pathname || !Array.isArray(deletedPageIds) || deletedPageIds.length === 0) {
    return false;
  }
  const normalized = pathname.endsWith("/") && pathname.length > 1
    ? pathname.slice(0, -1)
    : pathname;
  return deletedPageIds.some((id) => normalized === `/page/${id}`);
}
