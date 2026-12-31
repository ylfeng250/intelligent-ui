import test from "node:test";
import assert from "node:assert/strict";
import { compileDil } from "../src/compiler/compile.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import { NativeRenderer } from "../src/renderer/renderer.ts";
import { buildModelMessages, buildSystemPrompt } from "../src/sdk/prompt.ts";
import { validateMdx } from "../src/sdk/validate.ts";
import type { ActionEnvelope, UIOp } from "../src/shared/types.ts";

// Minimal fake DOM supporting Element/FieldSet/Input/Button/Form/Event for Node renderer tests
class FakeEl {
  tagName: string;
  className = "";
  children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  style: Record<string, string> & { setProperty(k: string, v: string): void; removeProperty(k: string): void };
  listeners = new Map<string, Array<(ev: any) => void>>();
  textContent = "";
  disabled = false;
  checked = false;
  required = false;
  hidden = false;
  noValidate = false;
  value = "";
  placeholder = "";
  type = "";
  min = "";
  max = "";
  step = "";
  minLength = -1;
  maxLength = -1;
  rows = 0;
  tabIndex = 0;
  id = "";
  classList: {
    set: Set<string>;
    add(c: string): void;
    remove(c: string): void;
    toggle(c: string, force?: boolean): void;
    contains(c: string): boolean;
  };

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    const set = new Set<string>();
    this.classList = {
      set,
      add: (c: string) => { set.add(c); this.className = Array.from(set).join(" "); },
      remove: (c: string) => { set.delete(c); this.className = Array.from(set).join(" "); },
      toggle: (c: string, force?: boolean) => {
        const next = force === undefined ? !set.has(c) : Boolean(force);
        if (next) set.add(c);
        else set.delete(c);
        this.className = Array.from(set).join(" ");
      },
      contains: (c: string) => set.has(c),
    };
    const styleObj: Record<string, string> = {};
    this.style = Object.assign(styleObj, {
      setProperty(k: string, v: string) { styleObj[k] = v; },
      removeProperty(k: string) { delete styleObj[k]; },
    });
  }

  get childNodes() { return this.children; }

  setAttribute(k: string, v: string) {
    this.attrs.set(k, String(v));
    if (k === "id") this.id = String(v);
  }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  removeAttribute(k: string) { this.attrs.delete(k); }

  append(...nodes: FakeEl[]) {
    for (const n of nodes) {
      if (n.parentElement) {
        n.parentElement.children = n.parentElement.children.filter((c) => c !== n);
      }
      n.parentElement = this;
      this.children.push(n);
    }
  }
  insertBefore(node: FakeEl, ref: FakeEl | null) {
    if (node.parentElement) {
      node.parentElement.children = node.parentElement.children.filter((c) => c !== node);
    }
    node.parentElement = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, node);
    else this.children.push(node);
  }
  replaceChildren(...nodes: FakeEl[]) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }
  }
  contains(target: FakeEl | null): boolean {
    let cur = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  closest(selector: string): FakeEl | null {
    const tag = selector.toUpperCase();
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.tagName === tag) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  addEventListener(type: string, fn: (ev: any) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  dispatchEvent(ev: { type: string; preventDefault?: () => void }) {
    const eventObj = { preventDefault() {}, ...ev };
    for (const fn of this.listeners.get(ev.type) ?? []) {
      fn(eventObj);
    }
    return true;
  }
  requestSubmit() {
    this.dispatchEvent({ type: "submit" });
  }
  reportValidity() { return true; }

  private matchesSimple(sel: string): boolean {
    if (sel.startsWith(":scope > ")) {
      return this.matchesSimple(sel.slice(":scope > ".length));
    }
    if (sel.includes(" ")) {
      const parts = sel.split(/\s+/);
      return this.matchesSimple(parts[parts.length - 1]);
    }
    if (sel.startsWith(".")) {
      const cls = sel.slice(1);
      return this.className.split(/\s+/).includes(cls) || this.classList.contains(cls);
    }
    if (sel.includes("[type=")) {
      const m = sel.match(/^([a-z]+)\[type=([a-z]+)\]$/i);
      if (m) return this.tagName === m[1].toUpperCase() && this.type === m[2];
    }
    if (sel.includes(".")) {
      const [tag, cls] = sel.split(".");
      const tagOk = !tag || this.tagName === tag.toUpperCase();
      const clsOk = this.className.split(/\s+/).includes(cls) || this.classList.contains(cls);
      return tagOk && clsOk;
    }
    return this.tagName === sel.toUpperCase();
  }

  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = [];
    const directOnly = sel.startsWith(":scope > ");
    const walk = (node: FakeEl, depth: number) => {
      for (const child of node.children) {
        if (child.matchesSimple(sel)) out.push(child);
        if (!directOnly) walk(child, depth + 1);
      }
    };
    walk(this, 0);
    return out;
  }
  querySelector(sel: string): FakeEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
}

