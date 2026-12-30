import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { RuntimeHost } from "../src/runtime/host.ts";

test("RuntimeHost supports custom workerFactory override without requiring global Worker", () => {
  const posted: unknown[] = [];
  let terminated = false;

  const fakeWorker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    postMessage(data: unknown) {
      posted.push(data);
    },
    terminate() {
      terminated = true;
    },
  };

  const prevWorker = (globalThis as Record<string, unknown>).Worker;
  (globalThis as Record<string, unknown>).Worker = function FakeWorkerCtor() {};
  try {
    const opsReceived: unknown[] = [];
    const host = new RuntimeHost(
      {
        onOps(ops) {
          opsReceived.push(...ops);
        },
        onAction() {},
        onError() {},
      },
      800,
      undefined,
      {
        surfaceId: "custom_worker_surface",
        workerFactory: () => fakeWorker as unknown as Worker,
      },
    );

    host.load('DIL.render("ok")', {}, { opGenui: { componentResults: {}, modelDataBindings: {} } });
    // Message is queued until Worker posts `{ type: "ready" }`
    assert.equal(posted.length, 0);

    fakeWorker.onmessage?.({ data: { type: "ready" } } as MessageEvent);
    assert.equal(posted.length, 1);
    assert.equal((posted[0] as { type: string }).type, "load");

    fakeWorker.onmessage?.({
      data: {
        type: "ops",
        surfaceId: "custom_worker_surface",
        ops: [{ op: "CREATE", id: 1, type: "text", text: "hi" }],
        meta: { renderMs: 0.1, opCount: 1 },
      },
    } as MessageEvent);
    assert.equal(opsReceived.length, 1);

    host.destroy();
    assert.equal(terminated, true);
  } finally {
    if (prevWorker === undefined) delete (globalThis as Record<string, unknown>).Worker;
    else (globalThis as Record<string, unknown>).Worker = prevWorker;
  }
});

test("compiled dist-sdk artifacts are pure ESM JS + .d.ts compatible with Node 20 LTS", async () => {
  const distDir = resolve("dist-sdk");
  if (!existsSync(distDir)) {
    // Skip only if dist-sdk has not been built yet in an isolated test run
    return;
  }

  const hostJs = readFileSync(resolve(distDir, "runtime/host.js"), "utf8");
  assert.ok(hostJs.includes('new URL("./worker.js", import.meta.url)'), "host.js must point to ./worker.js");
  assert.equal(hostJs.includes("./worker.ts"), false, "host.js must not reference ./worker.ts");

  assert.equal(existsSync(resolve(distDir, "runtime/worker.js")), true);
  assert.equal(existsSync(resolve(distDir, "renderer/appblock-sandbox.html")), true);
  assert.equal(existsSync(resolve(distDir, "sdk/styles.css")), true);
  assert.equal(existsSync(resolve(distDir, "sdk/index.d.ts")), true);
  assert.equal(existsSync(resolve(distDir, "sdk/server.d.ts")), true);
  assert.equal(existsSync(resolve(distDir, "sdk/client.d.ts")), true);

  // Dynamically import compiled JS subpaths (exact Node 20 LTS execution path)
  const serverMod = await import(pathToFileURL(resolve(distDir, "sdk/server.js")).href);
  const clientMod = await import(pathToFileURL(resolve(distDir, "sdk/client.js")).href);
  const validateMod = await import(pathToFileURL(resolve(distDir, "sdk/validate.js")).href);

  assert.equal(typeof serverMod.createStreamCompiler, "function");
  assert.equal(typeof serverMod.buildSystemPrompt, "function");
  assert.equal(typeof clientMod.createIntelligentUISurface, "function");
  assert.equal(typeof validateMod.validateMdx, "function");

  const compiler = serverMod.createStreamCompiler({ format: "mdx", messageId: "n20_msg" });
  const ev = compiler.push('const [n, setN] = useState(2)\n<title>Count: ${n}</title>\n');
  assert.ok(ev && ev.protocolVersion === serverMod.PROTOCOL_VERSION);
  const doneEvents = await compiler.finish();
  assert.equal(doneEvents.at(-1)?.o, "done");
});
