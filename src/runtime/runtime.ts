import {
  emptyAppData,
  STATE_DIRTY_META,
  type ActionEnvelope,
  type ActionResultPayload,
  type ActionStatus,
  type AppData,
  type ComponentCatalog,
  type FormRules,
  type FormValidationResult,
  type QueryRequestEnvelope,
  type QueryResultPayload,
  type QueryStatus,
  type UIOp,
} from "../shared/types.ts";
import { validateFormFields } from "../shared/schema.ts";
import { evaluateMdx } from "./mdx-eval.ts";
import {
  createBaseSafeEnv,
  executeSafeProgram,
  getCallableSourceTag,
  markSafeCallable,
} from "./safe-expr.ts";

export type VNode = {
  type: string;
  props: Record<string, unknown>;
  children: Array<VNode | string | number>;
  key: string;
};

type HostNode = {
  id: number;
  key: string;
  type: string;
  text?: string;
  props: Record<string, unknown>;
  children: HostNode[];
};

export type RuntimeHooks = {
  surfaceId?: string;
  onOps: (ops: UIOp[], meta: { renderMs: number; opCount: number }) => void;
  onAction: (name: string, payload: unknown, envelope: ActionEnvelope) => void;
  onQuery?: (request: QueryRequestEnvelope) => void;
  onError?: (message: string) => void;
};

type ActionTrack = {
  status: ActionStatus;
  actionId?: string;
  idempotencyKey?: string;
  result?: unknown;
  error?: string;
};

type QueryTrack = {
  status: QueryStatus;
  queryId?: string;
  seq: number;
  data?: unknown;
  error?: string;
};

const MAX_QUERIES_PER_RENDER = 16;

