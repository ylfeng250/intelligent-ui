import { DemoAgentTraceView, type DemoCitation, type DemoToolTrace } from "./agent-trace.ts";
import { DEMO_CATALOG, DEMO_CUSTOM_COMPONENTS } from "./custom-components.ts";
import { NativeRenderer } from "../renderer/renderer.ts";
import { RuntimeHost } from "../runtime/host.ts";
import type { AppData, CompiledProgram, StreamEvent, UIOp } from "../shared/types.ts";
import { emptyAppData } from "../shared/types.ts";

type ScenarioCard = {
  id: string;
  title: string;
  group: "demo" | "edge" | "perf";
  format: "dil" | "mdx";
  prompt: string;
  description: string;
};

type ChatMessage = {
  role: "user" | "assistant";
  text?: string;
  host?: HTMLElement;
};

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <div class="shell">
    <div class="mobile-bar">
      <button type="button" id="open-scenes" data-testid="open-scenes">场景</button>
      <strong>Intelligent UI</strong>
      <button type="button" id="open-inspect" data-testid="open-inspect">检查</button>
    </div>
    <div id="backdrop" class="backdrop" hidden></div>
    <aside class="sidebar" id="sidebar">
      <div class="brand">
        <div class="brand-row">
          <strong>Intelligent UI</strong>
          <button type="button" id="theme-toggle" class="theme-toggle" title="切换浅色/深色主题">深色</button>
        </div>
        <span>Interactive MDX Engine</span>
      </div>
      <div class="scheme-switch">
        <button id="scheme-dil" class="active" data-scheme="dil" data-testid="scheme-dil">方案一 DIL</button>
        <button id="scheme-mdx" data-scheme="mdx" data-testid="scheme-mdx">方案二 MDX</button>
      </div>
      <div class="group-label">演示</div>
      <div id="demo-list" class="scenario-list"></div>
      <div class="group-label">边界</div>
      <div id="edge-list" class="scenario-list"></div>
      <div class="group-label">性能</div>
      <div id="perf-list" class="scenario-list"></div>
    </aside>
    <main class="stage">
      <header class="topbar">
        <div>
          <h1 id="scene-title">团队套餐估价</h1>
          <p id="scene-desc">选择左侧场景，观察流式编译与本地交互。</p>
        </div>
        <div class="controls">
          <label>速度
            <select id="speed">
              <option value="90">慢</option>
              <option value="55" selected>正常</option>
              <option value="18">快</option>
              <option value="0">瞬间</option>
            </select>
          </label>
          <button id="replay" data-testid="replay">重新播放</button>
          <span id="restore-flag" class="restore-flag" hidden>已恢复上次操作</span>
        </div>
      </header>
      <section id="thread" class="thread" data-testid="thread"></section>
      <form id="composer" class="composer">
        <input id="prompt" data-testid="prompt" placeholder="输入问题，或直接点左侧场景" />
        <button type="submit">发送</button>
      </form>
    </main>
    <aside class="inspector" id="inspector">
      <div class="tabs">
        <button data-tab="dil" class="active">源码</button>
        <button data-tab="js">程序</button>
        <button data-tab="prompt">Prompt</button>
        <button data-tab="ops">操作</button>
        <button data-tab="perf">性能</button>
      </div>
      <div id="prompt-tools" class="prompt-tools" hidden>
        <span>服务端由 Catalog 自动编译出的 LLM System Prompt</span>
        <button type="button" id="copy-prompt">复制 Prompt</button>
      </div>
      <pre id="inspector-body" class="inspector-body"></pre>
      <div class="metrics" id="metrics"></div>
    </aside>
    <div id="toast" class="toast" role="status" aria-live="polite"></div>
  </div>
