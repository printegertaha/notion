import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session.js";
import { getPrisma } from "@/lib/db/prisma.js";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit.js";
import { isPathOwnedByUser, isValidUuid } from "@/lib/storage/validation.js";
import { getStorageBucket, getSupabaseAdmin } from "@/lib/storage/supabase.js";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(request, { params }) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const rl = await checkRateLimit({
    key: `asset-url:${user.id}:${getClientIp(request)}`,
    maxRequests: 240,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: NO_STORE_HEADERS },
    );
  }

  const { assetId } = await params;
  if (!isValidUuid(assetId)) {
    return NextResponse.json(
      { error: "NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const prisma = getPrisma();
  const asset = await prisma.asset.findFirst({
    where: { id: assetId, ownerId: user.id, status: "ready" },
  });
  if (!asset || !isPathOwnedByUser(asset.storagePath, user.id, asset.id)) {
    return NextResponse.json(
      { error: "NOT_FOUND" },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return NextResponse.json(
      { error: "SUPABASE_STORAGE_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const { searchParams } = new URL(request.url);
  const download = searchParams.get("download") === "1";

  const bucket = getStorageBucket();
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(asset.storagePath, 300, {
      download: download ? asset.originalName : false,
    });

  if (error || !data?.signedUrl) {
    return NextResponse.json(
      { error: "SIGNED_URL_FAILED" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      signedUrl: data.signedUrl,
      expiresIn: 300,
      asset: {
        id: asset.id,
        mimeType: asset.mimeType,
        originalName: asset.originalName,
        size: asset.size,
        width: asset.width,
        height: asset.height,
      },
    },
    { headers: NO_STORE_HEADERS },
  );
}
