import { compileDil } from "../src/compiler/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import { SCENARIOS } from "../src/mock/scenarios.ts";
import { streamScenario } from "../src/mock/stream.ts";

function time(fn: () => void, n = 50): { avg: number; max: number } {
  const samples: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  return {
    avg: Number((samples.reduce((a, b) => a + b, 0) / samples.length).toFixed(3)),
    max: Number(Math.max(...samples).toFixed(3)),
  };
}

const report: Record<string, unknown> = {};

for (const scenario of SCENARIOS.filter((s) => s.group !== "edge" || s.id === "perf-long")) {
  const compile = time(() => compileDil(scenario.dil, { bindings: scenario.bindings }), 40);
  const compiled = compileDil(scenario.dil, { bindings: scenario.bindings });
  const runtime = createRuntime({ onOps() {}, onAction() {} });
  const render = time(() => runtime.load(compiled.code, compiled.constants, compiled.appData), 20);
  report[scenario.id] = {
    chars: scenario.dil.length,
    codeBytes: compiled.code.length,
    constants: Object.keys(compiled.constants).length,
    compile,
    render,
  };
}

const streamStats: Record<string, unknown> = {};
for (const id of ["team-plan", "bagel", "perf-long"]) {
  let last: unknown = null;
  const t0 = performance.now();
  for await (const event of streamScenario(id, { intervalMs: 0, chunkSize: 18 })) {
    if (event.stats) last = event.stats;
  }
  streamStats[id] = { elapsedMs: Number((performance.now() - t0).toFixed(1)), stats: last };
}

const long = SCENARIOS.find((s) => s.id === "perf-long")!;
const prefixes = [0.1, 0.25, 0.5, 0.75, 1].map((p) => Math.floor(long.dil.length * p));
const prefixCompile = prefixes.map((n) => {
  const src = long.dil.slice(0, n);
  const t0 = performance.now();
  const compiled = compileDil(src);
  return { chars: n, ms: Number((performance.now() - t0).toFixed(3)), codeBytes: compiled.code.length };
});

console.log(JSON.stringify({ report, streamStats, prefixCompile }, null, 2));
