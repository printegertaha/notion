/**
 * Pure base64url cursor encoding/decoding for keyset pagination.
 */
export function encodeCursor(payload) {
  if (!payload || typeof payload !== "object") return null;
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeCursor(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
