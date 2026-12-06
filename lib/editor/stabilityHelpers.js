/**
 * Shallow-compare two slash trigger objects to avoid redundant React state updates
 * on every ProseMirror transaction.
 */
export function isSameSlashTrigger(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.from === b.from &&
    a.to === b.to &&
    a.query === b.query &&
    a.kind === b.kind
  );
}

/**
 * Decide whether an async page reload from IndexedDB / network should overwrite
 * the current PageWorkspace state.
 */
export function shouldAcceptLoadedPage({
  requestSeq,
  latestSeq,
  startLocalVersion,
  currentLocalVersion,
  pendingLocalWrites,
  isTitleComposing,
  hasExistingPage,
}) {
  if (requestSeq !== latestSeq) {
    return { accept: false, acceptPageMeta: false };
  }

  if (
    hasExistingPage &&
    (startLocalVersion !== currentLocalVersion ||
      pendingLocalWrites > 0 ||
      isTitleComposing)
  ) {
    return { accept: true, acceptPageMeta: false };
  }

  return { accept: true, acceptPageMeta: true };
}

/**
 * Immutably update the matching breadcrumb entry when local page title or icon changes.
 */
export function applyBreadcrumbPatch(breadcrumbs, pageId, patch) {
  if (!Array.isArray(breadcrumbs) || !pageId || !patch) return breadcrumbs;
  const hasTitle = "title" in patch;
  const hasIcon = "icon" in patch;
  if (!hasTitle && !hasIcon) return breadcrumbs;

  let changed = false;
  const next = breadcrumbs.map((crumb) => {
    if (crumb.id !== pageId) return crumb;
    changed = true;
    return {
      ...crumb,
      ...(hasTitle ? { title: patch.title } : {}),
      ...(hasIcon ? { icon: patch.icon } : {}),
    };
  });

  return changed ? next : breadcrumbs;
}

/**
 * Captures the current ProseMirror selection anchored to the enclosing block's
 * stable `attrs.id` and relative text offsets so external merges / conflict
 * resolutions can preserve cursor position without jumping.
 */
export function captureBlockRelativeSelection(editor) {
  if (!editor?.state?.selection) return null;
  const { selection, doc } = editor.state;
  const { $from, $to } = selection;

  let blockId = null;
  let blockStart = null;
  for (let d = $from.depth; d >= 1; d--) {
    const node = $from.node(d);
    if (node?.attrs?.id) {
      blockId = node.attrs.id;
      blockStart = $from.start(d);
      break;
    }
  }

  return {
    blockId,
    fromOffset: blockStart !== null ? Math.max(0, $from.pos - blockStart) : null,
    toOffset:
      blockStart !== null && $from.sameParent($to)
        ? Math.max(0, $to.pos - blockStart)
        : null,
    absFrom: selection.from,
    absTo: selection.to,
    docSize: doc.content.size,
  };
}

/**
 * Resolves a captured block-relative selection against a newly applied ProseMirror doc.
 * Returns `{ from, to }` clamped safely within valid document bounds.
 */
export function resolveRestoredSelectionRange(doc, saved) {
  if (!doc || !saved) return null;
  const maxPos = Math.max(1, doc.content.size);

  if (saved.blockId && saved.fromOffset !== null) {
    let foundStart = null;
    let foundEnd = null;
    doc.descendants((node, pos) => {
      if (foundStart !== null) return false;
      if (node?.attrs?.id === saved.blockId) {
        foundStart = pos + 1;
        foundEnd = pos + node.nodeSize - 1;
        return false;
      }
      return true;
    });

    if (foundStart !== null && foundEnd !== null) {
      const from = Math.min(foundEnd, Math.max(foundStart, foundStart + saved.fromOffset));
      const to =
        saved.toOffset !== null
          ? Math.min(foundEnd, Math.max(from, foundStart + saved.toOffset))
          : from;
      return { from, to };
    }
  }

  const from = Math.min(maxPos, Math.max(1, saved.absFrom ?? 1));
  const to = Math.min(maxPos, Math.max(from, saved.absTo ?? from));
  return { from, to };
}
