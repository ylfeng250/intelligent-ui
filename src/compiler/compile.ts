import { CATALOG, headingSize } from "../shared/catalog.ts";
import { validatePropValue } from "../shared/schema.ts";
import type {
  AsyncRequest,
  CompiledProgram,
  ComponentCatalog,
  Diagnostic,
  ResourceLimits,
} from "../shared/types.ts";
import { emptyAppData } from "../shared/types.ts";
import {
  createBaseSafeEnv,
  evaluateSafeExpr,
  executeSafeProgram,
  parseSafeExpr,
  parseSafeProgram,
  SafeEnv,
  scanAstSecurity,
} from "../runtime/safe-expr.ts";
import type { ExprValue, Node } from "./ast.ts";
import { parseDil } from "./parse.ts";
import { repairPartial } from "./repair.ts";

export const DEFAULT_COMPILER_LIMITS = Object.freeze({
  maxSourceLength: 256 * 1024,
  maxAstDepth: 48,
  maxNodes: 4_000,
});

export type CompileOptions = {
  bindings?: Record<string, unknown>;
  componentResults?: Record<string, unknown>;
  format?: "dil" | "mdx";
  catalog?: ComponentCatalog;
  limits?: ResourceLimits;
};

export type AstFragmentOptions = {
  catalog: ComponentCatalog;
  slotOffset?: number;
  constOffset?: number;
  stateSeqOffset?: number;
  asyncOffset?: number;
};

export type CompiledAstFragment = {
  bodyLines: string[];
  nodeExprs: string[];
  constants: Record<string, string>;
  diagnostics: Diagnostic[];
  asyncRequests: AsyncRequest[];
  nextSlotOffset: number;
  nextConstOffset: number;
  nextStateSeqOffset: number;
  nextAsyncOffset: number;
};

/**
 * Compile a top-level slice of parsed AST nodes using explicit starting offsets for
 * slot keys (`r.<slotOffset>`), constants (`<constOffset>`), anonymous state keys,
 * and `AsyncImage` auto-IDs. Shared by both one-shot `compileDil` and the incremental
 * prefix-committed stream compiler for guaranteed structural equivalence.
 */
