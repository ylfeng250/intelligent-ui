import type { AppData, ComponentCatalog, UIOp } from "../shared/types.ts";

type HostPayload =
  | { mode: "js"; code: string; constants: Record<string, string>; appData: AppData }
  | { mode: "mdx"; source: string; appData: AppData };

export type HostHandlers = {
  onOps: (ops: UIOp[], meta: { renderMs: number; opCount: number }) => void;
  onAction: (name: string, payload: unknown) => void;
  onError: (message: string) => void;
  onRecover?: () => void;
  onState?: (state: Record<string, unknown>) => void;
};

export class RuntimeHost {
  private worker: Worker | null = null;
  private watchdog: number | null = null;
  private lastGood: HostPayload | null = null;
  private lastState: Record<string, unknown> = {};
  private catalog?: ComponentCatalog;
  private seq = 0;
  private inflight = new Map<number, HostPayload>();

  handlers: HostHandlers;
  timeoutMs: number;

  constructor(handlers: HostHandlers, timeoutMs = 800, catalog?: ComponentCatalog) {
    this.handlers = handlers;
    this.timeoutMs = timeoutMs;
    this.catalog = catalog;
    this.spawn();
  }

  setCatalog(catalog?: ComponentCatalog) {
    this.catalog = catalog;
    if (catalog) this.worker?.postMessage({ type: "setCatalog", catalog });
  }

  private spawn() {
    this.worker?.terminate();
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    if (this.catalog) {
      this.worker.postMessage({ type: "setCatalog", catalog: this.catalog });
    }
    this.worker.onmessage = (event) => {
      const msg = event.data;
      if (msg.type === "loaded" && msg.ok && msg.seq != null) {
        const done = this.inflight.get(msg.seq);
        if (done) this.lastGood = done;
      }
      if (msg.type === "ops") this.handlers.onOps(msg.ops, msg.meta);
      else if (msg.type === "action") this.handlers.onAction(msg.name, msg.payload);
      else if (msg.type === "error") this.handlers.onError(msg.message);
      else if (msg.type === "state" && msg.state) {
        this.lastState = msg.state;
        this.handlers.onState?.(msg.state);
      }
      else if (msg.type === "loaded" && (msg.seq == null || msg.seq === this.seq)) this.clearWatchdog();
    };
    this.worker.onerror = (event) => {
      this.handlers.onError(event.message);
      this.recover();
    };
  }

  private pending: HostPayload | null = null;

  load(code: string, constants: Record<string, string>, appData: AppData) {
    this.pending = { mode: "js", code, constants, appData };
    const seq = ++this.seq;
    this.inflight.set(seq, this.pending);
    this.armWatchdog();
    this.worker?.postMessage({ type: "load", code, constants, appData, seq });
  }

  loadMdx(source: string, appData: AppData) {
    this.pending = { mode: "mdx", source, appData };
    const seq = ++this.seq;
    this.inflight.set(seq, this.pending);
    this.armWatchdog();
    this.worker?.postMessage({ type: "loadMdx", source, appData, catalog: this.catalog, seq });
  }

  updateData(constants: Record<string, string>, appData: AppData) {
    if (this.pending?.mode === "mdx" || this.lastGood?.mode === "mdx") {
      const source = this.pending?.mode === "mdx" ? this.pending.source : this.lastGood?.mode === "mdx" ? this.lastGood.source : "";
      this.loadMdx(source, appData);
      return;
    }
    const seq = ++this.seq;
    this.armWatchdog();
    this.worker?.postMessage({ type: "data", constants, appData, seq });
  }

  dispatch(fnId: number, args: unknown[]) {
    const seq = ++this.seq;
    this.armWatchdog();
    this.worker?.postMessage({ type: "dispatch", fnId, args, seq });
  }

  restore(state: Record<string, unknown>) {
    this.lastState = state;
    this.worker?.postMessage({ type: "restore", state });
  }

  reset() {
    this.lastGood = null;
    this.worker?.postMessage({ type: "reset" });
  }

  destroy() {
    this.clearWatchdog();
    this.worker?.terminate();
    this.worker = null;
  }

  private armWatchdog() {
    this.clearWatchdog();
    this.watchdog = window.setTimeout(() => {
      this.handlers.onError("runtime watchdog: program timed out");
      this.recover();
    }, this.timeoutMs);
  }

  private clearWatchdog() {
    if (this.watchdog != null) {
      window.clearTimeout(this.watchdog);
      this.watchdog = null;
    }
  }

  private recover() {
    this.spawn();
    this.handlers.onRecover?.();
    if (Object.keys(this.lastState).length) this.restore(this.lastState);
    if (this.lastGood) {
      const seq = ++this.seq;
      this.pending = this.lastGood;
      this.inflight.set(seq, this.lastGood);
      this.armWatchdog();
      if (this.lastGood.mode === "mdx") {
        this.worker?.postMessage({ type: "loadMdx", source: this.lastGood.source, appData: this.lastGood.appData, seq });
      } else {
        this.worker?.postMessage({
          type: "load",
          code: this.lastGood.code,
          constants: this.lastGood.constants,
          appData: this.lastGood.appData,
          seq,
        });
      }
    }
  }
}
