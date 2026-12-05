"use client";

import { getLocalDb } from "@/lib/local/db.js";

const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CACHE_ENTRIES = 60;

/**
 * Reads a cached community snapshot from Dexie (`communityCache` store).
 * Returns `null` if missing or expired.
 */
export async function getCommunitySnapshot(key, maxAgeMs = DEFAULT_TTL_MS) {
  if (!key) return null;
  const db = getLocalDb();
  if (!db?.communityCache) return null;
  try {
    const row = await db.communityCache.get(String(key));
    if (!row) return null;
    if (maxAgeMs > 0 && Date.now() - Number(row.updatedAt || 0) > maxAgeMs) {
      return null;
    }
    return row.data ?? null;
  } catch {
    return null;
  }
}

/**
 * Writes a community snapshot into Dexie (`communityCache` store) and prunes oldest entries.
 */
export async function setCommunitySnapshot(key, data) {
  if (!key) return;
  const db = getLocalDb();
  if (!db?.communityCache) return;
  try {
    await db.communityCache.put({
      key: String(key),
      data,
      updatedAt: Date.now(),
    });
    const total = await db.communityCache.count();
    if (total > MAX_CACHE_ENTRIES) {
      const oldest = await db.communityCache
        .orderBy("updatedAt")
        .limit(total - MAX_CACHE_ENTRIES)
        .primaryKeys();
      if (oldest.length > 0) {
        await db.communityCache.bulkDelete(oldest);
      }
    }
  } catch {
    // non-fatal cache write
  }
}

export async function removeCommunitySnapshot(key) {
  if (!key) return;
  const db = getLocalDb();
  if (!db?.communityCache) return;
  try {
    await db.communityCache.delete(String(key));
  } catch {
    // ignore
  }
}

export async function clearCommunityCache() {
  const db = getLocalDb();
  if (!db?.communityCache) return;
  try {
    await db.communityCache.clear();
  } catch {
    // ignore
  }
}