`;

const thread = document.querySelector<HTMLElement>("#thread")!;
const inspectorBody = document.querySelector<HTMLElement>("#inspector-body")!;
const metricsEl = document.querySelector<HTMLElement>("#metrics")!;
const titleEl = document.querySelector<HTMLElement>("#scene-title")!;
const descEl = document.querySelector<HTMLElement>("#scene-desc")!;
const promptInput = document.querySelector<HTMLInputElement>("#prompt")!;
const speedEl = document.querySelector<HTMLSelectElement>("#speed")!;
const promptToolsEl = document.querySelector<HTMLElement>("#prompt-tools")!;
const copyPromptBtn = document.querySelector<HTMLButtonElement>("#copy-prompt")!;
const toastEl = document.querySelector<HTMLElement>("#toast")!;
const themeToggleBtn = document.querySelector<HTMLButtonElement>("#theme-toggle")!;

function applyTheme(next: "light" | "dark") {
  document.documentElement.dataset.iuiTheme = next;
  themeToggleBtn.textContent = next === "dark" ? "浅色" : "深色";
  try {
    localStorage.setItem("iui:demo-theme", next);
  } catch {
    // ignore storage quota errors
  }
}

applyTheme((localStorage.getItem("iui:demo-theme") === "dark" ? "dark" : "light"));
themeToggleBtn.addEventListener("click", () => {
  applyTheme(document.documentElement.dataset.iuiTheme === "dark" ? "light" : "dark");
});
let toastTimer: number | null = null;
let systemPromptCache = "";
let currentViewState: Record<string, unknown> = {};
let lastSnapshotsPayload: Record<string, Record<string, unknown>> = {};

function showToast(text: string) {
  toastEl.textContent = text;
  toastEl.classList.add("show");
  if (toastTimer != null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 2000);
}

let scenarios: ScenarioCard[] = [];
let currentId = "team-plan";
let scheme: "dil" | "mdx" = "dil";
let restored = false;
let tab = "dil";
let abort: AbortController | null = null;
let host: RuntimeHost | null = null;
let renderer: NativeRenderer | null = null;
let traceRenderer: DemoAgentTraceView | null = null;
let latest: Partial<CompiledProgram> & { source?: string } = {};
let opsLog: UIOp[] = [];
let perf = {
  updates: 0,
  structure: 0,
  text: 0,
  incomplete: 0,
  compileMs: [] as number[],
  renderMs: [] as number[],
  opCounts: [] as number[],
  bytes: 0,
  modelCalls: 0,
  interactions: 0,
};

function resetPerf() {
  perf = {
    updates: 0,
    structure: 0,
    text: 0,
    incomplete: 0,
    compileMs: [],
    renderMs: [],
    opCounts: [],
    bytes: 0,
    modelCalls: 0,
    interactions: 0,
  };
}

function renderLists() {
  for (const group of ["demo", "edge", "perf"] as const) {
    const root = document.querySelector(`#${group}-list`)!;
    root.innerHTML = "";
    scenarios.filter((s) => s.group === group && (s.format ?? "dil") === scheme).forEach((scenario) => {
      const btn = document.createElement("button");
      btn.className = "scenario";
      btn.dataset.id = scenario.id;
      btn.dataset.testid = `scenario-${scenario.id}`;
      btn.innerHTML = `<strong>${scenario.title}</strong><span>${scenario.description}</span>`;
      btn.addEventListener("click", () => startScenario(scenario.id));
      root.append(btn);
    });
  }
}

function setActive(id: string) {
  document.querySelectorAll(".scenario").forEach((el) => {
    el.classList.toggle("active", (el as HTMLElement).dataset.id === id);
  });
}

