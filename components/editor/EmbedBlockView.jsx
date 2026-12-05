"use client";

import { useState } from "react";
import { NodeViewWrapper } from "@tiptap/react";
import { ExternalLink, Globe, ShieldAlert } from "lucide-react";

const ALLOWED_EMBED_HOSTS = new Set([
  "www.youtube.com",
  "youtube.com",
  "www.youtube-nocookie.com",
  "player.vimeo.com",
  "codesandbox.io",
  "codepen.io",
  "www.figma.com",
  "docs.google.com",
]);

export function sanitizeExternalUrl(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === "https:" || u.protocol === "http:") {
      return u;
    }
    return null;
  } catch {
    return null;
  }
}

export default function EmbedBlockView({ node, updateAttributes, mode = "bookmark" }) {
  const [inputUrl, setInputUrl] = useState(node.attrs.url || "");
  const parsed = sanitizeExternalUrl(node.attrs.url);

  function saveUrl(e) {
    e.preventDefault();
    const checked = sanitizeExternalUrl(inputUrl);
    if (!checked) return;
    updateAttributes({ url: checked.toString() });
  }

  const isEmbedAllowed =
    mode === "embed" && parsed && ALLOWED_EMBED_HOSTS.has(parsed.hostname);

  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      id={node.attrs.id ? `block-${node.attrs.id}` : undefined}
      contentEditable={false}
      className="my-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"
    >
      {!parsed ? (
        <form onSubmit={saveUrl} className="flex gap-2">
          <input
            type="url"
            value={inputUrl}
            onChange={(e) => setInputUrl(e.target.value)}
            placeholder="https://..."
            dir="ltr"
            className="flex-1 min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
          >
            OK
          </button>
        </form>
      ) : mode === "embed" && isEmbedAllowed ? (
        <iframe
          src={parsed.toString()}
          title="Embedded content"
          sandbox="allow-scripts allow-same-origin allow-presentation"
          className="w-full h-[320px] rounded-lg border border-[var(--border)] bg-white"
        />
      ) : (
        <a
          href={parsed.toString()}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between gap-3 text-sm hover:underline"
        >
          <div className="flex items-center gap-2 min-w-0">
            {mode === "embed" ? (
              <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0" />
            ) : (
              <Globe className="h-4 w-4 text-[var(--accent)] shrink-0" />
            )}
            <div className="min-w-0">
              <div className="font-medium truncate">
                {node.attrs.title || parsed.hostname}
              </div>
              <div className="text-xs text-[var(--text-muted)] truncate" dir="ltr">
                {parsed.toString()}
              </div>
            </div>
          </div>
          <ExternalLink className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
        </a>
      )}
    </NodeViewWrapper>
  );
}