export function compileAstFragment(
  nodes: Node[],
  options: AstFragmentOptions,
): CompiledAstFragment {
  const catalog = options.catalog;
  const diagnostics: Diagnostic[] = [];
  const constants: Record<string, string> = {};
  const asyncRequests: AsyncRequest[] = [];
  let constId = options.constOffset ?? 0;
  let stateSeq = options.stateSeqOffset ?? 0;
  let asyncSeq = options.asyncOffset ?? 0;
  const slotOffset = options.slotOffset ?? 0;

  const addConst = (value: string): string => {
    const key = String(constId);
    constants[key] = value;
    constId += 1;
    return `__dilConstants[${JSON.stringify(key)}]`;
  };

  const sanitizeExpr = (rawExpr: string, context: string): string => {
    const rewritten = rewriteExpr(rawExpr);
    if (/^\s*typeof\s+[A-Za-z_$][\w$]*\s*$/.test(rewritten)) {
      return rewritten;
    }
    try {
      const ast = parseSafeExpr(rewritten);
      const violations = scanAstSecurity(ast);
      if (violations.length > 0) {
        for (const v of violations) {
          diagnostics.push({ code: v.code, message: `${context}: ${v.message}` });
        }
        return "undefined";
      }
      return rewritten;
    } catch {
      diagnostics.push({ code: "js_syntax_error", message: `${context}: invalid expression syntax` });
      return "undefined";
    }
  };

  const sanitizeBodyStmt = (rawCode: string, allowHooks: boolean): string => {
    const rewritten = rewriteExpr(rawCode);
    const withStateKey = allowHooks
      ? injectStateKey(rewritten, () => `anon_${stateSeq++}`)
      : rewritten;

    try {
      const prog = parseSafeProgram(withStateKey);
      const violations = scanAstSecurity(prog);
      if (violations.length > 0) {
        for (const v of violations) {
          diagnostics.push({ code: v.code, message: `body statement: ${v.message}` });
        }
        return isolateSafeDeclaration(withStateKey, true);
      }
      return isolateSafeDeclaration(withStateKey, false);
    } catch {
      diagnostics.push({ code: "js_syntax_error", message: `body statement: invalid syntax` });
      return "undefined";
    }
  };

  const emitScopedSequence = (seq: Node[], slotPrefix: string, isTopLevel: boolean): string => {
    const hasLocalBody = !isTopLevel && seq.some((n) => n.type === "body");
    if (!hasLocalBody) {
      const parts = seq
        .map((node, idx) => (node.type === "body" ? "" : emitNode(node, `${slotPrefix}.${idx}`)))
        .filter(Boolean);
      if (parts.length === 0) return "null";
      if (parts.length === 1) return parts[0];
      return `__dil.jsx(__dil.Fragment, { __k: ${JSON.stringify(slotPrefix)} }, ${parts.join(", ")})`;
    }

    const blockLines: string[] = [];
    const childExprs: string[] = [];
    seq.forEach((node, idx) => {
      if (node.type === "body") {
        blockLines.push(ensureSemi(sanitizeBodyStmt(node.code, false)));
      } else {
        const emitted = emitNode(node, `${slotPrefix}.${idx}`);
        if (emitted) childExprs.push(emitted);
      }
    });
    const retExpr =
      childExprs.length === 0
        ? "null"
        : childExprs.length === 1
          ? childExprs[0]
          : `__dil.jsx(__dil.Fragment, { __k: ${JSON.stringify(slotPrefix)} }, ${childExprs.join(", ")})`;
    return `(() => { ${blockLines.join(" ")} return ${retExpr}; })()`;
  };

  const emitChildren = (seq: Node[], slotPrefix: string): string => {
    const hasLocalBody = seq.some((n) => n.type === "body");
    if (hasLocalBody) {
      return emitScopedSequence(seq, slotPrefix, false);
    }
    return seq
      .map((node, idx) => emitNode(node, `${slotPrefix}.${idx}`))
      .filter(Boolean)
      .join(", ");
  };

  const emitNode = (node: Node, slotKey: string): string => {
    const kProp = `__k: ${JSON.stringify(slotKey)}`;
    switch (node.type) {
      case "text":
        return addConst(node.value);
      case "interp":
        return `__dilSafe(() => (${sanitizeExpr(node.expr, "interpolation")}), null)`;
      case "bold":
        return `__dil.jsx("bold", { ${kProp} }, ${emitChildren(node.children, slotKey) || addConst("")})`;
      case "italic":
        return `__dil.jsx("italic", { ${kProp} }, ${emitChildren(node.children, slotKey) || addConst("")})`;
      case "code":
        return `__dil.jsx("code", { ${kProp} }, ${addConst(node.value)})`;
      case "link": {
        const props = [`${kProp}`, `"href": ${addConst(node.href)}`];
        if (node.title) props.push(`"title": ${addConst(node.title)}`);
        return `__dil.jsx("link", { ${props.join(", ")} }, ${emitChildren(node.children, slotKey) || addConst(node.href)})`;
      }
      case "codeblock":
        return `__dil.jsx("codeblock", { ${kProp}, "lang": ${addConst(node.lang)}, "code": ${addConst(node.code)} })`;
      case "blockquote":
        return `__dil.jsx("blockquote", { ${kProp} }, ${emitChildren(node.children, slotKey) || addConst("")})`;
      case "hr":
        return `__dil.jsx("divider", { ${kProp} })`;
      case "md_table": {
        const colExprs = node.columns.map((cell) => emitInlineTextExpr(cell, addConst, sanitizeExpr));
        const rowExprs = node.rows.map(
          (row) => `[${row.map((cell) => emitInlineTextExpr(cell, addConst, sanitizeExpr)).join(", ")}]`,
        );
        return `__dil.jsx("table", { ${kProp}, "columns": [${colExprs.join(", ")}], "rows": [${rowExprs.join(", ")}] })`;
      }
      case "heading":
        return `__dil.jsx("title", { ${kProp}, size: ${JSON.stringify(headingSize(node.level))} }, ${emitChildren(node.children, slotKey) || addConst("")})`;
      case "paragraph":
        return `__dil.jsx("text", { ${kProp} }, ${emitChildren(node.children, slotKey) || addConst("")})`;
      case "list": {
        const items = node.items
          .map(
            (item, idx) =>
              `__dil.jsx("item", { __k: ${JSON.stringify(`${slotKey}.i${idx}`)} }, ${emitChildren(item, `${slotKey}.i${idx}`) || addConst("")})`,
          )
          .join(", ");
        return `__dil.jsx("list", { ${kProp}, ordered: ${JSON.stringify(node.ordered)} }, ${items})`;
      }
      case "body":
        return "";
      case "if": {
        const pieces: string[] = [];
        node.branches.forEach((branch, idx) => {
          const body = emitScopedSequence(branch.children, `${slotKey}.b${idx}`, false);
          if (branch.test == null) pieces.push(idx === 0 ? body : ` : ${body}`);
          else if (idx === 0)
            pieces.push(`(__dilSafe(() => (${sanitizeExpr(branch.test, "{#if}")}), false) ? ${body}`);
          else
            pieces.push(` : __dilSafe(() => (${sanitizeExpr(branch.test, "{:else if}")}), false) ? ${body}`);
        });
        if (node.branches.some((b) => b.test != null)) {
          if (!node.branches.some((b) => b.test == null)) pieces.push(" : null");
          return `${pieces.join("")})`;
        }
        return emitScopedSequence(node.branches[0]?.children ?? [], `${slotKey}.b0`, false);
      }
      case "each": {
        const idxVar = node.index ?? "__iuiIdx";
        const body = emitEachItemBody(node.children, slotKey, idxVar, emitScopedSequence, emitElement, sanitizeExpr);
        return `__dilEach(__dilSafe(() => (${sanitizeExpr(node.list, "{#each}")}), [])).map((${node.item}, ${idxVar}) => ${body})`;
      }
      case "element":
        return emitElement(node, slotKey);
      default:
        return "null";
    }
  };

  const emitElement = (
    node: Extract<Node, { type: "element" }>,
    slotKey: string,
    dynamicKeySuffixExpr?: string,
  ): string => {
    const schema = catalog[node.tag];
    if (!schema) {
      diagnostics.push({ code: "unknown_component", message: `unknown component <${node.tag}>` });
      return emitScopedSequence(node.children, slotKey, false);
    }

    if (node.tag === "AppBlock") {
      const htmlVal = literalString(node.props.html) ?? "";
      const appBlockIssue = scanAppBlockSecurity(htmlVal);
      if (appBlockIssue) {
        diagnostics.push({ code: "forbidden_identifier", message: `AppBlock: ${appBlockIssue}` });
      }
    }

    const propParts: string[] = [];
    if (node.keyProp) {
      const keyCode =
        node.keyProp.kind === "literal"
          ? JSON.stringify(`${slotKey}:${String(node.keyProp.value)}`)
          : `${JSON.stringify(`${slotKey}:`)} + String(__dilSafe(() => (${sanitizeExpr(node.keyProp.code, `${node.tag}.key`)}), ""))`;
      propParts.push(`"__k": ${keyCode}`);
    } else if (dynamicKeySuffixExpr) {
      propParts.push(`"__k": ${JSON.stringify(`${slotKey}:`)} + String(${dynamicKeySuffixExpr})`);
    } else {
      propParts.push(`"__k": ${JSON.stringify(slotKey)}`);
    }

    for (const [propName, propSpec] of Object.entries(schema.props)) {
      if (propSpec.required && !(propName in node.props)) {
        diagnostics.push({
          code: "missing_required_prop",
          message: `missing required prop ${node.tag}.${propName}`,
        });
      }
    }

    for (const [name, value] of Object.entries(node.props)) {
      const spec = schema.props[name];
      if (!spec) {
        diagnostics.push({ code: "unknown_prop", message: `${node.tag}.${name}` });
        continue;
      }
      if (value.kind === "literal") {
        if (!literalMatches(spec.kind, value.value)) {
          diagnostics.push({ code: "invalid_literal", message: `${node.tag}.${name}` });
          continue;
        }
        if (spec.values?.length && typeof value.value === "string" && !spec.values.includes(value.value)) {
          diagnostics.push({ code: "invalid_enum", message: `${node.tag}.${name}=${value.value}` });
          continue;
        }
        const schemaErrs = validatePropValue(value.value, spec, `${node.tag}.${name}`);
        if (schemaErrs.length > 0) {
          diagnostics.push({ code: "invalid_literal", message: schemaErrs[0] });
          continue;
        }
        propParts.push(`${JSON.stringify(name)}: ${JSON.stringify(value.value)}`);
      } else {
        const sanitized = sanitizeExpr(value.code, `${node.tag}.${name}`);
        const staticVal = tryEvalStaticLiteral(sanitized);
        if (staticVal.ok) {
          const schemaErrs = validatePropValue(staticVal.value, spec, `${node.tag}.${name}`);
          if (schemaErrs.length > 0) {
            diagnostics.push({ code: "invalid_literal", message: schemaErrs[0] });
          }
        }
        propParts.push(
          `${JSON.stringify(name)}: __dilSafe(() => (${sanitized}), undefined)`,
        );
      }
    }
    if (node.tag === "AsyncImage") {
      const query = literalString(node.props.query) ?? "";
      const id = literalString(node.props.id) ?? `img_${asyncSeq}`;
      asyncSeq += 1;
      asyncRequests.push({ id, componentName: "AsyncImage", query });
      if (!node.props.id) propParts.push(`"id": ${JSON.stringify(id)}`);
    }
    const props = `{ ${propParts.join(", ")} }`;
    const children = schema.void ? "" : emitChildren(node.children, slotKey);
    return children
      ? `__dilSafe(() => __dil.jsx(${JSON.stringify(node.tag)}, ${props}, ${children}), null)`
      : `__dilSafe(() => __dil.jsx(${JSON.stringify(node.tag)}, ${props}), null)`;
  };

  const bodyLines: string[] = [];
  const nodeExprs: string[] = [];

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node.type === "body") {
      bodyLines.push(sanitizeBodyStmt(node.code, true));
    } else {
      const emitted = emitNode(node, `r.${slotOffset + i}`);
      if (emitted) nodeExprs.push(emitted);
    }
  }

  return {
    bodyLines,
    nodeExprs,
    constants,
    diagnostics,
    asyncRequests,
    nextSlotOffset: slotOffset + nodes.length,
    nextConstOffset: constId,
    nextStateSeqOffset: stateSeq,
    nextAsyncOffset: asyncSeq,
  };
}

