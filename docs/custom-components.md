# Styling, Theming & Custom Component Integration Guide

<p align="left">
  <strong>English</strong> | <a href="./custom-components.zh-CN.md">简体中文</a>
</p>

This guide covers two production customization tasks:
1. **Using & customizing the default stylesheet (`intelligent-ui/styles.css`)** — light/dark mode, accent presets, and `--iui-*` design tokens.
2. **Registering custom components & overriding built-ins** — single-source-of-truth schema, `mount` / `update` / `unmount` lifecycle, `childrenSlot`, React/Vue/ECharts bridges, and native iOS/Android mapping.

---

## Part 1: Default Stylesheet & Theming

### 1. Import the Default Theme

Import the zero-dependency stylesheet once in your app entry (or `globals.css` in Next.js):

```ts
// Vite / React / SPA entry
import "intelligent-ui/styles.css";
```

```css
/* Next.js / CSS entry */
@import "intelligent-ui/styles.css";
```

Make sure the mount container has `class="dil-root"` so typography, spacing, and tokens scope cleanly.

### 2. Built-in Dark Mode & Accent Presets

Switch light/dark theme or accent color on `<html>`, `<body>`, or any wrapper element with a single data attribute:

```html
<!-- Dark mode -->
<div data-iui-theme="dark">
  <div class="dil-root">...</div>
</div>

<!-- Accent presets: default (cobalt) | emerald | violet | amber | rose -->
<div data-iui-accent="emerald">
  <div class="dil-root">...</div>
</div>
```

### 3. Override `--iui-*` CSS Variables for Your Brand

Every surface, border, radius, and accent derives from `--iui-*` tokens:

```css
.my-chat-surface {
  --iui-surface: #ffffff;
  --iui-surface-soft: #f9fafb;
  --iui-primary: #18181b;
  --iui-accent: #7c3aed;
  --iui-accent-2: #6366f1;
  --iui-accent-soft: #f5f3ff;
  --iui-accent-border: #ddd6fe;
  --iui-accent-ink: #5b21b6;
  --iui-radius-lg: 14px;
}
```

---

## Part 2: Custom Component Integration (3-Step Flow)

Custom components follow a strict **Single Source of Truth** loop so the LLM prompt, static validator, streaming compiler, and client renderer never drift apart:

```text
Shared Catalog (extendCatalog + defineComponent)
   ├── Server: buildSystemPrompt({ catalog })        → LLM learns tag & props
   ├── Server: validateMdx(source, { catalog })      → CI / retry validates tag & props
   ├── Server: createStreamCompiler({ catalog })     → Compiler allows tag & validates literals
   └── Client: createIntelligentUISurface({ catalog, components }) → Renders custom UI
```

### Step 1: Define Schema Once (Shared Module)

```ts
// shared/catalog.ts
import { CATALOG, defineComponent, extendCatalog } from "intelligent-ui/catalog";

export const APP_CATALOG = extendCatalog(CATALOG, {
  ...defineComponent("CouponTicket", {
    props: {
      code: { kind: "string", description: "Coupon code" },
      discount: { kind: "number", description: "Discount amount" },
      applied: { kind: "any", description: "Boolean state" },
      onToggle: { kind: "function", description: "Toggle callback () => void" },
    },
    void: true,
    category: "input",
    description: "Interactive coupon ticket that updates local MDX state.",
    example: `<CouponTicket code="IUI2026" discount={150} applied={coupon} onToggle={() => setCoupon(!coupon)}/>`,
  }),

  ...defineComponent("BrandCallout", {
    props: { title: { kind: "string", description: "Callout heading" } },
    allowChildren: true,
    category: "layout",
    description: "Highlighted container wrapping nested MDX children.",
  }),
});
```

### Step 2: Pass `APP_CATALOG` on the Server

```ts
import { buildSystemPrompt, createStreamCompiler, validateMdx } from "intelligent-ui/server";
import { APP_CATALOG } from "./shared/catalog";

const systemPrompt = buildSystemPrompt({ catalog: APP_CATALOG, format: "mdx" });
const compiler = createStreamCompiler({ catalog: APP_CATALOG, format: "mdx", wireMode: "compile" });
```

### Step 3: Register Client Renderers (`components`)

`NativeRenderer` / `createIntelligentUISurface` supports three renderer forms — all backwards compatible:

#### A. Lifecycle Object (`mount` / `update` / `unmount`) — Recommended