export function createRuntime(hooks: RuntimeHooks) {
  const surfaceId = hooks.surfaceId ?? "surface";
  const state = new Map<string, unknown>();
  const dirtyKeys = new Set<string>();
  const sensitiveKeys = new Set<string>();
  const setters = new Map<string, (value: unknown) => void>();
  const setterToKey = new WeakMap<Function, string>();
  const setterNameToKey = new Map<string, string>();

  let constants: Record<string, string> = {};
  let appData: AppData = emptyAppData();
  let activeCatalog: ComponentCatalog | undefined;
  let lastProgram = "";
  let lastMdx = "";
  let mode: "js" | "mdx" = "js";
  let prevTree: HostNode | null = null;

  // Monotonic IDs: NEVER reset `fnSeq` or `nextId` across renders, preventing stale click race conditions!
  let nextId = 1;
  let fnSeq = 0;
  const fns = new Map<number, (...args: unknown[]) => unknown>();
  const nodePropFn = new Map<string, { fnId: number; sig: string }>();

  let hookCursor = 0;
  let rendering = false;
  let pendingRerender = false;
  let inUserDispatch = false;
  let actionSeq = 0;
  let querySeq = 0;
  let queriesEmittedThisRender = 0;
  const actionStates = new Map<string, ActionTrack>();
  const queryStates = new Map<string, QueryTrack>();

  const registerUseQuery = (
    rawName: unknown,
    params?: unknown,
    fallback?: unknown,
  ): Readonly<{
    data: unknown;
    loading: boolean;
    status: QueryStatus;
    error: string | undefined;
    refetch: () => void;
  }> => {
    const name = String(rawName ?? "").trim();
    const key = stableQueryKey(name, params);
    let entry = queryStates.get(key);
    if (!entry && name) {
      if (queriesEmittedThisRender >= MAX_QUERIES_PER_RENDER) {
        return Object.freeze({
          data: fallback,
          loading: false,
          status: "error" as const,
          error: `Query limit exceeded (${MAX_QUERIES_PER_RENDER} per render)`,
          refetch: markSafeCallable(() => undefined),
        });
      }
      queriesEmittedThisRender += 1;
      const seq = ++querySeq;
      const queryId = `${surfaceId}_qry_${seq}`;
      entry = {
        status: hooks.onQuery ? "loading" : "idle",
        queryId,
        seq,
        data: fallback,
      };
      queryStates.set(key, entry);
      if (hooks.onQuery) {
        hooks.onQuery({
          queryId,
          surfaceId,
          name,
          params: params ?? {},
          key,
          seq,
          timestamp: Date.now(),
        });
      }
    }
    const current = entry ?? { status: "idle" as const, seq: 0, data: fallback };
    const refetch = markSafeCallable(() => {
      if (!inUserDispatch || !name) return;
      queryStates.delete(key);
      rerender();
    }, `refetch:${name}`);
    return Object.freeze({
      data: current.status === "ok" ? current.data : fallback,
      loading: current.status === "loading",
      status: current.status,
      error: current.error,
      refetch,
    });
  };

  const registerUseState = (
    initial: unknown,
    opts?: { key?: string; sensitive?: boolean; setterName?: string },
  ): [unknown, (value: unknown) => void] => {
    const key = opts?.key ?? `anon:${hookCursor}`;
    hookCursor += 1;
    if (opts?.sensitive) sensitiveKeys.add(key);

    const resolvedInit =
      typeof initial === "function" ? (initial as () => unknown)() : initial;

    // Refresh initial state automatically if a binding arrived late AND the user hasn't touched or hydrated this key
    if (!state.has(key) || !dirtyKeys.has(key)) {
      state.set(key, resolvedInit);
    }

    const expectedSetterName =
      opts?.setterName ?? `set${key[0] ? key[0].toUpperCase() + key.slice(1) : key}`;
    setterNameToKey.set(expectedSetterName, key);

    if (!setters.has(key)) {
      const setter = markSafeCallable((value: unknown) => {
        const prev = state.get(key);
        const next =
          typeof value === "function" ? (value as (p: unknown) => unknown)(prev) : value;
        dirtyKeys.add(key);
        state.set(key, next);
        rerender();
      }, `setter:${key}`);
      setterToKey.set(setter, key);
      setters.set(key, setter);
    }
    return [state.get(key), setters.get(key)!];
  };

  let pendingTree: VNode | null = null;

  const DIL = Object.freeze({
    useState: markSafeCallable(
      (initial: unknown, opts?: { key?: string; sensitive?: boolean }) =>
        registerUseState(initial, opts),
    ),
    useQuery: markSafeCallable(
      (name: unknown, params?: unknown, fallback?: unknown) =>
        registerUseQuery(name, params, fallback),
    ),
    useConstants: markSafeCallable(() => constants),
    useAppData: markSafeCallable((selector?: (data: AppData) => unknown) =>
      typeof selector === "function" ? selector(appData) : appData,
    ),
    useActionState: markSafeCallable((actionName: string) => {
      const entry = actionStates.get(String(actionName)) ?? { status: "idle" as const };
      return { ...entry, pending: entry.status === "pending" };
    }),
    render: markSafeCallable((node: unknown) => {
      pendingTree = normalize(node, "root");
    }),
  });

  const __dil = Object.freeze({
    Fragment: "fragment",
    jsx: markSafeCallable(
      (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => {
        if (typeof type === "function") {
          return (type as (p: Record<string, unknown>) => unknown)({
            ...(props ?? {}),
            children: flatten(children),
          });
        }
        return {
          type: String(type),
          props: props ?? {},
          children: flatten(children),
        };
      },
    ),
  });

  function invokeHostAction(
    name: string,
    rawPayload?: unknown,
    opts?: { idempotencyKey?: string; confirm?: string; validate?: FormValidationResult },
  ): string | undefined {
    // Hard user-gesture enforcement: expressions evaluated during initial/streaming render
    // (`${GenUI.issueNewTurn("auto")}`) can NEVER trigger host actions!
    if (!inUserDispatch) {
      return undefined;
    }
    if (opts?.validate && opts.validate.valid === false) {
      actionStates.set(name, {
        status: "error",
        error: opts.validate.firstError ?? "Validation failed",
      });
      rerender();
      return undefined;
    }
    const existing = actionStates.get(name);
    if (
      existing?.status === "pending" &&
      opts?.idempotencyKey &&
      existing.idempotencyKey === opts.idempotencyKey
    ) {
      return existing.actionId;
    }

    const normalizedPayload =
      name === "copy" || name === "issueNewTurn" || name === "openUrl"
        ? String(rawPayload ?? "")
        : rawPayload;

    const seq = ++actionSeq;
    const actionId = `${surfaceId}_act_${seq}`;
    const envelope: ActionEnvelope = {
      actionId,
      surfaceId,
      name,
      payload: normalizedPayload,
      seq,
      timestamp: Date.now(),
      userGesture: true,
      ...(opts?.idempotencyKey ? { idempotencyKey: String(opts.idempotencyKey) } : {}),
      ...(opts?.confirm ? { confirm: String(opts.confirm) } : {}),
    };

    actionStates.set(name, {
      status: "pending",
      actionId,
      idempotencyKey: envelope.idempotencyKey,
    });

    hooks.onAction(name, normalizedPayload, envelope);
    return actionId;
  }

  const genUiBase: Record<string, unknown> = {
    action: markSafeCallable(
      (
        name: unknown,
        payload?: unknown,
        opts?: { idempotencyKey?: string; confirm?: string; validate?: FormValidationResult },
      ) => invokeHostAction(String(name ?? ""), payload, opts),
    ),
    validate: markSafeCallable(
      (values: unknown, rules: unknown, locale?: unknown) =>
        validateFormFields(
          (values && typeof values === "object" ? values : {}) as Record<string, unknown>,
          (rules && typeof rules === "object" ? rules : {}) as FormRules,
          locale === "zh" ? "zh" : "en",
        ),
    ),
    isPending: markSafeCallable(
      (name: unknown) => actionStates.get(String(name ?? ""))?.status === "pending",
    ),
    status: markSafeCallable(
      (name: unknown) => actionStates.get(String(name ?? ""))?.status ?? "idle",
    ),
    result: markSafeCallable(
      (name: unknown) => actionStates.get(String(name ?? ""))?.result,
    ),
    error: markSafeCallable(
      (name: unknown) => actionStates.get(String(name ?? ""))?.error,
    ),
  };

  const actionFnCache = new Map<string, Function>();

  // Proxy-backed `GenUI` supports built-in actions (`copy`, `issueNewTurn`, `openUrl`)
  // AND any custom action declared in `buildSystemPrompt({ actions })` (e.g. `GenUI.addToCart(sku)`)!
  const GenUI = new Proxy(genUiBase, {
    has(_target, prop) {
      return typeof prop === "string" && prop !== "__proto__" && prop !== "constructor";
    },
    get(target, prop) {
      if (typeof prop !== "string") return undefined;
      if (Object.prototype.hasOwnProperty.call(target, prop)) {
        return target[prop];
      }
      if (prop === "__proto__" || prop === "constructor" || prop === "prototype") {
        return undefined;
      }
      let fn = actionFnCache.get(prop);
      if (!fn) {
        fn = markSafeCallable(
          (
            payload?: unknown,
            opts?: { idempotencyKey?: string; confirm?: string; validate?: FormValidationResult },
          ) => invokeHostAction(prop, payload, opts),
          `GenUI.${prop}`,
        );
        actionFnCache.set(prop, fn);
      }
      return fn;
    },
  });

  function flatten(children: unknown[]): Array<VNode | string | number> {
    const out: Array<VNode | string | number> = [];
    for (const child of children) {
      if (child == null || child === false || child === true) continue;
      if (Array.isArray(child)) out.push(...flatten(child));
      else if (typeof child === "string" || typeof child === "number") out.push(child);
      else if (typeof child === "object" && child && "type" in (child as VNode)) out.push(child as VNode);
    }
    return out;
  }

  function normalize(node: unknown, fallbackKey: string): VNode | null {
    if (node == null || node === false || node === true) return null;
    if (typeof node === "string" || typeof node === "number") {
      return { type: "text", props: {}, children: [node], key: fallbackKey };
    }
    if (Array.isArray(node)) {
      return { type: "fragment", props: {}, children: flatten(node), key: fallbackKey };
    }
    const raw = node as { type: string; props?: Record<string, unknown>; key?: string; children?: unknown[] };
    const rawProps = { ...(raw.props ?? {}) };
    let key = fallbackKey;
    if (typeof rawProps.__k === "string" && rawProps.__k) {
      key = rawProps.__k;
      delete rawProps.__k;
    } else if (typeof raw.key === "string" && raw.key) {
      key = raw.key;
    }
    if (rawProps.key != null) {
      key = `${key}:${String(rawProps.key)}`;
      delete rawProps.key;
    }

    const rawChildren = flatten(raw.children ?? []);
    if (raw.type === "text" && !rawChildren.some((c) => typeof c === "object" && c !== null)) {
      return { type: "text", props: rawProps, children: [flattenText(rawChildren)], key };
    }
    const children = flatten(raw.children ?? [])
      .map((child, i) => {
        if (typeof child === "string" || typeof child === "number") {
          return { type: "text", props: {}, children: [String(child)], key: `${key}.t${i}` } as VNode;
        }
        return normalize(child, `${key}.${i}`)!;
      })
      .filter(Boolean);
    return { type: raw.type, props: rawProps, children, key };
  }

  function detectSensitiveInputBinding(nodeType: string, props: Record<string, unknown>) {
    if (nodeType !== "input") return;
    if (props.type !== "password" && props.sensitive !== true) return;
    const handler = props.onChange;
    if (typeof handler !== "function") return;

    const directKey = setterToKey.get(handler);
    if (directKey) {
      sensitiveKeys.add(directKey);
      return;
    }
    const src = getCallableSourceTag(handler);
    if (src) {
      for (const [setterName, stateKey] of setterNameToKey.entries()) {
        if (new RegExp(`\\b${escapeRegExp(setterName)}\\s*\\(`).test(src)) {
          sensitiveKeys.add(stateKey);
        }
      }
    }
  }

  function serializeProps(
    hostId: number,
    nodeType: string,
    props: Record<string, unknown>,
  ): Record<string, unknown> {
    detectSensitiveInputBinding(nodeType, props);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (k === "sensitive") continue;
      if (typeof v === "function") {
        const slot = `${hostId}:${k}`;
        const sig = getCallableSourceTag(v) ?? `${nodeType}.${k}`;
        const prev = nodePropFn.get(slot);
        let fnId: number;
        if (prev && prev.sig === sig) {
          fnId = prev.fnId;
        } else {
          if (prev) fns.delete(prev.fnId);
          fnId = fnSeq++;
          nodePropFn.set(slot, { fnId, sig });
        }
        fns.set(fnId, v as (...args: unknown[]) => unknown);
        out[k] = { __fn: fnId };
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function releaseNodeHandlers(node: HostNode) {
    const prefix = `${node.id}:`;
    for (const [slot, entry] of nodePropFn.entries()) {
      if (slot.startsWith(prefix)) {
        fns.delete(entry.fnId);
        nodePropFn.delete(slot);
      }
    }
    for (const child of node.children) {
      releaseNodeHandlers(child);
    }
  }

  function toHost(node: VNode, existing?: HostNode | null): HostNode {
    const reuse = existing && existing.type === node.type ? existing : null;
    const id = reuse?.id ?? nextId++;
    const host: HostNode = {
      id,
      key: node.key,
      type: node.type,
      props: serializeProps(id, node.type, node.props),
      children: [],
    };
    if (node.type === "text" && !node.children.some((c) => typeof c === "object" && c !== null)) {
      host.text = flattenText(node.children);
      return host;
    }

    // Build key-indexed pool of previous children so conditional `{#if}` insertions
    // and keyed `{#each}` list reorders preserve sibling `<input>` DOM nodes & focus!
    const prevByKey = new Map<string, HostNode>();
    const usedPrevIds = new Set<number>();
    if (reuse) {
      for (const prevChild of reuse.children) {
        if (!prevByKey.has(prevChild.key)) {
          prevByKey.set(prevChild.key, prevChild);
        }
      }
    }

    node.children.forEach((child, i) => {
      const childNode =
        typeof child === "string" || typeof child === "number"
          ? ({ type: "text", props: {}, children: [String(child)], key: `${node.key}.t${i}` } as VNode)
          : child;
      let match = prevByKey.get(childNode.key) ?? null;
      if (match && (usedPrevIds.has(match.id) || match.type !== childNode.type)) {
        match = null;
      }
      if (match) usedPrevIds.add(match.id);
      host.children.push(toHost(childNode, match));
    });
    return host;
  }

  function diffRoot(prev: HostNode, next: HostNode, ops: UIOp[]) {
    if (prev.id !== next.id || prev.type !== next.type) {
      releaseNodeHandlers(prev);
      ops.push({ op: "REMOVE", id: prev.id });
      mount(next, 0, 0, ops);
      return;
    }
    diffSameNode(prev, next, ops);
  }

  function diffSameNode(prev: HostNode, next: HostNode, ops: UIOp[]) {
    if (next.type === "text" && prev.text !== next.text) {
      ops.push({ op: "TEXT", id: next.id, text: next.text ?? "" });
    }
    if (!shallowEqual(prev.props, next.props)) {
      ops.push({ op: "SET", id: next.id, props: next.props });
    }
    if (next.type === "text" && next.children.length === 0 && prev.children.length === 0) return;

    const prevById = new Map<number, HostNode>();
    for (const c of prev.children) prevById.set(c.id, c);

    const nextIds = new Set<number>(next.children.map((c) => c.id));

    // 1. Remove disappeared children first and release their stale `fnId` handlers
    for (const oldChild of prev.children) {
      if (!nextIds.has(oldChild.id)) {
        releaseNodeHandlers(oldChild);
        ops.push({ op: "REMOVE", id: oldChild.id });
      }
    }

    // 2. Track exact live DOM sibling order (`liveIds`) so unmoved inputs never detach or lose focus
    const liveIds = prev.children.filter((c) => nextIds.has(c.id)).map((c) => c.id);

    for (let i = 0; i < next.children.length; i += 1) {
      const nextChild = next.children[i];
      const prevChild = prevById.get(nextChild.id);
      if (!prevChild) {
        mount(nextChild, next.id, i, ops);
        liveIds.splice(i, 0, nextChild.id);
      } else {
        diffSameNode(prevChild, nextChild, ops);
        if (liveIds[i] !== nextChild.id) {
          const curIdx = liveIds.indexOf(nextChild.id);
          if (curIdx >= 0) liveIds.splice(curIdx, 1);
          liveIds.splice(i, 0, nextChild.id);
          ops.push({ op: "PLACE", id: nextChild.id, parent: next.id, index: i });
        }
      }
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
    else diffRoot(prevTree, nextHost, ops);
    prevTree = nextHost;
    hooks.onOps(ops, { renderMs: now() - t0, opCount: ops.length });
    return true;
  }

  function execute(code: string): boolean {
    hookCursor = 0;
    queriesEmittedThisRender = 0;
    pendingTree = null;
    try {
      const env = createBaseSafeEnv({
        DIL,
        __dil,
        GenUI,
      });
      executeSafeProgram(code, env, { strictReferences: false });
      return commitTree();
    } catch (error) {
      hooks.onError?.(error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  function executeMdx(source: string): boolean {
    hookCursor = 0;
    queriesEmittedThisRender = 0;
    pendingTree = null;
    try {
      pendingTree = evaluateMdx(source, appData, {
        useState(initial, key, opts) {
          return registerUseState(initial, { key, ...opts });
        },
        useQuery(name, params, fallback) {
          return registerUseQuery(name, params, fallback);
        },
        GenUI: GenUI as unknown as Record<string, unknown>,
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

  function buildPublicState(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const publicDirty = new Set<string>();
    for (const [k, v] of state.entries()) {
      if (sensitiveKeys.has(k)) continue;
      out[k] = v;
      if (dirtyKeys.has(k)) publicDirty.add(k);
    }
    STATE_DIRTY_META.set(out, publicDirty);
    return out;
  }

  function buildDirtyState(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const k of dirtyKeys) {
      if (sensitiveKeys.has(k) || !state.has(k)) continue;
      out[k] = state.get(k);
    }
    return out;
  }

  return {
    load(code: string, nextConstants: Record<string, string>, nextAppData?: AppData) {
      mode = "js";
      constants = { ...constants, ...nextConstants };
      if (nextAppData !== undefined) appData = nextAppData;
      const ok = execute(code);
      if (ok) lastProgram = code;
      return ok;
    },
    setCatalog(catalog?: ComponentCatalog) {
      activeCatalog = catalog;
    },
    loadMdx(source: string, nextAppData?: AppData, catalog?: ComponentCatalog) {
      mode = "mdx";
      if (catalog) activeCatalog = catalog;
      if (nextAppData !== undefined) appData = nextAppData;
      const ok = executeMdx(source);
      if (ok) lastMdx = source;
      return ok;
    },
    updateData(nextConstants: Record<string, string>, nextAppData?: AppData) {
      constants = { ...constants, ...nextConstants };
      if (nextAppData) appData = nextAppData;
      if (mode === "mdx") return lastMdx ? executeMdx(lastMdx) : false;
      if (lastProgram) return execute(lastProgram);
      return false;
    },
    dispatch(fnId: number, args: unknown[]) {
      const fn = fns.get(fnId);
      if (!fn) return;
      const prevDispatch = inUserDispatch;
      inUserDispatch = true;
      try {
        fn(...args);
      } catch (error) {
        hooks.onError?.(error instanceof Error ? error.message : String(error));
      } finally {
        inUserDispatch = prevDispatch;
      }
    },
    resolveActionResult(payload: ActionResultPayload) {
      if (!payload || !payload.name) return;
      actionStates.set(payload.name, {
        status: payload.status,
        actionId: payload.actionId,
        result: payload.result,
        error: payload.error,
      });
      rerender();
    },
    resolveQueryResult(payload: QueryResultPayload) {
      if (!payload || !payload.key) return;
      const current = queryStates.get(payload.key);
      // Race-condition protection: drop stale query responses if a newer queryId superseded this key
      if (current && current.queryId && payload.queryId && current.queryId !== payload.queryId) {
        return;
      }
      queryStates.set(payload.key, {
        status: payload.status,
        queryId: payload.queryId,
        seq: current?.seq ?? ++querySeq,
        data: payload.data,
        error: payload.error,
      });
      rerender();
    },
    reset() {
      state.clear();
      dirtyKeys.clear();
      sensitiveKeys.clear();
      setters.clear();
      setterNameToKey.clear();
      fns.clear();
      nodePropFn.clear();
      actionStates.clear();
      queryStates.clear();
      prevTree = null;
      lastProgram = "";
      lastMdx = "";
      mode = "js";
    },
    getState(opts?: { includeSensitive?: boolean }) {
      if (opts?.includeSensitive) {
        return Object.fromEntries(state.entries());
      }
      return buildPublicState();
    },
    getDirtyState() {
      return buildDirtyState();
    },
    restoreState(next: Record<string, unknown>) {
      for (const [key, value] of Object.entries(next ?? {})) {
        if (sensitiveKeys.has(key)) continue;
        state.set(key, value);
        dirtyKeys.add(key);
      }
    },
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

function stableQueryKey(name: string, params: unknown): string {
  return `${name}:${canonicalJson(params ?? {})}`;
}

function canonicalJson(val: unknown, depth = 0): string {
  if (depth > 8 || val === undefined) return "undefined";
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) {
    return `[${val.map((item) => canonicalJson(item, depth + 1)).join(",")}]`;
  }
  const keys = Object.keys(val as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalJson((val as Record<string, unknown>)[k], depth + 1)}`)
    .join(",")}}`;
}
