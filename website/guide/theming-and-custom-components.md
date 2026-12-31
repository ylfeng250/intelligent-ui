# 默认主题与自定义组件

## 一、零依赖默认样式表与主题定制

### 1. 一行引入默认主题

```ts
// Vite / React / SPA 入口
import "kinetui/styles.css";
```

```css
/* Next.js globals.css 等 CSS 入口 */
@import "kinetui/styles.css";
```

给挂载容器加上 `class="dil-root"` 即可自动获得完整排版、控件、表单、表格、柱状图、骨架屏、深色模式与动效样式。

### 2. 深色模式与色系预设

```html
<!-- 切换深色模式 -->
<html data-iui-theme="dark">

<!-- 切换主色系预设：默认蓝 | emerald | violet | amber | rose -->
<div class="dil-root" data-iui-accent="emerald"></div>
```

### 3. `--iui-*` CSS 变量精细定制

```css
.dil-root {
  --iui-accent: #0d9488;
  --iui-accent-hover: #0f766e;
  --iui-accent-soft: #f0fdfa;
  --iui-surface: #ffffff;
  --iui-surface-soft: #f8fafc;
  --iui-ink: #0f172a;
  --iui-muted: #64748b;
  --iui-border: rgba(15, 23, 42, 0.10);
  --iui-radius-md: 12px;
  --iui-radius-lg: 16px;
}
```

`<AppBlock>` 逃生舱 iframe 会自动读取宿主容器上的 `--iui-*` 变量并映射为 `--viz-bg` / `--viz-panel` / `--viz-text` / `--viz-muted` / `--viz-border` / `--viz-accent` 注入沙箱，保证 Canvas/SVG 小组件天然贴合宿主主题。

---

## 二、注册自定义业务组件

扩展组件只需两步：**共享目录声明 Schema** + **前端注册渲染器**。

### 第 1 步：声明共享扩展目录

```ts
import { CATALOG, defineComponent, extendCatalog } from "kinetui/catalog";

export const APP_CATALOG = extendCatalog(CATALOG, {
  CouponTicket: defineComponent({
    props: {
      code: { kind: "string", required: true, description: "优惠码，例如 SAVE200" },
      amount: { kind: "number", required: true, description: "立减金额" },
      claimed: { kind: "boolean", description: "是否已领取" },
      onClaim: { kind: "function", description: "点击领取回调 () => void" },
    },
    void: true,
    category: "data",
    description: "带虚线撕口的电商优惠券卡片",
    example: `<CouponTicket code="SAVE200" amount={200} claimed={claimed} onClaim={() => setClaimed(true)}/>`,
  }),

  BrandCallout: defineComponent({
    props: {
      title: { kind: "string", required: true, description: "提示标题" },
      tone: { kind: "string", values: ["info", "success", "warning"] },
    },
    allowChildren: true, // 允许嵌套任意 MDX 子节点！
    category: "layout",
    description: "带品牌左边框的容器组件",
  }),
});
```

服务端调用 `buildSystemPrompt({ catalog: APP_CATALOG })` 和 `createStreamCompiler({ catalog: APP_CATALOG })` 后，大模型会自动学会这两个组件的用法并受到严格编译校验。

### 第 2 步：前端注册生命周期渲染器

支持函数简写和完整生命周期 `{ mount, update, unmount }`：

```ts
import { createIntelligentUISurface } from "kinetui/client";
import { APP_CATALOG } from "./shared-catalog";

const surface = createIntelligentUISurface({
  container,
  messageId: "msg_custom",
  catalog: APP_CATALOG, // wireMode: "mdx" 时务必传入
  components: {
    // 1. 完整生命周期（原地更新不销毁 DOM）
    CouponTicket: {
      mount(ctx) {
        const card = document.createElement("div");
        card.className = "my-coupon";
        const btn = document.createElement("button");
        btn.addEventListener("click", () => ctx.emit(ctx.props.onClaim, []));
        card.append(btn);
        ctx.el.append(card);
        ctx.onCleanup(() => {
          // 节点卸载时自动清理监听器或图表实例
        });
      },
      update(ctx) {
        const btn = ctx.el.querySelector("button")!;
        btn.disabled = Boolean(ctx.props.claimed);
        btn.textContent = ctx.props.claimed
          ? `已领取 ${ctx.props.code}`
          : `领取 ¥${ctx.props.amount} 券 (${ctx.props.code})`;
      },
      unmount(ctx) {
        // 可选卸载钩子
      },
    },

    // 2. 容器型自定义组件：返回 childrenSlot 承载嵌套 MDX 子树
    BrandCallout: {
      mount(ctx) {
        const box = document.createElement("div");
        box.className = "my-callout";
        const head = document.createElement("strong");
        const body = document.createElement("div");
        box.append(head, body);
        ctx.el.append(box);
        return { childrenSlot: body };
      },
      update(ctx) {
        ctx.el.querySelector("strong")!.textContent = String(ctx.props.title ?? "");
        ctx.el.firstElementChild!.setAttribute("data-tone", String(ctx.props.tone ?? "info"));
      },
    },
  },
});
```

### 桥接 React / ECharts 与覆写内置组件

- **桥接 React 组件**：在 `mount(ctx)` 中创建 `createRoot(ctx.el)`，在 `update(ctx)` 中调用 `root.render(<MyComp {...ctx.props} />)`，在 `unmount()` 中调用 `root.unmount()`。
- **覆写内置组件**：只需在 `components` 里用同名键（例如 `chart` 替换为 ECharts 实例，`button` 替换为你的设计系统按钮），内置目录与 Prompt 完全无需改动！
