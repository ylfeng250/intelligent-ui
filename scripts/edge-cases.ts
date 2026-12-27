import { compileDil } from "../src/compiler/index.ts";
import { repairPartial } from "../src/compiler/repair.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import { SCENARIOS } from "../src/mock/scenarios.ts";

const results: { id: string; ok: boolean; detail: string }[] = [];

function check(id: string, ok: boolean, detail: string) {
  results.push({ id, ok, detail });
}

{
  const repaired = repairPartial("## Hello\n<box border\n");
  check("incomplete-tag", !repaired.source.includes("<box"), repaired.source);
}

{
  const compiled = compileDil(SCENARIOS.find((s) => s.id === "edge-invalid-props")!.dil);
  check(
    "invalid-props",
    compiled.diagnostics.some((d) => d.code === "unknown_prop") && compiled.diagnostics.some((d) => d.code === "invalid_literal"),
    JSON.stringify(compiled.diagnostics),
  );
}

{
  const compiled = compileDil(SCENARIOS.find((s) => s.id === "edge-throw")!.dil);
  const texts: string[] = [];
  const runtime = createRuntime({
    onOps(ops) {
      for (const op of ops) if (op.op === "CREATE" && op.text) texts.push(op.text);
    },
    onAction() {},
  });
  const ok = runtime.load(compiled.code, compiled.constants, compiled.appData);
  check("throw-isolation", ok && texts.includes("正常文本还在。") && texts.includes("抛错的表达式不应拖垮整页。"), texts.join("|"));
}

{
  const compiled = compileDil(SCENARIOS.find((s) => s.id === "edge-xss")!.dil);
  const texts: string[] = [];
  const runtime = createRuntime({
    onOps(ops) {
      for (const op of ops) if (op.op === "CREATE" && op.text) texts.push(op.text);
    },
    onAction() {},
  });
  runtime.load(compiled.code, compiled.constants, compiled.appData);
  check("xss-as-text", texts.some((v) => v.includes("<img src=x")), texts.join("|"));
}

{
  const compiled = compileDil(SCENARIOS.find((s) => s.id === "edge-unknown")!.dil);
  check("unknown-component", compiled.diagnostics.some((d) => d.code === "unknown_component"), JSON.stringify(compiled.diagnostics));
}

{
  const compiled = compileDil(`{@body const [n, setN] = DIL.useState(3)}
<slider min={1} max={10} value={n} onChange={setN}/>
<title>{n}</title>`);
  const runtime = createRuntime({ onOps() {}, onAction() {} });
  runtime.load(compiled.code, compiled.constants, compiled.appData);
  const again = compileDil(`{@body const [n, setN] = DIL.useState(3)}
<slider min={1} max={10} value={n} onChange={setN}/>
<title>{n}</title>
<text>tail</text>`);
  runtime.load(again.code, again.constants, again.appData);
  check("state-key", runtime.getState().n === 3, JSON.stringify(runtime.getState()));
}

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ results, failed: failed.length }, null, 2));
if (failed.length) process.exit(1);
