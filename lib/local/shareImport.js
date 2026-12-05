"use client";

import { getLocalDb } from "@/lib/local/db.js";
import { safeIdbWrite } from "@/lib/local/vault.js";

/**
 * Inserts freshly server-duplicated pages, documents, popups, and assets directly
 * into the user's local Dexie workspace so opening `/page/[clonedRootPageId]` is instant
 * even offline or before the next sync pull.
 */
export async function importDuplicatedBundleToDexie(userId, payload) {
  if (!userId || !payload) return;
  const db = getLocalDb();
  if (!db) return;

  const pages = Array.isArray(payload.pages) ? payload.pages : [];
  const pageDocuments = Array.isArray(payload.pageDocuments)
    ? payload.pageDocuments
    : [];
  const popupDocuments = Array.isArray(payload.popupDocuments)
    ? payload.popupDocuments
    : [];
  const assets = Array.isArray(payload.assets) ? payload.assets : [];

  await safeIdbWrite(userId, async () => {
    if (pages.length > 0) {
      await db.pages.bulkPut(
        pages.map((p) => ({
          ...p,
          userId,
          deletedAt: null,
          updatedAt: new Date(p.updatedAt || Date.now()).getTime(),
          createdAt: new Date(p.createdAt || Date.now()).getTime(),
        })),
      );
    }

    if (pageDocuments.length > 0) {
      await db.pageDocuments.bulkPut(
        pageDocuments.map((d) => ({
          ...d,
          userId,
          updatedAt: new Date(d.updatedAt || Date.now()).getTime(),
        })),
      );
    }

    if (popupDocuments.length > 0) {
      await db.popupDocuments.bulkPut(
        popupDocuments.map((pop) => ({
          ...pop,
          userId,
          updatedAt: new Date(pop.updatedAt || Date.now()).getTime(),
        })),
      );
    }

    if (assets.length > 0) {
      await db.assets.bulkPut(
        assets.map((a) => ({
          ...a,
          userId,
        })),
      );
    }
  });
}
