import test from "node:test";
import assert from "node:assert/strict";
import {
  buildClipboardPayload,
  consumeCutRescue,
  parseExternalPasteToNodes,
  peekCutRescue,
  registerCutRescue,
  resolveClipboardPaste,
} from "../lib/editor/clipboard.js";
import {
  findAdjacentSurvivingBlockId,
  removeBlockIdsFromDoc,
} from "../lib/editor/blockTree.js";
import {
  collectAllPopupIdsFromDoc,
  collectPopupIdsWithinBlockIds,
  findMissingPopupIds,
  formatRescuedToggleTitle,
  rescueMissingPopupsIntoDoc,
} from "../lib/editor/popupProtection.js";
import {
  moveBlockIdsInTree,
  turnBlockIdsInto,
} from "../lib/editor/treeDragAndTurnInto.js";
import { matchEditorShortcut } from "../lib/editor/shortcuts.js";
import { __setLocalDbForTests } from "../lib/local/db.js";
import { saveLocalPageDocument } from "../lib/local/actions.js";
import {
  cleanupCrossDocCutRescuedToggles,
  commitPopupEffectsLocal,
  consumeManuallyDeletedPopups,
  isPopupManuallyDeleted,
  markPopupManuallyDeleted,
  pruneOrphanedPopupsForDocument,
} from "../lib/local/popupCleanup.js";
import { performRedo, performUndo } from "../lib/local/undoManager.js";

function makePara(id, text, extraAttrs = {}) {
  return {
    type: "paragraph",
    attrs: {
      id,
      direction: "rtl",
      alignment: "right",
      popupIds: [],
      ...extraAttrs,
    },
    content: text ? [{ type: "text", text }] : [],
  };
}

function makeToggle(id, summaryText, children = [], extraAttrs = {}) {
  return {
    type: "toggle",
    attrs: {
      id,
      isOpen: true,
      direction: "rtl",
      alignment: "right",
      popupIds: [],
      ...extraAttrs,
    },
    content: [
      {
        type: "toggleSummary",
        content: summaryText ? [{ type: "text", text: summaryText }] : [],
      },
      ...children,
    ],
  };
}

function makePopupRecord({
  id,
  userId = "u1",
  sourceDocumentId = "page-1",
  sourceBlockId = "b1",
  parentPopupDocumentId = null,
  title = "شرح مهم",
  bodyParagraphs = ["فقرة أولى", "فقرة ثانية"],
  bodyNodes = null,
}) {
  return {
    id,
    userId,
    sourceDocumentId,
    sourceBlockId,
    parentPopupDocumentId,
    title,
    contentJson: {
      type: "doc",
      content:
        bodyNodes ||
        bodyParagraphs.map((txt, idx) => makePara(`${id}-p${idx + 1}`, txt)),
    },
    searchText: bodyParagraphs.join(" "),
    schemaVersion: 1,
    serverVersion: 1,
    localRevision: 1,
    updatedAt: "2026-12-09T00:00:00.000Z",
  };
}

function createMemoryDb() {
  let seqCounter = 0;

  function createTable(keyField, { autoInc = false } = {}) {
    const map = new Map();
    const table = {
      _map: map,
      async get(key) {
        const v = map.get(key);
        return v ? structuredClone(v) : undefined;
      },
      async put(rec) {
        const clone = structuredClone(rec);
        map.set(clone[keyField], clone);
        return clone[keyField];
      },
      async add(rec) {
        const clone = structuredClone(rec);
        if (autoInc && clone[keyField] == null) {
          clone[keyField] = ++seqCounter;
        }
        map.set(clone[keyField], clone);
        return clone[keyField];
      },
      async update(key, patch) {
        const cur = map.get(key);
        if (!cur) return 0;
        map.set(key, structuredClone({ ...cur, ...patch }));
        return 1;
      },
      async delete(key) {
        map.delete(key);
      },
      async bulkPut(items) {
        for (const item of items) await table.put(item);
      },
      async bulkDelete(keys) {
        for (const k of keys) map.delete(k);
      },
      where(field) {
        return {
          equals(val) {
            const match = () => {
              const out = [];
              for (const rec of map.values()) {
                if (Array.isArray(val) && field.startsWith("[")) {
                  const fields = field.slice(1, -1).split("+");
                  if (fields.every((f, idx) => rec[f] === val[idx])) {
                    out.push(structuredClone(rec));
                  }
                } else if (rec[field] === val) {
                  out.push(structuredClone(rec));
                }
              }
              return out;
            };
            return {
              async toArray() {
                return match();
              },
              async sortBy(sortField) {
                return match().sort(
                  (a, b) => (a[sortField] ?? 0) - (b[sortField] ?? 0),
                );
              },
              async count() {
                return match().length;
              },
              async delete() {
                const items = match();
                for (const item of items) map.delete(item[keyField]);
                return items.length;
              },
            };
          },
        };
      },
    };
    return table;
  }

  return {
    pages: createTable("id"),
    pageDocuments: createTable("pageId"),
    popupDocuments: createTable("id"),
    pageLinks: createTable("id"),
    outbox: createTable("seq", { autoInc: true }),
    undoStacks: createTable("id"),
    async transaction(_mode, ...args) {
      const fn = args[args.length - 1];
      return fn();
    },
  };
}

