"use client";

import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { safeIdbWrite } from "@/lib/local/vault.js";
import { enqueueEntityWrite } from "@/lib/local/writeQueue.js";
import { pushUndoEntry } from "@/lib/local/undoManager.js";
import {
  collectSubtreeIds,
  generateSortKeyBetween,
  pickFallbackPageId,
  wouldCreatePageCycle,
} from "@/lib/pages/tree.js";
import {
  extractPageLinksFromDoc,
  extractPlainTextFromDoc,
  pickPageMetaSnapshot,
} from "@/lib/sync/mergeDocuments.js";
import { deepCloneBlocksWithPopups } from "@/lib/editor/deepClone.js";
import { collectDescendantPopups } from "@/lib/editor/popupHelpers.js";

export function createEmptyDoc() {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        attrs: {
          id: crypto.randomUUID(),
          direction: "rtl",
          alignment: "right",
        },
        content: [],
      },
    ],
  };
}

export async function createLocalPage({
  userId,
  parentPageId = null,
  databaseId = null,
  title = "",
  icon = null,
  cover = null,
  contentJson = null,
  propertiesJson = {},
  isTemplate = false,
  appearance = null,
}) {
  const db = getLocalDb();
  if (!db || !userId) return null;

  const siblings = await db.pages.where("userId").equals(userId).toArray();
  const sameParent = siblings
    .filter((p) => (p.parentPageId || null) === (parentPageId || null) && !p.deletedAt)
    .sort((a, b) => (a.sortKey || "").localeCompare(b.sortKey || ""));
  const lastKey = sameParent[sameParent.length - 1]?.sortKey || null;
  const sortKey = generateSortKeyBetween(lastKey, null);

  let uniqueSeq = null;
  if (databaseId) {
    const dbRec = await db.databases.get(databaseId);
    if (dbRec) {
      uniqueSeq = dbRec.nextUniqueSeq || 1;
      await db.databases.put({ ...dbRec, nextUniqueSeq: uniqueSeq + 1 });
    }
  }

  const pageId = crypto.randomUUID();
  const now = new Date().toISOString();
  const page = {
    id: pageId,
    userId,
    parentPageId,
    databaseId,
    title,
    titleDirection: "rtl",
    titleAlignment: "right",
    icon,
    cover,
    sortKey,
    appearance: appearance || { font: "default", smallText: false, fullWidth: false },
    propertiesJson,
    uniqueSeq,
    isTemplate,
    deletedAt: null,
    serverVersion: 1,
    localRevision: 1,
    createdAt: now,
    updatedAt: now,
  };

  const doc = contentJson || createEmptyDoc();
  const searchText = extractPlainTextFromDoc(doc);
  const pageDoc = {
    id: pageId,
    pageId,
    userId,
    contentJson: doc,
    searchText,
    schemaVersion: 1,
    serverVersion: 1,
    updatedAt: now,
  };

  await safeIdbWrite(userId, async () => {
    await db.pages.put(page);
    await db.pageDocuments.put(pageDoc);
  });

  await syncEngine.enqueueOp(userId, {
    entityType: "page",
    entityId: pageId,
    opType: "upsert_page",
    baseVersion: 1,
    payload: page,
  });

  await syncEngine.enqueueOp(userId, {
    entityType: "page_document",
    entityId: pageId,
    opType: "upsert_document",
    baseVersion: 1,
    payload: {
      id: pageId,
      pageId,
      contentJson: doc,
      searchText,
      schemaVersion: 1,
    },
  });

  return { page, document: pageDoc };
}

