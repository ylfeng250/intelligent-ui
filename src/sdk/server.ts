import { compileDil, prepareMdx, programFingerprint } from "../compiler/index.ts";
import { isInsideIncompleteTag } from "../compiler/repair.ts";
import { CATALOG } from "../shared/catalog.ts";
import {
  CATALOG_VERSION,
  catalogFingerprint,
  PROTOCOL_VERSION,
  type AppData,
  type AsyncRequest,
  type CompiledProgram,
  type ComponentCatalog,
  type Diagnostic,
  type IntelligentUIArchive,
  type SourceFormat,
  type StreamEvent,
  type UpdateKind,
} from "../shared/types.ts";

export type AsyncImageResult = {
  content_url: string;
  alt?: string;
  url?: string;
};

export type AsyncComponentResolver = (
  request: AsyncRequest,
) => Promise<AsyncImageResult[] | null>;

export type StreamCompilerOptions = {
  messageId?: string;
  format?: SourceFormat;
  /**
   * "compile": Server compiles streaming MDX/DIL into safe AST-verified program + incremental constants + fallbackMarkdown.
   * "mdx": Lightweight zero-JS wire mode — server only repairs & validates partial MDX; client evaluates MDX in AST sandbox.
   */
  wireMode?: "compile" | "mdx";
  catalog?: ComponentCatalog;
  /** Initial read-only authoritative data bindings (e.g. tool/DB outputs) */
  bindings?: Record<string, unknown>;
  /** Throttle recompilation to at most once per `compileIntervalMs` (default 0; recommend 65-120ms for live LLMs) */
  compileIntervalMs?: number;
  /** Optional hook triggered as soon as an <AsyncImage> tag closes mid-stream */
  resolveAsyncComponent?: AsyncComponentResolver;
  /** Maximum time in ms to wait for `resolveAsyncComponent` before settling in `finish()` (default 5000ms) */
  asyncTimeoutMs?: number;
  /** Emit legacy full-snapshot JSON Pointer patches in `v` alongside delta patches (default false to prevent wire amplification) */
  includeLegacyPatches?: boolean;
};

export type IntelligentUIStreamOptions = StreamCompilerOptions;

export type CompiledWirePayload = {
  code?: string;
  constants: Record<string, string>;
  fallbackMarkdown?: string;
  diagnostics?: Diagnostic[];
  recoveryDiagnostics?: Diagnostic[];
  appData: AppData;
  repairedSource?: string;
};

export type PreparedWirePayload = {
  repairedSource: string;
  recoveryDiagnostics: Diagnostic[];
  diagnostics: Diagnostic[];
  appData: AppData;
  fallbackMarkdown?: string;
};

export type IntelligentUIStreamEvent = StreamEvent & {
  kind?: UpdateKind;
  compiled?: CompiledWirePayload;
  prepared?: PreparedWirePayload;
};

export type StreamCompiler = {
  /** Stable surface/message identifier for this stream */
  readonly surfaceId: string;
  /** Inject or update a read-only data binding (e.g., after the host executes its own tool call) */
  setBinding(name: string, value: unknown): void;
  /** Batch-merge read-only data bindings */
  setBindings(bindings: Record<string, unknown>): void;
  /** Feed the next raw Markdown/MDX text delta from your LLM and receive a compact UI patch event */
  push(delta: string): IntelligentUIStreamEvent | null;
  /** Push a live data update event at any time — including AFTER `finish()` (e.g. live inventory/price push) */
  pushDataUpdate(bindingsPatch?: Record<string, unknown>): IntelligentUIStreamEvent;
  /** Flush any pending AsyncImage resolvers (bounded by `asyncTimeoutMs`) and produce the final authoritative "done" event */
  finish(): Promise<IntelligentUIStreamEvent[]>;
  /** Replay buffered events strictly after `lastSeq` (for SSE `Last-Event-ID` reconnects) */
  getEventsSince(lastSeq: number): IntelligentUIStreamEvent[];
  /** Export a versioned archive record (`source + bindings + componentResults + viewState + catalogVersion`) */
  toArchive(viewState?: Record<string, unknown>): IntelligentUIArchive;
  /** Full accumulated Markdown/MDX source text so far (for archival / Prompt Cache history) */
  getSource(): string;
};

