import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";

export async function GET(_request, { params }) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const { pageId } = await params;
  const prisma = getPrisma();

  const page = await prisma.page.findFirst({
    where: { id: pageId, ownerId: user.id },
    select: { id: true },
  });
  if (!page) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const versions = await prisma.pageVersion.findMany({
    where: { pageId, ownerId: user.id },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json(
    { versions },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
