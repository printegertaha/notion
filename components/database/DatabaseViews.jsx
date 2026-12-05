"use client";

import { useState } from "react";
import { PanelRightOpen } from "lucide-react";
import PropertyCellEditor from "@/components/database/PropertyCellEditor.jsx";
import {
  computeTableColumnCalculation,
  formatCellText,
  groupResolvedRows,
} from "@/lib/database/engine.js";

export function TableView({
  rows,
  visibleProps,
  allPages,
  allRelations,
  userId,
  calculations = {},
  onChangeCalculation,
  onUpdateTitle,
  onUpdateProp,
  onUpdateRelations,
  onRunButtonAction,
  onOpenFormulaEditor,
  onOpenSidePeek,
  t,
}) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="Database table"
      className="overflow-x-auto border-t border-b border-[var(--border)] bg-[var(--bg)]"
    >
      <table className="w-full border-collapse text-sm min-w-[600px]">
        <thead>
          <tr className="border-b border-[var(--border)]">
            {visibleProps.map((prop) => (
              <th
                key={prop.id}
                className="text-start font-medium px-3 py-2 border-e border-[var(--border)] last:border-e-0 text-xs text-[var(--text-muted)]"
              >
                {prop.name}
              </th>
            ))}
            <th className="w-10 px-2 py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.record.id}
              className="border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--surface)]/70"
            >
              {visibleProps.map((prop) => (
                <td
                  key={prop.id}
                  className="px-3 py-2 border-e border-[var(--border)] last:border-e-0 align-middle"
                >
                  <PropertyCellEditor
                    record={row.record}
                    prop={prop}
                    value={row.resolved[prop.id]}
                    userId={userId}
                    allPages={allPages}
                    allRelations={allRelations}
                    onUpdateTitle={onUpdateTitle}
                    onUpdateProp={onUpdateProp}
                    onUpdateRelations={onUpdateRelations}
                    onRunButtonAction={onRunButtonAction}
                    onOpenFormulaEditor={onOpenFormulaEditor}
                    compact
                  />
                </td>
              ))}
              <td className="px-2 py-2 text-center">
                <button
                  type="button"
                  onClick={() => onOpenSidePeek(row.record.id)}
                  title={t.database.openSidePeek}
                  className="p-1.5 rounded hover:bg-[var(--surface-hover)] text-[var(--text-muted)] cursor-pointer"
                >
                  <PanelRightOpen className="h-4 w-4" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--text-muted)]">
            {visibleProps.map((prop) => {
              const calcType = calculations[prop.id] || "none";
              const isNumeric = prop.type === "number" || prop.type === "formula" || prop.type === "rollup";
              return (
                <td key={prop.id} className="px-3 py-2 border-e border-[var(--border)] last:border-e-0">
                  <div className="flex items-center justify-between gap-1">
                    <select
                      aria-label={`Calculate ${prop.name}`}
                      value={calcType}
                      onChange={(e) => onChangeCalculation(prop.id, e.target.value)}
                      className="bg-transparent text-[11px] outline-none cursor-pointer"
                    >
                      <option value="none">{t.database.calcNone}</option>
                      <option value="count">{t.database.calcCount}</option>
                      {isNumeric && (
                        <>
                          <option value="sum">{t.database.calcSum}</option>
                          <option value="avg">{t.database.calcAvg}</option>
                          <option value="min">{t.database.calcMin}</option>
                          <option value="max">{t.database.calcMax}</option>
                        </>
                      )}
                    </select>
                    <span className="font-semibold text-[var(--text)]">
                      {computeTableColumnCalculation(rows, prop, calcType)}
                    </span>
                  </div>
                </td>
              );
            })}
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export function BoardView({
  rows,
  properties,
  visibleProps,
  viewConfig,
  onUpdateProp,
  onOpenSidePeek,
  t,
}) {
  const [draggedRecordId, setDraggedRecordId] = useState(null);
  const propMap = new Map(properties.map((p) => [p.id, p]));
  const groupProp =
    propMap.get(viewConfig.groupBy) ||
    properties.find((p) => p.type === "status" || p.type === "select");

  const groups = groupProp
    ? groupResolvedRows(rows, groupProp.id, propMap)
    : [{ key: "__all__", label: t.database.emptyGroup, rows }];

  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {groups.map((grp) => (
        <div
          key={grp.key}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (draggedRecordId && groupProp) {
              const nextVal = grp.isEmptyGroup
                ? null
                : groupProp.type === "checkbox"
                  ? grp.key === "true"
                  : grp.key;
              onUpdateProp?.(draggedRecordId, groupProp.id, nextVal);
              setDraggedRecordId(null);
            }
          }}
          className="w-[260px] shrink-0 space-y-2"
        >
          <div className="flex items-center justify-between text-xs px-1">
            <span className="inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--surface-muted)] px-2 py-0.5 font-medium text-[var(--text)]">
              {grp.isEmptyGroup ? t.database.emptyGroup : grp.label}
            </span>
            <span className="text-[var(--text-subtle)]">{grp.rows.length}</span>
          </div>

          <div className="space-y-1.5">
            {grp.rows.map((row) => (
              <div
                key={row.record.id}
                draggable
                onDragStart={() => setDraggedRecordId(row.record.id)}
                onClick={() => onOpenSidePeek(row.record.id)}
                className="rounded-[6px] border border-[var(--border)] bg-[var(--surface)] p-2.5 hover:bg-[var(--surface-hover)] transition-colors cursor-pointer space-y-1"
              >
                <div className="font-medium text-[14px] text-[var(--text)]">
                  {row.record.title || t.page.untitled}
                </div>
                <div className="space-y-1">
                  {visibleProps
                    .filter((p) => p.type !== "title" && p.id !== groupProp?.id)
                    .slice(0, 3)
                    .map((p) => {
                      const txt = formatCellText(row.resolved[p.id], p);
                      if (!txt) return null;
                      return (
                        <div key={p.id} className="text-xs text-[var(--text-muted)] truncate">
                          {p.name}: {txt}
                        </div>
                      );
                    })}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function GalleryView({ rows, visibleProps, viewConfig, onOpenSidePeek, t }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {rows.map((row) => {
        const showCover = viewConfig.cardPreview !== "none" && row.record.cover?.url;
        return (
          <div
            key={row.record.id}
            onClick={() => onOpenSidePeek(row.record.id)}
            className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
          >
            <div className="h-28 bg-[var(--surface-muted)] flex items-center justify-center text-2xl">
              {showCover ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={row.record.cover.url}
                  alt=""
                  className="w-full h-full object-cover"
                />
              ) : (
                row.record.icon?.value || "📄"
              )}
            </div>
            <div className="p-3 space-y-1">
              <div className="font-semibold text-sm truncate">
                {row.record.title || t.page.untitled}
              </div>
              {visibleProps
                .filter((p) => p.type !== "title")
                .slice(0, 3)
                .map((p) => {
                  const txt = formatCellText(row.resolved[p.id], p);
                  if (!txt) return null;
                  return (
                    <div key={p.id} className="text-xs text-[var(--text-muted)] truncate">
                      {p.name}: {txt}
                    </div>
                  );
                })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ListView({ rows, visibleProps, onOpenSidePeek, t }) {
  return (
    <div className="border-t border-b border-[var(--border)] bg-[var(--bg)] divide-y divide-[var(--border)]">
      {rows.map((row) => (
        <button
          key={row.record.id}
          type="button"
          onClick={() => onOpenSidePeek(row.record.id)}
          className="w-full flex items-center justify-between gap-3 px-2.5 py-1.5 text-start hover:bg-[var(--surface-hover)] cursor-pointer min-h-[34px] transition-colors"
        >
          <span className="font-medium text-sm truncate">
            {row.record.icon?.value ? `${row.record.icon.value} ` : ""}
            {row.record.title || t.page.untitled}
          </span>
          <div className="flex items-center gap-3 text-xs text-[var(--text-muted)] shrink-0">
            {visibleProps
              .filter((p) => p.type !== "title")
              .slice(0, 3)
              .map((p) => {
                const txt = formatCellText(row.resolved[p.id], p);
                return txt ? <span key={p.id}>{txt}</span> : null;
              })}
          </div>
        </button>
      ))}
    </div>
  );
}

export function CalendarView({ rows, properties, viewConfig, onOpenSidePeek, t }) {
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const dateProp =
    properties.find((p) => p.id === viewConfig.datePropertyId) ||
    properties.find((p) => p.type === "date");

  const year = cursorDate.getFullYear();
  const month = cursorDate.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  function recordsForDay(dayNum) {
    if (!dateProp || !dayNum) return [];
    const targetIso = `${year}-${String(month + 1).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
    return rows.filter((row) => {
      const val = row.resolved[dateProp.id];
      if (!val) return false;
      const start = (typeof val === "object" ? val.start : val)?.slice(0, 10);
      const end = (typeof val === "object" ? val.end : null)?.slice(0, 10) || start;
      return start && targetIso >= start && targetIso <= end;
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          onClick={() => setCursorDate(new Date(year, month - 1, 1))}
          className="rounded-[5px] border border-[var(--border-strong)] px-2.5 py-0.5 hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          ‹
        </button>
        <span className="font-medium text-[14px]">
          {cursorDate.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
        </span>
        <button
          type="button"
          onClick={() => setCursorDate(new Date(year, month + 1, 1))}
          className="rounded-[5px] border border-[var(--border-strong)] px-2.5 py-0.5 hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          ›
        </button>
      </div>

      <div className="grid grid-cols-7 border-t border-s border-[var(--border)] text-xs">
        {cells.map((dayNum, idx) => {
          const items = recordsForDay(dayNum);
          return (
            <div
              key={idx}
              className="min-h-[82px] border-e border-b border-[var(--border)] bg-[var(--bg)] p-1.5 space-y-1"
            >
              {dayNum && (
                <div className="text-[11px] font-medium text-[var(--text-subtle)]">
                  {dayNum}
                </div>
              )}
              {items.map((r) => (
                <button
                  key={r.record.id}
                  type="button"
                  onClick={() => onOpenSidePeek(r.record.id)}
                  className="w-full text-start truncate rounded-[4px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] px-1.5 py-0.5 text-[11px] cursor-pointer"
                >
                  {r.record.title || t.page.untitled}
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TimelineView({
  rows,
  properties,
  viewConfig,
  onChangeScale,
  onOpenSidePeek,
  t,
}) {
  const dateProp =
    properties.find((p) => p.id === viewConfig.datePropertyId) ||
    properties.find((p) => p.type === "date");
  const scale = viewConfig.timelineScale || "week";

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs">
        <span className="text-[var(--text-muted)]">Scale:</span>
        {["day", "week", "month"].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onChangeScale(s)}
            className={`rounded-[5px] px-2.5 py-1 capitalize cursor-pointer transition-colors ${
              scale === s
                ? "bg-[var(--surface-active)] text-[var(--text)] font-medium"
                : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="border-t border-b border-[var(--border)] bg-[var(--bg)] divide-y divide-[var(--border)]">
        {rows.map((row) => {
          const val = dateProp ? row.resolved[dateProp.id] : null;
          const start = typeof val === "object" ? val?.start : val;
          const end = typeof val === "object" ? val?.end : null;
          return (
            <div
              key={row.record.id}
              onClick={() => onOpenSidePeek(row.record.id)}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-2.5 py-2.5 hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
            >
              <span className="text-sm font-medium">
                {row.record.title || t.page.untitled}
              </span>
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <div className="h-2.5 w-32 rounded-full bg-[var(--accent-soft)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--accent)] rounded-full"
                    style={{ width: start ? (end ? "100%" : "45%") : "10%" }}
                  />
                </div>
                <span dir="ltr">{start ? (end ? `${start} → ${end}` : start) : "—"}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
