/**
 * Complete Custom Component Integration Example (Shared Schema + DOM + React + Override)
 *
 * Step 1: Define your custom component schemas ONCE in a shared file (`catalog.ts`).
 * Step 2: Pass that catalog to Server (`buildSystemPrompt`, `createStreamCompiler`, `validateMdx`).
 * Step 3: Pass matching `components` renderers (and `catalog` if using `wireMode: "mdx"`) to Client.
 */
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { CATALOG, defineComponent, extendCatalog } from "intelligent-ui/catalog";
import {
  createIntelligentUISurface,
  type CustomComponentContext,
  type CustomComponentRenderer,
} from "intelligent-ui/client";
import "intelligent-ui/styles.css";

// ============================================================================
// 1. Shared Catalog Definition (Single Source of Truth for Server & Client)
// ============================================================================

export const APP_CATALOG = extendCatalog(CATALOG, {
  // Void interactive component (e.g. a coupon ticket that updates MDX `useState`)
  ...defineComponent("CouponTicket", {
    props: {
      code: { kind: "string", description: "Promo code string" },
      discount: { kind: "number", description: "Discount amount" },
      applied: { kind: "any", description: "Boolean state indicating if applied" },
      onToggle: { kind: "function", description: "Callback () => void" },
    },
    void: true,
    category: "input",
    description: "Interactive coupon ticket that toggles a discount in local MDX state.",
    example: `<CouponTicket code="SAVE150" discount={150} applied={coupon} onToggle={() => setCoupon(!coupon)}/>`,
  }),

  // Container component that hosts nested standard MDX children via `childrenSlot`
  ...defineComponent("BrandCallout", {
    props: {
      title: { kind: "string", description: "Callout heading" },
    },
    allowChildren: true,
    category: "layout",
    description: "Branded callout box wrapping arbitrary nested MDX children.",
    example: `<BrandCallout title="Pro Tip"><text>Free shipping unlocked.</text></BrandCallout>`,
  }),

  // Third-party React widget (e.g. Shadcn / Ant Design / Recharts / Stock ticker)
  ...defineComponent("StockBadge", {
    props: {
      symbol: { kind: "string", description: "Ticker symbol, e.g. NVDA" },
      price: { kind: "number", description: "Current share price" },
      changePct: { kind: "number", description: "Daily percent change" },
      onSelect: { kind: "function", description: "Called with symbol when clicked" },
    },
    void: true,
    category: "data",
    description: "Live stock ticker pill rendered by a React component.",
  }),
});

// ============================================================================
// 2. Helper: Bridge Any React Component Into Intelligent UI (Zero Memory Leaks)
// ============================================================================

export function createReactBridge<TProps extends Record<string, unknown>>(
  Component: React.ComponentType<TProps>,
  mapProps: (ctx: CustomComponentContext) => TProps,
): CustomComponentRenderer {
  const roots = new WeakMap<HTMLElement, Root>();
  return {
    mount(ctx) {
      const root = createRoot(ctx.el);
      roots.set(ctx.el, root);
    },
    update(ctx) {
      const root = roots.get(ctx.el);
      if (root) root.render(React.createElement(Component, mapProps(ctx)));
    },
    unmount(ctx) {
      const root = roots.get(ctx.el);
      if (root) {
        root.unmount();
        roots.delete(ctx.el);
      }
    },
  };
}

// ============================================================================
// 3. Example React Component + Vanilla DOM + Built-in Override Renderers
// ============================================================================

function StockBadgeView(props: {
  symbol: string;
  price: number;
  changePct: number;
  onClick: () => void;
}) {
  const up = props.changePct >= 0;
  return (
    <button
      type="button"
      onClick={props.onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 12px",
        borderRadius: 999,
        border: "1px solid var(--iui-border)",
        background: "var(--iui-surface)",
        cursor: "pointer",
      }}
    >
      <strong>{props.symbol}</strong>
      <span>${props.price.toFixed(2)}</span>
      <span style={{ color: up ? "var(--iui-success)" : "var(--iui-danger)" }}>
        {up ? "+" : ""}
        {props.changePct.toFixed(2)}%
      </span>
    </button>
  );
}

export const APP_COMPONENTS: Record<string, CustomComponentRenderer> = {
  // Pattern A: Vanilla DOM lifecycle with `ctx.emit`
  CouponTicket: {
    mount(ctx) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dil-btn";
      btn.addEventListener("click", () => ctx.emit(ctx.props.onToggle, []));
      ctx.el.append(btn);
    },
    update(ctx) {
      const btn = ctx.el.querySelector("button");
      if (!btn) return;
      const applied = Boolean(ctx.props.applied);
      btn.dataset.tone = applied ? "active" : "ghost";
      btn.textContent = applied
        ? `✓ Applied ${String(ctx.props.code)} (-$${Number(ctx.props.discount)})`
        : `Apply ${String(ctx.props.code)} (-$${Number(ctx.props.discount)})`;
    },
  },

  // Pattern B: Container component preserving nested MDX children via `childrenSlot`
  BrandCallout: {
    mount(ctx) {
      const box = document.createElement("div");
      box.className = "dil-card";
      const heading = document.createElement("strong");
      const slot = document.createElement("div");
      box.append(heading, slot);
      ctx.el.append(box);
      return { childrenSlot: slot };
    },
    update(ctx) {
      const heading = ctx.el.querySelector("strong");
      if (heading) heading.textContent = String(ctx.props.title ?? "");
    },
  },

  // Pattern C: React component (automatically unmounts when `{#if}` toggles off!)
  StockBadge: createReactBridge(StockBadgeView, (ctx) => ({
    symbol: String(ctx.props.symbol ?? ""),
    price: Number(ctx.props.price ?? 0),
    changePct: Number(ctx.props.changePct ?? 0),
    onClick: () => ctx.emit(ctx.props.onSelect, [String(ctx.props.symbol ?? "")]),
  })),

  // Pattern D: Override ANY built-in component (e.g., replace built-in `<badge>`)
  // badge: (ctx) => { ... },
};

// ============================================================================
// 4. Mount Client Surface
// ============================================================================

export function mountCustomSurface(container: HTMLElement) {
  return createIntelligentUISurface({
    container,
    messageId: "msg_custom_demo",
    catalog: APP_CATALOG, // Required if using wireMode: "mdx"
    components: APP_COMPONENTS,
  });
}