async function withFakeDom<T>(fn: () => T | Promise<T>): Promise<T> {
  const prevDoc = (globalThis as any).document;
  const prevBtn = (globalThis as any).HTMLButtonElement;
  (globalThis as any).HTMLButtonElement = class {};
  (globalThis as any).document = {
    createElement(tag: string) {
      return new FakeEl(tag);
    },
    activeElement: null,
  };
  try {
    const out = await fn();
    await Promise.resolve();
    return out;
  } finally {
    (globalThis as any).document = prevDoc;
    (globalThis as any).HTMLButtonElement = prevBtn;
  }
}

function collectNodesFromOps(ops: UIOp[]) {
  const nodes = new Map<number, { type: string; props: Record<string, unknown>; text?: string }>();
  for (const op of ops) {
    if (op.op === "CREATE") nodes.set(op.id, { type: op.type, props: {}, text: op.text });
    else if (op.op === "SET") {
      const n = nodes.get(op.id);
      if (n) n.props = op.props;
    } else if (op.op === "TEXT") {
      const n = nodes.get(op.id);
      if (n) n.text = op.text;
    } else if (op.op === "REMOVE") {
      nodes.delete(op.id);
    }
  }
  return nodes;
}

test("<form disabled> uses native <fieldset disabled> to truly lock descendants while preserving values", async () => {
  await withFakeDom(() => {
    const root = new FakeEl("div");
    const dispatched: Array<{ fnId: number; args: unknown[] }> = [];
    const renderer = new NativeRenderer(root as unknown as HTMLElement, (fnId, args) => {
      dispatched.push({ fnId, args });
    });

    const ops: UIOp[] = [
      { op: "CREATE", id: 1, type: "form" },
      { op: "SET", id: 1, props: { disabled: false, onSubmit: { __fn: 10 } } },
      { op: "PLACE", id: 1, parent: 0, index: 0 },
      { op: "CREATE", id: 2, type: "input" },
      { op: "SET", id: 2, props: { label: "姓名", value: "Alice", onChange: { __fn: 11 } } },
      { op: "PLACE", id: 2, parent: 1, index: 0 },
      { op: "CREATE", id: 3, type: "button" },
      { op: "SET", id: 3, props: { submit: true, onClick: { __fn: 12 } } },
      { op: "PLACE", id: 3, parent: 1, index: 1 },
    ];
    renderer.apply(ops);

    const formEl = root.querySelector("form")!;
    const fieldset = formEl.querySelector(".dil-form-fieldset")!;
    const inputEl = formEl.querySelector(".dil-input")!;
    const btnEl = formEl.querySelector(".dil-btn")!;

    assert.equal(fieldset.tagName, "FIELDSET");
    assert.equal(fieldset.disabled, false);
    assert.equal(inputEl.value, "Alice");

    // Editable when enabled
    inputEl.value = "Bob";
    inputEl.dispatchEvent({ type: "input" });
    assert.equal(dispatched.length, 1);
    assert.deepEqual(dispatched[0], { fnId: 11, args: ["Bob"] });

    // Lock the form: native fieldset becomes disabled, value stays intact, events blocked
    renderer.apply([{ op: "SET", id: 1, props: { disabled: true, onSubmit: { __fn: 10 } } }]);
    assert.equal(fieldset.disabled, true);
    assert.equal(formEl.getAttribute("aria-disabled"), "true");
    assert.equal(inputEl.value, "Bob");

    inputEl.value = "Hacker";
    inputEl.dispatchEvent({ type: "input" });
    btnEl.dispatchEvent({ type: "click" });
    formEl.dispatchEvent({ type: "submit" });
    assert.equal(dispatched.length, 1, "no events may fire inside a disabled form fieldset");
  });
});