export async function updateLocalPageMeta(
  userId,
  pageId,
  patch,
  { recordUndo = true } = {},
) {
  const db = getLocalDb();
  if (!db || !userId || !pageId) return null;

  let undoPayload = null;
  const updated = await enqueueEntityWrite(`page:${pageId}`, async () => {
    const existing = await db.pages.get(pageId);
    if (!existing || existing.userId !== userId) return null;
    if (existing.deletedAt && !("deletedAt" in patch)) return null;

    const baseMeta = pickPageMetaSnapshot(existing);
    const nextLocalRevision = (existing.localRevision || 1) + 1;
    const nextPage = {
      ...existing,
      ...patch,
      localRevision: nextLocalRevision,
      updatedAt: new Date().toISOString(),
    };

    await safeIdbWrite(userId, () => db.pages.put(nextPage));

    if (recordUndo) {
      const before = {};
      const after = {};
      for (const k of Object.keys(patch)) {
        before[k] = existing[k];
        after[k] = nextPage[k];
      }
      undoPayload = {
        kind: existing.databaseId ? "database_record" : "page_meta",
        entityId: pageId,
        before,
        after,
      };
    }

    await syncEngine.enqueueOp(userId, {
      entityType: "page",
      entityId: pageId,
      opType: "upsert_page",
      baseVersion: existing.serverVersion ?? 1,
      baseMeta,
      localRevision: nextLocalRevision,
      payload: nextPage,
    });

    syncEngine.broadcastLocalUpdate?.({
      userId,
      entityType: "page",
      entityId: pageId,
      localRevision: nextLocalRevision,
    });

    return nextPage;
  });

  if (!updated) return null;

  if (undoPayload) {
    await pushUndoEntry(userId, undoPayload);
  }

  notifyLocalDataChanged();
  return updated;
}

export async function movePageInTree(userId, pageId, newParentId, sortKey) {
  const db = getLocalDb();
  if (!db || !userId) return false;
  const all = await db.pages.where("userId").equals(userId).toArray();
  if (wouldCreatePageCycle(all, pageId, newParentId)) {
    return false;
  }
  await updateLocalPageMeta(
    userId,
    pageId,
    {
      parentPageId: newParentId || null,
      ...(sortKey ? { sortKey } : {}),
    },
    { recordUndo: false },
  );
  return true;
}

export async function duplicateLocalPage(userId, pageId) {
  const db = getLocalDb();
  if (!db || !userId) return null;

  const sourcePage = await db.pages.get(pageId);
  const sourceDoc = await db.pageDocuments.get(pageId);
  if (!sourcePage || sourcePage.userId !== userId) return null;

  const sourcePopups = await db.popupDocuments
    .where("[userId+sourceDocumentId]")
    .equals([userId, pageId])
    .toArray();

  const newPageId = crypto.randomUUID();
  const blocks = Array.isArray(sourceDoc?.contentJson?.content)
    ? sourceDoc.contentJson.content
    : [];

  const { clonedNodes, clonedPopups } = deepCloneBlocksWithPopups(
    blocks,
    sourcePopups,
    newPageId,
    userId,
  );

  const created = await createLocalPage({
    userId,
    parentPageId: sourcePage.parentPageId,
    databaseId: sourcePage.databaseId,
    title: sourcePage.title ? `${sourcePage.title} (Copy)` : "Copy",
    icon: sourcePage.icon,
    cover: sourcePage.cover,
    contentJson: { type: "doc", content: clonedNodes },
    propertiesJson: structuredClone(sourcePage.propertiesJson || {}),
    appearance: structuredClone(sourcePage.appearance || {}),
  });

  if (!created) return null;

  // Replace generated ID with newPageId alignment by saving cloned popups to created.page.id
  const targetId = created.page.id;
  for (const pop of clonedPopups) {
    const fixedPop = {
      ...pop,
      sourceDocumentId: pop.parentPopupDocumentId ? pop.sourceDocumentId : targetId,
    };
    await db.popupDocuments.put(fixedPop);
    await syncEngine.enqueueOp(userId, {
      entityType: "popup_document",
      entityId: fixedPop.id,
      opType: "upsert_popup",
      baseVersion: 1,
      payload: fixedPop,
    });
  }

  return created.page;
}

