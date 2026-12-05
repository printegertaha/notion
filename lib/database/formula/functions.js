import {
  clampString,
  compileSafeRegex,
  FORMULA_LIMITS,
  FormulaError,
} from "@/lib/database/formula/safety.js";

export function isEmptyVal(v) {
  if (v === null || v === undefined || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

export function toDateObj(v) {
  if (v instanceof Date) return v;
  if (v && typeof v === "object" && v.start) return new Date(v.start);
  if (typeof v === "number") return new Date(v);
  if (typeof v === "string" && v.trim()) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function addUnit(date, amount, unit) {
  const d = new Date(date.getTime());
  const n = Number(amount || 0);
  switch (unit) {
    case "years":
    case "year":
      d.setFullYear(d.getFullYear() + n);
      break;
    case "quarters":
    case "quarter":
      d.setMonth(d.getMonth() + n * 3);
      break;
    case "months":
    case "month":
      d.setMonth(d.getMonth() + n);
      break;
    case "weeks":
    case "week":
      d.setDate(d.getDate() + n * 7);
      break;
    case "days":
    case "day":
      d.setDate(d.getDate() + n);
      break;
    case "hours":
    case "hour":
      d.setHours(d.getHours() + n);
      break;
    case "minutes":
    case "minute":
      d.setMinutes(d.getMinutes() + n);
      break;
    default:
      d.setDate(d.getDate() + n);
  }
  return d;
}

function formatDateStr(d, fmt = "YYYY-MM-DD") {
  if (!d) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return String(fmt)
    .replace(/YYYY/g, String(d.getFullYear()))
    .replace(/MM/g, pad(d.getMonth() + 1))
    .replace(/DD/g, pad(d.getDate()))
    .replace(/HH/g, pad(d.getHours()))
    .replace(/mm/g, pad(d.getMinutes()))
    .replace(/ss/g, pad(d.getSeconds()));
}

export function createBuiltinFunctions(evalNode, ctx) {
  let iterations = 0;
  const checkIter = () => {
    iterations++;
    if (iterations > FORMULA_LIMITS.MAX_ITERATIONS) {
      throw new FormulaError("Formula iteration limit exceeded");
    }
  };

  const fns = {
    prop: (name) => {
      const key = String(name ?? "");
      return ctx.resolveProp(key);
    },
    empty: (v) => isEmptyVal(v),
    equal: (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b),
    unequal: (a, b) => !(a === b || JSON.stringify(a) === JSON.stringify(b)),

    // Text
    length: (v) => (Array.isArray(v) ? v.length : String(v ?? "").length),
    substring: (s, start, end) =>
      String(s ?? "").slice(Number(start || 0), end === undefined ? undefined : Number(end)),
    contains: (s, sub) =>
      Array.isArray(s) ? s.includes(sub) : String(s ?? "").includes(String(sub ?? "")),
    test: (s, pattern) => compileSafeRegex(String(pattern ?? "")).test(String(s ?? "")),
    match: (s, pattern) => {
      const m = String(s ?? "").match(compileSafeRegex(String(pattern ?? ""), "g"));
      return m || [];
    },
    replace: (s, pattern, rep) =>
      clampString(String(s ?? "").replace(compileSafeRegex(String(pattern ?? "")), String(rep ?? ""))),
    replaceAll: (s, pattern, rep) =>
      clampString(String(s ?? "").replace(compileSafeRegex(String(pattern ?? ""), "g"), String(rep ?? ""))),
    lower: (s) => String(s ?? "").toLowerCase(),
    upper: (s) => String(s ?? "").toUpperCase(),
    repeat: (s, count) => {
      const c = Math.max(0, Math.min(1000, Math.floor(Number(count || 0))));
      return clampString(String(s ?? "").repeat(c));
    },
    link: (label, url) => ({ label: String(label ?? ""), url: String(url ?? "") }),
    style: (val) => val,
    unstyle: (val) => (typeof val === "object" && val?.label ? val.label : String(val ?? "")),
    format: (v) => {
      if (v instanceof Date) return v.toISOString();
      if (Array.isArray(v)) return v.map((x) => fns.format(x)).join(", ");
      return clampString(v ?? "");
    },
    trim: (s) => String(s ?? "").trim(),

    // Math
    add: (a, b) => (typeof a === "string" || typeof b === "string" ? clampString(`${a ?? ""}${b ?? ""}`) : Number(a || 0) + Number(b || 0)),
    subtract: (a, b) => Number(a || 0) - Number(b || 0),
    multiply: (a, b) => Number(a || 0) * Number(b || 0),
    divide: (a, b) => {
      const den = Number(b || 0);
      if (den === 0) throw new FormulaError("Division by zero");
      return Number(a || 0) / den;
    },
    mod: (a, b) => {
      const den = Number(b || 0);
      if (den === 0) throw new FormulaError("Modulo by zero");
      return Number(a || 0) % den;
    },
    pow: (a, b) => Math.pow(Number(a || 0), Number(b || 0)),
    min: (...args) => Math.min(...args.flat().map(Number)),
    max: (...args) => Math.max(...args.flat().map(Number)),
    sum: (...args) => args.flat().reduce((acc, v) => acc + Number(v || 0), 0),
    mean: (...args) => {
      const nums = args.flat().map(Number).filter((n) => !Number.isNaN(n));
      return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
    },
    median: (...args) => {
      const nums = args.flat().map(Number).filter((n) => !Number.isNaN(n)).sort((a, b) => a - b);
      if (!nums.length) return 0;
      const mid = Math.floor(nums.length / 2);
      return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
    },
    abs: (n) => Math.abs(Number(n || 0)),
    round: (n, places = 0) => {
      const factor = Math.pow(10, Number(places || 0));
      return Math.round(Number(n || 0) * factor) / factor;
    },
    ceil: (n) => Math.ceil(Number(n || 0)),
    floor: (n) => Math.floor(Number(n || 0)),
    sqrt: (n) => Math.sqrt(Number(n || 0)),
    cbrt: (n) => Math.cbrt(Number(n || 0)),
    exp: (n) => Math.exp(Number(n || 0)),
    ln: (n) => Math.log(Number(n || 0)),
    log10: (n) => Math.log10(Number(n || 0)),
    log2: (n) => Math.log2(Number(n || 0)),
    sign: (n) => Math.sign(Number(n || 0)),
    pi: () => Math.PI,
    e: () => Math.E,
    toNumber: (v) => {
      if (typeof v === "boolean") return v ? 1 : 0;
      const n = Number(v);
      return Number.isNaN(n) ? 0 : n;
    },
    formatNumber: (n, digits = 2) => Number(n || 0).toFixed(Math.max(0, Math.min(10, Number(digits)))),

    // Date / Time
    now: () => new Date(),
    today: () => {
      const d = new Date();
      return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    },
    minute: (v) => toDateObj(v)?.getMinutes() ?? 0,
    hour: (v) => toDateObj(v)?.getHours() ?? 0,
    day: (v) => toDateObj(v)?.getDay() ?? 0,
    date: (v) => toDateObj(v)?.getDate() ?? 0,
    week: (v) => {
      const d = toDateObj(v);
      if (!d) return 0;
      const start = new Date(d.getFullYear(), 0, 1);
      return Math.ceil(((d - start) / 86400000 + start.getDay() + 1) / 7);
    },
    month: (v) => (toDateObj(v) ? toDateObj(v).getMonth() + 1 : 0),
    year: (v) => toDateObj(v)?.getFullYear() ?? 0,
    dateAdd: (v, amt, unit) => {
      const d = toDateObj(v);
      return d ? addUnit(d, Number(amt || 0), unit) : null;
    },
    dateSubtract: (v, amt, unit) => {
      const d = toDateObj(v);
      return d ? addUnit(d, -Number(amt || 0), unit) : null;
    },
    dateBetween: (v1, v2, unit = "days") => {
      const d1 = toDateObj(v1);
      const d2 = toDateObj(v2);
      if (!d1 || !d2) return 0;
      const diffMs = d1.getTime() - d2.getTime();
      if (unit === "minutes") return Math.trunc(diffMs / 60000);
      if (unit === "hours") return Math.trunc(diffMs / 3600000);
      if (unit === "weeks") return Math.trunc(diffMs / (86400000 * 7));
      if (unit === "months") return (d1.getFullYear() - d2.getFullYear()) * 12 + (d1.getMonth() - d2.getMonth());
      if (unit === "years") return d1.getFullYear() - d2.getFullYear();
      return Math.trunc(diffMs / 86400000);
    },
    dateRange: (v1, v2) => ({ start: toDateObj(v1)?.toISOString() || null, end: toDateObj(v2)?.toISOString() || null }),
    dateStart: (v) => (v && typeof v === "object" && v.start ? new Date(v.start) : toDateObj(v)),
    dateEnd: (v) => (v && typeof v === "object" && v.end ? new Date(v.end) : toDateObj(v)),
    timestamp: (v) => toDateObj(v)?.getTime() ?? 0,
    fromTimestamp: (ms) => new Date(Number(ms || 0)),
    formatDate: (v, fmt) => formatDateStr(toDateObj(v), fmt),
    parseDate: (s) => toDateObj(s),

    // Lists
    at: (arr, idx) => (Array.isArray(arr) ? arr.at(Number(idx || 0)) : undefined),
    first: (arr) => (Array.isArray(arr) ? arr[0] : undefined),
    last: (arr) => (Array.isArray(arr) ? arr[arr.length - 1] : undefined),
    slice: (arr, s, e) => (Array.isArray(arr) ? arr.slice(Number(s || 0), e === undefined ? undefined : Number(e)) : []),
    concat: (...arrays) => [].concat(...arrays.map((a) => (Array.isArray(a) ? a : [a]))),
    sort: (arr) => (Array.isArray(arr) ? [...arr].sort() : []),
    reverse: (arr) => (Array.isArray(arr) ? [...arr].reverse() : []),
    join: (arr, sep = ", ") => (Array.isArray(arr) ? clampString(arr.join(String(sep))) : String(arr ?? "")),
    split: (s, sep = "") => String(s ?? "").split(String(sep)),
    unique: (arr) => (Array.isArray(arr) ? [...new Set(arr)] : []),
    includes: (arr, item) => (Array.isArray(arr) ? arr.includes(item) : String(arr ?? "").includes(String(item ?? ""))),
    flat: (arr) => (Array.isArray(arr) ? arr.flat() : []),
    id: () => ctx.recordId || "",
    // User object helpers (Argon #3: NEVER expose synthetic .invalid email when !hasRealEmail)
    name: (u) => (u && typeof u === "object" ? u.name || "" : ""),
    email: (u) => (u && typeof u === "object" && u.hasRealEmail ? u.email || "" : ""),
  };

  // Lazy / higher-order functions that receive raw AST nodes
  const specialFns = {
    if: (args, scope) => {
      if (args.length < 3) throw new FormulaError("if() requires 3 arguments");
      return evalNode(args[0], scope)
        ? evalNode(args[1], scope)
        : evalNode(args[2], scope);
    },
    ifs: (args, scope) => {
      for (let i = 0; i < args.length - 1; i += 2) {
        if (evalNode(args[i], scope)) return evalNode(args[i + 1], scope);
      }
      if (args.length % 2 === 1) return evalNode(args[args.length - 1], scope);
      return null;
    },
    let: (args, scope) => {
      if (args.length < 3 || args[0].type !== "ident") {
        throw new FormulaError("let(name, value, expr) syntax error");
      }
      const val = evalNode(args[1], scope);
      return evalNode(args[2], { ...scope, [args[0].name]: val });
    },
    lets: (args, scope) => {
      if (args.length < 3 || args.length % 2 === 0) {
        throw new FormulaError("lets(k1, v1, ..., expr) syntax error");
      }
      const nextScope = { ...scope };
      for (let i = 0; i < args.length - 1; i += 2) {
        if (args[i].type !== "ident") throw new FormulaError("Expected variable identifier in lets()");
        nextScope[args[i].name] = evalNode(args[i + 1], nextScope);
      }
      return evalNode(args[args.length - 1], nextScope);
    },
    map: (args, scope) => {
      const arr = evalNode(args[0], scope);
      if (!Array.isArray(arr)) return [];
      return arr.map((item, idx) => {
        checkIter();
        return evalNode(args[1], { ...scope, current: item, index: idx });
      });
    },
    filter: (args, scope) => {
      const arr = evalNode(args[0], scope);
      if (!Array.isArray(arr)) return [];
      return arr.filter((item, idx) => {
        checkIter();
        return Boolean(evalNode(args[1], { ...scope, current: item, index: idx }));
      });
    },
    find: (args, scope) => {
      const arr = evalNode(args[0], scope);
      if (!Array.isArray(arr)) return undefined;
      return arr.find((item, idx) => {
        checkIter();
        return Boolean(evalNode(args[1], { ...scope, current: item, index: idx }));
      });
    },
    findIndex: (args, scope) => {
      const arr = evalNode(args[0], scope);
      if (!Array.isArray(arr)) return -1;
      return arr.findIndex((item, idx) => {
        checkIter();
        return Boolean(evalNode(args[1], { ...scope, current: item, index: idx }));
      });
    },
    some: (args, scope) => {
      const arr = evalNode(args[0], scope);
      if (!Array.isArray(arr)) return false;
      return arr.some((item, idx) => {
        checkIter();
        return Boolean(evalNode(args[1], { ...scope, current: item, index: idx }));
      });
    },
    every: (args, scope) => {
      const arr = evalNode(args[0], scope);
      if (!Array.isArray(arr)) return false;
      return arr.every((item, idx) => {
        checkIter();
        return Boolean(evalNode(args[1], { ...scope, current: item, index: idx }));
      });
    },
  };

  return { fns, specialFns };
}