async function startScenario(id: string, userText?: string) {
  const scenario = scenarios.find((s) => s.id === id);
  if (!scenario) return;
  currentId = id;
  setActive(id);
  closePanels();
  titleEl.textContent = scenario.title;
  descEl.textContent = scenario.description;
  promptInput.value = userText ?? scenario.prompt;
  abort?.abort();
  abort = new AbortController();
  host?.destroy();
  thread.replaceChildren();
  resetPerf();
  opsLog = [];
  latest = {};
  currentViewState = {};
  void refreshSystemPrompt(id, scenario.format ?? "dil");

  const user = document.createElement("article");
  user.className = "msg user";
  user.textContent = userText ?? scenario.prompt;
  thread.append(user);

  const assistant = document.createElement("article");
  assistant.className = "msg assistant";
  const thinkingHost = document.createElement("div");
  const toolsHost = document.createElement("div");
  const surface = document.createElement("div");
  surface.className = "dil-root";
  surface.dataset.testid = "dil-root";
  const citationsHost = document.createElement("div");
  assistant.append(thinkingHost, toolsHost, surface, citationsHost);
  thread.append(assistant);

  traceRenderer = new DemoAgentTraceView({ thinkingHost, toolsHost, citationsHost });
  renderer = new NativeRenderer(
    surface,
    (fnId, args) => {
      perf.interactions += 1;
      host?.dispatch(fnId, args);
      paintInspector();
    },
    { components: DEMO_CUSTOM_COMPONENTS },
  );

  const saved = await loadViewState(id);
  restored = Object.keys(saved).length > 0;
  host = new RuntimeHost(
    {
      onOps(ops, meta) {
        opsLog.push(...ops);
        if (opsLog.length > 400) opsLog = opsLog.slice(-400);
        perf.renderMs.push(meta.renderMs);
        perf.opCounts.push(meta.opCount);
        renderer?.apply(ops);
        paintInspector();
      },
      onState(state) {
        currentViewState = state;
        if (Object.keys(state).length && (perf.interactions > 0 || restored)) saveViewState(id, state);
      },
      onAction(name, payload) {
        if (name === "copy") {
          navigator.clipboard?.writeText(String(payload)).catch(() => undefined);
          showToast(`已复制：${String(payload)}`);
        }
        if (name === "issueNewTurn") startScenario(currentId, String(payload));
        if (name === "openUrl" && renderer?.isAllowedUrl(String(payload), "link")) {
          window.open(String(payload), "_blank", "noopener,noreferrer");
        }
      },
      onError(message) {
        const note = document.createElement("div");
        note.className = "runtime-error";
        note.dataset.testid = "runtime-error";
        note.textContent = message;
        assistant.append(note);
        if (latest.fallbackMarkdown && !surface.childElementCount) {
          renderer?.renderFallbackMarkdown(latest.fallbackMarkdown);
        }
      },
      onRecover() {
        renderer?.reset();
      },
    },
    800,
    DEMO_CATALOG,
  );

  const flag = document.querySelector<HTMLElement>("#restore-flag");
  if (flag) flag.hidden = !restored;
  if (restored) host.restore(saved);

  const intervalMs = Number(speedEl.value);
  const snapshots = Object.keys(currentViewState).length ? { [`msg_${id}`]: currentViewState } : lastSnapshotsPayload;
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scenarioId: id,
      message: userText ?? scenario.prompt,
      intervalMs,
      genui_state_snapshots: snapshots,
    }),
    signal: abort.signal,
  });
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  perf.modelCalls = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split("\n\n");
    buf = parts.pop() ?? "";
    for (const part of parts) {
      const line = part.replace(/^data:\s*/, "");
      if (!line) continue;
      handleEvent(JSON.parse(line) as Parameters<typeof handleEvent>[0]);
    }
  }
}

