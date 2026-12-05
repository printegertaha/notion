import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { findTriggerInTextBefore } from "@/lib/editor/slashCommands.js";

export const slashTriggerPluginKey = new PluginKey("noshaSlashTrigger");

export function getActiveSlashTrigger(state) {
  if (!state?.selection?.empty) return null;
  const { $from } = state.selection;
  if (!$from.parent?.isTextblock || $from.parent.type.name === "codeBlock") {
    return null;
  }

  const blockStart = $from.start();
  const textBefore = state.doc.textBetween(blockStart, $from.pos, "", "");
  const trigger = findTriggerInTextBefore(textBefore, blockStart);
  if (!trigger) return null;

  const pluginState = slashTriggerPluginKey.getState(state);
  if (pluginState?.dismissedFrom === trigger.from) {
    return null;
  }

  return trigger;
}

export const SlashTriggerExtension = Extension.create({
  name: "noshaSlashTrigger",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: slashTriggerPluginKey,
        state: {
          init: () => ({ dismissedFrom: null }),
          apply(tr, value, _oldState, newState) {
            const meta = tr.getMeta(slashTriggerPluginKey);
            if (meta && "dismissFrom" in meta) {
              return { dismissedFrom: meta.dismissFrom };
            }
            if (value.dismissedFrom === null) {
              return value;
            }
            const { selection } = newState;
            if (!selection.empty || !selection.$from.parent?.isTextblock) {
              return { dismissedFrom: null };
            }
            const blockStart = selection.$from.start();
            const textBefore = newState.doc.textBetween(
              blockStart,
              selection.$from.pos,
              "",
              "",
            );
            const raw = findTriggerInTextBefore(textBefore, blockStart);
            if (!raw || raw.from !== value.dismissedFrom) {
              return { dismissedFrom: null };
            }
            return value;
          },
        },
        props: {
          decorations(state) {
            const trigger = getActiveSlashTrigger(state);
            if (!trigger) return DecorationSet.empty;
            return DecorationSet.create(state.doc, [
              Decoration.inline(trigger.from, trigger.to, {
                class: "nosha-slash-pill",
              }),
            ]);
          },
        },
      }),
    ];
  },
});
