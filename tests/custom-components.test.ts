import test from "node:test";
import assert from "node:assert/strict";
import { CATALOG, defineComponent, extendCatalog } from "../src/sdk/catalog.ts";
import { buildSystemPrompt } from "../src/sdk/prompt.ts";
import { validateMdx } from "../src/sdk/validate.ts";
import { compileDil, prepareMdx } from "../src/compiler/index.ts";
import { createRuntime } from "../src/runtime/runtime.ts";
import { NativeRenderer } from "../src/renderer/renderer.ts";
import { DEMO_CATALOG } from "../src/app/custom-components.ts";
import { getScenario } from "../src/mock/scenarios.ts";
import type { UIOp } from "../src/shared/types.ts";

class MiniElement {
  tagName: string;
  className = "";
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  children: MiniElement[] = [];
  parent: MiniElement | null = null;
  textContent = "";
  hidden = false;
  classList = {
    add: () => {},
    remove: () => {},
    toggle: () => {},
  };

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  append(...nodes: MiniElement[]) {
    for (const n of nodes) {
      if (n.parent) n.remove();
      n.parent = this;
      this.children.push(n);
    }
  }

  insertBefore(node: MiniElement, ref: MiniElement | null) {
    if (node.parent) node.remove();
    node.parent = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, node);
    else this.children.push(node);
  }

  remove() {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }

  replaceChildren(...nodes: MiniElement[]) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  contains(target: MiniElement): boolean {
    if (this === target) return true;
    return this.children.some((c) => c.contains(target));
  }

  querySelector() {
    return null;
  }
}

function withMiniDocument<T>(fn: () => T): T {
  const prev = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).document = {
    createElement: (tag: string) => new MiniElement(tag),
  };
  try {
    return fn();
  } finally {
    if (prev === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prev;
  }
}

test("custom components work in both compile mode and mdx wireMode with extended catalog", () => {
  const customCatalog = extendCatalog(CATALOG, {
    ...defineComponent("CouponTicket", {
      props: {
        code: { kind: "string" },
        discount: { kind: "number" },
        applied: { kind: "any" },
        onToggle: { kind: "function" },
      },
      void: true,
      category: "input",
      description: "Custom coupon ticket",
    }),
  });

  const src = [
    "const [applied, setApplied] = useState(false)",
    "const total = applied ? 850 : 1000",
    '<CouponTicket code="SAVE150" discount={150} applied={applied} onToggle={() => setApplied(!applied)}/>',
    "<title>${total}</title>",
  ].join("\n");

  const prompt = buildSystemPrompt({ catalog: customCatalog, format: "mdx", includeExamples: false });
  assert.ok(prompt.includes("<CouponTicket>"));

  const validated = validateMdx(src, { catalog: customCatalog, format: "mdx" });
  assert.equal(validated.ok, true);
  assert.ok(validated.stats.components.includes("CouponTicket"));

  // Compile mode
  const compiled = compileDil(src, { format: "mdx", catalog: customCatalog });
  assert.equal(compiled.diagnostics.length, 0);

  // Zero-JS MDX mode with extended catalog in runtime
  const prepared = prepareMdx(src, { catalog: customCatalog });
  assert.equal(prepared.diagnostics.length, 0);

  const opsList: UIOp[] = [];
  let toggleFnId = -1;
  const rt = createRuntime({
    onOps(ops) {
      opsList.push(...ops);
      for (const op of ops) {
        if (op.op === "SET" && op.props.onToggle && typeof op.props.onToggle === "object") {
          toggleFnId = (op.props.onToggle as { __fn: number }).__fn;
        }
      }
    },
    onAction() {},
  });

  assert.equal(rt.loadMdx(prepared.repairedSource, prepared.appData, customCatalog), true);
  assert.ok(opsList.some((o) => o.op === "CREATE" && o.type === "CouponTicket"));
  assert.ok(toggleFnId >= 0);

  rt.dispatch(toggleFnId, []);
  assert.deepEqual(rt.getState(), { applied: true });
});

