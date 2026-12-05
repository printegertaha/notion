import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer, NodeViewWrapper } from "@tiptap/react";
import Link from "next/link";
import { FileText, ChevronRight, PlusCircle, AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { getPageBreadcrumbs } from "@/lib/pages/tree.js";
import InlineDatabaseBlockView from "@/components/database/InlineDatabaseBlockView.jsx";

function TableOfContentsView({ editor, node }) {
  const [headings, setHeadings] = useState([]);

  useEffect(() => {
    if (!editor) return;
    const collect = () => {
      const items = [];
      editor.state.doc.descendants((child, pos) => {
        // Argon #7: Index BOTH heading (H1-H6) AND toggleHeading (H1-H6)
        if (child.type.name === "heading") {
          items.push({
            id: child.attrs.id || `pos-${pos}`,
            pos,
            level: Number(child.attrs.level || 1),
            text: child.textContent || "Untitled",
          });
        } else if (child.type.name === "toggleHeading") {
          const summary = child.firstChild;
          items.push({
            id: child.attrs.id || `pos-${pos}`,
            pos,
            level: Number(child.attrs.level || 2),
            text: summary?.textContent || "Untitled",
          });
        }
      });
      setHeadings(items);
    };
    collect();
    editor.on("update", collect);
    return () => editor.off("update", collect);
  }, [editor]);

  function jumpToHeading(item) {
    if (!editor) return;
    // Argon #7: Auto-expand all collapsed ancestor toggles along the resolved position
    const $pos = editor.state.doc.resolve(Math.min(item.pos + 1, editor.state.doc.content.size));
    let tr = editor.state.tr;
    let changed = false;
    for (let depth = $pos.depth; depth >= 1; depth--) {
      const ancestor = $pos.node(depth);
      if (
        (ancestor.type.name === "toggle" || ancestor.type.name === "toggleHeading") &&
        !ancestor.attrs.isOpen
      ) {
        const ancestorPos = $pos.before(depth);
        tr = tr.setNodeMarkup(ancestorPos, undefined, {
          ...ancestor.attrs,
          isOpen: true,
        });
        changed = true;
      }
    }
    if (changed) editor.view.dispatch(tr);

    requestAnimationFrame(() => {
      const el = document.getElementById(`block-${item.id}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      contentEditable={false}
      className="my-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-sm"
    >
      <div className="text-xs font-semibold text-[var(--text-muted)] mb-2">
        Table of Contents
      </div>
      {headings.length === 0 ? (
        <div className="text-xs text-[var(--text-muted)]">—</div>
      ) : (
        <ul className="space-y-1">
          {headings.map((h) => (
            <li
              key={`${h.id}-${h.pos}`}
              style={{ paddingInlineStart: `${(h.level - 1) * 12}px` }}
            >
              <button
                type="button"
                onClick={() => jumpToHeading(h)}
                className="text-start text-[var(--accent)] hover:underline cursor-pointer"
              >
                {h.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </NodeViewWrapper>
  );
}

export const TableOfContentsNode = Node.create({
  name: "tableOfContents",
  group: "block",
  atom: true,
  parseHTML() {
    return [{ tag: 'div[data-type="table-of-contents"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "table-of-contents" }, HTMLAttributes)];
  },
  addNodeView() {
    return ReactNodeViewRenderer(TableOfContentsView);
  },
});

function BreadcrumbBlockView({ node }) {
  const { user, t } = useApp();
  const [trail, setTrail] = useState([]);

  useEffect(() => {
    const pageId =
      typeof window !== "undefined"
        ? window.location.pathname.split("/page/")[1]?.split("/")[0]
        : null;
    if (!pageId || !user?.id) return;
    const db = getLocalDb();
    if (!db) return;
    Promise.all([
      db.pages.where("userId").equals(user.id).toArray(),
      db.databases.where("userId").equals(user.id).toArray(),
    ]).then(([pages, dbs]) => {
      setTrail(getPageBreadcrumbs(pages, pageId, dbs));
    });
  }, [user?.id]);

  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      contentEditable={false}
      className="my-1.5 flex flex-wrap items-center gap-1 text-xs text-[var(--text-muted)]"
    >
      {trail.map((item, idx) => (
        <span key={item.id} className="inline-flex items-center gap-1">
          {idx > 0 && <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />}
          <Link
            href={item.kind === "database" ? `/database/${item.id}` : `/page/${item.id}`}
            className="hover:text-[var(--text)] hover:underline"
          >
            {item.title || t.page.untitled}
          </Link>
        </span>
      ))}
    </NodeViewWrapper>
  );
}

export const BreadcrumbBlockNode = Node.create({
  name: "breadcrumbBlock",
  group: "block",
  atom: true,
  parseHTML() {
    return [{ tag: 'div[data-type="breadcrumb-block"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "breadcrumb-block" }, HTMLAttributes)];
  },
  addNodeView() {
    return ReactNodeViewRenderer(BreadcrumbBlockView);
  },
});

function LinkToPageView({ node }) {
  const { t } = useApp();
  const pageId = node.attrs.pageId;
  const title = node.attrs.title || t.page.untitled;

  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      contentEditable={false}
      className="my-1"
    >
      <Link
        href={pageId ? `/page/${pageId}` : "/"}
        className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm hover:bg-[var(--surface-hover)] transition"
      >
        <FileText className="h-4 w-4 text-[var(--text-muted)]" />
        <span className="font-medium underline decoration-[var(--border)]">{title}</span>
      </Link>
    </NodeViewWrapper>
  );
}

export const LinkToPageNode = Node.create({
  name: "linkToPage",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      pageId: { default: null },
      title: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="link-to-page"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "link-to-page" }, HTMLAttributes)];
  },
  addNodeView() {
    return ReactNodeViewRenderer(LinkToPageView);
  },
});

export const InlineDatabaseNode = Node.create({
  name: "inlineDatabase",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      databaseId: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="inline-database"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "inline-database" }, HTMLAttributes)];
  },
  addNodeView() {
    return ReactNodeViewRenderer(InlineDatabaseBlockView);
  },
});

function TemplateButtonView({ node, editor, getPos }) {
  const label = node.attrs.label || "Insert template blocks";

  function insertTemplateBlocks() {
    if (!editor) return;
    const templateBlocks = Array.isArray(node.attrs.templateBlocks) &&
      node.attrs.templateBlocks.length > 0
      ? node.attrs.templateBlocks.map((b) => ({
          ...structuredClone(b),
          attrs: { ...(b.attrs || {}), id: crypto.randomUUID() },
        }))
      : [
          {
            type: "paragraph",
            attrs: { id: crypto.randomUUID(), direction: "rtl", alignment: "right" },
            content: [{ type: "text", text: label }],
          },
        ];
    const pos = typeof getPos === "function" ? getPos() + node.nodeSize : editor.state.selection.to;
    editor.chain().focus().insertContentAt(pos, templateBlocks).run();
  }

  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      contentEditable={false}
      className="my-1.5"
    >
      <button
        type="button"
        onClick={insertTemplateBlocks}
        className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium hover:bg-[var(--surface-hover)] cursor-pointer min-h-[40px]"
      >
        <PlusCircle className="h-4 w-4 text-[var(--accent)]" />
        <span>{label}</span>
      </button>
    </NodeViewWrapper>
  );
}

export const TemplateButtonNode = Node.create({
  name: "templateButton",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      label: { default: "Template" },
      templateBlocks: { default: [] },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="template-button"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "template-button" }, HTMLAttributes)];
  },
  addNodeView() {
    return ReactNodeViewRenderer(TemplateButtonView);
  },
});

export const PageMentionNode = Node.create({
  name: "pageMention",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return {
      pageId: { default: null },
      title: { default: "Page" },
    };
  },
  parseHTML() {
    return [{ tag: 'a[data-type="page-mention"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "a",
      mergeAttributes(
        {
          "data-type": "page-mention",
          href: `/page/${HTMLAttributes.pageId || ""}`,
          class:
            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 bg-[var(--accent-soft)] text-[var(--accent)] font-medium text-sm no-underline hover:underline",
        },
        HTMLAttributes,
      ),
      `@${HTMLAttributes.title || "Page"}`,
    ];
  },
});

export const BlockLinkNode = Node.create({
  name: "blockLink",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return {
      pageId: { default: null },
      blockId: { default: null },
      label: { default: "Block" },
    };
  },
  parseHTML() {
    return [{ tag: 'a[data-type="block-link"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "a",
      mergeAttributes(
        {
          "data-type": "block-link",
          href: `/page/${HTMLAttributes.pageId || ""}#block-${HTMLAttributes.blockId || ""}`,
          class:
            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 bg-[var(--surface-muted)] text-[var(--accent)] text-sm underline",
        },
        HTMLAttributes,
      ),
      `↗ ${HTMLAttributes.label || "Block"}`,
    ];
  },
});

function UnsupportedBlockView({ node }) {
  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      contentEditable={false}
      className="my-2 rounded-lg border border-amber-300 bg-amber-50/60 dark:bg-amber-950/20 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2"
    >
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <span>
        Preserved block ({node.attrs.originalType || "legacy"})
        {node.attrs.fallbackText ? `: ${node.attrs.fallbackText}` : ""}
      </span>
    </NodeViewWrapper>
  );
}

/**
 * Section 24: Preserves unknown/future node payloads losslessly instead of dropping them.
 */
export const UnsupportedBlockNode = Node.create({
  name: "unsupportedBlock",
  group: "block",
  atom: true,
  addAttributes() {
    return {
      originalType: { default: "unknown" },
      rawPayload: { default: null },
      fallbackText: { default: "" },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="unsupported-block"]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "unsupported-block" }, HTMLAttributes)];
  },
  addNodeView() {
    return ReactNodeViewRenderer(UnsupportedBlockView);
  },
});
