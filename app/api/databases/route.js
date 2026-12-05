import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";

export async function GET() {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const prisma = getPrisma();
  const databases = await prisma.database.findMany({
    where: { ownerId: user.id, deletedAt: null },
    include: {
      properties: { orderBy: { order: "asc" } },
      views: { orderBy: { order: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(
    { databases },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