// =========================================================================
// 1. Clipboard Dual-Format Serialization, Scoping & External Paste
// =========================================================================

test("Phase 4 Clipboard: serializes clean Markdown plain text and scopes popups strictly to copied blocks", () => {
  const nodes = [
    {
      type: "heading",
      attrs: { id: "h1", level: 2, popupIds: ["pop-a"] },
      content: [
        { type: "text", text: "Section " },
        { type: "text", text: "Title", marks: [{ type: "bold" }] },
      ],
    },
    {
      type: "taskList",
      attrs: { id: "tl1" },
      content: [
        {
          type: "taskItem",
          attrs: { id: "ti1", checked: true },
          content: [makePara("tp1", "Done item")],
        },
        {
          type: "taskItem",
          attrs: { id: "ti2", checked: false },
          content: [makePara("tp2", "Pending item")],
        },
      ],
    },
    {
      type: "blockquote",
      attrs: { id: "bq1" },
      content: [makePara("bqp1", "Quoted line")],
    },
    { type: "horizontalRule", attrs: { id: "hr1" } },
  ];

  const popA = makePopupRecord({
    id: "pop-a",
    sourceBlockId: "h1",
    title: "Heading Note",
    bodyParagraphs: ["Nested detail"],
  });
  const unrelatedPop = makePopupRecord({
    id: "pop-unrelated",
    sourceBlockId: "other-block",
    title: "Should Not Be Copied",
    bodyParagraphs: ["Secret"],
  });

  const payload = buildClipboardPayload({
    mode: "copy",
    sourcePageId: "page-1",
    nodes,
    popups: [popA, unrelatedPop],
  });

  // Clean Markdown output
  assert.ok(payload.plainText.includes("## Section **Title**"));
  assert.ok(payload.plainText.includes("- [x] Done item"));
  assert.ok(payload.plainText.includes("- [ ] Pending item"));
  assert.ok(payload.plainText.includes("> Quoted line"));
  assert.ok(payload.plainText.includes("---"));
  assert.ok(payload.plainText.includes("Nested detail"));
  assert.ok(!payload.plainText.includes("Should Not Be Copied"));

  // JSON payload only includes scoped popups
  const parsed = JSON.parse(payload.jsonString);
  assert.deepEqual(
    parsed.popups.map((p) => p.id),
    ["pop-a"],
  );
});

test("Phase 4 External Paste: parses Markdown AND multi-line plain text into TipTap blocks while leaving single-line text native", () => {
  const mdNodes = parseExternalPasteToNodes(
    "# Welcome\n\n- First bullet\n- Second bullet\n\n> A quote\n\n---",
  );
  assert.ok(Array.isArray(mdNodes));
  assert.equal(mdNodes[0].type, "heading");
  assert.equal(mdNodes[0].attrs.level, 1);
  assert.ok(mdNodes.some((n) => n.type === "bulletList"));
  assert.ok(mdNodes.some((n) => n.type === "blockquote"));
  assert.ok(mdNodes.some((n) => n.type === "horizontalRule"));

  const multiLine = parseExternalPasteToNodes("السطر الأول\nالسطر الثاني\nالسطر الثالث", {
    direction: "rtl",
    alignment: "right",
  });
  assert.ok(Array.isArray(multiLine));
  assert.equal(multiLine.length, 3);
  assert.equal(multiLine[0].type, "paragraph");
  assert.equal(multiLine[0].attrs.direction, "rtl");
  assert.equal(multiLine[0].content[0].text, "السطر الأول");
  assert.notEqual(multiLine[0].attrs.id, multiLine[1].attrs.id);

  // Single-line plain text returns null so native inline paste runs
  assert.equal(parseExternalPasteToNodes("just a single word"), null);
});

