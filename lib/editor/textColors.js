/**
 * Single source of truth for Nosha editor text & highlight (background pill) colors,
 * 9-level shade scales (1 = softest/lightest -> 9 = strongest/deepest),
 * modifier-held chord state machine, and TipTap/ProseMirror command helpers.
 */

export const SHADE_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const TEXT_SHADE_SPECS = {
  red: {
    light: ["#efa0a0", "#e98181", "#e46464", "#de4c4e", "#d9383a", "#c42629", "#a91c20", "#8f1519", "#730e12"],
    dark:  ["#8c3d3d", "#a84a4a", "#c45757", "#df6464", "#f87171", "#ff8282", "#ff9696", "#ffabab", "#ffc4c4"],
  },
  yellow: {
    light: ["#dec162", "#d2ad3d", "#c2971f", "#ae820a", "#9a6d00", "#855b00", "#704b00", "#5c3c00", "#472d00"],
    dark:  ["#756220", "#967e24", "#b89a24", "#dbb81c", "#facc15", "#fdd93a", "#ffe35e", "#ffec82", "#fff5a8"],
  },
  pink: {
    light: ["#efa3c8", "#e880b3", "#e2619f", "#dc4890", "#d63384", "#bd2270", "#a0195d", "#84124b", "#690b3b"],
    dark:  ["#8a3a61", "#a64675", "#c2548a", "#dd63a0", "#f472b6", "#ff85c4", "#ff99cf", "#ffb0dc", "#ffc7e7"],
  },
  black: {
    light: ["#9ca3af", "#858b96", "#6e737d", "#575b63", "#41444a", "#2f3136", "#1f2024", "#111114", "#000000"],
    dark:  ["#9ca3af", "#858b96", "#6e737d", "#575b63", "#41444a", "#2f3136", "#1f2024", "#111114", "#000000"],
  },
  blue: {
    light: ["#94c1f5", "#72abf0", "#5295e8", "#3580de", "#1d6fd1", "#175db5", "#124c96", "#0d3c78", "#082c5c"],
    dark:  ["#355b8a", "#406ea6", "#4b81c4", "#5593e0", "#60a5fa", "#78b5ff", "#91c4ff", "#abd3ff", "#c7e2ff"],
  },
  green: {
    light: ["#93cfa9", "#72bd90", "#55ab79", "#3f9462", "#2f7d4e", "#246940", "#1a5633", "#124427", "#0b331c"],
    dark:  ["#296643", "#327d52", "#3b9762", "#43b872", "#4ade80", "#68e896", "#87f0ad", "#a8f6c4", "#c9fbd9"],
  },
  orange: {
    light: ["#f2b47e", "#ec9955", "#e27e31", "#d36814", "#c05400", "#a84500", "#8e3800", "#742c00", "#5c2100"],
    dark:  ["#854c21", "#a35d26", "#c26f2b", "#e08033", "#fb923c", "#ffa359", "#ffb578", "#ffc799", "#ffd9ba"],
  },
  purple: {
    light: ["#c5a8e3", "#b38fdb", "#9f75cf", "#8d5ec3", "#7e4bb8", "#6c3aa5", "#5a2c8f", "#482078", "#371661"],
    dark:  ["#66428c", "#7d51ab", "#9462c9", "#ab73e3", "#c084fc", "#cd99ff", "#d9b0ff", "#e5c7ff", "#f0deff"],
  },
  white: {
    light: ["#9ca3af", "#aeb4be", "#bfc5ce", "#cfd4dc", "#dde1e7", "#e8ebef", "#f1f3f6", "#f8f9fb", "#ffffff"],
    dark:  ["#9ca3af", "#aeb4be", "#bfc5ce", "#cfd4dc", "#dde1e7", "#e8ebef", "#f1f3f6", "#f8f9fb", "#ffffff"],
  },
  gray: {
    light: ["#b3b5b9", "#9fa2a8", "#8c9099", "#7b808c", "#6b7280", "#555b66", "#414650", "#2e323a", "#1c1f24"],
    dark:  ["#5b5d66", "#6b6e78", "#7b7f8a", "#8b909c", "#9ca3af", "#b1b7c2", "#c7ccd4", "#dce0e6", "#f4f4f5"],
  },
};

