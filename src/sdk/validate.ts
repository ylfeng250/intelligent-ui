import { compileDil } from "../compiler/compile.ts";
import type { Node } from "../compiler/ast.ts";
import { parseDil } from "../compiler/parse.ts";
import { repairPartial } from "../compiler/repair.ts";
import { CATALOG } from "../shared/catalog.ts";
import type { ComponentCatalog, SourceFormat } from "../shared/types.ts";

export type ValidationSeverity = "error" | "warning";

export type ValidationIssue = {
  code:
    | "outer_code_fence"
    | "unterminated_tag"
    | "unclosed_block"
    | "unterminated_braced_value"
    | "unknown_component"
    | "unknown_prop"
    | "invalid_literal"
    | "invalid_enum"
    | "js_syntax_error"
    | "forbidden_identifier"
    | "duplicate_state_key"
    | "conditional_hook";
  severity: ValidationSeverity;
  message: string;
};

export type ValidateOptions = {
  catalog?: ComponentCatalog;
  format?: SourceFormat;
  /** Optional binding names available in runtime scope (e.g. ["product", "hotel"] or bindings object) */
  bindings?: string[] | Record<string, unknown>;
  /** Treat warnings as failure when computing `ok` (default false) */
  strict?: boolean;
};

export type ValidationResult = {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  issues: ValidationIssue[];
  stats: {
    components: string[];
    stateKeys: string[];
    hasAppBlock: boolean;
    hasAsyncImage: boolean;
  };
};

const FORBIDDEN_IDENTIFIERS = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "BroadcastChannel",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "document",
  "window",
  "globalThis",
  "importScripts",
  "setTimeout",
  "setInterval",
  "eval",
  "Function",
  "process",
  "__proto__",
];

const FORBIDDEN_RE = new RegExp(`\\b(${FORBIDDEN_IDENTIFIERS.join("|")})\\b`, "g");

/**
 * Strip accidental outer ```mdx ... ``` markdown fence if an LLM wrapped the whole response.
 */