export function assembleCompiledProgram(
  bindingKeys: string[],
  bodyLines: string[],
  nodeExprs: string[],
): string {
  const bindingDecls: string[] = [];
  for (const key of bindingKeys) {
    if (/^[A-Za-z_][\w]*$/.test(key)) {
      bindingDecls.push(`const ${key} = __dilModelDataBindings[${JSON.stringify(key)}] ?? {}`);
    }
  }
  const tree =
    nodeExprs.length === 0
      ? "null"
      : nodeExprs.length === 1
        ? nodeExprs[0]
        : `__dil.jsx(__dil.Fragment, { __k: "r" }, ${nodeExprs.join(", ")})`;

  return [
    "function __dilSafe(evaluate, failureValue) {",
    "  try { return evaluate(); } catch { return failureValue; }",
    "}",
    "function __dilEach(list) {",
    "  return Array.isArray(list) ? list : [];",
    "}",
    "DIL.render(__dil.jsx(() => {",
    "  const __dilConstants = DIL.useConstants();",
    "  const __dilModelDataBindings = DIL.useAppData((appData) => appData.opGenui?.modelDataBindings ?? {});",
    ...bindingDecls.map((line) => `  ${ensureSemi(line)}`),
    ...bodyLines.map((line) => `  ${ensureSemi(line)}`),
    `  return ${tree};`,
    '}, { key: "body:2" }));',
  ].join("\n");
}

