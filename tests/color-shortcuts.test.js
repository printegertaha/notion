import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import { NOSHA_SHORTCUTS, matchEditorShortcut } from "../lib/editor/shortcuts.js";
import {
  NOSHA_COLOR_BY_ID,
  NOSHA_COLOR_PALETTE,
  SHADE_LEVELS,
  applyEditorColorShade,
  clearActiveColorShadeSession,
  executeColorShortcutAction,
  extractFallbackColor,
  getActiveColorShadeSession,
  getBgColorForShade,
  getTextColorForShade,
  isColorShortcutAction,
  matchShadeDigitForSession,
  matchesActiveColorShadeDigit,
  parseColorShortcutAction,
  resolveHighlightMeta,
  resolveHighlightTone,
  resolveShadeDigit,
  setActiveColorShadeSession,
  shouldEndShadeSessionOnKeyUp,
} from "../lib/editor/textColors.js";
import { NoshaHighlight } from "../lib/editor/extensions/noshaHighlight.js";
import { exportPageToHtml } from "../lib/importExport/exporters.js";
import { buildClipboardPayload } from "../lib/editor/clipboard.js";

function createTestEditor(text = "Hello world", { editable = true } = {}) {
  const content = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: text ? [{ type: "text", text }] : [],
      },
    ],
  };
  return new Editor({
    editable,
    extensions: [
      StarterKit.configure({ undoRedo: false }),
      TextStyle,
      Color,
      NoshaHighlight.configure({ multicolor: true }),
    ],
    content,
  });
}

function typeText(editor, text) {
  editor.commands.command(({ tr, dispatch }) => {
    if (dispatch) {
      tr.insertText(text);
    }
    return true;
  });
}

function getParagraphTextNodes(editor) {
  const json = JSON.parse(JSON.stringify(editor.getJSON()));
  return json.content?.[0]?.content || [];
}

test("All 10 text color, 10 background highlight, and 2 reset shortcuts match exact key codes", () => {
  const expected = [
    ["red", "KeyR", "ق"],
    ["yellow", "KeyY", "غ"],
    ["pink", "KeyP", "ح"],
    ["black", "KeyB", "لا"],
    ["blue", "KeyU", "ع"],
    ["green", "KeyG", "ل"],
    ["orange", "KeyO", "خ"],
    ["purple", "KeyV", "ر"],
    ["white", "KeyW", "ص"],
    ["gray", "KeyA", "ش"],
  ];

  assert.equal(NOSHA_COLOR_PALETTE.length, 10);

  for (const [id, code, arabicKey] of expected) {
    // Alt + [letter] -> text color (English & Arabic keyboard layouts)
    assert.equal(
      matchEditorShortcut({
        code,
        key: arabicKey,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: true,
      }),
      `text_color_${id}`,
    );

    // Ctrl + Alt + [letter] -> background / highlight color
    assert.equal(
      matchEditorShortcut({
        code,
        key: arabicKey,
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: true,
      }),
      `bg_color_${id}`,
    );

    // Meta + Alt + [letter] -> macOS support for background / highlight color
    assert.equal(
      matchEditorShortcut({
        code,
        key: id[0],
        ctrlKey: false,
        metaKey: true,
        shiftKey: false,
        altKey: true,
      }),
      `bg_color_${id}`,
    );

    assert.equal(isColorShortcutAction(`text_color_${id}`), true);
    assert.equal(isColorShortcutAction(`bg_color_${id}`), true);
  }

  // Reset shortcuts: Alt+X and Ctrl+Alt+X
  assert.equal(
    matchEditorShortcut({
      code: "KeyX",
      key: "ء",
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: true,
    }),
    "reset_text_color",
  );
  assert.equal(
    matchEditorShortcut({
      code: "KeyX",
      key: "ء",
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: true,
    }),
    "reset_bg_color",
  );
  assert.equal(isColorShortcutAction("reset_text_color"), true);
  assert.equal(isColorShortcutAction("reset_bg_color"), true);

  // Existing shortcuts & forbidden Ctrl+L remain unaffected
  assert.equal(
    matchEditorShortcut({ code: "KeyB", ctrlKey: true, shiftKey: false, altKey: false }),
    "bold",
  );
  assert.equal(
    matchEditorShortcut({ code: "KeyY", ctrlKey: true, shiftKey: false, altKey: false }),
    "redo",
  );
  assert.equal(
    matchEditorShortcut({ code: "KeyL", ctrlKey: true, shiftKey: false, altKey: false }),
    null,
  );
  assert.equal(
    matchEditorShortcut({ code: "KeyL", ctrlKey: false, shiftKey: false, altKey: true }),
    null,
  );
  assert.equal(
    matchEditorShortcut({ code: "KeyR", ctrlKey: false, shiftKey: true, altKey: true }),
    null,
  );
  assert.equal(
    matchEditorShortcut({ code: "KeyR", ctrlKey: false, shiftKey: false, altKey: false }),
    null,
  );
  assert.equal(NOSHA_SHORTCUTS.some((s) => s.code === "KeyL"), false);
});