export async function softDeleteLocalPage(userId, pageId) {
  const db = getLocalDb();
  if (!db || !userId) return [];
  const all = await db.pages.where("userId").equals(userId).toArray();
  const subtreeIds = collectSubtreeIds(all, pageId);
  const now = new Date().toISOString();
  const trashGroupId = crypto.randomUUID();

  await safeIdbWrite(userId, async () => {
    for (const id of subtreeIds) {
      const p = all.find((x) => x.id === id);
      if (p) {
        await db.pages.put({ ...p, deletedAt: now, trashGroupId });
      }
      await db.recentPages.delete(`${userId}:${id}`).catch(() => {});
    }
  });

  await syncEngine.enqueueOp(userId, {
    entityType: "page",
    entityId: pageId,
    opType: "delete_page_soft",
    payload: { subtreeIds, trashGroupId },
  });

  notifyLocalDataChanged();
  return subtreeIds;
}

export async function restoreLocalPage(userId, pageId) {
  const db = getLocalDb();
  if (!db || !userId) return { restoredToRoot: false };

  const all = await db.pages.where("userId").equals(userId).toArray();
  const root = all.find((p) => p.id === pageId);
  if (!root) return { restoredToRoot: false };

  const subtreeIds = collectSubtreeIds(all, pageId);
  let nextParent = root.parentPageId;
  let restoredToRoot = false;
  if (nextParent) {
    const parentAlive = all.find((p) => p.id === nextParent && !p.deletedAt);
    if (!parentAlive) {
      nextParent = null;
      restoredToRoot = true;
    }
  }

  await safeIdbWrite(userId, async () => {
    for (const id of subtreeIds) {
      const p = all.find((x) => x.id === id);
      if (p) {
        await db.pages.put({
          ...p,
          deletedAt: null,
          trashGroupId: null,
          parentPageId: id === pageId ? nextParent : p.parentPageId,
        });
      }
    }
  });

  await syncEngine.enqueueOp(userId, {
    entityType: "page",
    entityId: pageId,
    opType: "restore_page",
    payload: { subtreeIds },
  });

  notifyLocalDataChanged();
  return { restoredToRoot };
}

export async function permanentDeleteLocalPage(userId, pageId) {
  const db = getLocalDb();
  if (!db || !userId) return;

  const all = await db.pages.where("userId").equals(userId).toArray();
  const subtreeIds = collectSubtreeIds(all, pageId);
  const allUserPopups = await db.popupDocuments
    .where("userId")
    .equals(userId)
    .toArray();
  const rootPopupIds = allUserPopups
    .filter((p) => p?.sourceDocumentId && subtreeIds.includes(p.sourceDocumentId))
    .map((p) => p.id)
    .filter(Boolean);
  const cascadePopups = collectDescendantPopups(rootPopupIds, allUserPopups);
  const deletedPopupIds = Array.from(
    new Set([...rootPopupIds, ...cascadePopups.map((p) => p.id).filter(Boolean)]),
  );

  await safeIdbWrite(userId, async () => {
    await db.pages.bulkDelete(subtreeIds);
    await db.pageDocuments.bulkDelete(subtreeIds);
    for (const sid of subtreeIds) {
      await db.recentPages.delete(`${userId}:${sid}`).catch(() => {});
    }
    if (deletedPopupIds.length > 0) {
      await db.popupDocuments.bulkDelete(deletedPopupIds);
    }
  });

  if (typeof window !== "undefined" && deletedPopupIds.length > 0) {
    window.dispatchEvent(
      new CustomEvent("nosha:popups-deleted", {
        detail: { popupIds: deletedPopupIds },
      }),
    );
  }

  await syncEngine.enqueueOp(userId, {
    entityType: "page",
    entityId: pageId,
    opType: "delete_page_permanent",
    payload: { subtreeIds },
  });

  notifyLocalDataChanged();
}

