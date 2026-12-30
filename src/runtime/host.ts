import type {
  ActionEnvelope,
  ActionResultPayload,
  AppData,
  ComponentCatalog,
  QueryRequestEnvelope,
  QueryResultPayload,
  UIOp,
} from "../shared/types.ts";

type HostPayload =
  | { mode: "js"; code: string; constants: Record<string, string>; appData: AppData }
  | { mode: "mdx"; source: string; appData: AppData };

export type HostHandlers = {
  onOps: (ops: UIOp[], meta: { renderMs: number; opCount: number }) => void;
  onAction: (name: string, payload: unknown, envelope?: ActionEnvelope) => void;
  onQuery?: (request: QueryRequestEnvelope) => void;
  onError: (message: string) => void;
  onRecover?: () => void;
  onState?: (state: Record<string, unknown>, dirtyState?: Record<string, unknown>) => void;
};

export type RuntimeHostOptions = {
  surfaceId?: string;
  /** Multiplex multiple surfaces onto one shared sandbox Worker (default: true). */
  shared?: boolean;
  /** Optional custom Worker module URL override for custom bundlers or CDN hosting. */
  workerUrl?: string | URL;
  /** Optional custom Worker factory override (takes precedence over `workerUrl`). */
  workerFactory?: () => Worker;
};

const timerHost = globalThis as unknown as {
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
};

/**
 * Multiplexed Worker pool: shares a single locked-down Web Worker across all surfaces
 * in a conversation so 20+ historical cards use 1 Worker instead of 20,
 * while lazily spawning only when the first program/state arrives and tearing down when idle.
 */
class WorkerMultiplexer {
  private worker: Worker | null = null;
  private ready = false;
  private bootQueue: Array<Record<string, unknown>> = [];
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private hosts = new Map<string, RuntimeHost>();
  private createWorker: () => Worker;

  constructor(options: { workerUrl?: string | URL; workerFactory?: () => Worker } = {}) {
    if (options.workerFactory) {
      this.createWorker = options.workerFactory;
    } else if (options.workerUrl !== undefined) {
      const customUrl = options.workerUrl;
      this.createWorker = () => new Worker(customUrl, { type: "module" });
    } else {
      this.createWorker = () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    }
  }

  register(host: RuntimeHost) {
    this.hosts.set(host.surfaceId, host);
  }

  unregister(host: RuntimeHost) {
    if (this.hosts.get(host.surfaceId) !== host) return;
    this.hosts.delete(host.surfaceId);
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: "destroySurface", surfaceId: host.surfaceId });
    } else {
      this.bootQueue = this.bootQueue.filter((m) => m.surfaceId !== host.surfaceId);
    }
    if (this.hosts.size === 0) {
      this.terminateWorker();
    }
  }

  send(host: RuntimeHost, msg: Record<string, unknown>, expectsLoaded = false) {
    this.register(host);
    this.ensureWorker();
    const payload = { ...msg, surfaceId: host.surfaceId };
    if (!this.ready) {
      this.bootQueue.push(payload);
      return;
    }
    if (expectsLoaded) host.armWatchdogInternal();
    this.worker?.postMessage(payload);
  }

  isWorkerReady(): boolean {
    return this.ready;
  }

  handleWatchdogTimeout(timedOutHost: RuntimeHost) {
    // Respawn the shared Worker, isolate the timed-out surface, and transparently rehydrate healthy sibling surfaces.
    this.terminateWorker();
    timedOutHost.notifyTimeoutAndRecover(() => {
      this.ensureWorker();
    });
    for (const sibling of this.hosts.values()) {
      if (sibling === timedOutHost) continue;
      sibling.rehydrateQuietly();
    }
  }

  private ensureWorker() {
    if (this.worker || typeof Worker === "undefined") return;
    this.ready = false;
    this.worker = this.createWorker();
    this.armBootTimer();

    this.worker.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "ready") {
        this.clearBootTimer();
        this.ready = true;
        const queued = this.bootQueue.splice(0);
        for (const item of queued) {
          const target = typeof item.surfaceId === "string" ? this.hosts.get(item.surfaceId) : undefined;
          if (target && isExecutionMessage(item.type)) {
            target.armWatchdogInternal();
          }
          this.worker?.postMessage(item);
        }
        return;
      }
      const target = typeof msg.surfaceId === "string" ? this.hosts.get(msg.surfaceId) : undefined;
      target?.handleWorkerMessage(msg);
    };

    this.worker.onerror = (event) => {
      const errMsg = event.message || "Worker runtime error";
      const activeHosts = [...this.hosts.values()];
      this.terminateWorker();
      for (const h of activeHosts) {
        h.handleWorkerCrash(errMsg);
      }
    };
  }

  private armBootTimer() {
    this.clearBootTimer();
    // Generous 20s timeout strictly for initial Worker module network download on slow connections
    this.bootTimer = timerHost.setTimeout(() => {
      const activeHosts = [...this.hosts.values()];
      this.terminateWorker();
      for (const h of activeHosts) {
        h.handlers.onError("runtime watchdog: worker script failed to load");
      }
    }, 20_000);
  }

  private clearBootTimer() {
    if (this.bootTimer != null) {
      timerHost.clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
  }

  private terminateWorker() {
    this.clearBootTimer();
    this.ready = false;
    this.bootQueue = [];
    this.worker?.terminate();
    this.worker = null;
  }
}

