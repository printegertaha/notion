import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { sanitizeCommunityUser } from "@/lib/auth/phone.js";
import { decodeCursor, encodeCursor } from "@/lib/community/cache.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { createIssueSchema } from "@/lib/moderation/validators.js";
import { MAX_ISSUE_IMAGES } from "@/lib/moderation/constants.js";
import { attachDeviceCookieIfMissing } from "@/lib/moderation/device.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

const ISSUE_AUTHOR_SELECT = {
  id: true,
  name: true,
  username: true,
  image: true,
  accountPrivacy: true,
  role: true,
};

function serializeIssue(row, { viewerId = null, canModerate = false } = {}) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    resolutionNote: row.resolutionNote || null,
    resolvedAt: row.resolvedAt || null,
    resolvedBy: row.resolvedBy
      ? {
          id: row.resolvedBy.id,
          name: row.resolvedBy.name,
          username: row.resolvedBy.username,
          role: row.resolvedBy.role,
        }
      : null,
    commentsCount: row.commentsCount || 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    author: sanitizeCommunityUser(row.author),
    isOwner: Boolean(viewerId && viewerId === row.authorId),
    canModerate: Boolean(canModerate),
    images: (row.images || [])
      .slice()
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((img) => ({
        id: img.id,
        assetId: img.assetId,
        sortOrder: img.sortOrder,
        url: `/api/community/issues/${encodeURIComponent(row.id)}/asset/${encodeURIComponent(img.assetId)}`,
      })),
  };
}

/**
 * GET /api/community/issues?status=all|open|resolved&q=...&cursor=...&limit=15
 * Publicly readable list of site issues & screenshots (blocked only if viewer/device has FULL_MEDIA_BAN).
 */
export async function GET(request) {
  const { user, access, deviceInfo, errorResponse } = await enforceMediaAccess(
    request,
    { requireUser: false, action: "VIEW_MEDIA", fresh: false },
  );
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const statusRaw = (searchParams.get("status") || "all").toLowerCase();
  const q = (searchParams.get("q") || "").trim().slice(0, 120);
  const limit = Math.min(30, Math.max(5, Number(searchParams.get("limit") || 15) || 15));
  const cursor = decodeCursor(searchParams.get("cursor"));

  const whereParts = [];
  if (statusRaw === "open") {
    whereParts.push({ status: "OPEN" });
  } else if (statusRaw === "resolved") {
    whereParts.push({ status: "RESOLVED" });
  }

  if (q) {
    whereParts.push({
      OR: [
        { title: { contains: q, mode: "insensitive" } },
        { description: { contains: q, mode: "insensitive" } },
        { author: { name: { contains: q, mode: "insensitive" } } },
        { author: { username: { contains: q.replace(/^@+/, ""), mode: "insensitive" } } },
      ],
    });
  }

  if (cursor?.id && cursor?.createdAt) {
    whereParts.push({
      OR: [
        { createdAt: { lt: new Date(cursor.createdAt) } },
        { createdAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
      ],
    });
  }

  const prisma = getPrisma();
  const where = whereParts.length > 0 ? { AND: whereParts } : {};

  const [rows, openCount, resolvedCount] = await Promise.all([
    prisma.issueReport.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: {
        author: { select: ISSUE_AUTHOR_SELECT },
        resolvedBy: { select: { id: true, name: true, username: true, role: true } },
        images: { orderBy: { sortOrder: "asc" } },
      },
    }),
    prisma.issueReport.count({ where: { status: "OPEN" } }),
    prisma.issueReport.count({ where: { status: "RESOLVED" } }),
  ]);

  const hasMore = rows.length > limit;
  const sliced = hasMore ? rows.slice(0, limit) : rows;
  const last = sliced[sliced.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({ id: last.id, createdAt: last.createdAt.toISOString() })
      : null;

  const items = sliced.map((row) =>
    serializeIssue(row, {
      viewerId: user?.id || null,
      canModerate: Boolean(access?.canModerate),
    }),
  );

  const res = NextResponse.json(
    {
      items,
      nextCursor,
      counts: {
        all: openCount + resolvedCount,
        open: openCount,
        resolved: resolvedCount,
      },
    },
    { headers: NO_STORE_HEADERS },
  );

  attachDeviceCookieIfMissing(res, deviceInfo);
  return res;
}

/**
 * POST /api/community/issues
 * Creates a new site issue report with optional screenshots (max 5 ready images owned by author).
 * Blocked if user has FULL_MEDIA_BAN, MEDIA_READ_ONLY, ISSUE_BAN, or banned device.
 */
export async function POST(request) {
  const { user, access, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "CREATE_ISSUE",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `issue-create:${user.id}:${getClientIp(request)}`,
    maxRequests: 10,
    windowSeconds: 600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = createIssueSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const uniqueAssetIds = Array.from(new Set(parsed.data.assetIds || [])).slice(
    0,
    MAX_ISSUE_IMAGES,
  );

  const prisma = getPrisma();

  if (uniqueAssetIds.length > 0) {
    const ownedAssets = await prisma.asset.findMany({
      where: {
        id: { in: uniqueAssetIds },
        ownerId: user.id,
        status: "ready",
      },
      select: { id: true, mimeType: true },
    });

    const validImageIds = new Set(
      ownedAssets
        .filter((a) => String(a.mimeType || "").toLowerCase().startsWith("image/"))
        .map((a) => a.id),
    );

    if (validImageIds.size !== uniqueAssetIds.length) {
      return NextResponse.json(
        { error: "INVALID_ISSUE_IMAGES" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
  }

  const created = await prisma.issueReport.create({
    data: {
      authorId: user.id,
      title: parsed.data.title,
      description: parsed.data.description,
      status: "OPEN",
      images:
        uniqueAssetIds.length > 0
          ? {
              create: uniqueAssetIds.map((assetId, idx) => ({
                assetId,
                sortOrder: idx,
              })),
            }
          : undefined,
    },
    include: {
      author: { select: ISSUE_AUTHOR_SELECT },
      resolvedBy: { select: { id: true, name: true, username: true, role: true } },
      images: { orderBy: { sortOrder: "asc" } },
    },
  });

  return NextResponse.json(
    {
      issue: serializeIssue(created, {
        viewerId: user.id,
        canModerate: Boolean(access?.canModerate),
      }),
    },
    { status: 201, headers: NO_STORE_HEADERS },
  );
}