export function compileDil(source: string, options: CompileOptions = {}): CompiledProgram {
  const format = options.format ?? "dil";
  const catalog = options.catalog ?? CATALOG;
  const maxSourceLength = options.limits?.maxSourceLength ?? DEFAULT_COMPILER_LIMITS.maxSourceLength;
  const maxAstDepth = options.limits?.maxAstDepth ?? DEFAULT_COMPILER_LIMITS.maxAstDepth;
  const maxNodes = options.limits?.maxNodes ?? DEFAULT_COMPILER_LIMITS.maxNodes;

  const limitDiagnostics: Diagnostic[] = [];
  let effectiveSource = source;
  if (effectiveSource.length > maxSourceLength) {
    limitDiagnostics.push({
      code: "resource_limit",
      message: `source length (${effectiveSource.length}) exceeds maxSourceLength (${maxSourceLength})`,
    });
    effectiveSource = effectiveSource.slice(0, maxSourceLength);
  }

  const repaired = repairPartial(effectiveSource, { implicitClose: format === "mdx", catalog });
  const parsed = parseDil(repaired.source, catalog);
  const diagnostics: Diagnostic[] = [...limitDiagnostics, ...parsed.diagnostics];
  const budgetState = checkAstBudget(parsed.nodes, maxAstDepth, maxNodes);
  if (budgetState.exceededDepth) {
    diagnostics.push({
      code: "resource_limit",
      message: `AST nesting depth (${budgetState.maxDepth}) exceeds maxAstDepth (${maxAstDepth})`,
    });
  }
  if (budgetState.exceededNodes) {
    diagnostics.push({
      code: "resource_limit",
      message: `AST node count (${budgetState.nodeCount}) exceeds maxNodes (${maxNodes})`,
    });
  }

  const frag = compileAstFragment(parsed.nodes, { catalog });
  diagnostics.push(...frag.diagnostics);

  const code = assembleCompiledProgram(
    Object.keys(options.bindings ?? {}),
    frag.bodyLines,
    frag.nodeExprs,
  );

  const appData = emptyAppData();
  appData.opGenui.modelDataBindings = options.bindings ?? {};
  appData.opGenui.componentResults = options.componentResults ?? {};

  return {
    code,
    constants: frag.constants,
    fallbackMarkdown: renderHighFidelityFallbackMarkdown(parsed.nodes, options.bindings ?? {}),
    diagnostics,
    recoveryDiagnostics: repaired.diagnostics,
    appData,
    repairedSource: repaired.source,
    asyncRequests: frag.asyncRequests,
  };
}

