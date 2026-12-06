import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import {
  applyBreadcrumbPatch,
  isSameSlashTrigger,
  shouldAcceptLoadedPage,
} from "../lib/editor/stabilityHelpers.js";

function collectSourceFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (/\.(js|jsx|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test("shouldAcceptLoadedPage rejects stale async sequence and protects newer local page title edits", () => {
  // Stale async response from an earlier loadPage() call
  assert.deepEqual(
    shouldAcceptLoadedPage({
      requestSeq: 1,
      latestSeq: 2,
      startLocalVersion: 0,
      currentLocalVersion: 0,
      pendingLocalWrites: 0,
      isTitleComposing: false,
      hasExistingPage: true,
    }),
    { accept: false, acceptPageMeta: false },
  );

  // User typed into the title while loadPage() was awaiting IndexedDB
  assert.deepEqual(
    shouldAcceptLoadedPage({
      requestSeq: 2,
      latestSeq: 2,
      startLocalVersion: 3,
      currentLocalVersion: 4,
      pendingLocalWrites: 0,
      isTitleComposing: false,
      hasExistingPage: true,
    }),
    { accept: true, acceptPageMeta: false },
  );

  // Local write still pending in metaWriteQueue
  assert.deepEqual(
    shouldAcceptLoadedPage({
      requestSeq: 2,
      latestSeq: 2,
      startLocalVersion: 4,
      currentLocalVersion: 4,
      pendingLocalWrites: 1,
      isTitleComposing: false,
      hasExistingPage: true,
    }),
    { accept: true, acceptPageMeta: false },
  );

  // User is actively composing Arabic/IME characters in title
  assert.deepEqual(
    shouldAcceptLoadedPage({
      requestSeq: 2,
      latestSeq: 2,
      startLocalVersion: 4,
      currentLocalVersion: 4,
      pendingLocalWrites: 0,
      isTitleComposing: true,
      hasExistingPage: true,
    }),
    { accept: true, acceptPageMeta: false },
  );

  // Initial load or clean external reload with no concurrent local edits
  assert.deepEqual(
    shouldAcceptLoadedPage({
      requestSeq: 2,
      latestSeq: 2,
      startLocalVersion: 4,
      currentLocalVersion: 4,
      pendingLocalWrites: 0,
      isTitleComposing: false,
      hasExistingPage: true,
    }),
    { accept: true, acceptPageMeta: true },
  );
});

test("isSameSlashTrigger compares trigger coordinates and query without unnecessary re-renders", () => {
  assert.equal(isSameSlashTrigger(null, null), true);
  assert.equal(
    isSameSlashTrigger(null, { from: 1, to: 2, query: "", kind: "/" }),
    false,
  );
  assert.equal(
    isSameSlashTrigger(
      { from: 3, to: 5, query: "h1", kind: "/" },
      { from: 3, to: 5, query: "h1", kind: "/" },
    ),
    true,
  );
  assert.equal(
    isSameSlashTrigger(
      { from: 3, to: 5, query: "h1", kind: "/" },
      { from: 3, to: 6, query: "h12", kind: "/" },
    ),
    false,
  );
});

test("applyBreadcrumbPatch immutably updates matching page title/icon only", () => {
  const initial = [
    { id: "parent", title: "Parent", icon: null },
    { id: "current", title: "Old", icon: null },
  ];
  const next = applyBreadcrumbPatch(initial, "current", {
    title: "مرحبا بالعالم",
  });
  assert.notEqual(next, initial);
  assert.equal(next[0], initial[0]);
  assert.equal(next[1].title, "مرحبا بالعالم");

  // Unrelated patch keeps exact array reference
  assert.equal(
    applyBreadcrumbPatch(initial, "current", { appearance: { font: "serif" } }),
    initial,
  );
});

test("Zero legacy TipTap v2 setContent(doc, false) calls remain in components/ or lib/", () => {
  const root = process.cwd();
  const files = [
    ...collectSourceFiles(path.join(root, "components")),
    ...collectSourceFiles(path.join(root, "lib")),
  ];

  const offenders = [];
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    if (/\.setContent\s*\([^)]*,\s*false\s*\)/.test(src)) {
      offenders.push(path.relative(root, file));
    }
  }

  assert.deepEqual(offenders, []);
});

test("TipTap v3 setContent honors { emitUpdate: false } whereas boolean false still emits update", () => {
  let updateCount = 0;
  const editor = new Editor({
    extensions: [StarterKit],
    content: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Initial" }] }],
    },
    onUpdate: () => {
      updateCount += 1;
    },
  });

  // TipTap v3 correct signature suppresses onUpdate
  editor.commands.setContent(
    {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Updated cleanly" }] }],
    },
    { emitUpdate: false },
  );
  assert.equal(updateCount, 0);

  // Legacy TipTap v2 boolean argument fails to suppress onUpdate in v3
  editor.commands.setContent(
    {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Legacy call" }] }],
    },
    false,
  );
  assert.equal(updateCount, 1);

  editor.destroy();
});