test("Phase 4 Clipboard Paste & Cut-Rescue: forceCloneIds creates independent popup IDs and cutRescue cleans up once", () => {
  const pop = makePopupRecord({
    id: "pop-orig",
    sourceDocumentId: "page-1",
    sourceBlockId: "blk-1",
    title: "شرح",
    bodyParagraphs: ["محتوى"],
  });
  const payload = buildClipboardPayload({
    mode: "cut",
    sourcePageId: "page-1",
    nodes: [makePara("blk-1", "Cut me", { popupIds: ["pop-orig"] })],
    popups: [pop],
  });

  registerCutRescue(payload.cutId, {
    sourceDocumentId: "page-1",
    rescuedToggleIds: ["tog-temp-1"],
  });
  assert.deepEqual(peekCutRescue(payload.cutId)?.rescuedToggleIds, [
    "tog-temp-1",
  ]);

  const pasted = resolveClipboardPaste({
    rawJson: payload.jsonString,
    targetPageId: "page-2",
    userId: "u1",
    forceCloneIds: true,
  });

  // Fresh independent block and popup IDs!
  assert.notEqual(pasted.nodes[0].attrs.id, "blk-1");
  assert.equal(pasted.popups.length, 1);
  assert.notEqual(pasted.popups[0].id, "pop-orig");
  assert.equal(pasted.nodes[0].attrs.popupIds[0], pasted.popups[0].id);
  assert.equal(pasted.popups[0].sourceBlockId, pasted.nodes[0].attrs.id);
  assert.equal(pasted.cutId, payload.cutId);

  // Consuming cut rescue returns the temporary toggle ID once, then clears
  const consumed = consumeCutRescue(pasted.cutId);
  assert.deepEqual(consumed?.rescuedToggleIds, ["tog-temp-1"]);
  assert.equal(consumeCutRescue(pasted.cutId), null);
});

// =========================================================================
// 2. Delete Smooth Adjacent Focus Resolution
// =========================================================================

test("Phase 4 Delete Focus: finds adjacent surviving block smoothly (prev end, next start, or null)", () => {
  const doc = {
    type: "doc",
    content: [
      makePara("b1", "First"),
      makePara("b2", "Second"),
      makePara("b3", "Third"),
    ],
  };

  // Deleting middle block -> previous block end
  assert.deepEqual(findAdjacentSurvivingBlockId(doc, ["b2"]), {
    blockId: "b1",
    edge: "end",
  });

  // Deleting first block -> next surviving block start
  assert.deepEqual(findAdjacentSurvivingBlockId(doc, ["b1"]), {
    blockId: "b2",
    edge: "start",
  });

  // Deleting multi-selection [b2, b3] -> b1 end
  assert.deepEqual(findAdjacentSurvivingBlockId(doc, ["b2", "b3"]), {
    blockId: "b1",
    edge: "end",
  });

  // Deleting all blocks -> null
  assert.equal(findAdjacentSurvivingBlockId(doc, ["b1", "b2", "b3"]), null);
});

// =========================================================================
// 3. Info Popup Absolute Protection & Rescue-to-Toggle
// =========================================================================

