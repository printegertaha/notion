/**
 * Central privacy & permission checks for Nosha Sharing & Community.
 *
 * Account Privacy Modes:
 * - SOLO:    100% invisible in search, profiles (404), and cannot publish to Community.
 *            Direct ShareLinks (/s/[token]) still work for links the user explicitly creates.
 * - PRIVATE: Discoverable by search; profile locked behind follow approval; posts visible to
 *            self + ACCEPTED followers only; DMs allowed for mutual/accepted followers or share senders.
 * - PUBLIC:  Discoverable in search; profile & PUBLIC posts visible to everyone; instant follow.
 */

export function isOwner(viewerId, ownerId) {
  return Boolean(viewerId && ownerId && viewerId === ownerId);
}

export function canAppearInSearch(user) {
  if (!user) return false;
  return user.accountPrivacy !== "SOLO";
}

/**
 * Returns { allowed, locked, reason } for viewing a profile.
 * - SOLO:    allowed=false (404) for anyone except owner
 * - PRIVATE: allowed=true, locked=!isFollower for non-owners
 * - PUBLIC:  allowed=true, locked=false
 */
export function canViewProfile({ targetUser, viewerId, followStatus = null }) {
  if (!targetUser) {
    return { allowed: false, locked: false, reason: "NOT_FOUND" };
  }
  if (isOwner(viewerId, targetUser.id)) {
    return { allowed: true, locked: false, reason: "OWNER" };
  }
  if (targetUser.accountPrivacy === "SOLO") {
    return { allowed: false, locked: false, reason: "SOLO_HIDDEN" };
  }
  if (targetUser.accountPrivacy === "PRIVATE") {
    const accepted = followStatus === "ACCEPTED";
    return {
      allowed: true,
      locked: !accepted,
      reason: accepted ? "ACCEPTED_FOLLOWER" : "PRIVATE_LOCKED",
    };
  }
  return { allowed: true, locked: false, reason: "PUBLIC" };
}

/**
 * Determines whether a viewer can see a CommunityPost.
 */
export function canViewPost({ post, author, viewerId, followStatus = null }) {
  if (!post || !author) return false;
  if (isOwner(viewerId, post.authorId)) return true;
  if (author.accountPrivacy === "SOLO") return false;
  if (post.privacy === "PRIVATE") return false;
  if (author.accountPrivacy === "PRIVATE") {
    return followStatus === "ACCEPTED";
  }
  return post.privacy === "PUBLIC" || post.privacy === "UNLISTED_LINK";
}

/**
 * Determines whether a user can publish a new CommunityPost.
 */
export function canPublishToCommunity(user) {
  if (!user) return { allowed: false, reason: "UNAUTHORIZED" };
  if (user.accountPrivacy === "SOLO") {
    return { allowed: false, reason: "ACCOUNT_IS_SOLO" };
  }
  return { allowed: true, reason: "OK" };
}

/**
 * Determines follow behavior when viewerId attempts to follow targetUser.
 */
export function resolveFollowAction({ targetUser, viewerId }) {
  if (!viewerId) return { allowed: false, status: null, reason: "UNAUTHORIZED" };
  if (!targetUser) return { allowed: false, status: null, reason: "NOT_FOUND" };
  if (viewerId === targetUser.id) {
    return { allowed: false, status: null, reason: "CANNOT_FOLLOW_SELF" };
  }
  if (targetUser.accountPrivacy === "SOLO") {
    return { allowed: false, status: null, reason: "ACCOUNT_IS_SOLO" };
  }
  if (targetUser.accountPrivacy === "PRIVATE") {
    return { allowed: true, status: "PENDING", reason: "REQUEST_REQUIRED" };
  }
  return { allowed: true, status: "ACCEPTED", reason: "INSTANT_FOLLOW" };
}

/**
 * Determines whether a ShareLink can be viewed at `/s/[token]`.
 * Active links work even if owner is SOLO (explicitly generated link).
 * Private links are only visible to the owner.
 */
export function canViewShareLink({ shareLink, page, viewerId }) {
  if (!shareLink || !page || page.deletedAt) {
    return { allowed: false, reason: "NOT_FOUND" };
  }
  if (isOwner(viewerId, shareLink.ownerId)) {
    return { allowed: true, reason: "OWNER" };
  }
  if (!shareLink.isActive) {
    return { allowed: false, reason: "REVOKED" };
  }
  if (shareLink.privacy === "PRIVATE") {
    return { allowed: false, reason: "PRIVATE" };
  }
  return { allowed: true, reason: "SHARED" };
}

/**
 * Determines whether viewerId can duplicate a ShareLink into their workspace.
 */
export function canDuplicateShareLink({ shareLink, page, viewerId }) {
  if (!viewerId) {
    return { allowed: false, reason: "AUTH_REQUIRED" };
  }
  const viewCheck = canViewShareLink({ shareLink, page, viewerId });
  if (!viewCheck.allowed) {
    return { allowed: false, reason: viewCheck.reason };
  }
  if (!shareLink.allowDuplicate && !isOwner(viewerId, shareLink.ownerId)) {
    return { allowed: false, reason: "DUPLICATE_DISABLED" };
  }
  return { allowed: true, reason: "OK" };
}

/**
 * Determines whether senderId can send a direct message / share card to recipientUser.
 * SOLO accounts cannot receive unsolicited community DMs.
 */
export function canMessageUser({ senderId, recipientUser, hasAcceptedFollow = false }) {
  if (!senderId || !recipientUser) {
    return { allowed: false, reason: "NOT_FOUND" };
  }
  if (senderId === recipientUser.id) {
    return { allowed: false, reason: "CANNOT_MESSAGE_SELF" };
  }
  if (recipientUser.accountPrivacy === "SOLO") {
    return { allowed: false, reason: "RECIPIENT_IS_SOLO" };
  }
  if (recipientUser.accountPrivacy === "PRIVATE" && !hasAcceptedFollow) {
    return { allowed: false, reason: "FOLLOW_REQUIRED" };
  }
  return { allowed: true, reason: "OK" };
}

/**
 * Helper to fetch follow status between two users in Prisma.
 */
export async function getFollowStatus(prisma, followerId, followingId) {
  if (!followerId || !followingId || followerId === followingId) return null;
  const row = await prisma.follow.findUnique({
    where: {
      followerId_followingId: { followerId, followingId },
    },
    select: { status: true },
  });
  return row?.status || null;
}