function handleEvent(event: StreamEvent & {
  thinking?: string;
  tool?: DemoToolTrace;
  citation?: DemoCitation;
  compiled?: CompiledProgram;
  prepared?: { repairedSource: string; recoveryDiagnostics: CompiledProgram["recoveryDiagnostics"]; diagnostics: CompiledProgram["diagnostics"]; appData: AppData };
  kind?: string;
  stats?: { bytes: number; updates?: number };
}) {
  if (event.o === "add") return;
  if (event.kind === "thinking" && event.thinking) {
    traceRenderer?.appendThinking(event.thinking);
    return;
  }
  if (event.kind === "tool" && event.tool) {
    traceRenderer?.upsertTool(event.tool);
    return;
  }
  if (event.kind === "citation" && event.citation) {
    traceRenderer?.addCitation(event.citation);
    return;
  }
  if (event.compiled) {
    latest = { ...event.compiled, source: (latest.source ?? "") };
  }
  if (event.prepared) {
    latest = {
      ...latest,
      repairedSource: event.prepared.repairedSource,
      recoveryDiagnostics: event.prepared.recoveryDiagnostics,
      diagnostics: event.prepared.diagnostics,
      appData: event.prepared.appData,
      code: "",
    };
  }
  if (event.v) {
    for (const patch of event.v) {
      if (patch.p === "/message/content/parts/0" && patch.o === "append") {
        latest.source = `${latest.source ?? ""}${String(patch.v)}`;
      }
    }
    perf.bytes += JSON.stringify(event.v).length;
  }
  if (event.kind === "structure") perf.structure += 1;
  if (event.kind === "text") perf.text += 1;
  if (event.kind === "incomplete") perf.incomplete += 1;
  if (event.meta && typeof event.meta.compileMs === "number") perf.compileMs.push(event.meta.compileMs);
  perf.updates += 1;

  if (event.prepared?.repairedSource) {
    traceRenderer?.collapseThinking();
    const appData = (event.prepared.appData ?? emptyAppData()) as AppData;
    renderer?.setAppData(appData);
    if (event.kind === "incomplete") {
      // keep last repaired tree
    } else if (event.kind === "text" || event.kind === "data") {
      host?.loadMdx(event.prepared.repairedSource, appData);
    } else {
      host?.loadMdx(event.prepared.repairedSource, appData);
    }
  } else if (event.compiled?.code) {
    traceRenderer?.collapseThinking();
    const appData = (event.compiled.appData ?? emptyAppData()) as AppData;
    renderer?.setAppData(appData);
    if (event.kind === "text" || event.kind === "data") {
      host?.updateData(event.compiled.constants, appData);
    } else if (event.kind !== "incomplete") {
      host?.load(event.compiled.code, event.compiled.constants, appData);
    }
  } else if (event.kind === "data" && event.compiled) {
    renderer?.setAppData(event.compiled.appData);
    host?.updateData(event.compiled.constants, event.compiled.appData);
  }
  paintInspector();
}

function paintInspector() {
  promptToolsEl.hidden = tab !== "prompt";
  if (tab === "dil") inspectorBody.textContent = latest.source || latest.repairedSource || "";
  if (tab === "js") {
    inspectorBody.textContent = latest.code
      || (latest.repairedSource ? `方案二不向客户端发送 JS。\n前端运行时直接解析下面这份修补后的 MDX：\n\n${latest.repairedSource}` : "");
  }
  if (tab === "prompt") {
    inspectorBody.textContent = systemPromptCache || "正在加载服务端生成的 MDX System Prompt...";
  }
  if (tab === "ops") inspectorBody.textContent = opsLog.slice(-80).map(formatOp).join("\n");
  if (tab === "perf") {
    inspectorBody.textContent = JSON.stringify(
      {
        updates: perf.updates,
        structure: perf.structure,
        textOnly: perf.text,
        incomplete: perf.incomplete,
        patchBytes: perf.bytes,
        compileMsAvg: avg(perf.compileMs),
        compileMsMax: max(perf.compileMs),
        renderMsAvg: avg(perf.renderMs),
        opsAvg: avg(perf.opCounts),
        interactions: perf.interactions,
        modelCalls: perf.modelCalls,
        viewState: currentViewState,
        genuiStateSnapshots: lastSnapshotsPayload,
        diagnostics: latest.diagnostics,
        recovery: latest.recoveryDiagnostics,
      },
      null,
      2,
    );
  }
  metricsEl.innerHTML = `
    <div><b>${perf.updates}</b><span>更新</span></div>
    <div><b>${perf.structure}</b><span>结构更新</span></div>
    <div><b>${perf.interactions}</b><span>交互</span></div>
    <div><b>${perf.modelCalls}</b><span>模型调用</span></div>
  `;
}

