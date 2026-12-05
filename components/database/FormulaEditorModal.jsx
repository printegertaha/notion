"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { useApp } from "@/components/providers/AppProviders.jsx";
import { evaluateFormula } from "@/lib/database/formula/evaluator.js";

const SAMPLE_FUNCTIONS = [
  'if(cond, "A", "B")',
  'ifs(c1, v1, c2, v2, "default")',
  "empty(val)",
  "contains(str, sub)",
  "replaceAll(str, pat, rep)",
  "round(num, 2)",
  'dateBetween(now(), prop("Date"), "days")',
  'formatDate(now(), "YYYY-MM-DD")',
  "map(list, current)",
  "filter(list, !empty(current))",
  'let(x, 10, x * 2)',
];

export default function FormulaEditorModal({
  prop,
  properties,
  sampleRecord,
  onSave,
  onClose,
}) {
  const { t } = useApp();
  const [expr, setExpr] = useState(prop?.config?.expression || "");

  const byName = new Map(properties.map((p) => [p.name, p.id]));
  const preview = evaluateFormula(expr, {
    recordId: sampleRecord?.record?.id || "",
    resolveProp: (name) => {
      const pid = byName.get(name);
      return pid ? sampleRecord?.resolved?.[pid] : undefined;
    },
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[560px] rounded-[10px] bg-[var(--surface)] p-5 shadow-[var(--shadow-popover)] space-y-4 text-[var(--text)]"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-[15px]">
            {t.database.formulaEditor.title}: {prop.name}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="h-7 w-7 flex items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div>
          <label className="block text-xs text-[var(--text-muted)] mb-1">
            {t.database.formulaEditor.expression}
          </label>
          <textarea
            dir="ltr"
            rows={4}
            value={expr}
            onChange={(e) => setExpr(e.target.value)}
            placeholder='if(prop("Status") == "complete", "Done", "Open")'
            className="w-full rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg)] p-3 font-mono text-[13px] outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
          <div className="font-medium text-[var(--text-muted)] mb-1">
            {t.database.formulaEditor.preview}
          </div>
          {preview.ok ? (
            <div className="font-mono text-emerald-600 dark:text-emerald-400">
              {typeof preview.value === "object"
                ? JSON.stringify(preview.value)
                : String(preview.value)}
            </div>
          ) : (
            <div className="text-[var(--danger)]">
              {preview.error} ({t.database.formulaEditor.errorAt}: {preview.position})
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[var(--text-subtle)]">
            {t.database.formulaEditor.availableProps}
          </div>
          <div className="flex flex-wrap gap-1">
            {properties
              .filter((p) => p.id !== prop.id)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setExpr((prev) => `${prev}prop("${p.name}")`)}
                  className="rounded-[5px] border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  {p.name}
                </button>
              ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[var(--text-subtle)]">
            {t.database.formulaEditor.functions}
          </div>
          <div className="flex flex-wrap gap-1">
            {SAMPLE_FUNCTIONS.map((fn) => (
              <button
                key={fn}
                type="button"
                dir="ltr"
                onClick={() => setExpr((prev) => `${prev}${fn}`)}
                className="rounded-[5px] border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-[11px] font-mono hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                {fn.split("(")[0]}()
              </button>
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="h-[34px] rounded-[6px] border border-[var(--border-strong)] px-3.5 text-[13px] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            onClick={() => onSave(expr)}
            className="h-[34px] rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-3.5 text-[13px] font-medium text-white cursor-pointer"
          >
            {t.common.save}
          </button>
        </div>
      </div>
    </div>
  );
}
