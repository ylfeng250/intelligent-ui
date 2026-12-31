import { scanAppBlockSecurity } from "../compiler/compile.ts";
import type { AppData, UIOp, UrlPolicy } from "../shared/types.ts";

type NodeRec = {
  id: number;
  type: string;
  el: HTMLElement;
  props: Record<string, unknown>;
  mounted?: boolean;
  childrenSlot?: HTMLElement;
  cleanups?: Array<() => void>;
  modalOpen?: boolean;
  prevFocus?: HTMLElement | null;
  modalKeyCleanup?: () => void;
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
  /** Media & link URL egress policy (defaults to `"strict-bindings"` preventing secret exfiltration) */
  urlPolicy?: UrlPolicy;
  /**
   * Optional dedicated sandbox HTML URL for `<AppBlock>` (e.g. `"/iui-sandbox.html"`).
   * Unlike `srcdoc`, an HTTP sandbox route does not inherit a restrictive parent `script-src 'self'` CSP.
   */
  appBlockSandboxUrl?: string;
  /** Custom synchronous confirmation handler for `<button confirm="...">` */
  onConfirm?: (message: string) => boolean;
  /** Render the surface in read-only mode (disables all interactive controls while preserving values) */
  readOnly?: boolean;
};

type PendingAppBlock = {
  iframe: HTMLIFrameElement;
  html: string;
  themeVars: Record<string, string>;
  fallbackTimer: ReturnType<typeof setTimeout> | null;
};

const INTERACTIVE_NODE_TYPES = new Set([
  "form",
  "button",
  "input",
  "select",
  "slider",
  "checkbox",
  "switch",
  "datetime",
  "choices",
  "tabs",
]);

