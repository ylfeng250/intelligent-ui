import { CATALOG, headingSize } from "../shared/catalog.ts";
import type { AppData, ComponentCatalog } from "../shared/types.ts";
import type { Node } from "../compiler/ast.ts";
import { literalMatches } from "../compiler/compile.ts";
import { parseDil } from "../compiler/parse.ts";
import {
  createBaseSafeEnv,
  evaluateSafeExpr,
  executeSafeProgram,
  markSafeCallable,
  SafeEnv,
  WatchdogStepError,
} from "./safe-expr.ts";

type EvalVNode = {
  type: string;
  props: Record<string, unknown>;
  children: Array<EvalVNode | string | number>;
  key: string;
};

export type MdxEvalHooks = {
  useState: (
    initial: unknown,
    key: string,
    opts?: { sensitive?: boolean; setterName?: string },
  ) => [unknown, (value: unknown) => void];
  useQuery?: (name: unknown, params?: unknown, fallback?: unknown) => unknown;
  GenUI: Record<string, unknown>;
  catalog?: ComponentCatalog;
};

export function evaluateMdx(source: string, appData: AppData, hooks: MdxEvalHooks): EvalVNode {
  const catalog = hooks.catalog ?? CATALOG;
  const parsed = parseDil(source, catalog);
  const frozenBindings = freezePlainBindings(appData.opGenui.modelDataBindings ?? {});
  const useQueryFn = markSafeCallable((name: unknown, params?: unknown, fallback?: unknown) =>
    hooks.useQuery
      ? hooks.useQuery(name, params, fallback)
      : Object.freeze({ data: fallback, loading: false, status: "idle", error: undefined }),
  );
  const rootEnv = createBaseSafeEnv({
    GenUI: hooks.GenUI,
    useQuery: useQueryFn,
    DIL: Object.freeze({ useQuery: useQueryFn }),
    ...frozenBindings,
  });

  const children = renderSequence(parsed.nodes, rootEnv, hooks, catalog, "r", true);
  return { type: "fragment", props: {}, children, key: "root" };
}

function freezePlainBindings(bindings: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(bindings)) {
    out[k] = deepFreezeClone(v);
  }
  return out;
}

function deepFreezeClone(val: unknown, depth = 0): unknown {
  if (depth > 8 || val == null || typeof val !== "object") return val;
  if (Array.isArray(val)) {
    return Object.freeze(val.map((item) => deepFreezeClone(item, depth + 1)));
  }
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    copy[k] = deepFreezeClone(v, depth + 1);
  }
  return Object.freeze(copy);
}

function runStatement(code: string, env: SafeEnv, hooks: MdxEvalHooks, allowHooks: boolean) {
  const stateMatch = code.match(
    /^(?:const|let|var)\s+\[\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\]\s*=\s*(?:DIL\.)?useState\(([\s\S]*)\)\s*;?$/,
  );
  if (stateMatch && allowHooks) {
    const [, name, setter, initialExpr] = stateMatch;
    const argsVal = initialExpr.trim() ? safeEval(`[${initialExpr}]`, env) : [undefined];
    const arr = Array.isArray(argsVal) ? argsVal : [undefined];
    const initial = arr[0];
    const rawOpts = arr[1] && typeof arr[1] === "object" ? (arr[1] as { sensitive?: boolean }) : undefined;
    const [value, setValue] = hooks.useState(initial, name, {
      sensitive: rawOpts?.sensitive,
      setterName: setter,
    });
    env.define(name, value, false);
    env.define(setter, setValue, false);
    return;
  }

  const assignMatch = code.match(/^(?:const|let|var)\s+([A-Za-z_][\w]*)\s*=\s*([\s\S]+?);?$/);
  if (assignMatch) {
    env.define(assignMatch[1], safeEval(assignMatch[2], env), !code.trimStart().startsWith("const"));
    return;
  }

  try {
    executeSafeProgram(code, env, { strictReferences: true });
  } catch (err) {
    if (err instanceof WatchdogStepError) throw err;
    // Isolate partial or broken derived statements so sibling UI nodes still render
  }
}

function renderSequence(
  nodes: Node[],
  parentEnv: SafeEnv,
  hooks: MdxEvalHooks,
  catalog: ComponentCatalog,
  slotPrefix: string,
  isTopLevel: boolean,
): Array<EvalVNode | string | number> {
  const hasLocalBody = !isTopLevel && nodes.some((n) => n.type === "body");
  const env = hasLocalBody ? new SafeEnv(parentEnv) : parentEnv;
  const out: Array<EvalVNode | string | number> = [];

  nodes.forEach((node, idx) => {
    if (node.type === "body") {
      runStatement(node.code, env, hooks, isTopLevel);
      return;
    }
    const rendered = renderNode(node, env, hooks, catalog, `${slotPrefix}.${idx}`);
    if (rendered == null) return;
    if (Array.isArray(rendered)) out.push(...rendered);
    else out.push(rendered);
  });

  return out;
}