test("Text color shortcuts apply to selected text and reset cleanly via Alt+X without touching highlight", () => {
  const editor = createTestEditor("Hello world");
  try {
    // Select "Hello" (positions 1..6)
    editor.commands.setTextSelection({ from: 1, to: 6 });

    assert.equal(executeColorShortcutAction(editor, "text_color_red"), true);
    let nodes = getParagraphTextNodes(editor);
    assert.equal(nodes[0].text, "Hello");
    assert.deepEqual(nodes[0].marks, [
      { type: "textStyle", attrs: { color: NOSHA_COLOR_BY_ID.red.textColor } },
    ]);
    assert.equal(nodes[1].text, " world");
    assert.equal(nodes[1].marks, undefined);

    // Also add yellow highlight to "Hello", then switch text color to blue
    assert.equal(executeColorShortcutAction(editor, "bg_color_yellow"), true);
    assert.equal(executeColorShortcutAction(editor, "text_color_blue"), true);
    nodes = getParagraphTextNodes(editor);
    assert.equal(nodes[0].marks.length, 2);
    assert.deepEqual(
      nodes[0].marks.find((m) => m.type === "textStyle"),
      { type: "textStyle", attrs: { color: NOSHA_COLOR_BY_ID.blue.textColor } },
    );
    assert.deepEqual(
      nodes[0].marks.find((m) => m.type === "highlight"),
      { type: "highlight", attrs: { color: NOSHA_COLOR_BY_ID.yellow.bgColor } },
    );

    // Alt+X resets text color only, leaving highlight intact and leaving zero empty textStyle marks
    assert.equal(executeColorShortcutAction(editor, "reset_text_color"), true);
    nodes = getParagraphTextNodes(editor);
    assert.deepEqual(nodes[0].marks, [
      { type: "highlight", attrs: { color: NOSHA_COLOR_BY_ID.yellow.bgColor } },
    ]);
  } finally {
    editor.destroy();
  }
});

test("Background highlight shortcuts apply deterministically to selected text and remove cleanly via Ctrl+Alt+X", () => {
  const editor = createTestEditor("Hello world");
  try {
    // Select "world" (positions 7..12)
    editor.commands.setTextSelection({ from: 7, to: 12 });

    // Apply green text color first
    assert.equal(executeColorShortcutAction(editor, "text_color_green"), true);
    // Apply pink highlight twice: must stay pink (NOT toggle off!) and keep green text color
    assert.equal(executeColorShortcutAction(editor, "bg_color_pink"), true);
    assert.equal(executeColorShortcutAction(editor, "bg_color_pink"), true);

    let nodes = getParagraphTextNodes(editor);
    assert.equal(nodes[1].text, "world");
    assert.deepEqual(
      nodes[1].marks.find((m) => m.type === "highlight"),
      { type: "highlight", attrs: { color: NOSHA_COLOR_BY_ID.pink.bgColor } },
    );
    assert.deepEqual(
      nodes[1].marks.find((m) => m.type === "textStyle"),
      { type: "textStyle", attrs: { color: NOSHA_COLOR_BY_ID.green.textColor } },
    );

    // Switch highlight to purple
    assert.equal(executeColorShortcutAction(editor, "bg_color_purple"), true);
    nodes = getParagraphTextNodes(editor);
    assert.deepEqual(
      nodes[1].marks.find((m) => m.type === "highlight"),
      { type: "highlight", attrs: { color: NOSHA_COLOR_BY_ID.purple.bgColor } },
    );

    // Ctrl+Alt+X removes highlight completely while keeping green text color
    assert.equal(executeColorShortcutAction(editor, "reset_bg_color"), true);
    nodes = getParagraphTextNodes(editor);
    assert.deepEqual(nodes[1].marks, [
      { type: "textStyle", attrs: { color: NOSHA_COLOR_BY_ID.green.textColor } },
    ]);
    assert.equal(
      nodes.some((n) => (n.marks || []).some((m) => m.type === "highlight")),
      false,
    );
  } finally {
    editor.destroy();
  }
});

