import { CATALOG, headingSize } from "../shared/catalog.ts";
import type { AsyncRequest, CompiledProgram, ComponentCatalog, Diagnostic } from "../shared/types.ts";
import { emptyAppData } from "../shared/types.ts";
import type { ExprValue, Node } from "./ast.ts";
import { parseDil } from "./parse.ts";
import { repairPartial } from "./repair.ts";

export type CompileOptions = {
  bindings?: Record<string, unknown>;
  componentResults?: Record<string, unknown>;
  format?: "dil" | "mdx";
  catalog?: ComponentCatalog;
};

export function compileDil(source: string, options: CompileOptions = {}): CompiledProgram {
  const format = options.format ?? "dil";
  const catalog = options.catalog ?? CATALOG;
  const repaired = repairPartial(source, { implicitClose: format === "mdx" });
  const parsed = parseDil(repaired.source);
  const diagnostics: Diagnostic[] = [...parsed.diagnostics];
  const constants: Record<string, string> = {};
  const asyncRequests: AsyncRequest[] = [];
  let constId = 0;
  let stateSeq = 0;

  const addConst = (value: string): string => {
    const key = String(constId);
    constants[key] = value;
    constId += 1;
    return `__dilConstants[${JSON.stringify(key)}]`;
  };

  const emitNodes = (nodes: Node[]): string => {
    const parts = nodes.map((node) => emitNode(node)).filter(Boolean);
    if (parts.length === 0) return "null";
    if (parts.length === 1) return parts[0];
    return `__dil.jsx(__dil.Fragment, null, ${parts.join(", ")})`;
  };

  const emitChildren = (nodes: Node[]): string => {
    const parts = nodes.map((node) => emitNode(node)).filter(Boolean);
    return parts.join(", ");
  };

  const emitNode = (node: Node): string => {
    switch (node.type) {
      case "text":
        return addConst(node.value);
      case "interp":
        return `__dilSafe(() => (${rewriteExpr(node.expr)}), null)`;
      case "bold":
        return `__dil.jsx("bold", null, ${emitChildren(node.children) || addConst("")})`;
      case "italic":
        return `__dil.jsx("italic", null, ${emitChildren(node.children) || addConst("")})`;
      case "code":
        return `__dil.jsx("code", null, ${addConst(node.value)})`;
      case "heading":
        return `__dil.jsx("title", { size: ${JSON.stringify(headingSize(node.level))} }, ${emitChildren(node.children) || addConst("")})`;
      case "paragraph":
        return `__dil.jsx("text", null, ${emitChildren(node.children) || addConst("")})`;
      case "list": {
        const items = node.items
          .map((item) => `__dil.jsx("item", null, ${emitChildren(item) || addConst("")})`)
          .join(", ");
        return `__dil.jsx("list", null, ${items})`;
      }
      case "body":
        return "";
      case "if": {
        const pieces: string[] = [];
        node.branches.forEach((branch, idx) => {
          const body = emitNodes(branch.children);
          if (branch.test == null) pieces.push(idx === 0 ? body : ` : ${body}`);
          else if (idx === 0) pieces.push(`(__dilSafe(() => (${rewriteExpr(branch.test)}), false) ? ${body}`);
          else pieces.push(` : __dilSafe(() => (${rewriteExpr(branch.test)}), false) ? ${body}`);
        });
        if (node.branches.some((b) => b.test != null)) {
          if (!node.branches.some((b) => b.test == null)) pieces.push(" : null");
          return `${pieces.join("")})`;
        }
        return emitNodes(node.branches[0]?.children ?? []);
      }
      case "each": {
        const indexArg = node.index ? `, ${node.index}` : "";
        return `__dilSafe(() => (${rewriteExpr(node.list)}), []).map((${node.item}${node.index ? `, ${node.index}` : ""}) => ${emitNodes(node.children)})`;
      }
      case "element":
        return emitElement(node);
      default:
        return "null";
    }
  };

  const emitElement = (node: Extract<Node, { type: "element" }>): string => {
    const schema = catalog[node.tag];
    if (!schema) {
      diagnostics.push({ code: "unknown_component", message: `unknown component <${node.tag}>` });
      return emitNodes(node.children);
    }
    const propParts: string[] = [];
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
        propParts.push(`${JSON.stringify(name)}: ${JSON.stringify(value.value)}`);
      } else {
        propParts.push(`${JSON.stringify(name)}: __dilSafe(() => (${rewriteExpr(value.code)}), undefined)`);
      }
    }
    if (node.tag === "AsyncImage") {
      const query = literalString(node.props.query) ?? "";
      const id = literalString(node.props.id) ?? `img_${asyncRequests.length}`;
      asyncRequests.push({ id, componentName: "AsyncImage", query });
      if (!node.props.id) propParts.push(`"id": ${JSON.stringify(id)}`);
    }
    const props = propParts.length ? `{ ${propParts.join(", ")} }` : "null";
    const children = schema.void ? "" : emitChildren(node.children);
    return children
      ? `__dilSafe(() => __dil.jsx(${JSON.stringify(node.tag)}, ${props}, ${children}), null)`
      : `__dilSafe(() => __dil.jsx(${JSON.stringify(node.tag)}, ${props}), null)`;
  };

  const bodyLines: string[] = [];
  for (const key of Object.keys(options.bindings ?? {})) {
    if (/^[A-Za-z_][\w]*$/.test(key)) {
      bodyLines.push(`const ${key} = __dilModelDataBindings[${JSON.stringify(key)}] ?? {}`);
    }
  }
  const collectBody = (nodes: Node[]) => {
    for (const node of nodes) {
      if (node.type === "body") bodyLines.push(injectStateKey(rewriteExpr(node.code), () => `anon_${stateSeq++}`));
      if (node.type === "element") collectBody(node.children);
      if (node.type === "if") node.branches.forEach((b) => collectBody(b.children));
      if (node.type === "each") collectBody(node.children);
    }
  };
  collectBody(parsed.nodes);

  const tree = emitNodes(parsed.nodes.filter((n) => n.type !== "body"));
  const code = [
    "function __dilSafe(evaluate, failureValue) {",
    "  try { return evaluate(); } catch { return failureValue; }",
    "}",
    "DIL.render(__dil.jsx(() => {",
    "  const __dilConstants = DIL.useConstants();",
    "  const __dilModelDataBindings = DIL.useAppData((appData) => appData.opGenui?.modelDataBindings ?? {});",
    ...bodyLines.map((line) => `  ${ensureSemi(line)}`),
    `  return ${tree};`,
    '}, { key: "body:2" }));',
  ].join("\n");

  const appData = emptyAppData();
  appData.opGenui.modelDataBindings = options.bindings ?? {};
  appData.opGenui.componentResults = options.componentResults ?? {};

  return {
    code,
    constants,
    fallbackMarkdown: toFallbackMarkdown(parsed.nodes),
    diagnostics,
    recoveryDiagnostics: repaired.diagnostics,
    appData,
    repairedSource: repaired.source,
    asyncRequests,
  };
}

