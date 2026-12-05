import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { cleanupUnreferencedAssets } from "@/lib/sync/serverSyncOps.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

const trashActionSchema = z.object({
  kind: z.enum(["page", "database"]),
  id: z.string().min(1).max(128),
});

export async function GET() {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const prisma = getPrisma();
  const [pages, databases] = await Promise.all([
    prisma.page.findMany({
      where: { ownerId: user.id, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
    }),
    prisma.database.findMany({
      where: { ownerId: user.id, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
    }),
  ]);

  return NextResponse.json({ pages, databases }, { headers: NO_STORE_HEADERS });
}

export async function POST(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `trash:${user.id}:${getClientIp(request)}`,
    maxRequests: 60,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = trashActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const ownerId = user.id;

  if (parsed.data.kind === "database") {
    const dbRec = await prisma.database.findFirst({
      where: { id: parsed.data.id, ownerId },
    });
    if (!dbRec) {
      return NextResponse.json(
        { error: "NOT_FOUND" },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }

    await prisma.$transaction([
      prisma.database.update({
        where: { id: dbRec.id },
        data: { deletedAt: null, trashGroupId: null },
      }),
      prisma.page.updateMany({
        where: { ownerId, databaseId: dbRec.id },
        data: { deletedAt: null, trashGroupId: null },
      }),
    ]);
    return NextResponse.json(
      { ok: true, restoredToRoot: false },
      { headers: NO_STORE_HEADERS },
    );
  }

  const target = await prisma.page.findFirst({
    where: { id: parsed.data.id, ownerId },
  });
  if (!target) {
    return NextResponse.json(
      { error: "NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const allTrashed = await prisma.page.findMany({
    where: { ownerId, deletedAt: { not: null } },
    select: { id: true, parentPageId: true },
  });
  const subtreeIds = [target.id];
  const queue = [target.id];
  while (queue.length > 0) {
    const curr = queue.shift();
    for (const row of allTrashed) {
      if (row.parentPageId === curr && !subtreeIds.includes(row.id)) {
        subtreeIds.push(row.id);
        queue.push(row.id);
      }
    }
  }

  let restoredToRoot = false;
  let nextParentId = target.parentPageId;
  if (nextParentId) {
    const parentExists = await prisma.page.findFirst({
      where: { id: nextParentId, ownerId, deletedAt: null },
      select: { id: true },
    });
    if (!parentExists) {
      nextParentId = null;
      restoredToRoot = true;
    }
  }

  await prisma.$transaction([
    prisma.page.updateMany({
      where: { ownerId, id: { in: subtreeIds } },
      data: { deletedAt: null, trashGroupId: null },
    }),
    prisma.page.update({
      where: { id: target.id },
      data: { parentPageId: nextParentId },
    }),
  ]);

  return NextResponse.json(
    { ok: true, restoredToRoot, subtreeIds },
    { headers: NO_STORE_HEADERS },
  );
}

export async function DELETE(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `trash-del:${user.id}:${getClientIp(request)}`,
    maxRequests: 60,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = trashActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const ownerId = user.id;

  await prisma.$transaction(async (tx) => {
    if (parsed.data.kind === "database") {
      const dbPages = await tx.page.findMany({
        where: { ownerId, databaseId: parsed.data.id },
        select: { id: true },
      });
      const ids = dbPages.map((p) => p.id);
      const refs = await tx.assetReference.findMany({
        where: {
          ownerId,
          entityType: { in: ["page_document", "page_meta"] },
          entityId: { in: ids },
        },
        select: { assetId: true },
      });
      await tx.popupDocument.deleteMany({
        where: { ownerId, sourceDocumentId: { in: ids } },
      });
      await tx.assetReference.deleteMany({
        where: {
          ownerId,
          entityType: { in: ["page_document", "page_meta"] },
          entityId: { in: ids },
        },
      });
      await tx.page.deleteMany({
        where: { ownerId, id: { in: ids } },
      });
      await tx.database.deleteMany({
        where: { ownerId, id: parsed.data.id },
      });
      await cleanupUnreferencedAssets(
        tx,
        ownerId,
        [...new Set(refs.map((r) => r.assetId))],
      );
      return;
    }

    const allOwned = await tx.page.findMany({
      where: { ownerId },
      select: { id: true, parentPageId: true },
    });
    const subtreeIds = [parsed.data.id];
    const queue = [parsed.data.id];
    while (queue.length > 0) {
      const curr = queue.shift();
      for (const p of allOwned) {
        if (p.parentPageId === curr && !subtreeIds.includes(p.id)) {
          subtreeIds.push(p.id);
          queue.push(p.id);
        }
      }
    }

    const refs = await tx.assetReference.findMany({
      where: {
        ownerId,
        entityType: { in: ["page_document", "page_meta"] },
        entityId: { in: subtreeIds },
      },
      select: { assetId: true },
    });
    await tx.popupDocument.deleteMany({
      where: { ownerId, sourceDocumentId: { in: subtreeIds } },
    });
    await tx.assetReference.deleteMany({
      where: {
        ownerId,
        entityType: { in: ["page_document", "page_meta"] },
        entityId: { in: subtreeIds },
      },
    });
    await tx.page.deleteMany({
      where: { ownerId, id: { in: subtreeIds } },
    });
    await cleanupUnreferencedAssets(
      tx,
      ownerId,
      [...new Set(refs.map((r) => r.assetId))],
    );
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
