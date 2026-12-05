/**
 * Notebook (Page Container) Width Geometry Helpers
 *
 * - Default width: 2/3 of workspace width (leaves 1/3 empty across right & left margins).
 * - Maximum width: 3/4 of workspace width (leaves at least 1/4 empty across right & left margins).
 * - Minimum width: never shrinks below the classic 708px width (or 1/3 of workspace on ultrawide monitors).
 */

export const NOTEBOOK_MIN_WIDTH_PX = 708;
export const NOTEBOOK_MIN_RATIO = 1 / 3;
export const NOTEBOOK_DEFAULT_RATIO = 2 / 3;
export const NOTEBOOK_MAX_RATIO = 3 / 4;

/**
 * Computes pixel and ratio bounds for a given workspace width (distance from sidebar edge to page end).
 */
export function getNotebookWidthBounds(workspaceWidth) {
  if (!Number.isFinite(workspaceWidth) || workspaceWidth < 768) {
    const fallback =
      Number.isFinite(workspaceWidth) && workspaceWidth > 0
        ? Math.round(workspaceWidth)
        : NOTEBOOK_MIN_WIDTH_PX;
    return {
      isCompactViewport: true,
      minPx: fallback,
      defaultPx: fallback,
      maxPx: fallback,
      minRatio: 1,
      defaultRatio: 1,
      maxRatio: 1,
    };
  }

  const safeW = Math.round(workspaceWidth);
  const minFloorPx = Math.min(
    safeW - 32,
    Math.max(NOTEBOOK_MIN_WIDTH_PX, Math.round(safeW * NOTEBOOK_MIN_RATIO)),
  );
  const rawMaxPx = Math.round(safeW * NOTEBOOK_MAX_RATIO);
  const maxPx = Math.max(minFloorPx, rawMaxPx);
  const minPx = Math.min(minFloorPx, maxPx);
  const rawDefaultPx = Math.round(safeW * NOTEBOOK_DEFAULT_RATIO);
  const defaultPx = Math.min(maxPx, Math.max(minPx, rawDefaultPx));

  return {
    isCompactViewport: false,
    minPx,
    defaultPx,
    maxPx,
    minRatio: Number((minPx / safeW).toFixed(4)),
    defaultRatio: Number((defaultPx / safeW).toFixed(4)),
    maxRatio: Number((maxPx / safeW).toFixed(4)),
  };
}

/**
 * Clamps an arbitrary desired pixel width into [minPx, maxPx] for `workspaceWidth`.
 */
export function clampNotebookWidthPx(desiredPx, workspaceWidth) {
  const bounds = getNotebookWidthBounds(workspaceWidth);
  if (bounds.isCompactViewport) return bounds.defaultPx;
  const numeric = Number.isFinite(desiredPx)
    ? Math.round(desiredPx)
    : bounds.defaultPx;
  return Math.min(bounds.maxPx, Math.max(bounds.minPx, numeric));
}

/**
 * Resolves the active notebook pixel width and ratio from `page.appearance` and `workspaceWidth`.
 */
export function resolveNotebookWidth(appearance, workspaceWidth) {
  const bounds = getNotebookWidthBounds(workspaceWidth);
  if (bounds.isCompactViewport) {
    return {
      isCompactViewport: true,
      widthPx: null,
      widthRatio: NOTEBOOK_DEFAULT_RATIO,
      bounds,
    };
  }

  const savedRatio = Number(appearance?.widthRatio);
  let targetRatio;
  if (Number.isFinite(savedRatio) && savedRatio > 0) {
    targetRatio = savedRatio;
  } else if (appearance?.fullWidth) {
    targetRatio = NOTEBOOK_MAX_RATIO;
  } else {
    targetRatio = NOTEBOOK_DEFAULT_RATIO;
  }

  const widthPx = clampNotebookWidthPx(workspaceWidth * targetRatio, workspaceWidth);
  const widthRatio = Number((widthPx / workspaceWidth).toFixed(4));

  return {
    isCompactViewport: false,
    widthPx,
    widthRatio,
    bounds,
  };
}

/**
 * Computes normalized 0..100 object-position coordinates when dragging a cover image directly.
 */
export function computeCoverDragPosition(
  startPos,
  dx,
  dy,
  containerWidth,
  containerHeight,
) {
  const startX = Number.isFinite(startPos?.posX) ? startPos.posX : 50;
  const startY = Number.isFinite(startPos?.posY) ? startPos.posY : 50;
  const safeW = Math.max(1, Number(containerWidth) || 1);
  const safeH = Math.max(1, Number(containerHeight) || 1);
  const rawX = startX - ((Number(dx) || 0) / safeW) * 100;
  const rawY = startY - ((Number(dy) || 0) / safeH) * 100;
  return {
    posX: Math.min(100, Math.max(0, Number(rawX.toFixed(2)))),
    posY: Math.min(100, Math.max(0, Number(rawY.toFixed(2)))),
  };
}