async function refreshSystemPrompt(scenarioId: string, format: "dil" | "mdx") {
  try {
    const res = await fetch(`/api/system-prompt?scenarioId=${encodeURIComponent(scenarioId)}&format=${format}`);
    if (res.ok) {
      const data = (await res.json()) as { prompt?: string };
      systemPromptCache = data.prompt ?? "";
      if (tab === "prompt") paintInspector();
    }
  } catch {
    // ignore transient error
  }
}

function formatOp(op: UIOp): string {
  if (op.op === "CREATE") return `CREATE #${op.id} ${op.type}${op.text ? ` "${op.text}"` : ""}`;
  if (op.op === "SET") return `SET #${op.id} ${JSON.stringify(op.props)}`;
  if (op.op === "PLACE") return `PLACE #${op.id} under ${op.parent} at ${op.index}`;
  if (op.op === "REMOVE") return `REMOVE #${op.id}`;
  return `TEXT #${op.id} "${op.text}"`;
}

async function loadViewState(id: string): Promise<Record<string, unknown>> {
  const local = readLocalState(id);
  try {
    const remote = await fetch(`/api/view-state?id=${encodeURIComponent(id)}`).then((r) => r.json()) as { state?: Record<string, unknown> };
    if (remote.state && Object.keys(remote.state).length) return remote.state;
  } catch {
    // fall back to local cache
  }
  return local;
}

function saveViewState(id: string, state: Record<string, unknown>) {
  localStorage.setItem(`intelligent-ui:${id}`, JSON.stringify(state));
  fetch("/api/view-state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, state }),
  }).catch(() => undefined);
}

function readLocalState(id: string): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(`intelligent-ui:${id}`) ?? "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

function avg(xs: number[]): number {
  if (!xs.length) return 0;
  return Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2));
}
function max(xs: number[]): number {
  return xs.length ? Number(Math.max(...xs).toFixed(2)) : 0;
}

document.querySelectorAll(".tabs button").forEach((btn) => {
  btn.addEventListener("click", () => {
    tab = (btn as HTMLElement).dataset.tab ?? "dil";
    document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b === btn));
    paintInspector();
  });
});

copyPromptBtn.addEventListener("click", () => {
  if (!systemPromptCache) return;
  navigator.clipboard?.writeText(systemPromptCache).catch(() => undefined);
  showToast("已复制完整 System Prompt");
});

document.querySelectorAll(".scheme-switch button").forEach((btn) => {
  btn.addEventListener("click", () => {
    scheme = ((btn as HTMLElement).dataset.scheme as "dil" | "mdx") ?? "dil";
    document.querySelectorAll(".scheme-switch button").forEach((b) => b.classList.toggle("active", b === btn));
    renderLists();
    const first = scenarios.find((s) => (s.format ?? "dil") === scheme && s.group === "demo");
    if (first) startScenario(first.id);
  });
});

const shell = document.querySelector<HTMLElement>(".shell")!;
const backdrop = document.querySelector<HTMLElement>("#backdrop")!;

function closePanels() {
  shell.classList.remove("scenes-open", "inspect-open");
  backdrop.hidden = true;
}

function openPanel(kind: "scenes" | "inspect") {
  shell.classList.toggle("scenes-open", kind === "scenes");
  shell.classList.toggle("inspect-open", kind === "inspect");
  backdrop.hidden = false;
}

document.querySelector("#open-scenes")!.addEventListener("click", () => openPanel("scenes"));
document.querySelector("#open-inspect")!.addEventListener("click", () => openPanel("inspect"));
backdrop.addEventListener("click", closePanels);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closePanels();
});

document.querySelector("#replay")!.addEventListener("click", () => startScenario(currentId));
document.querySelector("#composer")!.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = promptInput.value.trim();
  if (Object.keys(currentViewState).length) {
    lastSnapshotsPayload = { [`msg_${currentId}`]: { ...currentViewState } };
  }
  const hit = scenarios.find((s) => text.includes(s.prompt.slice(0, 6)) || s.prompt.includes(text) || s.title.includes(text));
  startScenario(hit?.id ?? currentId, text || undefined);
});

const data = await fetch("/api/scenarios").then((r) => r.json());
scenarios = data;
renderLists();
await startScenario("team-plan");