test("<button once> locks on success, unlocks on validation/action failure, and persists across reload", () => {
  const source = [
    `const [email, setEmail] = useState("bad")`,
    `const check = GenUI.validate({ email }, { email: { required: true, email: true } })`,
    `<input value={email} onChange={setEmail}/>`,
    `<button once onClick={() => GenUI.approve({ email }, { validate: check })}>审批</button>`,
  ].join("\n");

  for (const mode of ["compile", "mdx"] as const) {
    const actions: Array<{ name: string; payload: unknown; envelope: ActionEnvelope }> = [];
    const allOps: UIOp[] = [];
    const rt = createRuntime({
      surfaceId: `once_${mode}`,
      onOps(ops) { allOps.push(...ops); },
      onAction(name, payload, envelope) { actions.push({ name, payload, envelope }); },
    });

    if (mode === "compile") {
      const compiled = compileDil(source, { format: "mdx" });
      assert.equal(rt.load(compiled.code, compiled.constants, compiled.appData), true);
    } else {
      assert.equal(rt.loadMdx(source), true);
    }

    const getBtn = () => {
      const nodes = collectNodesFromOps(allOps);
      return Array.from(nodes.values()).find((n) => n.type === "button")!;
    };
    const getInput = () => {
      const nodes = collectNodesFromOps(allOps);
      return Array.from(nodes.values()).find((n) => n.type === "input")!;
    };

    // 1. Validation fails -> action blocked AND button stays unlocked
    assert.equal(Boolean(getBtn().props.disabled), false);
    rt.dispatch((getBtn().props.onClick as { __fn: number }).__fn, []);
    assert.equal(actions.length, 0);
    assert.equal(Boolean(getBtn().props.disabled), false);

    // 2. Fix input and click -> button enters pending disabled+loading state immediately
    rt.dispatch((getInput().props.onChange as { __fn: number }).__fn, ["alice@example.com"]);
    rt.dispatch((getBtn().props.onClick as { __fn: number }).__fn, []);
    assert.equal(actions.length, 1);
    assert.equal(getBtn().props.disabled, true);
    assert.equal(getBtn().props.loading, true);

    // Second click while pending is hard-blocked at runtime
    rt.dispatch((getBtn().props.onClick as { __fn: number }).__fn, []);
    assert.equal(actions.length, 1);

    // 3. Host action fails -> button automatically unlocks so user can retry
    rt.resolveActionResult({
      actionId: actions[0].envelope.actionId,
      name: "approve",
      status: "error",
      error: "network error",
    });
    assert.equal(Boolean(getBtn().props.disabled), false);

    // 4. Retry succeeds -> button permanently locks
    rt.dispatch((getBtn().props.onClick as { __fn: number }).__fn, []);
    assert.equal(actions.length, 2);
    rt.resolveActionResult({
      actionId: actions[1].envelope.actionId,
      name: "approve",
      status: "ok",
      result: { ticket: "OK-1" },
    });
    assert.equal(getBtn().props.disabled, true);

    // Cannot fire again
    rt.dispatch((getBtn().props.onClick as { __fn: number }).__fn, []);
    assert.equal(actions.length, 2);

    // 5. Simulate page reload via persisted dirty state
    const persisted = rt.getDirtyState();
    const reloadOps: UIOp[] = [];
    const reloadActions: unknown[] = [];
    const rt2 = createRuntime({
      surfaceId: `once_${mode}`,
      onOps(ops) { reloadOps.push(...ops); },
      onAction(name, payload) { reloadActions.push({ name, payload }); },
    });
    rt2.restoreState(persisted);
    if (mode === "compile") {
      const compiled = compileDil(source, { format: "mdx" });
      rt2.load(compiled.code, compiled.constants, compiled.appData);
    } else {
      rt2.loadMdx(source);
    }
    const reloadedBtn = Array.from(collectNodesFromOps(reloadOps).values()).find(
      (n) => n.type === "button",
    )!;
    assert.equal(reloadedBtn.props.disabled, true, `${mode}: once button must stay disabled after reload`);
    rt2.dispatch((reloadedBtn.props.onClick as { __fn: number }).__fn, []);
    assert.equal(reloadActions.length, 0, `${mode}: reloaded once button cannot re-trigger action`);
  }
});

