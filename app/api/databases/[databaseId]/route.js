import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";

export async function GET(_request, { params }) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const { databaseId } = await params;
  const prisma = getPrisma();

  const database = await prisma.database.findFirst({
    where: { id: databaseId, ownerId: user.id },
    include: {
      properties: { orderBy: { order: "asc" } },
      views: { orderBy: { order: "asc" } },
      records: {
        where: { ownerId: user.id, deletedAt: null },
        orderBy: { sortKey: "asc" },
      },
    },
  });

  if (!database) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const recordIds = database.records.map((r) => r.id);
  const relations = recordIds.length
    ? await prisma.databaseRelationValue.findMany({
        where: {
          ownerId: user.id,
          OR: [
            { sourcePageId: { in: recordIds } },
            { targetPageId: { in: recordIds } },
          ],
        },
        orderBy: { order: "asc" },
      })
    : [];

  return NextResponse.json(
    { database, relations },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
