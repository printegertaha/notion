import { revalidateTag, unstable_cache } from "next/cache";
export { encodeCursor, decodeCursor } from "@/lib/community/cursor.js";

export const COMMUNITY_TAGS = {
  feedLatest: "community-feed:latest",
  feedTop: "community-feed:top",
  profile: (username) => `profile:${String(username || "").toLowerCase()}`,
  share: (token) => `share:${String(token || "")}`,
  post: (postId) => `post:${String(postId || "")}`,
};

/**
 * Next.js 16-compliant tag revalidation.
 * Uses `"max"` stale-while-revalidate profile by default, or `{ expire: 0 }` for
 * immediate security/revocation invalidations (e.g., revoking a share link or switching to SOLO).
 */
export function invalidateCommunityTag(tag, { immediate = false } = {}) {
  if (!tag) return;
  try {
    revalidateTag(tag, immediate ? { expire: 0 } : "max");
  } catch {
    // Safe fallback during non-Next test execution
  }
}

export function invalidateCommunityTags(tags = [], options = {}) {
  for (const tag of tags) {
    invalidateCommunityTag(tag, options);
  }
}

/**
 * Thin wrapper over `unstable_cache` with predictable key parts and tags.
 */
export function cachedServerQuery(fn, keyParts, { tags = [], revalidate = 60 } = {}) {
  return unstable_cache(fn, keyParts, { tags, revalidate });
}