const BG_SHADE_SPECS = {
  red: {
    light:   ["#fef2f2", "#fee2e2", "#fecaca", "#fca5a5", "#f87171", "#dc2626", "#c81e1e", "#a91818", "#851010"],
    dark:    ["#2c1a1a", "#3b1e1e", "#4d2222", "#622525", "#782626", "#912626", "#aa2424", "#c22121", "#d61f1f"],
    fgLight: ["dark", "dark", "dark", "dark", "dark", "light", "light", "light", "light"],
    fgDark:  ["light", "light", "light", "light", "light", "light", "light", "light", "light"],
  },
  yellow: {
    light:   ["#fefce8", "#fef9c3", "#fef3c7", "#fde68a", "#fcd34d", "#fbbf24", "#f59e0b", "#eab308", "#ca8a04"],
    dark:    ["#2e2916", "#3f3717", "#524618", "#665519", "#806918", "#d9a404", "#eab308", "#f5c618", "#fde047"],
    fgLight: ["dark", "dark", "dark", "dark", "dark", "dark", "dark", "dark", "dark"],
    fgDark:  ["light", "light", "light", "light", "light", "dark", "dark", "dark", "dark"],
  },
  pink: {
    light:   ["#fdf2f8", "#fce7f3", "#fbcfe8", "#f9a8d4", "#f472b6", "#db2777", "#be185d", "#9d174d", "#7d113d"],
    dark:    ["#2d1a24", "#3c1e2e", "#4f213a", "#652447", "#7d2555", "#962463", "#af2370", "#c5217c", "#d61e84"],
    fgLight: ["dark", "dark", "dark", "dark", "dark", "light", "light", "light", "light"],
    fgDark:  ["light", "light", "light", "light", "light", "light", "light", "light", "light"],
  },
  black: {
    light:   ["#e4e4e7", "#d4d4d8", "#a1a1aa", "#6b6b73", "#52525b", "#3f3f46", "#27272a", "#18181b", "#000000"],
    dark:    ["#2e2e33", "#27272c", "#212126", "#1b1b20", "#151519", "#101014", "#0b0b0e", "#050507", "#000000"],
    fgLight: ["dark", "dark", "dark", "light", "light", "light", "light", "light", "light"],
    fgDark:  ["light", "light", "light", "light", "light", "light", "light", "light", "light"],
  },
  blue: {
    light:   ["#eff6ff", "#dbeafe", "#bfdbfe", "#93c5fd", "#60a5fa", "#2563eb", "#1d4ed8", "#1e40af", "#172e7d"],
    dark:    ["#192333", "#1b2c42", "#1e3654", "#204169", "#214c80", "#215799", "#2062b3", "#1f6ccc", "#1d74e0"],
    fgLight: ["dark", "dark", "dark", "dark", "dark", "light", "light", "light", "light"],
    fgDark:  ["light", "light", "light", "light", "light", "light", "light", "light", "light"],
  },
  green: {
    light:   ["#f0fdf4", "#dcfce7", "#bbf7d0", "#86efac", "#4ade80", "#15803d", "#166534", "#14532d", "#0d3d20"],
    dark:    ["#18291f", "#1a3525", "#1c432c", "#1d5233", "#1d623a", "#1b7341", "#178348", "#1b9e53", "#22c55e"],
    fgLight: ["dark", "dark", "dark", "dark", "dark", "light", "light", "light", "light"],
    fgDark:  ["light", "light", "light", "light", "light", "light", "light", "dark", "dark"],
  },
  orange: {
    light:   ["#fff7ed", "#ffedd5", "#fed7aa", "#fdba74", "#fb923c", "#c2410c", "#a83509", "#8c2906", "#6e1e04"],
    dark:    ["#2d2017", "#3d2918", "#503318", "#663d17", "#7d4614", "#964e0f", "#b35208", "#e86c14", "#fb923c"],
    fgLight: ["dark", "dark", "dark", "dark", "dark", "light", "light", "light", "light"],
    fgDark:  ["light", "light", "light", "light", "light", "light", "light", "dark", "dark"],
  },
  purple: {
    light:   ["#faf5ff", "#f3e8ff", "#e9d5ff", "#d8b4fe", "#c084fc", "#9333ea", "#7e22ce", "#6b21a8", "#531885"],
    dark:    ["#251c33", "#322247", "#40285e", "#502e78", "#613494", "#7139ad", "#803ec4", "#8d42d9", "#9945eb"],
    fgLight: ["dark", "dark", "dark", "dark", "dark", "light", "light", "light", "light"],
    fgDark:  ["light", "light", "light", "light", "light", "light", "light", "light", "light"],
  },
  white: {
    light:   ["#ebebf0", "#efeff3", "#f2f2f6", "#f5f5f8", "#f8f8fa", "#fafafa", "#fcfcfd", "#fdfdfe", "#ffffff"],
    dark:    ["#2d2d31", "#3b3b40", "#4b4b52", "#61616b", "#888994", "#a8aab4", "#c9cbd4", "#e6e8ee", "#ffffff"],
    fgLight: ["dark", "dark", "dark", "dark", "dark", "dark", "dark", "dark", "dark"],
    fgDark:  ["light", "light", "light", "light", "dark", "dark", "dark", "dark", "dark"],
  },
  gray: {
    light:   ["#f4f4f5", "#e5e7eb", "#d4d4d8", "#a1a1aa", "#6b7280", "#555b66", "#414650", "#2e323a", "#18181b"],
    dark:    ["#252629", "#2f3136", "#3a3d44", "#474b54", "#555a66", "#656b78", "#7d8391", "#9ea4b2", "#c7ccd6"],
    fgLight: ["dark", "dark", "dark", "dark", "light", "light", "light", "light", "light"],
    fgDark:  ["light", "light", "light", "light", "light", "light", "dark", "dark", "dark"],
  },
};