function isExecutionMessage(type: unknown): boolean {
  return (
    type === "load" ||
    type === "loadMdx" ||
    type === "data" ||
    type === "dispatch" ||
    type === "actionResult" ||
    type === "queryResult"
  );
}

const sharedPool = new WorkerMultiplexer();
let hostCounter = 0;

export class RuntimeHost {
  readonly surfaceId: string;
  private pool: WorkerMultiplexer;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private lastGood: HostPayload | null = null;
  private pending: HostPayload | null = null;
  private accConstants: Record<string, string> = {};
  private lastState: Record<string, unknown> = {};
  private catalog?: ComponentCatalog;
  private catalogSynced = false;
  private seq = 0;
  private inflight = new Map<number, HostPayload>();

  handlers: HostHandlers;
  timeoutMs: number;

  constructor(
    handlers: HostHandlers,
    timeoutMs = 800,
    catalog?: ComponentCatalog,
    options: RuntimeHostOptions = {},
  ) {
    this.handlers = handlers;
    this.timeoutMs = timeoutMs;
    this.catalog = catalog;
    this.surfaceId = options.surfaceId ?? `s_${++hostCounter}_${Date.now().toString(36)}`;
    const hasCustomWorker = Boolean(options.workerFactory || options.workerUrl !== undefined);
    this.pool =
      options.shared === false || hasCustomWorker
        ? new WorkerMultiplexer({ workerUrl: options.workerUrl, workerFactory: options.workerFactory })
        : sharedPool;
    // Lazy worker startup: do NOT spawn a Worker until actual work is submitted.
  }

  setCatalog(catalog?: ComponentCatalog) {
    this.catalog = catalog;
    this.catalogSynced = false;
    if (catalog) {
      this.pool.send(this, { type: "setCatalog", catalog }, false);
      this.catalogSynced = true;
    }
  }

  private syncCatalogIfNeeded() {
    if (this.catalog && !this.catalogSynced) {
      this.catalogSynced = true;
      this.pool.send(this, { type: "setCatalog", catalog: this.catalog }, false);
    }
  }

  load(code: string, constants: Record<string, string>, appData: AppData) {
    this.syncCatalogIfNeeded();
    this.accConstants = { ...this.accConstants, ...constants };
    this.pending = { mode: "js", code, constants: { ...this.accConstants }, appData };
    const seq = ++this.seq;
    this.inflight.set(seq, this.pending);
    this.pool.send(this, { type: "load", code, constants: this.accConstants, appData, seq }, true);
  }

  loadMdx(source: string, appData: AppData) {
    this.syncCatalogIfNeeded();
    this.pending = { mode: "mdx", source, appData };
    const seq = ++this.seq;
    this.inflight.set(seq, this.pending);
    this.pool.send(this, { type: "loadMdx", source, appData, catalog: this.catalog, seq }, true);
  }

  updateData(constants: Record<string, string>, appData: AppData) {
    this.syncCatalogIfNeeded();
    this.accConstants = { ...this.accConstants, ...constants };
    if (this.pending?.mode === "mdx" || this.lastGood?.mode === "mdx") {
      const source =
        this.pending?.mode === "mdx"
          ? this.pending.source
          : this.lastGood?.mode === "mdx"
            ? this.lastGood.source
            : "";
      this.loadMdx(source, appData);
      return;
    }
    if (this.pending?.mode === "js") {
      this.pending = { ...this.pending, constants: { ...this.accConstants }, appData };
    }
    if (this.lastGood?.mode === "js") {
      this.lastGood = { ...this.lastGood, constants: { ...this.accConstants }, appData };
    }
    const seq = ++this.seq;
    this.pool.send(this, { type: "data", constants, appData, seq }, true);
  }

  dispatch(fnId: number, args: unknown[]) {
    const seq = ++this.seq;
    this.pool.send(this, { type: "dispatch", fnId, args, seq }, true);
  }

