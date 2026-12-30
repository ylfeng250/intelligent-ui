import { createRuntime } from "./runtime.ts";
import { lockdown } from "./lockdown.ts";

lockdown(self as unknown as Record<string, unknown>);

let currentSeq = 0;

const runtime = createRuntime({
  onOps(ops, meta) {
    self.postMessage({ type: "ops", ops, meta, seq: currentSeq });
  },
  onAction(name, payload) {
    self.postMessage({ type: "action", name, payload });
  },
  onError(message) {
    self.postMessage({ type: "error", message });
  },
});

self.onmessage = (event: MessageEvent) => {
  const msg = event.data;
  if (msg.type === "load") {
    currentSeq = msg.seq ?? 0;
    const ok = runtime.load(msg.code, msg.constants, msg.appData);
    self.postMessage({ type: "loaded", ok, seq: msg.seq });
    self.postMessage({ type: "state", state: runtime.getState(), seq: msg.seq });
  } else if (msg.type === "setCatalog") {
    runtime.setCatalog(msg.catalog);
  } else if (msg.type === "loadMdx") {
    currentSeq = msg.seq ?? 0;
    const ok = runtime.loadMdx(msg.source, msg.appData, msg.catalog);
    self.postMessage({ type: "loaded", ok, seq: msg.seq });
    self.postMessage({ type: "state", state: runtime.getState(), seq: msg.seq });
  } else if (msg.type === "data") {
    currentSeq = msg.seq ?? 0;
    runtime.updateData(msg.constants, msg.appData);
    self.postMessage({ type: "loaded", ok: true, seq: msg.seq });
    self.postMessage({ type: "state", state: runtime.getState(), seq: msg.seq });
  } else if (msg.type === "dispatch") {
    currentSeq = msg.seq ?? 0;
    runtime.dispatch(msg.fnId, msg.args ?? []);
    self.postMessage({ type: "loaded", ok: true, seq: msg.seq });
    self.postMessage({ type: "state", state: runtime.getState(), seq: msg.seq });
  } else if (msg.type === "restore") {
    runtime.restoreState(msg.state ?? {});
  } else if (msg.type === "reset") {
    runtime.reset();
  } else if (msg.type === "ping") {
    self.postMessage({ type: "pong" });
  }
};