test("Empty selection (collapsed cursor) activates color & highlight for newly typed text and resets cleanly", () => {
  const editor = createTestEditor("");
  try {
    editor.commands.setTextSelection(1);

    // 1. Activate Orange text color before typing
    assert.equal(executeColorShortcutAction(editor, "text_color_orange"), true);
    typeText(editor, "Hi ");

    // 2. Activate Black highlight + White text before typing
    assert.equal(executeColorShortcutAction(editor, "bg_color_black"), true);
    assert.equal(executeColorShortcutAction(editor, "text_color_white"), true);
    typeText(editor, "Badge");

    // 3. Reset highlight only (Ctrl+Alt+X) -> keep white text, no <mark>
    assert.equal(executeColorShortcutAction(editor, "reset_bg_color"), true);
    typeText(editor, " WhiteOnly");

    // 4. Reset text color (Alt+X) -> plain default text with zero marks
    assert.equal(executeColorShortcutAction(editor, "reset_text_color"), true);
    typeText(editor, " Default");

    const nodes = getParagraphTextNodes(editor);
    assert.equal(nodes.length, 4);

    assert.equal(nodes[0].text, "Hi ");
    assert.deepEqual(nodes[0].marks, [
      { type: "textStyle", attrs: { color: NOSHA_COLOR_BY_ID.orange.textColor } },
    ]);

    assert.equal(nodes[1].text, "Badge");
    assert.equal(nodes[1].marks.length, 2);
    assert.deepEqual(
      nodes[1].marks.find((m) => m.type === "textStyle"),
      { type: "textStyle", attrs: { color: NOSHA_COLOR_BY_ID.white.textColor } },
    );
    assert.deepEqual(
      nodes[1].marks.find((m) => m.type === "highlight"),
      { type: "highlight", attrs: { color: NOSHA_COLOR_BY_ID.black.bgColor } },
    );

    assert.equal(nodes[2].text, " WhiteOnly");
    assert.deepEqual(nodes[2].marks, [
      { type: "textStyle", attrs: { color: NOSHA_COLOR_BY_ID.white.textColor } },
    ]);

    assert.equal(nodes[3].text, " Default");
    assert.equal(nodes[3].marks, undefined);
  } finally {
    editor.destroy();
  }
});

test("NoshaHighlight renders rounded-pill semantic attributes without inline color override and ignores readOnly editors", () => {
  const editor = createTestEditor("Sample");
  try {
    editor.commands.setTextSelection({ from: 1, to: 7 });
    executeColorShortcutAction(editor, "bg_color_black");
    const highlightMark = editor.state.doc
      .nodeAt(1)
      .marks.find((m) => m.type.name === "highlight");
    assert.ok(highlightMark);
    const domSpec = editor.schema.marks.highlight.spec.toDOM(highlightMark, true);
    assert.equal(domSpec[0], "mark");
    assert.equal(domSpec[1]["data-nosha-bg"], "black");
    assert.equal(domSpec[1]["data-color"], NOSHA_COLOR_BY_ID.black.bgColor);
    assert.equal(
      domSpec[1].style,
      `background-color: ${NOSHA_COLOR_BY_ID.black.bgColor}`,
    );
    assert.equal(resolveHighlightTone(NOSHA_COLOR_BY_ID.white.bgColor), "white");
    assert.equal(resolveHighlightTone("#000000"), "black");
  } finally {
    editor.destroy();
  }

  const roEditor = createTestEditor("ReadOnly", { editable: false });
  try {
    roEditor.commands.setTextSelection({ from: 1, to: 9 });
    assert.equal(executeColorShortcutAction(roEditor, "text_color_red"), false);
    assert.equal(executeColorShortcutAction(roEditor, "bg_color_yellow"), false);
    assert.equal(getParagraphTextNodes(roEditor)[0].marks, undefined);
  } finally {
    roEditor.destroy();
  }
});

