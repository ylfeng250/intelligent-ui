import { compileDil, prepareMdx, programFingerprint } from "../compiler/index.ts";
import { isInsideIncompleteTag } from "../compiler/repair.ts";
import { CATALOG } from "../shared/catalog.ts";
import type {
  AppData,
  AsyncRequest,
  CompiledProgram,
  ComponentCatalog,
  Diagnostic,
  SourceFormat,
  StreamEvent,
  UpdateKind,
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
   * "compile": ChatGPT official architecture — server compiles streaming MDX/DIL into
   *   JS program + incremental constants table + fallbackMarkdown (best cross-platform & security).
   * "mdx": Lightweight zero-JS wire mode — server only repairs partial MDX; client evaluates MDX.
   */
  wireMode?: "compile" | "mdx";
  catalog?: ComponentCatalog;
  /** Initial read-only authoritative data bindings (e.g. tool/DB outputs) */
  bindings?: Record<string, unknown>;
  /** Throttle recompilation to at most once per `compileIntervalMs` (default 0; recommend 80-150ms for live LLMs) */
  compileIntervalMs?: number;
  /** Optional hook triggered as soon as an <AsyncImage> tag closes mid-stream */
  resolveAsyncComponent?: AsyncComponentResolver;
};

export type IntelligentUIStreamOptions = StreamCompilerOptions;

export type IntelligentUIStreamEvent = StreamEvent & {
  kind?: UpdateKind;
  compiled?: Omit<CompiledProgram, "asyncRequests">;
  prepared?: {
    repairedSource: string;
    recoveryDiagnostics: Diagnostic[];
    diagnostics: Diagnostic[];
    appData: AppData;
    fallbackMarkdown: string;
  };
};

export type StreamCompiler = {
  /** Inject or update a read-only data binding (e.g., after the host executes its own tool call) */
  setBinding(name: string, value: unknown): void;
  /** Batch-merge read-only data bindings */
  setBindings(bindings: Record<string, unknown>): void;
  /** Feed the next raw Markdown/MDX text delta from your LLM and receive a UI patch event */
  push(delta: string): IntelligentUIStreamEvent | null;
  /** Flush any resolved AsyncImage results and produce the final authoritative "done" event */
  finish(): Promise<IntelligentUIStreamEvent[]>;
  /** Full accumulated Markdown/MDX source text so far (for archival / Prompt Cache history) */
  getSource(): string;
};

/**
 * Composable, transport-agnostic streaming compiler for Markdown/MDX text deltas.
 *
 * Host applications keep full control over their own Agent protocol (thinking, tool calls,
 * approvals, citations, WebSockets/SSE/gRPC). Feed ONLY text deltas into `compiler.push(delta)`
 * and optionally pass tool results into `compiler.setBinding(name, data)`.
 */