function buildShades(id) {
  const textSpec = TEXT_SHADE_SPECS[id];
  const bgSpec = BG_SHADE_SPECS[id];
  const textShades = SHADE_LEVELS.map((shade, idx) => ({
    shade,
    value: `var(--nosha-text-${id}-${shade}, ${textSpec.light[idx]})`,
    light: textSpec.light[idx],
    dark: textSpec.dark[idx],
  }));
  const bgShades = SHADE_LEVELS.map((shade, idx) => ({
    shade,
    value: `var(--nosha-bg-${id}-${shade}, ${bgSpec.light[idx]})`,
    light: bgSpec.light[idx],
    dark: bgSpec.dark[idx],
    fgLight: bgSpec.fgLight[idx],
    fgDark: bgSpec.fgDark[idx],
  }));
  return { textShades, bgShades };
}

const BASE_PALETTE = [
  {
    id: "red",
    key: "r",
    code: "KeyR",
    labelEn: "Red",
    labelAr: "أحمر",
    textColor: "var(--nosha-text-red, #d9383a)",
    bgColor: "var(--nosha-bg-red, #fde2e2)",
    defaultFgLight: "dark",
    defaultFgDark: "light",
  },
  {
    id: "yellow",
    key: "y",
    code: "KeyY",
    labelEn: "Yellow",
    labelAr: "أصفر",
    textColor: "var(--nosha-text-yellow, #9a6d00)",
    bgColor: "var(--nosha-bg-yellow, #fef3c7)",
    defaultFgLight: "dark",
    defaultFgDark: "light",
  },
  {
    id: "pink",
    key: "p",
    code: "KeyP",
    labelEn: "Pink",
    labelAr: "وردي",
    textColor: "var(--nosha-text-pink, #d63384)",
    bgColor: "var(--nosha-bg-pink, #fce7f3)",
    defaultFgLight: "dark",
    defaultFgDark: "light",
  },
  {
    id: "black",
    key: "b",
    code: "KeyB",
    labelEn: "Black",
    labelAr: "أسود",
    textColor: "var(--nosha-text-black, #111111)",
    bgColor: "var(--nosha-bg-black, #18181b)",
    defaultFgLight: "light",
    defaultFgDark: "light",
  },
  {
    id: "blue",
    key: "u",
    code: "KeyU",
    labelEn: "Blue",
    labelAr: "أزرق",
    textColor: "var(--nosha-text-blue, #1d6fd1)",
    bgColor: "var(--nosha-bg-blue, #dbeafe)",
    defaultFgLight: "dark",
    defaultFgDark: "light",
  },
  {
    id: "green",
    key: "g",
    code: "KeyG",
    labelEn: "Green",
    labelAr: "أخضر",
    textColor: "var(--nosha-text-green, #2f7d4e)",
    bgColor: "var(--nosha-bg-green, #dcfce7)",
    defaultFgLight: "dark",
    defaultFgDark: "light",
  },
  {
    id: "orange",
    key: "o",
    code: "KeyO",
    labelEn: "Orange",
    labelAr: "برتقالي",
    textColor: "var(--nosha-text-orange, #c05400)",
    bgColor: "var(--nosha-bg-orange, #ffedd5)",
    defaultFgLight: "dark",
    defaultFgDark: "light",
  },
  {
    id: "purple",
    key: "v",
    code: "KeyV",
    labelEn: "Purple",
    labelAr: "بنفسجي",
    textColor: "var(--nosha-text-purple, #7e4bb8)",
    bgColor: "var(--nosha-bg-purple, #f3e8ff)",
    defaultFgLight: "dark",
    defaultFgDark: "light",
  },
  {
    id: "white",
    key: "w",
    code: "KeyW",
    labelEn: "White",
    labelAr: "أبيض",
    textColor: "var(--nosha-text-white, #ffffff)",
    bgColor: "var(--nosha-bg-white, #ffffff)",
    defaultFgLight: "dark",
    defaultFgDark: "dark",
  },
  {
    id: "gray",
    key: "a",
    code: "KeyA",
    labelEn: "Gray",
    labelAr: "رمادي",
    textColor: "var(--nosha-text-gray, #6b7280)",
    bgColor: "var(--nosha-bg-gray, #e5e7eb)",
    defaultFgLight: "dark",
    defaultFgDark: "light",
  },
];