test("globals.css applies soft rounded pill styling to highlights and NoshaEditor calls preventDefault", () => {
  const root = process.cwd();
  const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");
  assert.match(css, /\.nosha-prosemirror mark\s*\{[\s\S]*border-radius:\s*4px;/);
  assert.match(css, /\.nosha-prosemirror mark\s*\{[\s\S]*padding:\s*1px 4px;/);
  assert.match(css, /\.nosha-prosemirror mark\s*\{[\s\S]*box-decoration-break:\s*clone;/);

  for (const color of NOSHA_COLOR_PALETTE) {
    assert.ok(css.includes(`--nosha-text-${color.id}:`), `Missing --nosha-text-${color.id}`);
    assert.ok(css.includes(`--nosha-bg-${color.id}:`), `Missing --nosha-bg-${color.id}`);
  }

  const editorSrc = fs.readFileSync(
    path.join(root, "components/editor/NoshaEditor.jsx"),
    "utf8",
  );
  assert.match(
    editorSrc,
    /if\s*\(isColorShortcutAction\(action\)\)\s*\{[\s\S]*event\.preventDefault\(\);[\s\S]*executeColorShortcutAction\(ed,\s*action\);/,
  );
  assert.match(
    editorSrc,
    /const activeShade = getActiveColorShadeSession\(\);[\s\S]*matchShadeDigitForSession\(activeShade,\s*event\)[\s\S]*event\.preventDefault\(\);[\s\S]*applyEditorColorShade\(ed,\s*shadeHit\);/,
  );
  assert.match(editorSrc, /window\.addEventListener\("keyup",\s*onKeyUp,\s*true\)/);

  const providersSrc = fs.readFileSync(
    path.join(root, "components/providers/AppProviders.jsx"),
    "utf8",
  );
  assert.match(providersSrc, /if\s*\(matchesActiveColorShadeDigit\(e\)\)\s*\{\s*return;\s*\}/);

  const shadesCss = fs.readFileSync(
    path.join(root, "app/nosha-color-shades.css"),
    "utf8",
  );
  assert.ok(css.includes('@import "./nosha-color-shades.css";'));
  for (const color of NOSHA_COLOR_PALETTE) {
    for (const shade of SHADE_LEVELS) {
      assert.ok(
        shadesCss.includes(`--nosha-text-${color.id}-${shade}:`),
        `Missing --nosha-text-${color.id}-${shade}`,
      );
      assert.ok(
        shadesCss.includes(`--nosha-bg-${color.id}-${shade}:`),
        `Missing --nosha-bg-${color.id}-${shade}`,
      );
    }
  }
});

test("Shade chord state machine tracks held Alt / Ctrl+Alt, handles 1-9 sequentially, and clears on release", () => {
  const owner = Symbol("test-editor");
  clearActiveColorShadeSession();

  // Digit extraction across Digit, Numpad, and Arabic-Indic fallback
  assert.equal(resolveShadeDigit({ code: "Digit1", key: "١" }), 1);
  assert.equal(resolveShadeDigit({ code: "Digit9", key: "٩" }), 9);
  assert.equal(resolveShadeDigit({ code: "Numpad5", key: "5" }), 5);
  assert.equal(resolveShadeDigit({ code: "Digit0", key: "0" }), null);
  assert.equal(resolveShadeDigit({ code: "KeyR", key: "r" }), null);
  assert.equal(resolveShadeDigit({ key: "٧" }), 7);

  // Start text-color shade session (Alt held after Alt+R)
  const parsedText = parseColorShortcutAction("text_color_red");
  assert.deepEqual(parsedText, { mode: "text", colorId: "red" });
  const textSession = setActiveColorShadeSession({
    ...parsedText,
    editorId: owner,
    shade: null,
  });

  // Releasing R while Alt stays pressed must NOT end the session
  assert.equal(
    shouldEndShadeSessionOnKeyUp(textSession, { code: "KeyR", key: "r", altKey: true }),
    false,
  );
  // Pressing Alt+1..9 (including Alt+8 and Alt+9) matches shade mode and yields AppProviders
  assert.deepEqual(
    matchShadeDigitForSession(textSession, { code: "Digit3", altKey: true, ctrlKey: false, shiftKey: false }),
    { mode: "text", colorId: "red", shade: 3 },
  );
  assert.equal(
    matchesActiveColorShadeDigit({ code: "Digit8", altKey: true, ctrlKey: false, shiftKey: false }),
    true,
  );
  assert.equal(
    matchesActiveColorShadeDigit({ code: "Digit9", altKey: true, ctrlKey: false, shiftKey: false }),
    true,
  );
  // Wrong modifier combinations must NOT match text shade mode
  assert.equal(
    matchShadeDigitForSession(textSession, { code: "Digit3", altKey: true, ctrlKey: true, shiftKey: false }),
    null,
  );
  assert.equal(
    matchShadeDigitForSession(textSession, { code: "Digit3", altKey: false, ctrlKey: false, shiftKey: false }),
    null,
  );

  // Releasing Alt immediately ends text shade mode
  assert.equal(
    shouldEndShadeSessionOnKeyUp(textSession, { code: "AltLeft", key: "Alt", altKey: false }),
    true,
  );
  clearActiveColorShadeSession(owner);
  assert.equal(getActiveColorShadeSession(), null);
  assert.equal(
    matchesActiveColorShadeDigit({ code: "Digit9", altKey: true, ctrlKey: false, shiftKey: false }),
    false,
  );

  // Background shade session (Ctrl + Alt held after Ctrl+Alt+B)
  const bgSession = setActiveColorShadeSession({
    mode: "bg",
    colorId: "black",
    editorId: owner,
    shade: null,
  });
  assert.equal(
    shouldEndShadeSessionOnKeyUp(bgSession, { code: "KeyB", key: "b", ctrlKey: true, altKey: true }),
    false,
  );
  assert.deepEqual(
    matchShadeDigitForSession(bgSession, { code: "Digit1", ctrlKey: true, altKey: true, shiftKey: false }),
    { mode: "bg", colorId: "black", shade: 1 },
  );
  assert.deepEqual(
    matchShadeDigitForSession(bgSession, { code: "Digit6", metaKey: true, altKey: true, shiftKey: false }),
    { mode: "bg", colorId: "black", shade: 6 },
  );
  // Releasing EITHER Ctrl or Alt immediately ends bg shade mode
  assert.equal(
    shouldEndShadeSessionOnKeyUp(bgSession, { code: "ControlLeft", key: "Control", ctrlKey: false, altKey: true }),
    true,
  );
  assert.equal(
    shouldEndShadeSessionOnKeyUp(bgSession, { code: "AltLeft", key: "Alt", ctrlKey: true, altKey: false }),
    true,
  );
  clearActiveColorShadeSession(owner);
});

test("Shade adjustments (1-9) work sequentially on selected text and collapsed cursor typing for both text & highlight", () => {
  const editor = createTestEditor("Hello world");
  try {
    // 1. Selected text: apply Red, then try shade 1 -> 5 -> 9 sequentially
    editor.commands.setTextSelection({ from: 1, to: 6 });
    assert.equal(executeColorShortcutAction(editor, "text_color_red"), true);
    assert.equal(applyEditorColorShade(editor, { mode: "text", colorId: "red", shade: 1 }), true);
    assert.deepEqual(getParagraphTextNodes(editor)[0].marks, [
      { type: "textStyle", attrs: { color: getTextColorForShade("red", 1) } },
    ]);

    assert.equal(applyEditorColorShade(editor, { mode: "text", colorId: "red", shade: 9 }), true);
    assert.deepEqual(getParagraphTextNodes(editor)[0].marks, [
      { type: "textStyle", attrs: { color: getTextColorForShade("red", 9) } },
    ]);

    // 2. Selected text highlight: apply Blue, then try shade 2 -> 8 sequentially without touching text color
    assert.equal(executeColorShortcutAction(editor, "bg_color_blue"), true);
    assert.equal(applyEditorColorShade(editor, { mode: "bg", colorId: "blue", shade: 2 }), true);
    assert.equal(applyEditorColorShade(editor, { mode: "bg", colorId: "blue", shade: 8 }), true);
    const marks = getParagraphTextNodes(editor)[0].marks;
    assert.equal(marks.length, 2);
    assert.deepEqual(
      marks.find((m) => m.type === "textStyle"),
      { type: "textStyle", attrs: { color: getTextColorForShade("red", 9) } },
    );
    assert.deepEqual(
      marks.find((m) => m.type === "highlight"),
      { type: "highlight", attrs: { color: getBgColorForShade("blue", 8) } },
    );

    // Verify rendered <mark> attributes include auto-contrast metadata
    const hlMark = editor.state.doc.nodeAt(1).marks.find((m) => m.type.name === "highlight");
    const domSpec = editor.schema.marks.highlight.spec.toDOM(hlMark, true);
    assert.equal(domSpec[1]["data-nosha-bg"], "blue-8");
    assert.equal(domSpec[1]["data-nosha-fg-light"], "light");
    assert.equal(domSpec[1]["data-nosha-fg-dark"], "light");

    // 3. Collapsed cursor (new typing): Green shade 7 text + Yellow shade 2 -> 6 pill
    const endPos = editor.state.doc.content.size - 1;
    editor.commands.setTextSelection(endPos);
    assert.equal(executeColorShortcutAction(editor, "text_color_green"), true);
    assert.equal(applyEditorColorShade(editor, { mode: "text", colorId: "green", shade: 7 }), true);
    assert.equal(executeColorShortcutAction(editor, "bg_color_yellow"), true);
    assert.equal(applyEditorColorShade(editor, { mode: "bg", colorId: "yellow", shade: 2 }), true);
    assert.equal(applyEditorColorShade(editor, { mode: "bg", colorId: "yellow", shade: 6 }), true);
    typeText(editor, "!");

    const lastNode = getParagraphTextNodes(editor).at(-1);
    assert.equal(lastNode.text, "!");
    assert.deepEqual(
      lastNode.marks.find((m) => m.type === "textStyle"),
      { type: "textStyle", attrs: { color: getTextColorForShade("green", 7) } },
    );
    assert.deepEqual(
      lastNode.marks.find((m) => m.type === "highlight"),
      { type: "highlight", attrs: { color: getBgColorForShade("yellow", 6) } },
    );
  } finally {
    editor.destroy();
  }
});

test("All 180 light & dark highlight shades meet WCAG AA contrast (>= 4.5:1) and preserve contrast in export & clipboard", () => {
  const hexToRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const relLum = ([r, g, b]) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a, b) => {
    const l1 = relLum(hexToRgb(a));
    const l2 = relLum(hexToRgb(b));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  for (const color of NOSHA_COLOR_PALETTE) {
    assert.equal(color.textShades.length, 9);
    assert.equal(color.bgShades.length, 9);
    for (const s of color.bgShades) {
      const fgL = s.fgLight === "light" ? "#ffffff" : "#18181b";
      const fgD = s.fgDark === "light" ? "#ffffff" : "#18181b";
      assert.ok(
        contrast(fgL, s.light) >= 4.5,
        `Light contrast < 4.5 for ${color.id}-${s.shade}: ${s.light}`,
      );
      assert.ok(
        contrast(fgD, s.dark) >= 4.5,
        `Dark contrast < 4.5 for ${color.id}-${s.shade}: ${s.dark}`,
      );
      const meta = resolveHighlightMeta(s.value);
      assert.equal(meta.tone, `${color.id}-${s.shade}`);
      assert.equal(meta.fgLight, s.fgLight);
      assert.equal(meta.fgDark, s.fgDark);
      assert.equal(extractFallbackColor(s.value), s.light);
    }
  }

  // Export & clipboard compatibility for shaded colors
  const redBg9 = getBgColorForShade("red", 9);
  const blueText7 = getTextColorForShade("blue", 7);
  const sampleDoc = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        attrs: { id: "p-shade-1", direction: "rtl", alignment: "right" },
        content: [
          {
            type: "text",
            text: "Strong pill",
            marks: [{ type: "highlight", attrs: { color: redBg9 } }],
          },
          {
            type: "text",
            text: "Deep blue",
            marks: [{ type: "textStyle", attrs: { color: blueText7 } }],
          },
        ],
      },
    ],
  };

  const exportedHtml = exportPageToHtml({
    page: { id: "pg-1", title: "Shades", titleDirection: "rtl" },
    doc: { contentJson: sampleDoc },
  });
  assert.match(exportedHtml, /data-nosha-bg="red-9"/);
  assert.match(exportedHtml, /data-nosha-fg-light="light"/);
  assert.match(exportedHtml, /mark\[data-nosha-fg-light="light"\]\{color:#fafafa\}/);
  assert.ok(exportedHtml.includes(blueText7));

  const clip = buildClipboardPayload({
    mode: "copy",
    sourcePageId: "pg-1",
    nodes: sampleDoc.content,
    popups: [],
  });
  assert.ok(clip.html.includes(`background-color:${extractFallbackColor(redBg9)};color:#fafafa`));
  assert.ok(clip.html.includes(`color:${extractFallbackColor(blueText7)}`));
  assert.ok(clip.jsonString.includes(redBg9));
  assert.ok(clip.jsonString.includes(blueText7));
});

test("Text color shades ramp monotonically from weakest (1) to full-saturation maximum intensity (9) in both light & dark modes", () => {
  const hexToRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgbToSat = ([r, g, b]) => {
    const nr = r / 255;
    const ng = g / 255;
    const nb = b / 255;
    const max = Math.max(nr, ng, nb);
    const min = Math.min(nr, ng, nb);
    if (max === min) return 0;
    const l = (max + min) / 2;
    const d = max - min;
    return l > 0.5 ? d / (2 - max - min) : d / (max + min);
  };
  const relLum = ([r, g, b]) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a, b) => {
    const l1 = relLum(hexToRgb(a));
    const l2 = relLum(hexToRgb(b));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const chromaticIds = new Set(["red", "yellow", "pink", "blue", "green", "orange", "purple"]);
  for (const color of NOSHA_COLOR_PALETTE) {
    const s1 = color.textShades[0];
    const s5 = color.textShades[4];
    const s9 = color.textShades[8];

    if (chromaticIds.has(color.id)) {
      // Shade 9 must be full-chroma (100% saturation, never washed-out pastel!) in both light & dark
      assert.ok(
        rgbToSat(hexToRgb(s9.light)) >= 0.99,
        `Light shade 9 of ${color.id} (${s9.light}) must be full saturation`,
      );
      assert.ok(
        rgbToSat(hexToRgb(s9.dark)) >= 0.99,
        `Dark shade 9 of ${color.id} (${s9.dark}) must be full saturation`,
      );
      // Monotonic visual intensity: shade 1 < shade 5 < shade 9 against respective canvas
      assert.ok(contrast(s1.light, "#ffffff") < contrast(s5.light, "#ffffff"));
      assert.ok(contrast(s5.light, "#ffffff") < contrast(s9.light, "#ffffff"));
      assert.ok(contrast(s1.dark, "#191919") < contrast(s5.dark, "#191919"));
      assert.ok(contrast(s5.dark, "#191919") < contrast(s9.dark, "#191919"));
      // Shade 9 must remain strongly readable (>= 4.5:1) in both modes
      assert.ok(contrast(s9.light, "#ffffff") >= 4.5, `Light shade 9 contrast low for ${color.id}`);
      assert.ok(contrast(s9.dark, "#191919") >= 4.5, `Dark shade 9 contrast low for ${color.id}`);
    }
  }
});

test("Editor ::selection preserves live text colors/shades and translucent highlight visibility across Light, Dark, and Forced Colors modes", () => {
  const root = process.cwd();
  const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");

  // 1. Theme-aware selection tokens
  assert.match(css, /--nosha-text-select-bg:\s*rgba\(35,\s*131,\s*226,\s*0\.24\);/);
  assert.match(css, /--nosha-text-select-bg:\s*rgba\(35,\s*131,\s*226,\s*0\.34\);/);
  assert.match(css, /--nosha-mark-select-bg-on-light:\s*rgba\(35,\s*131,\s*226,\s*0\.15\);/);
  assert.match(css, /--nosha-mark-select-bg-on-dark:\s*rgba\(96,\s*165,\s*250,\s*0\.18\);/);
  assert.match(css, /--nosha-mark-select-bg:\s*var\(--nosha-mark-select-bg-on-light\);/);
  assert.match(css, /--nosha-mark-select-bg:\s*var\(--nosha-mark-select-bg-on-dark\);/);

  // 2. Editor text selection keeps blue background while preserving originating element's color via currentColor
  assert.match(
    css,
    /\.nosha-prosemirror::selection,\s*\.nosha-prosemirror \*::selection\s*\{[\s\S]*background-color:\s*var\(--nosha-text-select-bg\);[\s\S]*color:\s*currentColor;/,
  );

  // 3. Highlight pills (<mark> and nested marks/spans inside <mark>) use lighter translucent selection veil
  assert.match(
    css,
    /\.nosha-prosemirror mark::selection,\s*\.nosha-prosemirror mark \*::selection\s*\{[\s\S]*background-color:\s*var\(--nosha-mark-select-bg\);[\s\S]*color:\s*currentColor;/,
  );

  // 4. Adaptive selection veil for dark pills in light mode & light pills in dark mode
  assert.match(
    css,
    /\.nosha-prosemirror mark\[data-nosha-fg-light="light"\]::selection,\s*\.nosha-prosemirror mark\[data-nosha-fg-light="light"\] \*::selection\s*\{[\s\S]*background-color:\s*var\(--nosha-mark-select-bg-on-dark\);/,
  );
  assert.match(
    css,
    /:root:has\(> head > meta\[name="color-scheme"\]\[content="dark"\]\) \.nosha-prosemirror mark\[data-nosha-fg-dark="dark"\]::selection,[\s\S]*background-color:\s*var\(--nosha-mark-select-bg-on-light\);/,
  );

  // 5. Forced Colors Mode accessibility override
  assert.match(
    css,
    /@media \(forced-colors: active\)[\s\S]*\.nosha-prosemirror::selection,\s*\.nosha-prosemirror \*::selection\s*\{[\s\S]*background-color:\s*Highlight !important;[\s\S]*color:\s*HighlightText !important;/,
  );

  // 6. Verify composited readability & selection visibility across all 180 light & dark highlight shades
  const hexToRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const blend = (bg, fg, a) => bg.map((c, i) => Math.round(fg[i] * a + c * (1 - a)));
  const relLum = ([r, g, b]) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (c1, c2) => {
    const l1 = relLum(c1);
    const l2 = relLum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const rgbDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  for (const color of NOSHA_COLOR_PALETTE) {
    for (const s of color.bgShades) {
      const bgL = hexToRgb(s.light);
      const compL =
        s.fgLight === "dark"
          ? blend(bgL, [35, 131, 226], 0.15)
          : blend(bgL, [96, 165, 250], 0.18);
      const fgL = s.fgLight === "light" ? [250, 250, 250] : [24, 24, 27];
      assert.ok(
        contrast(fgL, compL) >= 3.8,
        `Selected light highlight readability too low for ${color.id}-${s.shade}`,
      );
      assert.ok(
        rgbDist(bgL, compL) >= 10,
        `Selection veil too subtle on light highlight ${color.id}-${s.shade}`,
      );

      const bgD = hexToRgb(s.dark);
      const compD =
        s.fgDark === "light"
          ? blend(bgD, [96, 165, 250], 0.18)
          : blend(bgD, [35, 131, 226], 0.15);
      const fgD = s.fgDark === "light" ? [250, 250, 250] : [24, 24, 27];
      assert.ok(
        contrast(fgD, compD) >= 3.8,
        `Selected dark highlight readability too low for ${color.id}-${s.shade}`,
      );
      assert.ok(
        rgbDist(bgD, compD) >= 10,
        `Selection veil too subtle on dark highlight ${color.id}-${s.shade}`,
      );
    }
  }
});
