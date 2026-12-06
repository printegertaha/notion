"use client";

import Dexie from "dexie";

let dbInstance = null;
let testDbOverride = null;

export function __setLocalDbForTests(mockDb) {
  testDbOverride = mockDb || null;
}

export function getLocalDb() {
  if (testDbOverride) return testDbOverride;
  if (typeof window === "undefined") return null;
  if (!dbInstance) {
    const db = new Dexie("nosha_local_v1");
    db.version(1).stores({
      pages:
        "id, userId, [userId+parentPageId], [userId+databaseId], [userId+deletedAt], sortKey, updatedAt",
      pageDocuments: "pageId, id, userId, updatedAt",
      popupDocuments:
        "id, userId, [userId+sourceDocumentId], [userId+sourceBlockId], parentPopupDocumentId",
      databases: "id, userId, [userId+deletedAt], parentPageId",
      databaseProperties: "id, userId, databaseId, order",
      databaseViews: "id, userId, databaseId, order",
      databaseRelations:
        "id, userId, relationPropertyId, sourcePageId, targetPageId",
      assets: "id, userId, status",
      pendingAssets: "id, userId, createdAt",
      pageLinks: "id, userId, sourcePageId, targetPageId, sourceBlockId",
      pageVersions: "id, userId, pageId, createdAt",
      outbox: "++seq, opId, userId, entityType, entityId, status, createdAt",
      undoStacks: "id, userId, updatedAt",
      recentPages: "id, userId, pageId, visitedAt",
      conflicts: "id, userId, entityType, entityId, createdAt",
      vaultSession: "id, userId, active",
    });
    db.version(2).stores({
      pages:
        "id, userId, [userId+parentPageId], [userId+databaseId], [userId+deletedAt], sortKey, updatedAt",
      pageDocuments: "pageId, id, userId, updatedAt",
      popupDocuments:
        "id, userId, [userId+sourceDocumentId], [userId+sourceBlockId], parentPopupDocumentId",
      databases: "id, userId, [userId+deletedAt], parentPageId",
      databaseProperties: "id, userId, databaseId, order",
      databaseViews: "id, userId, databaseId, order",
      databaseRelations:
        "id, userId, relationPropertyId, sourcePageId, targetPageId",
      assets: "id, userId, status",
      pendingAssets: "id, userId, createdAt",
      pageLinks: "id, userId, sourcePageId, targetPageId, sourceBlockId",
      pageVersions: "id, userId, pageId, createdAt",
      outbox: "++seq, opId, userId, entityType, entityId, status, createdAt",
      undoStacks: "id, userId, updatedAt",
      recentPages: "id, userId, pageId, visitedAt",
      conflicts: "id, userId, entityType, entityId, createdAt",
      vaultSession: "id, userId, active",
      communityCache: "key, updatedAt",
    });
    dbInstance = db;
  }
  return dbInstance;
}
