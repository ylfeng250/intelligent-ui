import type http from "node:http";
import { DEMO_CATALOG } from "../src/app/custom-components.ts";
import { compileDil } from "../src/compiler/index.ts";
import { SCENARIOS, getScenario } from "../src/mock/scenarios.ts";
import { streamScenario } from "../src/mock/stream.ts";
import { buildSystemPrompt } from "../src/sdk/prompt.ts";

const viewStates = new Map<string, Record<string, unknown>>();
const MAX_BODY = 8 * 1024;

export async function handleApi(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);

  if (url.pathname === "/healthz") {
    json(res, { ok: true });
    return true;
  }

  if (url.pathname === "/api/view-state" && req.method === "GET") {
    const id = url.searchParams.get("id") ?? "";
    json(res, { id, state: viewStates.get(id) ?? {} });
    return true;
  }

  if (url.pathname === "/api/view-state" && req.method === "POST") {
    const parsed = await readJson<{ id?: string; state?: Record<string, unknown> }>(req, res);
    if (!parsed) return true;
    if (parsed.id) viewStates.set(parsed.id, parsed.state ?? {});
    json(res, { ok: true });
    return true;
  }

  if (url.pathname === "/api/scenarios") {
    json(res, SCENARIOS.map(({ dil, followUps, ...rest }) => ({ ...rest, format: rest.format ?? "dil" })));
    return true;
  }

  if (url.pathname === "/api/system-prompt") {
    const scenarioId = url.searchParams.get("scenarioId") ?? "";
    const scenario = scenarioId ? getScenario(scenarioId) : undefined;
    const format = (url.searchParams.get("format") as "dil" | "mdx" | null) ?? scenario?.format ?? "mdx";
    const mergedBindings: Record<string, unknown> = { ...(scenario?.bindings ?? {}) };
    for (const call of scenario?.toolCalls ?? []) {
      if (call.bindAs && call.data !== undefined) mergedBindings[call.bindAs] = call.data;
    }
    const prompt = buildSystemPrompt({
      catalog: DEMO_CATALOG,
      format,
      dataBindings: Object.keys(mergedBindings).length ? mergedBindings : undefined,
      allowAppBlock: true,
      includeExamples: true,
    });
    json(res, { format, scenarioId: scenario?.id ?? null, prompt });
    return true;
  }

  if (url.pathname === "/api/compile" && req.method === "POST") {
    const parsed = await readJson<{ source?: string; scenarioId?: string }>(req, res);
    if (!parsed) return true;
    const scenario = parsed.scenarioId ? getScenario(parsed.scenarioId) : undefined;
    const compiled = compileDil(parsed.source ?? scenario?.dil ?? "", {
      bindings: scenario?.bindings,
      format: scenario?.format ?? "dil",
      catalog: DEMO_CATALOG,
    });
    json(res, compiled);
    return true;
  }

  if (url.pathname === "/api/chat" && req.method === "POST") {
    const parsed = await readJson<{
      scenarioId?: string;
      message?: string;
      intervalMs?: number;
      chunkSize?: number;
    }>(req, res);
    if (!parsed) return true;
    const scenario = resolveScenario(parsed.scenarioId, parsed.message);
    if (!scenario) {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "unknown scenario" }));
      return true;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    try {
      for await (const event of streamScenario(scenario.id, {
        intervalMs: parsed.intervalMs,
        chunkSize: parsed.chunkSize,
      })) {
        const payload = {
          o: event.o,
          v: event.v,
          message: event.message,
          kind: event.kind,
          thinking: event.thinking,
          tool: event.tool,
          citation: event.citation,
          meta: event.meta,
          compiled: event.compiled
            ? {
                code: event.compiled.code,
                constants: event.compiled.constants,
                fallbackMarkdown: event.compiled.fallbackMarkdown,
                diagnostics: event.compiled.diagnostics,
                recoveryDiagnostics: event.compiled.recoveryDiagnostics,
                appData: event.compiled.appData,
                repairedSource: event.compiled.repairedSource,
              }
            : undefined,
          prepared: event.prepared
            ? {
                repairedSource: event.prepared.repairedSource,
                recoveryDiagnostics: event.prepared.recoveryDiagnostics,
                diagnostics: event.prepared.diagnostics,
                appData: event.prepared.appData,
              }
            : undefined,
          stats: event.stats,
        };
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    } catch (error) {
      res.write(`data: ${JSON.stringify({ o: "error", meta: { message: String(error) } })}\n\n`);
    }
    res.end();
    return true;
  }

  return false;
}

function json(res: http.ServerResponse, data: unknown) {
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readJson<T>(req: http.IncomingMessage, res: http.ServerResponse): Promise<T | null> {
  try {
    const body = await readBody(req);
    return JSON.parse(body || "{}") as T;
  } catch {
    res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "invalid json" }));
    return null;
  }
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk as Buffer);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function resolveScenario(scenarioId?: string, message?: string) {
  if (scenarioId && getScenario(scenarioId)) return getScenario(scenarioId);
  if (!message) return getScenario("team-plan");
  const hit = SCENARIOS.find((item) => message.includes(item.prompt.slice(0, 8)) || item.prompt.includes(message));
  return hit ?? getScenario("team-plan");
}
