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
    include: {
      document: true,
    },
  });

  if (!page) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const [popups, backlinks] = await Promise.all([
    prisma.popupDocument.findMany({
      where: { ownerId: user.id, sourceDocumentId: pageId },
    }),
    prisma.pageLink.findMany({
      where: { ownerId: user.id, targetPageId: pageId },
      include: {
        sourcePage: {
          select: { id: true, title: true, icon: true, deletedAt: true },
        },
      },
    }),
  ]);

  return NextResponse.json(
    {
      page,
      document: page.document,
      popups,
      backlinks: backlinks.filter((b) => b.sourcePage && !b.sourcePage.deletedAt),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
