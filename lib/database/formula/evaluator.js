import { parseFormula } from "@/lib/database/formula/parser.js";
import { createBuiltinFunctions } from "@/lib/database/formula/functions.js";
import { clampString, FormulaError } from "@/lib/database/formula/safety.js";

/**
 * Safely evaluates a Notion-compatible formula expression without eval/new Function.
 * Returns { ok: true, value } or { ok: false, error, position }.
 */
export function evaluateFormula(expression, context = {}) {
  try {
    if (!expression || !String(expression).trim()) {
      return { ok: true, value: "" };
    }
    const ast = parseFormula(expression);

    const resolveProp = (name) => {
      if (typeof context.resolveProp === "function") {
        return context.resolveProp(name);
      }
      return context.props?.[name];
    };

    const { fns, specialFns } = createBuiltinFunctions(evalNode, {
      recordId: context.recordId || "",
      resolveProp,
    });

    function evalNode(node, scope = {}) {
      if (!node) return null;
      switch (node.type) {
        case "literal":
          return node.value;
        case "ident":
          if (node.name in scope) return scope[node.name];
          if (node.name === "pi") return Math.PI;
          if (node.name === "e") return Math.E;
          throw new FormulaError(`Unknown identifier '${node.name}'`, node.pos);
        case "array":
          return node.items.map((item) => evalNode(item, scope));
        case "member": {
          const target = evalNode(node.target, scope);
          if (typeof fns[node.name] === "function") {
            return fns[node.name](target);
          }
          if (target && typeof target === "object" && Object.hasOwn(target, node.name)) {
            if (node.name === "email" && !target.hasRealEmail) return "";
            return target[node.name];
          }
          return undefined;
        }
        case "method": {
          if (specialFns[node.name]) {
            return specialFns[node.name]([node.target, ...node.args], scope);
          }
          const fn = fns[node.name];
          if (!fn) throw new FormulaError(`Unknown method '${node.name}'`, node.pos);
          const target = evalNode(node.target, scope);
          const evalArgs = node.args.map((a) => evalNode(a, scope));
          return fn(target, ...evalArgs);
        }
        case "call": {
          if (specialFns[node.name]) {
            return specialFns[node.name](node.args, scope);
          }
          const fn = fns[node.name];
          if (!fn) throw new FormulaError(`Unknown function '${node.name}'`, node.pos);
          const evalArgs = node.args.map((a) => evalNode(a, scope));
          return fn(...evalArgs);
        }
        case "unary": {
          const v = evalNode(node.arg, scope);
          if (node.op === "!") return !v;
          if (node.op === "-") return -Number(v || 0);
          if (node.op === "+") return +Number(v || 0);
          return v;
        }
        case "binary": {
          if (node.op === "and") {
            return Boolean(evalNode(node.left, scope) && evalNode(node.right, scope));
          }
          if (node.op === "or") {
            return Boolean(evalNode(node.left, scope) || evalNode(node.right, scope));
          }
          const l = evalNode(node.left, scope);
          const r = evalNode(node.right, scope);
          switch (node.op) {
            case "+":
              return typeof l === "string" || typeof r === "string"
                ? clampString(`${l ?? ""}${r ?? ""}`)
                : Number(l || 0) + Number(r || 0);
            case "-":
              return Number(l || 0) - Number(r || 0);
            case "*":
              return Number(l || 0) * Number(r || 0);
            case "/":
              if (Number(r || 0) === 0) throw new FormulaError("Division by zero", node.pos);
              return Number(l || 0) / Number(r || 0);
            case "%":
              if (Number(r || 0) === 0) throw new FormulaError("Modulo by zero", node.pos);
              return Number(l || 0) % Number(r || 0);
            case "^":
              return Math.pow(Number(l || 0), Number(r || 0));
            case "==":
              return l === r;
            case "!=":
              return l !== r;
            case ">":
              return l > r;
            case ">=":
              return l >= r;
            case "<":
              return l < r;
            case "<=":
              return l <= r;
            default:
              throw new FormulaError(`Unsupported operator '${node.op}'`, node.pos);
          }
        }
        case "ternary":
          return evalNode(node.cond, scope)
            ? evalNode(node.cons, scope)
            : evalNode(node.alt, scope);
        default:
          throw new FormulaError("Unknown AST node", node.pos || 0);
      }
    }

    const value = evalNode(ast, {});
    return { ok: true, value };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || "Formula error",
      position: err?.position ?? 0,
    };
  }
}
