import { evaluateFormula } from "@/lib/database/formula/evaluator.js";
import { normalizeSearchText } from "@/lib/search/normalize.js";

export const DATABASE_PROPERTY_TYPES = [
  "title",
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "formula",
  "relation",
  "rollup",
  "files",
  "checkbox",
  "url",
  "email",
  "phone",
  "created_time",
  "created_by",
  "last_edited_time",
  "last_edited_by",
  "unique_id",
  "button",
];

export const ROLLUP_AGGREGATIONS = [
  "show_original",
  "show_unique",
  "count_all",
  "count_values",
  "count_unique",
  "count_empty",
  "count_not_empty",
  "percent_empty",
  "percent_not_empty",
  "sum",
  "average",
];

export function isNumericRollupAgg(agg) {
  return agg === "sum" || agg === "average";
}

export function isLossyPropertyConversion(fromType, toType) {
  if (fromType === toType) return false;
  if (fromType === "text" && ["url", "email", "phone", "select"].includes(toType)) {
    return false;
  }
  if (["url", "email", "phone", "select", "number"].includes(fromType) && toType === "text") {
    return false;
  }
  return true;
}

export function convertPropertyValue(value, fromType, toType) {
  if (fromType === toType) return value;
  if (value === null || value === undefined || value === "") return null;
  if (toType === "text") {
    return Array.isArray(value) ? value.join(", ") : String(value);
  }
  if (toType === "number") {
    const n = Number(value);
    return Number.isNaN(n) ? null : n;
  }
  if (toType === "checkbox") {
    return Boolean(value && value !== "false" && value !== "0");
  }
  if (toType === "multi_select") {
    if (Array.isArray(value)) return value;
    return String(value)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (toType === "select") {
    return Array.isArray(value) ? value[0] || null : String(value);
  }
  return value;
}

export function computeRollupValue(values, aggregation) {
  const arr = Array.isArray(values) ? values : [];
  const nonEmpty = arr.filter(
    (v) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0),
  );
  const emptyCount = arr.length - nonEmpty.length;

  switch (aggregation) {
    case "show_original":
      return arr;
    case "show_unique":
      return [...new Set(nonEmpty.map((v) => (typeof v === "object" ? JSON.stringify(v) : v)))];
    case "count_all":
      return arr.length;
    case "count_values":
      return nonEmpty.length;
    case "count_unique":
      return new Set(nonEmpty.map((v) => JSON.stringify(v))).size;
    case "count_empty":
      return emptyCount;
    case "count_not_empty":
      return nonEmpty.length;
    case "percent_empty":
      return arr.length ? Math.round((emptyCount / arr.length) * 100) : 0;
    case "percent_not_empty":
      return arr.length ? Math.round((nonEmpty.length / arr.length) * 100) : 0;
    case "sum":
      return nonEmpty.reduce((acc, v) => acc + (Number(v) || 0), 0);
    case "average": {
      const nums = nonEmpty.map((v) => Number(v)).filter((n) => !Number.isNaN(n));
      return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
    }
    default:
      return nonEmpty.length;
  }
}

