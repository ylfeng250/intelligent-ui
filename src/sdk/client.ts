import { compileDil } from "../compiler/compile.ts";
import {
  NativeRenderer,
  type CustomComponentContext,
  type CustomComponentLifecycle,
  type CustomComponentMountResult,
  type CustomComponentRenderer,
} from "../renderer/renderer.ts";
import { RuntimeHost } from "../runtime/host.ts";
import { CATALOG } from "../shared/catalog.ts";
import { validateActionPayload, validateQueryParams } from "../shared/schema.ts";
import {
  CATALOG_VERSION,
  emptyAppData,
  PROTOCOL_VERSION,
  type ActionCatalog,
  type ActionEnvelope,
  type ActionResultPayload,
  type AppData,
  type ClientCapabilities,
  type CompiledProgram,
  type ComponentCatalog,
  type IntelligentUIArchive,
  type QueryCatalog,
  type QueryRequestEnvelope,
  type QueryResultPayload,
  type StreamEvent,
  type UIOp,
  type UrlPolicy,
} from "../shared/types.ts";

export type IntelligentUIActionMeta = Partial<
  Pick<
    ActionEnvelope,
    "actionId" | "surfaceId" | "seq" | "timestamp" | "userGesture" | "idempotencyKey" | "confirm"
  >
>;

export type IntelligentUIAction =
  | ({ name: "copy"; payload: string } & IntelligentUIActionMeta)
  | ({ name: "issueNewTurn"; payload: string } & IntelligentUIActionMeta)
  | ({ name: "openUrl"; payload: string } & IntelligentUIActionMeta)
  | ({ name: string; payload: unknown } & IntelligentUIActionMeta);

export type ViewStateAdapter = {
  load(messageId: string): Promise<Record<string, unknown>> | Record<string, unknown>;
  save(messageId: string, state: Record<string, unknown>): Promise<void> | void;
};

export type IncomingStreamEvent = StreamEvent & {
  kind?: string;
  compiled?: Partial<CompiledProgram>;
  prepared?: {
    repairedSource: string;
    recoveryDiagnostics?: CompiledProgram["recoveryDiagnostics"];
    diagnostics?: CompiledProgram["diagnostics"];
    appData?: AppData;
    fallbackMarkdown?: string;
  };
};

export type SurfaceOptions = {
  /** Host DOM element to render the interactive Markdown/MDX block into */
  container: HTMLElement;
  /** Stable block/message ID (used for view-state persistence & genui_state_snapshots) */
  messageId: string;
  /** Optional extended catalog (required when using custom components with `wireMode: "mdx"`) */
  catalog?: ComponentCatalog;
  /** Optional strict action allowlist & payload schema catalog enforced before `onAction` runs */
  actions?: ActionCatalog;
  /** Optional strict read-only query allowlist & param schema catalog enforced before `onQuery` runs */
  queries?: QueryCatalog;
  /** Optional custom or overridden component renderers */
  components?: Record<string, CustomComponentRenderer>;
  /** Optional state persistence adapter (localStorage, HTTP /api/view-state, or custom DB) */
  stateAdapter?: ViewStateAdapter;
  /** Media & link URL egress policy (defaults to `"strict-bindings"` preventing secret exfiltration) */
  urlPolicy?: UrlPolicy;
  /** Optional isolated HTTP sandbox page URL for `<AppBlock>` (e.g. `"/iui-sandbox.html"`) */
  appBlockSandboxUrl?: string;
  /** Optional custom Worker module URL override for custom bundlers or CDN hosting */
  workerUrl?: string | URL;
  /** Optional custom Worker factory override (takes precedence over `workerUrl`) */
  workerFactory?: () => Worker;
  /** Custom synchronous confirmation hook for actions/buttons with `confirm` */
  onConfirm?: (message: string) => boolean;
  /** Render the surface in read-only mode (preserves all field values while truly disabling all interactive controls) */
  readOnly?: boolean;
  /** Watchdog timeout in ms before isolating runaway code (default 800ms) */
  timeoutMs?: number;
  /**
   * Host action callback (`copy`, `issueNewTurn`, `openUrl`, or any custom `GenUI.*` action).
   * May return a value or Promise — completion/errors automatically feed back into `GenUI.status(name)`!
   */
  onAction?: (action: IntelligentUIAction) => unknown | Promise<unknown>;
  /**
   * Read-only reactive query resolver invoked by `useQuery(name, params, fallback)` inside MDX.
   * Return data directly or a Promise — results automatically flow back into the surface with 0 LLM calls.
   */
  onQuery?: (request: QueryRequestEnvelope) => unknown | Promise<unknown>;
  /** Called whenever user interactions update dirty non-sensitive local state */
  onStateChange?: (messageId: string, state: Record<string, unknown>) => void;
  /** Optional raw UIOp observer (useful for React/Vue/Native custom bridges or telemetry) */
  onOps?: (ops: UIOp[], meta: { renderMs: number; opCount: number }) => void;
  /** Runtime error callback */
  onError?: (message: string) => void;
};

