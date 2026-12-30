import type { AppData, UIOp } from "../shared/types.ts";

type NodeRec = {
  id: number;
  type: string;
  el: HTMLElement;
  props: Record<string, unknown>;
  mounted?: boolean;
  childrenSlot?: HTMLElement;
  cleanups?: Array<() => void>;
};

export type CustomComponentContext = {
  id: number;
  type: string;
  el: HTMLElement;
  props: Record<string, unknown>;
  appData: AppData | null;
  /** True on the first paint of this node; false on subsequent prop/appData updates */
  isFirstRender: boolean;
  /** Container slot where nested MDX children are inserted (when returned from `mount`) */
  childrenSlot: HTMLElement | null;
  /** Dispatch a sandbox event handler prop (e.g. `ctx.emit(ctx.props.onApply, [code])`) */
  emit: (handler: unknown, args?: unknown[]) => void;
  /** Register a teardown callback run automatically when the node is removed or surface destroyed */
  onCleanup: (fn: () => void) => void;
};

export type CustomComponentMountResult =
  | { childrenSlot?: HTMLElement; cleanup?: () => void }
  | (() => void)
  | void;

export type CustomComponentLifecycle = {
  /** Runs once when the component first mounts. Return `{ childrenSlot }` to host nested MDX children. */
  mount?: (ctx: CustomComponentContext) => CustomComponentMountResult;
  /** Runs after `mount` and on every subsequent prop/appData update (update DOM in place). */
  update?: (ctx: CustomComponentContext) => void;
  /** Runs when the node is removed (e.g. `{#if}` toggles off) or when the surface resets/destroys. */
  unmount?: (ctx: CustomComponentContext) => void;
};

export type CustomComponentRenderer =
  | ((ctx: CustomComponentContext) => (() => void) | void)
  | CustomComponentLifecycle;

export type NativeRendererOptions = {
  /** Register custom components or override built-in ones */
  components?: Record<string, CustomComponentRenderer>;
};

export class NativeRenderer {
  private nodes = new Map<number, NodeRec>();
  private root: HTMLElement;
  private appData: AppData | null = null;
  private customRenderers: Record<string, CustomComponentRenderer>;
  private appBlockFrames = new Map<string, HTMLIFrameElement>();
  private messageHandler: ((event: MessageEvent) => void) | null = null;

  onEvent: (fnId: number, args: unknown[]) => void;

  constructor(
    root: HTMLElement,
    onEvent: (fnId: number, args: unknown[]) => void,
    options: NativeRendererOptions = {},
  ) {
    this.root = root;
    this.onEvent = onEvent;
    this.customRenderers = options.components ?? {};
    if (typeof window !== "undefined") {
      this.messageHandler = (event: MessageEvent) => {
        const data = event.data as { __appBlockId?: string; height?: number } | null;
        if (!data || typeof data.__appBlockId !== "string" || typeof data.height !== "number") return;
        const iframe = this.appBlockFrames.get(data.__appBlockId);
        if (iframe && event.source === iframe.contentWindow) {
          iframe.style.height = `${Math.max(120, Math.min(720, Math.ceil(data.height)))}px`;
        }
      };
      window.addEventListener("message", this.messageHandler);
    }
  }

  destroy() {
    if (this.messageHandler && typeof window !== "undefined") {
      window.removeEventListener("message", this.messageHandler);
      this.messageHandler = null;
    }
    this.appBlockFrames.clear();
    this.reset();
  }

  renderFallbackMarkdown(markdown: string) {
    this.unmountAll();
    this.appBlockFrames.clear();
    this.root.replaceChildren();
    const box = document.createElement("div");
    box.className = "dil-fallback";
    box.dataset.testid = "dil-fallback";
    const badge = document.createElement("div");
    badge.className = "dil-fallback-badge";
    badge.textContent = "已安全降级为纯文本视图";
    const body = document.createElement("pre");
    body.className = "dil-fallback-body";
    body.textContent = markdown;
    box.append(badge, body);
    this.root.append(box);
  }

  setAppData(appData: AppData) {
    this.appData = appData;
    for (const rec of this.nodes.values()) {
      if (rec.type === "AsyncImage") this.paintAsyncImage(rec);
      else if (this.customRenderers[rec.type] && rec.mounted) this.paintCustom(rec);
    }
  }

  reset() {
    this.unmountAll();
    this.root.replaceChildren();
  }

  apply(ops: UIOp[]) {
    const createdCustom: NodeRec[] = [];
    for (const op of ops) {
      if (op.op === "CREATE") {
        const rec = this.create(op.id, op.type, op.text);
        if (this.customRenderers[op.type]) createdCustom.push(rec);
      } else if (op.op === "SET") this.set(op.id, op.props);
      else if (op.op === "PLACE") this.place(op.id, op.parent, op.index);
      else if (op.op === "REMOVE") this.remove(op.id);
      else if (op.op === "TEXT") this.setText(op.id, op.text);
    }
    for (const rec of createdCustom) {
      if (!rec.mounted && this.nodes.has(rec.id)) this.paintCustom(rec);
    }
    this.syncButtons();
  }

