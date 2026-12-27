import assert from "node:assert/strict";
import { test } from "node:test";
import { compileDil } from "../src/compiler/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import type { UIOp } from "../src/shared/types.ts";

function collect() {
  const ops: UIOp[] = [];
  const runtime = createRuntime({
    onOps(next) {
      ops.push(...next);
    },
    onAction() {},
  });
  return { ops, runtime };
}

test("first render creates slider and price text", () => {
  const compiled = compileDil(`## Team plan estimate
{@body const [seats, setSeats] = DIL.useState(8)}
{@body const price = seats * 29}
<box border padding={3} gap={2}>
  <slider min={1} max={50} value={seats} onChange={setSeats}/>
  <title size="xl">{price}</title>
</box>`);
  const { ops, runtime } = collect();
  const ok = runtime.load(compiled.code, compiled.constants, compiled.appData);
  assert.equal(ok, true);
  assert.ok(ops.some((op) => op.op === "CREATE" && op.type === "slider"));
  assert.ok(ops.some((op) => op.op === "CREATE" && op.type === "title"));
  const texts = ops.filter((op) => op.op === "CREATE" && op.type === "text").map((op) => (op.op === "CREATE" ? op.text : ""));
  assert.ok(texts.includes("232") || ops.some((op) => op.op === "TEXT" && op.text === "232"));
});

test("slider interaction updates price without reloading program", () => {
  const compiled = compileDil(`{@body const [seats, setSeats] = DIL.useState(8)}
{@body const price = seats * 29}
<slider min={1} max={50} value={seats} onChange={setSeats}/>
<title>{price}</title>`);
  const { ops, runtime } = collect();
  runtime.load(compiled.code, compiled.constants, compiled.appData);
  const setOp = ops.find((op) => op.op === "SET" && op.props && "onChange" in op.props);
  assert.ok(setOp && setOp.op === "SET");
  const fn = (setOp.props.onChange as { __fn: number }).__fn;
  ops.length = 0;
  runtime.dispatch(fn, [9]);
  const state = runtime.getState();
  assert.equal(state.seats, 9);
  assert.ok(ops.some((op) => (op.op === "TEXT" && op.text === "261") || (op.op === "CREATE" && op.text === "261") || (op.op === "SET" && JSON.stringify(op.props).includes("261"))));
});

test("state survives recompilation", () => {
  const first = compileDil(`{@body const [seats, setSeats] = DIL.useState(8)}
<slider min={1} max={50} value={seats} onChange={setSeats}/>`);
  const second = compileDil(`{@body const [seats, setSeats] = DIL.useState(8)}
<slider min={1} max={50} value={seats} onChange={setSeats}/>
<title>more text arrived</title>`);
  const { ops, runtime } = collect();
  runtime.load(first.code, first.constants, first.appData);
  const setOp = [...ops].reverse().find((op) => op.op === "SET" && op.props && "onChange" in op.props);
  const fn = (setOp && setOp.op === "SET" ? (setOp.props.onChange as { __fn: number }).__fn : 0);
  runtime.dispatch(fn, [12]);
  runtime.load(second.code, second.constants, second.appData);
  assert.equal(runtime.getState().seats, 12);
});

test("throwing expression does not abort the rest of the tree", () => {
  const compiled = compileDil(`<text>before</text>
<title>{missing.value}</title>
<text>after</text>`);
  const { ops, runtime } = collect();
  const ok = runtime.load(compiled.code, compiled.constants, compiled.appData);
  assert.equal(ok, true);
  const texts = ops.filter((op) => op.op === "CREATE").map((op) => (op.op === "CREATE" ? op.text : ""));
  assert.ok(texts.includes("before"));
  assert.ok(texts.includes("after"));
});