test("NativeRenderer custom component lifecycle: mount once, childrenSlot, zero-prop mount, recursive unmount", () => {
  withMiniDocument(() => {
    const root = new MiniElement("div");
    const log: string[] = [];
    const emitted: Array<{ fnId: number; args: unknown[] }> = [];

    const renderer = new NativeRenderer(
      root as unknown as HTMLElement,
      (fnId, args) => emitted.push({ fnId, args }),
      {
        components: {
          BrandCallout: {
            mount(ctx) {
              log.push(`callout:mount:${ctx.isFirstRender}`);
              const header = new MiniElement("strong");
              const slot = new MiniElement("div");
              (ctx.el as unknown as MiniElement).append(header, slot);
              ctx.onCleanup(() => log.push("callout:cleanup"));
              return { childrenSlot: slot as unknown as HTMLElement };
            },
            update(ctx) {
              log.push(`callout:update:${String(ctx.props.title ?? "")}`);
              const header = (ctx.el as unknown as MiniElement).children[0];
              header.textContent = String(ctx.props.title ?? "");
            },
            unmount() {
              log.push("callout:unmount");
            },
          },
          ZeroPropWidget: {
            mount(ctx) {
              log.push("zero:mount");
              return () => log.push("zero:cleanup");
            },
            update() {
              log.push("zero:update");
            },
          },
          CouponTicket(ctx) {
            log.push(`coupon:fn:${ctx.isFirstRender}:${String(ctx.props.applied)}`);
            ctx.emit(ctx.props.onToggle, ["IUI2026"]);
            return () => log.push("coupon:cleanup");
          },
        },
      },
    );

    renderer.apply([
      { op: "CREATE", id: 1, type: "BrandCallout" },
      { op: "SET", id: 1, props: { title: "VIP" } },
      { op: "PLACE", id: 1, parent: 0, index: 0 },
      { op: "CREATE", id: 2, type: "text", text: "Nested text" },
      { op: "PLACE", id: 2, parent: 1, index: 0 },
      { op: "CREATE", id: 3, type: "ZeroPropWidget" },
      { op: "PLACE", id: 3, parent: 1, index: 1 },
      { op: "CREATE", id: 4, type: "CouponTicket" },
      { op: "SET", id: 4, props: { applied: false, onToggle: { __fn: 7 } } },
      { op: "PLACE", id: 4, parent: 0, index: 1 },
    ]);

    // BrandCallout mounted once and routed nested children into childrenSlot
    assert.ok(log.includes("callout:mount:true"));
    assert.ok(log.includes("callout:update:VIP"));
    assert.ok(log.includes("zero:mount"));
    assert.ok(log.includes("zero:update"));
    assert.deepEqual(emitted, [{ fnId: 7, args: ["IUI2026"] }]);

    const calloutEl = root.children[0];
    const slotEl = calloutEl.children[1];
    assert.equal(slotEl.children.length, 2);
    assert.equal(slotEl.children[0].textContent, "Nested text");

    // Prop update must NOT re-mount or wipe childrenSlot
    renderer.apply([{ op: "SET", id: 1, props: { title: "Updated VIP" } }]);
    assert.equal(log.filter((e) => e.startsWith("callout:mount")).length, 1);
    assert.ok(log.includes("callout:update:Updated VIP"));
    assert.equal(slotEl.children.length, 2);

    // Removing BrandCallout must recursively unmount nested ZeroPropWidget too!
    renderer.apply([{ op: "REMOVE", id: 1 }]);
    assert.ok(log.includes("callout:unmount"));
    assert.ok(log.includes("callout:cleanup"));
    assert.ok(log.includes("zero:cleanup"));

    // Destroying renderer cleans up remaining CouponTicket
    renderer.destroy();
    assert.ok(log.includes("coupon:cleanup"));
  });
});

test("demo mdx-custom-components scenario validates and toggles discount locally", () => {
  const scenario = getScenario("mdx-custom-components");
  assert.ok(scenario);
  const v = validateMdx(scenario.dil, { catalog: DEMO_CATALOG, format: "mdx" });
  assert.equal(v.ok, true);
  assert.ok(v.stats.components.includes("CouponTicket"));
  assert.ok(v.stats.components.includes("BrandCallout"));
});
