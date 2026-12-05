import { sanitizeFilename } from "@/lib/storage/config.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Image MIME types permitted in `nosha-private`.
 * SVG is explicitly excluded to prevent stored XSS payloads inside image uploads.
 */
export const ALLOWED_BUCKET_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

export function isValidUuid(value) {
  return typeof value === "string" && UUID_REGEX.test(value);
}

export function buildUserAssetPath(userId, assetId, originalName) {
  const safeName = sanitizeFilename(originalName);
  return `users/${userId}/${assetId}/${safeName}`;
}

export function isPathOwnedByUser(storagePath, userId, assetId = null) {
  if (typeof storagePath !== "string" || !userId) return false;
  if (storagePath.includes("..") || storagePath.includes("\\")) return false;
  const prefix = assetId ? `users/${userId}/${assetId}/` : `users/${userId}/`;
  return storagePath.startsWith(prefix);
}

/**
 * Inspects actual file header magic bytes to determine real image MIME type.
 * Rejects SVG, XML, HTML, scripts, PDFs, or spoofed payloads by returning null.
 *
 * @param {Uint8Array | Buffer} bytes
 * @returns {"image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif" | null}
 */
export function detectImageMimeFromBytes(bytes) {
  if (!bytes || bytes.length < 12) return null;

  // Reject text/markup headers (e.g. <svg, <?xml, <!DOCTYPE, <html)
  let headStr = "";
  const headLen = Math.min(bytes.length, 64);
  for (let i = 0; i < headLen; i++) {
    headStr += String.fromCharCode(bytes[i]);
  }
  const trimmedHead = headStr.trimStart().toLowerCase();
  if (
    trimmedHead.startsWith("<svg") ||
    trimmedHead.startsWith("<?xml") ||
    trimmedHead.startsWith("<!doctype") ||
    trimmedHead.startsWith("<html")
  ) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // GIF: GIF87a or GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // AVIF: ....ftypavif or ....ftypavis
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x61 &&
    bytes[9] === 0x76 &&
    bytes[10] === 0x69 &&
    (bytes[11] === 0x66 || bytes[11] === 0x73)
  ) {
    return "image/avif";
  }

  return null;
}
