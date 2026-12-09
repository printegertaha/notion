/**
 * Keyboard shortcuts helper using KeyboardEvent.code for Arabic/English keyboard layout independence.
 * NOTE: Ctrl + L is explicitly excluded per specification.
 */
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
];

export function matchEditorShortcut(e) {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return null;
  if (e.code === "KeyL") return null; // Forbidden shortcut

  for (const s of NOSHA_SHORTCUTS) {
    if (
      e.code === s.code &&
      Boolean(e.shiftKey) === s.shift &&
      Boolean(e.altKey) === s.alt
    ) {
      return s.action;
    }
  }
  return null;
}
