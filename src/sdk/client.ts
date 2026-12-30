import {
  NativeRenderer,
  type CustomComponentContext,
  type CustomComponentLifecycle,
  type CustomComponentMountResult,
  type CustomComponentRenderer,
} from "../renderer/renderer.ts";
import { RuntimeHost } from "../runtime/host.ts";
import type { AppData, CompiledProgram, ComponentCatalog, StreamEvent, UIOp } from "../shared/types.ts";
import { emptyAppData } from "../shared/types.ts";

export type IntelligentUIAction =
  | { name: "copy"; payload: string }
  | { name: "issueNewTurn"; payload: string }
  | { name: "openUrl"; payload: string }
  | { name: string; payload: unknown };

export type ViewStateAdapter = {
  load(messageId: string): Promise<Record<string, unknown>> | Record<string, unknown>;
  save(messageId: string, state: Record<string, unknown>): Promise<void> | void;
};

/**
 * Pure UI patch payload consumed by the client surface.
 * Intentionally agnostic of host Agent framing (thinking, tool calls, citations, auth, etc.).
 */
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
  /** Optional custom or overridden component renderers */
  components?: Record<string, CustomComponentRenderer>;
  /** Optional state persistence adapter (localStorage, HTTP /api/view-state, or custom DB) */
  stateAdapter?: ViewStateAdapter;
  /** Watchdog timeout in ms before isolating runaway code (default 800ms) */
  timeoutMs?: number;
  /** Host action callback (copy, issueNewTurn, openUrl) */
  onAction?: (action: IntelligentUIAction) => void;
  /** Called whenever user interactions update local state */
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
  /** Feed one compiled/repaired UI patch event from your host transport */
  pushEvent(event: IncomingStreamEvent): void;
  /** Optional helper to consume a standalone Intelligent UI SSE Response */
  consumeSseResponse(response: Response, signal?: AbortSignal): Promise<void>;
  /** Current user-modified UI state for this surface (for genui_state_snapshots) */
  getState(): Record<string, unknown>;
  /** Cleanly terminate the sandbox worker and listeners */
  destroy(): void;
};

/**
 * Pure interactive Markdown/MDX surface.
 * Drop it in wherever your chat UI previously rendered `<ReactMarkdown>` —
 * your host app stays in full control of thinking blocks, tool cards, and transport framing.
 */
export function createIntelligentUISurface(options: SurfaceOptions): IntelligentUISurface {
  let latestFallback = "";
  let currentState: Record<string, unknown> = {};
  let hasUserInteraction = false;
  let hydrated = false;

  const renderer = new NativeRenderer(
    options.container,
    (fnId, args) => {
      hasUserInteraction = true;
      host.dispatch(fnId, args);
    },
    { components: options.components },
  );

  const host = new RuntimeHost(
    {
      onOps(ops, meta) {
        renderer.apply(ops);
        options.onOps?.(ops, meta);
      },
      onState(state) {
        currentState = state;
        if (Object.keys(state).length && (hasUserInteraction || hydrated)) {
          options.onStateChange?.(options.messageId, state);
          void options.stateAdapter?.save(options.messageId, state);
        }
      },
      onAction(name, payload) {
        if (name === "copy" || name === "issueNewTurn" || name === "openUrl") {
          options.onAction?.({ name, payload: String(payload ?? "") });
        } else {
          options.onAction?.({ name, payload });
        }
      },
      onError(message) {
        options.onError?.(message);
        if (latestFallback && !options.container.childElementCount) {
          renderer.renderFallbackMarkdown(latestFallback);
        }
      },
      onRecover() {
        renderer.reset();
      },
    },
    options.timeoutMs ?? 800,
    options.catalog,
  );

  const pushEvent = (event: IncomingStreamEvent) => {
    if (event.o === "add") return;
    if (event.compiled?.fallbackMarkdown) latestFallback = event.compiled.fallbackMarkdown;
    if (event.prepared?.fallbackMarkdown) latestFallback = event.prepared.fallbackMarkdown;

    if (event.prepared?.repairedSource) {
      const appData = (event.prepared.appData ?? emptyAppData()) as AppData;
      renderer.setAppData(appData);
      if (event.kind !== "incomplete") {
        host.loadMdx(event.prepared.repairedSource, appData);
      }
      return;
    }

    if (event.compiled?.code) {
      const appData = (event.compiled.appData ?? emptyAppData()) as AppData;
      renderer.setAppData(appData);
      if (event.kind === "text" || event.kind === "data") {
        host.updateData(event.compiled.constants ?? {}, appData);
      } else if (event.kind !== "incomplete") {
        host.load(event.compiled.code, event.compiled.constants ?? {}, appData);
      }
      return;
    }

    if (event.kind === "data" && event.compiled?.appData) {
      renderer.setAppData(event.compiled.appData);
      host.updateData(event.compiled.constants ?? {}, event.compiled.appData);
    }
  };

  return {
    messageId: options.messageId,
    async hydrate() {
      if (!options.stateAdapter) return false;
      const saved = await options.stateAdapter.load(options.messageId);
      if (saved && Object.keys(saved).length) {
        hydrated = true;
        currentState = saved;
        host.restore(saved);
        return true;
      }
      return false;
    },
    pushEvent,
    async consumeSseResponse(response: Response, signal?: AbortSignal) {
      for await (const event of parseSseStream(response, signal)) {
        pushEvent(event);
      }
    },
    getState() {
      return { ...currentState };
    },
    destroy() {
      host.destroy();
      renderer.destroy();
    },
  };
}

/**
 * Multi-surface conversation helper: tracks all interactive surfaces in a chat thread
 * and collects `genui_state_snapshots` for the next turn without mutating historical messages.
 */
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
    getStateSnapshots(): Record<string, Record<string, unknown>> {
      const snapshots: Record<string, Record<string, unknown>> = {};
      for (const [id, surface] of surfaces.entries()) {
        const state = surface.getState();
        if (Object.keys(state).length) snapshots[id] = state;
      }
      return snapshots;
    },
    destroyAll() {
      for (const surface of surfaces.values()) surface.destroy();
      surfaces.clear();
    },
  };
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
        const line = part.replace(/^data:\s*/, "").trim();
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

export function createHttpStateAdapter(endpoint = "/api/view-state", fallbackPrefix = "intelligent-ui:"): ViewStateAdapter {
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
  NativeRenderer,
  type CustomComponentContext,
  type CustomComponentLifecycle,
  type CustomComponentMountResult,
  type CustomComponentRenderer,
  type NativeRendererOptions,
} from "../renderer/renderer.ts";
export { RuntimeHost, type HostHandlers } from "../runtime/host.ts";