export const NOSHA_COLOR_PALETTE = BASE_PALETTE.map((entry) => ({
  ...entry,
  ...buildShades(entry.id),
}));

export const NOSHA_COLOR_BY_ID = Object.fromEntries(
  NOSHA_COLOR_PALETTE.map((entry) => [entry.id, entry]),
);

const BLACK_COLOR_ALIASES = new Set([
  "#000",
  "#000000",
  "#09090b",
  "#111111",
  "#18181b",
  "black",
  "rgb(0, 0, 0)",
  "rgb(24, 24, 27)",
]);

const WHITE_COLOR_ALIASES = new Set([
  "#fff",
  "#ffffff",
  "#fafafa",
  "white",
  "rgb(255, 255, 255)",
]);

export function getTextColorForShade(colorId, shade = null) {
  const entry = NOSHA_COLOR_BY_ID[colorId];
  if (!entry) return null;
  if (shade == null) return entry.textColor;
  const idx = Number(shade) - 1;
  return entry.textShades[idx]?.value || null;
}

export function getBgColorForShade(colorId, shade = null) {
  const entry = NOSHA_COLOR_BY_ID[colorId];
  if (!entry) return null;
  if (shade == null) return entry.bgColor;
  const idx = Number(shade) - 1;
  return entry.bgShades[idx]?.value || null;
}

/**
 * Extracts a standalone CSS color fallback (e.g. `#a91818`) from a Nosha
 * CSS variable expression (`var(--nosha-bg-red-8, #a91818)`) for external
 * clipboard apps that do not resolve custom properties.
 */
export function extractFallbackColor(color) {
  if (typeof color !== "string") return "";
  const trimmed = color.trim();
  const match = trimmed.match(/^var\([^,]+,\s*([^)]+)\)$/);
  return match ? match[1].trim() : trimmed;
}

/**
 * Resolves full highlight metadata (`tone`, `colorId`, `shade`, `fgLight`, `fgDark`)
 * from a highlight mark's `color` attribute so CSS & HTML exporters can provide
 * guaranteed WCAG AA readability in both light and dark modes without storing extra
 * fields in ProseMirror JSON.
 */
