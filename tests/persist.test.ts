import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareMdx } from "../src/compiler/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";

test("restored view state wins over useState initial value", () => {
  const prepared = prepareMdx(`const [n, setN] = useState(1)\n<title>\${n}</title>`);
  const runtime = createRuntime({ onOps() {}, onAction() {} });
  runtime.restoreState({ n: 3 });
  runtime.loadMdx(prepared.repairedSource, prepared.appData);
  assert.equal(runtime.getState().n, 3);
});

test("reset without restore returns to initial value", () => {
  const prepared = prepareMdx(`const [n, setN] = useState(1)\n<button onClick={() => setN(n + 1)}>加一</button>`);
  const ops: { op: string; props?: Record<string, unknown> }[] = [];
  const runtime = createRuntime({
    onOps(next) {
      ops.push(...next);
    },
    onAction() {},
  });
  runtime.loadMdx(prepared.repairedSource, prepared.appData);
  const click = [...ops].reverse().find((op) => op.op === "SET" && op.props && "onClick" in op.props);
  runtime.dispatch((click!.props!.onClick as { __fn: number }).__fn, []);
  assert.equal(runtime.getState().n, 2);
  runtime.reset();
  runtime.loadMdx(prepared.repairedSource, prepared.appData);
  assert.equal(runtime.getState().n, 1);
});
