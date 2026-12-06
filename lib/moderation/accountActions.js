import { COMMUNITY_TAGS, invalidateCommunityTags } from "@/lib/community/cache.js";
import { markUserDevicesBanned } from "@/lib/moderation/device.js";
import { getStorageBucket, getSupabaseAdmin } from "@/lib/storage/supabase.js";

/**
 * Decrements followersCount / followingCount on peers affected by removing a user's follows.
 */
async function cleanupFollowCountersTx(tx, targetUserId) {
  const [followingRows, followerRows] = await Promise.all([
    tx.follow.findMany({
      where: { followerId: targetUserId, status: "ACCEPTED" },
      select: { followingId: true },
    }),
    tx.follow.findMany({
      where: { followingId: targetUserId, status: "ACCEPTED" },
      select: { followerId: true },
    }),
  ]);

  for (const row of followingRows) {
    await tx.user
      .update({
        where: { id: row.followingId },
        data: { followersCount: { decrement: 1 } },
      })
      .catch(() => {});
  }
  for (const row of followerRows) {
    await tx.user
      .update({
        where: { id: row.followerId },
        data: { followingCount: { decrement: 1 } },
      })
      .catch(() => {});
  }

  // Clamp any negative counters safely
  const affectedIds = Array.from(
    new Set([
      ...followingRows.map((r) => r.followingId),
      ...followerRows.map((r) => r.followerId),
    ]),
  );
  if (affectedIds.length > 0) {
    await tx.user.updateMany({
      where: { id: { in: affectedIds }, followersCount: { lt: 0 } },
      data: { followersCount: 0 },
    });
    await tx.user.updateMany({
      where: { id: { in: affectedIds }, followingCount: { lt: 0 } },
      data: { followingCount: 0 },
    });
  }
}

/**
 * 1) WIPE_MEDIA_DATA:
 * Deletes all social/media content for `targetUserId` WITHOUT banning them and WITHOUT touching
 * any of their study pages, databases, or private workspace assets!
 */
export async function wipeUserMediaData(prisma, targetUserId) {
  const existing = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, username: true },
  });
  if (!existing) return null;

  const stats = await prisma.$transaction(async (tx) => {
    await cleanupFollowCountersTx(tx, targetUserId);

    const [
      commentsRes,
      postsRes,
      issuesRes,
      reportsRes,
      dmsRes,
      convsRes,
      followsRes,
      ratingsRes,
      bookmarksRes,
      forksRes,
      viewsRes,
      notifsRes,
    ] = await Promise.all([
      tx.communityComment.deleteMany({ where: { authorId: targetUserId } }),
      tx.communityPost.deleteMany({ where: { authorId: targetUserId } }),
      tx.issueReport.deleteMany({ where: { authorId: targetUserId } }),
      tx.contentReport.deleteMany({ where: { reporterId: targetUserId } }),
      tx.directMessage.deleteMany({ where: { senderId: targetUserId } }),
      tx.conversation.deleteMany({
        where: { OR: [{ userAId: targetUserId }, { userBId: targetUserId }] },
      }),
      tx.follow.deleteMany({
        where: { OR: [{ followerId: targetUserId }, { followingId: targetUserId }] },
      }),
      tx.rating.deleteMany({ where: { raterId: targetUserId } }),
      tx.bookmark.deleteMany({ where: { userId: targetUserId } }),
      tx.forkRecord.deleteMany({
        where: { OR: [{ forkedById: targetUserId }, { sourceOwnerId: targetUserId }] },
      }),
      tx.viewEvent.deleteMany({
        where: { OR: [{ viewerId: targetUserId }, { ownerId: targetUserId }] },
      }),
      tx.notification.deleteMany({
        where: { OR: [{ recipientId: targetUserId }, { actorId: targetUserId }] },
      }),
    ]);

    await tx.user.update({
      where: { id: targetUserId },
      data: {
        bio: null,
        accountPrivacy: "SOLO",
        followersCount: 0,
        followingCount: 0,
        publicPostsCount: 0,
        profileViewsCount: 0,
      },
    });

    return {
      deletedPosts: postsRes.count,
      deletedComments: commentsRes.count,
      deletedIssues: issuesRes.count,
      deletedMessages: dmsRes.count,
      deletedConversations: convsRes.count,
      deletedFollows: followsRes.count,
      deletedRatings: ratingsRes.count,
      deletedBookmarks: bookmarksRes.count,
      deletedForks: forksRes.count,
      deletedViews: viewsRes.count,
      deletedNotifications: notifsRes.count,
    };
  });

  invalidateCommunityTags(
    [
      COMMUNITY_TAGS.feedLatest,
      COMMUNITY_TAGS.feedTop,
      existing.username ? COMMUNITY_TAGS.profile(existing.username) : null,
    ].filter(Boolean),
    { immediate: true },
  );

  return stats;
}