export async function saveLocalPageDocument(
  userId,
  pageId,
  contentJson,
  {
    recordUndo = true,
    beforeDoc = null,
    groupKey = null,
    atomic = false,
    popupEffects = null,
  } = {},
) {
  const db = getLocalDb();
  if (!db || !userId || !pageId) return null;

  let shouldRecordUndo = false;
  const savedResult = await enqueueEntityWrite(`page_document:${pageId}`, async () => {
    const pageRec = await db.pages.get(pageId);
    if (!pageRec || pageRec.userId !== userId || pageRec.deletedAt) return null;

    const existing = await db.pageDocuments.get(pageId);
    const baseVersion = existing?.serverVersion ?? 1;
    const nextLocalRevision = (existing?.localRevision || 0) + 1;
    const searchText = extractPlainTextFromDoc(contentJson);
    const links = extractPageLinksFromDoc(contentJson);
    const now = new Date().toISOString();

    await safeIdbWrite(userId, async () => {
      const writeAll = async () => {
        await db.pageDocuments.put({
          id: existing?.id || pageId,
          pageId,
          userId,
          contentJson,
          searchText,
          schemaVersion: 1,
          serverVersion: baseVersion,
          localRevision: nextLocalRevision,
          updatedAt: now,
        });

        await db.pageLinks.where("sourcePageId").equals(pageId).delete();
        if (links.length > 0) {
          await db.pageLinks.bulkPut(
            links.map((l) => ({
              id: `${pageId}:${l.sourceBlockId}:${l.targetPageId}:${l.linkType}`,
              userId,
              sourcePageId: pageId,
              ...l,
            })),
          );
        }

        const page = await db.pages.get(pageId);
        if (page) {
          await db.pages.put({
            ...page,
            localRevision: (page.localRevision || 1) + 1,
            updatedAt: now,
          });
        }
      };

      if (typeof db.transaction === "function") {
        await db.transaction(
          "rw",
          db.pageDocuments,
          db.pageLinks,
          db.pages,
          writeAll,
        );
      } else {
        await writeAll();
      }
    });

    if (recordUndo && beforeDoc) {
      shouldRecordUndo = true;
    }

    const enqueued = await syncEngine.enqueueOp(userId, {
      entityType: "page_document",
      entityId: pageId,
      opType: "upsert_document",
      baseVersion,
      baseDoc: existing?.contentJson || null,
      localRevision: nextLocalRevision,
      payload: {
        id: existing?.id || pageId,
        pageId,
        contentJson,
        searchText,
        schemaVersion: 1,
      },
    });

    syncEngine.broadcastLocalUpdate?.({
      userId,
      entityType: "page_document",
      entityId: pageId,
      localRevision: nextLocalRevision,
    });

    return {
      localRevision: nextLocalRevision,
      baseVersion,
      op: enqueued,
    };
  });

  if (savedResult && shouldRecordUndo) {
    await pushUndoEntry(userId, {
      kind: "page_document",
      entityId: pageId,
      groupKey: atomic || popupEffects ? null : groupKey || `doc:${pageId}`,
      before: beforeDoc,
      after: contentJson,
      popupEffects: popupEffects || null,
    });
  }

  return savedResult;
}

export async function createPageSnapshotVersion(userId, pageId, reason = "interval") {
  const db = getLocalDb();
  if (!db || !userId || !pageId) return null;

  const [page, doc, popups, existingVersions] = await Promise.all([
    db.pages.get(pageId),
    db.pageDocuments.get(pageId),
    db.popupDocuments.where("[userId+sourceDocumentId]").equals([userId, pageId]).toArray(),
    db.pageVersions.where("pageId").equals(pageId).toArray(),
  ]);

  if (!page || !doc) return null;

  const latest = existingVersions.sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
  )[0];
  const versionId = crypto.randomUUID();
  const revisionNumber = (latest?.revisionNumber || 0) + 1;

  const versionRec = {
    id: versionId,
    userId,
    pageId,
    title: page.title || "",
    icon: page.icon || null,
    cover: page.cover || null,
    documentJson: structuredClone(doc.contentJson),
    popupsJson: structuredClone(popups),
    propertiesJson: structuredClone(page.propertiesJson || {}),
    reason,
    schemaVersion: 1,
    revisionNumber,
    createdAt: new Date().toISOString(),
  };

  await safeIdbWrite(userId, () => db.pageVersions.put(versionRec));
  await syncEngine.enqueueOp(userId, {
    entityType: "page_version",
    entityId: versionId,
    opType: "create_version",
    payload: versionRec,
  });

  return versionRec;
}