test("<form lockOnSubmit> preserves values, locks after success, unlocks on failure, and hides internal keys from LLM prompt", () => {
  const source = [
    `const [name, setName] = useState("")`,
    `const [email, setEmail] = useState("")`,
    `const check = GenUI.validate({ name, email }, { name: { required: true }, email: { required: true, email: true } })`,
    `<form lockOnSubmit onSubmit={() => GenUI.submitForm({ name, email }, { validate: check })}>`,
    `  <input label="姓名" value={name} onChange={setName}/>`,
    `  <input label="邮箱" value={email} onChange={setEmail}/>`,
    `  <button submit>提交</button>`,
    `</form>`,
  ].join("\n");

  const actions: Array<{ name: string; payload: unknown; envelope: ActionEnvelope }> = [];
  const allOps: UIOp[] = [];
  const rt = createRuntime({
    surfaceId: "form_lock_test",
    onOps(ops) { allOps.push(...ops); },
    onAction(name, payload, envelope) { actions.push({ name, payload, envelope }); },
  });

  const compiled = compileDil(source, { format: "mdx" });
  assert.equal(rt.load(compiled.code, compiled.constants, compiled.appData), true);

  const getForm = () =>
    Array.from(collectNodesFromOps(allOps).values()).find((n) => n.type === "form")!;
  const getInputs = () =>
    Array.from(collectNodesFromOps(allOps).values()).filter((n) => n.type === "input");

  // Fill invalid email and submit -> fails validation, form remains unlocked
  rt.dispatch((getInputs()[0].props.onChange as { __fn: number }).__fn, ["张三"]);
  rt.dispatch((getInputs()[1].props.onChange as { __fn: number }).__fn, ["not-an-email"]);
  rt.dispatch((getForm().props.onSubmit as { __fn: number }).__fn, []);
  assert.equal(actions.length, 0);
  assert.equal(Boolean(getForm().props.disabled), false);

  // Fix email and submit -> form locks immediately while pending
  rt.dispatch((getInputs()[1].props.onChange as { __fn: number }).__fn, ["zhangsan@example.com"]);
  rt.dispatch((getForm().props.onSubmit as { __fn: number }).__fn, []);
  assert.equal(actions.length, 1);
  assert.equal(getForm().props.disabled, true);
  assert.equal(getInputs()[0].props.value, "张三");
  assert.equal(getInputs()[1].props.value, "zhangsan@example.com");

  // Host resolves ok -> stays permanently locked with original values
  rt.resolveActionResult({
    actionId: actions[0].envelope.actionId,
    name: "submitForm",
    status: "ok",
  });
  assert.equal(getForm().props.disabled, true);
  assert.equal(getInputs()[0].props.value, "张三");
  assert.equal(getInputs()[1].props.value, "zhangsan@example.com");

  // Duplicate submit is blocked
  rt.dispatch((getForm().props.onSubmit as { __fn: number }).__fn, []);
  assert.equal(actions.length, 1);

  // Reload from persisted state keeps both values and locked form state
  const saved = rt.getDirtyState();
  const reloadOps: UIOp[] = [];
  const rt2 = createRuntime({
    surfaceId: "form_lock_test",
    onOps(ops) { reloadOps.push(...ops); },
    onAction() { throw new Error("should not resubmit after reload"); },
  });
  rt2.restoreState(saved);
  rt2.load(compiled.code, compiled.constants, compiled.appData);
  const reloadedNodes = Array.from(collectNodesFromOps(reloadOps).values());
  const reloadedForm = reloadedNodes.find((n) => n.type === "form")!;
  const reloadedInputs = reloadedNodes.filter((n) => n.type === "input");
  assert.equal(reloadedForm.props.disabled, true);
  assert.equal(reloadedInputs[0].props.value, "张三");
  assert.equal(reloadedInputs[1].props.value, "zhangsan@example.com");

  // buildModelMessages strips internal __iui_* bookkeeping keys while keeping clean user values
  const modelMsgs = buildModelMessages(
    [
      { id: "m1", role: "assistant", content: source, viewState: saved },
      { role: "user", content: "确认一下我提交的信息" },
    ],
    { m1: saved },
  );
  const lastUser = modelMsgs[modelMsgs.length - 1].content;
  assert.match(lastUser, /张三/);
  assert.match(lastUser, /zhangsan@example\.com/);
  assert.equal(lastUser.includes("__iui_locks"), false);
  assert.equal(lastUser.includes("__iui_actions"), false);
  assert.equal(lastUser.includes("__iui_idem"), false);
});