export type IntelligentUISurface = {
  readonly messageId: string;
  /** Restore saved view state before streaming/replaying */
  hydrate(): Promise<boolean>;
  /** Feed one compiled/repaired UI patch event from your host transport (idempotent by `event.seq`) */
  pushEvent(event: IncomingStreamEvent): void;
  /** Push live data binding updates directly on the client (even after streaming has finished) */
  updateBindings(bindings: Record<string, unknown>): void;
  /** Render a persisted `IntelligentUIArchive` record (`source + bindings + viewState + fallbackMarkdown`) */
  loadArchive(archive: IntelligentUIArchive, opts?: { readOnly?: boolean }): Promise<void>;
  /** Toggle read-only mode dynamically (freezes all interactive controls while preserving values) */
  setReadOnly(readOnly: boolean): void;
  /** Whether the surface is currently locked in read-only mode */
  isReadOnly(): boolean;
  /** Optional helper to consume a standalone Intelligent UI SSE Response */
  consumeSseResponse(response: Response, signal?: AbortSignal): Promise<void>;
  /** Current public (non-sensitive) UI state for this surface */
  getState(): Record<string, unknown>;
  /** Only user-modified (dirty), non-sensitive UI state for `<genui_state_snapshots>` */
  getDirtyState(): Record<string, unknown>;
  /** Last applied `event.seq` for SSE reconnect / resumption */
  getLastSeq(): number;
  /** Cleanly release the surface and its multiplexed sandbox slot */
  destroy(): void;
};

