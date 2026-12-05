import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session.js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import { canViewPost, getFollowStatus } from "@/lib/community/permissions.js";
import { getStorageBucket, getSupabaseAdmin } from "@/lib/storage/supabase.js";
import { isValidUuid } from "@/lib/storage/validation.js";

/**
 * GET /api/community/posts/[id]/asset/[assetId]
 * Serves a short-lived signed URL for a CommunityPost's coverAssetId after verifying visibility.
 */
export async function GET(_request, context) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { id: postId, assetId } = await context.params;
  if (!postId || !isValidUuid(assetId)) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  const session = await getServerSession({ fresh: false }).catch(() => null);
  const viewerId = session?.user?.id || null;

  const prisma = getPrisma();
  const post = await prisma.communityPost.findUnique({
    where: { id: postId },
    include: {
      author: { select: { id: true, accountPrivacy: true } },
    },
  });

  if (!post || post.coverAssetId !== assetId) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const followStatus =
    viewerId && viewerId !== post.authorId
      ? await getFollowStatus(prisma, viewerId, post.authorId)
      : null;

  if (!canViewPost({ post, author: post.author, viewerId, followStatus })) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const asset = await prisma.asset.findFirst({
    where: { id: assetId, ownerId: post.authorId, status: "ready" },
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