test("Phase 4 Info Popup Protection: NEVER triggers false conversion on Drag & Drop, Turn Into, or Backspace merge", () => {
  const beforeDoc = {
    type: "doc",
    content: [
      makePara("b1", "First", { popupIds: ["pop-1"] }),
      makePara("b2", "Second", { popupIds: ["pop-2"] }),
      makeToggle("tog-1", "Container", [makePara("b3", "Inside")]),
    ],
  };

  // A. Drag & Drop b1 inside tog-1 -> popupIds still in doc!
  const dragged = moveBlockIdsInTree(beforeDoc, ["b1"], {
    targetBlockId: "tog-1",
    placement: "inside",
  });
  assert.equal(dragged.changed, true);
  assert.deepEqual(
    findMissingPopupIds({ beforeDoc, nextDoc: dragged.doc }),
    [],
  );

  // B. Turn Into b1 -> heading -> popupIds preserved!
  const turned = turnBlockIdsInto(beforeDoc, ["b1"], "heading", { level: 2 });
  assert.equal(turned.changed, true);
  assert.deepEqual(
    findMissingPopupIds({ beforeDoc, nextDoc: turned.doc }),
    [],
  );

  // C. Backspace merge of b2 into b1 -> b1 carries both ["pop-1", "pop-2"]
  const mergedDoc = {
    type: "doc",
    content: [
      makePara("b1", "FirstSecond", { popupIds: ["pop-1", "pop-2"] }),
      beforeDoc.content[2],
    ],
  };
  assert.deepEqual(
    findMissingPopupIds({
      beforeDoc,
      nextDoc: mergedDoc,
      documentId: "page-1",
      documentPopups: [
        makePopupRecord({ id: "pop-1", sourceBlockId: "b1" }),
        makePopupRecord({ id: "pop-2", sourceBlockId: "b2" }),
      ],
    }),
    [],
  );

  // D. Manual deletion explicitly excluded!
  const afterManualDelete = {
    type: "doc",
    content: [makePara("b1", "First", { popupIds: [] }), beforeDoc.content[1], beforeDoc.content[2]],
  };
  assert.deepEqual(
    findMissingPopupIds({
      beforeDoc,
      nextDoc: afterManualDelete,
      manuallyDeletedPopupIds: ["pop-1"],
    }),
    [],
  );
});

test("Phase 4 Info Popup Protection: deleting block with multiple popups AND deleting container subtree rescues ALL popups in strict pre-order", () => {
  const beforeDoc = {
    type: "doc",
    content: [
      makePara("keep-1", "Surviving top paragraph"),
      makeToggle(
        "tog-parent",
        "Parent Container",
        [
          makePara("child-1", "Child with two popups", {
            popupIds: ["pop-2", "pop-3"],
          }),
          makePara("child-2", "Child with third popup", {
            popupIds: ["pop-4"],
          }),
        ],
        { popupIds: ["pop-1"] },
      ),
    ],
  };

  const pop1 = makePopupRecord({
    id: "pop-1",
    sourceBlockId: "tog-parent",
    title: "شرح الحاوية",
    bodyParagraphs: ["تفصيل 1A", "تفصيل 1B"],
  });
  const pop2 = makePopupRecord({
    id: "pop-2",
    sourceBlockId: "child-1",
    title: "شرح فرعي أول",
    bodyParagraphs: ["تفصيل 2"],
  });
  const pop3 = makePopupRecord({
    id: "pop-3",
    sourceBlockId: "child-1",
    title: "شرح فرعي ثاني",
    bodyParagraphs: ["تفصيل 3"],
  });
  const pop4 = makePopupRecord({
    id: "pop-4",
    sourceBlockId: "child-2",
    title: "",
    bodyParagraphs: ["تفصيل 4 بدون عنوان"],
  });

  // Delete entire parent toggle container!
  const afterDelete = removeBlockIdsFromDoc(beforeDoc, ["tog-parent"]);
  const rescue = rescueMissingPopupsIntoDoc({
    beforeDoc,
    nextDoc: afterDelete,
    documentId: "page-1",
    documentPopups: [pop1, pop2, pop3, pop4],
    allUserPopups: [pop1, pop2, pop3, pop4],
    fallbackTitle: "معلومة",
  });

  assert.equal(rescue.rescuedCount, 4);
  assert.equal(rescue.rescuedToggleIds.length, 4);
  assert.equal(rescue.removedPopups.length, 4);

  // Surviving top paragraph remains at index 0, followed by 4 rescued Toggles in exact pre-order!
  assert.equal(rescue.doc.content.length, 5);
  assert.equal(rescue.doc.content[0].attrs.id, "keep-1");

  const titles = rescue.doc.content
    .slice(1)
    .map((n) => n.content[0].content[0].text);
  assert.deepEqual(titles, [
    "ⓘ شرح الحاوية",
    "ⓘ شرح فرعي أول",
    "ⓘ شرح فرعي ثاني",
    "ⓘ معلومة",
  ]);

  // Verify original content order inside first rescued Toggle
  const firstToggle = rescue.doc.content[1];
  assert.equal(firstToggle.type, "toggle");
  assert.equal(firstToggle.content[1].content[0].text, "تفصيل 1A");
  assert.equal(firstToggle.content[2].content[0].text, "تفصيل 1B");
  assert.equal(formatRescuedToggleTitle("ⓘ عنوان مسبق"), "ⓘ عنوان مسبق");
});

