import { FORMULA_LIMITS, FormulaError } from "@/lib/database/formula/safety.js";

export function tokenizeFormula(source) {
  if (typeof source !== "string") {
    throw new FormulaError("Formula must be a string", 0);
  }
  if (source.length > FORMULA_LIMITS.MAX_EXPR_LENGTH) {
    throw new FormulaError("Formula exceeds maximum expression length", 0);
  }

  const tokens = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    const start = i;

    // Two-character operators
    const two = source.slice(i, i + 2);
    if (["==", "!=", ">=", "<=", "&&", "||"].includes(two)) {
      tokens.push({ type: "op", value: two, pos: start });
      i += 2;
      continue;
    }

    // Single-character punctuation & operators
    if ("+-*/%^><!?():,.[]".includes(ch)) {
      tokens.push({
        type: "()[]{},.:?".includes(ch) ? "punct" : "op",
        value: ch,
        pos: start,
      });
      i++;
      continue;
    }

    // Strings ("..." or '...')
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = "";
      let closed = false;
      while (i < len) {
        const c = source[i];
        if (c === "\\") {
          i++;
          if (i >= len) break;
          const esc = source[i];
          if (esc === "n") str += "\n";
          else if (esc === "t") str += "\t";
          else str += esc;
          i++;
          continue;
        }
        if (c === quote) {
          closed = true;
          i++;
          break;
        }
        str += c;
        i++;
      }
      if (!closed) {
        throw new FormulaError("Unterminated string literal", start);
      }
      tokens.push({ type: "string", value: str, pos: start });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let numStr = "";
      let hasDot = false;
      while (i < len && (/[0-9]/.test(source[i]) || (!hasDot && source[i] === "."))) {
        if (source[i] === ".") hasDot = true;
        numStr += source[i];
        i++;
      }
      const num = Number(numStr);
      if (Number.isNaN(num)) {
        throw new FormulaError(`Invalid number '${numStr}'`, start);
      }
      tokens.push({ type: "number", value: num, pos: start });
      continue;
    }

    // Identifiers & keywords
    if (/[a-zA-Z_$]/.test(ch)) {
      let ident = "";
      while (i < len && /[a-zA-Z0-9_$]/.test(source[i])) {
        ident += source[i];
        i++;
      }
      if (ident === "true" || ident === "false") {
        tokens.push({ type: "boolean", value: ident === "true", pos: start });
      } else if (ident === "and" || ident === "or" || ident === "not") {
        tokens.push({ type: "op", value: ident, pos: start });
      } else {
        tokens.push({ type: "ident", value: ident, pos: start });
      }
      continue;
    }

    throw new FormulaError(`Unexpected character '${ch}'`, start);
  }

  tokens.push({ type: "eof", value: "", pos: len });
  return tokens;
}
