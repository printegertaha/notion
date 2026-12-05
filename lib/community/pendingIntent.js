"use client";

const STORAGE_KEY = "nosha_pending_intent";
const MAX_AGE_MS = 15 * 60 * 1000;

/**
 * Validates that a redirect target is a safe relative internal path (prevents open redirects).
 */
export function getSafeNextPath(raw, fallback = "/") {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }
  return trimmed;
}

export function savePendingIntent(intentObj) {
  if (typeof window === "undefined" || !intentObj) return;
  try {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...intentObj, ts: Date.now() }),
    );
  } catch {
    // ignore storage errors
  }
}

export function peekPendingIntent() {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (Date.now() - Number(parsed.ts || 0) > MAX_AGE_MS) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function consumePendingIntent(matchFilter = null) {
  const intent = peekPendingIntent();
  if (!intent) return null;
  if (typeof matchFilter === "function" && !matchFilter(intent)) {
    return null;
  }
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  return intent;
}

/**
 * Builds a Preview-First Auth login redirect URL preserving return path and intent.
 */
export function buildAuthRedirectUrl({ next, intent, payload = {} }) {
  const safeNext = getSafeNextPath(next, "/");
  if (intent) {
    savePendingIntent({ intent, next: safeNext, ...payload });
  }
  const params = new URLSearchParams();
  params.set("next", safeNext);
  if (intent) params.set("intent", intent);
  return `/login?${params.toString()}`;
}