test("Phase 4 Info Popup Protection (isPopup mode): appends rescued Toggle at end of current popup and re-parents nested Level-3 popup", () => {
  const beforePopupDoc = {
    type: "doc",
    content: [
      makePara("inner-keep", "Remaining block in Level-1 popup"),
      makePara("inner-del", "Deleted block with Level-2 popup", {
        popupIds: ["pop-lvl2"],
      }),
    ],
  };

  const popLvl2 = makePopupRecord({
    id: "pop-lvl2",
    sourceDocumentId: "pop-lvl1",
    sourceBlockId: "inner-del",
    parentPopupDocumentId: "pop-lvl1",
    title: "مستوى 2",
    bodyNodes: [
      makePara("lvl2-blk", "Inside level 2 with level 3 popup", {
        popupIds: ["pop-lvl3"],
      }),
    ],
  });
  const popLvl3 = makePopupRecord({
    id: "pop-lvl3",
    sourceDocumentId: "pop-lvl2",
    sourceBlockId: "lvl2-blk",
    parentPopupDocumentId: "pop-lvl2",
    title: "مستوى 3",
    bodyParagraphs: ["عميق جداً"],
  });

  const nextDoc = removeBlockIdsFromDoc(beforePopupDoc, ["inner-del"]);
  const rescue = rescueMissingPopupsIntoDoc({
    beforeDoc: beforePopupDoc,
    nextDoc,
    documentId: "pop-lvl1",
    parentPopupId: "pop-lvl1",
    documentPopups: [popLvl2],
    allUserPopups: [popLvl2, popLvl3],
  });

  assert.equal(rescue.rescuedCount, 1);
  assert.equal(rescue.doc.content.length, 2);
  assert.equal(rescue.doc.content[1].type, "toggle");
  assert.equal(rescue.doc.content[1].content[0].content[0].text, "ⓘ مستوى 2");

  // Level-3 popup is re-parented to `pop-lvl1` and still linked to the rescued block!
  assert.equal(rescue.updatedPopups.length, 1);
  assert.equal(rescue.updatedPopups[0].after.id, "pop-lvl3");
  assert.equal(rescue.updatedPopups[0].after.sourceDocumentId, "pop-lvl1");
  assert.equal(rescue.updatedPopups[0].after.parentPopupDocumentId, "pop-lvl1");
  assert.deepEqual(
    collectPopupIdsWithinBlockIds(rescue.doc, rescue.rescuedToggleIds),
    ["pop-lvl3"],
  );
  assert.deepEqual(collectAllPopupIdsFromDoc(rescue.doc), ["pop-lvl3"]);
});

// =========================================================================
// 4. Atomic Undo/Redo + IndexedDB + Sync Outbox + Manual Delete Guard
// =========================================================================

