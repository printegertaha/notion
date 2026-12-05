export const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export const BLOCKED_ACTIVE_MIMES = new Set([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
]);

/**
 * Active `nosha-private` Supabase Storage bucket permits images by default,
 * while local-first file blocks support any non-HTML/SVG file attachment.
 */
export const ALLOWED_MEDIA_MIMES = new Set([...ALLOWED_IMAGE_MIMES]);

/**
 * Central single source of truth for file upload limits.
 * Reads MAX_UPLOAD_FILE_SIZE_MB from env (defaults to 25 MB, capped at 25 MB to match bucket).
 */
export function getMaxUploadSizeBytes() {
  const raw =
    typeof process !== "undefined" ? process.env.MAX_UPLOAD_FILE_SIZE_MB : undefined;
  const mb = Number(raw || 25);
  const safeMb = Number.isFinite(mb) && mb > 0 ? Math.min(mb, 25) : 25;
  return safeMb * 1024 * 1024;
}

export function sanitizeFilename(name) {
  const base = String(name || "file")
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 120);
  return base || "file";
}