- **`mount(ctx)`** runs **once** on first creation. Return `{ childrenSlot }` if the component wraps nested MDX children, and/or `{ cleanup }` (or a cleanup function) for teardown.
- **`update(ctx)`** runs after `mount` and on every prop/`appData` change — mutate DOM in place for zero flicker.
- **`unmount(ctx)`** runs automatically when the node (or any ancestor, e.g. `{#if}`) is removed, or when the surface resets/destroys.
- **`ctx.emit(ctx.props.onToggle, args)`** dispatches sandbox callback props back into MDX `useState` with **0 LLM calls**.

```ts
import { createIntelligentUISurface } from "intelligent-ui/client";
import { APP_CATALOG } from "./shared/catalog";

const surface = createIntelligentUISurface({
  container,
  messageId: "msg_01",
  catalog: APP_CATALOG, // Required if using wireMode: "mdx"
  components: {
    // 1. Void interactive component
    CouponTicket: {
      mount(ctx) {
        const btn = document.createElement("button");
        btn.className = "dil-btn";
        btn.addEventListener("click", () => ctx.emit(ctx.props.onToggle, []));
        ctx.el.append(btn);
      },
      update(ctx) {
        const btn = ctx.el.querySelector("button")!;
        const applied = Boolean(ctx.props.applied);
        btn.dataset.tone = applied ? "active" : "ghost";
        btn.textContent = applied ? "✓ Applied" : `Apply ${ctx.props.code}`;
      },
    },

    // 2. Container component hosting nested MDX children via `childrenSlot`
    BrandCallout: {
      mount(ctx) {
        const box = document.createElement("div");
        const header = document.createElement("strong");
        const slot = document.createElement("div");
        box.append(header, slot);
        ctx.el.append(box);
        return { childrenSlot: slot }; // Nested MDX children render inside `slot`!
      },
      update(ctx) {
        ctx.el.querySelector("strong")!.textContent = String(ctx.props.title ?? "");
      },
    },
  },
});
```

#### B. Mounting React / Vue / ECharts / Mapbox Components (Zero Memory Leaks)

Use `mount` to create the framework root or library instance, `update` to pass fresh props, and `unmount` to tear it down cleanly:

```tsx
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import type { CustomComponentContext, CustomComponentRenderer } from "intelligent-ui/client";

export function createReactBridge<TProps extends Record<string, unknown>>(
  Component: React.ComponentType<TProps>,
  mapProps: (ctx: CustomComponentContext) => TProps,
): CustomComponentRenderer {
  const roots = new WeakMap<HTMLElement, Root>();
  return {
    mount(ctx) {
      roots.set(ctx.el, createRoot(ctx.el));
    },
    update(ctx) {
      roots.get(ctx.el)?.render(React.createElement(Component, mapProps(ctx)));
    },
    unmount(ctx) {
      roots.get(ctx.el)?.unmount();
      roots.delete(ctx.el);
    },
  };
}
```

See the full runnable example in [`examples/custom-component.tsx`](../examples/custom-component.tsx).

#### C. Overriding Any Built-in Component

Because `components` takes priority over built-in renderers, you can swap **any** built-in tag (such as `chart`, `button`, `table`, or `image`) with your own Design System or chart library without changing the prompt or catalog:

```ts
components: {
  // Replace the built-in bar chart with ECharts or Recharts
  chart: {
    mount(ctx) {
      const instance = echarts.init(ctx.el);
      return () => instance.dispose();
    },
    update(ctx) {
      echarts.getInstanceByDom(ctx.el)?.setOption({
        xAxis: { type: "category", data: ctx.props.labels },
        yAxis: { type: "value" },
        series: [{ type: "bar", data: ctx.props.values }],
      });
    },
  },
}
```

#### D. Function Shorthand (Simple Stateless Widgets)

For lightweight display widgets, pass a single function `(ctx) => (() => void) | void`:

```ts
components: {
  PriceTag(ctx) {
    ctx.el.textContent = `$${Number(ctx.props.amount ?? 0).toFixed(2)}`;
  },
}
```

---

## Native iOS / Android Integration Note

In `wireMode: "compile"` (default), custom components produce the exact same 5 minimal UI operations (`CREATE`, `SET`, `PLACE`, `REMOVE`, `TEXT`) with `op.type === "CouponTicket"`. Native SwiftUI / Jetpack Compose hosts simply add a case in their component registry switch statement — no MDX parser is needed on mobile clients.