export class NativeRenderer {
  private nodes = new Map<number, NodeRec>();
  private root: HTMLElement;
  private appData: AppData | null = null;
  private trustedBindingUrls = new Set<string>();
  private customRenderers: Record<string, CustomComponentRenderer>;
  private urlPolicy: UrlPolicy;
  private appBlockSandboxUrl?: string;
  private onConfirm?: (message: string) => boolean;
  private readOnly = false;
  private showingFallback = false;
  private appBlockFrames = new Map<string, HTMLIFrameElement>();
  private pendingAppBlocks = new Map<string, PendingAppBlock>();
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
    this.urlPolicy = options.urlPolicy ?? {};
    this.appBlockSandboxUrl = options.appBlockSandboxUrl ?? resolveDefaultSandboxAssetUrl();
    this.onConfirm = options.onConfirm;
    this.readOnly = Boolean(options.readOnly);
    this.syncRootReadOnly();

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      this.messageHandler = (event: MessageEvent) => {
        const data = event.data as
          | { __appBlockId?: string; height?: number; __appBlockReady?: string }
          | null;
        if (!data || typeof data !== "object") return;

        if (typeof data.__appBlockReady === "string") {
          const id = data.__appBlockReady;
          const pending = this.pendingAppBlocks.get(id);
          if (pending && event.source === pending.iframe.contentWindow) {
            if (pending.fallbackTimer != null) clearTimeout(pending.fallbackTimer);
            this.pendingAppBlocks.delete(id);
            pending.iframe.contentWindow?.postMessage(
              {
                __iuiMountAppBlock: id,
                html: pending.html,
                themeVars: pending.themeVars,
              },
              "*",
            );
          }
          return;
        }

        if (typeof data.__appBlockId === "string" && typeof data.height === "number") {
          const iframe = this.appBlockFrames.get(data.__appBlockId);
          if (iframe && event.source === iframe.contentWindow) {
            iframe.style.height = `${Math.max(120, Math.min(720, Math.ceil(data.height)))}px`;
          }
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
    this.clearPendingAppBlocks();
    this.appBlockFrames.clear();
    this.reset();
  }

  private clearPendingAppBlocks() {
    for (const p of this.pendingAppBlocks.values()) {
      if (p.fallbackTimer != null) clearTimeout(p.fallbackTimer);
    }
    this.pendingAppBlocks.clear();
  }

  renderFallbackMarkdown(markdown: string) {
    this.unmountAll();
    this.clearPendingAppBlocks();
    this.appBlockFrames.clear();
    this.root.replaceChildren();
    this.showingFallback = true;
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

  isShowingFallback(): boolean {
    return this.showingFallback;
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  setReadOnly(readOnly: boolean) {
    const next = Boolean(readOnly);
    if (this.readOnly === next) return;
    this.readOnly = next;
    this.syncRootReadOnly();
    for (const rec of this.nodes.values()) {
      if (INTERACTIVE_NODE_TYPES.has(rec.type)) {
        this.paint(rec);
      }
    }
  }

  private syncRootReadOnly() {
    this.root.classList?.toggle("dil-readonly", this.readOnly);
    if (this.readOnly) this.root.setAttribute?.("aria-disabled", "true");
    else this.root.removeAttribute?.("aria-disabled");
  }

  private isControlDisabled(rec: NodeRec): boolean {
    return Boolean(rec.props.disabled) || this.readOnly;
  }

  setAppData(appData: AppData) {
    this.appData = appData;
    this.trustedBindingUrls.clear();
    collectUrlStrings(appData.opGenui?.modelDataBindings, this.trustedBindingUrls);
    collectUrlStrings(appData.opGenui?.componentResults, this.trustedBindingUrls);

    for (const rec of this.nodes.values()) {
      if (rec.type === "AsyncImage") this.paintAsyncImage(rec);
      else if (rec.type === "image") this.paintImage(rec);
      else if (rec.type === "video") this.paintVideo(rec);
      else if (rec.type === "audio") this.paintAudio(rec);
      else if (this.customRenderers[rec.type] && rec.mounted) this.paintCustom(rec);
    }
  }

  reset() {
    this.unmountAll();
    this.clearPendingAppBlocks();
    this.showingFallback = false;
    this.root.replaceChildren();
  }

  apply(ops: UIOp[]) {
    if (ops.length > 0 && this.showingFallback) {
      this.showingFallback = false;
      this.root.replaceChildren();
    }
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

  isAllowedUrl(rawUrl: string, kind: "media" | "link"): boolean {
    const trimmed = rawUrl.trim();
    if (!trimmed) return false;
    if (this.urlPolicy.validateUrl) {
      return this.urlPolicy.validateUrl(trimmed, kind);
    }
    // Block script/executable schemes unconditionally
    if (/^(?:javascript|vbscript|file):/i.test(trimmed)) return false;

    if (kind === "link") {
      if (trimmed.startsWith("#") || (trimmed.startsWith("/") && !trimmed.startsWith("//"))) {
        return true;
      }
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !trimmed.startsWith("//")) {
        return true;
      }
      try {
        const base = typeof location !== "undefined" && location.href ? location.href : "https://localhost/";
        const parsed = new URL(trimmed, base);
        const allowedSchemes = this.urlPolicy.allowedLinkSchemes ?? ["https:", "http:", "mailto:"];
        return allowedSchemes.includes(parsed.protocol);
      } catch {
        return false;
      }
    }

    // `kind === "media"`
    if (/^data:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml)[;,]/i.test(trimmed)) {
      return true;
    }
    if (trimmed.startsWith("blob:")) {
      return true;
    }
    // Relative same-origin asset paths (`/mock/...`, `./img.png`, `assets/x.png`)
    if (!trimmed.startsWith("//") && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
      return true;
    }
    // Verbatim URL from authoritative server bindings or AsyncImage componentResults
    if (this.trustedBindingUrls.has(trimmed)) {
      return true;
    }
    try {
      const currentOrigin =
        typeof location !== "undefined" && location.origin && location.origin !== "null"
          ? location.origin
          : null;
      const parsed = new URL(trimmed, currentOrigin ?? "https://localhost");
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
      if (currentOrigin && parsed.origin === currentOrigin) {
        return true;
      }
      const policy = this.urlPolicy.allowedMediaOrigins ?? "strict-bindings";
      if (policy === "*") return true;
      if (Array.isArray(policy)) {
        return policy.includes(parsed.origin);
      }
      return false;
    } catch {
      return false;
    }
  }

  private confirmAction(message: string): boolean {
    if (this.onConfirm) return this.onConfirm(message);
    if (typeof window !== "undefined" && typeof window.confirm === "function") {
      return window.confirm(message);
    }
    return true;
  }

  private syncButtons() {
    for (const rec of this.nodes.values()) {
      if (rec.type !== "button") continue;
      const btn = rec.el.querySelector<HTMLButtonElement>(":scope > button");
      if (btn) {
        const labelSpan = btn.querySelector<HTMLElement>(".dil-btn-label");
        if (labelSpan) labelSpan.textContent = textOf(rec.el);
        else btn.textContent = textOf(rec.el);
      }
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
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      const titleId = `dil-modal-title-${id}`;
      dialog.setAttribute("aria-labelledby", titleId);
      const head = document.createElement("div");
      head.className = "dil-modal-head";
      const titleEl = document.createElement("strong");
      titleEl.id = titleId;
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "dil-modal-close";
      closeBtn.setAttribute("aria-label", "关闭弹窗");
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
    if (type === "form") {
      (el as HTMLFormElement).noValidate = false;
      const fieldset = document.createElement("fieldset");
      fieldset.className = "dil-form-fieldset";
      fieldset.disabled = this.readOnly;
      el.append(fieldset);
      this.bindFormOnce(el, id);
    }
    if (type !== "fragment" && type !== "modal") el.classList.add("dil-enter");
    const rec: NodeRec = { id, type, el, props: {} };
    this.nodes.set(id, rec);
    return rec;
  }

  private bindFormOnce(el: HTMLElement, id: number) {
    if (typeof el.addEventListener !== "function") return;
    el.addEventListener("submit", (event) => {
      event.preventDefault();
      const rec = this.nodes.get(id);
      if (!rec || rec.props.disabled || this.readOnly) return;
      const formEl = el as HTMLFormElement;
      if (typeof formEl.reportValidity === "function" && !formEl.reportValidity()) {
        return;
      }
      // Also validate required `<choices>` custom controls inside the form
      const invalidChoices = el.querySelector<HTMLElement>('.dil-choices-wrap[data-invalid-required="true"]');
      if (invalidChoices) {
        invalidChoices.querySelector<HTMLButtonElement>("button")?.focus();
        return;
      }
      this.emit(rec.props.onSubmit, []);
    });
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
    } else if (parentRec?.type === "form") {
      parentEl = parentRec.el.querySelector<HTMLElement>(".dil-form-fieldset") ?? parentRec.el;
    }
    if (!parentEl) return;
    const current = parentEl.children[index];
    if (current !== rec.el) {
      const active =
        typeof document !== "undefined" &&
        document.activeElement &&
        rec.el.contains(document.activeElement)
          ? (document.activeElement as HTMLElement)
          : null;
      const selStart =
        active && "selectionStart" in active ? (active as HTMLInputElement).selectionStart : null;
      const selEnd =
        active && "selectionEnd" in active ? (active as HTMLInputElement).selectionEnd : null;

      parentEl.insertBefore(rec.el, current ?? null);

      if (active && typeof document !== "undefined" && document.activeElement !== active) {
        active.focus?.({ preventScroll: true });
        if (selStart != null && selEnd != null && "setSelectionRange" in active) {
          try {
            (active as HTMLInputElement).setSelectionRange(selStart, selEnd);
          } catch {
            // ignore input types that don't support selection range
          }
        }
      }
    }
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
    if (rec.modalKeyCleanup) {
      rec.modalKeyCleanup();
      rec.modalKeyCleanup = undefined;
    }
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
    if (type === "list") {
      if (props.ordered) el.dataset.ordered = "true";
      else delete el.dataset.ordered;
    }
    if (type === "link") this.paintLink(rec);
    if (type === "codeblock") this.paintCodeBlock(rec);
    if (type === "form") {
      const isDisabled = this.isControlDisabled(rec);
      el.classList.toggle("is-disabled", isDisabled);
      if (isDisabled) el.setAttribute("aria-disabled", "true");
      else el.removeAttribute("aria-disabled");
      const fieldset = el.querySelector<HTMLFieldSetElement>(".dil-form-fieldset");
      if (fieldset) fieldset.disabled = isDisabled;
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
      el.setAttribute("aria-hidden", "true");
    }
  }

  private paintLink(rec: NodeRec) {
    const a = rec.el as HTMLAnchorElement;
    const rawHref = String(rec.props.href ?? "");
    if (this.isAllowedUrl(rawHref, "link")) {
      a.href = rawHref;
      if (/^https?:\/\//i.test(rawHref)) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      } else {
        a.removeAttribute("target");
        a.removeAttribute("rel");
      }
    } else {
      a.removeAttribute("href");
    }
    if (rec.props.title) a.title = String(rec.props.title);
    else a.removeAttribute("title");
  }

  private paintCodeBlock(rec: NodeRec) {
    const lang = String(rec.props.lang ?? "").trim();
    const codeText = String(rec.props.code ?? "");
    const sig = `${lang}:${codeText}`;
    if (rec.el.dataset.codeSig === sig) return;
    rec.el.dataset.codeSig = sig;
    rec.el.replaceChildren();
    if (lang) {
      const head = document.createElement("div");
      head.className = "dil-codeblock-head";
      head.textContent = lang;
      rec.el.append(head);
    }
    const codeEl = document.createElement("code");
    if (lang) codeEl.dataset.lang = lang;
    codeEl.textContent = codeText;
    rec.el.append(codeEl);
  }

  private syncFieldFeedback(
    containerEl: HTMLElement,
    controlEl: HTMLElement | null,
    rec: NodeRec,
  ) {
    const errText = rec.props.error ? String(rec.props.error) : "";
    const helpText = rec.props.helperText ? String(rec.props.helperText) : "";
    let msgEl = containerEl.querySelector<HTMLElement>(":scope > .dil-field-msg");
    if (!errText && !helpText) {
      if (msgEl) msgEl.hidden = true;
      if (controlEl) {
        controlEl.removeAttribute("aria-invalid");
        controlEl.removeAttribute("aria-describedby");
      }
      return;
    }
    if (!msgEl) {
      msgEl = document.createElement("span");
      msgEl.className = "dil-field-msg";
      msgEl.id = `dil-msg-${rec.id}`;
      containerEl.append(msgEl);
    }
    msgEl.hidden = false;
    msgEl.dataset.tone = errText ? "error" : "helper";
    msgEl.textContent = errText || helpText;
    if (errText) msgEl.setAttribute("role", "alert");
    else msgEl.removeAttribute("role");
    if (controlEl) {
      controlEl.setAttribute("aria-describedby", msgEl.id);
      if (errText) controlEl.setAttribute("aria-invalid", "true");
      else controlEl.removeAttribute("aria-invalid");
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
        if (input!.disabled || this.readOnly || isInsideDisabledFieldset(input!)) return;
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
    input.disabled = this.isControlDisabled(rec);
    if (typeof document === "undefined" || document.activeElement !== input) {
      input.value = String(rec.props.value ?? 0);
    }
    value.textContent = input.value;
    this.syncFieldFeedback(rec.el, input, rec);
  }

  private paintButton(rec: NodeRec) {
    let btn = rec.el.querySelector<HTMLButtonElement>(":scope > button");
    if (!btn) {
      btn = document.createElement("button");
      btn.className = "dil-btn";
      btn.dataset.testid = "dil-button";
      const spinner = document.createElement("span");
      spinner.className = "dil-btn-spinner";
      spinner.hidden = true;
      spinner.setAttribute("aria-hidden", "true");
      const labelSpan = document.createElement("span");
      labelSpan.className = "dil-btn-label";
      btn.append(spinner, labelSpan);
      rec.el.append(btn);
      btn.addEventListener("click", (event) => {
        if (btn!.disabled || this.readOnly || isInsideDisabledFieldset(btn!)) {
          event.preventDefault();
          return;
        }
        const confirmMsg = rec.props.confirm ? String(rec.props.confirm) : "";
        if (confirmMsg && !this.confirmAction(confirmMsg)) {
          event.preventDefault();
          return;
        }
        const isSubmit = Boolean(rec.props.submit);
        const enclosingForm = isSubmit ? btn!.closest("form") : null;
        if (rec.props.onClick) {
          this.emit(rec.props.onClick, []);
        }
        if (isSubmit && enclosingForm) {
          event.preventDefault();
          if (typeof enclosingForm.requestSubmit === "function") {
            enclosingForm.requestSubmit();
          } else {
            enclosingForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
          }
          return;
        }
        event.preventDefault();
      });
    }
    const isLoading = Boolean(rec.props.loading);
    const isDisabled = this.isControlDisabled(rec) || isLoading;
    btn.type = rec.props.submit ? "submit" : "button";
    btn.disabled = isDisabled;
    btn.dataset.tone = String(rec.props.tone ?? "default");
    btn.dataset.loading = isLoading ? "true" : "false";
    const spinner = btn.querySelector<HTMLElement>(".dil-btn-spinner");
    if (spinner) spinner.hidden = !isLoading;
    if (isLoading) btn.setAttribute("aria-busy", "true");
    else btn.removeAttribute("aria-busy");
    if (rec.props.ariaLabel) btn.setAttribute("aria-label", String(rec.props.ariaLabel));
    else btn.removeAttribute("aria-label");

    rec.el.classList.toggle("is-block", Boolean(rec.props.block));
    queueMicrotask(() => {
      const labelSpan = btn!.querySelector<HTMLElement>(".dil-btn-label");
      if (labelSpan) labelSpan.textContent = textOf(rec.el);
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
      if (rec.type === "switch") input.setAttribute("role", "switch");
      span = document.createElement("span");
      input.addEventListener("change", () => {
        if (input!.disabled || this.readOnly || isInsideDisabledFieldset(input!)) return;
        if (rec.type === "switch") {
          input!.setAttribute("aria-checked", input!.checked ? "true" : "false");
        }
        this.emit(rec.props.onChange, [input!.checked]);
      });
      label.append(input, span);
      rec.el.append(label);
    }
    const checked = Boolean(rec.props.checked);
    input.checked = checked;
    input.disabled = this.isControlDisabled(rec);
    input.required = Boolean(rec.props.required);
    if (rec.type === "switch") {
      input.setAttribute("aria-checked", checked ? "true" : "false");
    }
    span.textContent = String(rec.props.label ?? "");
    this.syncFieldFeedback(rec.el, input, rec);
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
        btn.setAttribute("role", "tab");
        btn.dataset.tabId = item.id;
        btn.textContent = item.label;
        btn.addEventListener("click", () => {
          if (btn.disabled || this.readOnly || isInsideDisabledFieldset(btn)) return;
          this.emit(rec.props.onChange, [item.id]);
        });
        bar.append(btn);
      }
      // WAI-ARIA Left/Right/Home/End keyboard navigation across tabs
      bar.addEventListener("keydown", (ev) => {
        if (this.readOnly || isInsideDisabledFieldset(bar!)) return;
        const tabs = Array.from(bar!.querySelectorAll<HTMLButtonElement>(".dil-tab"));
        if (!tabs.length) return;
        const idx = tabs.indexOf(ev.target as HTMLButtonElement);
        if (idx < 0) return;
        let nextIdx = -1;
        if (ev.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
        else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (ev.key === "Home") nextIdx = 0;
        else if (ev.key === "End") nextIdx = tabs.length - 1;
        if (nextIdx >= 0) {
          ev.preventDefault();
          const target = tabs[nextIdx];
          target.focus();
          if (target.dataset.tabId) this.emit(rec.props.onChange, [target.dataset.tabId]);
        }
      });
      rec.el.append(bar);
    }
    if (rec.props.ariaLabel) bar.setAttribute("aria-label", String(rec.props.ariaLabel));
    const tabsDisabled = this.readOnly;
    bar.querySelectorAll<HTMLButtonElement>(".dil-tab").forEach((btn) => {
      const isActive = btn.dataset.tabId === active;
      btn.disabled = tabsDisabled;
      btn.dataset.active = isActive ? "true" : "false";
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
      btn.tabIndex = !tabsDisabled && isActive ? 0 : -1;
    });
  }

  private paintModal(rec: NodeRec) {
    const open = Boolean(rec.props.open);
    const wasOpen = Boolean(rec.modalOpen);
    rec.modalOpen = open;
    rec.el.hidden = !open;

    const dialog = rec.el.querySelector<HTMLElement>(".dil-modal-dialog");
    const titleEl = rec.el.querySelector<HTMLElement>(".dil-modal-head strong");
    if (titleEl) titleEl.textContent = String(rec.props.title ?? "详情");
    if (dialog && rec.props.ariaLabel) {
      dialog.setAttribute("aria-label", String(rec.props.ariaLabel));
    }

    if (!rec.el.dataset.boundModal) {
      rec.el.dataset.boundModal = "1";
      rec.el.addEventListener("click", (event) => {
        if (event.target === rec.el) this.emit(rec.props.onClose, []);
      });
      const closeBtn = rec.el.querySelector<HTMLButtonElement>(".dil-modal-close");
      closeBtn?.addEventListener("click", () => this.emit(rec.props.onClose, []));
    }

    if (open && !wasOpen && typeof document !== "undefined") {
      rec.prevFocus = document.activeElement as HTMLElement | null;
      const onKeyDown = (ev: KeyboardEvent) => {
        if (!rec.modalOpen) return;
        if (ev.key === "Escape") {
          ev.preventDefault();
          this.emit(rec.props.onClose, []);
          return;
        }
        if (ev.key === "Tab" && dialog) {
          const focusables = Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
            ),
          );
          if (!focusables.length) return;
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (ev.shiftKey && document.activeElement === first) {
            ev.preventDefault();
            last.focus();
          } else if (!ev.shiftKey && document.activeElement === last) {
            ev.preventDefault();
            first.focus();
          }
        }
      };
      document.addEventListener("keydown", onKeyDown);
      rec.modalKeyCleanup = () => document.removeEventListener("keydown", onKeyDown);
      queueMicrotask(() => {
        const closeBtn = rec.el.querySelector<HTMLButtonElement>(".dil-modal-close");
        closeBtn?.focus?.();
      });
    } else if (!open && wasOpen) {
      rec.modalKeyCleanup?.();
      rec.modalKeyCleanup = undefined;
      rec.prevFocus?.focus?.();
      rec.prevFocus = null;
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
        if (control!.disabled || this.readOnly || isInsideDisabledFieldset(control!)) return;
        const activeType = String(rec.props.type ?? "text");
        const val =
          activeType === "number"
            ? control!.value === ""
              ? ""
              : Number(control!.value)
            : control!.value;
        this.emit(rec.props.onChange, [val]);
      });
      field.append(labelEl, control);
      rec.el.append(field);
    }
    const labelEl = field!.querySelector<HTMLElement>(".dil-field-label")!;
    const labelText = rec.props.label ? String(rec.props.label) : "";
    const reqSuffix = rec.props.required && labelText ? " *" : "";
    labelEl.textContent = `${labelText}${reqSuffix}`;
    labelEl.hidden = !labelText;
    if (!isTextarea) (control as HTMLInputElement).type = kind;
    control!.disabled = this.isControlDisabled(rec);
    control!.required = Boolean(rec.props.required);
    if (rec.props.minLength != null) control!.minLength = Number(rec.props.minLength);
    if (rec.props.maxLength != null) control!.maxLength = Number(rec.props.maxLength);
    if (!isTextarea) {
      const inp = control as HTMLInputElement;
      if (rec.props.pattern) inp.pattern = String(rec.props.pattern);
      else inp.removeAttribute("pattern");
      if (rec.props.min != null) inp.min = String(rec.props.min);
      else inp.removeAttribute("min");
      if (rec.props.max != null) inp.max = String(rec.props.max);
      else inp.removeAttribute("max");
    }
    if (typeof document === "undefined" || document.activeElement !== control) {
      control!.value = String(rec.props.value ?? "");
    }
    control!.placeholder = String(rec.props.placeholder ?? "");
    this.syncFieldFeedback(field!, control!, rec);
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
      input.addEventListener("change", () => {
        if (input!.disabled || this.readOnly || isInsideDisabledFieldset(input!)) return;
        this.emit(rec.props.onChange, [input!.value]);
      });
      field.append(labelEl, input);
      rec.el.append(field);
    }
    const mode = String(rec.props.mode ?? "date");
    input.type = mode === "datetime" ? "datetime-local" : mode === "time" ? "time" : "date";
    input.disabled = this.isControlDisabled(rec);
    input.required = Boolean(rec.props.required);
    const labelEl = field.querySelector<HTMLElement>(".dil-field-label")!;
    const labelText = rec.props.label ? String(rec.props.label) : "";
    labelEl.textContent = labelText + (rec.props.required && labelText ? " *" : "");
    labelEl.hidden = !labelText;
    if (rec.props.min) input.min = String(rec.props.min);
    if (rec.props.max) input.max = String(rec.props.max);
    if (typeof document === "undefined" || document.activeElement !== input) {
      input.value = String(rec.props.value ?? "");
    }
    this.syncFieldFeedback(field, input, rec);
  }

  private paintChoices(rec: NodeRec) {
    const multiple = Boolean(rec.props.multiple);
    const disabled = this.isControlDisabled(rec);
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
        ? Array.isArray(rec.props.value)
          ? rec.props.value.map(String)
          : []
        : rec.props.value != null && String(rec.props.value) !== ""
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
      labelEl.id = `dil-choices-lbl-${rec.id}`;
      const list = document.createElement("div");
      list.className = "dil-choices-list";
      list.setAttribute("role", multiple ? "group" : "radiogroup");
      list.setAttribute("aria-labelledby", labelEl.id);
      for (const opt of options) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dil-choice-chip";
        btn.setAttribute("role", multiple ? "checkbox" : "radio");
        btn.dataset.value = opt.value;
        btn.textContent = opt.label;
        btn.addEventListener("click", () => {
          if (btn.disabled || this.readOnly || isInsideDisabledFieldset(btn)) return;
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
    labelEl.textContent = labelText + (rec.props.required && labelText ? " *" : "");
    labelEl.hidden = !labelText;
    wrap.dataset.invalidRequired =
      rec.props.required && selectedSet.size === 0 ? "true" : "false";
    wrap.querySelectorAll<HTMLButtonElement>(".dil-choice-chip").forEach((btn) => {
      const isSelected = selectedSet.has(btn.dataset.value ?? "");
      btn.disabled = disabled;
      btn.dataset.selected = isSelected ? "true" : "false";
      btn.setAttribute("aria-checked", isSelected ? "true" : "false");
    });
    this.syncFieldFeedback(wrap, wrap.querySelector<HTMLElement>(".dil-choices-list"), rec);
  }

  private paintVideo(rec: NodeRec) {
    const rawSrc = String(rec.props.src ?? "");
    const src = rawSrc && this.isAllowedUrl(rawSrc, "media") ? rawSrc : "";
    const rawPoster = String(rec.props.poster ?? "");
    const poster = rawPoster && this.isAllowedUrl(rawPoster, "media") ? rawPoster : "";
    const caption = String(rec.props.caption ?? "");
    const sig = `${src}|${poster}|${caption}|${Boolean(rawSrc && !src)}`;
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
      ph.textContent = rawSrc && !src ? "外部视频已按 URL 安全策略拦截" : caption || "视频内容占位";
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
    const rawSrc = String(rec.props.src ?? "");
    const src = rawSrc && this.isAllowedUrl(rawSrc, "media") ? rawSrc : "";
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
    link.href = url && /^https?:\/\//i.test(url) && this.isAllowedUrl(url, "link") ? url : "#";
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
      select.addEventListener("change", () => {
        if (select!.disabled || this.readOnly || isInsideDisabledFieldset(select!)) return;
        this.emit(rec.props.onChange, [select!.value]);
      });
      field.append(labelEl, select);
      rec.el.append(field);
    }
    select.disabled = this.isControlDisabled(rec);
    select.required = Boolean(rec.props.required);
    const labelEl = field.querySelector<HTMLElement>(".dil-field-label")!;
    const labelText = rec.props.label ? String(rec.props.label) : "";
    labelEl.textContent = labelText + (rec.props.required && labelText ? " *" : "");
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
    this.syncFieldFeedback(field, select, rec);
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
        th.scope = "col";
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
    const nextSrc = String(rec.props.src ?? "");
    const alt = String(rec.props.alt ?? "");
    if (!nextSrc || !this.isAllowedUrl(nextSrc, "media")) {
      let ph = rec.el.querySelector<HTMLElement>(".dil-media-blocked");
      if (!ph) {
        rec.el.replaceChildren();
        ph = document.createElement("div");
        ph.className = "dil-media-blocked";
        rec.el.append(ph);
      }
      ph.textContent = alt || (nextSrc ? "外部图片已按安全策略拦截" : "图片占位");
      return;
    }
    let img = rec.el.querySelector<HTMLImageElement>("img");
    if (!img) {
      rec.el.replaceChildren();
      img = document.createElement("img");
      img.referrerPolicy = "no-referrer";
      rec.el.append(img);
    }
    if (img.getAttribute("src") !== nextSrc) img.src = nextSrc;
    img.alt = alt;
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
        row.append(
          document.createElement("span"),
          document.createElement("i"),
          document.createElement("b"),
        );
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
    const max = Math.max(1, Number(rec.props.max ?? 100));
    const value = Number(rec.props.value ?? 0);
    rec.el.setAttribute("role", "progressbar");
    rec.el.setAttribute("aria-valuemin", "0");
    rec.el.setAttribute("aria-valuemax", String(max));
    rec.el.setAttribute("aria-valuenow", String(value));
    if (rec.props.label) rec.el.setAttribute("aria-label", String(rec.props.label));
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
    if (rec.props.aspectRatio) {
      frame.style.aspectRatio = normalizeAspect(String(rec.props.aspectRatio));
    } else {
      frame.style.removeProperty("aspect-ratio");
    }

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
    if (img && this.isAllowedUrl(img.content_url, "media")) {
      if (frame.dataset.loadedUrl === img.content_url) return;
      frame.dataset.state = "loaded";
      frame.dataset.loadedUrl = img.content_url;
      frame.classList.remove("is-loading");
      frame.replaceChildren();
      const image = document.createElement("img");
      image.referrerPolicy = "no-referrer";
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
    const rawHtml = String(rec.props.html ?? "");
    const height = Number(rec.props.height ?? 260);
    const sig = `${status}:${title}:${rawHtml}`;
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

    if (status === "streaming" || !rawHtml) {
      const loading = document.createElement("div");
      loading.className = "dil-appblock-loading";
      loading.textContent = "正在流式接收自包含交互代码，标签闭合后将在隔离 iframe 中启动...";
      card.append(loading);
      rec.el.append(card);
      return;
    }

    // Block navigation & network egress inside AppBlock (`location.href=...`, `window.open`, `fetch`, etc.)
    const securityViolation = scanAppBlockSecurity(rawHtml);
    if (securityViolation) {
      const blocked = document.createElement("div");
      blocked.className = "dil-appblock-loading";
      blocked.textContent = `AppBlock 安全策略已拦截外联/跳转脚本（${securityViolation}）`;
      card.append(blocked);
      rec.el.append(card);
      return;
    }

    const safeHtml = sanitizeAppBlockMarkup(rawHtml);
    const themeVars = readHostVizTokens(this.root);
    const blockId = `ab_${rec.id}_${Math.random().toString(36).slice(2, 8)}`;

    const iframe = document.createElement("iframe");
    iframe.className = "dil-appblock-frame";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.style.height = `${Math.max(120, Math.min(720, height))}px`;
    iframe.title = title;
    this.appBlockFrames.set(blockId, iframe);

    // Prefer HTTP sandbox route (`appblock-sandbox.html` / `/iui-sandbox.html`) so `<AppBlock>` works
    // even when the parent page enforces strict `script-src 'self'` (which `srcdoc` would inherit!).
    // Automatically falls back to `srcdoc` within 350ms if the host app doesn't serve the sandbox asset.
    const sandboxBase = this.appBlockSandboxUrl;
    if (sandboxBase && /^https?:\/\/|^\//i.test(sandboxBase)) {
      const sep = sandboxBase.includes("?") ? "&" : "?";
      const fallbackTimer = setTimeout(() => {
        if (!this.pendingAppBlocks.has(blockId)) return;
        this.pendingAppBlocks.delete(blockId);
        iframe.removeAttribute("src");
        iframe.srcdoc = buildAppBlockSrcdoc(blockId, safeHtml, themeVars);
      }, 350);
      this.pendingAppBlocks.set(blockId, {
        iframe,
        html: safeHtml,
        themeVars,
        fallbackTimer,
      });
      iframe.src = `${sandboxBase}${sep}id=${encodeURIComponent(blockId)}`;
    } else {
      iframe.srcdoc = buildAppBlockSrcdoc(blockId, safeHtml, themeVars);
    }

    card.append(iframe);
    rec.el.append(card);
  }

  private emit(handler: unknown, args: unknown[]) {
    if (this.readOnly) return;
    if (handler && typeof handler === "object" && "__fn" in (handler as { __fn: number })) {
      this.onEvent((handler as { __fn: number }).__fn, args);
    }
  }
}

function isInsideDisabledFieldset(el: Element): boolean {
  let cur: Element | null = el.parentElement;
  while (cur) {
    if (cur.tagName === "FIELDSET" && (cur as HTMLFieldSetElement).disabled) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function resolveDefaultSandboxAssetUrl(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const assetUrl = new URL("./appblock-sandbox.html", import.meta.url);
    if (assetUrl.protocol === "http:" || assetUrl.protocol === "https:") {
      // Only use if same-origin so `frame-src 'self'` always allows it
      if (!location.origin || location.origin === "null" || assetUrl.origin === location.origin) {
        return assetUrl.href;
      }
    }
  } catch {
    // fall back to `/iui-sandbox.html` or `srcdoc`
  }
  return "/iui-sandbox.html";
}

function collectUrlStrings(val: unknown, out: Set<string>, depth = 0) {
  if (depth > 8 || val == null) return;
  if (typeof val === "string") {
    const s = val.trim();
    if (/^(?:https?:\/\/|\/|data:image\/)/i.test(s)) out.add(s);
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) collectUrlStrings(item, out, depth + 1);
    return;
  }
  if (typeof val === "object") {
    for (const v of Object.values(val as Record<string, unknown>)) {
      collectUrlStrings(v, out, depth + 1);
    }
  }
}

function sanitizeAppBlockMarkup(rawHtml: string): string {
  return rawHtml
    .replace(/<\s*base\b[^>]*>/gi, "")
    .replace(/<\s*meta\b[^>]*http-equiv\s*=\s*["']?refresh[^>]*>/gi, "")
    .replace(/\b(?:src|href|action)\s*=\s*["']\s*(?:https?:|\/\/|javascript:)[^"']*["']/gi, 'data-blocked-url=""');
}

function readHostVizTokens(root: HTMLElement): Record<string, string> {
  const defaults: Record<string, string> = {
    "--viz-bg": "#ffffff",
    "--viz-panel": "#f8fafc",
    "--viz-text": "#0f172a",
    "--viz-muted": "#64748b",
    "--viz-border": "rgba(15, 23, 42, 0.12)",
    "--viz-accent": "#2563eb",
    "--viz-accent-soft": "#eff6ff",
  };
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
    return defaults;
  }
  try {
    const cs = window.getComputedStyle(root);
    const pick = (varName: string, fallback: string) => cs.getPropertyValue(varName).trim() || fallback;
    return {
      "--viz-bg": pick("--iui-surface", defaults["--viz-bg"]),
      "--viz-panel": pick("--iui-surface-soft", defaults["--viz-panel"]),
      "--viz-text": pick("--iui-ink", defaults["--viz-text"]),
      "--viz-muted": pick("--iui-muted", defaults["--viz-muted"]),
      "--viz-border": pick("--iui-border", defaults["--viz-border"]),
      "--viz-accent": pick("--iui-accent", defaults["--viz-accent"]),
      "--viz-accent-soft": pick("--iui-accent-soft", defaults["--viz-accent-soft"]),
    };
  } catch {
    return defaults;
  }
}

function tagFor(type: string): string {
  if (type === "title") return "h3";
  if (type === "button") return "div";
  if (type === "form") return "form";
  if (type === "list") return "ul";
  if (type === "item") return "li";
  if (type === "link") return "a";
  if (type === "codeblock") return "pre";
  if (type === "blockquote") return "blockquote";
  return "div";
}

function textOf(el: HTMLElement): string {
  return Array.from(el.childNodes)
    .filter((n) => {
      if (typeof HTMLButtonElement !== "undefined" && n instanceof HTMLButtonElement) return false;
      return (n as { tagName?: string }).tagName !== "BUTTON";
    })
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

function buildAppBlockSrcdoc(
  blockId: string,
  rawHtml: string,
  themeVars: Record<string, string>,
): string {
  const varsCss = Object.entries(themeVars)
    .map(([k, v]) => `    ${k}: ${v};`)
    .join("\n");
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none';" />
<style>
  :root {
${varsCss}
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
    background: var(--viz-bg);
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
  try { window.open = function(){ return null; }; } catch (e) {}
  document.addEventListener("click", function(ev){
    var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
    if (a) ev.preventDefault();
  }, true);
  document.addEventListener("submit", function(ev){ ev.preventDefault(); }, true);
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
