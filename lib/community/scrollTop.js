/**
 * Returns true if a click event is a modified navigation (new tab / window / middle click)
 * that should be left to the browser's default anchor handling.
 */
export function isModifiedClickEvent(event) {
  if (!event) return false;
  return Boolean(
    event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (typeof event.button === "number" && event.button !== 0),
  );
}

/**
 * Scrolls the Media page vertically back to exact y = 0,
 * respecting prefers-reduced-motion when smooth scrolling is requested.
 */
export function scrollMediaPageToTop({ smooth = false, win, doc } = {}) {
  const targetWin = win ?? (typeof window !== "undefined" ? window : null);
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : null);
  if (!targetWin) return;

  const prefersReducedMotion = Boolean(
    targetWin.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
  );
  const behavior = smooth && !prefersReducedMotion ? "smooth" : "auto";

  if (typeof targetWin.scrollTo === "function") {
    targetWin.scrollTo({ top: 0, left: 0, behavior });
  }

  if (behavior === "auto" && targetDoc) {
    if (targetDoc.scrollingElement) {
      targetDoc.scrollingElement.scrollTop = 0;
    }
    if (targetDoc.documentElement) {
      targetDoc.documentElement.scrollTop = 0;
    }
    if (targetDoc.body) {
      targetDoc.body.scrollTop = 0;
    }
  }
}
