"use client";

import Link from "next/link";
import { useState } from "react";
import { ExternalLink, Play, Upload } from "lucide-react";
import { formatCellText } from "@/lib/database/engine.js";
import { queueAndUploadAsset } from "@/lib/storage/uploader.js";

export default function PropertyCellEditor({
  record,
  prop,
  value,
  userId,
  allPages = [],
  allRelations = [],
  onUpdateTitle,
  onUpdateProp,
  onUpdateRelations,
  onRunButtonAction,
  onOpenFormulaEditor,
  compact = false,
}) {
  const [editing, setEditing] = useState(false);

  if (prop.type === "title") {
    return (
      <div className="flex items-center justify-between gap-1.5 min-w-[140px]">
        <input
          type="text"
          value={record.title || ""}
          onChange={(e) => onUpdateTitle?.(record.id, e.target.value)}
          placeholder="Untitled"
          className="w-full bg-transparent text-sm font-medium outline-none focus:underline"
        />
        <Link
          href={`/page/${record.id}`}
          title="Open record as page"
          className="shrink-0 p-1 rounded hover:bg-[var(--surface-hover)] text-[var(--text-muted)]"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </div>
    );
  }

  if (prop.type === "checkbox") {
    return (
      <input
        type="checkbox"
        checked={Boolean(value)}
        onChange={(e) => onUpdateProp?.(record.id, prop.id, e.target.checked)}
        className="h-4 w-4 cursor-pointer accent-[var(--accent)]"
      />
    );
  }

  if (prop.type === "number") {
    const num = Number(value ?? 0);
    if (!editing && prop.config?.format === "progress" && value !== null && value !== undefined && value !== "") {
      const pct = Math.min(100, Math.max(0, num));
      return (
        <div
          onClick={() => setEditing(true)}
          className="flex items-center gap-2 cursor-pointer min-w-[90px]"
        >
          <div className="flex-1 h-2 rounded-full bg-[var(--surface-muted)] overflow-hidden">
            <div className="h-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
          </div>
          <span className="text-xs tabular-nums">{pct}%</span>
        </div>
      );
    }
    return (
      <input
        type="number"
        value={value ?? ""}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) =>
          onUpdateProp?.(
            record.id,
            prop.id,
            e.target.value === "" ? null : Number(e.target.value),
          )
        }
        className="w-full bg-transparent text-sm outline-none tabular-nums"
        dir="ltr"
      />
    );
  }

  if (prop.type === "select" || prop.type === "status") {
    const options = prop.config?.options || [];
    return (
      <select
        value={value || ""}
        onChange={(e) => onUpdateProp?.(record.id, prop.id, e.target.value || null)}
        className="w-full rounded-md border border-[var(--border)]/70 bg-[var(--bg)] px-2 py-1 text-xs outline-none cursor-pointer"
      >
        <option value="">—</option>
        {options.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.name}
          </option>
        ))}
      </select>
    );
  }

  if (prop.type === "multi_select") {
    const options = prop.config?.options || [];
    const selected = Array.isArray(value) ? value : [];
    return (
      <div className="flex flex-wrap items-center gap-1">
        {selected.map((id) => {
          const opt = options.find((o) => o.id === id);
          return (
            <button
              key={id}
              type="button"
              onClick={() =>
                onUpdateProp?.(
                  record.id,
                  prop.id,
                  selected.filter((x) => x !== id),
                )
              }
              className="rounded-full bg-[var(--accent-soft)] text-[var(--accent)] px-2 py-0.5 text-[11px] cursor-pointer"
            >
              {opt?.name || id} ×
            </button>
          );
        })}
        <select
          value=""
          onChange={(e) => {
            if (e.target.value && !selected.includes(e.target.value)) {
              onUpdateProp?.(record.id, prop.id, [...selected, e.target.value]);
            }
          }}
          className="text-xs bg-transparent text-[var(--text-muted)] outline-none cursor-pointer"
        >
          <option value="">+</option>
          {options
            .filter((o) => !selected.includes(o.id))
            .map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
        </select>
      </div>
    );
  }

  if (prop.type === "date") {
    const start = typeof value === "object" ? value?.start || "" : value || "";
    const end = typeof value === "object" ? value?.end || "" : "";
    return (
      <div className="flex flex-wrap items-center gap-1 text-xs" dir="ltr">
        <input
          type={prop.config?.includeTime ? "datetime-local" : "date"}
          value={start}
          onChange={(e) =>
            onUpdateProp?.(record.id, prop.id, {
              start: e.target.value,
              ...(end ? { end } : {}),
            })
          }
          className="rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-xs"
        />
        {!compact && (
          <input
            type={prop.config?.includeTime ? "datetime-local" : "date"}
            value={end}
            aria-label="End date"
            onChange={(e) =>
              onUpdateProp?.(record.id, prop.id, {
                start,
                end: e.target.value || undefined,
              })
            }
            className="rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-xs"
          />
        )}
      </div>
    );
  }

  if (prop.type === "relation") {
    const targetDbId = prop.config?.targetDatabaseId || prop.databaseId;
    const candidates = allPages.filter(
      (p) => !p.deletedAt && p.databaseId === targetDbId && p.id !== record.id,
    );
    const linkedIds = allRelations
      .filter((r) => r.relationPropertyId === prop.id && r.sourcePageId === record.id)
      .map((r) => r.targetPageId);
    const limitOne = prop.config?.limit === "single";

    return (
      <div className="flex flex-wrap items-center gap-1 text-xs">
        {linkedIds.map((tid) => {
          const target = allPages.find((p) => p.id === tid);
          return (
            <span
              key={tid}
              className="inline-flex items-center gap-1 rounded bg-[var(--surface-muted)] px-1.5 py-0.5"
            >
              <Link href={`/page/${tid}`} className="hover:underline">
                {target?.title || "Page"}
              </Link>
              <button
                type="button"
                onClick={() =>
                  onUpdateRelations?.(
                    record.id,
                    prop,
                    linkedIds.filter((x) => x !== tid),
                  )
                }
                className="text-[var(--text-muted)] cursor-pointer"
              >
                ×
              </button>
            </span>
          );
        })}
        {(!limitOne || linkedIds.length === 0) && (
          <select
            value=""
            onChange={(e) => {
              if (!e.target.value) return;
              const next = limitOne
                ? [e.target.value]
                : [...new Set([...linkedIds, e.target.value])];
              onUpdateRelations?.(record.id, prop, next);
            }}
            className="text-xs bg-transparent text-[var(--text-muted)] outline-none cursor-pointer"
          >
            <option value="">+</option>
            {candidates
              .filter((c) => !linkedIds.includes(c.id))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title || "Untitled"}
                </option>
              ))}
          </select>
        )}
      </div>
    );
  }

  if (prop.type === "files") {
    const fileList = Array.isArray(value) ? value : [];
    return (
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {fileList.map((f, idx) => (
          <span key={f.assetId || idx} className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 truncate max-w-[100px]">
            {f.fileName}
          </span>
        ))}
        <label className="inline-flex items-center gap-1 cursor-pointer text-[var(--accent)]">
          <Upload className="h-3.5 w-3.5" />
          <input
            type="file"
            multiple
            className="hidden"
            onChange={async (e) => {
              if (!userId || !e.target.files?.length) return;
              const additions = [];
              for (const file of Array.from(e.target.files)) {
                const up = await queueAndUploadAsset(userId, file).catch(() => null);
                if (up) {
                  additions.push({
                    assetId: up.assetId,
                    fileName: up.fileName,
                    mimeType: up.mimeType,
                    size: up.size,
                  });
                }
              }
              if (additions.length) {
                onUpdateProp?.(record.id, prop.id, [...fileList, ...additions]);
              }
              e.target.value = "";
            }}
          />
        </label>
      </div>
    );
  }

  if (prop.type === "button") {
    return (
      <button
        type="button"
        onClick={() => onRunButtonAction?.(record, prop)}
        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <Play className="h-3 w-3 text-[var(--accent)]" />
        <span>{prop.config?.label || prop.name}</span>
      </button>
    );
  }

  if (prop.type === "formula") {
    const isErr = value && typeof value === "object" && value.__formulaError;
    return (
      <button
        type="button"
        onClick={() => onOpenFormulaEditor?.(prop)}
        className={`w-full text-start text-xs truncate cursor-pointer ${
          isErr ? "text-rose-600 font-medium" : ""
        }`}
        title={isErr ? value.__formulaError : ""}
      >
        {formatCellText(value, prop) || "—"}
      </button>
    );
  }

  if (
    ["rollup", "created_time", "created_by", "last_edited_time", "last_edited_by", "unique_id"].includes(
      prop.type,
    )
  ) {
    return (
      <span className="text-xs text-[var(--text-muted)] truncate block">
        {formatCellText(value, prop) || "—"}
      </span>
    );
  }

  // text, url, email, phone
  return (
    <input
      type={prop.type === "url" ? "url" : prop.type === "email" ? "email" : "text"}
      value={value ?? ""}
      onChange={(e) => onUpdateProp?.(record.id, prop.id, e.target.value)}
      dir={prop.type === "url" || prop.type === "email" || prop.type === "phone" ? "ltr" : undefined}
      className="w-full bg-transparent text-sm outline-none"
      placeholder="—"
    />
  );
}
