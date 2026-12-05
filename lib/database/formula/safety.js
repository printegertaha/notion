export const FORMULA_LIMITS = {
  MAX_EXPR_LENGTH: 4000,
  MAX_AST_NODES: 500,
  MAX_DEPTH: 30,
  MAX_ITERATIONS: 10000,
  MAX_STRING_LENGTH: 50000,
  MAX_REGEX_LENGTH: 200,
};

export class FormulaError extends Error {
  constructor(message, position = 0) {
    super(message);
    this.name = "FormulaError";
    this.position = position;
  }
}

/**
 * Validates regex patterns against common catastrophic backtracking (ReDoS) constructs
 * such as nested quantifiers like `(a+)+` or `(.*)*`.
 */
export function compileSafeRegex(pattern, flags = "") {
  if (typeof pattern !== "string") {
    throw new FormulaError("Regex pattern must be a string");
  }
  if (pattern.length > FORMULA_LIMITS.MAX_REGEX_LENGTH) {
    throw new FormulaError("Regex pattern exceeds maximum length");
  }
  // Reject nested quantifiers / ambiguous repetition groups
  if (/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/.test(pattern)) {
    throw new FormulaError("Unsafe nested quantifier in regex");
  }
  if (/([+*?])\1{1,}/.test(pattern.replace(/\?\?/g, ""))) {
    throw new FormulaError("Unsafe repeated quantifier in regex");
  }
  try {
    return new RegExp(pattern, flags);
  } catch (err) {
    throw new FormulaError(`Invalid regex: ${err.message}`);
  }
}

export function clampString(str) {
  const s = String(str ?? "");
  if (s.length > FORMULA_LIMITS.MAX_STRING_LENGTH) {
    throw new FormulaError("String output exceeds maximum allowed length");
  }
  return s;
}