const MAX_REPLAY_BUFFER = 512;

export function createStreamCompiler(options: StreamCompilerOptions = {}): StreamCompiler {
  const format = options.format ?? "mdx";
  const wireMode = options.wireMode ?? "compile";
  const catalog = options.catalog ?? CATALOG;
  const catalogVer = catalogFingerprint(catalog);
  const messageId = options.messageId ?? `msg_${Date.now().toString(36)}`;
  const compileIntervalMs = options.compileIntervalMs ?? 0;
  const asyncTimeoutMs = options.asyncTimeoutMs ?? 2_500;
  const includeLegacyPatches = Boolean(options.includeLegacyPatches);

  let fullSource = "";
  let prevCode = "";
  let prevConstants: Record<string, string> = {};
  let prevRepaired = "";
  let prevFallback = "";
  let lastCompileAt = 0;
  let seq = 0;
  let appDataSentOnce = false;
  let hasResolvedUpdate = false;

  const liveBindings: Record<string, unknown> = { ...(options.bindings ?? {}) };
  const componentResults: Record<string, unknown> = {};
  const inflight = new Map<string, Promise<void>>();
  const replayLog: IntelligentUIStreamEvent[] = [];

  const recordEvent = (ev: IntelligentUIStreamEvent): IntelligentUIStreamEvent => {
    replayLog.push(ev);
    if (replayLog.length > MAX_REPLAY_BUFFER) replayLog.shift();
    return ev;
  };

  const nextEnvelope = () => ({
    protocolVersion: PROTOCOL_VERSION,
    surfaceId: messageId,
    seq: ++seq,
  });

  const triggerAsyncResolvers = (requests: AsyncRequest[]) => {
    if (!options.resolveAsyncComponent) return;
    for (const req of requests) {
      if (inflight.has(req.id) || req.id in componentResults) continue;
      componentResults[req.id] = {
        componentName: req.componentName,
        state: { is_loading: true, images: [] },
      };
      hasResolvedUpdate = true;

      const task = withTimeout(options.resolveAsyncComponent(req), asyncTimeoutMs)
        .then((images) => {
          componentResults[req.id] = {
            componentName: req.componentName,
            state: { is_loading: false, images: images ?? [] },
          };
          hasResolvedUpdate = true;
        })
        .catch(() => {
          componentResults[req.id] = {
            componentName: req.componentName,
            state: { is_loading: false, images: [] },
          };
          hasResolvedUpdate = true;
        });
      inflight.set(req.id, task);
    }
  };

  return {
    surfaceId: messageId,
    setBinding(name: string, value: unknown) {
      liveBindings[name] = value;
      hasResolvedUpdate = true;
    },
    setBindings(bindings: Record<string, unknown>) {
      for (const [k, v] of Object.entries(bindings)) {
        liveBindings[k] = v;
      }
      hasResolvedUpdate = true;
    },
    push(delta: string): IntelligentUIStreamEvent | null {
      if (!delta) return null;
      fullSource += delta;
      const now = performance.now();
      if (compileIntervalMs > 0 && now - lastCompileAt < compileIntervalMs) {
        return recordEvent({
          ...nextEnvelope(),
          o: "patch",
          kind: "incomplete",
          v: [{ p: "/message/content/parts/0", o: "append", v: delta }],
        });
      }
      lastCompileAt = now;

      if (wireMode === "mdx") {
        const t0 = performance.now();
        const prepared = prepareMdx(fullSource, {
          bindings: liveBindings,
          componentResults: { ...componentResults },
          catalog,
        });
        const compileMs = performance.now() - t0;
        triggerAsyncResolvers(prepared.asyncRequests);

        const patches: StreamEvent["v"] = [{ p: "/message/content/parts/0", o: "append", v: delta }];
        if (prepared.repairedSource === prevRepaired && !hasResolvedUpdate) {
          const kind: UpdateKind = prepared.recoveryDiagnostics.length ? "incomplete" : "text";
          // Omit duplicate `prepared` payload when repaired tree hasn't changed (`incomplete` / no-op)
          return recordEvent({
            ...nextEnvelope(),
            o: "patch",
            v: patches,
            kind,
            meta: { compileMs, format, wireMode },
          });
        }

        const needAppData = !appDataSentOnce || hasResolvedUpdate;
        const kind: UpdateKind = hasResolvedUpdate ? "data" : "structure";
        hasResolvedUpdate = false;
        appDataSentOnce = true;
        prevRepaired = prepared.repairedSource;

        if (includeLegacyPatches) {
          patches.push({ p: "/message/metadata/mdx/repaired", o: "replace", v: prepared.repairedSource });
          if (needAppData) {
            patches.push({ p: "/message/metadata/mdx/appData", o: "replace", v: prepared.appData });
          }
        }

        const fallbackChanged = prepared.fallbackMarkdown !== prevFallback;
        prevFallback = prepared.fallbackMarkdown;

        return recordEvent({
          ...nextEnvelope(),
          o: "patch",
          v: patches,
          kind,
          prepared: {
            repairedSource: prepared.repairedSource,
            recoveryDiagnostics: prepared.recoveryDiagnostics,
            diagnostics: prepared.diagnostics,
            ...(needAppData ? { appData: prepared.appData } : {}),
            ...(fallbackChanged ? { fallbackMarkdown: prepared.fallbackMarkdown } : {}),
          } as PreparedWirePayload,
          meta: { compileMs, format, wireMode },
        });
      }

      const t0 = performance.now();
      const compiled = compileDil(fullSource, {
        bindings: liveBindings,
        componentResults: { ...componentResults },
        format,
        catalog,
      });
      const compileMs = performance.now() - t0;
      triggerAsyncResolvers(compiled.asyncRequests);

      const patches: StreamEvent["v"] = [{ p: "/message/content/parts/0", o: "append", v: delta }];
      const fp = programFingerprint(compiled.code);
      const codeChanged = fp !== prevCode;
      const inside = isInsideIncompleteTag(fullSource) && compiled.recoveryDiagnostics.length > 0;
      const constDelta = diffConstants(prevConstants, compiled.constants);

      if (inside && !codeChanged && !hasResolvedUpdate) {
        // Zero-bloat incomplete frame: never re-transmit full compiled JS / appData while inside a half-open tag!
        return recordEvent({
          ...nextEnvelope(),
          o: "patch",
          v: patches,
          kind: "incomplete",
          meta: { compileMs, format, wireMode },
        });
      }

      const needAppData = !appDataSentOnce || hasResolvedUpdate;
      const fallbackChanged = compiled.fallbackMarkdown !== prevFallback;
      prevFallback = compiled.fallbackMarkdown;

      if (!codeChanged && prevCode) {
        const kind: UpdateKind = hasResolvedUpdate ? "data" : "text";
        hasResolvedUpdate = false;
        appDataSentOnce = true;
        prevConstants = { ...compiled.constants };

        if (Object.keys(constDelta).length) {
          patches.push({ p: "/message/metadata/model_dil_v2/constants", o: "append", v: constDelta });
        }
        if (includeLegacyPatches && needAppData) {
          patches.push({ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData });
        }

        return recordEvent({
          ...nextEnvelope(),
          o: "patch",
          v: patches,
          kind,
          compiled: {
            constants: constDelta,
            ...(needAppData ? { appData: compiled.appData } : {}),
            ...(fallbackChanged ? { fallbackMarkdown: compiled.fallbackMarkdown } : {}),
          } as CompiledWirePayload,
          meta: { compileMs, format, wireMode },
        });
      }

      const isFirstStructure = !prevCode;
      hasResolvedUpdate = false;
      appDataSentOnce = true;
      prevCode = fp;
      prevConstants = { ...compiled.constants };

      if (includeLegacyPatches) {
        patches.push({ p: "/message/metadata/model_dil_v2/code", o: "replace", v: compiled.code });
        patches.push({ p: "/message/metadata/model_dil_v2/constants", o: "replace", v: compiled.constants });
        if (needAppData) {
          patches.push({ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData });
        }
      }

      return recordEvent({
        ...nextEnvelope(),
        o: "patch",
        v: patches,
        kind: "structure",
        compiled: {
          code: compiled.code,
          constants: constDelta,
          ...(needAppData ? { appData: compiled.appData } : {}),
          ...(isFirstStructure && compiled.fallbackMarkdown ? { fallbackMarkdown: compiled.fallbackMarkdown } : {}),
          ...(compiled.diagnostics.length ? { diagnostics: compiled.diagnostics } : {}),
        } as CompiledWirePayload,
        meta: { compileMs, format, wireMode },
      });
    },
    pushDataUpdate(bindingsPatch?: Record<string, unknown>): IntelligentUIStreamEvent {
      if (bindingsPatch) {
        for (const [k, v] of Object.entries(bindingsPatch)) {
          liveBindings[k] = v;
        }
      }
      hasResolvedUpdate = false;
      appDataSentOnce = true;
      if (wireMode === "mdx") {
        const prepared = prepareMdx(fullSource, {
          bindings: liveBindings,
          componentResults: { ...componentResults },
          catalog,
        });
        return recordEvent({
          ...nextEnvelope(),
          o: "patch",
          kind: "data",
          v: [{ p: "/message/metadata/mdx/appData", o: "replace", v: prepared.appData }],
          prepared: {
            repairedSource: prepared.repairedSource,
            diagnostics: prepared.diagnostics,
            recoveryDiagnostics: prepared.recoveryDiagnostics,
            appData: prepared.appData,
            fallbackMarkdown: prepared.fallbackMarkdown,
          },
          meta: { format, wireMode },
        });
      }
      const compiled = compileDil(fullSource, {
        bindings: liveBindings,
        componentResults: { ...componentResults },
        format,
        catalog,
      });
      prevConstants = { ...compiled.constants };
      return recordEvent({
        ...nextEnvelope(),
        o: "patch",
        kind: "data",
        v: [{ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData }],
        compiled: {
          constants: diffConstants({}, compiled.constants),
          appData: compiled.appData,
          fallbackMarkdown: compiled.fallbackMarkdown,
        },
        meta: { format, wireMode },
      });
    },
    async finish(): Promise<IntelligentUIStreamEvent[]> {
      const tail: IntelligentUIStreamEvent[] = [];
      if (inflight.size) {
        await Promise.allSettled(inflight.values());
        inflight.clear();
        tail.push(this.pushDataUpdate());
      }

      if (wireMode === "mdx") {
        const finalPrepared = prepareMdx(fullSource, {
          bindings: liveBindings,
          componentResults: { ...componentResults },
          catalog,
        });
        tail.push(
          recordEvent({
            ...nextEnvelope(),
            o: "done",
            kind: "done",
            prepared: {
              repairedSource: finalPrepared.repairedSource,
              recoveryDiagnostics: finalPrepared.recoveryDiagnostics,
              diagnostics: finalPrepared.diagnostics,
              appData: finalPrepared.appData,
              fallbackMarkdown: finalPrepared.fallbackMarkdown,
            },
            meta: {
              format,
              wireMode,
              messageId,
              protocolVersion: PROTOCOL_VERSION,
              catalogVersion: catalogVer,
            },
          }),
        );
      } else {
        const finalCompiled = compileDil(fullSource, {
          bindings: liveBindings,
          componentResults: { ...componentResults },
          format,
          catalog,
        });
        tail.push(
          recordEvent({
            ...nextEnvelope(),
            o: "done",
            kind: "done",
            compiled: stripAsyncRequests(finalCompiled),
            meta: {
              format,
              wireMode,
              messageId,
              protocolVersion: PROTOCOL_VERSION,
              catalogVersion: catalogVer,
            },
          }),
        );
      }
      return tail;
    },
    getEventsSince(lastSeq: number): IntelligentUIStreamEvent[] {
      return replayLog.filter((e) => (e.seq ?? 0) > lastSeq);
    },
    toArchive(viewState?: Record<string, unknown>): IntelligentUIArchive {
      const compiled = compileDil(fullSource, {
        bindings: liveBindings,
        componentResults: { ...componentResults },
        format,
        catalog,
      });
      return {
        protocolVersion: PROTOCOL_VERSION,
        catalogVersion: catalogVer,
        surfaceId: messageId,
        format,
        source: fullSource,
        bindings: { ...liveBindings },
        ...(Object.keys(componentResults).length ? { componentResults: { ...componentResults } } : {}),
        ...(viewState && Object.keys(viewState).length ? { viewState: { ...viewState } } : {}),
        fallbackMarkdown: compiled.fallbackMarkdown,
        createdAt: new Date().toISOString(),
      };
    },
    getSource() {
      return fullSource;
    },
  };
}

