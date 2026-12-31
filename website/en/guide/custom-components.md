# Theming & Custom Components

KinetUI ships with a zero-dependency default stylesheet (`kinetui/styles.css`) plus a clean component extension API (`defineComponent` / `extendCatalog`) so you can mount React, Vue, ECharts, Mapbox, or custom business widgets directly inside AI-generated MDX streams.

## Default Theme (`kinetui/styles.css`)

Import the stylesheet once at your app entrypoint:

```ts
import "kinetui/styles.css";
```

### Switching Light / Dark Mode & Accent Color

Toggle theme mode and accent palette via `data-iui-*` attributes on any container (or `document.documentElement`):

```html
<div id="chat-surface" data-iui-theme="dark" data-iui-accent="emerald"></div>
```

| Attribute | Values |
| --- | --- |
| `data-iui-theme` | `"light"` (default), `"dark"`, `"auto"` (follows `prefers-color-scheme`) |
| `data-iui-accent` | `"teal"` (default), `"blue"`, `"emerald"`, `"indigo"`, `"amber"`, `"rose"`, `"violet"`, `"slate"` |

### CSS Variable Overrides

All built-in primitives use `--iui-*` custom properties:

```css
.my-chat-panel {
  --iui-bg: #ffffff;
  --iui-surface: #f8fafc;
  --iui-border: #e2e8f0;
  --iui-text: #0f172a;
  --iui-muted: #64748b;
  --iui-accent: #0d9488;
  --iui-radius-md: 12px;
  --iui-font-sans: "Inter", system-ui, sans-serif;
}
```

### Disabling Default Styles (Headless / Tailwind)

If you use Tailwind CSS or your own design system, simply omit `import "kinetui/styles.css"` and style `.iui-*` classes or register custom renderers for any tag name.

---

## Defining Custom Components

Custom components follow KinetUI's **single source of truth**: define the schema once, share it across `buildSystemPrompt`, `createStreamCompiler`, `validateMdx`, and `createIntelligentUISurface`.

### 1. Define the Schema (`catalog.ts`)

```ts
import { CATALOG, defineComponent, extendCatalog } from "kinetui/catalog";

export const CouponTicket = defineComponent({
  name: "CouponTicket",
  description: "Interactive promo coupon card with one-click claim",
  category: "content",
  hasChildren: false,
  props: {
    code: { type: "string", required: true, description: "Coupon code" },
    discount: { type: "string", required: true, description: "Discount label, e.g. $20 OFF" },
    expiresAt: { type: "string", description: "Expiration date" },
    claimed: { type: "boolean", description: "Whether already claimed" },
    onClaim: { type: "event", description: "Triggered when user clicks Claim" },
  },
  example: `<CouponTicket code="SAVE20" discount="$20 OFF" onClaim={handleClaim} />`,
});

export const APP_CATALOG = extendCatalog(CATALOG, [CouponTicket]);
```

You can also use Zod, Valibot, or ArkType via `fromStandardSchema` (see [Complete SDK API Reference](/en/api/reference)).

### 2. Pass the Extended Catalog on the Server

```ts
import { buildSystemPrompt, createStreamCompiler } from "kinetui/server";
import { APP_CATALOG } from "./catalog";

const systemPrompt = buildSystemPrompt({
  catalog: APP_CATALOG,
  format: "mdx",
  locale: "en",
});

const compiler = createStreamCompiler({
  format: "mdx",
  catalog: APP_CATALOG,
});
```

### 3. Register the Client Renderer (`mount` / `update` / `unmount`)

```ts
import { createIntelligentUISurface } from "kinetui/client";
import type { CustomComponentRenderer } from "kinetui/client";

const couponRenderer: CustomComponentRenderer = {
  mount({ props, dispatch, signal }) {
    const root = document.createElement("div");
    root.className = "my-coupon-card";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.addEventListener("click", () => {
      if (props.onClaim) dispatch(props.onClaim);
    }, { signal });

    const render = (p: Record<string, unknown>) => {
      btn.textContent = p.claimed ? "Claimed" : `Claim ${p.discount} (${p.code})`;
      btn.disabled = Boolean(p.claimed);
    };

    render(props);
    root.appendChild(btn);

    return {
      element: root,
      update(nextProps) {
        render(nextProps);
      },
      unmount() {
        root.remove();
      },
    };
  },
};

const surface = createIntelligentUISurface({
  container,
  messageId: "msg_01",
  customComponents: {
    CouponTicket: couponRenderer,
  },
});
```

### Container Components (`childrenSlot`)

If your custom component accepts child MDX elements (`hasChildren: true`), return a `childrenSlot` DOM node from `mount()`. KinetUI reconciles child `UIOp` nodes directly into `childrenSlot`:

```ts
const brandCalloutRenderer: CustomComponentRenderer = {
  mount({ props }) {
    const wrapper = document.createElement("section");
    wrapper.className = "brand-callout";
    const body = document.createElement("div");
    wrapper.appendChild(body);
    return {
      element: wrapper,
      childrenSlot: body,
      update(nextProps) {
        wrapper.dataset.tone = String(nextProps.tone ?? "info");
      },
    };
  },
};
```

### Bridging React Components

Inside `mount()`, create a `ReactDOM.createRoot(el)` and call `root.render(<MyWidget {...props} />)` in both `mount()` and `update()`, then `root.unmount()` inside `unmount()`. KinetUI's key-based DOM reconciler guarantees your React root stays mounted across streaming frames and local `useState` updates.

---

## Isolated `<AppBlock>` Escape Hatch

For open-ended interactive visualizations (Canvas, SVG physics, music sequencers, custom WebGL) that don't fit a fixed catalog, KinetUI provides `<AppBlock>` rendered inside a strict sandboxed `<iframe>` (`sandbox="allow-scripts"`, no `allow-same-origin`, CSP enforced):

```tsx
<AppBlock
  title="Polyrhythm Visualizer"
  height={320}
  html={`<canvas id="c" width="480" height="280"></canvas>`}
  js={`const ctx = document.getElementById('c').getContext('2d'); /* ... */`}
/>
```

Host configuration (`sandboxUrl` / `allowAppBlock`) controls whether `<AppBlock>` is enabled and which origin serves `iui-sandbox.html`.
