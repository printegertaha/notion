"use client";

import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { safeIdbWrite } from "@/lib/local/vault.js";
import {
  ALLOWED_IMAGE_MIMES,
  getMaxUploadSizeBytes,
} from "@/lib/storage/config.js";

const signedUrlCache = new Map();
const objectUrlCache = new Map();
let sharedAssetResolver = null;

/**
 * Registers a scoped read-only asset URL resolver (used on `/s/[token]` public shares
 * so images, covers, icons, and files resolve via `/api/share/[token]/assets/[assetId]`).
 */
export function setSharedAssetResolver(resolverFn) {
  sharedAssetResolver = typeof resolverFn === "function" ? resolverFn : null;
}

export function clearSharedAssetResolver() {
  sharedAssetResolver = null;
}

export function clearAssetUrlCaches() {
  signedUrlCache.clear();
  for (const url of objectUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  objectUrlCache.clear();
}

async function computeSha256(file) {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

async function readImageDimensions(file) {
  if (!file.type?.startsWith("image/")) return { width: null, height: null };
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth || null, height: img.naturalHeight || null });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve({ width: null, height: null });
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

/**
 * Local-first asset uploader:
 * Validates image MIME (when `kind === "image"`) or allows any non-HTML/SVG file attachment (`kind === "file"`),
 * saves Blob to IndexedDB pendingAssets, returns an immediate preview URL, and triggers background sync when online.
 */
export async function queueAndUploadAsset(userId, file, { kind = "image" } = {}) {
  const normalizedMime =
    String(file?.type || "").trim().toLowerCase() || "application/octet-stream";

  if (kind === "image" && !ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
    throw new Error(
      "Unsupported file type. Only JPEG, PNG, WebP, GIF, and AVIF images are allowed.",
    );
  }

  const maxBytes = getMaxUploadSizeBytes();
  if (file.size > maxBytes || file.size <= 0) {
    throw new Error(`File exceeds maximum size of ${Math.round(maxBytes / (1024 * 1024))} MB`);
  }

  const assetId = crypto.randomUUID();
  const [checksum, dims] = await Promise.all([
    computeSha256(file),
    readImageDimensions(file),
  ]);

  const db = getLocalDb();
  const pendingRec = {
    id: assetId,
    userId,
    kind: kind === "image" ? "image" : "file",
    blob: file,
    fileName: file.name || "file",
    mimeType: normalizedMime,
    size: file.size,
    checksum,
    width: dims.width,
    height: dims.height,
    createdAt: Date.now(),
  };

  if (db) {
    await safeIdbWrite(userId, () => db.pendingAssets.put(pendingRec));
  }

  const previewUrl = URL.createObjectURL(file);
  objectUrlCache.set(assetId, previewUrl);

  if (typeof navigator === "undefined" || navigator.onLine !== false) {
    syncEngine.uploadPendingAssets(userId).catch(() => {});
  }

  return {
    assetId,
    previewUrl,
    fileName: pendingRec.fileName,
    mimeType: pendingRec.mimeType,
    size: pendingRec.size,
    width: dims.width,
    height: dims.height,
  };
}

/**
 * Resolves a display URL for an assetId: checks local pending Blob first,
 * then short-lived signed URL cache or /api/assets/[assetId]/url.
 */
export async function resolveAssetUrl(assetId, { download = false } = {}) {
  if (!assetId) return null;

  if (sharedAssetResolver) {
    try {
      const overrideUrl = await sharedAssetResolver(assetId, { download });
      if (overrideUrl) {
        return { url: overrideUrl, isPendingLocal: false };
      }
    } catch {
      // fall through
    }
  }

  if (!download && objectUrlCache.has(assetId)) {
    return { url: objectUrlCache.get(assetId), isPendingLocal: true };
  }

  const db = getLocalDb();
  if (db) {
    const pending = await db.pendingAssets.get(assetId);
    if (pending?.blob) {
      const objUrl = URL.createObjectURL(pending.blob);
      objectUrlCache.set(assetId, objUrl);
      return { url: objUrl, isPendingLocal: true };
    }
  }

  const cacheKey = `${assetId}:${download ? "dl" : "view"}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 15000) {
    return { url: cached.url, isPendingLocal: false };
  }

  try {
    const res = await fetch(
      `/api/assets/${encodeURIComponent(assetId)}/url${download ? "?download=1" : ""}`,
      { cache: "no-store" },
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.signedUrl) {
      signedUrlCache.set(cacheKey, {
        url: data.signedUrl,
        expiresAt: Date.now() + (data.expiresIn || 300) * 1000,
      });
      return { url: data.signedUrl, isPendingLocal: false };
    }
  } catch {
    // offline
  }

  return null;
}
