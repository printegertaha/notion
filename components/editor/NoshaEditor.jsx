"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { createNoshaExtensions } from "@/lib/editor/createExtensions.js";
import { matchEditorShortcut } from "@/lib/editor/shortcuts.js";
import {
  performRedo,
  performUndo,
  subscribeUndoEvents,
} from "@/lib/local/undoManager.js";
import {
  createPageSnapshotVersion,
  saveLocalPageDocument,
} from "@/lib/local/actions.js";
import { sanitizeAndMigrateDocument } from "@/lib/editor/schemaMigration.js";
import {
  getActiveSlashTrigger,
  slashTriggerPluginKey,
} from "@/lib/editor/extensions/slashTrigger.js";
import { queueAndUploadAsset } from "@/lib/storage/uploader.js";
import {
  importHtmlToTiptap,
  importMarkdownToTiptap,
} from "@/lib/importExport/markdownImporter.js";
import {
  isSessionPayloadFresh,
  NOSHA_CLIPBOARD_MIME,
  resolveClipboardPaste,
} from "@/lib/editor/clipboard.js";
import { pasteNodesIntoDoc } from "@/lib/editor/blockTree.js";
import { hasRemovedBlockIds } from "@/lib/editor/popupHelpers.js";
import {
  captureBlockRelativeSelection,
  isSameSlashTrigger,
  resolveRestoredSelectionRange,
} from "@/lib/editor/stabilityHelpers.js";
import { TextSelection } from "@tiptap/pm/state";
import { pruneOrphanedPopupsForDocument } from "@/lib/local/popupCleanup.js";
import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  extractPlainTextFromDoc,
  mergeTiptapDocuments,
  stableStringify,
} from "@/lib/sync/mergeDocuments.js";
import FormattingToolbar from "@/components/editor/FormattingToolbar.jsx";
import SlashCommandMenu from "@/components/editor/SlashCommandMenu.jsx";
import BlockControls from "@/components/editor/BlockControls.jsx";
import PageSearchBar from "@/components/editor/PageSearchBar.jsx";

