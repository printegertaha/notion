import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session.js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import { parseAssetRef } from "@/lib/community/assetHelpers.js";
import { getStorageBucket, getSupabaseAdmin } from "@/lib/storage/supabase.js";

/**
 * GET /api/community/avatar/[userId]
 * Resolves a user's `User.image` (`asset:<uuid>`) to a short-lived Supabase signed URL.
 * Enforces SOLO privacy unless requester is the owner or the user has an active ShareLink.
 */
export async function GET(_request, context) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { userId } = await context.params;
  if (!userId) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const prisma = getPrisma();
  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, image: true, accountPrivacy: true },
  });

  if (!target?.image) {
    return NextResponse.json({ error: "NO_AVATAR" }, { status: 404 });
  }

  if (target.accountPrivacy === "SOLO") {
    const session = await getServerSession({ fresh: false }).catch(() => null);
    if (session?.user?.id !== target.id) {
      const hasActiveShare = await prisma.shareLink.findFirst({
        where: { ownerId: target.id, isActive: true, privacy: { not: "PRIVATE" } },
        select: { id: true },
      });
      if (!hasActiveShare) {
        return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
      }
    }
  }

  const assetId = parseAssetRef(target.image);
  if (!assetId) {
    return NextResponse.json({ error: "INVALID_AVATAR" }, { status: 404 });
  }

  const asset = await prisma.asset.findFirst({
    where: { id: assetId, ownerId: target.id, status: "ready" },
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
    headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=60" },
  });
}