function emitEachItemBody(
  children: Node[],
  slotKey: string,
  idxVar: string,
  emitScopedSequence: (nodes: Node[], slotPrefix: string, isTopLevel: boolean) => string,
  emitElement: (
    node: Extract<Node, { type: "element" }>,
    slotKey: string,
    dynamicKeySuffixExpr?: string,
  ) => string,
  _sanitizeExpr: (rawExpr: string, context: string) => string,
): string {
  const nonBody = children.filter((c) => c.type !== "body");
  if (children.length === 1 && nonBody.length === 1 && nonBody[0].type === "element") {
    return emitElement(nonBody[0], `${slotKey}.e`, idxVar);
  }
  const inner = emitScopedSequence(children, `${slotKey}.e`, false);
  return `__dil.jsx(__dil.Fragment, { __k: ${JSON.stringify(`${slotKey}.e:`)} + String(${idxVar}) }, ${inner})`;
}

function emitInlineTextExpr(
  nodes: Node[],
  addConst: (v: string) => string,
  sanitizeExpr: (raw: string, ctx: string) => string,
): string {
  if (nodes.length === 0) return addConst("");
  const parts = nodes.map((n) => {
    if (n.type === "text" || n.type === "code") return addConst(n.value);
    if (n.type === "interp") return `String(__dilSafe(() => (${sanitizeExpr(n.expr, "table cell")}), "") ?? "")`;
    if (n.type === "bold" || n.type === "italic" || n.type === "link") {
      return emitInlineTextExpr(n.children, addConst, sanitizeExpr);
    }
    return addConst("");
  });
  return parts.length === 1 ? parts[0] : `(${parts.join(" + ")})`;
}

/**
 * Wraps non-hook derived declarations (`const x = product.a.b`) in `__dilSafe(...)`
 * so a throwing derived variable or missing binding never kills the entire card in `compile` mode.
 */
function isolateSafeDeclaration(stmt: string, forceUndefined: boolean): string {
  const trimmed = stmt.trim().replace(/;$/, "");

  // `const [x, setX] = DIL.useState(init, { key: "x" })`
  const hookMatch = trimmed.match(
    /^((?:const|let|var)\s+\[\s*[A-Za-z_][\w]*\s*,\s*[A-Za-z_][\w]*\s*\]\s*=\s*)DIL\.useState\(([\s\S]*),\s*(\{\s*key:\s*"[^"]+"\s*\})\)\s*$/,
  );
  if (hookMatch) {
    const [, lhs, rawInit, keyOpt] = hookMatch;
    if (forceUndefined) return `${lhs}DIL.useState(undefined, ${keyOpt})`;
    const initTrimmed = rawInit.trim();
    // Keep simple literals and direct calls clean (preserving readable code & snapshot tests),
    // and wrap member-access / complex expressions in `__dilSafe` so missing bindings never throw.
    if (isTriviallySafeInit(initTrimmed)) {
      return `${lhs}DIL.useState(${initTrimmed}, ${keyOpt})`;
    }
    return `${lhs}DIL.useState(__dilSafe(() => (${initTrimmed}), undefined), ${keyOpt})`;
  }

  // `const x = expr`
  const simpleDecl = trimmed.match(/^((?:const|let|var)\s+[A-Za-z_][\w]*\s*=\s*)([\s\S]+)$/);
  if (simpleDecl) {
    const [, lhs, rhs] = simpleDecl;
    if (forceUndefined) return `${lhs}undefined`;
    return `${lhs}__dilSafe(() => (${rhs.trim()}), undefined)`;
  }

  // `const { a, b } = expr`
  const objDestruct = trimmed.match(/^((?:const|let|var)\s+\{[^}]+\}\s*=\s*)([\s\S]+)$/);
  if (objDestruct) {
    const [, lhs, rhs] = objDestruct;
    if (forceUndefined) return `${lhs}{}`;
    return `${lhs}(__dilSafe(() => (${rhs.trim()}), {}) ?? {})`;
  }

  // `const [a, b] = expr` (non-useState array destructuring)
  const arrDestruct = trimmed.match(/^((?:const|let|var)\s+\[[^\]]+\]\s*=\s*)([\s\S]+)$/);
  if (arrDestruct && !arrDestruct[2].includes("DIL.useState")) {
    const [, lhs, rhs] = arrDestruct;
    if (forceUndefined) return `${lhs}[]`;
    return `${lhs}(__dilSafe(() => (${rhs.trim()}), []) ?? [])`;
  }

  if (forceUndefined) return "undefined";
  return trimmed;
}