  private syncButtons() {
    for (const rec of this.nodes.values()) {
      if (rec.type !== "button") continue;
      const btn = rec.el.querySelector("button");
      if (btn) btn.textContent = textOf(rec.el);
    }
  }

  private create(id: number, type: string, text?: string) {
    const el = document.createElement(tagFor(type));
    el.dataset.dilId = String(id);
    el.dataset.dilType = type;
    el.className = `dil dil-${type}`;
    if (type === "text" || type === "title" || type === "caption") {
      if (text) el.textContent = text;
    }
    if (type === "modal") {
      el.hidden = true;
      const dialog = document.createElement("div");
      dialog.className = "dil-modal-dialog";
      const head = document.createElement("div");
      head.className = "dil-modal-head";
      const titleEl = document.createElement("strong");
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "dil-modal-close";
      closeBtn.textContent = "×";
      head.append(titleEl, closeBtn);
      const body = document.createElement("div");
      body.className = "dil-modal-body";
      dialog.append(head, body);
      el.append(dialog);
    }
    if (type === "card") {
      const head = document.createElement("div");
      head.className = "dil-card-head";
      head.hidden = true;
      const body = document.createElement("div");
      body.className = "dil-card-body";
      el.append(head, body);
    }
    if (type !== "fragment" && type !== "modal") el.classList.add("dil-enter");
    const rec: NodeRec = { id, type, el, props: {} };
    this.nodes.set(id, rec);
    return rec;
  }

  private set(id: number, props: Record<string, unknown>) {
    const rec = this.nodes.get(id);
    if (!rec) return;
    rec.props = props;
    this.paint(rec);
  }

  private place(id: number, parent: number, index: number) {
    const rec = this.nodes.get(id);
    if (!rec) return;
    const parentRec = parent === 0 ? null : this.nodes.get(parent) ?? null;
    if (parentRec && this.customRenderers[parentRec.type] && !parentRec.mounted) {
      this.paintCustom(parentRec);
    }
    let parentEl: HTMLElement | undefined = parent === 0 ? this.root : parentRec?.el;
    if (parentRec?.childrenSlot) {
      parentEl = parentRec.childrenSlot;
    } else if (parentRec?.type === "modal") {
      parentEl = parentRec.el.querySelector<HTMLElement>(".dil-modal-body") ?? parentRec.el;
    } else if (parentRec?.type === "card") {
      parentEl = parentRec.el.querySelector<HTMLElement>(".dil-card-body") ?? parentRec.el;
    }
    if (!parentEl) return;
    const current = parentEl.children[index];
    if (current !== rec.el) parentEl.insertBefore(rec.el, current ?? null);
  }

  private remove(id: number) {
    const rec = this.nodes.get(id);
    if (!rec) return;
    const toRemove: NodeRec[] = [];
    for (const candidate of this.nodes.values()) {
      if (candidate.id === id || rec.el.contains(candidate.el)) {
        toRemove.push(candidate);
      }
    }
    for (const node of toRemove) {
      this.unmountNode(node);
      this.nodes.delete(node.id);
    }
    rec.el.remove();
  }

  private unmountAll() {
    for (const node of this.nodes.values()) {
      this.unmountNode(node);
    }
    this.nodes.clear();
  }

  private unmountNode(rec: NodeRec) {
    const custom = this.customRenderers[rec.type];
    if (custom && typeof custom === "object" && custom.unmount && rec.mounted) {
      try {
        custom.unmount(this.makeCustomContext(rec, false));
      } catch {
        // isolate custom unmount errors
      }
    }
    if (rec.cleanups?.length) {
      for (const fn of rec.cleanups) {
        try {
          fn();
        } catch {
          // isolate cleanup errors
        }
      }
      rec.cleanups = [];
    }
    rec.mounted = false;
    rec.childrenSlot = undefined;
  }

  private makeCustomContext(rec: NodeRec, isFirstRender: boolean): CustomComponentContext {
    return {
      id: rec.id,
      type: rec.type,
      el: rec.el,
      props: rec.props,
      appData: this.appData,
      isFirstRender,
      childrenSlot: rec.childrenSlot ?? null,
      emit: (handler, args = []) => this.emit(handler, args),
      onCleanup: (fn) => {
        rec.cleanups ??= [];
        rec.cleanups.push(fn);
      },
    };
  }

  private paintCustom(rec: NodeRec) {
    const custom = this.customRenderers[rec.type];
    if (!custom) return;
    const isFirstRender = !rec.mounted;
    if (typeof custom === "function") {
      rec.mounted = true;
      const cleanup = custom(this.makeCustomContext(rec, isFirstRender));
      if (typeof cleanup === "function") {
        rec.cleanups ??= [];
        rec.cleanups.push(cleanup);
      }
      return;
    }
    if (isFirstRender) {
      rec.mounted = true;
      if (custom.mount) {
        const res = custom.mount(this.makeCustomContext(rec, true));
        if (typeof res === "function") {
          rec.cleanups ??= [];
          rec.cleanups.push(res);
        } else if (res && typeof res === "object") {
          if (res.childrenSlot) rec.childrenSlot = res.childrenSlot;
          if (res.cleanup) {
            rec.cleanups ??= [];
            rec.cleanups.push(res.cleanup);
          }
        }
      }
    }
    custom.update?.(this.makeCustomContext(rec, isFirstRender));
  }

