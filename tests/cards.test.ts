import assert from "node:assert/strict";
import { test } from "node:test";
import { compileDil, prepareMdx } from "../src/compiler/index.ts";
import { getScenario } from "../src/mock/scenarios.ts";
import { streamScenario } from "../src/mock/stream.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import type { UIOp } from "../src/shared/types.ts";

function collectTexts(ops: UIOp[]): string[] {
  return ops
    .filter((op) => (op.op === "CREATE" && op.text) || op.op === "TEXT")
    .map((op) => (op.op === "CREATE" ? op.text ?? "" : op.op === "TEXT" ? op.text : ""));
}

test("DIL flagship product card compiles cleanly and updates price on variant/switch/qty changes", () => {
  const scenario = getScenario("product-card")!;
  assert.ok(scenario);
  const compiled = compileDil(scenario.dil, { bindings: scenario.bindings, format: "dil" });
  assert.equal(compiled.diagnostics.length, 0, JSON.stringify(compiled.diagnostics));
  assert.equal(compiled.recoveryDiagnostics.length, 0);

  const ops: UIOp[] = [];
  const runtime = createRuntime({ onOps(next) { ops.push(...next); }, onAction() {} });
  assert.equal(runtime.load(compiled.code, compiled.constants, compiled.appData), true);

  // Initial: basePrice 2499 - coupon 150 = 2349
  const initialTexts = collectTexts(ops).join(" ");
  assert.ok(initialTexts.includes("2349"), `expected 2349 in ${initialTexts}`);
  assert.ok(initialTexts.includes("XM6-BLK-01"));

  // Switch to sand variant (+100 -> 2449, stock 4)
  const sandBtn = ops.find((op) => op.op === "CREATE" && op.type === "text" && op.text === "暖砂金 +¥100");
  assert.ok(sandBtn);
  const sandPlace = ops.find((op) => op.op === "PLACE" && op.id === sandBtn.id);
  assert.ok(sandPlace && sandPlace.op === "PLACE");
  const sandSet = [...ops].reverse().find((op) => op.op === "SET" && op.id === sandPlace.parent && "onClick" in op.props);
  assert.ok(sandSet && sandSet.op === "SET");

  ops.length = 0;
  runtime.dispatch((sandSet.props.onClick as { __fn: number }).__fn, []);
  assert.equal(runtime.getState().color, "sand");
  const afterTexts = collectTexts(ops).join(" ");
  assert.ok(afterTexts.includes("2449"), `expected 2449 in ${afterTexts}`);
  assert.ok(afterTexts.includes("XM6-SND-03"));
});

test("MDX flagship product card streams without JS and updates state locally", async () => {
  const scenario = getScenario("mdx-product-card")!;
  assert.ok(scenario);
  let sawCode = false;
  let finalPrepared = null as ReturnType<typeof prepareMdx> | null;
  for await (const event of streamScenario("mdx-product-card", { intervalMs: 0, chunkSize: 48 })) {
    if (event.compiled?.code) sawCode = true;
    if (event.prepared) finalPrepared = event.prepared;
  }
  assert.equal(sawCode, false);
  assert.ok(finalPrepared);
  assert.equal(finalPrepared.diagnostics.length, 0, JSON.stringify(finalPrepared.diagnostics));

  const ops: UIOp[] = [];
  const runtime = createRuntime({ onOps(next) { ops.push(...next); }, onAction() {} });
  assert.equal(runtime.loadMdx(finalPrepared.repairedSource, finalPrepared.appData), true);
  assert.ok(collectTexts(ops).join(" ").includes("2349"));

  // Restore saved state (sand + qty 2 + tradeIn true => (2499+100)*2 - 450 = 4748)
  runtime.reset();
  runtime.restoreState({ color: "sand", qty: 2, tradeIn: true, coupon: true });
  ops.length = 0;
  assert.equal(runtime.loadMdx(finalPrepared.repairedSource, finalPrepared.appData), true);
  assert.ok(collectTexts(ops).join(" ").includes("4748"), collectTexts(ops).join(" "));
});

test("DIL and MDX multi-product shelf render select, grid cards, cart summary, and comparison table", () => {
  for (const id of ["product-shelf", "mdx-shop-shelf"]) {
    const scenario = getScenario(id)!;
    assert.ok(scenario);
    const ops: UIOp[] = [];
    const runtime = createRuntime({ onOps(next) { ops.push(...next); }, onAction() {} });
    if (scenario.format === "mdx") {
      const prepared = prepareMdx(scenario.dil, { bindings: scenario.bindings });
      assert.equal(prepared.diagnostics.length, 0, `${id}: ${JSON.stringify(prepared.diagnostics)}`);
      assert.equal(runtime.loadMdx(prepared.repairedSource, prepared.appData), true);
    } else {
      const compiled = compileDil(scenario.dil, { bindings: scenario.bindings, format: "dil" });
      assert.equal(compiled.diagnostics.length, 0, `${id}: ${JSON.stringify(compiled.diagnostics)}`);
      assert.equal(runtime.load(compiled.code, compiled.constants, compiled.appData), true);
    }
    assert.ok(ops.some((op) => op.op === "CREATE" && op.type === "select"), `${id}: missing select`);
    assert.ok(ops.some((op) => op.op === "CREATE" && op.type === "table"), `${id}: missing table`);
    assert.ok(ops.some((op) => op.op === "CREATE" && op.type === "progress"), `${id}: missing progress`);
    const texts = collectTexts(ops).join(" ");
    assert.ok(texts.includes("StudioView 27U 4K 显示器"), `${id}: missing monitor`);
    assert.ok(texts.includes("KeyCraft 75 Pro 机械键盘"), `${id}: missing keyboard`);
    assert.ok(texts.includes("Barista Pro 意式咖啡机"), `${id}: missing coffee`);
    assert.ok(texts.includes("899"), `${id}: initial cart total should include keyboard 899`);
  }
});

test("MDX Kyoto hotel booking card streams AsyncImage and computes tax-inclusive total", async () => {
  let sawImageData = false;
  let finalPrepared = null as ReturnType<typeof prepareMdx> | null;
  for await (const event of streamScenario("mdx-hotel-booking", { intervalMs: 0, chunkSize: 60, imageDelayMs: 5 })) {
    if (event.kind === "data") sawImageData = true;
    if (event.prepared) finalPrepared = event.prepared;
  }
  assert.equal(sawImageData, true);
  assert.ok(finalPrepared);
  assert.equal(finalPrepared.diagnostics.length, 0, JSON.stringify(finalPrepared.diagnostics));

  const ops: UIOp[] = [];
  const runtime = createRuntime({ onOps(next) { ops.push(...next); }, onAction() {} });
  assert.equal(runtime.loadMdx(finalPrepared.repairedSource, finalPrepared.appData), true);
  // Initial: river 2180*2 + breakfast 240*2 = 4840; tax 484; total 5324
  assert.ok(collectTexts(ops).join(" ").includes("5324"), collectTexts(ops).join(" "));
});
