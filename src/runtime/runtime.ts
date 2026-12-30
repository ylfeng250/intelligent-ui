import type { AppData, ComponentCatalog, UIOp } from "../shared/types.ts";
import { emptyAppData } from "../shared/types.ts";
import { evaluateMdx } from "./mdx-eval.ts";

export type VNode = {
  type: string;
  props: Record<string, unknown>;
  children: Array<VNode | string | number>;
  key: string;
};

type HostNode = {
  id: number;
  type: string;
  text?: string;
  props: Record<string, unknown>;
  children: HostNode[];
};

export type RuntimeHooks = {
  onOps: (ops: UIOp[], meta: { renderMs: number; opCount: number }) => void;
  onAction: (name: string, payload: unknown) => void;
  onError?: (message: string) => void;
};

export function createRuntime(hooks: RuntimeHooks) {
  const state = new Map<string, unknown>();
  const setters = new Map<string, (value: unknown) => void>();
  let constants: Record<string, string> = {};
  let appData: AppData = emptyAppData();
  let activeCatalog: ComponentCatalog | undefined;
  let lastProgram = "";
  let lastMdx = "";
  let mode: "js" | "mdx" = "js";
  let prevTree: HostNode | null = null;
  let nextId = 1;
  let fnSeq = 0;
  const fns = new Map<number, (...args: unknown[]) => unknown>();
  let hookCursor = 0;
  let rendering = false;
  let pendingRerender = false;

  const DIL = {
    useState(initial: unknown, opts?: { key?: string }) {
      const key = opts?.key ?? `anon:${hookCursor}`;
      hookCursor += 1;
      if (!state.has(key)) state.set(key, typeof initial === "function" ? (initial as () => unknown)() : initial);
      if (!setters.has(key)) {
        setters.set(key, (value: unknown) => {
          const prev = state.get(key);
          const next = typeof value === "function" ? (value as (p: unknown) => unknown)(prev) : value;
          state.set(key, next);
          rerender();
        });
      }
      return [state.get(key), setters.get(key)];
    },
    useConstants() {
      return constants;
    },
    useAppData(selector?: (data: AppData) => unknown) {
      return selector ? selector(appData) : appData;
    },
    render(node: unknown) {
      pendingTree = normalize(node, "root");
    },
  };

  let pendingTree: VNode | null = null;

  const __dil = {
    Fragment: "fragment",
    jsx(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) {
      if (typeof type === "function") {
        return (type as (p: Record<string, unknown>) => unknown)({ ...(props ?? {}), children: flatten(children) });
      }
      return {
        type: String(type),
        props: props ?? {},
        children: flatten(children),
      };
    },
  };

  const GenUI = {
    issueNewTurn(text: unknown) {
      hooks.onAction("issueNewTurn", String(text ?? ""));
    },
    copy(text: unknown) {
      hooks.onAction("copy", String(text ?? ""));
    },
    openUrl(url: unknown) {
      hooks.onAction("openUrl", String(url ?? ""));
    },
  };

  function flatten(children: unknown[]): Array<VNode | string | number> {
    const out: Array<VNode | string | number> = [];
    for (const child of children) {
      if (child == null || child === false) continue;
      if (Array.isArray(child)) out.push(...flatten(child));
      else if (typeof child === "string" || typeof child === "number") out.push(child);
      else if (typeof child === "object" && child && "type" in (child as VNode)) out.push(child as VNode);
    }
    return out;
  }

  function normalize(node: unknown, key: string): VNode | null {
    if (node == null || node === false) return null;
    if (typeof node === "string" || typeof node === "number") {
      return { type: "text", props: {}, children: [node], key };
    }
    if (Array.isArray(node)) {
      return { type: "fragment", props: {}, children: flatten(node), key };
    }
    const raw = node as { type: string; props?: Record<string, unknown>; children?: unknown[] };
    if (raw.type === "text") {
      return { type: "text", props: raw.props ?? {}, children: [flattenText(raw.children ?? [])], key };
    }
    const children = flatten(raw.children ?? []).map((child, i) => {
      if (typeof child === "string" || typeof child === "number") {
        return { type: "text", props: {}, children: [String(child)], key: `${key}.${i}` } as VNode;
      }
      return normalize(child, `${key}.${i}`)!;
    }).filter(Boolean);
    return { type: raw.type, props: raw.props ?? {}, children, key };
  }

  function serializeProps(props: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (typeof v === "function") {
        const id = fnSeq++;
        fns.set(id, v as (...args: unknown[]) => unknown);
        out[k] = { __fn: id };
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function toHost(node: VNode, existing?: HostNode | null): HostNode {
    const reuse = existing && existing.type === node.type ? existing : null;
    const host: HostNode = {
      id: reuse?.id ?? nextId++,
      type: node.type,
      props: serializeProps(node.props),
      children: [],
    };
    if (node.type === "text") {
      host.text = flattenText(node.children);
      return host;
    }
    node.children.forEach((child, i) => {
      const childNode = typeof child === "string" || typeof child === "number"
        ? ({ type: "text", props: {}, children: [String(child)], key: `${node.key}.${i}` } as VNode)
        : child;
      host.children.push(toHost(childNode, reuse?.children[i]));
    });
    return host;
  }

  function diff(prev: HostNode | null, next: HostNode | null, parent: number, index: number, ops: UIOp[]) {
    if (!prev && next) {
      mount(next, parent, index, ops);
      return;
    }
    if (prev && !next) {
      ops.push({ op: "REMOVE", id: prev.id });
      return;
    }
    if (!prev || !next) return;
    if (prev.type !== next.type) {
      ops.push({ op: "REMOVE", id: prev.id });
      mount(next, parent, index, ops);
      return;
    }
    if (next.type === "text" && prev.text !== next.text) {
      ops.push({ op: "TEXT", id: next.id, text: next.text ?? "" });
    }
    if (!shallowEqual(prev.props, next.props)) {
      ops.push({ op: "SET", id: next.id, props: next.props });
    }
    const max = Math.max(prev.children.length, next.children.length);
    for (let i = 0; i < max; i += 1) {
      diff(prev.children[i] ?? null, next.children[i] ?? null, next.id, i, ops);
    }
  }

  function mount(node: HostNode, parent: number, index: number, ops: UIOp[]) {
    ops.push({ op: "CREATE", id: node.id, type: node.type, text: node.text });
    if (Object.keys(node.props).length) ops.push({ op: "SET", id: node.id, props: node.props });
    ops.push({ op: "PLACE", id: node.id, parent, index });
    node.children.forEach((child, i) => mount(child, node.id, i, ops));
  }

  function commitTree(): boolean {
    if (!pendingTree) return false;
    const nextHost = toHost(pendingTree, prevTree);
    const ops: UIOp[] = [];
    const t0 = now();
    if (!prevTree) mount(nextHost, 0, 0, ops);
    else diff(prevTree, nextHost, 0, 0, ops);
    prevTree = nextHost;
    hooks.onOps(ops, { renderMs: now() - t0, opCount: ops.length });
    return true;
  }

  function execute(code: string): boolean {
    hookCursor = 0;
    fnSeq = 0;
    fns.clear();
    pendingTree = null;
    try {
      const runner = new Function("DIL", "__dil", "GenUI", code);
      runner(DIL, __dil, GenUI);
      return commitTree();
    } catch (error) {
      hooks.onError?.(error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  function executeMdx(source: string): boolean {
    hookCursor = 0;
    fnSeq = 0;
    fns.clear();
    pendingTree = null;
    try {
      pendingTree = evaluateMdx(source, appData, {
        useState(initial, key) {
          return DIL.useState(initial, { key }) as [unknown, (value: unknown) => void];
        },
        GenUI,
        catalog: activeCatalog,
      });
      return commitTree();
    } catch (error) {
      hooks.onError?.(error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  function rerender() {
    if (rendering) {
      pendingRerender = true;
      return;
    }
    if (mode === "mdx") {
      if (!lastMdx) return;
      rendering = true;
      executeMdx(lastMdx);
      rendering = false;
    } else {
      if (!lastProgram) return;
      rendering = true;
      execute(lastProgram);
      rendering = false;
    }
    if (pendingRerender) {
      pendingRerender = false;
      rerender();
    }
  }

  return {
    load(code: string, nextConstants: Record<string, string>, nextAppData: AppData) {
      mode = "js";
      constants = nextConstants;
      appData = nextAppData ?? emptyAppData();
      const ok = execute(code);
      if (ok) lastProgram = code;
      return ok;
    },
    setCatalog(catalog?: ComponentCatalog) {
      activeCatalog = catalog;
    },
    loadMdx(source: string, nextAppData: AppData, catalog?: ComponentCatalog) {
      mode = "mdx";
      if (catalog) activeCatalog = catalog;
      appData = nextAppData ?? emptyAppData();
      const ok = executeMdx(source);
      if (ok) lastMdx = source;
      return ok;
    },
    updateData(nextConstants: Record<string, string>, nextAppData: AppData) {
      constants = nextConstants;
      appData = nextAppData ?? appData;
      if (mode === "mdx") return lastMdx ? executeMdx(lastMdx) : false;
      if (lastProgram) return execute(lastProgram);
      return false;
    },
    dispatch(fnId: number, args: unknown[]) {
      const fn = fns.get(fnId);
      if (!fn) return;
      fn(...args);
    },
    reset() {
      state.clear();
      setters.clear();
      prevTree = null;
      lastProgram = "";
      lastMdx = "";
      mode = "js";
      nextId = 1;
    },
    getState() {
      return Object.fromEntries(state.entries());
    },
    restoreState(next: Record<string, unknown>) {
      for (const [key, value] of Object.entries(next ?? {})) state.set(key, value);
    },
  };
}

function flattenText(children: unknown[]): string {
  return children
    .map((child) => {
      if (child == null || child === false) return "";
      if (typeof child === "string" || typeof child === "number") return String(child);
      if (typeof child === "object" && child && "children" in (child as VNode)) {
        return flattenText((child as VNode).children);
      }
      return "";
    })
    .join("");
}

function shallowEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