  private setText(id: number, text: string) {
    const rec = this.nodes.get(id);
    if (!rec) return;
    rec.el.textContent = text;
    rec.el.classList.add("dil-text-grow");
  }

  private paint(rec: NodeRec) {
    const { el, type, props } = rec;
    if (this.customRenderers[type]) {
      this.paintCustom(rec);
      return;
    }
    if (type === "title") el.dataset.size = String(props.size ?? "md");
    if (type === "text") {
      if (props.size) el.dataset.size = String(props.size);
      else delete el.dataset.size;
      if (props.tone) el.dataset.tone = String(props.tone);
      else delete el.dataset.tone;
    }
    if (type === "box") {
      el.classList.toggle("has-border", Boolean(props.border));
      el.style.setProperty("--pad", `${Number(props.padding ?? 0) * 4}px`);
      el.style.setProperty("--gap", `${Number(props.gap ?? 2) * 4}px`);
      if (props.background) el.dataset.bg = String(props.background);
      else delete el.dataset.bg;
      if (props.radius != null) el.style.setProperty("--radius", `${Number(props.radius)}px`);
      else el.style.removeProperty("--radius");
    }
    if (type === "row" || type === "stack" || type === "column" || type === "grid") {
      el.style.setProperty("--gap", `${Number(props.gap ?? 2) * 4}px`);
      if (type === "row" || type === "column") {
        if (props.align) el.dataset.align = String(props.align);
        else delete el.dataset.align;
      }
      if (type === "row") {
        if (props.justify) el.dataset.justify = String(props.justify);
        else delete el.dataset.justify;
      }
      if (type === "grid") el.style.setProperty("--cols", String(props.columns ?? 2));
    }
    if (type === "card") this.paintCard(rec);
    if (type === "tabs") this.paintTabs(rec);
    if (type === "modal") this.paintModal(rec);
    if (type === "spacer") el.style.height = `${Number(props.size ?? 2) * 4}px`;
    if (type === "slider") this.paintSlider(rec);
    if (type === "button") this.paintButton(rec);
    if (type === "checkbox" || type === "switch") this.paintToggle(rec);
    if (type === "input") this.paintInput(rec);
    if (type === "datetime") this.paintDateTime(rec);
    if (type === "choices") this.paintChoices(rec);
    if (type === "select") this.paintSelect(rec);
    if (type === "table") this.paintTable(rec);
    if (type === "chart") this.paintChart(rec);
    if (type === "stat") this.paintStat(rec);
    if (type === "progress") this.paintProgress(rec);
    if (type === "badge") el.dataset.tone = String(props.tone ?? "neutral");
    if (type === "AsyncImage") this.paintAsyncImage(rec);
    if (type === "image") this.paintImage(rec);
    if (type === "video") this.paintVideo(rec);
    if (type === "audio") this.paintAudio(rec);
    if (type === "cite") this.paintCite(rec);
    if (type === "AppBlock") this.paintAppBlock(rec);
    if (type === "icon") {
      el.textContent = iconGlyph(String(props.name ?? ""));
      el.classList.toggle("is-inline", Boolean(props.inline));
    }
  }

  private paintSlider(rec: NodeRec) {
    let input = rec.el.querySelector<HTMLInputElement>("input[type=range]");
    let label = rec.el.querySelector<HTMLSpanElement>(".dil-slider span");
    let value = rec.el.querySelector<HTMLElement>(".dil-slider strong");
    if (!input || !label || !value) {
      rec.el.replaceChildren();
      const wrap = document.createElement("label");
      wrap.className = "dil-slider";
      label = document.createElement("span");
      input = document.createElement("input");
      input.type = "range";
      input.dataset.testid = "dil-slider";
      value = document.createElement("strong");
      input.addEventListener("input", () => {
        value!.textContent = input!.value;
        this.emit(rec.props.onChange, [Number(input!.value)]);
      });
      wrap.append(label, input, value);
      rec.el.append(wrap);
    }
    label.textContent = String(rec.props.label ?? "");
    input.min = String(rec.props.min ?? 0);
    input.max = String(rec.props.max ?? 100);
    input.step = String(rec.props.step ?? 1);
    if (document.activeElement !== input) input.value = String(rec.props.value ?? 0);
    value.textContent = input.value;
  }

