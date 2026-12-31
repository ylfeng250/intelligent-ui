import {
  IncrementalCompiler,
  type IncrementalStats,
} from "../compiler/index.ts";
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
  type ResourceLimits,
  type SourceFormat,
  type StreamEvent,
  type UpdateKind,
} from "../shared/types.ts";

export type StreamTelemetryEvent = {
  surfaceId: string;
  seq: number;
  kind: UpdateKind;
  wireMode: "compile" | "mdx";
  compileMs: number;
  sourceLength: number;
  committedBytes: number;
  tailBytes: number;
  diagnosticsCount: number;
  asyncRequestsCount: number;
};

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
  /** Optional resource quotas (`maxSourceLength`, `maxAstDepth`, `maxNodes`) */
  limits?: ResourceLimits;
  /** Optional structured observability callback emitted on every compiled/finalized frame */
  onTelemetry?: (event: StreamTelemetryEvent) => void;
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
  /** Incremental prefix-commit telemetry stats (`committedBlocks`, `committedBytes`, `tailBytes`) */
  getStats(): IncrementalStats;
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
  const limits = options.limits;
  const incremental = new IncrementalCompiler({ format, catalog, limits });
  let emittedStructureOnce = false;
  let prevFallback = "";
  let lastCompileAt = 0;
  let seq = 0;
  let appDataSentOnce = false;
  let hasResolvedUpdate = false;

  const liveBindings: Record<string, unknown> = { ...(options.bindings ?? {}) };
  const componentResults: Record<string, unknown> = {};
  const inflight = new Map<string, Promise<void>>();
  const replayLog: IntelligentUIStreamEvent[] = [];

  const emitTelemetry = (
    ev: IntelligentUIStreamEvent,
    compileMs: number,
    diagnosticsCount: number,
    asyncRequestsCount: number,
    stats: IncrementalStats,
  ) => {
    if (!options.onTelemetry) return;
    options.onTelemetry({
      surfaceId: messageId,
      seq: ev.seq ?? seq,
      kind: ev.kind ?? "text",
      wireMode,
      compileMs,
      sourceLength: stats.totalBytes,
      committedBytes: stats.committedBytes,
      tailBytes: stats.tailBytes,
      diagnosticsCount,
      asyncRequestsCount,
    });
  };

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
      incremental.markBindingsChanged();
      hasResolvedUpdate = true;
    },
    setBindings(bindings: Record<string, unknown>) {
      for (const [k, v] of Object.entries(bindings)) {
        liveBindings[k] = v;
      }
      incremental.markBindingsChanged();
      hasResolvedUpdate = true;
    },
    push(delta: string): IntelligentUIStreamEvent | null {
      if (!delta) return null;
      incremental.append(delta);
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
        const step = incremental.prepareCurrent(liveBindings, { ...componentResults });
        const { prepared } = step;
        const compileMs = performance.now() - t0;
        triggerAsyncResolvers(prepared.asyncRequests);

        const patches: StreamEvent["v"] = [{ p: "/message/content/parts/0", o: "append", v: delta }];
        if (!step.repairedChanged && !hasResolvedUpdate) {
          const kind: UpdateKind = step.insideIncomplete ? "incomplete" : "text";
          const ev = recordEvent({
            ...nextEnvelope(),
            o: "patch",
            v: patches,
            kind,
            meta: { compileMs, format, wireMode, committedBytes: step.stats.committedBytes },
          });
          emitTelemetry(ev, compileMs, prepared.diagnostics.length, prepared.asyncRequests.length, step.stats);
          return ev;
        }

        const needAppData = !appDataSentOnce || hasResolvedUpdate;
        const kind: UpdateKind = hasResolvedUpdate ? "data" : "structure";
        hasResolvedUpdate = false;
        appDataSentOnce = true;

        if (includeLegacyPatches) {
          patches.push({ p: "/message/metadata/mdx/repaired", o: "replace", v: prepared.repairedSource });
          if (needAppData) {
            patches.push({ p: "/message/metadata/mdx/appData", o: "replace", v: prepared.appData });
          }
        }

        const fallbackChanged = prepared.fallbackMarkdown !== prevFallback;
        prevFallback = prepared.fallbackMarkdown;

        const ev = recordEvent({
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
          meta: { compileMs, format, wireMode, committedBytes: step.stats.committedBytes },
        });
        emitTelemetry(ev, compileMs, prepared.diagnostics.length, prepared.asyncRequests.length, step.stats);
        return ev;
      }

      const t0 = performance.now();
      const step = incremental.compileCurrent(liveBindings, { ...componentResults });
      const { compiled, codeChanged, constDelta, insideIncomplete } = step;
      const compileMs = performance.now() - t0;
      triggerAsyncResolvers(compiled.asyncRequests);

      const patches: StreamEvent["v"] = [{ p: "/message/content/parts/0", o: "append", v: delta }];

      const hasConstDelta = Object.keys(constDelta).length > 0;
      if (insideIncomplete && !codeChanged && !hasResolvedUpdate && !hasConstDelta) {
        const ev = recordEvent({
          ...nextEnvelope(),
          o: "patch",
          v: patches,
          kind: "incomplete",
          meta: { compileMs, format, wireMode, committedBytes: step.stats.committedBytes },
        });
        emitTelemetry(ev, compileMs, compiled.diagnostics.length, compiled.asyncRequests.length, step.stats);
        return ev;
      }

      const needAppData = !appDataSentOnce || hasResolvedUpdate;
      const fallbackChanged = compiled.fallbackMarkdown !== prevFallback;
      prevFallback = compiled.fallbackMarkdown;

      if (!codeChanged && emittedStructureOnce) {
        const kind: UpdateKind = hasResolvedUpdate ? "data" : "text";
        hasResolvedUpdate = false;
        appDataSentOnce = true;

        if (Object.keys(constDelta).length) {
          patches.push({ p: "/message/metadata/model_dil_v2/constants", o: "append", v: constDelta });
        }
        if (includeLegacyPatches && needAppData) {
          patches.push({ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData });
        }

        const ev = recordEvent({
          ...nextEnvelope(),
          o: "patch",
          v: patches,
          kind,
          compiled: {
            constants: constDelta,
            ...(needAppData ? { appData: compiled.appData } : {}),
            ...(fallbackChanged ? { fallbackMarkdown: compiled.fallbackMarkdown } : {}),
          } as CompiledWirePayload,
          meta: { compileMs, format, wireMode, committedBytes: step.stats.committedBytes },
        });
        emitTelemetry(ev, compileMs, compiled.diagnostics.length, compiled.asyncRequests.length, step.stats);
        return ev;
      }

      const isFirstStructure = !emittedStructureOnce;
      emittedStructureOnce = true;
      hasResolvedUpdate = false;
      appDataSentOnce = true;

      if (includeLegacyPatches) {
        patches.push({ p: "/message/metadata/model_dil_v2/code", o: "replace", v: compiled.code });
        patches.push({ p: "/message/metadata/model_dil_v2/constants", o: "replace", v: compiled.constants });
        if (needAppData) {
          patches.push({ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData });
        }
      }

      const ev = recordEvent({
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
        meta: { compileMs, format, wireMode, committedBytes: step.stats.committedBytes },
      });
      emitTelemetry(ev, compileMs, compiled.diagnostics.length, compiled.asyncRequests.length, step.stats);
      return ev;
    },
    pushDataUpdate(bindingsPatch?: Record<string, unknown>): IntelligentUIStreamEvent {
      if (bindingsPatch) {
        for (const [k, v] of Object.entries(bindingsPatch)) {
          liveBindings[k] = v;
        }
        incremental.markBindingsChanged();
      }
      hasResolvedUpdate = false;
      appDataSentOnce = true;
      if (wireMode === "mdx") {
        const { prepared } = incremental.prepareCurrent(liveBindings, { ...componentResults });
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
      const { compiled } = incremental.compileCurrent(liveBindings, { ...componentResults });
      return recordEvent({
        ...nextEnvelope(),
        o: "patch",
        kind: "data",
        v: [{ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData }],
        compiled: {
          constants: compiled.constants,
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
        const { prepared: finalPrepared } = incremental.prepareCurrent(liveBindings, {
          ...componentResults,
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
        const { compiled: finalCompiled } = incremental.compileCurrent(
          liveBindings,
          { ...componentResults },
          { isFinal: true },
        );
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
      const { compiled } = incremental.compileCurrent(
        liveBindings,
        { ...componentResults },
        { isFinal: true },
      );
      return {
        protocolVersion: PROTOCOL_VERSION,
        catalogVersion: catalogVer,
        surfaceId: messageId,
        format,
        source: incremental.getSource(),
        bindings: { ...liveBindings },
        ...(Object.keys(componentResults).length ? { componentResults: { ...componentResults } } : {}),
        ...(viewState && Object.keys(viewState).length ? { viewState: { ...viewState } } : {}),
        fallbackMarkdown: compiled.fallbackMarkdown,
        createdAt: new Date().toISOString(),
      };
    },
    getSource() {
      return incremental.getSource();
    },
    getStats() {
      return incremental.getStats();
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

function stripAsyncRequests(compiled: CompiledProgram): Omit<CompiledProgram, "asyncRequests"> {
  const { asyncRequests: _, ...rest } = compiled;
  return rest;
}

export { IncrementalCompiler, type IncrementalStats } from "../compiler/index.ts";

export {
  CATALOG_VERSION,
  catalogFingerprint,
  PROTOCOL_VERSION,
  type ActionCatalog,
  type ActionEnvelope,
  type ActionResultPayload,
  type ActionSchema,
  type ClientCapabilities,
  type FormFieldRule,
  type FormRules,
  type FormValidationResult,
  type IntelligentUIArchive,
  type QueryCatalog,
  type QueryRequestEnvelope,
  type QueryResultPayload,
  type QuerySchema,
  type ResourceLimits,
  type StandardSchemaV1,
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
export {
  actionCatalogToDocs,
  CATALOG,
  defineAction,
  defineActionCatalog,
  defineCatalog,
  defineComponent,
  defineQuery,
  defineQueryCatalog,
  DESIGN_TOKENS,
  extendCatalog,
  formatPropSchema,
  fromStandardSchema,
  isStandardSchema,
  normalizeSchema,
  queryCatalogToDocs,
  validateActionPayload,
  validateFormFields,
  validatePropValue,
  validateQueryParams,
} from "./catalog.ts";
export { autoFixMdx, formatValidationFeedback, stripOuterCodeFence, validateMdx } from "./validate.ts";
export type { ValidateOptions, ValidationIssue, ValidationResult, ValidationSeverity } from "./validate.ts";
