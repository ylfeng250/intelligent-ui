import { CATALOG, headingSize } from "../shared/catalog.ts";
import type { AppData, ComponentCatalog } from "../shared/types.ts";
import type { Node } from "../compiler/ast.ts";
import { parseDil } from "../compiler/parse.ts";
type VNode = {
  type: string;
  props: Record<string, unknown>;
  children: Array<VNode | string | number>;
  key: string;
};

export type MdxScope = Record<string, unknown>;

export type MdxEvalHooks = {
  useState: (initial: unknown, key: string) => [unknown, (value: unknown) => void];
  GenUI: {
    issueNewTurn: (text: unknown) => void;
    copy: (text: unknown) => void;
    openUrl: (url: unknown) => void;
  };
  catalog?: ComponentCatalog;
};

export function evaluateMdx(source: string, appData: AppData, hooks: MdxEvalHooks): VNode {
  const catalog = hooks.catalog ?? CATALOG;
  const parsed = parseDil(source);
  const scope: MdxScope = {
    Math,
    String,
    Number,
    Boolean,
    JSON,
    GenUI: hooks.GenUI,
    ...(appData.opGenui.modelDataBindings ?? {}),
  };

  const statements = collectStatements(parsed.nodes);
  for (const statement of statements) {
    runStatement(statement, scope, hooks);
  }

  const children = renderNodes(parsed.nodes.filter((node) => node.type !== "body"), scope, catalog);
  return { type: "fragment", props: {}, children, key: "root" };
}

function collectStatements(nodes: Node[]): string[] {
  const out: string[] = [];
  for (const node of nodes) {
    if (node.type === "body") out.push(node.code);
    if (node.type === "element") out.push(...collectStatements(node.children));
    if (node.type === "if") node.branches.forEach((branch) => out.push(...collectStatements(branch.children)));
    if (node.type === "each") out.push(...collectStatements(node.children));
  }
  return out;
}

function runStatement(code: string, scope: MdxScope, hooks: MdxEvalHooks) {
  const stateMatch = code.match(/^(?:const|let|var)\s+\[(\w+),\s*(\w+)\]\s*=\s*useState\(([\s\S]*)\)\s*;?$/);
  if (stateMatch) {
    const [, name, setter, initialExpr] = stateMatch;
    const initial = initialExpr.trim() ? evalExpr(initialExpr, scope) : undefined;
    const [value, setValue] = hooks.useState(initial, name);
    scope[name] = value;
    scope[setter] = setValue;
    return;
  }
  const assignMatch = code.match(/^(?:const|let|var)\s+(\w+)\s*=\s*([\s\S]+?);?$/);
  if (assignMatch) {
    scope[assignMatch[1]] = evalExpr(assignMatch[2], scope);
    return;
  }
  execStmt(code, scope);
}

function renderNodes(nodes: Node[], scope: MdxScope, catalog: ComponentCatalog): Array<VNode | string | number> {
  const out: Array<VNode | string | number> = [];
  for (const node of nodes) {
    const rendered = renderNode(node, scope, catalog);
    if (rendered == null) continue;
    if (Array.isArray(rendered)) out.push(...rendered);
    else out.push(rendered);
  }
  return out;
}

function renderNode(node: Node, scope: MdxScope, catalog: ComponentCatalog): VNode | string | number | Array<VNode | string | number> | null {
  switch (node.type) {
    case "text":
      return node.value;
    case "interp":
      return stringify(evalExpr(node.expr, scope));
    case "bold":
      return { type: "bold", props: {}, children: renderNodes(node.children, scope, catalog), key: "bold" };
    case "italic":
      return { type: "italic", props: {}, children: renderNodes(node.children, scope, catalog), key: "italic" };
    case "code":
      return { type: "code", props: {}, children: [node.value], key: "code" };
    case "heading":
      return { type: "title", props: { size: headingSize(node.level) }, children: renderNodes(node.children, scope, catalog), key: "heading" };
    case "paragraph":
      return { type: "text", props: {}, children: renderNodes(node.children, scope, catalog), key: "p" };
    case "list":
      return {
        type: "list",
        props: {},
        children: node.items.map((item, i) => ({ type: "item", props: {}, children: renderNodes(item, scope, catalog), key: `item-${i}` })),
        key: "list",
      };
    case "if": {
      for (const branch of node.branches) {
        if (branch.test == null || evalExpr(branch.test, scope)) return renderNodes(branch.children, scope, catalog);
      }
      return null;
    }
    case "each": {
      const list = evalExpr(node.list, scope);
      if (!Array.isArray(list)) return null;
      return list.flatMap((item, i) => {
        const next = { ...scope, [node.item]: item };
        if (node.index) next[node.index] = i;
        return renderNodes(node.children, next, catalog);
      });
    }
    case "element":
      return renderElement(node, scope, catalog);
    default:
      return null;
  }
}

function renderElement(node: Extract<Node, { type: "element" }>, scope: MdxScope, catalog: ComponentCatalog): VNode | Array<VNode | string | number> | null {
  const schema = catalog[node.tag];
  if (!schema) return renderNodes(node.children, scope, catalog);
  const props: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(node.props)) {
    if (!schema.props[name]) continue;
    props[name] = value.kind === "literal" ? value.value : evalExpr(value.code, scope);
  }
  return {
    type: node.tag,
    props,
    children: schema.void ? [] : renderNodes(node.children, scope, catalog),
    key: node.tag,
  };
}

function evalExpr(code: string, scope: MdxScope): unknown {
  const names = Object.keys(scope);
  try {
    return new Function(...names, `"use strict"; return (${code});`)(...names.map((name) => scope[name]));
  } catch {
    return undefined;
  }
}

function execStmt(code: string, scope: MdxScope) {
  const names = Object.keys(scope);
  try {
    new Function(...names, `"use strict"; ${code}`)(...names.map((name) => scope[name]));
  } catch {
    // ignore broken statements during streaming
  }
}

function stringify(value: unknown): string {
  if (value == null) return "";
  return String(value);
}
