import { CATALOG, defineComponent, extendCatalog } from "../shared/catalog.ts";
import type { CustomComponentRenderer } from "../renderer/renderer.ts";

/**
 * Demo Host Extended Catalog (example of custom component integration).
 * Notice this lives strictly in `src/app/` (host layer), NOT inside `src/sdk/`.
 */
export const DEMO_CATALOG = extendCatalog(CATALOG, {
  ...defineComponent("CouponTicket", {
    props: {
      code: { kind: "string", description: "优惠码文本" },
      discount: { kind: "number", description: "立减金额" },
      applied: { kind: "any", description: "是否已核销" },
      onToggle: { kind: "function", description: "点击领取/取消回调 () => void" },
    },
    void: true,
    category: "input",
    description: "业务自定义优惠券票据组件（示例：自定义交互控件回调 MDX 状态）。",
    example: `<CouponTicket code="IUI2026" discount={150} applied={coupon} onToggle={() => setCoupon(!coupon)}/>`,
  }),
  ...defineComponent("BrandCallout", {
    props: {
      title: { kind: "string", description: "提示条标题" },
    },
    allowChildren: true,
    category: "layout",
    description: "业务自定义高亮提示容器（示例：通过 childrenSlot 嵌套标准 MDX 子元素）。",
    example: `<BrandCallout title="会员权益"><text>下单立享 2 年延保</text></BrandCallout>`,
  }),
});

/**
 * Client-side custom component renderers paired with DEMO_CATALOG.
 */
export const DEMO_CUSTOM_COMPONENTS: Record<string, CustomComponentRenderer> = {
  CouponTicket: {
    mount(ctx) {
      const wrap = document.createElement("div");
      wrap.className = "demo-coupon";
      const meta = document.createElement("div");
      meta.className = "demo-coupon-meta";
      const codeEl = document.createElement("span");
      codeEl.className = "demo-coupon-code";
      const descEl = document.createElement("span");
      descEl.className = "demo-coupon-desc";
      meta.append(codeEl, descEl);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "demo-coupon-btn";
      btn.addEventListener("click", () => {
        ctx.emit(ctx.props.onToggle, []);
      });

      wrap.append(meta, btn);
      ctx.el.append(wrap);
    },
    update(ctx) {
      const codeEl = ctx.el.querySelector<HTMLElement>(".demo-coupon-code");
      const descEl = ctx.el.querySelector<HTMLElement>(".demo-coupon-desc");
      const btn = ctx.el.querySelector<HTMLButtonElement>(".demo-coupon-btn");
      if (!codeEl || !descEl || !btn) return;
      const code = String(ctx.props.code ?? "PROMO");
      const discount = Number(ctx.props.discount ?? 0);
      const applied = Boolean(ctx.props.applied);
      codeEl.textContent = `COUPON · ${code}`;
      descEl.textContent = applied
        ? `已核销，本单立减 ¥${discount}`
        : `点击一键领券，立减 ¥${discount}`;
      btn.dataset.applied = applied ? "true" : "false";
      btn.textContent = applied ? "✓ 已使用" : "立即使用";
    },
  },
  BrandCallout: {
    mount(ctx) {
      const box = document.createElement("div");
      box.className = "demo-callout";
      const titleEl = document.createElement("div");
      titleEl.className = "demo-callout-title";
      const slot = document.createElement("div");
      slot.className = "demo-callout-slot";
      box.append(titleEl, slot);
      ctx.el.append(box);
      return { childrenSlot: slot };
    },
    update(ctx) {
      const titleEl = ctx.el.querySelector<HTMLElement>(".demo-callout-title");
      if (titleEl) titleEl.textContent = String(ctx.props.title ?? "提示");
    },
  },
};
