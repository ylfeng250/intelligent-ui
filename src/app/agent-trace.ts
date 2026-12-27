/**
 * Demo Host-Layer Component (NOT part of the Intelligent UI SDK).
 *
 * Demonstrates how a host chat application renders its own thinking blocks,
 * tool-call cards, and citations alongside the pure Intelligent UI MDX surface.
 */
export type DemoToolTrace = {
  id: string;
  name: string;
  label?: string;
  status: "running" | "ok" | "error";
  args?: Record<string, unknown>;
  summary?: string;
  bindAs?: string;
  data?: unknown;
};

export type DemoCitation = {
  id: string;
  title: string;
  url: string;
  domain?: string;
};

export class DemoAgentTraceView {
  private thinkingHost: HTMLElement;
  private toolsHost: HTMLElement;
  private citationsHost: HTMLElement;

  private thinkingText = "";
  private thinkingDetails: HTMLDetailsElement | null = null;
  private thinkingBody: HTMLElement | null = null;
  private tools = new Map<string, DemoToolTrace>();
  private citations = new Map<string, DemoCitation>();

  constructor(hosts: {
    thinkingHost: HTMLElement;
    toolsHost: HTMLElement;
    citationsHost: HTMLElement;
  }) {
    this.thinkingHost = hosts.thinkingHost;
    this.toolsHost = hosts.toolsHost;
    this.citationsHost = hosts.citationsHost;
  }

  reset() {
    this.thinkingText = "";
    this.thinkingDetails = null;
    this.thinkingBody = null;
    this.tools.clear();
    this.citations.clear();
    this.thinkingHost.replaceChildren();
    this.toolsHost.replaceChildren();
    this.citationsHost.replaceChildren();
  }

  appendThinking(delta: string) {
    if (!delta) return;
    this.thinkingText += delta;
    if (!this.thinkingDetails) {
      const details = document.createElement("details");
      details.className = "agent-thinking";
      details.open = true;
      const summary = document.createElement("summary");
      summary.textContent = "宿主思考过程（Demo 层）";
      const body = document.createElement("pre");
      body.className = "agent-thinking-body";
      details.append(summary, body);
      this.thinkingHost.replaceChildren(details);
      this.thinkingDetails = details;
      this.thinkingBody = body;
    }
    this.thinkingBody!.textContent = this.thinkingText;
  }

  collapseThinking() {
    if (this.thinkingDetails && this.thinkingDetails.open) {
      this.thinkingDetails.open = false;
      const summary = this.thinkingDetails.querySelector("summary");
      if (summary) summary.textContent = `宿主思考过程（${this.thinkingText.length} 字，点击展开）`;
    }
  }

  upsertTool(trace: DemoToolTrace) {
    this.tools.set(trace.id, trace);
    this.paintTools();
  }

  addCitation(citation: DemoCitation) {
    this.citations.set(citation.id, citation);
    this.paintCitations();
  }

  private paintTools() {
    if (!this.tools.size) {
      this.toolsHost.replaceChildren();
      return;
    }
    let wrap = this.toolsHost.querySelector<HTMLElement>(".agent-tools");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.className = "agent-tools";
      this.toolsHost.replaceChildren(wrap);
    }
    for (const trace of this.tools.values()) {
      let item = wrap.querySelector<HTMLDetailsElement>(`details[data-tool-id="${CSS.escape(trace.id)}"]`);
      if (!item) {
        item = document.createElement("details");
        item.className = "agent-tool";
        item.dataset.toolId = trace.id;
        const summary = document.createElement("summary");
        const detail = document.createElement("pre");
        detail.className = "agent-tool-json";
        item.append(summary, detail);
        wrap.append(item);
      }
      item.dataset.status = trace.status;
      const summary = item.querySelector("summary")!;
      const icon = trace.status === "running" ? "◌" : trace.status === "error" ? "✕" : "✓";
      const title = trace.label || trace.name;
      const bindBadge = trace.bindAs ? ` · 注入 bindings.${trace.bindAs}` : "";
      const note = trace.summary ? ` — ${trace.summary}` : trace.status === "running" ? " — 调用中..." : "";
      summary.textContent = `${icon} ${title}${note}${bindBadge}`;

      const detail = item.querySelector<HTMLElement>(".agent-tool-json")!;
      detail.textContent = JSON.stringify(
        {
          tool: trace.name,
          status: trace.status,
          args: trace.args,
          injectedBinding: trace.bindAs,
          result: trace.data,
        },
        null,
        2,
      );
    }
  }

  private paintCitations() {
    if (!this.citations.size) {
      this.citationsHost.replaceChildren();
      return;
    }
    const wrap = document.createElement("div");
    wrap.className = "agent-citations";
    const label = document.createElement("span");
    label.className = "agent-citations-label";
    label.textContent = "参考来源（宿主渲染）";
    wrap.append(label);
    for (const cite of this.citations.values()) {
      const a = document.createElement("a");
      a.className = "dil-cite";
      a.href = /^https?:\/\//i.test(cite.url) ? cite.url : "#";
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = cite.domain ? `${cite.domain} · ${cite.title}` : cite.title;
      wrap.append(a);
    }
    this.citationsHost.replaceChildren(wrap);
  }
}
