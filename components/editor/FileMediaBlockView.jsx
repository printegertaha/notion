"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NodeViewWrapper } from "@tiptap/react";
import { Download, ExternalLink, Eye, FileIcon, Trash2, Upload, X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { getLocalDb } from "@/lib/local/db.js";
import { queueAndUploadAsset, resolveAssetUrl } from "@/lib/storage/uploader.js";
import {
  SkeletonBox,
  SkeletonImage,
  SkeletonRegion,
  SkeletonText,
} from "@/components/common/Skeleton.jsx";

const TEXT_EXT_RE = /\.(txt|md|markdown|json|csv|tsv|log|xml|yaml|yml|js|jsx|mjs|cjs|ts|tsx|py|css|scss|sql|sh|bash|env|html|htm|svg|php|java|c|cpp|go|rs|rb|ini|toml|conf)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|flac|aac)$/i;

function getFilePreviewKind(f) {
  const mime = String(f?.mimeType || "").toLowerCase();
  const name = String(f?.fileName || "").toLowerCase();
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/xhtml+xml" ||
    mime === "image/svg+xml" ||
    TEXT_EXT_RE.test(name)
  ) {
    return "text";
  }
  if (mime === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (mime.startsWith("image/") || IMAGE_EXT_RE.test(name)) return "image";
  if (mime.startsWith("video/") || VIDEO_EXT_RE.test(name)) return "video";
  if (mime.startsWith("audio/") || AUDIO_EXT_RE.test(name)) return "audio";
  return "other";
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function FileMediaBlockView({
  node,
  updateAttributes,
  deleteNode,
  mediaKind = "file",
}) {
  const { user, t } = useApp();
  const inputRef = useRef(null);
  const [resolvedMap, setResolvedMap] = useState({});
  const [previewFile, setPreviewFile] = useState(null);
  const [textPreviewMap, setTextPreviewMap] = useState({});
  const [errorMsg, setErrorMsg] = useState("");

  const files = useMemo(() => {
    if (mediaKind === "file") {
      return Array.isArray(node.attrs.files) ? node.attrs.files : [];
    }
    if (node.attrs.assetId || node.attrs.url) {
      return [
        {
          assetId: node.attrs.assetId,
          url: node.attrs.url,
          fileName: node.attrs.fileName || mediaKind,
          mimeType: node.attrs.mimeType,
          size: node.attrs.size,
        },
      ];
    }
    return [];
  }, [
    mediaKind,
    node.attrs.assetId,
    node.attrs.fileName,
    node.attrs.files,
    node.attrs.mimeType,
    node.attrs.size,
    node.attrs.url,
  ]);

  useEffect(() => {
    let active = true;
    async function loadUrls() {
      const next = {};
      for (const f of files) {
        if (f.assetId) {
          const r = await resolveAssetUrl(f.assetId);
          if (r?.url) next[f.assetId] = r.url;
        } else if (f.url) {
          next[f.url] = f.url;
        }
      }
      if (active) setResolvedMap(next);
    }
    loadUrls();
    return () => {
      active = false;
    };
  }, [files]);

  useEffect(() => {
    if (!previewFile) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setPreviewFile(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewFile]);

  async function handleFilesSelected(fileList) {
    if (!fileList?.length || !user?.id) return;
    setErrorMsg("");
    try {
      if (mediaKind === "file") {
        const additions = [];
        for (const f of Array.from(fileList)) {
          const uploaded = await queueAndUploadAsset(user.id, f, { kind: "file" });
          additions.push({
            assetId: uploaded.assetId,
            fileName: uploaded.fileName,
            mimeType: uploaded.mimeType,
            size: uploaded.size,
          });
        }
        updateAttributes({ files: [...files, ...additions] });
      } else {
        const uploaded = await queueAndUploadAsset(user.id, fileList[0], { kind: "file" });
        updateAttributes({
          assetId: uploaded.assetId,
          fileName: uploaded.fileName,
          mimeType: uploaded.mimeType,
          size: uploaded.size,
        });
      }
    } catch (err) {
      setErrorMsg(err.message || "Upload failed");
    }
  }

  async function openPreviewPopup(f, key, url) {
    const previewKind = getFilePreviewKind(f);
    setPreviewFile({ key, file: f, url, previewKind });
    if (previewKind === "text" && url && textPreviewMap[key] === undefined) {
      try {
        const res = await fetch(url);
        const text = await res.text();
        setTextPreviewMap((prev) => ({ ...prev, [key]: text.slice(0, 60000) }));
      } catch {
        setTextPreviewMap((prev) => ({ ...prev, [key]: "" }));
      }
    }
  }

  async function handleDownloadFile(f, fallbackUrl) {
    let dlUrl = fallbackUrl;
    if (f.assetId) {
      const resolved = await resolveAssetUrl(f.assetId, { download: true });
      if (resolved?.url) dlUrl = resolved.url;
    }
    if (!dlUrl) return;
    const a = document.createElement("a");
    a.href = dlUrl;
    a.download = f.fileName || "file";
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function handleDeleteFile(f, idx) {
    if (f.assetId) {
      const db = getLocalDb();
      if (db) {
        await db.pendingAssets.delete(f.assetId).catch(() => {});
      }
    }
    if (mediaKind === "file") {
      const next = files.filter((_, i) => i !== idx);
      updateAttributes({ files: next });
    } else {
      deleteNode();
    }
  }

  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      id={node.attrs.id ? `block-${node.attrs.id}` : undefined}
      contentEditable={false}
      className="my-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2"
    >
      <input
        ref={inputRef}
        type="file"
        multiple={mediaKind === "file"}
        accept={
          mediaKind === "video"
            ? "video/*"
            : mediaKind === "audio"
              ? "audio/*"
              : undefined
        }
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = "";
        }}
      />

      {files.length === 0 ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="w-full min-h-[60px] flex items-center justify-center gap-2 text-sm text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
        >
          <Upload className="h-4 w-4" />
          <span>
            {mediaKind === "video"
              ? t.editor.blocks.video
              : mediaKind === "audio"
                ? t.editor.blocks.audio
                : t.editor.blocks.file}
          </span>
        </button>
      ) : (
        <div className="space-y-2">
          {files.map((f, idx) => {
            const key = f.assetId || f.url || String(idx);
            const url = resolvedMap[f.assetId || f.url] || f.url || "";
            const isPreviewOpen = previewFile?.key === key;
            return (
              <div key={key} className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <button
                    type="button"
                    onClick={() => void openPreviewPopup(f, key, url)}
                    className="flex items-center gap-2 min-w-0 text-start hover:text-[var(--accent)] transition-colors cursor-pointer"
                  >
                    <FileIcon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    <span className="truncate font-medium">{f.fileName}</span>
                    {f.size ? (
                      <span className="text-xs text-[var(--text-muted)] shrink-0">
                        ({formatBytes(f.size)})
                      </span>
                    ) : null}
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {mediaKind === "file" && url && (
                      <button
                        type="button"
                        onClick={() => void openPreviewPopup(f, key, url)}
                        className={`p-1.5 rounded hover:bg-[var(--surface-hover)] cursor-pointer ${
                          isPreviewOpen ? "text-[var(--accent)]" : "text-[var(--text-muted)]"
                        }`}
                        title="Preview"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                    )}
                    {url && (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded hover:bg-[var(--surface-hover)] text-[var(--text-muted)]"
                        title="Open"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    )}
                    {url && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadFile(f, url)}
                        className="p-1.5 rounded hover:bg-[var(--surface-hover)] text-[var(--text-muted)] cursor-pointer"
                        title={t.common.download}
                      >
                        <Download className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteFile(f, idx)}
                      className="p-1.5 rounded hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 cursor-pointer"
                      title={t.common.delete}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {mediaKind === "video" &&
                  (url ? (
                    <video src={url} controls className="w-full max-h-[380px] rounded-lg bg-black" />
                  ) : (
                    <SkeletonBox className="w-full aspect-video max-h-[380px] rounded-lg" />
                  ))}
                {mediaKind === "audio" &&
                  (url ? (
                    <audio src={url} controls className="w-full" />
                  ) : (
                    <SkeletonBox className="w-full h-11 rounded-full" />
                  ))}
              </div>
            );
          })}

          {mediaKind === "file" && (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="text-xs text-[var(--accent)] hover:underline cursor-pointer"
            >
              + {t.common.add}
            </button>
          )}
        </div>
      )}

      {errorMsg && <p className="text-xs text-rose-600">{errorMsg}</p>}

      {previewFile &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={previewFile.file?.fileName || "File preview"}
            onClick={() => setPreviewFile(null)}
            className="fixed inset-0 z-[190] flex items-center justify-center bg-black/60 p-4 sm:p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl h-[82vh] flex flex-col rounded-[12px] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-popover)] overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--surface)] shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <FileIcon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  <span className="truncate text-sm font-medium text-[var(--text)]">
                    {previewFile.file?.fileName}
                  </span>
                  {previewFile.file?.size ? (
                    <span className="text-xs text-[var(--text-muted)] shrink-0">
                      ({formatBytes(previewFile.file.size)})
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {previewFile.url && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadFile(previewFile.file, previewFile.url)}
                      className="p-1.5 rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                      title={t.common.download}
                    >
                      <Download className="h-4 w-4" />
                    </button>
                  )}
                  {previewFile.url && (
                    <a
                      href={previewFile.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text)]"
                      title="Open"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewFile(null)}
                    aria-label={t.common.close}
                    className="p-1.5 rounded-[6px] hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                    title={t.common.close}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-auto bg-[var(--bg)] flex items-center justify-center p-4">
                {previewFile.url && previewFile.previewKind === "pdf" && (
                  <iframe
                    src={previewFile.url}
                    title={previewFile.file?.fileName || "PDF preview"}
                    className="w-full h-full border-0 rounded bg-white"
                  />
                )}
                {previewFile.url && previewFile.previewKind === "image" && (
                  <SkeletonImage
                    src={previewFile.url}
                    alt={previewFile.file?.fileName || "attachment"}
                    local
                    wrapperClassName="max-w-full max-h-full rounded min-w-[200px] min-h-[160px]"
                    className="max-w-full max-h-full object-contain rounded"
                  />
                )}
                {previewFile.url && previewFile.previewKind === "video" && (
                  <video
                    src={previewFile.url}
                    controls
                    className="max-w-full max-h-full rounded bg-black"
                  />
                )}
                {previewFile.url && previewFile.previewKind === "audio" && (
                  <audio src={previewFile.url} controls className="w-full max-w-md" />
                )}
                {previewFile.previewKind === "text" &&
                  (textPreviewMap[previewFile.key] === undefined ? (
                    <SkeletonRegion
                      local
                      className="w-full h-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 space-y-1.5 self-start"
                    >
                      <SkeletonText
                        lines={8}
                        widths={["86%", "94%", "72%", "98%", "64%", "88%", "91%", "54%"]}
                        className="text-xs font-editor-mono leading-relaxed"
                        local
                      />
                    </SkeletonRegion>
                  ) : (
                    <pre className="w-full h-full overflow-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-xs font-editor-mono text-[var(--text)] whitespace-pre-wrap break-words self-start">
                      {textPreviewMap[previewFile.key]}
                    </pre>
                  ))}
                {previewFile.previewKind === "other" && (
                  <div className="max-w-sm w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-3">
                    <FileIcon className="h-10 w-10 mx-auto text-[var(--accent)]" />
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-[var(--text)] break-words">
                        {previewFile.file?.fileName}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {previewFile.file?.mimeType || "application/octet-stream"}
                        {previewFile.file?.size ? ` · ${formatBytes(previewFile.file.size)}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      {previewFile.url && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleDownloadFile(previewFile.file, previewFile.url)
                          }
                          className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:opacity-95 cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>{t.common.download}</span>
                        </button>
                      )}
                      {previewFile.url && (
                        <a
                          href={previewFile.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-hover)]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Open</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </NodeViewWrapper>
  );
}