test("Phase 4 Atomic Undo/Redo: deleting block with Info Popup converts to Toggle and Ctrl+Z / Ctrl+Shift+Z restores & reapplies atomically", async () => {
  const db = createMemoryDb();
  __setLocalDbForTests(db);

  try {
    const userId = "user-atomic-1";
    const pageId = "page-atomic-1";

    // pruneOrphanedPopupsForDocument must NEVER delete popups anymore
    assert.deepEqual(await pruneOrphanedPopupsForDocument(), []);

    // Manual deletion flag lifecycle
    markPopupManuallyDeleted("manual-pop-1");
    assert.equal(isPopupManuallyDeleted("manual-pop-1"), true);
    assert.deepEqual(consumeManuallyDeletedPopups(), ["manual-pop-1"]);
    assert.equal(isPopupManuallyDeleted("manual-pop-1"), false);

    const beforeDoc = {
      type: "doc",
      content: [
        makePara("b-keep", "العنوان الرئيسي"),
        makePara("b-del", "الفقرة التي تملك Info Popup", {
          popupIds: ["pop-important"],
        }),
      ],
    };
    const popImportant = makePopupRecord({
      id: "pop-important",
      userId,
      sourceDocumentId: pageId,
      sourceBlockId: "b-del",
      title: "ملاحظات المحاضرة",
      bodyParagraphs: ["النقطة الأولى", "النقطة الثانية"],
    });

    await db.pages.put({
      id: pageId,
      userId,
      title: "Atomic Undo Page",
      deletedAt: null,
    });
    await db.pageDocuments.put({
      id: pageId,
      pageId,
      userId,
      contentJson: beforeDoc,
      serverVersion: 1,
      localRevision: 1,
    });
    await db.popupDocuments.put(popImportant);

    // Step 1: Simulate user deleting b-del -> rescue converts pop-important into a Toggle at end of page
    const afterRawDelete = removeBlockIdsFromDoc(beforeDoc, ["b-del"]);
    const rescue = rescueMissingPopupsIntoDoc({
      beforeDoc,
      nextDoc: afterRawDelete,
      documentId: pageId,
      documentPopups: [popImportant],
      allUserPopups: [popImportant],
    });
    assert.equal(rescue.rescuedCount, 1);

    await commitPopupEffectsLocal(
      userId,
      { removedPopups: rescue.removedPopups },
      { sourceDocumentId: pageId },
    );
    await saveLocalPageDocument(userId, pageId, rescue.doc, {
      recordUndo: true,
      beforeDoc,
      atomic: true,
      popupEffects: {
        removedPopups: rescue.removedPopups,
        createdPopups: [],
        updatedPopups: [],
      },
    });

    // Verify forward state: popup removed from DB, rescued Toggle present in pageDoc, outbox updated
    assert.equal(await db.popupDocuments.get("pop-important"), undefined);
    const savedAfterDelete = await db.pageDocuments.get(pageId);
    assert.equal(savedAfterDelete.contentJson.content.length, 2);
    assert.equal(savedAfterDelete.contentJson.content[1].type, "toggle");
    assert.equal(
      savedAfterDelete.contentJson.content[1].content[0].content[0].text,
      "ⓘ ملاحظات المحاضرة",
    );

    // Step 2: Ctrl+Z (performUndo) -> MUST atomically restore b-del, remove rescued Toggle, AND restore pop-important in db.popupDocuments + outbox!
    const didUndo = await performUndo(userId);
    assert.equal(didUndo, true);

    const restoredPopup = await db.popupDocuments.get("pop-important");
    assert.ok(restoredPopup, "Info Popup record must be restored in IndexedDB on Undo");
    assert.equal(restoredPopup.title, "ملاحظات المحاضرة");
    assert.equal(
      restoredPopup.contentJson.content[0].content[0].text,
      "النقطة الأولى",
    );

    const restoredPage = await db.pageDocuments.get(pageId);
    assert.equal(restoredPage.contentJson.content.length, 2);
    assert.equal(restoredPage.contentJson.content[1].attrs.id, "b-del");
    assert.deepEqual(restoredPage.contentJson.content[1].attrs.popupIds, [
      "pop-important",
    ]);

    const outboxAfterUndo = await db.outbox.where("userId").equals(userId).toArray();
    assert.ok(
      outboxAfterUndo.some(
        (op) =>
          op.entityId === "pop-important" && op.opType === "upsert_popup",
      ),
      "Undo must enqueue upsert_popup to sync outbox",
    );

    // Step 3: Ctrl+Shift+Z (performRedo) -> MUST atomically re-remove pop-important & restore the rescued Toggle!
    const didRedo = await performRedo(userId);
    assert.equal(didRedo, true);

    assert.equal(await db.popupDocuments.get("pop-important"), undefined);
    const redonePage = await db.pageDocuments.get(pageId);
    assert.equal(redonePage.contentJson.content[1].type, "toggle");
    assert.equal(
      redonePage.contentJson.content[1].content[0].content[0].text,
      "ⓘ ملاحظات المحاضرة",
    );
  } finally {
    __setLocalDbForTests(null);
  }
});