function rewriteExpr(code: string): string {
  return code
    .replace(/\buseState\s*\(/g, "DIL.useState(")
    .replace(/\bDIL\.DIL\.useState\s*\(/g, "DIL.useState(");
}

function injectStateKey(code: string, nextAnon: () => string): string {
  const m = code.match(/^(\s*(?:const|let|var)\s+\[\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\]\s*=\s*)DIL\.useState\(([\s\S]+)\)\s*;?\s*$/);
  if (m) {
    const [, lhs, name, setter, inner] = m;
    if (/,\s*\{\s*key\s*:/.test(inner)) return code;
    return `${lhs}DIL.useState(${inner.trim()}, { key: ${JSON.stringify(name)} })`;
  }
  return code.replace(
    /DIL\.useState\(([^)]*)\)(?!\s*,\s*\{)/g,
    (full, args) => {
      if (full.includes("{ key:")) return full;
      return `DIL.useState(${String(args).trim()}, { key: ${JSON.stringify(nextAnon())} })`;
    },
  );
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function ensureSemi(line: string): string {
  const trimmed = line.trim();
  return trimmed.endsWith(";") ? trimmed : `${trimmed};`;
}

function literalMatches(kind: string, value: unknown): boolean {
  if (kind === "any" || kind === "function") return true;
  if (kind === "boolean") return typeof value === "boolean";
  if (kind === "number") return typeof value === "number";
  if (kind === "string") return typeof value === "string";
  return true;
}

function literalString(value: ExprValue | undefined): string | null {
  if (!value) return null;
  if (value.kind === "literal" && typeof value.value === "string") return value.value;
  return null;
}

function toFallbackMarkdown(nodes: Node[]): string {
  const walk = (node: Node): string => {
    switch (node.type) {
      case "text":
        return node.value;
      case "interp":
        return "";
      case "bold":
        return `**${node.children.map(walk).join("")}**`;
      case "italic":
        return `*${node.children.map(walk).join("")}*`;
      case "code":
        return `\`${node.value}\``;
      case "heading":
        return `${"#".repeat(node.level)} ${node.children.map(walk).join("")}\n\n`;
      case "paragraph":
        return `${node.children.map(walk).join("")}\n\n`;
      case "list":
        return node.items.map((item, i) => `${node.ordered ? `${i + 1}.` : "-"} ${item.map(walk).join("")}`).join("\n") + "\n\n";
      case "body":
        return "";
      case "if":
        return node.branches.map((b) => b.children.map(walk).join("")).join("");
      case "each":
        return "";
      case "element":
        if (node.tag === "AsyncImage") return "[图片]\n\n";
        if (node.tag === "AppBlock") return `> [交互组件：${literalString(node.props.title) ?? "AppBlock"}]\n\n`;
        if (node.tag === "slider" || node.tag === "button" || node.tag === "checkbox" || node.tag === "switch") return "";
        return node.children.map(walk).join("");
      default:
        return "";
    }
  };
  return nodes.map(walk).join("").trim();
}

export function programFingerprint(code: string): string {
  return code.replace(/\s+/g, " ").trim();
}
