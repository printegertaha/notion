import { getStyleProperty, isValidCSSStyleValue } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import { resolveHighlightMeta } from "@/lib/editor/textColors.js";

/**
 * Custom multicolor Highlight mark that attaches semantic `data-nosha-bg` tones
 * and per-theme auto-contrast hints (`data-nosha-fg-light` / `data-nosha-fg-dark`)
 * while omitting inline `color: inherit` so CSS guarantees readable contrast across
 * all 9 shades in both Light & Dark mode and still honors any explicit text color mark.
 */
export const NoshaHighlight = Highlight.extend({
  addAttributes() {
    if (!this.options.multicolor) {
      return {};
    }
    return {
      color: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute("data-color") ||
          getStyleProperty(element, "background-color") ||
          element.style?.backgroundColor ||
          null,
        renderHTML: (attributes) => {
          if (!isValidCSSStyleValue(attributes.color)) {
            return {};
          }
          const meta = resolveHighlightMeta(attributes.color);
          return {
            "data-color": attributes.color,
            ...(meta.tone ? { "data-nosha-bg": meta.tone } : {}),
            ...(meta.fgLight ? { "data-nosha-fg-light": meta.fgLight } : {}),
            ...(meta.fgDark ? { "data-nosha-fg-dark": meta.fgDark } : {}),
            style: `background-color: ${attributes.color}`,
          };
        },
      },
    };
  },
});
