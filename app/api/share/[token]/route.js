import { NextResponse } from "next/server";
import { getServerSession, requireAuth } from "@/lib/auth/session.js";
import { getPrisma, isDatabaseConfigured } from "@/lib/db/prisma.js";
import { generateShareToken, loadShareBundle } from "@/lib/community/shareBundle.js";
import { canViewShareLink } from "@/lib/community/permissions.js";
import { patchShareSchema } from "@/lib/community/validators.js";
import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";

/**
 * GET /api/share/[token]
 * Public Read-Only fetch for `/s/[token]`.
 * Supports both full PAGE (with subpages tree + popups) and isolated BLOCK shares.
 */
export async function GET(_request, context) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_NOT_CONFIGURED" }, { status: 503 });
  }

  const { token } = await context.params;
  if (!token) {
    return NextResponse.json({ error: "SHARE_NOT_FOUND" }, { status: 404 });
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
    return NextResponse.json(
      { error: check.reason === "REVOKED" ? "SHARE_REVOKED" : "SHARE_NOT_FOUND" },
      { status: 404 },
    );
  }

  if (bundle.blockMissing) {
    return NextResponse.json({ error: "BLOCK_NOT_FOUND" }, { status: 404 });
  }

  let viewerRating = null;
  let isBookmarked = false;
  let followStatus = null;

  if (viewerId) {
    const [ratingRow, bookmarkRow, followRow] = await Promise.all([
      prisma.rating.findFirst({
        where: {
          raterId: viewerId,
          OR: [
            { shareLinkId: bundle.shareLink.id },
            ...(bundle.linkedPost ? [{ postId: bundle.linkedPost.id }] : []),
          ],
        },
        select: { stars: true },
      }),
      prisma.bookmark.findFirst({
        where: {
          userId: viewerId,
          OR: [
            { shareLinkId: bundle.shareLink.id },
            ...(bundle.linkedPost ? [{ postId: bundle.linkedPost.id }] : []),
          ],
        },
        select: { id: true },
      }),
      viewerId !== bundle.shareLink.ownerId
        ? prisma.follow.findUnique({
            where: {
              followerId_followingId: {
                followerId: viewerId,
                followingId: bundle.shareLink.ownerId,
              },
            },
            select: { status: true },
          })
        : null,
    ]);
    viewerRating = ratingRow?.stars ?? null;
    isBookmarked = Boolean(bookmarkRow);
    followStatus = followRow?.status ?? null;
  }

  const payload = {
    share: {
      id: bundle.shareLink.id,
      token: bundle.shareLink.token,
      targetType: bundle.shareLink.targetType,
      title: bundle.rootPage.title || "بدون عنوان",
      allowDuplicate: bundle.shareLink.allowDuplicate,
      privacy: bundle.shareLink.privacy,
      viewsCount: bundle.shareLink.viewsCount,
      forksCount: bundle.shareLink.forksCount,
      ratingAvg: bundle.linkedPost?.ratingAvg ?? bundle.shareLink.ratingAvg,
      ratingCount: bundle.linkedPost?.ratingCount ?? bundle.shareLink.ratingCount,
      linkedPostId: bundle.linkedPost?.id || null,
      createdAt: bundle.shareLink.createdAt,
      updatedAt: bundle.shareLink.updatedAt,
    },
    owner: bundle.owner,
    isOwner: Boolean(viewerId && viewerId === bundle.shareLink.ownerId),
    viewerRating,
    isBookmarked,
    followStatus,
    rootPageId: bundle.rootPage.id,
    pages: bundle.pages,
    documents: bundle.documents,
    popups: bundle.popups.map((p) => ({
      id: p.id,
      sourceDocumentId: p.sourceDocumentId,
      sourceBlockId: p.sourceBlockId,
      parentPopupDocumentId: p.parentPopupDocumentId,
      title: p.title,
      contentJson: p.contentJson,
    })),
    allowedAssetIds: bundle.allowedAssetIds,
  };

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": viewerId
        ? "private, no-store"
        : "public, s-maxage=60, stale-while-revalidate=300",
    },
  });
}

/**
 * PATCH /api/share/[token]
 * Owner-only update of a ShareLink (accepts either ShareLink.id or ShareLink.token):
 * toggle isActive, allowDuplicate, privacy, titleOverride, or regenerateToken.
 */
export async function PATCH(request, context) {
  const { user, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const { token: idOrToken } = await context.params;
  if (!idOrToken) {
    return NextResponse.json({ error: "SHARE_ID_REQUIRED" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const parsed = patchShareSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const prisma = getPrisma();
  const existing = await prisma.shareLink.findFirst({
    where: {
      ownerId: user.id,
      OR: [{ id: idOrToken }, { token: idOrToken }],
    },
  });

  if (!existing) {
    return NextResponse.json({ error: "SHARE_NOT_FOUND" }, { status: 404 });
  }

  const input = parsed.data;
  const oldToken = existing.token;
  const nextToken = input.regenerateToken ? generateShareToken() : oldToken;

  const updateData = {};
  if (input.isActive !== undefined) updateData.isActive = input.isActive;
  if (input.allowDuplicate !== undefined) updateData.allowDuplicate = input.allowDuplicate;
  if (input.privacy !== undefined) {
    updateData.privacy = input.privacy;
    if (input.privacy === "PRIVATE" && input.isActive === undefined) {
      updateData.isActive = false;
    }
  }
  if (input.titleOverride !== undefined) {
    updateData.titleOverride = input.titleOverride || null;
  }
  if (input.regenerateToken) {
    updateData.token = nextToken;
  }

  const updated = await prisma.shareLink.update({
    where: { id: existing.id },
    data: updateData,
  });

  if (existing.targetType === "PAGE") {
    const pageData = {};
    if (input.allowDuplicate !== undefined) pageData.allowDuplicate = input.allowDuplicate;
    if (input.privacy !== undefined) pageData.privacy = input.privacy;
    if (input.isActive === false) pageData.privacy = "PRIVATE";
    if (Object.keys(pageData).length > 0) {
      await prisma.page.update({
        where: { id: existing.pageId },
        data: pageData,
      });
    }
  }

  if (input.allowDuplicate !== undefined) {
    await prisma.communityPost.updateMany({
      where: { shareLinkId: existing.id },
      data: { allowDuplicate: input.allowDuplicate },
    });
  }
  if (updated.isActive === false || updated.privacy === "PRIVATE") {
    const hidden = await prisma.communityPost.updateMany({
      where: { shareLinkId: existing.id, privacy: { not: "PRIVATE" } },
      data: { privacy: "PRIVATE" },
    });
    if (hidden.count > 0) {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          publicPostsCount: Math.max(0, (user.publicPostsCount || 0) - hidden.count),
        },
      });
    }
  }

  const isRevocation =
    input.regenerateToken || updated.isActive === false || updated.privacy === "PRIVATE";

  invalidateCommunityTags(
    [
      COMMUNITY_TAGS.share(oldToken),
      nextToken !== oldToken ? COMMUNITY_TAGS.share(nextToken) : null,
      COMMUNITY_TAGS.feedLatest,
      COMMUNITY_TAGS.feedTop,
      user.username ? COMMUNITY_TAGS.profile(user.username) : null,
    ].filter(Boolean),
    { immediate: isRevocation },
  );

  return NextResponse.json({
    shareLink: updated,
    shareUrl: `/s/${updated.token}`,
  });
}
