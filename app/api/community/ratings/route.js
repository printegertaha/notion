import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/db/prisma.js";
import { enforceMediaAccess } from "@/lib/moderation/guard.js";
import { rateSchema } from "@/lib/community/validators.js";
import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";

/**
 * POST /api/community/ratings
 * Upserts a 1-5 star rating on a CommunityPost and/or ShareLink,
 * atomically recalculating `ratingAvg` and `ratingCount`.
 */
export async function POST(request) {
  const { user, errorResponse } = await enforceMediaAccess(request, {
    requireUser: true,
    action: "INTERACT",
    fresh: true,
  });
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = rateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const { stars } = parsed.data;
  let { postId, shareLinkId } = parsed.data;
  const prisma = getPrisma();

  let targetOwnerId = null;
  let targetTitle = "";
  let shareToken = null;
  let pageId = null;

  if (postId) {
    const post = await prisma.communityPost.findUnique({
      where: { id: postId },
      select: { id: true, authorId: true, shareLinkId: true, pageId: true, title: true },
    });
    if (!post) {
      return NextResponse.json({ error: "POST_NOT_FOUND" }, { status: 404 });
    }
    targetOwnerId = post.authorId;
    targetTitle = post.title || "منشورك";
    pageId = post.pageId;
    if (!shareLinkId && post.shareLinkId) shareLinkId = post.shareLinkId;
  }

  if (shareLinkId) {
    const link = await prisma.shareLink.findUnique({
      where: { id: shareLinkId },
      select: { id: true, ownerId: true, pageId: true, token: true, titleOverride: true, page: { select: { title: true } } },
    });
    if (!link) {
      return NextResponse.json({ error: "SHARE_NOT_FOUND" }, { status: 404 });
    }
    targetOwnerId = targetOwnerId || link.ownerId;
    targetTitle = targetTitle || link.titleOverride || link.page?.title || "ملفك";
    shareToken = link.token;
    pageId = pageId || link.pageId;

    if (!postId) {
      const linkedPost = await prisma.communityPost.findFirst({
        where: { shareLinkId: link.id },
        select: { id: true },
      });
      if (linkedPost) postId = linkedPost.id;
    }
  }

  // Upsert rating cleanly (prefer postId if present, else shareLinkId)
  const existing = await prisma.rating.findFirst({
    where: {
      raterId: user.id,
      OR: [
        ...(postId ? [{ postId }] : []),
        ...(shareLinkId ? [{ shareLinkId }] : []),
      ],
    },
  });

  if (existing) {
    await prisma.rating.update({
      where: { id: existing.id },
      data: {
        stars,
        ...(postId && !existing.postId ? { postId } : {}),
        ...(shareLinkId && !existing.shareLinkId ? { shareLinkId } : {}),
      },
    });
  } else {
    await prisma.rating.create({
      data: {
        raterId: user.id,
        postId: postId || null,
        shareLinkId: shareLinkId || null,
        stars,
      },
    });
  }

  // Recalculate aggregate
  const aggWhere = postId ? { postId } : { shareLinkId };
  const agg = await prisma.rating.aggregate({
    where: aggWhere,
    _avg: { stars: true },
    _count: { stars: true },
  });

  const ratingAvg = Number((agg._avg.stars || 0).toFixed(2));
  const ratingCount = agg._count.stars || 0;

  await Promise.all([
    postId
      ? prisma.communityPost.update({
          where: { id: postId },
          data: { ratingAvg, ratingCount },
        })
      : null,
    shareLinkId
      ? prisma.shareLink.update({
          where: { id: shareLinkId },
          data: { ratingAvg, ratingCount },
        })
      : null,
    pageId
      ? prisma.page.update({
          where: { id: pageId },
          data: { ratingAvg, ratingCount },
        })
      : null,
  ].filter(Boolean));

  if (!existing && targetOwnerId && targetOwnerId !== user.id) {
    await prisma.notification
      .create({
        data: {
          recipientId: targetOwnerId,
          actorId: user.id,
          type: "NEW_RATING",
          entityType: postId ? "POST" : "SHARE_LINK",
          entityId: postId || shareLinkId,
          metadata: { stars, title: targetTitle, shareToken },
        },
      })
      .catch(() => {});
  }

  invalidateCommunityTags(
    [
      COMMUNITY_TAGS.feedLatest,
      COMMUNITY_TAGS.feedTop,
      postId ? COMMUNITY_TAGS.post(postId) : null,
      shareToken ? COMMUNITY_TAGS.share(shareToken) : null,
    ].filter(Boolean),
  );

  return NextResponse.json({
    stars,
    ratingAvg,
    ratingCount,
  });
}
