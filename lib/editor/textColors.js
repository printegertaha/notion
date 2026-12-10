/**
 * Single source of truth for Nosha editor text & highlight (background pill) colors,
 * 9-level shade scales (1 = softest/lightest -> 9 = strongest/deepest),
 * modifier-held chord state machine, and TipTap/ProseMirror command helpers.
 */

export const SHADE_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const TEXT_SHADE_SPECS = {
  red: {
    light: ["#f8c6c6", "#f5a6a6", "#f28282", "#ed5d5d", "#e63939", "#d91c1c", "#c80d0d", "#b50303", "#9e0000"],
    dark:  ["#572a2a", "#6e2e2e", "#873131", "#a13232", "#bc3131", "#d42c2c", "#e82424", "#f51f1f", "#ff1818"],
  },
  yellow: {
    light: ["#f5e49c", "#eed370", "#e5be43", "#d9a61a", "#c78d00", "#b47c00", "#a16c00", "#8f5c00", "#7d4d00"],
    dark:  ["#54491f", "#6b5b1e", "#85701b", "#9e8517", "#b89b10", "#d1b208", "#e6c703", "#f5da00", "#ffea00"],
  },
  pink: {
    light: ["#f8c6e0", "#f4a2cc", "#ef7cb7", "#e954a0", "#df2d89", "#d21476", "#c10567", "#ad005a", "#96004c"],
    dark:  ["#572840", "#6e2c4e", "#872f5e", "#a1306e", "#bc2f7e", "#d42a8b", "#e82295", "#f7179b", "#ff0a99"],
  },
  black: {
    light: ["#b8bac0", "#a0a3ab", "#888b94", "#70737c", "#585b63", "#41434a", "#2b2d33", "#16171a", "#000000"],
    dark:  ["#b8bac0", "#a0a3ab", "#888b94", "#70737c", "#585b63", "#41434a", "#2b2d33", "#16171a", "#000000"],
  },
  blue: {
    light: ["#bedafa", "#98c3f7", "#70a9f3", "#488fed", "#2474e3", "#105ed4", "#054bc2", "#003aad", "#002a94"],
    dark:  ["#253d5c", "#294973", "#2c578c", "#2d66a8", "#2b75c4", "#2682de", "#1e8df0", "#1295fc", "#0099ff"],
  },
  green: {
    light: ["#bae6cb", "#93d6ad", "#6bc48f", "#45b172", "#249b56", "#118642", "#057333", "#006028", "#004d1f"],
    dark:  ["#1d422c", "#205636", "#226c41", "#22854b", "#209e55", "#1bb85f", "#14d168", "#0ae66e", "#00f572"],
  },
  orange: {
    light: ["#fbd4b3", "#f8b883", "#f49952", "#ee7924", "#e25c05", "#d24a00", "#be3c00", "#a83000", "#912500"],
    dark:  ["#57341d", "#6e3f1d", "#874b1c", "#a15618", "#bc6112", "#d46a0b", "#e67005", "#f57300", "#ff6a00"],
  },
  purple: {
    light: ["#e0cbf7", "#cca9f0", "#b686e8", "#9f61df", "#873ed4", "#7423ca", "#6310bd", "#5403ad", "#450099"],
    dark:  ["#442d5c", "#543475", "#653a8f", "#773ea8", "#8a41c2", "#9c42db", "#ad40ef", "#bc3aff", "#cb33ff"],
  },
  white: {
    light: ["#595b63", "#6e7078", "#84868f", "#9b9da6", "#b3b5bd", "#c9cbd2", "#dfe0e6", "#f0f1f4", "#ffffff"],
    dark:  ["#595b63", "#6e7078", "#84868f", "#9b9da6", "#b3b5bd", "#c9cbd2", "#dfe0e6", "#f0f1f4", "#ffffff"],
  },
  gray: {
    light: ["#c6c8ce", "#b2b5bc", "#9da1aa", "#888d98", "#727885", "#5c626f", "#454a54", "#2f333b", "#18181b"],
    dark:  ["#4b4d54", "#5e616b", "#727682", "#878c99", "#9ca1ae", "#b3b8c4", "#cacfd9", "#e1e4eb", "#f7f8fa"],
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