test("idempotencyKey blocks both pending and completed (ok) retries, allows retry after error, and persists GenUI.status across reload", () => {
  const source = [
    `<text>status=\${GenUI.status("pay")}</text>`,
    `<button onClick={() => GenUI.pay({ amount: 99 }, { idempotencyKey: "ord-100" })}>Pay 100</button>`,
    `<button onClick={() => GenUI.pay({ amount: 199 }, { idempotencyKey: "ord-200" })}>Pay 200</button>`,
  ].join("\n");

  const actions: Array<{ payload: unknown; envelope: ActionEnvelope }> = [];
  const allOps: UIOp[] = [];
  const rt = createRuntime({
    surfaceId: "idem_test",
    onOps(ops) { allOps.push(...ops); },
    onAction(_name, payload, envelope) { actions.push({ payload, envelope }); },
  });
  const compiled = compileDil(source, { format: "mdx" });
  rt.load(compiled.code, compiled.constants, compiled.appData);

  const getButtons = () =>
    Array.from(collectNodesFromOps(allOps).values()).filter((n) => n.type === "button");
  const getText = () =>
    Array.from(collectNodesFromOps(allOps).values())
      .filter((n) => n.type === "text" && n.text?.includes("status="))
      .map((n) => n.text)
      .join("");

  assert.equal(getText(), "status=idle");

  // 1. First click -> pending; second click with same key -> blocked
  rt.dispatch((getButtons()[0].props.onClick as { __fn: number }).__fn, []);
  rt.dispatch((getButtons()[0].props.onClick as { __fn: number }).__fn, []);
  assert.equal(actions.length, 1);

  // 2. Error -> retry with same idempotencyKey is allowed
  rt.resolveActionResult({
    actionId: actions[0].envelope.actionId,
    name: "pay",
    status: "error",
    error: "timeout",
  });
  rt.dispatch((getButtons()[0].props.onClick as { __fn: number }).__fn, []);
  assert.equal(actions.length, 2);

  // 3. Success -> same idempotencyKey is permanently blocked even after status becomes ok
  rt.resolveActionResult({
    actionId: actions[1].envelope.actionId,
    name: "pay",
    status: "ok",
    result: { receipt: "R-1" },
  });
  assert.equal(getText(), "status=ok");
  rt.dispatch((getButtons()[0].props.onClick as { __fn: number }).__fn, []);
  assert.equal(actions.length, 2);

  // 4. Different idempotencyKey IS allowed
  rt.dispatch((getButtons()[1].props.onClick as { __fn: number }).__fn, []);
  assert.equal(actions.length, 3);

  // 5. Reload restores GenUI.status("pay") === "ok" and still blocks ord-100
  const persisted = rt.getDirtyState();
  const reloadOps: UIOp[] = [];
  const reloadActions: unknown[] = [];
  const rt2 = createRuntime({
    surfaceId: "idem_test",
    onOps(ops) { reloadOps.push(...ops); },
    onAction(name, payload) { reloadActions.push({ name, payload }); },
  });
  rt2.restoreState(persisted);
  rt2.load(compiled.code, compiled.constants, compiled.appData);

  const reloadedText = Array.from(collectNodesFromOps(reloadOps).values())
    .filter((n) => n.type === "text" && n.text?.includes("status="))
    .map((n) => n.text)
    .join("");
  assert.equal(reloadedText, "status=ok");

  const reloadedBtns = Array.from(collectNodesFromOps(reloadOps).values()).filter(
    (n) => n.type === "button",
  );
  rt2.dispatch((reloadedBtns[0].props.onClick as { __fn: number }).__fn, []);
  assert.equal(reloadActions.length, 0, "persisted idempotencyKey ord-100 must remain blocked after reload");
});

