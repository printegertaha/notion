import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NOSHA_SHORTCUTS, matchEditorShortcut } from "../lib/editor/shortcuts.js";

function walkFiles(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".next", ".git"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (full.includes(`${path.sep}lib${path.sep}generated`)) continue;
    if (entry.isDirectory()) {
      walkFiles(full, results);
    } else {
      results.push(full);
    }
  }
  return results;
}

test("Zero authored TypeScript files or tsconfig.json exist in project", () => {
  const files = walkFiles(process.cwd());
  const tsFiles = files.filter(
    (f) => f.endsWith(".ts") || f.endsWith(".tsx") || path.basename(f) === "tsconfig.json",
  );
  assert.deepEqual(tsFiles, []);
});

test("package.json uses ESM module mode", () => {
  const pkg = JSON.parse(fs.readFileSync("./package.json", "utf8"));
  assert.equal(pkg.type, "module");
});

test("Ctrl+L shortcut is strictly prohibited and not bound", () => {
  assert.equal(
    NOSHA_SHORTCUTS.some((s) => s.code === "KeyL"),
    false,
  );
  assert.equal(
    matchEditorShortcut({ code: "KeyL", ctrlKey: true, shiftKey: false, altKey: false }),
    null,
  );
});
