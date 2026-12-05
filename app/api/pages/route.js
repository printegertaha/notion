import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";

export async function GET(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const includeTrashed = searchParams.get("trashed") === "1";

  const prisma = getPrisma();
  const pages = await prisma.page.findMany({
    where: {
      ownerId: user.id,
      ...(includeTrashed ? {} : { deletedAt: null }),
    },
    orderBy: { sortKey: "asc" },
  });

  return NextResponse.json(
    { pages },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
