import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { buildNoshaFullExportZip } from "@/lib/importExport/exporters.js";

export async function GET(request) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `export:${user.id}:${getClientIp(request)}`,
    maxRequests: 15,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Cache-Control": "private, no-store" } },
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
    prisma.page.findMany({ where: { ownerId, deletedAt: null } }),
    prisma.pageDocument.findMany({ where: { ownerId } }),
    prisma.popupDocument.findMany({ where: { ownerId } }),
    prisma.database.findMany({ where: { ownerId, deletedAt: null } }),
    prisma.databaseProperty.findMany({ where: { ownerId } }),
    prisma.databaseView.findMany({ where: { ownerId } }),
    prisma.databaseRelationValue.findMany({ where: { ownerId } }),
    prisma.pageLink.findMany({ where: { ownerId } }),
    prisma.asset.findMany({ where: { ownerId } }),
  ]);

  const zipBytes = await buildNoshaFullExportZip({
    pages,
    pageDocuments,
    popupDocuments,
    databases,
    databaseProperties,
    databaseViews,
    databaseRelations,
    pageLinks,
    assets,
  });

  return new NextResponse(Buffer.from(zipBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="nosha-full-export.zip"',
      "Cache-Control": "private, no-store",
    },
  });
}
