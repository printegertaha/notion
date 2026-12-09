import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer, NodeViewWrapper, NodeViewContent } from "@tiptap/react";
import { useRef } from "react";
import { BLOCK_BG_MAP, BLOCK_COLOR_MAP } from "@/lib/editor/extensions/blockAttrs.js";

const TONE_CLASSES = {
  neutral: "bg-[var(--surface-muted)] border-[var(--border)]",
  info: "bg-blue-50/70 border-blue-200 dark:bg-blue-950/30 dark:border-blue-800/60",
  warn: "bg-amber-50/70 border-amber-200 dark:bg-amber-950/30 dark:border-amber-800/60",
  success: "bg-emerald-50/70 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800/60",
};

function CalloutView({ node, updateAttributes }) {
  const tone = TONE_CLASSES[node.attrs.tone] || TONE_CLASSES.neutral;
  const icon = node.attrs.icon || "💡";
  const colorClass = node.attrs.blockColor ? BLOCK_COLOR_MAP[node.attrs.blockColor] || "" : "";
  const bgClass = node.attrs.blockBg ? BLOCK_BG_MAP[node.attrs.blockBg] || "" : "";

  return (
    <NodeViewWrapper
      data-type="callout"
      data-block-id={node.attrs.id || undefined}
      id={node.attrs.id ? `block-${node.attrs.id}` : undefined}
      dir={node.attrs.direction || "rtl"}
      data-align={node.attrs.alignment || "right"}
      data-indent={node.attrs.indent > 0 ? String(node.attrs.indent) : undefined}
      className={`my-2 flex items-start gap-3 rounded-xl border p-3.5 ${tone} ${colorClass} ${bgClass}`.trim()}
    >
      <div contentEditable={false} className="flex flex-col items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => {
            const icons = ["💡", "🧠", "⚠️", "✅", "📌", "🛡️"];
            const next = icons[(icons.indexOf(icon) + 1) % icons.length];
            updateAttributes({ icon: next });
          }}
          className="text-lg leading-none p-1 rounded hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          title="Change icon"
        >
          {icon}
        </button>
        <select
          aria-label="Callout tone"
          value={node.attrs.tone || "neutral"}
          onChange={(e) => updateAttributes({ tone: e.target.value })}
          className="text-[10px] bg-transparent text-[var(--text-muted)] outline-none cursor-pointer"
        >
          <option value="neutral">•</option>
          <option value="info">i</option>
          <option value="warn">!</option>
          <option value="success">✓</option>
        </select>
      </div>
      <div className="flex-1 min-w-0">
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  );
}

export const CalloutNode = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      icon: { default: "💡" },
      tone: { default: "neutral" },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "callout" }, HTMLAttributes), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutView);
  },
});

function ColumnView({ node }) {
  return (
    <NodeViewWrapper
      style={{ flexBasis: `${node.attrs.widthPercent || 50}%` }}
      className="min-w-0 flex-1 rounded-lg border border-dashed border-[var(--border)]/70 p-2.5"
    >
      <NodeViewContent />
    </NodeViewWrapper>
  );
}

export const ColumnNode = Node.create({
  name: "column",
  content: "block+",
  isolating: true,

  addAttributes() {
    return {
      widthPercent: { default: 50 },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="column"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "column" }, HTMLAttributes), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ColumnView);
  },
});

function ColumnsView({ node, editor, getPos }) {
  const containerRef = useRef(null);

  function startResize(e) {
    e.preventDefault();
    const startX = e.clientX;
    const containerWidth = containerRef.current?.offsetWidth || 600;
    const firstChild = node.firstChild;
    const secondChild = node.childCount > 1 ? node.child(1) : null;
    if (!firstChild || !secondChild) return;

    const initialFirst = Number(firstChild.attrs.widthPercent || 50);

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const deltaPct = (dx / containerWidth) * 100;
      const nextFirst = Math.min(80, Math.max(20, Math.round(initialFirst + deltaPct)));
      const nextSecond = 100 - nextFirst;
      const pos = typeof getPos === "function" ? getPos() : null;
      if (pos == null) return;
      const tr = editor.state.tr;
      tr.setNodeMarkup(pos + 1, undefined, {
        ...firstChild.attrs,
        widthPercent: nextFirst,
      });
      tr.setNodeMarkup(pos + 1 + firstChild.nodeSize, undefined, {
        ...secondChild.attrs,
        widthPercent: nextSecond,
      });
      editor.view.dispatch(tr);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  return (
    <NodeViewWrapper
      ref={containerRef}
      data-block-id={node.attrs.id || undefined}
      id={node.attrs.id ? `block-${node.attrs.id}` : undefined}
      className="my-2 relative group"
    >
      <div className="flex flex-col md:flex-row gap-3">
        <NodeViewContent className="contents" />
      </div>
      {node.childCount === 2 && (
        <div
          contentEditable={false}
          onPointerDown={startResize}
          title="Drag to resize columns"
          className="hidden md:block absolute top-2 bottom-2 left-1/2 -translate-x-1/2 w-1.5 cursor-col-resize rounded bg-transparent group-hover:bg-[var(--accent)]/40 transition-colors"
        />
      )}
    </NodeViewWrapper>
  );
}

export const ColumnsNode = Node.create({
  name: "columns",
  group: "block",
  content: "column+",

  parseHTML() {
    return [{ tag: 'div[data-type="columns"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "columns" }, HTMLAttributes), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ColumnsView);
  },
});