export async function restorePageFromVersion(userId, pageId, versionRec) {
  const db = getLocalDb();
  if (!db || !userId || !pageId || !versionRec) return;

  await updateLocalPageMeta(
    userId,
    pageId,
    {
      title: versionRec.title,
      icon: versionRec.icon,
      cover: versionRec.cover,
      propertiesJson: versionRec.propertiesJson || {},
    },
    { recordUndo: false },
  );

  await saveLocalPageDocument(userId, pageId, structuredClone(versionRec.documentJson), {
    recordUndo: false,
  });

  // Restore popup snapshots belonging to this page
  if (Array.isArray(versionRec.popupsJson)) {
    for (const pop of versionRec.popupsJson) {
      await db.popupDocuments.put({ ...pop, userId });
      await syncEngine.enqueueOp(userId, {
        entityType: "popup_document",
        entityId: pop.id,
        opType: "upsert_popup",
        baseVersion: pop.serverVersion ?? 1,
        payload: pop,
      });
    }
  }

  // Create a NEW revision (never erases subsequent history)
  return createPageSnapshotVersion(userId, pageId, "restore");
}

export async function createLocalDatabase({
  userId,
  parentPageId = null,
  inlineBlockId = null,
  title = "",
  lang = "ar",
}) {
  const db = getLocalDb();
  if (!db || !userId) return null;

  const databaseId = crypto.randomUUID();
  const now = new Date().toISOString();
  const database = {
    id: databaseId,
    userId,
    parentPageId,
    inlineBlockId,
    title: title || (lang === "ar" ? "قاعدة بيانات جديدة" : "New Database"),
    description: "",
    icon: { type: "emoji", value: "🗂️" },
    nextUniqueSeq: 1,
    deletedAt: null,
    serverVersion: 1,
    createdAt: now,
    updatedAt: now,
  };

  const titlePropId = crypto.randomUUID();
  const statusPropId = crypto.randomUUID();
  const tagsPropId = crypto.randomUUID();
  const datePropId = crypto.randomUUID();

  const properties = [
    {
      id: titlePropId,
      databaseId,
      userId,
      name: lang === "ar" ? "الاسم" : "Name",
      type: "title",
      config: {},
      order: 0,
    },
    {
      id: statusPropId,
      databaseId,
      userId,
      name: lang === "ar" ? "الحالة" : "Status",
      type: "status",
      config: {
        options: [
          { id: "todo", name: lang === "ar" ? "للتنفيذ" : "To-do", group: "todo", color: "gray" },
          { id: "in_progress", name: lang === "ar" ? "قيد التنفيذ" : "In Progress", group: "in_progress", color: "blue" },
          { id: "complete", name: lang === "ar" ? "مكتمل" : "Complete", group: "complete", color: "green" },
        ],
      },
      order: 1,
    },
    {
      id: tagsPropId,
      databaseId,
      userId,
      name: lang === "ar" ? "الوسوم" : "Tags",
      type: "multi_select",
      config: { options: [] },
      order: 2,
    },
    {
      id: datePropId,
      databaseId,
      userId,
      name: lang === "ar" ? "التاريخ" : "Date",
      type: "date",
      config: { includeTime: false, format: "YYYY-MM-DD" },
      order: 3,
    },
  ];

  const defaultViewConfig = {
    filters: { operator: "and", rules: [] },
    sorts: [],
    groupBy: null,
    visiblePropertyIds: properties.map((p) => p.id),
    cardPreview: "none",
    timelineScale: "week",
    datePropertyId: datePropId,
    calculations: {},
  };

  const views = [
    {
      id: crypto.randomUUID(),
      databaseId,
      userId,
      name: lang === "ar" ? "جدول" : "Table",
      type: "table",
      config: { ...defaultViewConfig },
      order: 0,
    },
    {
      id: crypto.randomUUID(),
      databaseId,
      userId,
      name: lang === "ar" ? "لوحة" : "Board",
      type: "board",
      config: { ...defaultViewConfig, groupBy: statusPropId },
      order: 1,
    },
  ];

  await safeIdbWrite(userId, async () => {
    await db.databases.put(database);
    await db.databaseProperties.bulkPut(properties);
    await db.databaseViews.bulkPut(views);
  });

  await syncEngine.enqueueOp(userId, {
    entityType: "database",
    entityId: databaseId,
    opType: "upsert_database",
    payload: database,
  });

  for (const prop of properties) {
    await syncEngine.enqueueOp(userId, {
      entityType: "database_property",
      entityId: prop.id,
      opType: "upsert_property",
      payload: prop,
    });
  }
  for (const view of views) {
    await syncEngine.enqueueOp(userId, {
      entityType: "database_view",
      entityId: view.id,
      opType: "upsert_view",
      payload: view,
    });
  }

  return { database, properties, views };
}

