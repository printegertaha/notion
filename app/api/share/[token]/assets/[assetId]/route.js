import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session.js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import { loadShareBundle } from "@/lib/community/shareBundle.js";
import { canViewShareLink } from "@/lib/community/permissions.js";
import { getStorageBucket, getSupabaseAdmin } from "@/lib/storage/supabase.js";
import { isValidUuid } from "@/lib/storage/validation.js";

/**
 * GET /api/share/[token]/assets/[assetId]
 * Strictly scoped asset serving for active shared pages/blocks.
 * Verifies the requested assetId belongs to the share's extracted allow-list
 * (preventing cross-block or private-workspace asset leaks).
 */
export async function GET(request, context) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { token, assetId } = await context.params;
  if (!token || !isValidUuid(assetId)) {
    return NextResponse.json({ error: "INVALID_ASSET_REQUEST" }, { status: 400 });
  }

  const session = await getServerSession({ fresh: false }).catch(() => null);
  const viewerId = session?.user?.id || null;

  const prisma = getPrisma();
  const bundle = await loadShareBundle(prisma, token);
  if (!bundle) {
    return NextResponse.json({ error: "SHARE_NOT_FOUND" }, { status: 404 });
  }

  const check = canViewShareLink({
    shareLink: bundle.shareLink,
    page: bundle.shareLink.page,
    viewerId,
  });
  if (!check.allowed) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  if (!bundle.allowedAssetIds.includes(assetId)) {
    return NextResponse.json({ error: "ASSET_OUT_OF_SCOPE" }, { status: 403 });
  }

  const asset = await prisma.asset.findFirst({
    where: {
      id: assetId,
      ownerId: bundle.shareLink.ownerId,
      status: "ready",
    },
    select: {
      id: true,
      storagePath: true,
      originalName: true,
      mimeType: true,
      size: true,
    },
  });

  if (!asset) {
    return NextResponse.json({ error: "ASSET_NOT_FOUND" }, { status: 404 });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json({ error: "STORAGE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const download = searchParams.get("download") === "1";
  const formatJson = searchParams.get("format") === "json";

  const bucket = getStorageBucket();
  const expiresIn = 300;
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(asset.storagePath, expiresIn, {
      download: download ? asset.originalName || true : undefined,
    });

  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "SIGNED_URL_FAILED" }, { status: 500 });
  }

  if (formatJson) {
    return NextResponse.json(
      {
        signedUrl: data.signedUrl,
        expiresIn,
        mimeType: asset.mimeType,
        originalName: asset.originalName,
        size: asset.size,
      },
      { headers: { "Cache-Control": "private, max-age=180" } },
    );
  }

  return NextResponse.redirect(data.signedUrl, {
    status: 302,
    headers: { "Cache-Control": "private, max-age=180" },
  });
}
