import { DEMO_CATALOG } from "../app/custom-components.ts";
import { compileDil, prepareMdx, programFingerprint } from "../compiler/index.ts";
import { isInsideIncompleteTag } from "../compiler/repair.ts";
import type { CompiledProgram, DemoScenarioCitation, StreamEvent, UpdateKind } from "../shared/types.ts";
import { emptyAppData } from "../shared/types.ts";
import { getScenario } from "./scenarios.ts";

/** Demo host event shape (thinking/tool/citation belong to the demo host app, NOT the SDK) */
type DemoToolEvent = {
  id: string;
  name: string;
  label?: string;
  status: "running" | "ok" | "error";
  args?: Record<string, unknown>;
  summary?: string;
  bindAs?: string;
  data?: unknown;
};

export type DemoStreamEvent = StreamEvent & {
  kind?: UpdateKind | "thinking" | "tool" | "citation";
  thinking?: string;
  tool?: DemoToolEvent;
  citation?: DemoScenarioCitation;
  compiled?: CompiledProgram;
  prepared?: ReturnType<typeof prepareMdx>;
  stats?: StreamStats;
};

export type StreamOptions = {
  chunkSize?: number;
  intervalMs?: number;
  imageDelayMs?: number;
};

export type StreamStats = {
  updates: number;
  structure: number;
  text: number;
  incomplete: number;
  data: number;
  bytes: number;
  codeBytes: number;
  compileMs: number[];
};

