import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

function walkJsFiles(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".next", ".git"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full.includes(`${path.sep}app${path.sep}api`)) continue;
      walkJsFiles(full, results);
    } else if (full.endsWith(".js") || full.endsWith(".jsx")) {
      results.push(full);
    }
  }
  return results;
}

test("Zero spinners, animate-pulse placeholders, or plain Loading/Updating text remain in UI", () => {
  const files = [
    ...walkJsFiles(path.join(process.cwd(), "app")),
    ...walkJsFiles(path.join(process.cwd(), "components")),
  ];

  const forbidden = [
    { name: "animate-spin", re: /\banimate-spin\b/ },
    { name: "animate-pulse", re: /\banimate-pulse\b/ },
    { name: "Loader2 icon", re: /\bLoader2\b/ },
    { name: "t.common.loading", re: /\bt\.common\.loading\b/ },
    { name: "Updating… text", re: /Updating…|جاري التحديث/ },
    { name: "Loading… text", re: /"Loading[^"]*"|جاري التحميل/ },
    { name: "Searching… text", re: /"Searching[^"]*"|جاري البحث/ },
  ];

  const violations = [];
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(process.cwd(), file);
    for (const rule of forbidden) {
      if (rule.re.test(content)) {
        violations.push(`${rel}: matched ${rule.name}`);
      }
    }
  }

  assert.deepEqual(violations, []);
});

test("globals.css implements OKLab theme tokens, cap/lh typography sizing, reduced-motion, RTL, and forced-colors", () => {
  const css = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");

  assert.ok(css.includes("--skeleton-tone: color-mix(in oklab"));
  assert.ok(css.includes("--skeleton-highlight: color-mix(in oklab"));
  assert.ok(css.includes("--bar-height: 1.25cap"));
  assert.ok(css.includes("min-block-size: 1lh"));
  assert.ok(css.includes(".nosha-skeleton-btn[aria-busy=\"true\"]"));
  assert.ok(css.includes("@media (prefers-reduced-motion: no-preference)"));
  assert.ok(css.includes("nosha-skeleton-sweep-rtl"));
  assert.ok(css.includes("nosha-skeleton-local-rtl"));
  assert.ok(css.includes("@media (forced-colors: active)"));
  assert.ok(css.includes("forced-color-adjust: none"));
});

test("Skeleton.jsx provides accessible primitives and layout-matched skeletons", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "components/common/Skeleton.jsx"),
    "utf8",
  );

  assert.ok(src.includes('aria-busy="true"'));
  assert.ok(src.includes('aria-hidden="true"'));
  assert.ok(src.includes("inert"));
  assert.ok(src.includes("export function SkeletonRegion"));
  assert.ok(src.includes("export function SkeletonBox"));
  assert.ok(src.includes("export function SkeletonCircle"));
  assert.ok(src.includes("export function SkeletonText"));
  assert.ok(src.includes("export function SkeletonImage"));
  assert.ok(src.includes("export function WorkspaceShellSkeleton"));
  assert.ok(src.includes("export function PageWorkspaceSkeleton"));
  assert.ok(src.includes("export function InboxPopoverSkeleton"));
});
