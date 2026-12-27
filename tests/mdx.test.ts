import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareMdx } from "../src/compiler/index.ts";
import { repairPartial } from "../src/compiler/repair.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import { streamScenario } from "../src/mock/stream.ts";

const BAKESALE = `## 糕点义卖

const [n, setN] = useState(10)

已筹得 \${n * 2}
<button onClick={() => setN(n + 1)}>
  卖出一块曲奇
</button>
`;

test("mdx server only repairs source and does not emit JS", () => {
  const prepared = prepareMdx(BAKESALE);
  assert.match(prepared.repairedSource, /useState\(10\)/);
  assert.match(prepared.repairedSource, /<button/);
  assert.equal("code" in prepared, false);
});

test("mdx implicit-closes an open start tag during streaming", () => {
  const repaired = repairPartial(`## 糕点义卖\n\n<box border padding={3}>\n  <text>先出现</text>\n`, { implicitClose: true });
  assert.match(repaired.source, /<\/box>/);
  const prepared = prepareMdx(`<box border padding={3}>`);
  assert.match(prepared.repairedSource, /<\/box>/);
});

test("mdx client runtime renders repaired source and updates local state", () => {
  const prepared = prepareMdx(BAKESALE);
  const ops: { op: string; type?: string; text?: string; props?: Record<string, unknown> }[] = [];
  const runtime = createRuntime({
    onOps(next) {
      ops.push(...next);
    },
    onAction() {},
  });
  assert.equal(runtime.loadMdx(prepared.repairedSource, prepared.appData), true);
  const texts = ops.filter((op) => op.op === "CREATE" && op.text).map((op) => (op.op === "CREATE" ? op.text : ""));
  assert.ok(texts.includes("糕点义卖"));
  assert.ok(texts.includes("已筹得 ") || texts.some((t) => String(t).includes("已筹得")));
  const click = [...ops].reverse().find((op) => op.op === "SET" && op.props && "onClick" in op.props);
  assert.ok(click?.props);
  runtime.dispatch((click!.props!.onClick as { __fn: number }).__fn, []);
  assert.equal(runtime.getState().n, 11);
});

test("mdx stream sends repaired MDX and never sends compiled JS", async () => {
  let sawRepaired = false;
  let sawCode = false;
  for await (const event of streamScenario("mdx-bakesale", { intervalMs: 0, chunkSize: 20 })) {
    if (event.prepared?.repairedSource.includes("<button")) sawRepaired = true;
    if (event.compiled?.code) sawCode = true;
    if (event.v?.some((patch) => patch.p.includes("/code"))) sawCode = true;
  }
  assert.equal(sawRepaired, true);
  assert.equal(sawCode, false);
});
