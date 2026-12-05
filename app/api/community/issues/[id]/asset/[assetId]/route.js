import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { getStorageBucket, getSupabaseAdmin } from "@/lib/storage/supabase.js";
import { isValidUuid } from "@/lib/storage/validation.js";

/**
 * GET /api/community/issues/[id]/asset/[assetId]
 * Serves a short-lived signed URL for a screenshot attached to an IssueReport.
 * Accessible to any non-media-banned viewer so everyone can inspect reported site bugs.
 */
export async function GET(request, context) {
  const { errorResponse } = await enforceMediaAccess(request, {
    requireUser: false,
    action: "VIEW_MEDIA",
    fresh: false,
  });
  if (errorResponse) return errorResponse;

  const { id: issueId, assetId } = await context.params;
  if (!issueId || !isValidUuid(assetId)) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  const prisma = getPrisma();
  const link = await prisma.issueReportImage.findUnique({
    where: {
      issueId_assetId: { issueId, assetId },
    },
    include: {
      issue: { select: { authorId: true } },
    },
  });

  if (!link) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const asset = await prisma.asset.findFirst({
    where: { id: assetId, ownerId: link.issue.authorId, status: "ready" },
    select: { storagePath: true },
  });

  if (!asset) {
    return NextResponse.json({ error: "ASSET_NOT_FOUND" }, { status: 404 });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json({ error: "STORAGE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { data, error } = await supabase.storage
    .from(getStorageBucket())
    .createSignedUrl(asset.storagePath, 600);

  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "SIGNED_URL_FAILED" }, { status: 500 });
  }

  return NextResponse.redirect(data.signedUrl, {
    status: 302,
    headers: { "Cache-Control": "private, max-age=300" },
  });
}
