import assert from "node:assert/strict";
import { test } from "node:test";
import { streamScenario } from "../src/mock/stream.ts";

test("stream emits create, patches, and done", async () => {
  const kinds: string[] = [];
  let lastSource = "";
  for await (const event of streamScenario("team-plan", { intervalMs: 0, chunkSize: 24 })) {
    if (event.kind) kinds.push(event.kind);
    if (event.v) {
      for (const patch of event.v) {
        if (patch.p === "/message/content/parts/0") lastSource += String(patch.v);
      }
    }
  }
  assert.equal(kinds[0], "create");
  assert.equal(kinds.at(-1), "done");
  assert.ok(kinds.includes("structure"));
  assert.match(lastSource, /Team plan estimate/);
  assert.match(lastSource, /slider/);
});

test("async image scenario later patches appData", async () => {
  let sawData = false;
  for await (const event of streamScenario("async-image", { intervalMs: 0, chunkSize: 40, imageDelayMs: 10 })) {
    if (event.kind === "data") {
      sawData = true;
      const appData = event.compiled?.appData.opGenui.componentResults["lamb-hero"] as { state?: { images?: unknown[] } };
      assert.ok(appData?.state?.images?.length);
    }
  }
  assert.equal(sawData, true);
});