export function resolveRecordValues({
  record,
  properties,
  allPagesById,
  allRelations,
  allPropertiesById,
  currentUser,
}) {
  const rawProps = record.propertiesJson || {};
  const resolved = {};

  const safeUser = currentUser
    ? {
        id: currentUser.id,
        name: currentUser.name || "",
        email: currentUser.hasRealEmail ? currentUser.email || "" : "",
        hasRealEmail: Boolean(currentUser.hasRealEmail),
      }
    : { id: "", name: "", email: "", hasRealEmail: false };

  // First pass: direct, system, relation
  for (const prop of properties) {
    if (prop.type === "title") {
      resolved[prop.id] = record.title || "";
    } else if (prop.type === "created_time") {
      resolved[prop.id] = record.createdAt;
    } else if (prop.type === "last_edited_time") {
      resolved[prop.id] = record.updatedAt;
    } else if (prop.type === "created_by" || prop.type === "last_edited_by") {
      resolved[prop.id] = safeUser;
    } else if (prop.type === "unique_id") {
      const prefix = prop.config?.prefix || "ID";
      resolved[prop.id] = record.uniqueSeq != null ? `${prefix}-${record.uniqueSeq}` : "";
    } else if (prop.type === "relation") {
      const rels = allRelations.filter(
        (r) =>
          r.relationPropertyId === prop.id &&
          r.sourcePageId === record.id &&
          allPagesById.get(r.targetPageId) &&
          !allPagesById.get(r.targetPageId).deletedAt,
      );
      resolved[prop.id] = rels.map((r) => r.targetPageId);
    } else if (prop.type !== "rollup" && prop.type !== "formula") {
      resolved[prop.id] = rawProps[prop.id] ?? null;
    }
  }

  // Second pass: rollups
  for (const prop of properties) {
    if (prop.type !== "rollup") continue;
    const relPropId = prop.config?.relationPropertyId;
    const targetPropId = prop.config?.targetPropertyId;
    const agg = prop.config?.aggregation || "count_all";
    const targetIds = Array.isArray(resolved[relPropId]) ? resolved[relPropId] : [];
    const targetProp = allPropertiesById.get(targetPropId);

    const collected = targetIds.map((tid) => {
      const targetPage = allPagesById.get(tid);
      if (!targetPage) return null;
      if (targetProp?.type === "title") return targetPage.title || "";
      if (targetProp?.type === "created_time") return targetPage.createdAt;
      if (targetProp?.type === "last_edited_time") return targetPage.updatedAt;
      return targetPage.propertiesJson?.[targetPropId] ?? null;
    });

    resolved[prop.id] = computeRollupValue(collected, agg);
  }

  // Third pass: formulas (with safe AST evaluator)
  for (const prop of properties) {
    if (prop.type !== "formula") continue;
    const expr = prop.config?.expression || "";
    const byName = new Map(properties.map((p) => [p.name, p.id]));
    const evalRes = evaluateFormula(expr, {
      recordId: record.id,
      resolveProp: (name) => {
        const pid = byName.get(name);
        return pid ? resolved[pid] : undefined;
      },
    });
    resolved[prop.id] = evalRes.ok
      ? evalRes.value
      : { __formulaError: evalRes.error, position: evalRes.position };
  }

  return resolved;
}

export function formatCellText(val, prop) {
  if (val === null || val === undefined) return "";
  if (typeof val === "object" && val.__formulaError) {
    return `⚠ ${val.__formulaError}`;
  }
  if (prop?.type === "checkbox") return val ? "✓" : "";
  if (prop?.type === "date" && typeof val === "object") {
    return val.end ? `${val.start || ""} → ${val.end}` : val.start || "";
  }
  if (prop?.type === "created_by" || prop?.type === "last_edited_by") {
    return val?.name || "";
  }
  if (prop?.type === "number" && val !== "") {
    const num = Number(val);
    if (Number.isNaN(num)) return String(val);
    const decimals = Number(prop.config?.decimals ?? 0);
    const formatted = num.toFixed(decimals);
    if (prop.config?.format === "currency") return `${prop.config?.currency || "$"}${formatted}`;
    if (prop.config?.format === "percent") return `${formatted}%`;
    return formatted;
  }
  if (Array.isArray(val)) return val.join(", ");
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val);
}