export async function* createIntelligentUIStream(
  textStream: AsyncIterable<string>,
  options: IntelligentUIStreamOptions = {},
): AsyncGenerator<IntelligentUIStreamEvent> {
  const format = options.format ?? "mdx";
  const wireMode = options.wireMode ?? "compile";
  const catalog = options.catalog ?? CATALOG;
  const messageId = options.messageId ?? `msg_${Date.now().toString(36)}`;
  const compiler = createStreamCompiler({ ...options, messageId, format, wireMode, catalog });

  yield {
    o: "add",
    protocolVersion: PROTOCOL_VERSION,
    surfaceId: messageId,
    seq: 0,
    kind: "create",
    message: {
      id: messageId,
      role: "assistant",
      format,
      wireMode,
      protocolVersion: PROTOCOL_VERSION,
      catalogVersion: catalogFingerprint(catalog),
    },
  };

  for await (const delta of textStream) {
    const event = compiler.push(delta);
    if (event) yield event;
  }

  for (const tail of await compiler.finish()) {
    yield tail;
  }
}

export function encodeSseEvent(event: IntelligentUIStreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export function toSseResponse(stream: AsyncIterable<IntelligentUIStreamEvent>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of stream) {
          controller.enqueue(encoder.encode(encodeSseEvent(event)));
        }
      } catch (error) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ o: "error", protocolVersion: PROTOCOL_VERSION, meta: { message: String(error) } })}\n\n`,
          ),
        );
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  if (!(ms > 0)) return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`async component resolver timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function diffConstants(
  prev: Record<string, string>,
  next: Record<string, string>,
): Record<string, string> {
  const delta: Record<string, string> = {};
  for (const [k, v] of Object.entries(next)) {
    if (prev[k] !== v) delta[k] = v;
  }
  return delta;
}

function stripAsyncRequests(compiled: CompiledProgram): Omit<CompiledProgram, "asyncRequests"> {
  const { asyncRequests: _, ...rest } = compiled;
  return rest;
}

export {
  CATALOG_VERSION,
  catalogFingerprint,
  PROTOCOL_VERSION,
  type ActionEnvelope,
  type ActionResultPayload,
  type ClientCapabilities,
  type IntelligentUIArchive,
  type UrlPolicy,
} from "../shared/types.ts";
export { buildModelMessages, buildSystemPrompt } from "./prompt.ts";
export type {
  ActionDoc,
  BuildModelMessagesOptions,
  BuildPromptOptions,
  ChatMessage,
  DataBindingDoc,
  StateSnapshotMap,
} from "./prompt.ts";
export { CATALOG, DESIGN_TOKENS, defineCatalog, defineComponent, extendCatalog } from "./catalog.ts";
export { autoFixMdx, formatValidationFeedback, stripOuterCodeFence, validateMdx } from "./validate.ts";
export type { ValidateOptions, ValidationIssue, ValidationResult, ValidationSeverity } from "./validate.ts";