export function notifyLocalDataChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("nosha:data-changed"));
  }
}

export async function togglePinLocalPage(userId, pageId) {
  const db = getLocalDb();
  if (!db || !userId || !pageId) return null;
  const existing = await db.pages.get(pageId);
  if (!existing || existing.userId !== userId || existing.deletedAt) return null;
  const nextPinned = !Boolean(existing.appearance?.pinned);
  const updated = await updateLocalPageMeta(
    userId,
    pageId,
    {
      appearance: {
        ...(existing.appearance || { font: "default", smallText: false, fullWidth: false }),
        pinned: nextPinned,
        pinnedAt: nextPinned ? existing.appearance?.pinnedAt || Date.now() : null,
      },
    },
    { recordUndo: false },
  );
  notifyLocalDataChanged();
  return updated;
}

export async function duplicateLocalDatabase(userId, databaseId) {
  const db = getLocalDb();
  if (!db || !userId || !databaseId) return null;

  const sourceDb = await db.databases.get(databaseId);
  if (!sourceDb || sourceDb.userId !== userId) return null;

  const [sourceProps, sourceViews, allPages, allPopups] = await Promise.all([
    db.databaseProperties.where("databaseId").equals(databaseId).sortBy("order"),
    db.databaseViews.where("databaseId").equals(databaseId).sortBy("order"),
    db.pages.where("userId").equals(userId).toArray(),
    db.popupDocuments.where("userId").equals(userId).toArray(),
  ]);

  const newDbId = crypto.randomUUID();
  const now = new Date().toISOString();
  const newDb = {
    ...structuredClone(sourceDb),
    id: newDbId,
    userId,
    inlineBlockId: null,
    title: sourceDb.title ? `${sourceDb.title} (Copy)` : "Copy",
    nextUniqueSeq: 1,
    deletedAt: null,
    trashGroupId: null,
    serverVersion: 1,
    createdAt: now,
    updatedAt: now,
  };

  const propIdMap = new Map();
  const newProps = sourceProps.map((p) => {
    const nextId = crypto.randomUUID();
    propIdMap.set(p.id, nextId);
    return {
      ...structuredClone(p),
      id: nextId,
      databaseId: newDbId,
      userId,
    };
  });

  const newViews = sourceViews.map((v) => {
    const cfg = structuredClone(v.config || {});
    if (Array.isArray(cfg.visiblePropertyIds)) {
      cfg.visiblePropertyIds = cfg.visiblePropertyIds.map((pid) => propIdMap.get(pid) || pid);
    }
    if (cfg.groupBy && propIdMap.has(cfg.groupBy)) {
      cfg.groupBy = propIdMap.get(cfg.groupBy);
    }
    if (cfg.datePropertyId && propIdMap.has(cfg.datePropertyId)) {
      cfg.datePropertyId = propIdMap.get(cfg.datePropertyId);
    }
    if (Array.isArray(cfg.sorts)) {
      cfg.sorts = cfg.sorts.map((s) => ({
        ...s,
        propertyId: propIdMap.get(s.propertyId) || s.propertyId,
      }));
    }
    return {
      ...structuredClone(v),
      id: crypto.randomUUID(),
      databaseId: newDbId,
      userId,
      config: cfg,
    };
  });

  await safeIdbWrite(userId, async () => {
    await db.databases.put(newDb);
    if (newProps.length) await db.databaseProperties.bulkPut(newProps);
    if (newViews.length) await db.databaseViews.bulkPut(newViews);
  });

  await syncEngine.enqueueOp(userId, {
    entityType: "database",
    entityId: newDbId,
    opType: "upsert_database",
    payload: newDb,
  });
  for (const prop of newProps) {
    await syncEngine.enqueueOp(userId, {
      entityType: "database_property",
      entityId: prop.id,
      opType: "upsert_property",
      payload: prop,
    });
  }
  for (const view of newViews) {
    await syncEngine.enqueueOp(userId, {
      entityType: "database_view",
      entityId: view.id,
      opType: "upsert_view",
      payload: view,
    });
  }

  const sourceRecords = allPages.filter(
    (p) => p.databaseId === databaseId && !p.deletedAt,
  );
  for (const rec of sourceRecords) {
    const recDoc = await db.pageDocuments.get(rec.id);
    const recBlocks = Array.isArray(recDoc?.contentJson?.content)
      ? recDoc.contentJson.content
      : [];
    const mappedProps = {};
    for (const [k, val] of Object.entries(rec.propertiesJson || {})) {
      mappedProps[propIdMap.get(k) || k] = structuredClone(val);
    }
    const { clonedNodes, clonedPopups } = deepCloneBlocksWithPopups(
      recBlocks,
      allPopups.filter((pop) => pop.sourceDocumentId === rec.id),
      rec.id,
      userId,
    );
    const createdRec = await createLocalPage({
      userId,
      databaseId: newDbId,
      title: rec.title,
      icon: rec.icon,
      cover: rec.cover,
      contentJson: clonedNodes.length ? { type: "doc", content: clonedNodes } : null,
      propertiesJson: mappedProps,
      appearance: structuredClone(rec.appearance || {}),
    });
    if (createdRec?.page && clonedPopups.length) {
      for (const pop of clonedPopups) {
        const fixedPop = {
          ...pop,
          sourceDocumentId: pop.parentPopupDocumentId
            ? pop.sourceDocumentId
            : createdRec.page.id,
        };
        await db.popupDocuments.put(fixedPop);
        await syncEngine.enqueueOp(userId, {
          entityType: "popup_document",
          entityId: fixedPop.id,
          opType: "upsert_popup",
          baseVersion: 1,
          payload: fixedPop,
        });
      }
    }
  }

  notifyLocalDataChanged();
  return newDb;
}