export function resolveHighlightMeta(color) {
  if (typeof color !== "string") {
    return { tone: null, colorId: null, shade: null, fgLight: null, fgDark: null };
  }
  const trimmed = color.trim().toLowerCase();
  if (!trimmed) {
    return { tone: null, colorId: null, shade: null, fgLight: null, fgDark: null };
  }

  const shadedMatch = trimmed.match(/^var\(--nosha-bg-([a-z]+)-([1-9])(?:\s*,|\s*\))/);
  if (shadedMatch) {
    const [, colorId, shadeStr] = shadedMatch;
    const entry = NOSHA_COLOR_BY_ID[colorId];
    const shadeNum = Number(shadeStr);
    const shadeObj = entry?.bgShades?.[shadeNum - 1];
    if (entry && shadeObj) {
      return {
        tone: `${colorId}-${shadeNum}`,
        colorId,
        shade: shadeNum,
        fgLight: shadeObj.fgLight,
        fgDark: shadeObj.fgDark,
      };
    }
  }

  const defaultVarMatch = trimmed.match(/^var\(--nosha-bg-([a-z]+)(?:\s*,|\s*\))/);
  if (defaultVarMatch) {
    const colorId = defaultVarMatch[1];
    const entry = NOSHA_COLOR_BY_ID[colorId];
    if (entry) {
      return {
        tone: colorId,
        colorId,
        shade: null,
        fgLight: entry.defaultFgLight,
        fgDark: entry.defaultFgDark,
      };
    }
  }

  if (BLACK_COLOR_ALIASES.has(trimmed)) {
    return { tone: "black", colorId: "black", shade: null, fgLight: "light", fgDark: "light" };
  }
  if (WHITE_COLOR_ALIASES.has(trimmed)) {
    return { tone: "white", colorId: "white", shade: null, fgLight: "dark", fgDark: "dark" };
  }

  for (const entry of NOSHA_COLOR_PALETTE) {
    if (trimmed === entry.bgColor.toLowerCase()) {
      return {
        tone: entry.id,
        colorId: entry.id,
        shade: null,
        fgLight: entry.defaultFgLight,
        fgDark: entry.defaultFgDark,
      };
    }
  }

  return { tone: null, colorId: null, shade: null, fgLight: null, fgDark: null };
}

/**
 * Resolves a semantic highlight tone name (e.g. "black", "white", "red-8", ...)
 * from a highlight mark's `color` attribute.
 */
export function resolveHighlightTone(color) {
  return resolveHighlightMeta(color).tone;
}

export function isColorShortcutAction(action) {
  if (typeof action !== "string") return false;
  return (
    action === "reset_text_color" ||
    action === "reset_bg_color" ||
    action.startsWith("text_color_") ||
    action.startsWith("bg_color_")
  );
}

/**
 * Parses a matched color shortcut action into `{ mode, colorId }` when it sets
 * a color (returns `null` for resets or unrelated actions).
 */
export function parseColorShortcutAction(action) {
  if (typeof action !== "string") return null;
  if (action.startsWith("text_color_")) {
    const colorId = action.slice("text_color_".length);
    return NOSHA_COLOR_BY_ID[colorId] ? { mode: "text", colorId } : null;
  }
  if (action.startsWith("bg_color_")) {
    const colorId = action.slice("bg_color_".length);
    return NOSHA_COLOR_BY_ID[colorId] ? { mode: "bg", colorId } : null;
  }
  return null;
}

const ARABIC_INDIC_DIGIT_MAP = {
  "١": 1,
  "٢": 2,
  "٣": 3,
  "٤": 4,
  "٥": 5,
  "٦": 6,
  "٧": 7,
  "٨": 8,
  "٩": 9,
};

/**
 * Extracts shade digit 1..9 from a KeyboardEvent using physical `event.code`
 * (`Digit1`-`Digit9`, `Numpad1`-`Numpad9`) for Arabic/English layout independence,
 * falling back to `event.key` for synthetic events.
 */
export function resolveShadeDigit(event) {
  if (!event) return null;
  const code = typeof event.code === "string" ? event.code : "";
  const codeMatch = code.match(/^(?:Digit|Numpad)([1-9])$/);
  if (codeMatch) {
    return Number(codeMatch[1]);
  }
  if (!code && typeof event.key === "string") {
    if (/^[1-9]$/.test(event.key)) return Number(event.key);
    if (ARABIC_INDIC_DIGIT_MAP[event.key]) return ARABIC_INDIC_DIGIT_MAP[event.key];
  }
  return null;
}