  sendActionResult(result: ActionResultPayload) {
    const seq = ++this.seq;
    this.pool.send(this, { type: "actionResult", result, seq }, true);
  }

  sendQueryResult(result: QueryResultPayload) {
    const seq = ++this.seq;
    this.pool.send(this, { type: "queryResult", result, seq }, true);
  }

  restore(state: Record<string, unknown>) {
    this.lastState = { ...state };
    this.pool.send(this, { type: "restore", state }, false);
  }

  reset() {
    this.lastGood = null;
    this.pending = null;
    this.accConstants = {};
    this.inflight.clear();
    this.pool.send(this, { type: "reset" }, false);
  }

  destroy() {
    this.clearWatchdog();
    this.inflight.clear();
    this.pool.unregister(this);
  }

  /** Internal callback from WorkerMultiplexer */
  handleWorkerMessage(msg: Record<string, unknown>) {
    if (msg.type === "loaded") {
      const msgSeq = typeof msg.seq === "number" ? msg.seq : null;
      if (msg.ok && msgSeq != null) {
        const done = this.inflight.get(msgSeq);
        if (done) this.lastGood = done;
      }
      if (msgSeq != null) this.inflight.delete(msgSeq);
      if (msgSeq == null || msgSeq >= this.seq) {
        this.clearWatchdog();
      }
      return;
    }
    if (msg.type === "ops") {
      this.handlers.onOps(msg.ops as UIOp[], msg.meta as { renderMs: number; opCount: number });
    } else if (msg.type === "action") {
      this.handlers.onAction(
        String(msg.name ?? ""),
        msg.payload,
        msg.envelope as ActionEnvelope | undefined,
      );
    } else if (msg.type === "query" && msg.request) {
      this.handlers.onQuery?.(msg.request as QueryRequestEnvelope);
    } else if (msg.type === "error") {
      this.handlers.onError(String(msg.message ?? "Runtime error"));
    } else if (msg.type === "state" && msg.state && typeof msg.state === "object") {
      this.lastState = msg.state as Record<string, unknown>;
      this.handlers.onState?.(
        this.lastState,
        (msg.dirtyState as Record<string, unknown> | undefined) ?? undefined,
      );
    }
  }

  /** Internal watchdog arming (only called AFTER Worker `ready` handshake) */
  armWatchdogInternal() {
    this.clearWatchdog();
    this.watchdog = timerHost.setTimeout(() => {
      this.pool.handleWatchdogTimeout(this);
    }, this.timeoutMs);
  }

  notifyTimeoutAndRecover(ensureRespawn: () => void) {
    this.clearWatchdog();
    this.catalogSynced = false;
    this.inflight.clear();
    // 1. Report error FIRST (may render fallbackMarkdown if `lastGood === null`)
    this.handlers.onError("runtime watchdog: program timed out");
    // 2. ONLY reset & replay if we actually have a previous healthy UI snapshot (`lastGood`).
    //    Never wipe out the fallbackMarkdown banner when the very first render timed out!
    if (this.lastGood) {
      ensureRespawn();
      this.handlers.onRecover?.();
      this.replayLastGood();
    }
  }

  handleWorkerCrash(errMsg: string) {
    this.clearWatchdog();
    this.catalogSynced = false;
    this.inflight.clear();
    this.handlers.onError(errMsg);
    if (this.lastGood) {
      this.handlers.onRecover?.();
      this.replayLastGood();
    }
  }

  rehydrateQuietly() {
    this.clearWatchdog();
    this.catalogSynced = false;
    this.inflight.clear();
    if (!this.lastGood && !Object.keys(this.lastState).length) return;
    this.handlers.onRecover?.();
    this.replayLastGood();
  }

  private replayLastGood() {
    this.syncCatalogIfNeeded();
    if (Object.keys(this.lastState).length) {
      this.pool.send(this, { type: "restore", state: this.lastState }, false);
    }
    if (!this.lastGood) return;
    const seq = ++this.seq;
    this.pending = this.lastGood;
    this.inflight.set(seq, this.lastGood);
    if (this.lastGood.mode === "mdx") {
      this.pool.send(
        this,
        {
          type: "loadMdx",
          source: this.lastGood.source,
          appData: this.lastGood.appData,
          catalog: this.catalog,
          seq,
        },
        true,
      );
    } else {
      this.pool.send(
        this,
        {
          type: "load",
          code: this.lastGood.code,
          constants: this.lastGood.constants,
          appData: this.lastGood.appData,
          seq,
        },
        true,
      );
    }
  }

  private clearWatchdog() {
    if (this.watchdog != null) {
      timerHost.clearTimeout(this.watchdog);
      this.watchdog = null;
    }
  }
}