test("Phase 4 Atomic Undo/Redo: Duplicate/Paste cloned Info Popup cleanly deletes clone on Undo & restores on Redo without affecting original", async () => {
  const db = createMemoryDb();
  __setLocalDbForTests(db);

  try {
    const userId = "user-dup-1";
    const pageId = "page-dup-1";

    const origPopup = makePopupRecord({
      id: "pop-orig-dup",
      userId,
      sourceDocumentId: pageId,
      sourceBlockId: "b1",
      title: "الأصل",
    });
    const clonedPopup = makePopupRecord({
      id: "pop-clone-dup",
      userId,
      sourceDocumentId: pageId,
      sourceBlockId: "b1-copy",
      title: "الأصل",
    });

    const beforeDoc = {
      type: "doc",
      content: [makePara("b1", "Original", { popupIds: ["pop-orig-dup"] })],
    };
    const afterDoc = {
      type: "doc",
      content: [
        makePara("b1", "Original", { popupIds: ["pop-orig-dup"] }),
        makePara("b1-copy", "Original", { popupIds: ["pop-clone-dup"] }),
      ],
    };

    await db.pages.put({
      id: pageId,
      userId,
      title: "Dup Undo Page",
      deletedAt: null,
    });
    await db.pageDocuments.put({
      id: pageId,
      pageId,
      userId,
      contentJson: beforeDoc,
      serverVersion: 1,
      localRevision: 1,
    });
    await db.popupDocuments.put(origPopup);

    // Pre-create cloned popup BEFORE persisting doc
    await commitPopupEffectsLocal(
      userId,
      { createdPopups: [clonedPopup] },
      { sourceDocumentId: pageId },
    );
    await saveLocalPageDocument(userId, pageId, afterDoc, {
      recordUndo: true,
      beforeDoc,
      atomic: true,
      popupEffects: {
        removedPopups: [],
        createdPopups: [clonedPopup],
        updatedPopups: [],
      },
    });

    assert.ok(await db.popupDocuments.get("pop-clone-dup"));

    // Undo removes cloned block AND cloned popup, leaving original popup untouched!
    assert.equal(await performUndo(userId), true);
    assert.equal(await db.popupDocuments.get("pop-clone-dup"), undefined);
    assert.ok(await db.popupDocuments.get("pop-orig-dup"));
    const undoneDoc = await db.pageDocuments.get(pageId);
    assert.equal(undoneDoc.contentJson.content.length, 1);

    // Redo restores cloned block AND cloned popup!
    assert.equal(await performRedo(userId), true);
    assert.ok(await db.popupDocuments.get("pop-clone-dup"));
    const redoneDoc = await db.pageDocuments.get(pageId);
    assert.equal(redoneDoc.contentJson.content.length, 2);
  } finally {
    __setLocalDbForTests(null);
  }
});

test("Phase 4 Cross-Doc Cut->Paste cleanup removes temporary rescued Toggle from source document", async () => {
  const db = createMemoryDb();
  __setLocalDbForTests(db);

  try {
    const userId = "user-cut-1";
    const sourcePageId = "page-source-1";
    const docWithTempToggle = {
      type: "doc",
      content: [
        makePara("b-stay", "Stays here"),
        makeToggle("tog-rescued-temp", "ⓘ Cut Note", [
          makePara("p-inside", "Details"),
        ]),
      ],
    };

    await db.pageDocuments.put({
      id: sourcePageId,
      pageId: sourcePageId,
      userId,
      contentJson: docWithTempToggle,
      serverVersion: 2,
      localRevision: 2,
    });

    const cleaned = await cleanupCrossDocCutRescuedToggles(userId, {
      sourceDocumentId: sourcePageId,
      rescuedToggleIds: ["tog-rescued-temp"],
    });
    assert.equal(cleaned, true);

    const updatedSource = await db.pageDocuments.get(sourcePageId);
    assert.equal(updatedSource.contentJson.content.length, 1);
    assert.equal(updatedSource.contentJson.content[0].attrs.id, "b-stay");
  } finally {
    __setLocalDbForTests(null);
  }
});