export async function* streamScenario(
  scenarioId: string,
  options: StreamOptions = {},
): AsyncGenerator<DemoStreamEvent> {
  const scenario = getScenario(scenarioId);
  if (!scenario) {
    yield { o: "error", meta: { message: `unknown scenario ${scenarioId}` } };
    return;
  }
  const chunkSize = options.chunkSize ?? 18;
  const intervalMs = options.intervalMs ?? 55;
  const imageDelayMs = options.imageDelayMs ?? 1100;

  const stats: StreamStats = {
    updates: 0,
    structure: 0,
    text: 0,
    incomplete: 0,
    data: 0,
    bytes: 0,
    codeBytes: 0,
    compileMs: [],
  };

  yield {
    o: "add",
    kind: "create",
    message: {
      id: `msg_${scenario.id}`,
      role: "assistant",
      scenarioId: scenario.id,
      prompt: scenario.prompt,
    },
  };

  let emitted = 0;
  let prev: CompiledProgram | null = null;
  let prevCode = "";
  const source = scenario.dil;
  const pendingImages = new Map<string, number>();
  const format = scenario.format ?? "dil";
  const liveBindings: Record<string, unknown> = { ...(scenario.bindings ?? {}) };

  if (scenario.thinking?.length) {
    for (const line of scenario.thinking) {
      yield { o: "patch", kind: "thinking", thinking: line };
      if (intervalMs > 0) await sleep(Math.min(180, intervalMs * 2));
    }
  }

  if (scenario.toolCalls?.length) {
    for (const call of scenario.toolCalls) {
      yield {
        o: "patch",
        kind: "tool",
        tool: { id: call.id, name: call.name, label: call.label, status: "running", args: call.args },
      };
      if (intervalMs > 0) await sleep(call.delayMs ?? Math.min(360, intervalMs * 4));
      if (call.bindAs && call.data !== undefined) {
        liveBindings[call.bindAs] = call.data;
      }
      yield {
        o: "patch",
        kind: "tool",
        tool: {
          id: call.id,
          name: call.name,
          label: call.label,
          status: "ok",
          args: call.args,
          summary: call.summary,
          bindAs: call.bindAs,
          data: call.data,
        },
      };
    }
  }

  if (format === "mdx") {
    yield* streamMdx({ ...scenario, bindings: liveBindings }, source, { chunkSize, intervalMs, imageDelayMs }, stats);
    if (scenario.citations?.length) {
      for (const citation of scenario.citations) {
        yield { o: "patch", kind: "citation", citation };
      }
    }
    return;
  }

  while (emitted < source.length) {
    const nextLen = Math.min(source.length, emitted + chunkSize);
    const delta = source.slice(emitted, nextLen);
    emitted = nextLen;
    const partial = source.slice(0, emitted);
    const t0 = performance.now();
    const compiled = compileDil(partial, {
      bindings: liveBindings,
      componentResults: {},
      format: scenario.format ?? "dil",
      catalog: DEMO_CATALOG,
    });
    const compileMs = performance.now() - t0;
    stats.compileMs.push(compileMs);

    const patches: StreamEvent["v"] = [{ p: "/message/content/parts/0", o: "append", v: delta }];
    let kind: UpdateKind = "text";
    const inside = isInsideIncompleteTag(partial) && compiled.recoveryDiagnostics.length > 0;
    const codeChanged = programFingerprint(compiled.code) !== prevCode;

    if (inside && !codeChanged) {
      kind = "incomplete";
      stats.incomplete += 1;
    } else if (!codeChanged && prev) {
      kind = "text";
      stats.text += 1;
      patches.push({ p: "/message/metadata/model_dil_v2/constants", o: "replace", v: compiled.constants });
      patches.push({ p: "/message/metadata/model_dil_v2/fallbackMarkdown", o: "replace", v: compiled.fallbackMarkdown });
    } else {
      kind = "structure";
      stats.structure += 1;
      patches.push({ p: "/message/metadata/model_dil_v2/code", o: "replace", v: compiled.code });
      patches.push({ p: "/message/metadata/model_dil_v2/constants", o: "replace", v: compiled.constants });
      patches.push({ p: "/message/metadata/model_dil_v2/fallbackMarkdown", o: "replace", v: compiled.fallbackMarkdown });
      patches.push({ p: "/message/metadata/model_dil_v2/diagnostics", o: "replace", v: compiled.diagnostics });
      patches.push({ p: "/message/metadata/model_dil_v2/recoveryDiagnostics", o: "replace", v: compiled.recoveryDiagnostics });
      patches.push({ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData });
      stats.codeBytes += compiled.code.length;
    }

    const event = {
      o: "patch" as const,
      v: patches,
      kind,
      compiled,
      meta: { compileMs, emitted, total: source.length, kind },
    };
    stats.updates += 1;
    stats.bytes += JSON.stringify(event.v).length;
    prev = compiled;
    prevCode = programFingerprint(compiled.code);

    for (const req of compiled.asyncRequests) {
      if (!pendingImages.has(req.id) && scenario.images?.[req.id]) {
        pendingImages.set(req.id, Date.now() + imageDelayMs);
      }
    }

    yield event;
    if (intervalMs > 0) await sleep(intervalMs);
  }

  if (pendingImages.size) {
    const wait = Math.max(0, Math.max(...pendingImages.values()) - Date.now());
    if (wait > 0) await sleep(wait);
    const compiled = compileDil(source, { bindings: liveBindings, format: scenario.format ?? "dil" });
    const results: Record<string, unknown> = {};
    for (const [id, image] of Object.entries(scenario.images ?? {})) {
      results[id] = {
        componentName: "AsyncImage",
        state: {
          is_loading: false,
          images: [{ content_url: image.url, alt: image.alt }],
        },
      };
    }
    compiled.appData.opGenui.componentResults = results;
    stats.data += 1;
    stats.updates += 1;
    yield {
      o: "patch",
      kind: "data",
      compiled,
      v: [{ p: "/message/metadata/model_dil_v2/appData", o: "replace", v: compiled.appData }],
      meta: { kind: "data" },
    };
  }

  yield {
    o: "done",
    kind: "done",
    stats,
    compiled: compileDil(source, {
      bindings: liveBindings,
      format: scenario.format ?? "dil",
      catalog: DEMO_CATALOG,
      componentResults: Object.fromEntries(
        Object.entries(scenario.images ?? {}).map(([id, image]) => [
          id,
          { componentName: "AsyncImage", state: { is_loading: false, images: [{ content_url: image.url, alt: image.alt }] } },
        ]),
      ),
    }),
    meta: { stats },
  };
}

