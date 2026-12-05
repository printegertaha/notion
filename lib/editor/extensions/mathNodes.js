import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer, NodeViewWrapper } from "@tiptap/react";
import katex from "katex";
import { useState } from "react";

function renderKatexSafe(latex, displayMode) {
  try {
    return katex.renderToString(latex || "\\text{...}", {
      displayMode,
      throwOnError: false,
      strict: false,
    });
  } catch {
    return latex || "";
  }
}

function MathView({ node, updateAttributes, isInline }) {
  const [editing, setEditing] = useState(false);
  const latex = node.attrs.latex || "";
  const html = renderKatexSafe(latex, !isInline);

  const Wrapper = isInline ? "span" : "div";

  return (
    <NodeViewWrapper
      as={Wrapper}
      dir="ltr"
      className={
        isInline
          ? "inline-flex items-center px-1 rounded hover:bg-[var(--surface-muted)] cursor-pointer"
          : "my-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-center cursor-pointer"
      }
      onClick={() => setEditing(true)}
    >
      {editing ? (
        <span
          contentEditable={false}
          className="inline-flex items-center gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="text"
            value={latex}
            autoFocus
            onChange={(e) => updateAttributes({ latex: e.target.value })}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") {
                setEditing(false);
              }
            }}
            placeholder="E = mc^2"
            className="rounded border border-[var(--accent)] bg-[var(--bg)] px-2 py-0.5 text-xs font-mono text-[var(--text)] outline-none min-w-[160px]"
          />
        </span>
      ) : (
        <span
          contentEditable={false}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </NodeViewWrapper>
  );
}

export const InlineMathNode = Node.create({
  name: "inlineMath",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes() {
    return {
      latex: { default: "x^2" },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="inline-math"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes({ "data-type": "inline-math" }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer((props) => <MathView {...props} isInline />);
  },
});

export const BlockMathNode = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,

  addAttributes() {
    return {
      latex: { default: "\\sum_{i=1}^{n} x_i" },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "math-block" }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer((props) => (
      <MathView {...props} isInline={false} />
    ));
  },
});