/**
 * 2) DELETE_FROM_MEDIA:
 * Wipes all media/social data, hides/removes social profile (@username, bio), sets `mediaDeletedAt`,
 * creates a permanent FULL_MEDIA_BAN, and marks user's devices as previously banned.
 * Study workspace (pages, databases, files, login) stays 100% intact!
 */
export async function deleteUserFromMedia(
  prisma,
  { targetUserId, actorId, reason = null },
) {
  const stats = await wipeUserMediaData(prisma, targetUserId);
  if (!stats) return null;

  const deviceSnapshot = await markUserDevicesBanned(prisma, targetUserId);
  const now = new Date();
  const finalReason =
    String(reason || "").trim() ||
    "تم حذف الحساب من الميديا نهائياً مع الإبقاء على ملفات المذاكرة.";

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: targetUserId },
      data: {
        username: null,
        bio: null,
        accountPrivacy: "SOLO",
        role: "USER",
        mediaDeletedAt: now,
      },
    });

    // Deactivate duplicate old FULL_MEDIA_BAN rows so only one clean permanent record stays active
    await tx.mediaRestriction.updateMany({
      where: { userId: targetUserId, type: "FULL_MEDIA_BAN", isActive: true },
      data: { isActive: false, revokedAt: now, revokedById: actorId || null },
    });

    await tx.mediaRestriction.create({
      data: {
        userId: targetUserId,
        type: "FULL_MEDIA_BAN",
        reason: finalReason.slice(0, 500),
        expiresAt: null,
        isActive: true,
        createdById: actorId || null,
        deviceSnapshot: deviceSnapshot || undefined,
      },
    });
  });

  return { stats, deviceSnapshot };
}

/**
 * 3) DELETE_ACCOUNT_COMPLETELY:
 * Permanently deletes the User and ALL their records (study + media + auth sessions/accounts)
 * so if they register again with the same email or phone, they start completely fresh with a new user ID.
 * Preserves `UserDevice` snapshots (with `userId = null`) so device ban history is never lost!
 */
export async function deleteUserCompletely(prisma, { targetUserId }) {
  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      id: true,
      name: true,
      email: true,
      username: true,
      assets: { select: { storagePath: true } },
    },
  });
  if (!target) return null;

  const storagePaths = (target.assets || [])
    .map((a) => a.storagePath)
    .filter(Boolean);

  await prisma.$transaction(async (tx) => {
    // Snapshot user identity on all device records before deleting user (onDelete: SetNull)
    await tx.userDevice.updateMany({
      where: { userId: targetUserId },
      data: {
        userEmailSnapshot: target.email,
        userNameSnapshot: target.name,
        usernameSnapshot: target.username,
      },
    });

    await cleanupFollowCountersTx(tx, targetUserId);

    // Deleting User cascades sessions, accounts, pages, databases, posts, issues, comments, restrictions, assets, etc.
    await tx.user.delete({
      where: { id: targetUserId },
    });
  });

  // Best-effort cleanup of Supabase Storage objects owned by deleted user
  if (storagePaths.length > 0) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const bucket = getStorageBucket();
      for (let i = 0; i < storagePaths.length; i += 100) {
        const batch = storagePaths.slice(i, i + 100);
        await supabase.storage.from(bucket).remove(batch).catch(() => {});
      }
    }
  }

  invalidateCommunityTags(
    [
      COMMUNITY_TAGS.feedLatest,
      COMMUNITY_TAGS.feedTop,
      target.username ? COMMUNITY_TAGS.profile(target.username) : null,
    ].filter(Boolean),
    { immediate: true },
  );

  return {
    deletedUserId: target.id,
    removedAssetsCount: storagePaths.length,
  };
}
