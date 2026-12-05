"use client";

import { getLocalDb } from "@/lib/local/db.js";

/**
 * Best-effort persistent storage request to guard IndexedDB against eviction.
 */
export async function requestPersistentStorage() {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) {
    return false;
  }
  try {
    const persisted = await navigator.storage.persisted();
    if (persisted) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function saveVaultSession(user) {
  const db = getLocalDb();
  if (!db || !user?.id) return;
  await db.vaultSession.put({
    id: "current",
    userId: user.id,
    user,
    active: true,
    updatedAt: Date.now(),
  });
}

export async function getVaultSession() {
  const db = getLocalDb();
  if (!db) return null;
  try {
    const rec = await db.vaultSession.get("current");
    if (!rec?.active || !rec?.user) return null;
    return rec.user;
  } catch {
    return null;
  }
}

/**
 * Locks the local vault on Sign Out WITHOUT erasing pending outbox operations
 * or un-uploaded Blob assets belonging to that userId.
 */
export async function lockVaultOnLogout() {
  const db = getLocalDb();
  if (!db) return;
  try {
    const rec = await db.vaultSession.get("current");
    if (rec) {
      await db.vaultSession.put({
        ...rec,
        active: false,
        updatedAt: Date.now(),
      });
    }
  } catch {
    // ignore
  }
}

export async function hasPendingChanges(userId) {
  const db = getLocalDb();
  if (!db || !userId) return false;
  const outboxCount = await db.outbox.where("userId").equals(userId).count();
  const assetCount = await db.pendingAssets.where("userId").equals(userId).count();
  return outboxCount > 0 || assetCount > 0;
}

/**
 * Handles IndexedDB QuotaExceededError safely by evicting ONLY rebuildable caches
 * (old version snapshots & recent history), never pending user edits or blobs.
 */
export async function handleQuotaError(userId, err) {
  if (!err || (err.name !== "QuotaExceededError" && err.code !== 22)) {
    throw err;
  }
  const db = getLocalDb();
  if (!db || !userId) return;

  const versions = await db.pageVersions.where("userId").equals(userId).toArray();
  if (versions.length > 20) {
    versions.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const toDelete = versions.slice(0, versions.length - 20).map((v) => v.id);
    await db.pageVersions.bulkDelete(toDelete);
  }

  const recents = await db.recentPages.where("userId").equals(userId).toArray();
  if (recents.length > 30) {
    recents.sort((a, b) => a.visitedAt - b.visitedAt);
    await db.recentPages.bulkDelete(recents.slice(0, recents.length - 30).map((r) => r.id));
  }
}

export async function safeIdbWrite(userId, fn) {
  try {
    return await fn();
  } catch (err) {
    if (err?.name === "QuotaExceededError" || err?.code === 22) {
      await handleQuotaError(userId, err);
      return await fn();
    }
    throw err;
  }
}
