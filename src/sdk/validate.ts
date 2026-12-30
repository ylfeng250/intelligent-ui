import {
  checkAstBudget,
  compileDil,
  DEFAULT_COMPILER_LIMITS,
  literalMatches,
  scanAppBlockSecurity,
  tryEvalStaticLiteral,
} from "../compiler/compile.ts";
import type { Node } from "../compiler/ast.ts";
import { parseDil } from "../compiler/parse.ts";
import { repairPartial } from "../compiler/repair.ts";
import { parseSafeExpr, parseSafeProgram, scanAstSecurity } from "../runtime/safe-expr.ts";
import { CATALOG } from "../shared/catalog.ts";
import { validatePropValue } from "../shared/schema.ts";
import type { ComponentCatalog, ResourceLimits, SourceFormat } from "../shared/types.ts";

export type ValidationSeverity = "error" | "warning";

export type ValidationIssue = {
  code:
    | "outer_code_fence"
    | "unterminated_tag"
    | "unclosed_block"
    | "unterminated_braced_value"
    | "unknown_component"
    | "unknown_prop"
    | "missing_required_prop"
    | "invalid_literal"
    | "invalid_enum"
    | "js_syntax_error"
    | "forbidden_identifier"
    | "forbidden_syntax"
    | "duplicate_state_key"
    | "conditional_hook"
    | "resource_limit";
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
  /** Optional resource quotas (`maxSourceLength`, `maxAstDepth`, `maxNodes`) */
  limits?: ResourceLimits;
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

/**
 * Strip accidental outer ```mdx ... ``` markdown fence ONLY when an LLM wrapped the entire document
 * (not when a response contains an inner ```js code block followed by prose!).
 */
export function stripOuterCodeFence(source: string): { text: string; stripped: boolean } {
  const trimmed = source.trim();
  const openMatch = trimmed.match(/^```(?:mdx|jsx|tsx|markdown|dil)\s*\n([\s\S]*)\n```$/i);
  if (openMatch && !/\n```\s*\n/.test(openMatch[1])) {
    return { text: openMatch[1], stripped: true };
  }
  const plainFence = trimmed.match(/^```\s*\n([\s\S]*)\n```$/);
  if (plainFence && !/\n```/.test(plainFence[1])) {
    return { text: plainFence[1], stripped: true };
  }
  return { text: source, stripped: false };
}

/**
 * Static validator for Intelligent UI MDX / DIL documents.
 *
 * Uses the zero-eval `safe-expr` AST parser + capability scanner (100% Cloudflare Workers compatible,
 * no `new Function` required) to enforce:
 * 1. Outer markdown fence & structural tag/brace balance
 * 2. Component catalog whitelist, prop names, literal types, and enum values
 * 3. Safe JS syntax & AST security check (`import()`, `.constructor`, `self`, `postMessage`, `fetch`, `delete`, etc.)
 * 4. `<AppBlock>` navigation & network egress lint
 * 5. Hook rules (duplicate `useState` keys, hooks inside `{#if}` / `{#each}`)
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
  const maxSourceLength = options.limits?.maxSourceLength ?? DEFAULT_COMPILER_LIMITS.maxSourceLength;
  const maxAstDepth = options.limits?.maxAstDepth ?? DEFAULT_COMPILER_LIMITS.maxAstDepth;
  const maxNodes = options.limits?.maxNodes ?? DEFAULT_COMPILER_LIMITS.maxNodes;

  if (cleanSource.length > maxSourceLength) {
    issues.push({
      code: "resource_limit",
      severity: "error",
      message: `source length (${cleanSource.length}) exceeds maxSourceLength (${maxSourceLength})`,
    });
  }

  // 1. Structural / streaming-balance diagnostics
  const repaired = repairPartial(cleanSource.slice(0, maxSourceLength), {
    implicitClose: format === "mdx",
    streaming: false,
    catalog,
  });
  for (const diag of repaired.diagnostics) {
    const code =
      diag.code === "unterminated_tag" ||
      diag.code === "unclosed_block" ||
      diag.code === "unterminated_braced_value"
        ? diag.code
        : "unterminated_tag";
    issues.push({ code, severity: "error", message: diag.message });
  }
  checkBlockBalance(cleanSource.slice(0, maxSourceLength), issues);

  // 2. AST walk: catalog schema, enum values, safe-expr AST syntax & security scan, hooks
  const parsed = parseDil(repaired.source, catalog);
  const budget = checkAstBudget(parsed.nodes, maxAstDepth, maxNodes);
  if (budget.exceededDepth) {
    issues.push({
      code: "resource_limit",
      severity: "error",
      message: `AST nesting depth (${budget.maxDepth}) exceeds maxAstDepth (${maxAstDepth})`,
    });
  }
  if (budget.exceededNodes) {
    issues.push({
      code: "resource_limit",
      severity: "error",
      message: `AST node count (${budget.nodeCount}) exceeds maxNodes (${maxNodes})`,
    });
  }
  const components = new Set<string>();
  const stateKeys = new Set<string>();
  let hasAppBlock = false;
  let hasAsyncImage = false;

  const checkExpr = (expr: string, context: string) => {
    try {
      const ast = parseSafeExpr(expr);
      for (const v of scanAstSecurity(ast)) {
        issues.push({
          code: "forbidden_identifier",
          severity: "error",
          message: `${v.message} in ${context}`,
        });
      }
    } catch (err) {
      issues.push({
        code: "js_syntax_error",
        severity: "error",
        message: `${context}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const checkStatement = (stmt: string, inConditional: boolean) => {
    const stateMatch = stmt.match(
      /^(?:const|let|var)\s+\[\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\]\s*=\s*(?:DIL\.)?useState\(([\s\S]*)\)\s*;?$/,
    );
    if (stateMatch) {
      const key = stateMatch[1];
      if (!stateMatch[3].trim()) {
        issues.push({
          code: "js_syntax_error",
          severity: "error",
          message: `useState("${key}") requires an initial value expression`,
        });
      }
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
      const ast = parseSafeProgram(stmt);
      for (const v of scanAstSecurity(ast)) {
        issues.push({
          code: "forbidden_identifier",
          severity: "error",
          message: `${v.message} in body statement`,
        });
      }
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
      } else if (
        node.type === "heading" ||
        node.type === "paragraph" ||
        node.type === "bold" ||
        node.type === "italic" ||
        node.type === "link" ||
        node.type === "blockquote"
      ) {
        walk(node.children, inConditional);
      } else if (node.type === "list") {
        for (const item of node.items) walk(item, inConditional);
      } else if (node.type === "md_table") {
        for (const col of node.columns) walk(col, inConditional);
        for (const row of node.rows) for (const cell of row) walk(cell, inConditional);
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
        if (node.tag === "AppBlock") {
          hasAppBlock = true;
          const rawHtml = node.props.html?.kind === "literal" ? String(node.props.html.value ?? "") : "";
          const appBlockIssue = scanAppBlockSecurity(rawHtml);
          if (appBlockIssue) {
            issues.push({
              code: "forbidden_identifier",
              severity: "error",
              message: `AppBlock: ${appBlockIssue}`,
            });
          }
        }
        if (node.tag === "AsyncImage") hasAsyncImage = true;

        if (node.keyProp && node.keyProp.kind === "expr") {
          checkExpr(node.keyProp.code, `prop ${node.tag}.key`);
        }

        for (const [reqName, reqSpec] of Object.entries(schema.props)) {
          if (reqSpec.required && !(reqName in node.props)) {
            issues.push({
              code: "missing_required_prop",
              severity: "error",
              message: `missing required prop ${node.tag}.${reqName}`,
            });
          }
        }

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
            } else {
              const deepErrs = validatePropValue(val.value, propSpec, `${node.tag}.${propName}`);
              for (const err of deepErrs) {
                issues.push({
                  code: "invalid_literal",
                  severity: "error",
                  message: err,
                });
              }
            }
          } else {
            checkExpr(val.code, `prop ${node.tag}.${propName}`);
            const staticVal = tryEvalStaticLiteral(val.code);
            if (staticVal.ok) {
              const deepErrs = validatePropValue(staticVal.value, propSpec, `${node.tag}.${propName}`);
              for (const err of deepErrs) {
                issues.push({
                  code: "invalid_literal",
                  severity: "error",
                  message: err,
                });
              }
            }
          }
        }
        walk(node.children, inConditional);
      }
    }
  };
  walk(parsed.nodes, false);

  // 3. Final compiled program AST syntax check (zero `new Function`!)
  const bindingsObj = Array.isArray(options.bindings)
    ? Object.fromEntries(options.bindings.map((k) => [k, {}]))
    : options.bindings ?? {};
  const compiled = compileDil(cleanSource, { format, catalog, bindings: bindingsObj });
  try {
    parseSafeProgram(compiled.code);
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

export function autoFixMdx(
  source: string,
  options: { format?: SourceFormat; catalog?: ComponentCatalog } = {},
): {
  source: string;
  changed: boolean;
  fixes: string[];
} {
  const format = options.format ?? "mdx";
  const fixes: string[] = [];
  const fence = stripOuterCodeFence(source);
  let text = fence.text;
  if (fence.stripped) fixes.push("stripped outer markdown code fence");

  const repaired = repairPartial(text, { implicitClose: format === "mdx", catalog: options.catalog });
  if (repaired.source !== text) {
    text = repaired.source;
    for (const d of repaired.diagnostics) fixes.push(`${d.code}: ${d.message}`);
  }
  return { source: text, changed: text !== source, fixes };
}

export function formatValidationFeedback(
  result: ValidationResult,
  options: { locale?: "zh" | "en" } = {},
): string {
  if (result.ok) return "";
  const lines = result.issues.map((i) => `- [${i.severity}/${i.code}] ${i.message}`);
  if (options.locale === "en") {
    return `The generated MDX failed validation with the following issues. Fix them and return only the corrected complete output:\n${lines.join("\n")}`;
  }
  return `上次生成的 MDX 存在以下校验问题，请修复并只输出修正后的完整内容：\n${lines.join("\n")}`;
}

function stripFencedCodeAndAppBlocks(source: string): string {
  return source
    .replace(/<AppBlock\b[^>]*>[\s\S]*?<\/AppBlock>/g, "")
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1\s*$/gm, "");
}

function checkBlockBalance(source: string, issues: ValidationIssue[]) {
  const cleaned = stripFencedCodeAndAppBlocks(source);
  const stack: Array<"if" | "each"> = [];
  const re = /\{(#if\b|#each\b|\/if\}|\/each\})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    const tok = m[1];
    if (tok === "#if") stack.push("if");
    else if (tok === "#each") stack.push("each");
    else if (tok === "/if}") {
      if (stack.at(-1) === "if") stack.pop();
      else
        issues.push({
          code: "unclosed_block",
          severity: "error",
          message: "unexpected {/if} without matching {#if}",
        });
    } else if (tok === "/each}") {
      if (stack.at(-1) === "each") stack.pop();
      else
        issues.push({
          code: "unclosed_block",
          severity: "error",
          message: "unexpected {/each} without matching {#each}",
        });
    }
  }
  for (const open of stack.reverse()) {
    issues.push({
      code: "unclosed_block",
      severity: "error",
      message: `unclosed {#${open}} block (missing {/${open}})`,
    });
  }
}
