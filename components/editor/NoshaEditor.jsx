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
import { pruneOrphanedPopupsForDocument } from "@/lib/local/popupCleanup.js";
import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { extractPlainTextFromDoc } from "@/lib/sync/mergeDocuments.js";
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

  const editor = useEditor({
    extensions: createNoshaExtensions({ placeholderText: t.editor.placeholder }),
    content: safeInitialDoc,
    editable: !readOnly,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: "nosha-prosemirror",
      },
      handleKeyDown: (view, event) => {
        if (slashKeyHandlerRef.current && slashKeyHandlerRef.current(event)) {
          event.preventDefault();
          return true;
        }

        const action = matchEditorShortcut(event);
        if (action) {
          if (action === "undo" && user?.id) {
            event.preventDefault();
            performUndo(user.id);
            return true;
          }
          if (action === "redo" && user?.id) {
            event.preventDefault();
            performRedo(user.id);
            return true;
          }
          if (action === "slash_menu") {
            event.preventDefault();
            editor?.chain().focus().insertContent("/").run();
            return true;
          }
          if (action === "bold") {
            event.preventDefault();
            editor?.chain().focus().toggleBold().run();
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
            editor?.chain().focus().setHeading({ level }).run();
            return true;
          }
          if (action.startsWith("toggle_heading_")) {
            event.preventDefault();
            const level = Number(action.split("_")[2]);
            editor?.chain().focus().setToggleHeading(level).run();
            return true;
          }
        }

        return false;
      },
      handlePaste: (_view, event) => {
        const dt = event.clipboardData;
        if (!dt) return false;

        // 1. Image paste via Ctrl+V
        const files = Array.from(dt.files || []);
        const imageFile = files.find((f) => f.type?.startsWith("image/"));
        if (imageFile && user?.id) {
          event.preventDefault();
          queueAndUploadAsset(user.id, imageFile).then((uploaded) => {
            editor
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

        if (internalJson && user?.id && editor) {
          try {
            const pasted = resolveClipboardPaste({
              rawJson: internalJson,
              targetPageId: documentId,
              userId: user.id,
            });
            if (pasted.nodes.length > 0) {
              event.preventDefault();
              const db = getLocalDb();
              if (db && pasted.popups.length > 0) {
                for (const pop of pasted.popups) {
                  const targetPop = {
                    ...pop,
                    sourceDocumentId: pop.parentPopupDocumentId
                      ? pop.sourceDocumentId
                      : documentId,
                  };
                  db.popupDocuments.put(targetPop);
                  syncEngine.enqueueOp(user.id, {
                    entityType: "popup_document",
                    entityId: targetPop.id,
                    opType: "upsert_popup",
                    baseVersion: 1,
                    payload: targetPop,
                  });
                }
              }
              const json = editor.getJSON();
              const { $from } = editor.state.selection;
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
              editor.commands.setContent(nextDoc, false);
              void persistDocument(nextDoc, { recordUndo: true });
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
            editor?.chain().focus().insertContent(imported.documentJson.content).run();
            return true;
          }
        }

        // 4. Markdown plain text paste
        if (plain && looksLikeMarkdown(plain)) {
          event.preventDefault();
          const imported = importMarkdownToTiptap(plain);
          if (imported.documentJson?.content?.length) {
            editor?.chain().focus().insertContent(imported.documentJson.content).run();
            return true;
          }
        }

        return false;
      },
      handleDrop: (_view, event) => {
        const file = event.dataTransfer?.files?.[0];
        if (file?.type?.startsWith("image/") && user?.id) {
          event.preventDefault();
          queueAndUploadAsset(user.id, file).then((uploaded) => {
            editor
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
    },
    onUpdate: ({ editor: ed }) => {
      if (applyingExternalRef.current) return;
      const nextDoc = ed.getJSON();
      persistDocument(nextDoc, { recordUndo: true });
    },
  });

  // Subscribe to UndoManager & Conflict resolution ONLY (never on normal same-tab Server ACK!)
  useEffect(() => {
    const expectedKind = isPopup ? "popup_document" : "page_document";
    const unsubUndo = subscribeUndoEvents((ev) => {
      if (!editor || ev.entityId !== documentId || ev.kind !== expectedKind) return;
      const nextContent = isPopup ? ev.state?.contentJson || ev.state : ev.state;
      if (!nextContent) return;
      applyingExternalRef.current = true;
      lastDocRef.current = nextContent;
      editor.commands.setContent(nextContent, false);
      applyingExternalRef.current = false;
    });

    const onResolved = (e) => {
      if (!editor || e.detail?.pageId !== documentId || !e.detail?.doc) return;
      applyingExternalRef.current = true;
      lastDocRef.current = e.detail.doc;
      editor.commands.setContent(e.detail.doc, false);
      applyingExternalRef.current = false;
    };

    window.addEventListener("nosha:doc-resolved", onResolved);
    return () => {
      unsubUndo();
      window.removeEventListener("nosha:doc-resolved", onResolved);
    };
  }, [documentId, editor, isPopup]);

  useEffect(() => {
    if (!editor) return undefined;
    const syncTrigger = () => {
      setSlashTrigger(getActiveSlashTrigger(editor.state));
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

  useEffect(() => {
    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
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
          onPersistDoc={(doc) => persistDocument(doc, { recordUndo: true })}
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