export function createStreamCompiler(options: StreamCompilerOptions = {}): StreamCompiler {
  const format = options.format ?? "mdx";
  const wireMode = options.wireMode ?? "compile";
  const catalog = options.catalog ?? CATALOG;
  const messageId = options.messageId ?? `msg_${Date.now().toString(36)}`;
  const compileIntervalMs = options.compileIntervalMs ?? 0;

  let fullSource = "";
  let prevCode = "";
  let prevConstants: Record<string, string> = {};
  let prevRepaired = "";
  let lastCompileAt = 0;

  const liveBindings: Record<string, unknown> = { ...(options.bindings ?? {}) };
  const componentResults: Record<string, unknown> = {};
  const inflight = new Map<string, Promise<void>>();
  let hasResolvedUpdate = false;

  const triggerAsyncResolvers = (requests: AsyncRequest[]) => {
    if (!options.resolveAsyncComponent) return;
    for (const req of requests) {
      if (inflight.has(req.id) || req.id in componentResults) continue;
      componentResults[req.id] = {
        componentName: req.componentName,
        state: { is_loading: true, images: [] },
      };
      const task = options
        .resolveAsyncComponent(req)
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
        return {
          o: "patch",
          kind: "incomplete",
          v: [{ p: "/message/content/parts/0", o: "append", v: delta }],
        };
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
        let kind: UpdateKind = "text";
        if (prepared.repairedSource === prevRepaired && !hasResolvedUpdate) {
          kind = prepared.recoveryDiagnostics.length ? "incomplete" : "text";
        } else {
          kind = hasResolvedUpdate ? "data" : "structure";
          hasResolvedUpdate = false;
          patches.push({ p: "/message/metadata/mdx/repaired", o: "replace", v: prepared.repairedSource });
          patches.push({ p: "/message/metadata/mdx/fallbackMarkdown", o: "replace", v: prepared.fallbackMarkdown });
          patches.push({ p: "/message/metadata/mdx/appData", o: "replace", v: prepared.appData });
        }
        prevRepaired = prepared.repairedSource;
        return {
          o: "patch",
          v: patches,
          kind,
          prepared: {
            repairedSource: prepared.repairedSource,
            recoveryDiagnostics: prepared.recoveryDiagnostics,
            diagnostics: prepared.diagnostics,
            appData: prepared.appData,
            fallbackMarkdown: prepared.fallbackMarkdown,
          },
          meta: { compileMs, format, wireMode },
        };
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

      let kind: UpdateKind = "text";
      if (inside && !codeChanged && !hasResolvedUpdate) {
        kind = "incomplete";
      } else if (!codeChanged && prevCode) {
        kind = hasResolvedUpdate ? "data" : "text";
        hasResolvedUpdate = false;
        if (Object.keys(constDelta).length) {
          patches.push({ p: "/message/metadata/model_dil_v2/constants", o: "append", v: constDelta });
        }
        patches.push({ p: "/message/metadata/model_dil_v2/fallbackMarkdown", o: "replace", v: compiled.fallbackMarkdown });
        if (kind === "data") {
          patches.push({ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData });
        }
      } else {
        kind = "structure";
        hasResolvedUpdate = false;
        patches.push({ p: "/message/metadata/model_dil_v2/code", o: "replace", v: compiled.code });
        patches.push({ p: "/message/metadata/model_dil_v2/constants", o: "replace", v: compiled.constants });
        patches.push({ p: "/message/metadata/model_dil_v2/fallbackMarkdown", o: "replace", v: compiled.fallbackMarkdown });
        patches.push({ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData });
      }
      prevCode = fp;
      prevConstants = { ...compiled.constants };

      return {
        o: "patch",
        v: patches,
        kind,
        compiled: stripAsyncRequests(compiled),
        meta: { compileMs, format, wireMode },
      };
    },
    async finish(): Promise<IntelligentUIStreamEvent[]> {
      const tail: IntelligentUIStreamEvent[] = [];
      if (inflight.size) {
        await Promise.allSettled(inflight.values());
        if (wireMode === "mdx") {
          const prepared = prepareMdx(fullSource, {
            bindings: liveBindings,
            componentResults: { ...componentResults },
            catalog,
          });
          tail.push({
            o: "patch",
            kind: "data",
            v: [{ p: "/message/metadata/mdx/appData", o: "replace", v: prepared.appData }],
            prepared: {
              repairedSource: prepared.repairedSource,
              recoveryDiagnostics: prepared.recoveryDiagnostics,
              diagnostics: prepared.diagnostics,
              appData: prepared.appData,
              fallbackMarkdown: prepared.fallbackMarkdown,
            },
          });
        } else {
          const compiled = compileDil(fullSource, {
            bindings: liveBindings,
            componentResults: { ...componentResults },
            format,
            catalog,
          });
          tail.push({
            o: "patch",
            kind: "data",
            v: [{ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData }],
            compiled: stripAsyncRequests(compiled),
          });
        }
      }

      if (wireMode === "mdx") {
        const finalPrepared = prepareMdx(fullSource, {
          bindings: liveBindings,
          componentResults: { ...componentResults },
          catalog,
        });
        tail.push({
          o: "done",
          kind: "done",
          prepared: {
            repairedSource: finalPrepared.repairedSource,
            recoveryDiagnostics: finalPrepared.recoveryDiagnostics,
            diagnostics: finalPrepared.diagnostics,
            appData: finalPrepared.appData,
            fallbackMarkdown: finalPrepared.fallbackMarkdown,
          },
          meta: { format, wireMode, messageId },
        });
      } else {
        const finalCompiled = compileDil(fullSource, {
          bindings: liveBindings,
          componentResults: { ...componentResults },
          format,
          catalog,
        });
        tail.push({
          o: "done",
          kind: "done",
          compiled: stripAsyncRequests(finalCompiled),
          meta: { format, wireMode, messageId },
        });
      }
      return tail;
    },
    getSource() {
      return fullSource;
    },
  };
}

/**
 * Convenience generator for pure text token streams (`AsyncIterable<string>`).
 * If your Agent stream also emits thinking/tool/citation frames, use `createStreamCompiler`
 * directly inside your own stream loop so you stay in full control of your transport protocol.
 */
export async function* createIntelligentUIStream(
  textStream: AsyncIterable<string>,
  options: IntelligentUIStreamOptions = {},
): AsyncGenerator<IntelligentUIStreamEvent> {
  const format = options.format ?? "mdx";
  const wireMode = options.wireMode ?? "compile";
  const messageId = options.messageId ?? `msg_${Date.now().toString(36)}`;
  const compiler = createStreamCompiler({ ...options, messageId, format, wireMode });

  yield {
    o: "add",
    kind: "create",
    message: { id: messageId, role: "assistant", format, wireMode },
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

/**
 * Optional helper for standalone SSE endpoints (Next.js App Router, Hono, Workers, Bun, Deno).
 */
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
          encoder.encode(encodeSseEvent({ o: "error", meta: { message: String(error) } })),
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

export { buildModelMessages, buildSystemPrompt } from "./prompt.ts";
export type { ActionDoc, BuildPromptOptions, ChatMessage, DataBindingDoc, StateSnapshotMap } from "./prompt.ts";
export { CATALOG, DESIGN_TOKENS, defineCatalog, defineComponent, extendCatalog } from "./catalog.ts";
export { autoFixMdx, formatValidationFeedback, stripOuterCodeFence, validateMdx } from "./validate.ts";
export type { ValidateOptions, ValidationIssue, ValidationResult, ValidationSeverity } from "./validate.ts";
