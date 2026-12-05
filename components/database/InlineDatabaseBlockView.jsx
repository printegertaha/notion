"use client";

import { NodeViewWrapper } from "@tiptap/react";
import DatabaseContainer from "@/components/database/DatabaseContainer.jsx";
import { useContextMenu } from "@/components/contextMenu/ContextMenuProvider.jsx";

export default function InlineDatabaseBlockView({ node }) {
  const databaseId = node.attrs.databaseId;
  const { openContextMenu } = useContextMenu();

  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      data-nosha-database-block="true"
      id={node.attrs.id ? `block-${node.attrs.id}` : undefined}
      contentEditable={false}
      onContextMenu={(e) => {
        if (!databaseId) return;
        e.preventDefault();
        e.stopPropagation();
        openContextMenu({
          x: e.clientX,
          y: e.clientY,
          type: "database",
          data: { id: databaseId },
          callbacks: {
            onEditProperties: () => {
              window.dispatchEvent(
                new CustomEvent("nosha:open-db-props", {
                  detail: { databaseId },
                }),
              );
            },
          },
        });
      }}
      className="my-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)]/60 p-4"
    >
      {databaseId ? (
        <DatabaseContainer databaseId={databaseId} isInline />
      ) : (
        <div className="text-xs text-[var(--text-muted)]">Database missing</div>
      )}
    </NodeViewWrapper>
  );
}