export async function softDeleteLocalDatabase(userId, databaseId) {
  const db = getLocalDb();
  if (!db || !userId || !databaseId) return false;

  const existing = await db.databases.get(databaseId);
  if (!existing || existing.userId !== userId) return false;

  const now = new Date().toISOString();
  const trashGroupId = crypto.randomUUID();
  const allPages = await db.pages.where("userId").equals(userId).toArray();
  const dbPages = allPages.filter((p) => p.databaseId === databaseId);

  const deletedPageIds = dbPages.map((p) => p.id);

  await safeIdbWrite(userId, async () => {
    await db.databases.put({ ...existing, deletedAt: now, trashGroupId });
    for (const p of dbPages) {
      await db.pages.put({ ...p, deletedAt: now, trashGroupId });
      await db.recentPages.delete(`${userId}:${p.id}`).catch(() => {});
    }
  });

  await syncEngine.enqueueOp(userId, {
    entityType: "database",
    entityId: databaseId,
    opType: "delete_database_soft",
    payload: { trashGroupId },
  });

  notifyLocalDataChanged();
  return { ok: true, deletedPageIds };
}

export async function resolvePostDeleteRoute(userId, excludedPageIds = []) {
  const db = getLocalDb();
  if (!db || !userId) return "/";
  const [pages, recents] = await Promise.all([
    db.pages.where("userId").equals(userId).toArray(),
    db.recentPages.where("userId").equals(userId).toArray(),
  ]);
  const nextPageId = pickFallbackPageId(pages, recents, excludedPageIds);
  return nextPageId ? `/page/${nextPageId}` : "/";
}

export async function trackRecentPage(userId, pageId) {
  const db = getLocalDb();
  if (!db || !userId || !pageId) return;
  await db.recentPages
    .put({
      id: `${userId}:${pageId}`,
      userId,
      pageId,
      visitedAt: Date.now(),
    })
    .catch(() => {});
}