test("Phase 4 Shortcuts: Ctrl+Z -> undo, Ctrl+Shift+Z & Ctrl+Y -> redo, Ctrl+L remains unbound", () => {
  assert.equal(
    matchEditorShortcut({
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      code: "KeyZ",
      key: "z",
    }),
    "undo",
  );
  assert.equal(
    matchEditorShortcut({
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
      altKey: false,
      code: "KeyZ",
      key: "Z",
    }),
    "redo",
  );
  assert.equal(
    matchEditorShortcut({
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      code: "KeyY",
      key: "y",
    }),
    "redo",
  );
  assert.equal(
    matchEditorShortcut({
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      code: "KeyL",
      key: "l",
    }),
    null,
  );
});

test("Phase 4 Atomic Undo: typing burst never coalesces with an immediately following popup rescue step", async () => {
  const db = createMemoryDb();
  __setLocalDbForTests(db);

  try {
    const userId = "user-nocoalesce-1";
    const pageId = "page-nocoalesce-1";

    const doc0 = {
      type: "doc",
      content: [
        makePara("b1", "H"),
        makePara("b2", "Has popup", { popupIds: ["pop-nc"] }),
      ],
    };
    const doc1 = {
      type: "doc",
      content: [
        makePara("b1", "Hello"),
        makePara("b2", "Has popup", { popupIds: ["pop-nc"] }),
      ],
    };
    const popNc = makePopupRecord({
      id: "pop-nc",
      userId,
      sourceDocumentId: pageId,
      sourceBlockId: "b2",
      title: "Important",
    });

    await db.pages.put({ id: pageId, userId, title: "NC", deletedAt: null });
    await db.pageDocuments.put({
      id: pageId,
      pageId,
      userId,
      contentJson: doc0,
      serverVersion: 1,
      localRevision: 1,
    });
    await db.popupDocuments.put(popNc);

    // 1. Typing burst (coalesceable groupKey)
    await saveLocalPageDocument(userId, pageId, doc1, {
      recordUndo: true,
      beforeDoc: doc0,
    });

    // 2. Immediately (<800ms) delete b2 and rescue pop-nc (MUST NOT coalesce!)
    const afterDel = removeBlockIdsFromDoc(doc1, ["b2"]);
    const rescue = rescueMissingPopupsIntoDoc({
      beforeDoc: doc1,
      nextDoc: afterDel,
      documentId: pageId,
      documentPopups: [popNc],
      allUserPopups: [popNc],
    });
    await commitPopupEffectsLocal(
      userId,
      { removedPopups: rescue.removedPopups },
      { sourceDocumentId: pageId },
    );
    await saveLocalPageDocument(userId, pageId, rescue.doc, {
      recordUndo: true,
      beforeDoc: doc1,
      atomic: true,
      popupEffects: {
        removedPopups: rescue.removedPopups,
        createdPopups: [],
        updatedPopups: [],
      },
    });

    const stack = await db.undoStacks.get(userId);
    assert.equal(stack.undoStack.length, 2, "Popup rescue step must remain separate from typing burst");

    // 1st Undo restores b2 + pop-nc while keeping "Hello"
    assert.equal(await performUndo(userId), true);
    assert.ok(await db.popupDocuments.get("pop-nc"));
    const afterUndo1 = await db.pageDocuments.get(pageId);
    assert.equal(afterUndo1.contentJson.content[0].content[0].text, "Hello");
    assert.equal(afterUndo1.contentJson.content[1].attrs.id, "b2");

    // 2nd Undo reverts "Hello" back to "H"
    assert.equal(await performUndo(userId), true);
    const afterUndo2 = await db.pageDocuments.get(pageId);
    assert.equal(afterUndo2.contentJson.content[0].content[0].text, "H");
  } finally {
    __setLocalDbForTests(null);
  }
});