function isValueEmpty(v) {
  if (v === null || v === undefined || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object" && "start" in v) return !v.start;
  return false;
}

function evaluateRule(resolvedValues, rule, propMap) {
  const val = resolvedValues[rule.propertyId];
  const prop = propMap.get(rule.propertyId);
  const op = rule.op || "equals";
  const target = rule.value;

  if (op === "is_empty") return isValueEmpty(val);
  if (op === "is_not_empty") return !isValueEmpty(val);
  if (op === "checkbox_true") return Boolean(val);
  if (op === "checkbox_false") return !val;

  if (op === "includes") {
    return Array.isArray(val) ? val.includes(target) : String(val ?? "").includes(String(target ?? ""));
  }
  if (op === "does_not_include") {
    return Array.isArray(val) ? !val.includes(target) : !String(val ?? "").includes(String(target ?? ""));
  }

  if (prop?.type === "number" || typeof val === "number") {
    const a = Number(val);
    const b = Number(target);
    if (op === "equals") return a === b;
    if (op === "not_equals") return a !== b;
    if (op === "greater") return a > b;
    if (op === "less") return a < b;
  }

  if (prop?.type === "date") {
    const dStr = typeof val === "object" ? val?.start : val;
    const a = dStr ? new Date(dStr).getTime() : NaN;
    const b = target ? new Date(target).getTime() : NaN;
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    if (op === "date_on") return String(dStr).slice(0, 10) === String(target).slice(0, 10);
    if (op === "date_before") return a < b;
    if (op === "date_after") return a > b;
    if (op === "date_within" && rule.valueEnd) {
      const endMs = new Date(rule.valueEnd).getTime();
      return a >= b && a <= endMs;
    }
  }

  const sVal = normalizeSearchText(formatCellText(val, prop));
  const sTarget = normalizeSearchText(String(target ?? ""));
  if (op === "equals") return sVal === sTarget;
  if (op === "not_equals") return sVal !== sTarget;
  if (op === "contains") return sVal.includes(sTarget);
  if (op === "not_contains") return !sVal.includes(sTarget);
  return true;
}

export function evaluateFilterGroup(resolvedValues, group, propMap) {
  if (!group || !Array.isArray(group.rules) || group.rules.length === 0) {
    return true;
  }
  const operator = group.operator === "or" ? "or" : "and";
  const results = group.rules.map((item) =>
    item.rules
      ? evaluateFilterGroup(resolvedValues, item, propMap)
      : evaluateRule(resolvedValues, item, propMap),
  );
  return operator === "or" ? results.some(Boolean) : results.every(Boolean);
}

export function sortResolvedRows(rows, sorts = [], propMap) {
  if (!Array.isArray(sorts) || sorts.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const rule of sorts) {
      const prop = propMap.get(rule.propertyId);
      const va = a.resolved[rule.propertyId];
      const vb = b.resolved[rule.propertyId];
      const dir = rule.direction === "desc" ? -1 : 1;

      if (prop?.type === "number" || (typeof va === "number" && typeof vb === "number")) {
        const na = Number(va ?? 0);
        const nb = Number(vb ?? 0);
        if (na !== nb) return (na - nb) * dir;
      } else if (prop?.type === "checkbox") {
        const ba = Boolean(va) ? 1 : 0;
        const bb = Boolean(vb) ? 1 : 0;
        if (ba !== bb) return (ba - bb) * dir;
      } else {
        const sa = formatCellText(va, prop);
        const sb = formatCellText(vb, prop);
        const cmp = sa.localeCompare(sb);
        if (cmp !== 0) return cmp * dir;
      }
    }
    return 0;
  });
}

export function groupResolvedRows(rows, groupByPropId, propMap) {
  if (!groupByPropId) return [{ key: "__all__", label: "", rows }];
  const prop = propMap.get(groupByPropId);
  const groups = new Map();

  if (prop?.type === "select" || prop?.type === "status") {
    for (const opt of prop.config?.options || []) {
      groups.set(opt.id, { key: opt.id, label: opt.name, color: opt.color, rows: [] });
    }
  } else if (prop?.type === "checkbox") {
    groups.set("true", { key: "true", label: "✓", rows: [] });
    groups.set("false", { key: "false", label: "☐", rows: [] });
  }

  groups.set("__empty__", { key: "__empty__", label: "", isEmptyGroup: true, rows: [] });

  for (const row of rows) {
    const val = row.resolved[groupByPropId];
    if (prop?.type === "checkbox") {
      groups.get(val ? "true" : "false").rows.push(row);
    } else if (val === null || val === undefined || val === "") {
      groups.get("__empty__").rows.push(row);
    } else {
      const key = String(val);
      if (!groups.has(key)) {
        groups.set(key, { key, label: key, rows: [] });
      }
      groups.get(key).rows.push(row);
    }
  }

  return [...groups.values()];
}

export function computeTableColumnCalculation(rows, prop, calcType) {
  if (!calcType || calcType === "none") return "";
  if (calcType === "count") return rows.length;
  const nums = rows
    .map((r) => Number(r.resolved[prop.id]))
    .filter((n) => !Number.isNaN(n) && rIsFinite(n));

  if (nums.length === 0) return "—";
  if (calcType === "sum") return nums.reduce((a, b) => a + b, 0);
  if (calcType === "avg") return (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2);
  if (calcType === "min") return Math.min(...nums);
  if (calcType === "max") return Math.max(...nums);
  return "";
}

function rIsFinite(n) {
  return Number.isFinite(n);
}

/**
 * Database Search: searches Record Titles and Property values ONLY.
 * Deliberately excludes Record Body content (Section 11.B).
 */
export function searchDatabaseRecords(rows, properties, query) {
  const normQ = normalizeSearchText(query || "");
  if (!normQ) return rows;

  return rows.filter((row) => {
    if (normalizeSearchText(row.record.title || "").includes(normQ)) {
      return true;
    }
    for (const prop of properties) {
      const text = formatCellText(row.resolved[prop.id], prop);
      if (normalizeSearchText(text).includes(normQ)) {
        return true;
      }
    }
    return false;
  });
}