function isTriviallySafeInit(expr: string): boolean {
  if (/^(?:-?\d+(?:\.\d+)?|true|false|null|undefined|"[^"\\]*"|'[^'\\]*'|\[\]|\{\})$/.test(expr)) {
    return true;
  }
  if (/^(?:String|Number|Boolean)\(\s*(?:-?\d+(?:\.\d+)?|true|false|"[^"\\]*"|'[^'\\]*')\s*\)$/.test(expr)) {
    return true;
  }
  return false;
}

export function scanAppBlockSecurity(rawHtml: string): string | null {
  if (/\blocation\s*\.\s*(?:href|assign|replace)\b/i.test(rawHtml) || /\b(?:window|document|self|top|parent)\s*\.\s*location\b/i.test(rawHtml)) {
    return "frame navigation via location is forbidden inside <AppBlock>";
  }
  if (/\bwindow\s*\.\s*open\s*\(/i.test(rawHtml)) {
    return "window.open() is forbidden inside <AppBlock>";
  }
  if (/<\s*meta[^>]+http-equiv\s*=\s*["']?refresh/i.test(rawHtml)) {
    return "<meta http-equiv='refresh'> navigation is forbidden inside <AppBlock>";
  }
  if (/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|WebTransport|sendBeacon)\b/.test(rawHtml)) {
    return "network egress APIs are forbidden inside <AppBlock>";
  }
  return null;
}

function rewriteExpr(code: string): string {
  return code
    .replace(/\buseState\s*\(/g, "DIL.useState(")
    .replace(/\bDIL\.DIL\.useState\s*\(/g, "DIL.useState(")
    .replace(/\buseQuery\s*\(/g, "DIL.useQuery(")
    .replace(/\bDIL\.DIL\.useQuery\s*\(/g, "DIL.useQuery(");
}

function injectStateKey(code: string, nextAnon: () => string): string {
  const m = code.match(
    /^(\s*(?:const|let|var)\s+\[\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\]\s*=\s*)DIL\.useState\(([\s\S]+)\)\s*;?\s*$/,
  );
  if (m) {
    const [, lhs, name, , inner] = m;
    if (/,\s*\{\s*(?:key|sensitive)\s*:/.test(inner)) return code;
    return `${lhs}DIL.useState(${inner.trim()}, { key: ${JSON.stringify(name)} })`;
  }
  return code.replace(/DIL\.useState\(([^)]*)\)(?!\s*,\s*\{)/g, (full, args) => {
    if (full.includes("{ key:")) return full;
    return `DIL.useState(${String(args).trim()}, { key: ${JSON.stringify(nextAnon())} })`;
  });
}

function ensureSemi(line: string): string {
  const trimmed = line.trim();
  return trimmed.endsWith(";") ? trimmed : `${trimmed};`;
}

export function literalMatches(kind: string, value: unknown): boolean {
  if (kind === "any" || kind === "function") return true;
  if (kind === "boolean") return typeof value === "boolean";
  if (kind === "number") return typeof value === "number";
  if (kind === "string") return typeof value === "string";
  if (kind === "array") return Array.isArray(value);
  if (kind === "object") return Boolean(value && typeof value === "object" && !Array.isArray(value));
  if (kind === "union") return true;
  return true;
}

export function tryEvalStaticLiteral(code: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = code.trim();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) return { ok: false };
  try {
    const val = evaluateSafeExpr(trimmed, createBaseSafeEnv(), {
      maxSteps: 500,
      strictReferences: true,
    });
    return { ok: true, value: val };
  } catch {
    return { ok: false };
  }
}

export function checkAstBudget(
  nodes: Node[],
  maxDepth: number,
  maxNodes: number,
): { nodeCount: number; maxDepth: number; exceededDepth: boolean; exceededNodes: boolean } {
  let nodeCount = 0;
  let observedDepth = 0;

  const walk = (list: Node[], depth: number) => {
    if (depth > observedDepth) observedDepth = depth;
    for (const node of list) {
      nodeCount += 1;
      if (nodeCount > maxNodes) return;
      if (node.type === "element" || node.type === "heading" || node.type === "paragraph" || node.type === "bold" || node.type === "italic" || node.type === "link" || node.type === "blockquote") {
        if (depth < maxDepth + 1) walk(node.children, depth + 1);
      } else if (node.type === "if") {
        for (const b of node.branches) {
          if (depth < maxDepth + 1) walk(b.children, depth + 1);
        }
      } else if (node.type === "each") {
        if (depth < maxDepth + 1) walk(node.children, depth + 1);
      } else if (node.type === "list") {
        for (const item of node.items) {
          if (depth < maxDepth + 1) walk(item, depth + 1);
        }
      } else if (node.type === "md_table") {
        for (const col of node.columns) walk(col, depth + 1);
        for (const row of node.rows) for (const cell of row) walk(cell, depth + 1);
      }
    }
  };
  walk(nodes, 1);
  return {
    nodeCount,
    maxDepth: observedDepth,
    exceededDepth: observedDepth > maxDepth,
    exceededNodes: nodeCount > maxNodes,
  };
}

function literalString(value: ExprValue | undefined): string | null {
  if (!value) return null;
  if (value.kind === "literal" && typeof value.value === "string") return value.value;
  return null;
}

/**
 * High-fidelity Markdown fallback generator:
 * Evaluates top-level constants, bindings, and initial `useState` values in a strictly
 * step-capped (`maxSteps = 1200`), zero-side-effect `SafeEnv` so fallback text preserves:
 * - Computed prices/totals (`合计 **¥520**`)
 * - Active `{#if}` branch only (never concatenating mutually exclusive branches like "已包邮需付运费")
 * - `{#each}` items, `<table>` GFM tables, `<stat>` KPIs, `<codeblock>`, `<blockquote>`, and `<link>`!
 */
export type FallbackSession = {
  /** Permanently evaluate and render committed top-level AST nodes (mutates top-level env for `body` decls) */
  commit(nodes: Node[]): string;
  /** Render the active uncommitted tail inside a child scope without polluting top-level env */
  renderTail(nodes: Node[]): string;
};

export function createFallbackSession(bindings: Record<string, unknown> = {}): FallbackSession {
  const noop = () => undefined;
  const mockQuery = (_name: unknown, _params?: unknown, fallback?: unknown) => ({
    data: fallback,
    loading: false,
    status: "idle",
    error: undefined,
    refetch: noop,
  });
  const rootEnv = createBaseSafeEnv({
    ...bindings,
    useState: (init: unknown) => [init, noop],
    useQuery: mockQuery,
    DIL: {
      useState: (init: unknown) => [init, noop],
      useQuery: mockQuery,
    },
    GenUI: new Proxy({}, { get: () => noop }),
  });

  const tryEval = (expr: string, env: SafeEnv): { ok: boolean; value: unknown } => {
    try {
      const value = evaluateSafeExpr(expr, env, { maxSteps: 1_200, strictReferences: false });
      return { ok: true, value };
    } catch {
      return { ok: false, value: undefined };
    }
  };

  const tryExecStmt = (code: string, env: SafeEnv) => {
    const rewritten = code.replace(/\bDIL\.useState\s*\(/g, "useState(");
    const stateMatch = rewritten.match(
      /^(?:const|let|var)\s+\[\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\]\s*=\s*useState\(([\s\S]*)\)\s*;?$/,
    );
    if (stateMatch) {
      const [, name, setter, initRaw] = stateMatch;
      const initRes = initRaw.trim() ? tryEval(`[${initRaw}]`, env) : { ok: true, value: [undefined] };
      const initVal = Array.isArray(initRes.value) ? initRes.value[0] : undefined;
      env.define(name, initVal, true);
      env.define(setter, noop, false);
      return;
    }
    try {
      executeSafeProgram(code, env, { maxSteps: 1_200, strictReferences: false });
    } catch {
      // Isolate bad or infinite-loop statements so remaining fallback prose still renders!
    }
  };

  const evalProp = (prop: ExprValue | undefined, env: SafeEnv): unknown => {
    if (!prop) return undefined;
    if (prop.kind === "literal") return prop.value;
    return tryEval(prop.code, env).value;
  };

  const walkSeq = (seq: Node[], env: SafeEnv, isolateScope = true): string => {
    const childEnv = isolateScope ? new SafeEnv(env) : env;
    let out = "";
    for (const n of seq) {
      if (n.type === "body") {
        tryExecStmt(n.code, childEnv);
      } else {
        out += walk(n, childEnv);
      }
    }
    return out;
  };

  const walk = (node: Node, env: SafeEnv): string => {
    switch (node.type) {
      case "text":
        return node.value;
      case "interp": {
        const res = tryEval(node.expr, env);
        if (!res.ok || res.value == null || typeof res.value === "function") return "";
        return String(res.value);
      }
      case "bold":
        return `**${walkSeq(node.children, env)}**`;
      case "italic":
        return `*${walkSeq(node.children, env)}*`;
      case "code":
        return `\`${node.value}\``;
      case "link":
        return `[${walkSeq(node.children, env)}](${node.href})`;
      case "codeblock":
        return `\`\`\`${node.lang}\n${node.code}\n\`\`\`\n\n`;
      case "blockquote": {
        const inner = walkSeq(node.children, env).trim();
        return inner ? `${inner.split("\n").map((l) => `> ${l}`).join("\n")}\n\n` : "";
      }
      case "hr":
        return "---\n\n";
      case "md_table": {
        const cols = node.columns.map((c) => walkSeq(c, env).trim());
        const rows = node.rows.map((r) => r.map((c) => walkSeq(c, env).trim()));
        return formatGfmTable(cols, rows);
      }
      case "heading":
        return `${"#".repeat(node.level)} ${walkSeq(node.children, env)}\n\n`;
      case "paragraph":
        return `${walkSeq(node.children, env)}\n\n`;
      case "list":
        return (
          node.items
            .map((item, i) => `${node.ordered ? `${i + 1}.` : "-"} ${walkSeq(item, env).trim()}`)
            .join("\n") + "\n\n"
        );
      case "body":
        tryExecStmt(node.code, env);
        return "";
      case "if": {
        for (const branch of node.branches) {
          if (branch.test == null) {
            return walkSeq(branch.children, env);
          }
          const cond = tryEval(branch.test, env);
          if (cond.ok && Boolean(cond.value)) {
            return walkSeq(branch.children, env);
          }
          if (!cond.ok) {
            return walkSeq(branch.children, env);
          }
        }
        return "";
      }
      case "each": {
        const listRes = tryEval(node.list, env);
        if (!listRes.ok || !Array.isArray(listRes.value)) return "";
        return listRes.value
          .slice(0, 50)
          .map((item, idx) => {
            const iterEnv = new SafeEnv(env);
            iterEnv.define(node.item, item, false);
            if (node.index) iterEnv.define(node.index, idx, false);
            return walkSeq(node.children, iterEnv);
          })
          .join("");
      }
      case "element": {
        if (node.tag === "AsyncImage") return "[图片]\n\n";
        if (node.tag === "AppBlock") {
          return `> [交互组件：${String(evalProp(node.props.title, env) ?? "AppBlock")}]\n\n`;
        }
        if (
          node.tag === "slider" ||
          node.tag === "button" ||
          node.tag === "checkbox" ||
          node.tag === "switch"
        ) {
          return "";
        }
        if (node.tag === "table") {
          const cols = evalProp(node.props.columns, env);
          const rows = evalProp(node.props.rows, env);
          if (Array.isArray(cols) && Array.isArray(rows)) {
            return formatGfmTable(
              cols.map((c) => String(c ?? "")),
              rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")) : [])),
            );
          }
        }
        if (node.tag === "stat") {
          const label = evalProp(node.props.label, env);
          const val = evalProp(node.props.value, env);
          const hint = evalProp(node.props.hint, env);
          if (label != null || val != null) {
            return `- **${String(label ?? "指标")}**：${String(val ?? "")}${hint ? `（${String(hint)}）` : ""}\n`;
          }
        }
        if (node.tag === "badge") {
          const txt = walkSeq(node.children, env).trim();
          return txt ? `[${txt}] ` : "";
        }
        if (node.tag === "text" || node.tag === "title" || node.tag === "caption") {
          const txt = walkSeq(node.children, env).trim();
          return txt ? `${txt}\n\n` : "";
        }
        if (node.tag === "cite") {
          const t = String(evalProp(node.props.title, env) ?? evalProp(node.props.domain, env) ?? "来源");
          const u = String(evalProp(node.props.url, env) ?? "");
          return u ? `[${t}](${u}) ` : `[${t}] `;
        }
        return walkSeq(node.children, env);
      }
      default:
        return "";
    }
  };

  return {
    commit(nodes: Node[]): string {
      return walkSeq(nodes, rootEnv, false);
    },
    renderTail(nodes: Node[]): string {
      return walkSeq(nodes, rootEnv, true);
    },
  };
}

export function renderHighFidelityFallbackMarkdown(
  nodes: Node[],
  bindings: Record<string, unknown> = {},
): string {
  const session = createFallbackSession(bindings);
  return session.renderTail(nodes).replace(/\n{3,}/g, "\n\n").trim();
}

function formatGfmTable(columns: string[], rows: string[][]): string {
  if (!columns.length) return "";
  const header = `| ${columns.join(" | ")} |`;
  const sep = `| ${columns.map(() => "---").join(" | ")} |`;
  const body = rows.map((r) => `| ${columns.map((_, i) => r[i] ?? "").join(" | ")} |`).join("\n");
  return `${header}\n${sep}${body ? `\n${body}` : ""}\n\n`;
}

export function programFingerprint(code: string): string {
  return code.replace(/\s+/g, " ").trim();
}