const MODIFIER_ALT_CODES = new Set(["AltLeft", "AltRight"]);
const MODIFIER_CTRL_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "MetaLeft",
  "MetaRight",
]);

/**
 * Checks whether a `keyup` event released a modifier required by `session`
 * (`Alt` for text mode, or either `Ctrl`/`Meta` or `Alt` for background mode).
 */
export function shouldEndShadeSessionOnKeyUp(session, event) {
  if (!session || !event) return false;
  const key = event.key || "";
  const code = event.code || "";
  const altReleased =
    key === "Alt" || MODIFIER_ALT_CODES.has(code) || event.altKey === false;

  if (session.mode === "text") {
    return altReleased;
  }
  if (session.mode === "bg") {
    const ctrlReleased =
      key === "Control" ||
      key === "Meta" ||
      MODIFIER_CTRL_CODES.has(code) ||
      (event.ctrlKey === false && event.metaKey === false);
    return altReleased || ctrlReleased;
  }
  return true;
}

/**
 * Checks whether a `keydown` event matches an active shade-chord digit `1`..`9`
 * with the exact modifiers required by `session`.
 */
export function matchShadeDigitForSession(session, event) {
  if (!session || !event) return null;
  const digit = resolveShadeDigit(event);
  if (digit == null) return null;

  const mod = Boolean(event.ctrlKey || event.metaKey);
  const alt = Boolean(event.altKey);
  const shift = Boolean(event.shiftKey);
  if (shift || !alt) return null;

  if (session.mode === "text" && !mod) {
    return { mode: "text", colorId: session.colorId, shade: digit };
  }
  if (session.mode === "bg" && mod) {
    return { mode: "bg", colorId: session.colorId, shade: digit };
  }
  return null;
}

/**
 * Lightweight shared registry for the currently active editor color-shade chord.
 * Allows global capture listeners (such as AppProviders Alt+8 / Alt+9) to yield
 * cleanly while a shade chord is in progress, and immediately restores normal
 * shortcuts the instant Alt / Ctrl+Alt is released.
 */
let activeColorShadeSession = null;

export function getActiveColorShadeSession() {
  return activeColorShadeSession;
}

export function setActiveColorShadeSession(session) {
  activeColorShadeSession = session ? { ...session } : null;
  return activeColorShadeSession;
}

export function clearActiveColorShadeSession(editorId = null) {
  if (!activeColorShadeSession) return;
  if (editorId != null && activeColorShadeSession.editorId !== editorId) return;
  activeColorShadeSession = null;
}

export function matchesActiveColorShadeDigit(event) {
  if (!activeColorShadeSession) return false;
  if (
    typeof document !== "undefined" &&
    !document.activeElement?.closest?.(".nosha-prosemirror")
  ) {
    activeColorShadeSession = null;
    return false;
  }
  return Boolean(matchShadeDigitForSession(activeColorShadeSession, event));
}

function canMutateEditor(editor) {
  if (!editor || !editor.isEditable || !editor.state) {
    return false;
  }
  if (typeof window !== "undefined" && editor.isDestroyed) {
    return false;
  }
  return true;
}

function startFocusedChain(editor) {
  const chain = editor.chain();
  if (typeof window !== "undefined" && editor.view?.dom && !editor.isFocused) {
    chain.focus();
  }
  return chain;
}

/**
 * Applies a text color to the current selection, or activates it in `storedMarks`
 * when the selection is empty so newly typed text immediately uses this color.
 */
export function applyEditorTextColor(editor, color) {
  if (!canMutateEditor(editor) || !color) {
    return false;
  }
  return startFocusedChain(editor).setColor(color).run();
}

/**
 * Removes text color from the current selection or clears it from `storedMarks`
 * when the selection is empty, leaving no empty `textStyle` marks behind and
 * preserving highlight / bold / italic / other marks.
 */
