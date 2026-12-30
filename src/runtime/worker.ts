import { createRuntime } from "./runtime.ts";
import { lockdown } from "./lockdown.ts";
import type { ActionResultPayload, ComponentCatalog, QueryResultPayload } from "../shared/types.ts";

// Capture the genuine host channel in a module-private closure BEFORE locking down `self.postMessage`
// so untrusted expressions (even if a second layer failed) can never forge `{ type: "action" }` messages.
const postToHost = self.postMessage.bind(self);

lockdown(self as unknown as Record<string, unknown>);

type SurfaceEntry = {
  runtime: ReturnType<typeof createRuntime>;
  currentSeq: number;
};

const surfaces = new Map<string, SurfaceEntry>();

function getSurface(surfaceId: string): SurfaceEntry {
  let entry = surfaces.get(surfaceId);
  if (!entry) {
    const newEntry: SurfaceEntry = {
      currentSeq: 0,
      runtime: null as unknown as ReturnType<typeof createRuntime>,
    };
    newEntry.runtime = createRuntime({
      surfaceId,
      onOps(ops, meta) {
        postToHost({ type: "ops", surfaceId, ops, meta, seq: newEntry.currentSeq });
      },
      onAction(name, payload, envelope) {
        postToHost({ type: "action", surfaceId, name, payload, envelope, seq: newEntry.currentSeq });
      },
      onQuery(request) {
        postToHost({ type: "query", surfaceId, request, seq: newEntry.currentSeq });
      },
      onError(message) {
        postToHost({ type: "error", surfaceId, message, seq: newEntry.currentSeq });
      },
    });
    surfaces.set(surfaceId, newEntry);
    entry = newEntry;
  }
  return entry;
}

function emitState(surfaceId: string, entry: SurfaceEntry, seq?: number) {
  postToHost({
    type: "state",
    surfaceId,
    state: entry.runtime.getState(),
    dirtyState: entry.runtime.getDirtyState(),
    seq,
  });
}

self.onmessage = (event: MessageEvent) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "ping") {
    postToHost({ type: "pong" });
    return;
  }
  const surfaceId = typeof msg.surfaceId === "string" && msg.surfaceId ? msg.surfaceId : "default";
  if (msg.type === "destroySurface") {
    const existing = surfaces.get(surfaceId);
    existing?.runtime.reset();
    surfaces.delete(surfaceId);
    return;
  }

  const entry = getSurface(surfaceId);
  const { runtime } = entry;

  if (msg.type === "load") {
    entry.currentSeq = msg.seq ?? 0;
    const ok = runtime.load(msg.code, msg.constants, msg.appData);
    postToHost({ type: "loaded", surfaceId, ok, seq: msg.seq });
    emitState(surfaceId, entry, msg.seq);
  } else if (msg.type === "setCatalog") {
    runtime.setCatalog(msg.catalog as ComponentCatalog | undefined);
  } else if (msg.type === "loadMdx") {
    entry.currentSeq = msg.seq ?? 0;
    const ok = runtime.loadMdx(msg.source, msg.appData, msg.catalog);
    postToHost({ type: "loaded", surfaceId, ok, seq: msg.seq });
    emitState(surfaceId, entry, msg.seq);
  } else if (msg.type === "data") {
    entry.currentSeq = msg.seq ?? 0;
    const ok = runtime.updateData(msg.constants, msg.appData);
    postToHost({ type: "loaded", surfaceId, ok, seq: msg.seq });
    emitState(surfaceId, entry, msg.seq);
  } else if (msg.type === "dispatch") {
    entry.currentSeq = msg.seq ?? 0;
    runtime.dispatch(msg.fnId, msg.args ?? []);
    postToHost({ type: "loaded", surfaceId, ok: true, seq: msg.seq });
    emitState(surfaceId, entry, msg.seq);
  } else if (msg.type === "actionResult") {
    entry.currentSeq = msg.seq ?? entry.currentSeq;
    runtime.resolveActionResult(msg.result as ActionResultPayload);
    postToHost({ type: "loaded", surfaceId, ok: true, seq: msg.seq });
    emitState(surfaceId, entry, msg.seq);
  } else if (msg.type === "queryResult") {
    entry.currentSeq = msg.seq ?? entry.currentSeq;
    runtime.resolveQueryResult(msg.result as QueryResultPayload);
    postToHost({ type: "loaded", surfaceId, ok: true, seq: msg.seq });
    emitState(surfaceId, entry, msg.seq);
  } else if (msg.type === "restore") {
    runtime.restoreState(msg.state ?? {});
    emitState(surfaceId, entry, msg.seq);
  } else if (msg.type === "reset") {
    runtime.reset();
  }
};

// Signal to RuntimeHost that the Worker module has finished downloading & locking down.
// Watchdog timers only arm AFTER ready, avoiding false timeouts on slow 3G/cold loads.
postToHost({ type: "ready" });
