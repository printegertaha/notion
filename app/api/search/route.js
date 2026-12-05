import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import {
  buildSnippet,
  matchesParsedQuery,
  parseSearchQuery,
  scoreMatch,
} from "@/lib/search/normalize.js";
import {
  collectAllowedPageIds,
  matchesDateFilter,
} from "@/lib/search/filters.js";

export async function GET(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `search:${user.id}:${getClientIp(request)}`,
    maxRequests: 120,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429 });
  }

  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q") || "";
  const titleOnly = searchParams.get("titleOnly") === "1";
  const inPageId = searchParams.get("inPageId") || "";
  const inPageIdsRaw = searchParams.get("inPageIds") || "";
  const sort = searchParams.get("sort") || "best";
  const dateField = searchParams.get("dateField") === "created" ? "created" : "edited";
  const dateFrom = searchParams.get("dateFrom") || "";
  const dateTo = searchParams.get("dateTo") || "";

  const selectedInPageIds = [
    ...inPageIdsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    ...(inPageId ? [inPageId] : []),
  ];

  const parsed = parseSearchQuery(q);
  const hasQuery = parsed.phrases.length > 0 || parsed.terms.length > 0;
  const hasFilters = selectedInPageIds.length > 0 || Boolean(dateFrom || dateTo);
  if (!hasQuery && !hasFilters) {
    return NextResponse.json({ results: [] });
  }

  const prisma = getPrisma();
  const ownerId = user.id;

  const [pages, docs, popups] = await Promise.all([
    prisma.page.findMany({
      where: { ownerId, deletedAt: null },
      select: {
        id: true,
        parentPageId: true,
        databaseId: true,
        title: true,
        icon: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    titleOnly
      ? []
      : prisma.pageDocument.findMany({
          where: { ownerId },
          select: { pageId: true, searchText: true, contentJson: true },
        }),
    titleOnly
      ? []
      : prisma.popupDocument.findMany({
          where: { ownerId },
          select: {
            id: true,
            sourceDocumentId: true,
            sourceBlockId: true,
            title: true,
            searchText: true,
          },
        }),
  ]);

  const pageMap = new Map(pages.map((p) => [p.id, p]));
  const docMap = new Map(docs.map((d) => [d.pageId, d]));
  const popupsByPage = new Map();
  for (const pop of popups) {
    if (!popupsByPage.has(pop.sourceDocumentId)) {
      popupsByPage.set(pop.sourceDocumentId, []);
    }
    popupsByPage.get(pop.sourceDocumentId).push(pop);
  }

  // Optional subtree filter (supports single or multiple selected pages/folders)
  const validSelectedIds = selectedInPageIds.filter((id) => pageMap.has(id));
  const allowedIds = collectAllowedPageIds(pages, validSelectedIds);

  const results = [];
  for (const page of pages) {
    if (allowedIds && !allowedIds.has(page.id)) continue;
    if (!matchesDateFilter(page, { dateField, dateFrom, dateTo })) continue;

    const docText = docMap.get(page.id)?.searchText || "";
    const pagePopups = popupsByPage.get(page.id) || [];
    const popupMatched = hasQuery
      ? pagePopups.find((pop) =>
          matchesParsedQuery(`${pop.title} ${pop.searchText}`, parsed),
        )
      : null;
    const combinedContent = [
      docText,
      ...pagePopups.map((p) => `${p.title} ${p.searchText}`),
    ]
      .filter(Boolean)
      .join(" ");

    if (hasQuery) {
      const titleHit = matchesParsedQuery(page.title || "", parsed);
      const contentHit = !titleOnly && matchesParsedQuery(combinedContent, parsed);
      if (!titleHit && !contentHit) continue;
    }

    // Build breadcrumb path
    const path = [];
    let cur = page.parentPageId;
    const guard = new Set([page.id]);
    while (cur && pageMap.has(cur) && !guard.has(cur)) {
      guard.add(cur);
      const p = pageMap.get(cur);
      path.unshift({ id: p.id, title: p.title });
      cur = p.parentPageId;
    }

    results.push({
      pageId: page.id,
      title: page.title,
      icon: page.icon,
      databaseId: page.databaseId,
      path,
      snippet: hasQuery
        ? popupMatched
          ? buildSnippet(`${popupMatched.title}: ${popupMatched.searchText}`, parsed)
          : buildSnippet(docText, parsed)
        : "",
      matchedPopupId: popupMatched?.id || null,
      matchedBlockId: popupMatched?.sourceBlockId || null,
      score: hasQuery
        ? scoreMatch({
            title: page.title,
            contentText: combinedContent,
            parsed,
            updatedAt: page.updatedAt,
          })
        : new Date(page.updatedAt).getTime(),
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
    });
  }

  results.sort((a, b) => {
    if (sort === "edited_desc") return new Date(b.updatedAt) - new Date(a.updatedAt);
    if (sort === "edited_asc") return new Date(a.updatedAt) - new Date(b.updatedAt);
    if (sort === "created_desc") return new Date(b.createdAt) - new Date(a.createdAt);
    if (sort === "created_asc") return new Date(a.createdAt) - new Date(b.createdAt);
    return b.score - a.score;
  });

  return NextResponse.json(
    { results: results.slice(0, 60) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
