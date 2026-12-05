import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { syncBatchSchema } from "@/lib/sync/schemas.js";
import { applySyncOp } from "@/lib/sync/serverSyncOps.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  if (searchParams.get("ping") === "1") {
    return NextResponse.json(
      { ok: true, serverTime: Date.now() },
      { headers: NO_STORE_HEADERS },
    );
  }

  const rl = await checkRateLimit({
    key: `sync-get:${user.id}:${getClientIp(request)}`,
    maxRequests: 60,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const ownerId = user.id;

  const [
    pages,
    pageDocuments,
    popupDocuments,
    databases,
    databaseProperties,
    databaseViews,
    databaseRelations,
    pageLinks,
    assets,
  ] = await Promise.all([
    prisma.page.findMany({ where: { ownerId }, orderBy: { sortKey: "asc" } }),
    prisma.pageDocument.findMany({ where: { ownerId } }),
    prisma.popupDocument.findMany({ where: { ownerId } }),
    prisma.database.findMany({ where: { ownerId } }),
    prisma.databaseProperty.findMany({ where: { ownerId }, orderBy: { order: "asc" } }),
    prisma.databaseView.findMany({ where: { ownerId }, orderBy: { order: "asc" } }),
    prisma.databaseRelationValue.findMany({ where: { ownerId }, orderBy: { order: "asc" } }),
    prisma.pageLink.findMany({ where: { ownerId } }),
    prisma.asset.findMany({ where: { ownerId } }),
  ]);

  return NextResponse.json(
    {
      pages,
      pageDocuments,
      popupDocuments,
      databases,
      databaseProperties,
      databaseViews,
      databaseRelations,
      pageLinks,
      assets,
    },
    { headers: NO_STORE_HEADERS },
  );
}

export async function POST(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `sync-post:${user.id}:${getClientIp(request)}`,
    maxRequests: 120,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = syncBatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", details: parsed.error.flatten() },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const results = [];
  for (const op of parsed.data.ops) {
    const res = await applySyncOp(prisma, user.id, op);
    results.push(res);
  }

  return NextResponse.json({ ok: true, results }, { headers: NO_STORE_HEADERS });
}