  private paintButton(rec: NodeRec) {
    let btn = rec.el.querySelector<HTMLButtonElement>(":scope > button");
    if (!btn) {
      btn = document.createElement("button");
      btn.className = "dil-btn";
      btn.dataset.testid = "dil-button";
      rec.el.append(btn);
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        this.emit(rec.props.onClick, []);
      });
    }
    btn.type = rec.props.submit ? "submit" : "button";
    btn.dataset.tone = String(rec.props.tone ?? "default");
    rec.el.classList.toggle("is-block", Boolean(rec.props.block));
    queueMicrotask(() => {
      btn!.textContent = textOf(rec.el);
    });
  }

  private paintToggle(rec: NodeRec) {
    let input = rec.el.querySelector<HTMLInputElement>("input[type=checkbox]");
    let span = rec.el.querySelector<HTMLSpanElement>(".dil-toggle span");
    if (!input || !span) {
      rec.el.replaceChildren();
      const label = document.createElement("label");
      label.className = rec.type === "switch" ? "dil-toggle is-switch" : "dil-toggle";
      input = document.createElement("input");
      input.type = "checkbox";
      span = document.createElement("span");
      input.addEventListener("change", () => this.emit(rec.props.onChange, [input!.checked]));
      label.append(input, span);
      rec.el.append(label);
    }
    input.checked = Boolean(rec.props.checked);
    span.textContent = String(rec.props.label ?? "");
  }

  private paintCard(rec: NodeRec) {
    const { el, props } = rec;
    el.style.setProperty("--pad", `${Number(props.padding ?? 4) * 4}px`);
    el.style.setProperty("--gap", `${Number(props.gap ?? 3) * 4}px`);
    if (props.background) el.dataset.bg = String(props.background);
    else delete el.dataset.bg;
    const head = el.querySelector<HTMLElement>(".dil-card-head");
    if (!head) return;
    const title = props.title ? String(props.title) : "";
    const subtitle = props.subtitle ? String(props.subtitle) : "";
    if (!title && !subtitle) {
      head.hidden = true;
      return;
    }
    head.hidden = false;
    let strong = head.querySelector("strong");
    let span = head.querySelector("span");
    if (!strong || !span) {
      head.replaceChildren();
      strong = document.createElement("strong");
      span = document.createElement("span");
      head.append(strong, span);
    }
    strong.textContent = title;
    strong.hidden = !title;
    span.textContent = subtitle;
    span.hidden = !subtitle;
  }

  private paintTabs(rec: NodeRec) {
    const rawItems = Array.isArray(rec.props.items) ? rec.props.items : [];
    const items = rawItems.map((item) => {
      if (item && typeof item === "object" && "id" in (item as Record<string, unknown>)) {
        const obj = item as { id: unknown; label?: unknown };
        return { id: String(obj.id), label: String(obj.label ?? obj.id) };
      }
      return { id: String(item), label: String(item) };
    });
    const active = String(rec.props.value ?? items[0]?.id ?? "");
    let bar = rec.el.querySelector<HTMLElement>(".dil-tabs-bar");
    const sig = JSON.stringify(items);
    if (!bar || bar.dataset.tabSig !== sig) {
      rec.el.replaceChildren();
      bar = document.createElement("div");
      bar.className = "dil-tabs-bar";
      bar.dataset.tabSig = sig;
      bar.setAttribute("role", "tablist");
      for (const item of items) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dil-tab";
        btn.dataset.tabId = item.id;
        btn.textContent = item.label;
        btn.addEventListener("click", () => this.emit(rec.props.onChange, [item.id]));
        bar.append(btn);
      }
      rec.el.append(bar);
    }
    bar.querySelectorAll<HTMLButtonElement>(".dil-tab").forEach((btn) => {
      const isActive = btn.dataset.tabId === active;
      btn.dataset.active = isActive ? "true" : "false";
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
    });
  }

  private paintModal(rec: NodeRec) {
    const open = Boolean(rec.props.open);
    rec.el.hidden = !open;
    const titleEl = rec.el.querySelector<HTMLElement>(".dil-modal-head strong");
    if (titleEl) titleEl.textContent = String(rec.props.title ?? "详情");
    if (!rec.el.dataset.boundModal) {
      rec.el.dataset.boundModal = "1";
      rec.el.addEventListener("click", (event) => {
        if (event.target === rec.el) this.emit(rec.props.onClose, []);
      });
      const closeBtn = rec.el.querySelector<HTMLButtonElement>(".dil-modal-close");
      closeBtn?.addEventListener("click", () => this.emit(rec.props.onClose, []));
    }
  }

  private paintInput(rec: NodeRec) {
    const kind = String(rec.props.type ?? "text");
    const isTextarea = kind === "textarea";
    let field = rec.el.querySelector<HTMLElement>(".dil-field");
    let control = rec.el.querySelector<HTMLInputElement | HTMLTextAreaElement>(".dil-input");
    const needsRebuild =
      !field ||
      !control ||
      (isTextarea && control.tagName !== "TEXTAREA") ||
      (!isTextarea && control.tagName !== "INPUT");
    if (needsRebuild) {
      rec.el.replaceChildren();
      field = document.createElement("label");
      field.className = "dil-field";
      const labelEl = document.createElement("span");
      labelEl.className = "dil-field-label";
      control = isTextarea ? document.createElement("textarea") : document.createElement("input");
      control.className = isTextarea ? "dil-input dil-textarea" : "dil-input";
      if (isTextarea) (control as HTMLTextAreaElement).rows = 3;
      control.addEventListener("input", () => {
        const val = kind === "number" ? Number(control!.value) : control!.value;
        this.emit(rec.props.onChange, [val]);
      });
      field.append(labelEl, control);
      rec.el.append(field);
    }
    const labelEl = field!.querySelector<HTMLElement>(".dil-field-label")!;
    const labelText = rec.props.label ? String(rec.props.label) : "";
    labelEl.textContent = labelText;
    labelEl.hidden = !labelText;
    if (!isTextarea) (control as HTMLInputElement).type = kind;
    if (document.activeElement !== control) control!.value = String(rec.props.value ?? "");
    control!.placeholder = String(rec.props.placeholder ?? "");
  }

  private paintDateTime(rec: NodeRec) {
    let field = rec.el.querySelector<HTMLElement>(".dil-field");
    let input = rec.el.querySelector<HTMLInputElement>("input.dil-datetime-input");
    if (!field || !input) {
      rec.el.replaceChildren();
      field = document.createElement("label");
      field.className = "dil-field";
      const labelEl = document.createElement("span");
      labelEl.className = "dil-field-label";
      input = document.createElement("input");
      input.className = "dil-input dil-datetime-input";
      input.addEventListener("change", () => this.emit(rec.props.onChange, [input!.value]));
      field.append(labelEl, input);
      rec.el.append(field);
    }
    const mode = String(rec.props.mode ?? "date");
    input.type = mode === "datetime" ? "datetime-local" : mode === "time" ? "time" : "date";
    const labelEl = field.querySelector<HTMLElement>(".dil-field-label")!;
    const labelText = rec.props.label ? String(rec.props.label) : "";
    labelEl.textContent = labelText;
    labelEl.hidden = !labelText;
    if (rec.props.min) input.min = String(rec.props.min);
    if (rec.props.max) input.max = String(rec.props.max);
    if (document.activeElement !== input) input.value = String(rec.props.value ?? "");
  }

  private paintChoices(rec: NodeRec) {
    const multiple = Boolean(rec.props.multiple);
    const rawOptions = Array.isArray(rec.props.options) ? rec.props.options : [];
    const options = rawOptions.map((item) => {
      if (item && typeof item === "object" && "value" in (item as Record<string, unknown>)) {
        const obj = item as { label?: unknown; value: unknown };
        return { label: String(obj.label ?? obj.value), value: String(obj.value) };
      }
      return { label: String(item), value: String(item) };
    });
    const selectedSet = new Set(
      multiple
        ? (Array.isArray(rec.props.value) ? rec.props.value.map(String) : [])
        : rec.props.value != null
          ? [String(rec.props.value)]
          : [],
    );
    const sig = JSON.stringify({ options, multiple });
    let wrap = rec.el.querySelector<HTMLElement>(".dil-choices-wrap");
    if (!wrap || wrap.dataset.choiceSig !== sig) {
      rec.el.replaceChildren();
      wrap = document.createElement("div");
      wrap.className = "dil-choices-wrap";
      wrap.dataset.choiceSig = sig;
      const labelEl = document.createElement("div");
      labelEl.className = "dil-field-label";
      const list = document.createElement("div");
      list.className = "dil-choices-list";
      for (const opt of options) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dil-choice-chip";
        btn.dataset.value = opt.value;
        btn.textContent = opt.label;
        btn.addEventListener("click", () => {
          if (Boolean(rec.props.multiple)) {
            const cur = Array.isArray(rec.props.value) ? rec.props.value.map(String) : [];
            const next = cur.includes(opt.value)
              ? cur.filter((v) => v !== opt.value)
              : [...cur, opt.value];
            this.emit(rec.props.onChange, [next]);
          } else {
            this.emit(rec.props.onChange, [opt.value]);
          }
        });
        list.append(btn);
      }
      wrap.append(labelEl, list);
      rec.el.append(wrap);
    }
    const labelEl = wrap.querySelector<HTMLElement>(".dil-field-label")!;
    const labelText = rec.props.label ? String(rec.props.label) : "";
    labelEl.textContent = labelText;
    labelEl.hidden = !labelText;
    wrap.querySelectorAll<HTMLButtonElement>(".dil-choice-chip").forEach((btn) => {
      btn.dataset.selected = selectedSet.has(btn.dataset.value ?? "") ? "true" : "false";
    });
  }

  private paintVideo(rec: NodeRec) {
    const src = String(rec.props.src ?? "");
    const poster = String(rec.props.poster ?? "");
    const caption = String(rec.props.caption ?? "");
    const sig = `${src}|${poster}|${caption}`;
    if (rec.el.dataset.videoSig === sig) return;
    rec.el.dataset.videoSig = sig;
    rec.el.replaceChildren();
    const wrap = document.createElement("div");
    wrap.className = "dil-video";
    if (src) {
      const video = document.createElement("video");
      video.src = src;
      if (poster) video.poster = poster;
      video.controls = rec.props.controls !== false;
      video.playsInline = true;
      video.style.aspectRatio = normalizeAspect(String(rec.props.aspectRatio ?? "16:9"));
      wrap.append(video);
    } else {
      const ph = document.createElement("div");
      ph.className = "dil-video-empty";
      ph.textContent = caption || "视频内容占位";
      wrap.append(ph);
    }
    if (caption) {
      const cap = document.createElement("div");
      cap.className = "dil-caption";
      cap.textContent = caption;
      wrap.append(cap);
    }
    rec.el.append(wrap);
  }

  private paintAudio(rec: NodeRec) {
    const src = String(rec.props.src ?? "");
    const title = String(rec.props.title ?? "音频导览");
    const subtitle = String(rec.props.subtitle ?? "");
    const sig = `${src}|${title}|${subtitle}`;
    if (rec.el.dataset.audioSig === sig) return;
    rec.el.dataset.audioSig = sig;
    rec.el.replaceChildren();
    const card = document.createElement("div");
    card.className = "dil-audio";
    const meta = document.createElement("div");
    meta.className = "dil-audio-meta";
    const strong = document.createElement("strong");
    strong.textContent = `♪ ${title}`;
    meta.append(strong);
    if (subtitle) {
      const span = document.createElement("span");
      span.textContent = subtitle;
      meta.append(span);
    }
    card.append(meta);
    if (src) {
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.preload = "metadata";
      audio.src = src;
      card.append(audio);
    }
    rec.el.append(card);
  }

  private paintCite(rec: NodeRec) {
    const title = String(rec.props.title ?? rec.props.domain ?? "来源");
    const domain = String(rec.props.domain ?? "");
    const url = String(rec.props.url ?? "");
    let link = rec.el.querySelector<HTMLAnchorElement>("a.dil-cite");
    if (!link) {
      rec.el.replaceChildren();
      link = document.createElement("a");
      link.className = "dil-cite";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      rec.el.append(link);
    }
    link.href = url && /^https?:\/\//i.test(url) ? url : "#";
    link.textContent = domain ? `${domain} · ${title}` : title;
  }

  private paintSelect(rec: NodeRec) {
    let field = rec.el.querySelector<HTMLElement>(".dil-field");
    let select = rec.el.querySelector<HTMLSelectElement>("select.dil-select");
    if (!field || !select) {
      rec.el.replaceChildren();
      field = document.createElement("label");
      field.className = "dil-field";
      const labelEl = document.createElement("span");
      labelEl.className = "dil-field-label";
      select = document.createElement("select");
      select.className = "dil-select";
      select.dataset.testid = "dil-select";
      select.addEventListener("change", () => this.emit(rec.props.onChange, [select!.value]));
      field.append(labelEl, select);
      rec.el.append(field);
    }
    const labelEl = field.querySelector<HTMLElement>(".dil-field-label")!;
    const labelText = rec.props.label ? String(rec.props.label) : "";
    labelEl.textContent = labelText;
    labelEl.hidden = !labelText;
    const rawOptions = Array.isArray(rec.props.options) ? rec.props.options : [];
    const normalized = rawOptions.map((item) => {
      if (item && typeof item === "object" && "value" in (item as Record<string, unknown>)) {
        const obj = item as { label?: unknown; value: unknown };
        return { label: String(obj.label ?? obj.value), value: String(obj.value) };
      }
      return { label: String(item), value: String(item) };
    });
    const sig = JSON.stringify(normalized);
    if (select.dataset.optSig !== sig) {
      select.dataset.optSig = sig;
      select.replaceChildren();
      for (const opt of normalized) {
        const el = document.createElement("option");
        el.value = opt.value;
        el.textContent = opt.label;
        select.append(el);
      }
    }
    const nextVal = String(rec.props.value ?? normalized[0]?.value ?? "");
    if (select.value !== nextVal) select.value = nextVal;
  }

  private paintTable(rec: NodeRec) {
    const columns = Array.isArray(rec.props.columns) ? rec.props.columns.map(String) : [];
    const rows = Array.isArray(rec.props.rows)
      ? rec.props.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")) : []))
      : [];
    const sig = JSON.stringify({ columns, rows });
    if (rec.el.dataset.tableSig === sig) return;
    rec.el.dataset.tableSig = sig;
    rec.el.replaceChildren();
    const wrap = document.createElement("div");
    wrap.className = "dil-table-wrap";
    const table = document.createElement("table");
    table.className = "dil-table";
    if (columns.length) {
      const thead = document.createElement("thead");
      const tr = document.createElement("tr");
      for (const col of columns) {
        const th = document.createElement("th");
        th.textContent = col;
        tr.append(th);
      }
      thead.append(tr);
      table.append(thead);
    }
    const tbody = document.createElement("tbody");
    for (const row of rows) {
      const tr = document.createElement("tr");
      for (const cell of row) {
        const td = document.createElement("td");
        td.textContent = cell;
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(tbody);
    wrap.append(table);
    rec.el.append(wrap);
  }

  private paintImage(rec: NodeRec) {
    let img = rec.el.querySelector<HTMLImageElement>("img");
    if (!img) {
      rec.el.replaceChildren();
      img = document.createElement("img");
      rec.el.append(img);
    }
    const nextSrc = String(rec.props.src ?? "");
    if (img.getAttribute("src") !== nextSrc) img.src = nextSrc;
    img.alt = String(rec.props.alt ?? "");
    applyMediaSizing(img, rec.props.aspectRatio, rec.props.maxWidth);
  }

  private paintChart(rec: NodeRec) {
    const labels = Array.isArray(rec.props.labels) ? rec.props.labels.map(String) : [];
    const values = Array.isArray(rec.props.values) ? rec.props.values.map(Number) : [];
    const max = Math.max(1, ...values);
    let chart = rec.el.querySelector<HTMLElement>(".dil-chart");
    if (!chart || chart.querySelectorAll(".dil-chart-row").length !== values.length) {
      rec.el.replaceChildren();
      chart = document.createElement("div");
      chart.className = "dil-chart";
      rec.el.append(chart);
    }
    let title = chart.querySelector<HTMLElement>(".dil-chart-title");
    if (rec.props.title) {
      if (!title) {
        title = document.createElement("div");
        title.className = "dil-chart-title";
        chart.prepend(title);
      }
      title.textContent = String(rec.props.title);
    }
    values.forEach((value, i) => {
      let row = chart!.querySelectorAll<HTMLElement>(".dil-chart-row")[i];
      if (!row) {
        row = document.createElement("div");
        row.className = "dil-chart-row";
        row.append(document.createElement("span"), document.createElement("i"), document.createElement("b"));
        chart!.append(row);
      }
      const name = row.querySelector("span")!;
      const bar = row.querySelector("i")!;
      const num = row.querySelector("b")!;
      name.textContent = labels[i] ?? String(i + 1);
      bar.style.width = `${(value / max) * 100}%`;
      num.textContent = String(value);
    });
  }

  private paintStat(rec: NodeRec) {
    let label = rec.el.querySelector("span");
    let value = rec.el.querySelector("strong");
    let hint = rec.el.querySelector("em");
    if (!label || !value || !hint) {
      rec.el.replaceChildren();
      label = document.createElement("span");
      value = document.createElement("strong");
      hint = document.createElement("em");
      rec.el.append(label, value, hint);
    }
    label.textContent = String(rec.props.label ?? "");
    value.textContent = String(rec.props.value ?? "");
    hint.textContent = String(rec.props.hint ?? "");
  }

  private paintProgress(rec: NodeRec) {
    let bar = rec.el.querySelector("i");
    if (!bar) {
      rec.el.replaceChildren();
      bar = document.createElement("i");
      rec.el.append(bar);
    }
    const max = Number(rec.props.max ?? 100);
    const value = Number(rec.props.value ?? 0);
    bar.style.width = `${Math.max(0, Math.min(100, (value / max) * 100))}%`;
  }

  private paintAsyncImage(rec: NodeRec) {
    const id = String(rec.props.id ?? "");
    const result = this.appData?.opGenui.componentResults[id] as
      | { state?: { is_loading?: boolean; images?: { content_url: string; alt?: string }[] } }
      | undefined;
    let frame = rec.el.querySelector<HTMLElement>(".dil-async-image");
    if (!frame) {
      rec.el.replaceChildren();
      frame = document.createElement("div");
      frame.className = "dil-async-image";
      rec.el.append(frame);
    }
    if (rec.props.maxWidth) frame.style.maxWidth = String(rec.props.maxWidth);
    else frame.style.removeProperty("max-width");
    if (rec.props.aspectRatio) frame.style.aspectRatio = normalizeAspect(String(rec.props.aspectRatio));
    else frame.style.removeProperty("aspect-ratio");

    if (!result || result.state?.is_loading) {
      if (frame.dataset.state !== "loading") {
        frame.dataset.state = "loading";
        delete frame.dataset.loadedUrl;
        frame.classList.add("is-loading");
        frame.replaceChildren();
        frame.textContent = String(rec.props.query ?? "图片加载中");
      }
      return;
    }

    const img = result.state?.images?.[0];
    if (img) {
      if (frame.dataset.loadedUrl === img.content_url) return;
      frame.dataset.state = "loaded";
      frame.dataset.loadedUrl = img.content_url;
      frame.classList.remove("is-loading");
      frame.replaceChildren();
      const image = document.createElement("img");
      image.src = img.content_url;
      image.alt = img.alt ?? String(rec.props.query ?? "");
      applyMediaSizing(image, rec.props.aspectRatio, undefined);
      frame.append(image);
    } else if (frame.dataset.state !== "empty") {
      frame.dataset.state = "empty";
      delete frame.dataset.loadedUrl;
      frame.classList.remove("is-loading");
      frame.replaceChildren();
      frame.textContent = "没有找到图片";
    }
  }

  private paintAppBlock(rec: NodeRec) {
    const title = String(rec.props.title ?? "交互组件");
    const status = String(rec.props.status ?? "ready");
    const html = String(rec.props.html ?? "");
    const height = Number(rec.props.height ?? 260);
    const sig = `${status}:${title}:${html}`;
    if (rec.el.dataset.appBlockSig === sig) return;
    rec.el.dataset.appBlockSig = sig;
    rec.el.replaceChildren();

    const card = document.createElement("div");
    card.className = "dil-appblock";
    const head = document.createElement("div");
    head.className = "dil-appblock-head";
    const titleEl = document.createElement("strong");
    titleEl.textContent = title;
    const tag = document.createElement("span");
    tag.textContent = status === "streaming" ? "AppBlock 生成中..." : "AppBlock 隔离沙箱";
    head.append(titleEl, tag);
    card.append(head);

    if (status === "streaming" || !html) {
      const loading = document.createElement("div");
      loading.className = "dil-appblock-loading";
      loading.textContent = "正在流式接收自包含交互代码，标签闭合后将在隔离 iframe 中启动...";
      card.append(loading);
      rec.el.append(card);
      return;
    }

    const blockId = `ab_${rec.id}_${Math.random().toString(36).slice(2, 8)}`;
    const iframe = document.createElement("iframe");
    iframe.className = "dil-appblock-frame";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.style.height = `${Math.max(120, Math.min(720, height))}px`;
    iframe.title = title;
    iframe.srcdoc = buildAppBlockSrcdoc(blockId, html);
    this.appBlockFrames.set(blockId, iframe);
    card.append(iframe);
    rec.el.append(card);
  }

  private emit(handler: unknown, args: unknown[]) {
    if (handler && typeof handler === "object" && "__fn" in (handler as { __fn: number })) {
      this.onEvent((handler as { __fn: number }).__fn, args);
    }
  }
}

function tagFor(type: string): string {
  if (type === "title") return "h3";
  if (type === "button") return "div";
  if (type === "list") return "ul";
  if (type === "item") return "li";
  return "div";
}

function textOf(el: HTMLElement): string {
  return Array.from(el.childNodes)
    .filter((n) => !(n instanceof HTMLButtonElement))
    .map((n) => n.textContent ?? "")
    .join("")
    .trim();
}

function iconGlyph(name: string): string {
  const map: Record<string, string> = {
    "arrow-right": "→",
    check: "✓",
    sun: "☀",
    cloud: "☁",
    star: "★",
    "star-o": "☆",
    cart: "🛒",
    tag: "🏷",
    truck: "🚚",
    shield: "🛡",
    heart: "♥",
    "heart-o": "♡",
    spark: "✦",
    bolt: "⚡",
    pin: "📍",
    wifi: "📶",
    coffee: "☕",
    clock: "⏱",
    box: "📦",
  };
  return map[name] ?? "•";
}

function normalizeAspect(ratio: string): string {
  return ratio.replace(":", " / ");
}

function applyMediaSizing(img: HTMLImageElement, aspectRatio: unknown, maxWidth: unknown) {
  if (aspectRatio) {
    img.style.aspectRatio = normalizeAspect(String(aspectRatio));
    img.style.objectFit = "cover";
  } else {
    img.style.removeProperty("aspect-ratio");
    img.style.removeProperty("object-fit");
  }
  if (maxWidth) img.style.maxWidth = String(maxWidth);
  else img.style.removeProperty("max-width");
}

function buildAppBlockSrcdoc(blockId: string, rawHtml: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:;" />
<style>
  :root {
    --viz-bg: #ffffff;
    --viz-panel: #f8fafc;
    --viz-text: #0f172a;
    --viz-muted: #64748b;
    --viz-border: rgba(15, 23, 42, 0.12);
    --viz-accent: #2563eb;
    --viz-accent-soft: #eff6ff;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 16px;
    background: var(--viz-bg);
    color: var(--viz-text);
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", "Hiragino Sans GB", ui-sans-serif, system-ui, sans-serif;
    font-size: 14px;
    line-height: 1.5;
  }
  button {
    font: inherit;
    cursor: pointer;
    border-radius: 10px;
    border: 1px solid var(--viz-border);
    background: #fff;
    color: var(--viz-text);
    padding: 6px 14px;
  }
  button.primary {
    background: var(--viz-accent);
    border-color: var(--viz-accent);
    color: #fff;
  }
</style>
</head>
<body>
${rawHtml}
<script>
(function(){
  var id = ${JSON.stringify(blockId)};
  function report(){
    try {
      var h = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      parent.postMessage({ __appBlockId: id, height: h }, "*");
    } catch (e) {}
  }
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(report).observe(document.body);
  }
  window.addEventListener("load", report);
  report();
})();
</script>
</body>
</html>`;
}
