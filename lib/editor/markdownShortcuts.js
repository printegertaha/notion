import { InputRule, wrappingInputRule } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import Blockquote from "@tiptap/extension-blockquote";

/**
 * Custom Blockquote replacing StarterKit's default `> ` InputRule with `" ` (Notion-faithful)
 * so `> ` belongs exclusively to ToggleNode with zero conflict.
 */
export const NoshaBlockquote = Blockquote.extend({
  addInputRules() {
    return [
      wrappingInputRule({
        find: /^\s*["“”]\s$/,
        type: this.type,
      }),
    ];
  },
});

/**
 * Builds a TipTap v3 InputRule that converts the current paragraph into a valid
 * toggle / toggleHeading (`toggleSummary` + empty body `paragraph`), preserving id,
 * direction, alignment, indent, colors, popupIds, and any trailing text on the line.
 */
export function createToggleInputRule({ find, type, getExtraAttrs = () => ({}) }) {
  return new InputRule({
    find,
    handler: ({ state, range, match }) => {
      const { $from } = state.selection;
      const parent = $from.parent;
      if (parent.type.name !== "paragraph") return null;

      const summaryType = state.schema.nodes.toggleSummary;
      const paragraphType = state.schema.nodes.paragraph;
      if (!summaryType || !paragraphType) return null;

      const blockStart = $from.before($from.depth);
      const blockEnd = $from.after($from.depth);
      const contentStart = $from.start($from.depth);
      const matchEndOffset = Math.max(0, range.to - contentStart);
      const trailingContent = parent.content.cut(matchEndOffset);

      const baseDir = parent.attrs?.direction || "rtl";
      const baseAlign = parent.attrs?.alignment || "right";
      const extraAttrs =
        typeof getExtraAttrs === "function" ? getExtraAttrs(match) : getExtraAttrs;

      const newToggle = type.create(
        {
          id: parent.attrs?.id || null,
          direction: baseDir,
          alignment: baseAlign,
          indent: parent.attrs?.indent || 0,
          blockColor: parent.attrs?.blockColor || null,
          blockBg: parent.attrs?.blockBg || null,
          popupIds: Array.isArray(parent.attrs?.popupIds) ? parent.attrs.popupIds : [],
          isOpen: false,
          ...extraAttrs,
        },
        [
          summaryType.create(null, trailingContent),
          paragraphType.create({
            id: null,
            direction: baseDir,
            alignment: baseAlign,
          }),
        ],
      );

      const containerDepth = $from.depth - 1;
      const container = $from.node(containerDepth);
      const idx = $from.index(containerDepth);
      if (!container.canReplace(idx, idx + 1, Fragment.from(newToggle))) {
        return null;
      }

      const { tr } = state;
      tr.replaceWith(blockStart, blockEnd, newToggle);
      // Place cursor at offset 0 of toggleSummary (blockStart + 1 enters toggle, + 1 enters toggleSummary)
      tr.setSelection(TextSelection.create(tr.doc, blockStart + 2)).scrollIntoView();
    },
  });
}