export function stripOuterCodeFence(source: string): { text: string; stripped: boolean } {
  const m = source.match(/^\s*```(?:mdx|jsx|tsx|markdown|dil)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (m) return { text: m[1], stripped: true };
  return { text: source, stripped: false };
}

/**
 * Static validator for Intelligent UI MDX / DIL documents.
 *
 * Checks:
 * 1. Outer markdown fence & structural tag/brace balance
 * 2. Component catalog whitelist, prop names, literal types, and enum values
 * 3. JS syntax check on statements, expressions, and compiled program
 * 4. Forbidden host/network/DOM identifier scan (static security lint)
 * 5. Hook rules (duplicate useState keys, hooks inside {#if}/{#each})
 */
export function validateMdx(source: string, options: ValidateOptions = {}): ValidationResult {
  const catalog = options.catalog ?? CATALOG;
  const format = options.format ?? "mdx";
  const issues: ValidationIssue[] = [];

  const fence = stripOuterCodeFence(source);
  if (fence.stripped) {
    issues.push({
      code: "outer_code_fence",
      severity: "warning",
      message: "response is wrapped in an outer ``` code fence; strip it before rendering",
    });
  }
  const cleanSource = fence.text;

  // 1. Structural / streaming-balance diagnostics
  const repaired = repairPartial(cleanSource, { implicitClose: format === "mdx", streaming: false });
  for (const diag of repaired.diagnostics) {
    const code = (
      diag.code === "unterminated_tag" ||
      diag.code === "unclosed_block" ||
      diag.code === "unterminated_braced_value"
        ? diag.code
        : "unterminated_tag"
    );
    issues.push({ code, severity: "error", message: diag.message });
  }
  checkBlockBalance(cleanSource, issues);

  // 2. AST walk: catalog schema, enum values, JS expressions, hooks, security scan
  const parsed = parseDil(repaired.source);
  const components = new Set<string>();
  const stateKeys = new Set<string>();
  let hasAppBlock = false;
  let hasAsyncImage = false;

  const checkExpr = (expr: string, context: string) => {
    scanForbidden(expr, context, issues);
    try {
      new Function(`"use strict"; return (${expr});`);
    } catch (err) {
      issues.push({
        code: "js_syntax_error",
        severity: "error",
        message: `${context}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const checkStatement = (stmt: string, inConditional: boolean) => {
    scanForbidden(stmt, "body statement", issues);
    const stateMatch = stmt.match(/^(?:const|let|var)\s+\[\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\]\s*=\s*(?:DIL\.)?useState\(([\s\S]+)\)\s*;?$/);
    if (stateMatch) {
      const key = stateMatch[1];
      if (inConditional) {
        issues.push({
          code: "conditional_hook",
          severity: "error",
          message: `useState("${key}") must be declared at top level, not inside {#if} or {#each}`,
        });
      }
      if (stateKeys.has(key)) {
        issues.push({
          code: "duplicate_state_key",
          severity: "error",
          message: `duplicate useState key "${key}"`,
        });
      }
      stateKeys.add(key);
    }
    try {
      new Function(`"use strict"; ${stmt}`);
    } catch (err) {
      issues.push({
        code: "js_syntax_error",
        severity: "error",
        message: `invalid JS statement "${stmt.slice(0, 60)}": ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const walk = (nodes: Node[], inConditional: boolean) => {
    for (const node of nodes) {
      if (node.type === "body") {
        checkStatement(node.code, inConditional);
      } else if (node.type === "interp") {
        checkExpr(node.expr, `interpolation {${node.expr.slice(0, 40)}}`);
      } else if (node.type === "if") {
        for (const branch of node.branches) {
          if (branch.test != null) checkExpr(branch.test, `{#if ${branch.test.slice(0, 40)}}`);
          walk(branch.children, true);
        }
      } else if (node.type === "each") {
        checkExpr(node.list, `{#each ${node.list.slice(0, 40)}}`);
        walk(node.children, true);
      } else if (node.type === "heading" || node.type === "paragraph" || node.type === "bold" || node.type === "italic") {
        walk(node.children, inConditional);
      } else if (node.type === "list") {
        for (const item of node.items) walk(item, inConditional);
      } else if (node.type === "element") {
        const schema = catalog[node.tag];
        if (!schema) {
          issues.push({
            code: "unknown_component",
            severity: "error",
            message: `unknown component <${node.tag}>`,
          });
          walk(node.children, inConditional);
          continue;
        }
        components.add(node.tag);
        if (node.tag === "AppBlock") hasAppBlock = true;
        if (node.tag === "AsyncImage") hasAsyncImage = true;

        for (const [propName, val] of Object.entries(node.props)) {
          const propSpec = schema.props[propName];
          if (!propSpec) {
            issues.push({
              code: "unknown_prop",
              severity: "error",
              message: `unknown prop ${node.tag}.${propName}`,
            });
            continue;
          }
          if (val.kind === "literal") {
            if (!literalMatches(propSpec.kind, val.value)) {
              issues.push({
                code: "invalid_literal",
                severity: "error",
                message: `invalid literal for ${node.tag}.${propName} (expected ${propSpec.kind}, got ${typeof val.value})`,
              });
            } else if (
              propSpec.values?.length &&
              typeof val.value === "string" &&
              !propSpec.values.includes(val.value)
            ) {
              issues.push({
                code: "invalid_enum",
                severity: "warning",
                message: `unexpected value "${val.value}" for ${node.tag}.${propName} (allowed: ${propSpec.values.join(", ")})`,
              });
            }
          } else {
            checkExpr(val.code, `prop ${node.tag}.${propName}`);
          }
        }
        walk(node.children, inConditional);
      }
    }
  };
  walk(parsed.nodes, false);

  // 3. Final compiled JS program syntax check
  const bindingsObj = Array.isArray(options.bindings)
    ? Object.fromEntries(options.bindings.map((k) => [k, {}]))
    : options.bindings ?? {};
  const compiled = compileDil(cleanSource, { format, catalog, bindings: bindingsObj });
  try {
    new Function("DIL", "__dil", "GenUI", compiled.code);
  } catch (err) {
    issues.push({
      code: "js_syntax_error",
      severity: "error",
      message: `compiled program syntax error: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");
  const ok = options.strict ? issues.length === 0 : errors.length === 0;

  return {
    ok,
    errors,
    warnings,
    issues,
    stats: {
      components: [...components],
      stateKeys: [...stateKeys],
      hasAppBlock,
      hasAsyncImage,
    },
  };
}

/**
 * Lossless/safe auto-repair for LLM-generated MDX:
 * - Strips accidental outer ```mdx code fences
 * - Auto-closes open tags & drops incomplete trailing JS lines
 */
export function autoFixMdx(source: string, options: { format?: SourceFormat } = {}): {
  source: string;
  changed: boolean;
  fixes: string[];
} {
  const format = options.format ?? "mdx";
  const fixes: string[] = [];
  const fence = stripOuterCodeFence(source);
  let text = fence.text;
  if (fence.stripped) fixes.push("stripped outer markdown code fence");

  const repaired = repairPartial(text, { implicitClose: format === "mdx" });
  if (repaired.source !== text) {
    text = repaired.source;
    for (const d of repaired.diagnostics) fixes.push(`${d.code}: ${d.message}`);
  }
  return { source: text, changed: text !== source, fixes };
}

/**
 * Format validation errors into concise LLM self-correction feedback
 * (compatible with A2UI-style `max_validation_retries`).
 */
export function formatValidationFeedback(result: ValidationResult): string {
  if (result.ok) return "";
  const lines = result.issues.map((i) => `- [${i.severity}/${i.code}] ${i.message}`);
  return `上次生成的 MDX 存在以下校验问题，请修复并只输出修正后的完整内容：\n${lines.join("\n")}`;
}

function scanForbidden(code: string, context: string, issues: ValidationIssue[]) {
  const withoutStrings = stripStrings(code);
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  FORBIDDEN_RE.lastIndex = 0;
  while ((match = FORBIDDEN_RE.exec(withoutStrings)) !== null) {
    const ident = match[1];
    if (seen.has(ident)) continue;
    seen.add(ident);
    issues.push({
      code: "forbidden_identifier",
      severity: "error",
      message: `forbidden identifier "${ident}" in ${context}`,
    });
  }
}

function stripStrings(code: string): string {
  // Strip single/double quoted string literals, and strip only static text parts
  // of template literals while keeping `${...}` expressions intact for security scanning.
  let out = "";
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '"' || ch === "'") {
      out += ch;
      i += 1;
      while (i < code.length && code[i] !== ch) {
        if (code[i] === "\\") i += 2;
        else i += 1;
      }
      if (i < code.length) {
        out += ch;
        i += 1;
      }
      continue;
    }
    if (ch === "`") {
      out += " ";
      i += 1;
      while (i < code.length && code[i] !== "`") {
        if (code[i] === "\\") {
          i += 2;
          continue;
        }
        if (code[i] === "$" && code[i + 1] === "{") {
          out += " ";
          i += 2;
          let depth = 1;
          while (i < code.length && depth > 0) {
            if (code[i] === "{") depth += 1;
            else if (code[i] === "}") depth -= 1;
            if (depth > 0) out += code[i];
            i += 1;
          }
          out += " ";
          continue;
        }
        i += 1;
      }
      if (i < code.length) i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function checkBlockBalance(source: string, issues: ValidationIssue[]) {
  const withoutAppBlocks = source.replace(/<AppBlock\b[^>]*>[\s\S]*?<\/AppBlock>/g, "");
  const stack: Array<"if" | "each"> = [];
  const re = /\{(#if\b|#each\b|\/if\}|\/each\})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(withoutAppBlocks)) !== null) {
    const tok = m[1];
    if (tok === "#if") stack.push("if");
    else if (tok === "#each") stack.push("each");
    else if (tok === "/if}") {
      if (stack.at(-1) === "if") stack.pop();
      else issues.push({ code: "unclosed_block", severity: "error", message: "unexpected {/if} without matching {#if}" });
    } else if (tok === "/each}") {
      if (stack.at(-1) === "each") stack.pop();
      else issues.push({ code: "unclosed_block", severity: "error", message: "unexpected {/each} without matching {#each}" });
    }
  }
  for (const open of stack.reverse()) {
    issues.push({ code: "unclosed_block", severity: "error", message: `unclosed {#${open}} block (missing {/${open}})` });
  }
}

function literalMatches(kind: string, value: unknown): boolean {
  if (kind === "any" || kind === "function") return true;
  if (kind === "boolean") return typeof value === "boolean";
  if (kind === "number") return typeof value === "number";
  if (kind === "string") return typeof value === "string";
  return true;
}
