import { tokenizeFormula } from "@/lib/database/formula/lexer.js";
import { FORMULA_LIMITS, FormulaError } from "@/lib/database/formula/safety.js";

export function parseFormula(source) {
  const tokens = tokenizeFormula(source);
  let cursor = 0;
  let nodeCount = 0;

  function makeNode(node) {
    nodeCount++;
    if (nodeCount > FORMULA_LIMITS.MAX_AST_NODES) {
      throw new FormulaError("Formula exceeds maximum complexity", node.pos || 0);
    }
    return node;
  }

  function peek() {
    return tokens[cursor] || { type: "eof", value: "", pos: 0 };
  }

  function consume(expectedVal) {
    const tok = peek();
    if (expectedVal && tok.value !== expectedVal) {
      throw new FormulaError(`Expected '${expectedVal}'`, tok.pos);
    }
    cursor++;
    return tok;
  }

  function parseExpression(depth = 0) {
    if (depth > FORMULA_LIMITS.MAX_DEPTH) {
      throw new FormulaError("Formula nesting exceeds maximum depth", peek().pos);
    }
    return parseTernary(depth);
  }

  function parseTernary(depth) {
    const cond = parseOr(depth);
    if (peek().value === "?") {
      const qTok = consume("?");
      const cons = parseExpression(depth + 1);
      consume(":");
      const alt = parseExpression(depth + 1);
      return makeNode({ type: "ternary", cond, cons, alt, pos: qTok.pos });
    }
    return cond;
  }

  function parseOr(depth) {
    let left = parseAnd(depth);
    while (peek().value === "||" || peek().value === "or") {
      const op = consume();
      const right = parseAnd(depth);
      left = makeNode({ type: "binary", op: "or", left, right, pos: op.pos });
    }
    return left;
  }

  function parseAnd(depth) {
    let left = parseEquality(depth);
    while (peek().value === "&&" || peek().value === "and") {
      const op = consume();
      const right = parseEquality(depth);
      left = makeNode({ type: "binary", op: "and", left, right, pos: op.pos });
    }
    return left;
  }

  function parseEquality(depth) {
    let left = parseComparison(depth);
    while (peek().value === "==" || peek().value === "!=") {
      const op = consume();
      const right = parseComparison(depth);
      left = makeNode({ type: "binary", op: op.value, left, right, pos: op.pos });
    }
    return left;
  }

  function parseComparison(depth) {
    let left = parseAdditive(depth);
    while ([">", ">=", "<", "<="].includes(peek().value)) {
      const op = consume();
      const right = parseAdditive(depth);
      left = makeNode({ type: "binary", op: op.value, left, right, pos: op.pos });
    }
    return left;
  }

  function parseAdditive(depth) {
    let left = parseMultiplicative(depth);
    while (peek().value === "+" || peek().value === "-") {
      const op = consume();
      const right = parseMultiplicative(depth);
      left = makeNode({ type: "binary", op: op.value, left, right, pos: op.pos });
    }
    return left;
  }

  function parseMultiplicative(depth) {
    let left = parsePower(depth);
    while (["*", "/", "%"].includes(peek().value)) {
      const op = consume();
      const right = parsePower(depth);
      left = makeNode({ type: "binary", op: op.value, left, right, pos: op.pos });
    }
    return left;
  }

  function parsePower(depth) {
    let left = parseUnary(depth);
    if (peek().value === "^") {
      const op = consume("^");
      const right = parsePower(depth + 1);
      return makeNode({ type: "binary", op: "^", left, right, pos: op.pos });
    }
    return left;
  }

  function parseUnary(depth) {
    if (["!", "not", "-", "+"].includes(peek().value)) {
      const op = consume();
      const arg = parseUnary(depth + 1);
      return makeNode({
        type: "unary",
        op: op.value === "not" ? "!" : op.value,
        arg,
        pos: op.pos,
      });
    }
    return parsePostfix(depth);
  }

  function parsePostfix(depth) {
    let expr = parsePrimary(depth);
    while (peek().value === ".") {
      const dot = consume(".");
      const member = consume();
      if (member.type !== "ident") {
        throw new FormulaError("Expected method or property name after '.'", member.pos);
      }
      if (peek().value === "(") {
        consume("(");
        const args = [];
        if (peek().value !== ")") {
          args.push(parseExpression(depth + 1));
          while (peek().value === ",") {
            consume(",");
            args.push(parseExpression(depth + 1));
          }
        }
        consume(")");
        expr = makeNode({
          type: "method",
          target: expr,
          name: member.value,
          args,
          pos: dot.pos,
        });
      } else {
        expr = makeNode({
          type: "member",
          target: expr,
          name: member.value,
          pos: dot.pos,
        });
      }
    }
    return expr;
  }

  function parsePrimary(depth) {
    const tok = peek();
    if (tok.type === "number" || tok.type === "string" || tok.type === "boolean") {
      consume();
      return makeNode({ type: "literal", value: tok.value, pos: tok.pos });
    }

    if (tok.value === "[") {
      consume("[");
      const items = [];
      if (peek().value !== "]") {
        items.push(parseExpression(depth + 1));
        while (peek().value === ",") {
          consume(",");
          items.push(parseExpression(depth + 1));
        }
      }
      consume("]");
      return makeNode({ type: "array", items, pos: tok.pos });
    }

    if (tok.value === "(") {
      consume("(");
      const inner = parseExpression(depth + 1);
      consume(")");
      return inner;
    }

    if (tok.type === "ident") {
      consume();
      if (peek().value === "(") {
        consume("(");
        const args = [];
        if (peek().value !== ")") {
          args.push(parseExpression(depth + 1));
          while (peek().value === ",") {
            consume(",");
            args.push(parseExpression(depth + 1));
          }
        }
        consume(")");
        return makeNode({ type: "call", name: tok.value, args, pos: tok.pos });
      }
      return makeNode({ type: "ident", name: tok.value, pos: tok.pos });
    }

    throw new FormulaError(`Unexpected token '${tok.value || "EOF"}'`, tok.pos);
  }

  const ast = parseExpression(0);
  if (peek().type !== "eof") {
    throw new FormulaError(`Unexpected token '${peek().value}'`, peek().pos);
  }
  return ast;
}
