"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NodeViewWrapper } from "@tiptap/react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Lock,
  Maximize2,
  MoreHorizontal,
  RefreshCw,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { queueAndUploadAsset, resolveAssetUrl } from "@/lib/storage/uploader.js";
import { syncEngine } from "@/lib/local/syncEngine.js";
import { SkeletonBox, SkeletonImage } from "@/components/common/Skeleton.jsx";

export default function ImageBlockView({ node, updateAttributes, deleteNode }) {
  const { user, t } = useApp();
  const [resolvedUrl, setResolvedUrl] = useState(node.attrs.src || "");
  const [resolving, setResolving] = useState(Boolean(node.attrs.assetId && !node.attrs.src));
  const [uploading, setUploading] = useState(false);
  const [isPendingLocal, setIsPendingLocal] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [editingAlt, setEditingAlt] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const fileInputRef = useRef(null);
  const imgContainerRef = useRef(null);

  const assetId = node.attrs.assetId;
  const widthPercent = Number(node.attrs.widthPercent || 100);
  const heightPx = node.attrs.heightPx ? Number(node.attrs.heightPx) : null;
  const aspectLocked = node.attrs.aspectLocked !== false;
  const align = node.attrs.align || "center";
  const cropX = Number(node.attrs.cropX ?? 50);
  const cropY = Number(node.attrs.cropY ?? 50);

  useEffect(() => {
    let active = true;
    async function load() {
      if (assetId) {
        setResolving(true);
        const res = await resolveAssetUrl(assetId);
        if (active && res?.url) {
          setResolvedUrl(res.url);
          setIsPendingLocal(Boolean(res.isPendingLocal));
          setResolving(false);
          return;
        }
      }
      if (active && node.attrs.src) {
        setResolvedUrl(node.attrs.src);
      }
      if (active) setResolving(false);
    }
    load();

    const unsub = syncEngine.subscribe((snap) => {
      if (snap.event?.type === "asset_uploaded" && snap.event.assetId === assetId) {
        load();
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, [assetId, node.attrs.src]);

  async function handleFileUpload(file) {
    if (!file || !user?.id) return;
    try {
      setUploading(true);
      setStatusMsg("");
      const uploaded = await queueAndUploadAsset(user.id, file);
      updateAttributes({
        assetId: uploaded.assetId,
        src: null,
        fileName: uploaded.fileName,
      });
      setResolvedUrl(uploaded.previewUrl);
      setIsPendingLocal(true);
      setStatusMsg("");
    } catch (err) {
      setStatusMsg(err.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  function startResize(e) {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const parentWidth = imgContainerRef.current?.parentElement?.offsetWidth || 640;
    const startWidthPct = widthPercent;
    const startHeight = imgContainerRef.current?.offsetHeight || 260;

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const nextWidthPct = Math.min(
        100,
        Math.max(20, Math.round(startWidthPct + (dx / parentWidth) * 100)),
      );
      if (aspectLocked) {
        updateAttributes({ widthPercent: nextWidthPct, heightPx: null });
      } else {
        updateAttributes({
          widthPercent: nextWidthPct,
          heightPx: Math.max(80, Math.round(startHeight + dy)),
        });
      }
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  async function handleDownloadOriginal() {
    let url = resolvedUrl;
    if (assetId) {
      const res = await resolveAssetUrl(assetId, { download: true });
      if (res?.url) url = res.url;
    }
    if (!url) return;
    const a = document.createElement("a");
    a.href = url;
    a.download = node.attrs.fileName || "image";
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function handleCopyLink() {
    if (assetId) {
      const res = await resolveAssetUrl(assetId);
      if (res?.url) {
        await navigator.clipboard?.writeText(res.url);
        setStatusMsg(t.common.copied);
        setTimeout(() => setStatusMsg(""), 1500);
      }
    } else if (resolvedUrl) {
      await navigator.clipboard?.writeText(resolvedUrl);
    }
  }

  async function handleCopyImage() {
    if (!resolvedUrl || !navigator.clipboard?.write) return;
    try {
      const resp = await fetch(resolvedUrl);
      const blob = await resp.blob();
      const item = new ClipboardItem({ [blob.type || "image/png"]: blob });
      await navigator.clipboard.write([item]);
      setStatusMsg(t.common.copied);
      setTimeout(() => setStatusMsg(""), 1500);
    } catch {
      handleCopyLink();
    }
  }

  const alignWrapClass =
    align === "left"
      ? "justify-start"
      : align === "right"
        ? "justify-end"
        : "justify-center";

  return (
    <NodeViewWrapper
      data-block-id={node.attrs.id || undefined}
      id={node.attrs.id ? `block-${node.attrs.id}` : undefined}
      contentEditable={false}
      className="my-3 relative group"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const file = e.dataTransfer?.files?.[0];
        if (file?.type?.startsWith("image/")) {
          e.preventDefault();
          handleFileUpload(file);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFileUpload(f);
          e.target.value = "";
        }}
      />

      {uploading || (resolving && !resolvedUrl) ? (
        <div className={`flex ${alignWrapClass}`}>
          <div
            style={{ width: `${widthPercent}%` }}
            className="max-w-full rounded-xl overflow-hidden border border-[var(--border)]"
          >
            <SkeletonBox
              style={{
                height: !aspectLocked && heightPx ? `${heightPx}px` : undefined,
              }}
              className={
                !aspectLocked && heightPx ? "w-full" : "w-full aspect-[16/10]"
              }
            />
          </div>
        </div>
      ) : !resolvedUrl ? (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full min-h-[120px] rounded-xl border-2 border-dashed border-[var(--border)] bg-[var(--surface)] flex flex-col items-center justify-center gap-2 text-sm text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)] transition cursor-pointer"
        >
          <ImagePlus className="h-6 w-6" />
          <span>{t.editor.image.upload}</span>
        </button>
      ) : (
        <div className={`flex ${alignWrapClass}`}>
          <div
            ref={imgContainerRef}
            style={{ width: `${widthPercent}%` }}
            className="relative max-w-full rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface)]"
          >
            <SkeletonImage
              src={resolvedUrl}
              alt={node.attrs.alt || ""}
              wrapperClassName="w-full min-h-[120px]"
              imgStyle={{
                height: !aspectLocked && heightPx ? `${heightPx}px` : "auto",
                objectFit: !aspectLocked && heightPx ? "cover" : "contain",
                objectPosition: `${cropX}% ${cropY}%`,
              }}
              className="w-full block select-none"
            />

            {/* Top Action Bar */}
            <div className="absolute top-2 end-2 flex items-center gap-1 rounded-lg bg-black/70 text-white p-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
              <button
                type="button"
                onClick={() => setFullscreen(true)}
                className="p-1.5 rounded hover:bg-white/20 cursor-pointer"
                title={t.editor.image.fullScreen}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleDownloadOriginal}
                className="p-1.5 rounded hover:bg-white/20 cursor-pointer"
                title={t.editor.image.download}
              >
                <Download className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                className="p-1.5 rounded hover:bg-white/20 cursor-pointer"
                title="Options"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Resize Handle */}
            <div
              onPointerDown={startResize}
              title="Resize"
              className="absolute bottom-1 end-1 h-4 w-4 rounded-sm bg-black/70 border border-white/60 cursor-nwse-resize opacity-100 md:opacity-0 md:group-hover:opacity-100"
            />

            {/* Options Popover */}
            {menuOpen && (
              <div className="absolute top-11 end-2 z-20 w-56 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-lg p-1.5 text-xs space-y-1">
                <div className="flex items-center justify-between px-2 py-1 border-b border-[var(--border)]">
                  <button
                    type="button"
                    onClick={() => updateAttributes({ align: "left" })}
                    className={`p-1 rounded cursor-pointer ${align === "left" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`}
                    title="Left"
                  >
                    <AlignLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAttributes({ align: "center" })}
                    className={`p-1 rounded cursor-pointer ${align === "center" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`}
                    title="Center"
                  >
                    <AlignCenter className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAttributes({ align: "right" })}
                    className={`p-1 rounded cursor-pointer ${align === "right" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`}
                    title="Right"
                  >
                    <AlignRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAttributes({ aspectLocked: !aspectLocked })}
                    className="p-1 rounded hover:bg-[var(--surface-hover)] cursor-pointer"
                    title={aspectLocked ? t.editor.image.keepRatio : t.editor.image.freeRatio}
                  >
                    {aspectLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                  </button>
                </div>

                <div className="px-2 py-1">
                  <div className="text-[10px] text-[var(--text-muted)] mb-1">Crop Position (X / Y)</div>
                  <div className="flex gap-1.5">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={cropX}
                      onChange={(e) => updateAttributes({ cropX: Number(e.target.value) })}
                      className="w-full"
                    />
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={cropY}
                      onChange={(e) => updateAttributes({ cropY: Number(e.target.value) })}
                      className="w-full"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{t.editor.image.replace}</span>
                </button>
                <a
                  href={resolvedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--surface-hover)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>{t.editor.image.viewOriginal}</span>
                </a>
                <button
                  type="button"
                  onClick={handleCopyImage}
                  className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{t.editor.image.copyImage}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{t.editor.image.copyLink}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingAlt((v) => !v)}
                  className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <span>Alt Text</span>
                </button>
                <button
                  type="button"
                  onClick={() => deleteNode()}
                  className="w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t.common.delete}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {editingAlt && (
        <input
          type="text"
          value={node.attrs.alt || ""}
          onChange={(e) => updateAttributes({ alt: e.target.value })}
          placeholder={t.editor.image.altPlaceholder}
          className="mt-1.5 w-full rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs outline-none focus:border-[var(--accent)]"
        />
      )}

      {resolvedUrl && (
        <input
          type="text"
          value={node.attrs.caption || ""}
          onChange={(e) => updateAttributes({ caption: e.target.value })}
          placeholder={t.editor.image.captionPlaceholder}
          className="mt-1 w-full bg-transparent text-center text-xs text-[var(--text-muted)] outline-none focus:text-[var(--text)]"
        />
      )}

      {(statusMsg || isPendingLocal) && (
        <div className="mt-1 text-center text-[11px] text-[var(--text-muted)]">
          {statusMsg || t.editor.image.pendingOffline}
        </div>
      )}

      {fullscreen &&
        resolvedUrl &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setFullscreen(false)}
            className="fixed inset-0 z-[190] bg-black/90 flex items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setFullscreen(false)}
              className="absolute top-4 end-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20 cursor-pointer"
              aria-label={t.common.close}
            >
              <X className="h-5 w-5" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolvedUrl}
              alt={node.attrs.alt || ""}
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[90vh] object-contain rounded"
            />
          </div>,
          document.body,
        )}
    </NodeViewWrapper>
  );
}