test("NativeRenderer readOnly mode freezes all interactive controls dynamically while preserving values", async () => {
  await withFakeDom(() => {
    const root = new FakeEl("div");
    const dispatched: unknown[] = [];
    const renderer = new NativeRenderer(
      root as unknown as HTMLElement,
      (fnId, args) => dispatched.push({ fnId, args }),
      { readOnly: true },
    );

    renderer.apply([
      { op: "CREATE", id: 1, type: "form" },
      { op: "SET", id: 1, props: { onSubmit: { __fn: 1 } } },
      { op: "PLACE", id: 1, parent: 0, index: 0 },
      { op: "CREATE", id: 2, type: "input" },
      { op: "SET", id: 2, props: { value: "保留原值", onChange: { __fn: 2 } } },
      { op: "PLACE", id: 2, parent: 1, index: 0 },
      { op: "CREATE", id: 3, type: "button" },
      { op: "SET", id: 3, props: { onClick: { __fn: 3 } } },
      { op: "PLACE", id: 3, parent: 1, index: 1 },
      { op: "CREATE", id: 4, type: "switch" },
      { op: "SET", id: 4, props: { checked: true, disabled: true, onChange: { __fn: 4 } } },
      { op: "PLACE", id: 4, parent: 1, index: 2 },
    ]);

    assert.equal(renderer.isReadOnly(), true);
    assert.equal(root.classList.contains("dil-readonly"), true);
    const fieldset = root.querySelector(".dil-form-fieldset")!;
    const input = root.querySelector(".dil-input")!;
    const btn = root.querySelector(".dil-btn")!;
    const sw = root.querySelector("input[type=checkbox]")!;

    assert.equal(fieldset.disabled, true);
    assert.equal(input.disabled, true);
    assert.equal(input.value, "保留原值");
    assert.equal(btn.disabled, true);
    assert.equal(sw.disabled, true);

    btn.dispatchEvent({ type: "click" });
    input.dispatchEvent({ type: "input" });
    assert.equal(dispatched.length, 0);

    // Toggle readOnly off -> editable controls unlock, individually disabled switch stays disabled
    renderer.setReadOnly(false);
    assert.equal(renderer.isReadOnly(), false);
    assert.equal(root.classList.contains("dil-readonly"), false);
    assert.equal(fieldset.disabled, false);
    assert.equal(input.disabled, false);
    assert.equal(btn.disabled, false);
    assert.equal(sw.disabled, true, "control-level disabled prop must remain true when readOnly is cleared");

    btn.dispatchEvent({ type: "click" });
    assert.equal(dispatched.length, 1);
  });
});

test("validateMdx and buildSystemPrompt support once, lockOnSubmit, and persisted idempotency docs", () => {
  const validMdx = [
    `const [note, setNote] = useState("")`,
    `<form lockOnSubmit onSubmit={() => GenUI.submit({ note }, { idempotencyKey: "k1" })}>`,
    `  <input value={note} onChange={setNote}/>`,
    `  <button once submit>提交一次</button>`,
    `</form>`,
  ].join("\n");
  const ok = validateMdx(validMdx);
  assert.equal(ok.ok, true, JSON.stringify(ok.issues));

  const badMdx = `<button once="yes" onClick={() => GenUI.copy("x")}>Bad</button>`;
  const bad = validateMdx(badMdx);
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.some((d) => d.code === "invalid_literal"));

  const promptZh = buildSystemPrompt({ locale: "zh" });
  assert.match(promptZh, /once/);
  assert.match(promptZh, /lockOnSubmit/);
  assert.match(promptZh, /idempotencyKey/);

  const promptEn = buildSystemPrompt({ locale: "en" });
  assert.match(promptEn, /once/);
  assert.match(promptEn, /lockOnSubmit/);
  assert.match(promptEn, /idempotencyKey/);
});
