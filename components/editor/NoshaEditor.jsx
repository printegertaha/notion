"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { createNoshaExtensions } from "@/lib/editor/createExtensions.js";
import { matchEditorShortcut } from "@/lib/editor/shortcuts.js";
import {
  applyEditorColorShade,
  clearActiveColorShadeSession,
  executeColorShortcutAction,
  getActiveColorShadeSession,
  isColorShortcutAction,
  matchShadeDigitForSession,
  parseColorShortcutAction,
  setActiveColorShadeSession,
  shouldEndShadeSessionOnKeyUp,
} from "@/lib/editor/textColors.js";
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
import { importHtmlToTiptap } from "@/lib/importExport/markdownImporter.js";
import {
  consumeCutRescue,
  isSessionPayloadFresh,
  NOSHA_CLIPBOARD_MIME,
  parseExternalPasteToNodes,
  registerCutRescue,
  resolveClipboardPaste,
} from "@/lib/editor/clipboard.js";
import {
  pasteNodesIntoDoc,
  removeBlockIdsFromDoc,
} from "@/lib/editor/blockTree.js";
import { hasRemovedBlockIds } from "@/lib/editor/popupHelpers.js";
import {
  collectPopupIdsWithinBlockIds,
  hasMissingDirectPopupIds,
  rescueMissingPopupsIntoDoc,
} from "@/lib/editor/popupProtection.js";
import {
  captureBlockRelativeSelection,
  isSameSlashTrigger,
  resolveRestoredSelectionRange,
} from "@/lib/editor/stabilityHelpers.js";
import { TextSelection } from "@tiptap/pm/state";
import {
  cleanupCrossDocCutRescuedToggles,
  commitPopupEffectsLocal,
  consumeManuallyDeletedPopups,
} from "@/lib/local/popupCleanup.js";
import { getLocalDb } from "@/lib/local/db.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import {
  mergeTiptapDocuments,
  stableStringify,
} from "@/lib/sync/mergeDocuments.js";
import FormattingToolbar from "@/components/editor/FormattingToolbar.jsx";
import SlashCommandMenu from "@/components/editor/SlashCommandMenu.jsx";
import BlockControls from "@/components/editor/BlockControls.jsx";
import PageSearchBar from "@/components/editor/PageSearchBar.jsx";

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
  const editorSessionId = useId();
  const isComposingRef = useRef(false);
  const pendingExternalContentRef = useRef(null);
  const pendingPersistAfterCompositionRef = useRef(false);
  const compositionFlushTimerRef = useRef(null);
  const persistChainRef = useRef(Promise.resolve());

  useEffect(() => {
    lastDocRef.current = safeInitialDoc;
    if (lastIntervalSnapshotRef.current === 0) {
      lastIntervalSnapshotRef.current = Date.now();
    }
  }, [safeInitialDoc]);

  const applyPopupRebinds = useCallback(
    async (rebinds) => {
      const uid = user?.id;
      if (!uid || !Array.isArray(rebinds) || rebinds.length === 0) return [];
      const db = getLocalDb();
      if (!db) return [];

      const updates = [];
      for (const { popupId, toBlockId } of rebinds) {
        if (!popupId || !toBlockId) continue;
        const existing = await db.popupDocuments.get(popupId);
        if (!existing || existing.userId !== uid) continue;
        if (existing.sourceBlockId === toBlockId) continue;
        const nextPop = {
          ...existing,
          sourceBlockId: toBlockId,
          localRevision: (existing.localRevision || 0) + 1,
          updatedAt: new Date().toISOString(),
        };
        await db.popupDocuments.put(nextPop);
        await syncEngine.enqueueOp(uid, {
          entityType: "popup_document",
          entityId: nextPop.id,
          opType: "upsert_popup",
          baseVersion: existing.serverVersion ?? 1,
          baseDoc: existing.contentJson || null,
          baseMeta: { title: existing.title || "" },
          localRevision: nextPop.localRevision,
          payload: nextPop,
        });
        updates.push({
          before: structuredClone(existing),
          after: structuredClone(nextPop),
        });
      }

      if (updates.length > 0 && typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("nosha:popups-changed", {
            detail: { documentId },
          }),
        );
      }
      return updates;
    },
    [documentId, user],
  );

  const persistDocument = useCallback(
    (
      nextDoc,
      {
        recordUndo = true,
        atomic = false,
        popupRebinds = null,
        createdPopups = null,
        extraRemovedPopups = null,
        skipRescuePopupIds = null,
        cutIdForRescue = null,
      } = {},
    ) => {
      const run = persistChainRef.current.then(async () => {
        const uid = user?.id;
        if (!uid || !documentId) return;
        const beforeDoc = lastDocRef.current;

        const rebindUpdates =
          Array.isArray(popupRebinds) && popupRebinds.length > 0
            ? await applyPopupRebinds(popupRebinds)
            : [];

        const manuallyDeleted = consumeManuallyDeletedPopups();
        let finalDoc = nextDoc;
        let rescue = {
          doc: nextDoc,
          rescuedCount: 0,
          rescuedToggleIds: [],
          removedPopups: [],
          updatedPopups: [],
        };

        const shouldCheckRescue =
          hasMissingDirectPopupIds(beforeDoc, nextDoc) ||
          hasRemovedBlockIds(beforeDoc, nextDoc);

        if (shouldCheckRescue) {
          const db = getLocalDb();
          const allUserPopups = db
            ? await db.popupDocuments.where("userId").equals(uid).toArray()
            : [];

          if (allUserPopups.length > 0) {
            rescue = rescueMissingPopupsIntoDoc({
              beforeDoc,
              nextDoc,
              documentId,
              parentPopupId,
              documentPopups: allUserPopups.filter(
                (p) => p.sourceDocumentId === documentId,
              ),
              allUserPopups,
              manuallyDeletedPopupIds: manuallyDeleted,
              skipPopupIds: skipRescuePopupIds || [],
              fallbackTitle: t.popup?.titlePlaceholder || "Info",
            });

            if (rescue.rescuedCount > 0) {
              finalDoc = rescue.doc;
              const ed = editorRef.current;
              if (ed && !ed.isDestroyed) {
                const savedSel = captureBlockRelativeSelection(ed);
                const wasFocused = Boolean(ed.isFocused);
                applyingExternalRef.current = true;
                try {
                  ed.commands.setContent(finalDoc, { emitUpdate: false });
                  if (savedSel && ed.state?.doc && ed.view) {
                    const range = resolveRestoredSelectionRange(
                      ed.state.doc,
                      savedSel,
                    );
                    if (range) {
                      try {
                        const $from = ed.state.doc.resolve(range.from);
                        const $to = ed.state.doc.resolve(range.to);
                        const tr = ed.state.tr
                          .setSelection(TextSelection.between($from, $to))
                          .setMeta("preventUpdate", true);
                        ed.view.dispatch(tr);
                        if (wasFocused && !ed.isFocused) {
                          ed.view.focus();
                        }
                      } catch {
                        // ignore fallback selection restore
                      }
                    }
                  }
                } finally {
                  applyingExternalRef.current = false;
                }
              }

              if (cutIdForRescue) {
                registerCutRescue(cutIdForRescue, {
                  sourceDocumentId: documentId,
                  rescuedToggleIds: rescue.rescuedToggleIds,
                });
              }

              await commitPopupEffectsLocal(
                uid,
                {
                  removedPopups: rescue.removedPopups,
                  updatedPopups: rescue.updatedPopups,
                },
                { sourceDocumentId: documentId },
              );
            }
          }
        }

        lastDocRef.current = finalDoc;

        const combinedPopupEffects = {
          removedPopups: [
            ...(Array.isArray(extraRemovedPopups) ? extraRemovedPopups : []),
            ...rescue.removedPopups,
          ],
          createdPopups: Array.isArray(createdPopups) ? createdPopups : [],
          updatedPopups: [...rebindUpdates, ...rescue.updatedPopups],
        };
        const hasPopupEffects =
          combinedPopupEffects.removedPopups.length > 0 ||
          combinedPopupEffects.createdPopups.length > 0 ||
          combinedPopupEffects.updatedPopups.length > 0;

        const saveOpts = {
          recordUndo,
          beforeDoc,
          atomic: atomic || hasPopupEffects,
          popupEffects: hasPopupEffects ? combinedPopupEffects : null,
        };

        if (isPopup && onSavePopupDoc) {
          await onSavePopupDoc(finalDoc, saveOpts);
          return;
        }

        await saveLocalPageDocument(uid, documentId, finalDoc, saveOpts);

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
      });

      persistChainRef.current = run.catch(() => {});
      return run;
    },
    [
      applyPopupRebinds,
      documentId,
      isPopup,
      onSavePopupDoc,
      parentPopupId,
      t.popup?.titlePlaceholder,
      user,
    ],
  );

  const latestRef = useRef({
    userId: user?.id,
    documentId,
    parentPopupId,
    persistDocument,
  });

  useEffect(() => {
    latestRef.current = {
      userId: user?.id,
      documentId,
      parentPopupId,
      persistDocument,
    };
  }, [user?.id, documentId, parentPopupId, persistDocument]);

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
        const sessionOwner = editorSessionId;

        // 1. Active color-shade chord (while holding Alt or Ctrl+Alt after pressing a color letter)
        const activeShade = getActiveColorShadeSession();
        if (activeShade && activeShade.editorId === sessionOwner) {
          const shadeHit = matchShadeDigitForSession(activeShade, event);
          if (shadeHit) {
            if (!ed || !ed.isEditable) {
              clearActiveColorShadeSession(sessionOwner);
              return false;
            }
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) {
              applyEditorColorShade(ed, shadeHit);
              setActiveColorShadeSession({
                ...activeShade,
                shade: shadeHit.shade,
              });
            }
            return true;
          }

          const modHeld = Boolean(event.ctrlKey || event.metaKey);
          const altHeld = Boolean(event.altKey);
          if (
            event.key === "Escape" ||
            !altHeld ||
            (activeShade.mode === "bg" && !modHeld) ||
            (activeShade.mode === "text" && modHeld)
          ) {
            clearActiveColorShadeSession(sessionOwner);
          }
        }

        const action = matchEditorShortcut(event);
        if (action) {
          if (isColorShortcutAction(action)) {
            if (!ed || !ed.isEditable) return false;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) {
              const applied = executeColorShortcutAction(ed, action);
              const parsed = parseColorShortcutAction(action);
              if (applied && parsed) {
                setActiveColorShadeSession({
                  mode: parsed.mode,
                  colorId: parsed.colorId,
                  editorId: sessionOwner,
                  shade: null,
                });
              } else {
                clearActiveColorShadeSession(sessionOwner);
              }
            }
            return true;
          }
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
          parentPopupId: activeParentPopupId,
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
              forceCloneIds: true,
            });
            if (pasted.nodes.length > 0) {
              event.preventDefault();
              void (async () => {
                const targetPopups = (pasted.popups || []).map((pop) => ({
                  ...pop,
                  sourceDocumentId: pop.parentPopupDocumentId
                    ? pop.sourceDocumentId
                    : activeDocId,
                  parentPopupDocumentId: pop.parentPopupDocumentId
                    ? pop.parentPopupDocumentId
                    : activeParentPopupId,
                }));

                // 1. Pre-create independent popupDocuments in IndexedDB BEFORE inserting nodes into TipTap
                if (targetPopups.length > 0) {
                  await commitPopupEffectsLocal(
                    userId,
                    { createdPopups: targetPopups },
                    { sourceDocumentId: activeDocId },
                  );
                }

                // 2. Smart Ctrl+X -> Ctrl+V: remove temporary rescued Toggle(s) so no duplicate Toggle remains
                let baseJson = ed.getJSON();
                let cursorBlockId = null;
                const { $from } = ed.state.selection;
                for (let d = $from.depth; d >= 1; d--) {
                  const candidate = $from.node(d);
                  if (candidate?.attrs?.id) {
                    cursorBlockId = candidate.attrs.id;
                    break;
                  }
                }

                let skipRescuePopupIds = [];
                let extraRemovedPopups = [];
                const cutRescue = pasted.cutId
                  ? consumeCutRescue(pasted.cutId)
                  : null;
                if (cutRescue?.rescuedToggleIds?.length > 0) {
                  if (cutRescue.sourceDocumentId === activeDocId) {
                    skipRescuePopupIds = collectPopupIdsWithinBlockIds(
                      baseJson,
                      cutRescue.rescuedToggleIds,
                    );
                    if (skipRescuePopupIds.length > 0) {
                      const db = getLocalDb();
                      if (db) {
                        const pops = await db.popupDocuments
                          .where("userId")
                          .equals(userId)
                          .toArray();
                        const skipSet = new Set(skipRescuePopupIds);
                        extraRemovedPopups = pops.filter((p) => skipSet.has(p.id));
                        if (extraRemovedPopups.length > 0) {
                          await commitPopupEffectsLocal(
                            userId,
                            { removedPopups: extraRemovedPopups },
                            { sourceDocumentId: activeDocId },
                          );
                        }
                      }
                    }
                    baseJson = removeBlockIdsFromDoc(
                      baseJson,
                      cutRescue.rescuedToggleIds,
                    );
                    if (
                      cursorBlockId &&
                      cutRescue.rescuedToggleIds.includes(cursorBlockId)
                    ) {
                      cursorBlockId = null;
                    }
                  } else {
                    await cleanupCrossDocCutRescuedToggles(userId, cutRescue);
                  }
                }

                const { doc: nextDoc } = pasteNodesIntoDoc(baseJson, {
                  cursorBlockId,
                  nodes: pasted.nodes,
                });
                ed.commands.setContent(nextDoc, { emitUpdate: false });
                await persist(nextDoc, {
                  recordUndo: true,
                  atomic: true,
                  createdPopups: targetPopups,
                  extraRemovedPopups,
                  skipRescuePopupIds,
                });
              })();
              return true;
            }
          } catch {
            // fall through to standard HTML/Markdown paste
          }
        }

        // Preserve raw plain-text paste inside Code Blocks
        if (ed?.isActive("codeBlock")) {
          return false;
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

        // 4. External Markdown & multi-line plain-text paste -> matching TipTap blocks
        if (plain) {
          const parentAttrs = ed?.state?.selection?.$from?.parent?.attrs || {};
          const externalNodes = parseExternalPasteToNodes(plain, {
            direction: parentAttrs.direction || "rtl",
            alignment: parentAttrs.alignment || "right",
          });
          if (externalNodes && externalNodes.length > 0) {
            event.preventDefault();
            ed?.chain().focus().insertContent(externalNodes).run();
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
    [applyExternalContent, editorSessionId],
  );

  const editor = useEditor({
    extensions,
    content: safeInitialDoc,
    editable: !readOnly,
    immediatelyRender: false,
    editorProps,
    onUpdate: ({ editor: ed, transaction }) => {
      if (applyingExternalRef.current) return;
      if (isComposingRef.current || ed.view?.composing) {
        pendingPersistAfterCompositionRef.current = true;
        return;
      }
      pendingPersistAfterCompositionRef.current = false;
      const nextDoc = ed.getJSON();
      const skipUndo = Boolean(transaction?.getMeta?.("noshaSkipUndo"));
      const popupRebinds = transaction?.getMeta?.("noshaPopupRebinds") || null;
      latestRef.current.persistDocument(nextDoc, {
        recordUndo: !skipUndo,
        popupRebinds,
      });
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // Immediately terminate color-shade mode on modifier key release, focus loss, or unmount
  useEffect(() => {
    const owner = editorSessionId;
    const onKeyUp = (e) => {
      const session = getActiveColorShadeSession();
      if (!session || session.editorId !== owner) return;
      if (shouldEndShadeSessionOnKeyUp(session, e)) {
        clearActiveColorShadeSession(owner);
      }
    };
    const onClear = () => clearActiveColorShadeSession(owner);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        clearActiveColorShadeSession(owner);
      }
    };

    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onClear);
    document.addEventListener("visibilitychange", onVisibility);
    editor?.on("blur", onClear);

    return () => {
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onClear);
      document.removeEventListener("visibilitychange", onVisibility);
      editor?.off("blur", onClear);
      clearActiveColorShadeSession(owner);
    };
  }, [editor, editorSessionId]);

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

  const handleOpenSlashFromControls = useCallback(
    (targetBlockId = null) => {
      if (!editor || editor.isDestroyed) return;
      const { state, view } = editor;
      const paragraphType = state.schema.nodes.paragraph;

      if (targetBlockId && paragraphType) {
        let foundNode = null;
        let foundPos = null;
        state.doc.descendants((node, pos) => {
          if (foundNode) return false;
          if (node.attrs?.id === targetBlockId) {
            foundNode = node;
            foundPos = pos;
            return false;
          }
          return true;
        });

        if (foundNode && foundPos !== null) {
          // Empty paragraph: reuse directly and insert `/`
          if (foundNode.type.name === "paragraph" && foundNode.content.size === 0) {
            const tr = state.tr
              .setSelection(TextSelection.create(state.doc, foundPos + 1))
              .insertText("/", foundPos + 1)
              .scrollIntoView();
            view.dispatch(tr);
            view.focus();
            return;
          }

          // Non-empty or non-paragraph block: insert a new empty paragraph right below it and open `/`
          const baseDir = foundNode.attrs?.direction || "rtl";
          const baseAlign = foundNode.attrs?.alignment || "right";
          const isListItem =
            foundNode.type.name === "listItem" || foundNode.type.name === "taskItem";

          if (isListItem) {
            const newItem = foundNode.type.create(
              {
                ...foundNode.attrs,
                id: null,
                popupIds: [],
                ...(foundNode.type.name === "taskItem" ? { checked: false } : {}),
              },
              [
                paragraphType.create({
                  id: null,
                  direction: baseDir,
                  alignment: baseAlign,
                  popupIds: [],
                }),
              ],
            );
            const insertPos = foundPos + foundNode.nodeSize;
            const tr = state.tr.insert(insertPos, newItem);
            tr.setSelection(TextSelection.create(tr.doc, insertPos + 2))
              .insertText("/", insertPos + 2)
              .scrollIntoView();
            view.dispatch(tr);
            view.focus();
            return;
          }

          const newPara = paragraphType.create({
            id: null,
            direction: baseDir,
            alignment: baseAlign,
            indent: foundNode.attrs?.indent || 0,
            popupIds: [],
          });
          const insertPos = foundPos + foundNode.nodeSize;
          try {
            const tr = state.tr.insert(insertPos, newPara);
            tr.setSelection(TextSelection.create(tr.doc, insertPos + 1))
              .insertText("/", insertPos + 1)
              .scrollIntoView();
            view.dispatch(tr);
            view.focus();
            return;
          } catch {
            // fall through to cursor-relative slash open
          }
        }
      }

      const { $from } = editor.state.selection;
      const prevChar =
        $from.parentOffset > 0
          ? $from.parent.textBetween($from.parentOffset - 1, $from.parentOffset, "", "")
          : "";
      const textToInsert = prevChar && !/\s/.test(prevChar) ? " /" : "/";
      editor.chain().focus().insertContent(textToInsert).run();
    },
    [editor],
  );

  const handlePersistDoc = useCallback(
    (doc, opts = {}) => persistDocument(doc, { recordUndo: true, ...opts }),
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