function looksLikeMarkdown(text) {
  if (!text || typeof text !== "string") return false;
  return /^(#{1,6}\s|[-*+]\s|\d+\.\s|```|>\s|<details>|---)/m.test(text);
}

export default function NoshaEditor({
  documentId,
  initialDoc,
  isPopup = false,
  parentPopupId = null,
  onSavePopupDoc,
  readOnly = false,
}) {
  const { user, t } = useApp();
  const [slashTrigger, setSlashTrigger] = useState(null);
  const slashKeyHandlerRef = useRef(null);
  const safeInitialDoc = useMemo(
    () => sanitizeAndMigrateDocument(initialDoc),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [documentId],
  );

  const lastDocRef = useRef(safeInitialDoc);
  const applyingExternalRef = useRef(false);
  const lastIntervalSnapshotRef = useRef(0);
  const idleTimerRef = useRef(null);
  const editorRef = useRef(null);
  const isComposingRef = useRef(false);
  const pendingExternalContentRef = useRef(null);
  const pendingPersistAfterCompositionRef = useRef(false);
  const compositionFlushTimerRef = useRef(null);

  useEffect(() => {
    lastDocRef.current = safeInitialDoc;
    if (lastIntervalSnapshotRef.current === 0) {
      lastIntervalSnapshotRef.current = Date.now();
    }
  }, [safeInitialDoc]);

  const persistDocument = useCallback(
    async (nextDoc, { recordUndo = true } = {}) => {
      const uid = user?.id;
      if (!uid || !documentId) return;
      const beforeDoc = lastDocRef.current;
      lastDocRef.current = nextDoc;

      if (isPopup && onSavePopupDoc) {
        await onSavePopupDoc(nextDoc, { recordUndo, beforeDoc });
        if (hasRemovedBlockIds(beforeDoc, nextDoc)) {
          await pruneOrphanedPopupsForDocument(uid, documentId, nextDoc);
        }
        return;
      }

      await saveLocalPageDocument(uid, documentId, nextDoc, {
        recordUndo,
        beforeDoc,
      });
      if (hasRemovedBlockIds(beforeDoc, nextDoc)) {
        await pruneOrphanedPopupsForDocument(uid, documentId, nextDoc);
      }

      // Notion-like Version History cadence: ~10 min during active edits + ~2 min after idle
      const now = Date.now();
      if (now - lastIntervalSnapshotRef.current >= 10 * 60 * 1000) {
        lastIntervalSnapshotRef.current = now;
        createPageSnapshotVersion(uid, documentId, "interval").catch(() => {});
      }
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => {
        createPageSnapshotVersion(uid, documentId, "idle").catch(() => {});
      }, 2 * 60 * 1000);
    },
    [documentId, isPopup, onSavePopupDoc, user],
  );

  const latestRef = useRef({
    userId: user?.id,
    documentId,
    persistDocument,
  });

  useEffect(() => {
    latestRef.current = {
      userId: user?.id,
      documentId,
      persistDocument,
    };
  }, [user?.id, documentId, persistDocument]);

  const applyExternalContent = useCallback(
    (nextContent, targetEditor = editorRef.current, { preserveSelection = true } = {}) => {
      if (!targetEditor || targetEditor.isDestroyed || !nextContent) return;
      if (isComposingRef.current || targetEditor.view?.composing) {
        pendingExternalContentRef.current = nextContent;
        return;
      }
      const savedSel = preserveSelection
        ? captureBlockRelativeSelection(targetEditor)
        : null;
      const wasFocused = Boolean(targetEditor.isFocused);

      pendingExternalContentRef.current = null;
      pendingPersistAfterCompositionRef.current = false;
      applyingExternalRef.current = true;
      try {
        lastDocRef.current = nextContent;
        targetEditor.commands.setContent(nextContent, { emitUpdate: false });
        if (savedSel && targetEditor.state?.doc && targetEditor.view) {
          const range = resolveRestoredSelectionRange(targetEditor.state.doc, savedSel);
          if (range) {
            try {
              const $from = targetEditor.state.doc.resolve(range.from);
              const $to = targetEditor.state.doc.resolve(range.to);
              const nextSel = TextSelection.between($from, $to);
              const tr = targetEditor.state.tr
                .setSelection(nextSel)
                .setMeta("preventUpdate", true);
              targetEditor.view.dispatch(tr);
              if (wasFocused && !targetEditor.isFocused) {
                targetEditor.view.focus();
              }
            } catch {
              // fallback safely if position cannot hold a TextSelection
            }
          }
        }
      } finally {
        applyingExternalRef.current = false;
      }
    },
    [],
  );

  const extensions = useMemo(
    () => createNoshaExtensions({ placeholderText: t.editor.placeholder }),
    [t.editor.placeholder],
  );

  const editorProps = useMemo(
    () => ({
      attributes: {
        class: "nosha-prosemirror",
      },
      handleDOMEvents: {
        compositionstart: () => {
          isComposingRef.current = true;
          if (compositionFlushTimerRef.current) {
            clearTimeout(compositionFlushTimerRef.current);
            compositionFlushTimerRef.current = null;
          }
          return false;
        },
        compositionend: (view) => {
          isComposingRef.current = false;
          if (compositionFlushTimerRef.current) {
            clearTimeout(compositionFlushTimerRef.current);
          }
          compositionFlushTimerRef.current = setTimeout(() => {
            compositionFlushTimerRef.current = null;
            const ed = editorRef.current;
            if (!ed || ed.isDestroyed || isComposingRef.current || view.composing) {
              return;
            }
            if (pendingExternalContentRef.current) {
              const pendingDoc = pendingExternalContentRef.current;
              pendingExternalContentRef.current = null;
              pendingPersistAfterCompositionRef.current = false;
              applyExternalContent(pendingDoc, ed);
              return;
            }
            if (pendingPersistAfterCompositionRef.current) {
              pendingPersistAfterCompositionRef.current = false;
              latestRef.current.persistDocument(ed.getJSON(), {
                recordUndo: true,
              });
            }
          }, 0);
          return false;
        },
      },
      handleKeyDown: (view, event) => {
        if (
          event.isComposing ||
          event.keyCode === 229 ||
          isComposingRef.current ||
          view.composing
        ) {
          return false;
        }

        if (slashKeyHandlerRef.current && slashKeyHandlerRef.current(event)) {
          event.preventDefault();
          return true;
        }

        const { userId } = latestRef.current;
        const ed = editorRef.current;
        const action = matchEditorShortcut(event);
        if (action) {
          if (action === "undo" && userId) {
            event.preventDefault();
            performUndo(userId);
            return true;
          }
          if (action === "redo" && userId) {
            event.preventDefault();
            performRedo(userId);
            return true;
          }
          if (action === "slash_menu") {
            event.preventDefault();
            ed?.chain().focus().insertContent("/").run();
            return true;
          }
          if (action === "bold") {
            event.preventDefault();
            ed?.chain().focus().toggleBold().run();
            return true;
          }
          if (action === "open_block_popup") {
            event.preventDefault();
            view.dom.dispatchEvent(
              new CustomEvent("nosha:open-block-popup-shortcut", {
                bubbles: false,
              }),
            );
            return true;
          }
          if (action.startsWith("heading_")) {
            event.preventDefault();
            const level = Number(action.split("_")[1]);
            ed?.chain().focus().setHeading({ level }).run();
            return true;
          }
          if (action.startsWith("toggle_heading_")) {
            event.preventDefault();
            const level = Number(action.split("_")[2]);
            ed?.chain().focus().setToggleHeading(level).run();
            return true;
          }
        }

        return false;
      },
      handlePaste: (_view, event) => {
        const dt = event.clipboardData;
        if (!dt) return false;

        const {
          userId,
          documentId: activeDocId,
          persistDocument: persist,
        } = latestRef.current;
        const ed = editorRef.current;

        // 1. Image paste via Ctrl+V
        const files = Array.from(dt.files || []);
        const imageFile = files.find((f) => f.type?.startsWith("image/"));
        if (imageFile && userId) {
          event.preventDefault();
          queueAndUploadAsset(userId, imageFile).then((uploaded) => {
            editorRef.current
              ?.chain()
              .focus()
              .insertContent({
                type: "imageBlock",
                attrs: {
                  id: crypto.randomUUID(),
                  assetId: uploaded.assetId,
                  fileName: uploaded.fileName,
                  widthPercent: 100,
                  aspectLocked: true,
                  align: "center",
                },
              })
              .run();
          });
          return true;
        }

        // 2. Internal Nosha block clipboard payload (Copy / Cut) — lossless full-block paste
        const clipPlain = dt.getData("text/plain");
        const directMime = dt.getData(NOSHA_CLIPBOARD_MIME);
        const internalJson =
          directMime ||
          (() => {
            try {
              const stored = sessionStorage.getItem(NOSHA_CLIPBOARD_MIME);
              return isSessionPayloadFresh(stored, clipPlain) ? stored : null;
            } catch {
              return null;
            }
          })();

        if (internalJson && userId && ed) {
          try {
            const pasted = resolveClipboardPaste({
              rawJson: internalJson,
              targetPageId: activeDocId,
              userId,
            });
            if (pasted.nodes.length > 0) {
              event.preventDefault();
              const db = getLocalDb();
              if (db && pasted.popups.length > 0) {
                void (async () => {
                  for (const pop of pasted.popups) {
                    const targetPop = {
                      ...pop,
                      sourceDocumentId: pop.parentPopupDocumentId
                        ? pop.sourceDocumentId
                        : activeDocId,
                    };
                    await db.popupDocuments.put(targetPop);
                    await syncEngine.enqueueOp(userId, {
                      entityType: "popup_document",
                      entityId: targetPop.id,
                      opType: "upsert_popup",
                      baseVersion: 1,
                      baseDoc: targetPop.contentJson || null,
                      baseMeta: { title: targetPop.title || "" },
                      payload: targetPop,
                    });
                  }
                })();
              }
              const json = ed.getJSON();
              const { $from } = ed.state.selection;
              let cursorBlockId = null;
              for (let d = $from.depth; d >= 1; d--) {
                const candidate = $from.node(d);
                if (candidate?.attrs?.id) {
                  cursorBlockId = candidate.attrs.id;
                  break;
                }
              }
              const { doc: nextDoc } = pasteNodesIntoDoc(json, {
                cursorBlockId,
                nodes: pasted.nodes,
              });
              ed.commands.setContent(nextDoc, { emitUpdate: false });
              void persist(nextDoc, { recordUndo: true });
              return true;
            }
          } catch {
            // fall through to standard HTML/Markdown paste
          }
        }

        // 3. AI / External rich HTML paste
        const html = dt.getData("text/html");
        const plain = dt.getData("text/plain");
        if (html && html.trim().length > 0 && /<(h[1-6]|details|pre|ul|ol|table|blockquote|strong)/i.test(html)) {
          event.preventDefault();
          const imported = importHtmlToTiptap(html);
          if (imported.documentJson?.content?.length) {
            ed?.chain().focus().insertContent(imported.documentJson.content).run();
            return true;
          }
        }

        // 4. Markdown plain text paste
        if (plain && looksLikeMarkdown(plain)) {
          event.preventDefault();
          const imported = importMarkdownToTiptap(plain);
          if (imported.documentJson?.content?.length) {
            ed?.chain().focus().insertContent(imported.documentJson.content).run();
            return true;
          }
        }

        return false;
      },
      handleDrop: (_view, event) => {
        const file = event.dataTransfer?.files?.[0];
        const { userId } = latestRef.current;
        if (file?.type?.startsWith("image/") && userId) {
          event.preventDefault();
          queueAndUploadAsset(userId, file).then((uploaded) => {
            editorRef.current
              ?.chain()
              .focus()
              .insertContent({
                type: "imageBlock",
                attrs: {
                  id: crypto.randomUUID(),
                  assetId: uploaded.assetId,
                  fileName: uploaded.fileName,
                  widthPercent: 100,
                  aspectLocked: true,
                  align: "center",
                },
              })
              .run();
          });
          return true;
        }
        return false;
      },
    }),
    [applyExternalContent],
  );

  const editor = useEditor({
    extensions,
    content: safeInitialDoc,
    editable: !readOnly,
    immediatelyRender: false,
    editorProps,
    onUpdate: ({ editor: ed }) => {
      if (applyingExternalRef.current) return;
      if (isComposingRef.current || ed.view?.composing) {
        pendingPersistAfterCompositionRef.current = true;
        return;
      }
      pendingPersistAfterCompositionRef.current = false;
      const nextDoc = ed.getJSON();
      latestRef.current.persistDocument(nextDoc, { recordUndo: true });
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(() => {
    if (editor && !editor.isDestroyed && editor.isEditable !== !readOnly) {
      editor.setEditable(!readOnly, false);
    }
  }, [editor, readOnly]);

  // Subscribe to UndoManager, Server MergedDoc, Cross-Tab Updates & Conflict Resolution
  // (never resets content on normal same-tab Server ACK without mergedDoc!)
  useEffect(() => {
    const expectedKind = isPopup ? "popup_document" : "page_document";
    const unsubUndo = subscribeUndoEvents((ev) => {
      if (!editor || ev.entityId !== documentId || ev.kind !== expectedKind) return;
      const nextContent = isPopup ? ev.state?.contentJson || ev.state : ev.state;
      if (!nextContent) return;
      applyExternalContent(nextContent, editor, { preserveSelection: true });
    });

    const onResolved = (e) => {
      const targetId = e.detail?.entityId || e.detail?.pageId;
      const targetType = e.detail?.entityType;
      if (targetType && targetType !== expectedKind) return;
      if (!editor || targetId !== documentId || !e.detail?.doc) return;
      applyExternalContent(e.detail.doc, editor, { preserveSelection: true });
    };

    const onMerged = (e) => {
      const targetId = e.detail?.entityId || e.detail?.pageId;
      const targetType = e.detail?.entityType || "page_document";
      if (!editor || editor.isDestroyed || targetId !== documentId || targetType !== expectedKind) {
        return;
      }
      const incomingDoc = e.detail?.doc;
      if (!incomingDoc) return;

      const currentJson = editor.getJSON();
      if (stableStringify(currentJson) === stableStringify(incomingDoc)) {
        lastDocRef.current = incomingDoc;
        return;
      }

      const baseClientDoc = e.detail?.baseClientDoc || lastDocRef.current || null;
      // If local editor has unpersisted edits typed in the last tick since `baseClientDoc`,
      // 3-way merge so we never overwrite newer local typing!
      if (
        baseClientDoc &&
        stableStringify(currentJson) !== stableStringify(baseClientDoc)
      ) {
        const remerge = mergeTiptapDocuments({
          baseDoc: baseClientDoc,
          serverDoc: incomingDoc,
          clientDoc: currentJson,
        });
        if (!remerge.hasConflict) {
          applyExternalContent(remerge.mergedDoc, editor, { preserveSelection: true });
          if (stableStringify(remerge.mergedDoc) !== stableStringify(incomingDoc)) {
            void latestRef.current.persistDocument(remerge.mergedDoc, {
              recordUndo: false,
            });
          }
        }
        // If conflicting with live unsaved typing, keep user's active typing intact
        // so the next persist triggers safe conflict detection rather than silent loss.
        return;
      }

      applyExternalContent(incomingDoc, editor, { preserveSelection: true });
    };

    window.addEventListener("nosha:doc-resolved", onResolved);
    window.addEventListener("nosha:doc-merged", onMerged);
    return () => {
      unsubUndo();
      window.removeEventListener("nosha:doc-resolved", onResolved);
      window.removeEventListener("nosha:doc-merged", onMerged);
    };
  }, [applyExternalContent, documentId, editor, isPopup]);

  // Flush any deferred composition persistence when tab is hidden / closing / unmounting
  useEffect(() => {
    const flushPendingComposition = () => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;
      if (pendingPersistAfterCompositionRef.current) {
        pendingPersistAfterCompositionRef.current = false;
        void latestRef.current.persistDocument(ed.getJSON(), { recordUndo: true });
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushPendingComposition();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushPendingComposition);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flushPendingComposition);
      flushPendingComposition();
    };
  }, []);

  useEffect(() => {
    if (!editor) return undefined;
    const syncTrigger = () => {
      if (isComposingRef.current || editor.view?.composing) return;
      const next = getActiveSlashTrigger(editor.state);
      setSlashTrigger((prev) => (isSameSlashTrigger(prev, next) ? prev : next));
    };
    editor.on("selectionUpdate", syncTrigger);
    editor.on("update", syncTrigger);
    editor.on("transaction", syncTrigger);
    return () => {
      editor.off("selectionUpdate", syncTrigger);
      editor.off("update", syncTrigger);
      editor.off("transaction", syncTrigger);
    };
  }, [editor]);

  const handleCloseSlashMenu = useCallback(
    (closedTrigger, { restoreFocus = true } = {}) => {
      if (!editor) return;
      if (closedTrigger?.from != null) {
        editor.view.dispatch(
          editor.state.tr.setMeta(slashTriggerPluginKey, {
            dismissFrom: closedTrigger.from,
          }),
        );
      }
      setSlashTrigger(null);
      if (restoreFocus) {
        editor.commands.focus();
      }
    },
    [editor],
  );

  const handleOpenSlashFromControls = useCallback(() => {
    if (!editor) return;
    const { $from } = editor.state.selection;
    const prevChar =
      $from.parentOffset > 0
        ? $from.parent.textBetween($from.parentOffset - 1, $from.parentOffset, "", "")
        : "";
    const textToInsert = prevChar && !/\s/.test(prevChar) ? " /" : "/";
    editor.chain().focus().insertContent(textToInsert).run();
  }, [editor]);

  const handlePersistDoc = useCallback(
    (doc) => persistDocument(doc, { recordUndo: true }),
    [persistDocument],
  );

  useEffect(() => {
    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      if (compositionFlushTimerRef.current) {
        clearTimeout(compositionFlushTimerRef.current);
      }
    };
  }, []);

  if (!editor) return null;

  return (
    <div className="relative">
      {!readOnly && <FormattingToolbar editor={editor} />}
      {!readOnly && (
        <BlockControls
          editor={editor}
          documentId={documentId}
          parentPopupId={parentPopupId}
          onPersistDoc={handlePersistDoc}
          onOpenSlash={handleOpenSlashFromControls}
        />
      )}
      <EditorContent editor={editor} />

      {!isPopup && <PageSearchBar pageId={documentId} editor={editor} />}

      {slashTrigger && (
        <SlashCommandMenu
          editor={editor}
          pageId={documentId}
          trigger={slashTrigger}
          onClose={handleCloseSlashMenu}
          keyHandlerRef={slashKeyHandlerRef}
        />
      )}
    </div>
  );
}