async function* streamMdx(
  scenario: NonNullable<ReturnType<typeof getScenario>>,
  source: string,
  options: { chunkSize: number; intervalMs: number; imageDelayMs: number },
  stats: StreamStats,
): AsyncGenerator<StreamEvent & { kind?: UpdateKind; compiled?: CompiledProgram; prepared?: ReturnType<typeof prepareMdx>; stats?: StreamStats }> {
  let emitted = 0;
  let prevRepaired = "";
  const pendingImages = new Map<string, number>();

  while (emitted < source.length) {
    const nextLen = Math.min(source.length, emitted + options.chunkSize);
    const delta = source.slice(emitted, nextLen);
    emitted = nextLen;
    const partial = source.slice(0, emitted);
    const t0 = performance.now();
    const prepared = prepareMdx(partial, { bindings: scenario.bindings, catalog: DEMO_CATALOG });
    const repairMs = performance.now() - t0;
    stats.compileMs.push(repairMs);

    const patches: StreamEvent["v"] = [{ p: "/message/content/parts/0", o: "append", v: delta }];
    let kind: UpdateKind = "text";
    if (prepared.repairedSource === prevRepaired) {
      kind = prepared.recoveryDiagnostics.length ? "incomplete" : "text";
      if (kind === "incomplete") stats.incomplete += 1;
      else stats.text += 1;
    } else {
      kind = "structure";
      stats.structure += 1;
      patches.push({ p: "/message/metadata/mdx/repaired", o: "replace", v: prepared.repairedSource });
      patches.push({ p: "/message/metadata/mdx/recoveryDiagnostics", o: "replace", v: prepared.recoveryDiagnostics });
      patches.push({ p: "/message/metadata/mdx/diagnostics", o: "replace", v: prepared.diagnostics });
      patches.push({ p: "/message/metadata/mdx/appData", o: "replace", v: prepared.appData });
    }

    for (const req of prepared.asyncRequests) {
      if (!pendingImages.has(req.id) && scenario.images?.[req.id]) {
        pendingImages.set(req.id, Date.now() + options.imageDelayMs);
      }
    }

    stats.updates += 1;
    stats.bytes += JSON.stringify(patches).length;
    prevRepaired = prepared.repairedSource;
    yield {
      o: "patch",
      v: patches,
      kind,
      prepared,
      meta: { compileMs: repairMs, emitted, total: source.length, kind, format: "mdx" },
    };
    if (options.intervalMs > 0) await sleep(options.intervalMs);
  }

  if (pendingImages.size) {
    const wait = Math.max(0, Math.max(...pendingImages.values()) - Date.now());
    if (wait > 0) await sleep(wait);
    const prepared = prepareMdx(source, { bindings: scenario.bindings });
    const results: Record<string, unknown> = {};
    for (const [id, image] of Object.entries(scenario.images ?? {})) {
      results[id] = {
        componentName: "AsyncImage",
        state: { is_loading: false, images: [{ content_url: image.url, alt: image.alt }] },
      };
    }
    prepared.appData.opGenui.componentResults = results;
    stats.data += 1;
    stats.updates += 1;
    yield {
      o: "patch",
      kind: "data",
      prepared,
      v: [{ p: "/message/metadata/mdx/appData", o: "replace", v: prepared.appData }],
      meta: { kind: "data", format: "mdx" },
    };
  }

  yield {
    o: "done",
    kind: "done",
    stats,
    prepared: prepareMdx(source, {
      bindings: scenario.bindings,
      componentResults: Object.fromEntries(
        Object.entries(scenario.images ?? {}).map(([id, image]) => [
          id,
          { componentName: "AsyncImage", state: { is_loading: false, images: [{ content_url: image.url, alt: image.alt }] } },
        ]),
      ),
    }),
    meta: { stats, format: "mdx" },
  };
}

export function compileScenario(scenarioId: string) {
  const scenario = getScenario(scenarioId);
  if (!scenario) return null;
  return compileDil(scenario.dil, { bindings: scenario.bindings, format: scenario.format ?? "dil" });
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function emptyMessageAppData() {
  return emptyAppData();
}