export function unsetEditorTextColor(editor) {
  if (!canMutateEditor(editor)) {
    return false;
  }

  return startFocusedChain(editor)
    .command(({ tr, state, dispatch }) => {
      const textStyleType = state.schema.marks.textStyle;
      if (!textStyleType) return false;

      const { selection } = tr;
      if (!dispatch) return true;

      if (selection.empty) {
        const activeMarks = tr.storedMarks || selection.$head.marks();
        const existing = activeMarks.find((m) => m.type === textStyleType);
        if (!existing) {
          tr.removeStoredMark(textStyleType);
          return true;
        }
        const nextAttrs = { ...existing.attrs, color: null };
        const hasOtherAttrs = Object.values(nextAttrs).some(
          (v) => v != null && v !== "",
        );
        if (hasOtherAttrs) {
          tr.addStoredMark(textStyleType.create(nextAttrs));
        } else {
          tr.removeStoredMark(textStyleType);
        }
        return true;
      }

      for (const range of selection.ranges) {
        const from = range.$from.pos;
        const to = range.$to.pos;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!node.isInline) return true;
          const existing = node.marks.find((m) => m.type === textStyleType);
          if (!existing) return true;
          const trimmedFrom = Math.max(pos, from);
          const trimmedTo = Math.min(pos + node.nodeSize, to);
          const nextAttrs = { ...existing.attrs, color: null };
          const hasOtherAttrs = Object.values(nextAttrs).some(
            (v) => v != null && v !== "",
          );
          if (hasOtherAttrs) {
            tr.addMark(trimmedFrom, trimmedTo, textStyleType.create(nextAttrs));
          } else {
            tr.removeMark(trimmedFrom, trimmedTo, textStyleType);
          }
          return true;
        });
      }
      return true;
    })
    .run();
}

/**
 * Applies a highlight (background pill) color to the current selection, or
 * activates it in `storedMarks` when the selection is empty so newly typed text
 * immediately receives the highlight pill without altering text color.
 */
export function applyEditorHighlight(editor, color) {
  if (!canMutateEditor(editor) || !color) {
    return false;
  }
  return startFocusedChain(editor).setHighlight({ color }).run();
}

/**
 * Completely removes the highlight mark (and therefore its background color and
 * rounded pill styling) from the current selection or from `storedMarks` when
 * the selection is empty, preserving text color and all other marks.
 */
export function unsetEditorHighlight(editor) {
  if (!canMutateEditor(editor)) {
    return false;
  }

  return startFocusedChain(editor)
    .command(({ tr, state, dispatch }) => {
      const highlightType = state.schema.marks.highlight;
      if (!highlightType) return false;

      const { selection } = tr;
      if (!dispatch) return true;

      if (selection.empty) {
        tr.removeStoredMark(highlightType);
        return true;
      }

      for (const range of selection.ranges) {
        tr.removeMark(range.$from.pos, range.$to.pos, highlightType);
      }
      return true;
    })
    .run();
}

/**
 * Applies a specific shade (1..9) of `colorId` for either `"text"` or `"bg"` mode.
 */
export function applyEditorColorShade(editor, { mode, colorId, shade }) {
  if (!canMutateEditor(editor) || !colorId) {
    return false;
  }
  if (mode === "text") {
    const color = getTextColorForShade(colorId, shade);
    return color ? applyEditorTextColor(editor, color) : false;
  }
  if (mode === "bg") {
    const color = getBgColorForShade(colorId, shade);
    return color ? applyEditorHighlight(editor, color) : false;
  }
  return false;
}

/**
 * Executes a matched color shortcut action (`text_color_*`, `bg_color_*`,
 * `reset_text_color`, `reset_bg_color`) against a TipTap editor instance.
 */
export function executeColorShortcutAction(editor, action) {
  if (!canMutateEditor(editor) || !action) {
    return false;
  }

  if (action === "reset_text_color") {
    return unsetEditorTextColor(editor);
  }
  if (action === "reset_bg_color") {
    return unsetEditorHighlight(editor);
  }
  if (action.startsWith("text_color_")) {
    const colorId = action.slice("text_color_".length);
    const entry = NOSHA_COLOR_BY_ID[colorId];
    return entry ? applyEditorTextColor(editor, entry.textColor) : false;
  }
  if (action.startsWith("bg_color_")) {
    const colorId = action.slice("bg_color_".length);
    const entry = NOSHA_COLOR_BY_ID[colorId];
    return entry ? applyEditorHighlight(editor, entry.bgColor) : false;
  }
  return false;
}
