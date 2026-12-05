"use client";

import Dexie from "dexie";

let draftDb = null;

function getIssueDraftDb() {
  if (typeof window === "undefined") return null;
  if (!draftDb) {
    draftDb = new Dexie("nosha_issue_drafts");
    draftDb.version(1).stores({
      drafts: "id",
      images: "id, draftId, createdAt",
    });
  }
  return draftDb;
}

const DEFAULT_DRAFT_ID = "active_issue_draft";

export async function loadIssueDraft() {
  const db = getIssueDraftDb();
  if (!db) return { title: "", description: "", images: [] };
  try {
    const [draft, images] = await Promise.all([
      db.drafts.get(DEFAULT_DRAFT_ID),
      db.images.where("draftId").equals(DEFAULT_DRAFT_ID).sortBy("createdAt"),
    ]);
    return {
      title: draft?.title || "",
      description: draft?.description || "",
      images: images || [],
    };
  } catch {
    return { title: "", description: "", images: [] };
  }
}

export async function saveIssueDraftMeta({ title, description }) {
  const db = getIssueDraftDb();
  if (!db) return;
  try {
    await db.drafts.put({
      id: DEFAULT_DRAFT_ID,
      title: String(title || ""),
      description: String(description || ""),
      updatedAt: Date.now(),
    });
  } catch {
    // Ignore IDB quota errors
  }
}

export async function saveIssueDraftImage({ id, file }) {
  const db = getIssueDraftDb();
  if (!db || !id || !file) return;
  try {
    await db.images.put({
      id,
      draftId: DEFAULT_DRAFT_ID,
      blob: file,
      name: file.name || "screenshot.png",
      type: file.type || "image/png",
      size: file.size || 0,
      createdAt: Date.now(),
    });
  } catch {
    // Ignore IDB quota errors
  }
}

export async function deleteIssueDraftImage(id) {
  const db = getIssueDraftDb();
  if (!db || !id) return;
  try {
    await db.images.delete(id);
  } catch {
    // ignore
  }
}

export async function clearIssueDraft() {
  const db = getIssueDraftDb();
  if (!db) return;
  try {
    await Promise.all([
      db.drafts.delete(DEFAULT_DRAFT_ID),
      db.images.where("draftId").equals(DEFAULT_DRAFT_ID).delete(),
    ]);
  } catch {
    // ignore
  }
}