function renderNode(
  node: Node,
  env: SafeEnv,
  hooks: MdxEvalHooks,
  catalog: ComponentCatalog,
  slotKey: string,
): EvalVNode | string | number | Array<EvalVNode | string | number> | null {
  switch (node.type) {
    case "text":
      return node.value;
    case "interp":
      return stringify(safeEval(node.expr, env));
    case "bold":
      return {
        type: "bold",
        props: {},
        children: renderSequence(node.children, env, hooks, catalog, slotKey, false),
        key: slotKey,
      };
    case "italic":
      return {
        type: "italic",
        props: {},
        children: renderSequence(node.children, env, hooks, catalog, slotKey, false),
        key: slotKey,
      };
    case "code":
      return { type: "code", props: {}, children: [node.value], key: slotKey };
    case "link":
      return {
        type: "link",
        props: { href: node.href, ...(node.title ? { title: node.title } : {}) },
        children: renderSequence(node.children, env, hooks, catalog, slotKey, false),
        key: slotKey,
      };
    case "codeblock":
      return {
        type: "codeblock",
        props: { lang: node.lang, code: node.code },
        children: [],
        key: slotKey,
      };
    case "blockquote":
      return {
        type: "blockquote",
        props: {},
        children: renderSequence(node.children, env, hooks, catalog, slotKey, false),
        key: slotKey,
      };
    case "hr":
      return { type: "divider", props: {}, children: [], key: slotKey };
    case "md_table": {
      const columns = node.columns.map((cell) => renderInlineText(cell, env, hooks, catalog));
      const rows = node.rows.map((r) => r.map((cell) => renderInlineText(cell, env, hooks, catalog)));
      return {
        type: "table",
        props: { columns, rows },
        children: [],
        key: slotKey,
      };
    }
    case "heading":
      return {
        type: "title",
        props: { size: headingSize(node.level) },
        children: renderSequence(node.children, env, hooks, catalog, slotKey, false),
        key: slotKey,
      };
    case "paragraph":
      return {
        type: "text",
        props: {},
        children: renderSequence(node.children, env, hooks, catalog, slotKey, false),
        key: slotKey,
      };
    case "list":
      return {
        type: "list",
        props: node.ordered ? { ordered: true } : {},
        children: node.items.map((item, i) => ({
          type: "item",
          props: {},
          children: renderSequence(item, env, hooks, catalog, `${slotKey}.i${i}`, false),
          key: `${slotKey}.i${i}`,
        })),
        key: slotKey,
      };
    case "if": {
      for (let idx = 0; idx < node.branches.length; idx += 1) {
        const branch = node.branches[idx];
        if (branch.test == null || Boolean(safeEval(branch.test, env))) {
          return renderSequence(branch.children, env, hooks, catalog, `${slotKey}.b${idx}`, false);
        }
      }
      return null;
    }
    case "each": {
      const list = safeEval(node.list, env);
      if (!Array.isArray(list)) return null;
      return list.flatMap((item, i) => {
        const iterEnv = new SafeEnv(env);
        iterEnv.define(node.item, item, false);
        if (node.index) iterEnv.define(node.index, i, false);
        const nonBody = node.children.filter((c) => c.type !== "body");
        if (node.children.length === 1 && nonBody.length === 1 && nonBody[0].type === "element") {
          return renderElement(nonBody[0], iterEnv, hooks, catalog, `${slotKey}.e`, String(i)) ?? [];
        }
        return renderSequence(node.children, iterEnv, hooks, catalog, `${slotKey}.e:${i}`, false);
      });
    }
    case "element":
      return renderElement(node, env, hooks, catalog, slotKey);
    default:
      return null;
  }
}

function renderElement(
  node: Extract<Node, { type: "element" }>,
  env: SafeEnv,
  hooks: MdxEvalHooks,
  catalog: ComponentCatalog,
  slotKey: string,
  defaultKeySuffix?: string,
): EvalVNode | Array<EvalVNode | string | number> | null {
  const schema = catalog[node.tag];
  if (!schema) return renderSequence(node.children, env, hooks, catalog, slotKey, false);

  let resolvedKey = defaultKeySuffix != null ? `${slotKey}:${defaultKeySuffix}` : slotKey;
  if (node.keyProp) {
    const kVal =
      node.keyProp.kind === "literal" ? node.keyProp.value : safeEval(node.keyProp.code, env);
    resolvedKey = `${slotKey}:${String(kVal ?? "")}`;
  }

  const props: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(node.props)) {
    const spec = schema.props[name];
    if (!spec) continue;
    if (value.kind === "literal") {
      // Exact parity with `compile` mode: reject invalid literal types and disallowed enum tokens
      if (!literalMatches(spec.kind, value.value)) continue;
      if (spec.values?.length && typeof value.value === "string" && !spec.values.includes(value.value)) {
        continue;
      }
      props[name] = value.value;
    } else {
      props[name] = safeEval(value.code, env);
    }
  }
  return {
    type: node.tag,
    props,
    children: schema.void ? [] : renderSequence(node.children, env, hooks, catalog, resolvedKey, false),
    key: resolvedKey,
  };
}

function renderInlineText(
  nodes: Node[],
  env: SafeEnv,
  hooks: MdxEvalHooks,
  catalog: ComponentCatalog,
): string {
  return nodes
    .map((n) => {
      if (n.type === "text" || n.type === "code") return n.value;
      if (n.type === "interp") return stringify(safeEval(n.expr, env));
      if (n.type === "bold" || n.type === "italic" || n.type === "link") {
        return renderInlineText(n.children, env, hooks, catalog);
      }
      const r = renderNode(n, env, hooks, catalog, "cell");
      return typeof r === "string" || typeof r === "number" ? String(r) : "";
    })
    .join("");
}

function safeEval(code: string, env: SafeEnv): unknown {
  try {
    return evaluateSafeExpr(code, env, { strictReferences: true });
  } catch (err) {
    if (err instanceof WatchdogStepError) throw err;
    return undefined;
  }
}

function stringify(value: unknown): string {
  if (value == null) return "";
  return String(value);
}