export function createIntelligentUISurface(options: SurfaceOptions): IntelligentUISurface {
  let latestFallback = "";
  let latestAppData: AppData = emptyAppData();
  let currentState: Record<string, unknown> = {};
  let currentDirtyState: Record<string, unknown> = {};
  let hasUserInteraction = false;
  let hydrated = false;
  let hasRenderedContent = false;
  let lastSeq = -1;
  let readOnly = Boolean(options.readOnly);

  const confirmPrompt = (msg: string): boolean => {
    if (options.onConfirm) return options.onConfirm(msg);
    if (typeof window !== "undefined" && typeof window.confirm === "function") {
      return window.confirm(msg);
    }
    return true;
  };

  const renderer = new NativeRenderer(
    options.container,
    (fnId, args) => {
      if (readOnly) return;
      hasUserInteraction = true;
      host.dispatch(fnId, args);
    },
    {
      components: options.components,
      urlPolicy: options.urlPolicy,
      appBlockSandboxUrl: options.appBlockSandboxUrl,
      onConfirm: options.onConfirm,
      readOnly,
    },
  );

  const host = new RuntimeHost(
    {
      onOps(ops, meta) {
        if (ops.length > 0) hasRenderedContent = true;
        renderer.apply(ops);
        options.onOps?.(ops, meta);
      },
      onState(state, dirtyState) {
        currentState = state;
        currentDirtyState = dirtyState ?? (hasUserInteraction || hydrated ? state : {});
        const toSave = Object.keys(currentDirtyState).length
          ? currentDirtyState
          : hasUserInteraction || hydrated
            ? state
            : {};
        if (Object.keys(toSave).length && (hasUserInteraction || hydrated)) {
          options.onStateChange?.(options.messageId, toSave);
          void options.stateAdapter?.save(options.messageId, toSave);
        }
      },
      onAction(name, payload, envelope) {
        if (readOnly) return;
        // 1. Optional ActionCatalog allowlist + payload schema validation gate
        if (options.actions) {
          const check = validateActionPayload(options.actions, name, payload);
          if (!check.ok) {
            options.onError?.(check.error);
            if (envelope) {
              host.sendActionResult({
                actionId: envelope.actionId,
                name,
                status: "error",
                error: check.error,
              });
            }
            return;
          }
        }

        // 2. Optional action-level confirmation gate (envelope.confirm or ActionSchema.confirm)
        const confirmMsg = envelope?.confirm ?? options.actions?.[name]?.confirm;
        if (confirmMsg && !confirmPrompt(confirmMsg)) {
          if (envelope) {
            host.sendActionResult({
              actionId: envelope.actionId,
              name,
              status: "cancelled",
            });
          }
          return;
        }

        // 2. Enforce safe URL scheme on `openUrl`
        if (name === "openUrl") {
          const urlStr = String(payload ?? "");
          if (!renderer.isAllowedUrl(urlStr, "link")) {
            const errMsg = `Blocked unsafe openUrl target: ${urlStr.slice(0, 64)}`;
            options.onError?.(errMsg);
            if (envelope) {
              host.sendActionResult({
                actionId: envelope.actionId,
                name,
                status: "error",
                error: errMsg,
              });
            }
            return;
          }
        }

        const meta: IntelligentUIActionMeta = envelope
          ? {
              actionId: envelope.actionId,
              surfaceId: envelope.surfaceId,
              seq: envelope.seq,
              timestamp: envelope.timestamp,
              userGesture: envelope.userGesture,
              idempotencyKey: envelope.idempotencyKey,
              confirm: envelope.confirm,
            }
          : {};

        const actionObj: IntelligentUIAction =
          name === "copy" || name === "issueNewTurn" || name === "openUrl"
            ? { name, payload: String(payload ?? ""), ...meta }
            : { name, payload, ...meta };

        try {
          const ret = options.onAction?.(actionObj);
          if (ret && typeof (ret as Promise<unknown>).then === "function") {
            (ret as Promise<unknown>).then(
              (result) => {
                if (envelope) {
                  host.sendActionResult({
                    actionId: envelope.actionId,
                    name,
                    status: "ok",
                    result,
                  });
                }
              },
              (err) => {
                if (envelope) {
                  host.sendActionResult({
                    actionId: envelope.actionId,
                    name,
                    status: "error",
                    error: err instanceof Error ? err.message : String(err),
                  });
                }
              },
            );
          } else if (envelope) {
            host.sendActionResult({
              actionId: envelope.actionId,
              name,
              status: "ok",
              result: ret,
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          options.onError?.(msg);
          if (envelope) {
            host.sendActionResult({
              actionId: envelope.actionId,
              name,
              status: "error",
              error: msg,
            });
          }
        }
      },
      onQuery(request) {
        if (options.queries) {
          const check = validateQueryParams(options.queries, request.name, request.params);
          if (!check.ok) {
            options.onError?.(check.error);
            host.sendQueryResult({
              queryId: request.queryId,
              key: request.key,
              name: request.name,
              status: "error",
              error: check.error,
            });
            return;
          }
        }
        if (!options.onQuery) {
          host.sendQueryResult({
            queryId: request.queryId,
            key: request.key,
            name: request.name,
            status: "error",
            error: `No onQuery handler configured for "${request.name}"`,
          });
          return;
        }
        try {
          const ret = options.onQuery(request);
          if (ret && typeof (ret as Promise<unknown>).then === "function") {
            (ret as Promise<unknown>).then(
              (data) => {
                host.sendQueryResult({
                  queryId: request.queryId,
                  key: request.key,
                  name: request.name,
                  status: "ok",
                  data,
                });
              },
              (err) => {
                host.sendQueryResult({
                  queryId: request.queryId,
                  key: request.key,
                  name: request.name,
                  status: "error",
                  error: err instanceof Error ? err.message : String(err),
                });
              },
            );
          } else {
            host.sendQueryResult({
              queryId: request.queryId,
              key: request.key,
              name: request.name,
              status: "ok",
              data: ret,
            });
          }
        } catch (err) {
          host.sendQueryResult({
            queryId: request.queryId,
            key: request.key,
            name: request.name,
            status: "error",
            error: err instanceof Error ? err.message : String(err),
          });
        }
      },
      onError(message) {
        options.onError?.(message);
        if (latestFallback && (!hasRenderedContent || !options.container.childElementCount)) {
          renderer.renderFallbackMarkdown(latestFallback);
        }
      },
      onRecover() {
        hasRenderedContent = false;
        renderer.reset();
      },
    },
    options.timeoutMs ?? 800,
    options.catalog,
    {
      surfaceId: options.messageId,
      shared: true,
      workerUrl: options.workerUrl,
      workerFactory: options.workerFactory,
    },
  );

  const pushEvent = (event: IncomingStreamEvent) => {
    if (event.o === "add") {
      lastSeq = typeof event.seq === "number" ? event.seq : 0;
      return;
    }
    if (typeof event.seq === "number") {
      if (event.seq <= lastSeq && event.o !== "done") return;
      lastSeq = event.seq;
    }

    if (event.compiled?.fallbackMarkdown) latestFallback = event.compiled.fallbackMarkdown;
    if (event.prepared?.fallbackMarkdown) latestFallback = event.prepared.fallbackMarkdown;

    if (event.compiled?.appData) {
      latestAppData = event.compiled.appData;
      renderer.setAppData(latestAppData);
    } else if (event.prepared?.appData) {
      latestAppData = event.prepared.appData;
      renderer.setAppData(latestAppData);
    }

    if (event.kind === "incomplete") {
      return;
    }

    if (event.prepared?.repairedSource !== undefined) {
      renderer.setAppData(latestAppData);
      host.loadMdx(event.prepared.repairedSource, latestAppData);
      return;
    }

    if (event.compiled) {
      renderer.setAppData(latestAppData);
      if (event.kind === "text" || event.kind === "data") {
        host.updateData(event.compiled.constants ?? {}, latestAppData);
      } else if (event.compiled.code) {
        host.load(event.compiled.code, event.compiled.constants ?? {}, latestAppData);
      }
      return;
    }

    // Legacy / raw JSON-Pointer `v` patch fallback (when `compiled` / `prepared` wrapper is omitted)
    if (Array.isArray(event.v)) {
      let patchedCode: string | undefined;
      let patchedConsts: Record<string, string> | undefined;
      let patchedRepaired: string | undefined;
      for (const p of event.v) {
        if (p.p.endsWith("/fallbackMarkdown") && typeof p.v === "string") latestFallback = p.v;
        if (p.p.endsWith("/appData") && p.v && typeof p.v === "object") {
          latestAppData = p.v as AppData;
          renderer.setAppData(latestAppData);
        }
        if (p.p.endsWith("/code") && typeof p.v === "string") patchedCode = p.v;
        if (p.p.endsWith("/constants") && p.v && typeof p.v === "object") {
          patchedConsts = p.v as Record<string, string>;
        }
        if (p.p.endsWith("/repaired") && typeof p.v === "string") patchedRepaired = p.v;
      }
      if (patchedRepaired !== undefined) {
        host.loadMdx(patchedRepaired, latestAppData);
      } else if (patchedCode !== undefined) {
        host.load(patchedCode, patchedConsts ?? {}, latestAppData);
      } else if (patchedConsts !== undefined || event.kind === "data") {
        host.updateData(patchedConsts ?? {}, latestAppData);
      }
    }
  };

  return {
    messageId: options.messageId,
    async hydrate() {
      if (!options.stateAdapter) return false;
      const saved = await options.stateAdapter.load(options.messageId);
      if (saved && Object.keys(saved).length) {
        hydrated = true;
        currentState = { ...saved };
        currentDirtyState = { ...saved };
        host.restore(saved);
        return true;
      }
      return false;
    },
    pushEvent,
    updateBindings(bindings: Record<string, unknown>) {
      latestAppData = {
        opGenui: {
          componentResults: { ...(latestAppData.opGenui?.componentResults ?? {}) },
          modelDataBindings: {
            ...(latestAppData.opGenui?.modelDataBindings ?? {}),
            ...bindings,
          },
        },
      };
      renderer.setAppData(latestAppData);
      host.updateData({}, latestAppData);
    },
    async loadArchive(archive: IntelligentUIArchive, opts?: { readOnly?: boolean }) {
      if (opts && typeof opts.readOnly === "boolean") {
        readOnly = opts.readOnly;
        renderer.setReadOnly(readOnly);
      }
      latestFallback = archive.fallbackMarkdown || "";
      latestAppData = {
        opGenui: {
          modelDataBindings: { ...(archive.bindings ?? {}) },
          componentResults: { ...(archive.componentResults ?? {}) },
        },
      };
      renderer.setAppData(latestAppData);
      if (archive.viewState && Object.keys(archive.viewState).length) {
        hydrated = true;
        currentState = { ...archive.viewState };
        currentDirtyState = { ...archive.viewState };
        host.restore(archive.viewState);
      } else {
        await this.hydrate();
      }
      const catalog = options.catalog ?? CATALOG;
      const compiled = compileDil(archive.source, {
        format: archive.format ?? "mdx",
        catalog,
        bindings: archive.bindings,
        componentResults: archive.componentResults,
      });
      if (compiled.fallbackMarkdown) latestFallback = compiled.fallbackMarkdown;
      host.load(compiled.code, compiled.constants, latestAppData);
    },
    async consumeSseResponse(response: Response, signal?: AbortSignal) {
      for await (const event of parseSseStream(response, signal)) {
        pushEvent(event);
      }
    },
    setReadOnly(next: boolean) {
      readOnly = Boolean(next);
      renderer.setReadOnly(readOnly);
    },
    isReadOnly() {
      return readOnly;
    },
    getState() {
      return { ...currentState };
    },
    getDirtyState() {
      return { ...currentDirtyState };
    },
    getLastSeq() {
      return lastSeq;
    },
    destroy() {
      host.destroy();
      renderer.destroy();
    },
  };
}

export function createIntelligentUIConversation() {
  const surfaces = new Map<string, IntelligentUISurface>();

  return {
    mount(options: SurfaceOptions): IntelligentUISurface {
      surfaces.get(options.messageId)?.destroy();
      const surface = createIntelligentUISurface(options);
      surfaces.set(options.messageId, surface);
      return surface;
    },
    get(messageId: string): IntelligentUISurface | undefined {
      return surfaces.get(messageId);
    },
    /** Returns ONLY dirty (user-modified or hydrated), non-sensitive state snapshots across surfaces */
    getStateSnapshots(): Record<string, Record<string, unknown>> {
      const snapshots: Record<string, Record<string, unknown>> = {};
      for (const [id, surface] of surfaces.entries()) {
        const dirty = surface.getDirtyState();
        if (Object.keys(dirty).length) snapshots[id] = dirty;
      }
      return snapshots;
    },
    destroyAll() {
      for (const surface of surfaces.values()) surface.destroy();
      surfaces.clear();
    },
  };
}

/**
 * Browser capability detector for `buildSystemPrompt({ capabilities })` negotiation.
 */
export function detectClientCapabilities(
  overrides: Partial<ClientCapabilities> = {},
): ClientCapabilities {
  const caps: ClientCapabilities = {};
  if (typeof window !== "undefined") {
    const w = window.innerWidth || 1280;
    caps.viewport = w < 640 ? "mobile" : w < 1024 ? "tablet" : "desktop";
    if (typeof navigator !== "undefined" && navigator.language) {
      caps.locale = navigator.language;
    }
    if (typeof document !== "undefined") {
      const attrTheme = document.documentElement?.dataset?.iuiTheme;
      if (attrTheme === "dark" || attrTheme === "light") {
        caps.theme = attrTheme;
      } else if (typeof window.matchMedia === "function") {
        caps.theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      }
    }
    if (typeof window.matchMedia === "function") {
      caps.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }
  }
  return { ...caps, ...overrides };
}

export async function* parseSseStream(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<IncomingStreamEvent> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop() ?? "";
      for (const part of parts) {
        const dataLines = part
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.replace(/^data:\s*/, "").trim());
        const line = dataLines.join("\n").trim();
        if (!line || line === "[DONE]") continue;
        yield JSON.parse(line) as IncomingStreamEvent;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function createLocalStorageStateAdapter(prefix = "intelligent-ui:"): ViewStateAdapter {
  return {
    load(messageId) {
      try {
        return JSON.parse(localStorage.getItem(`${prefix}${messageId}`) ?? "{}") as Record<string, unknown>;
      } catch {
        return {};
      }
    },
    save(messageId, state) {
      try {
        localStorage.setItem(`${prefix}${messageId}`, JSON.stringify(state));
      } catch {
        // ignore storage quota errors
      }
    },
  };
}

export function createHttpStateAdapter(
  endpoint = "/api/view-state",
  fallbackPrefix = "intelligent-ui:",
): ViewStateAdapter {
  const local = createLocalStorageStateAdapter(fallbackPrefix);
  return {
    async load(messageId) {
      try {
        const res = await fetch(`${endpoint}?id=${encodeURIComponent(messageId)}`);
        if (res.ok) {
          const data = (await res.json()) as { state?: Record<string, unknown> };
          if (data.state && Object.keys(data.state).length) return data.state;
        }
      } catch {
        // fall back to local cache
      }
      return local.load(messageId);
    },
    save(messageId, state) {
      local.save(messageId, state);
      fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: messageId, state }),
      }).catch(() => undefined);
    },
  };
}

export {
  CATALOG_VERSION,
  PROTOCOL_VERSION,
  type ActionCatalog,
  type ActionEnvelope,
  type ActionResultPayload,
  type ClientCapabilities,
  type IntelligentUIArchive,
  type QueryCatalog,
  type QueryRequestEnvelope,
  type QueryResultPayload,
  type UrlPolicy,
} from "../shared/types.ts";
export {
  NativeRenderer,
  type CustomComponentContext,
  type CustomComponentLifecycle,
  type CustomComponentMountResult,
  type CustomComponentRenderer,
  type NativeRendererOptions,
} from "../renderer/renderer.ts";
export { RuntimeHost, type HostHandlers, type RuntimeHostOptions } from "../runtime/host.ts";
