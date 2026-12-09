import { NOSHA_COLOR_PALETTE } from "@/lib/editor/textColors.js";

/**
 * Keyboard shortcuts helper using KeyboardEvent.code for Arabic/English keyboard layout independence.
 * NOTE: Ctrl + L is explicitly excluded per specification.
 */
const COLOR_SHORTCUTS = [
  ...NOSHA_COLOR_PALETTE.flatMap((c) => [
    { code: c.code, ctrl: false, shift: false, alt: true, action: `text_color_${c.id}` },
    { code: c.code, ctrl: true, shift: false, alt: true, action: `bg_color_${c.id}` },
  ]),
  { code: "KeyX", ctrl: false, shift: false, alt: true, action: "reset_text_color" },
  { code: "KeyX", ctrl: true, shift: false, alt: true, action: "reset_bg_color" },
];

export const NOSHA_SHORTCUTS = [
  { code: "KeyB", ctrl: true, shift: false, alt: false, action: "bold" },
  { code: "KeyI", ctrl: true, shift: false, alt: false, action: "open_block_popup" },
  { code: "KeyZ", ctrl: true, shift: false, alt: false, action: "undo" },
  { code: "KeyZ", ctrl: true, shift: true, alt: false, action: "redo" },
  { code: "KeyY", ctrl: true, shift: false, alt: false, action: "redo" },
  { code: "KeyS", ctrl: true, shift: false, alt: false, action: "force_sync" },
  { code: "Slash", ctrl: true, shift: false, alt: false, action: "slash_menu" },
  { code: "Backslash", ctrl: true, shift: false, alt: false, action: "toggle_sidebar" },
  { code: "KeyF", ctrl: true, shift: false, alt: false, action: "page_search" },
  { code: "Digit1", ctrl: true, shift: true, alt: false, action: "heading_1" },
  { code: "Digit2", ctrl: true, shift: true, alt: false, action: "heading_2" },
  { code: "Digit3", ctrl: true, shift: true, alt: false, action: "heading_3" },
  { code: "Digit4", ctrl: true, shift: true, alt: false, action: "heading_4" },
  { code: "Digit5", ctrl: true, shift: true, alt: false, action: "heading_5" },
  { code: "Digit6", ctrl: true, shift: true, alt: false, action: "heading_6" },
  { code: "Digit1", ctrl: true, shift: false, alt: true, action: "toggle_heading_1" },
  { code: "Digit2", ctrl: true, shift: false, alt: true, action: "toggle_heading_2" },
  { code: "Digit3", ctrl: true, shift: false, alt: true, action: "toggle_heading_3" },
  { code: "Digit4", ctrl: true, shift: false, alt: true, action: "toggle_heading_4" },
  { code: "Digit5", ctrl: true, shift: false, alt: true, action: "toggle_heading_5" },
  { code: "Digit6", ctrl: true, shift: false, alt: true, action: "toggle_heading_6" },
  ...COLOR_SHORTCUTS,
];

function resolveShortcutCode(e) {
  if (e?.code) return e.code;
  if (typeof e?.key === "string" && /^[a-z]$/i.test(e.key)) {
    return `Key${e.key.toUpperCase()}`;
  }
  return "";
}

export function matchEditorShortcut(e) {
  if (!e) return null;
  const mod = Boolean(e.ctrlKey || e.metaKey);
  const alt = Boolean(e.altKey);
  const shift = Boolean(e.shiftKey);
  if (!mod && !alt) return null;

  const code = resolveShortcutCode(e);
  if (!code || code === "KeyL") return null; // Forbidden shortcut

  for (const s of NOSHA_SHORTCUTS) {
    if (
      code === s.code &&
      mod === s.ctrl &&
      shift === s.shift &&
      alt === s.alt
    ) {
      return s.action;
    }
  }
  return null;
}
