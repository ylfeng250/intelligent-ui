# 默认主题样式与自定义组件接入指南

<p align="left">
  <a href="./custom-components.md">English</a> | <strong>简体中文</strong>
</p>

本文档介绍两类生产定制需求：
1. **引入与定制默认样式表（`intelligent-ui/styles.css`）**——开箱即用的浅色/深色主题、色系预设与 `--iui-*` CSS 变量体系。
2. **接入业务自定义组件与覆写内置组件**——单一事实来源 Schema、完整的 `mount` / `update` / `unmount` 生命周期、`childrenSlot` 子插槽、React/Vue/ECharts 桥接，以及原生 iOS/Android 接入方式。

---

## 一、默认样式表与主题定制

### 1. 一行引入默认样式

SDK 内置零依赖样式表 `intelligent-ui/styles.css`，接入方无需再手写任何 `.dil-*` 样式：

```ts
// Vite / React / SPA 入口
import "intelligent-ui/styles.css";
```

```css
/* Next.js globals.css 等 CSS 入口 */
@import "intelligent-ui/styles.css";
```

挂载容器加上 `class="dil-root"` 即可自动获得完整排版、控件、表格、图表与动画样式。

### 2. 一键切换深色模式与品牌主色预设

在 `<html>`、`<body>` 或任意聊天容器上加属性即可切换：

```html
<!-- 深色主题 -->
<div data-iui-theme="dark">
  <div class="dil-root">...</div>
</div>

<!-- 内置主色预设：默认（钴蓝） | emerald（翡翠绿） | violet（紫罗兰） | amber（琥珀橙） | rose（玫瑰红） -->
<div data-iui-accent="emerald">
  <div class="dil-root">...</div>
</div>
```

### 3. 通过 `--iui-*` CSS 变量精确对齐企业设计系统

所有卡片底色、描边、圆角、投影与主色均由 `--iui-*` 变量驱动：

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

## 二、自定义组件接入方案（3 步闭环）

自定义组件遵循 **「单一事实来源（Single Source of Truth）」** 原则，确保模型 Prompt、静态校验、服务端编译与客户端渲染永不漂移：

```text
共享目录定义（extendCatalog + defineComponent）
   ├── 服务端 buildSystemPrompt({ catalog })        → 模型自动学会新组件与 Props
   ├── 服务端 validateMdx(source, { catalog })      → CI / 重试自动校验合法性
   ├── 服务端 createStreamCompiler({ catalog })     → 编译器放行并做字面量类型校验
   └── 客户端 createIntelligentUISurface({ catalog, components }) → 客户端实际渲染
```

### 第 1 步：在共享文件定义组件 Schema

```ts
// shared/catalog.ts
import { CATALOG, defineComponent, extendCatalog } from "intelligent-ui/catalog";

export const APP_CATALOG = extendCatalog(CATALOG, {
  ...defineComponent("CouponTicket", {
    props: {
      code: { kind: "string", description: "优惠码文本" },
      discount: { kind: "number", description: "立减金额" },
      applied: { kind: "any", description: "是否已核销" },
      onToggle: { kind: "function", description: "点击切换回调 () => void" },
    },
    void: true,
    category: "input",
    description: "业务优惠券票据组件，可双向联动 MDX 本地状态。",
    example: `<CouponTicket code="IUI2026" discount={150} applied={coupon} onToggle={() => setCoupon(!coupon)}/>`,
  }),

  ...defineComponent("BrandCallout", {
    props: { title: { kind: "string", description: "提示标题" } },
    allowChildren: true,
    category: "layout",
    description: "带子插槽的高亮提示容器，可包裹任意标准 MDX 子元素。",
  }),
});
```

### 第 2 步：服务端注入 `APP_CATALOG`

```ts
import { buildSystemPrompt, createStreamCompiler, validateMdx } from "intelligent-ui/server";
import { APP_CATALOG } from "./shared/catalog";

const systemPrompt = buildSystemPrompt({ catalog: APP_CATALOG, format: "mdx" });
const compiler = createStreamCompiler({ catalog: APP_CATALOG, format: "mdx", wireMode: "compile" });
```

### 第 3 步：客户端注册渲染器（`components`）

`createIntelligentUISurface` / `NativeRenderer` 支持三种接入形态：

#### 形态 A：完整生命周期对象（`mount` / `update` / `unmount`）—— 推荐

- **`mount(ctx)`**：节点首次创建时**仅执行一次**。如果是容器组件（可嵌套 MDX 子节点），返回 `{ childrenSlot }`，后续子元素会自动挂载进该插槽；返回函数或 `{ cleanup }` 则在卸载时自动回收。
- **`update(ctx)`**：每次 Props 或 `appData` 变化时执行，原地更新 DOM，**零闪烁**且不会破坏 `childrenSlot` 内的子节点。
- **`unmount(ctx)`**：节点被移除（例如 `{#if}` 条件变为 `false`）或整个 Surface 销毁时自动递归调用（防止内存泄漏）。
- **`ctx.emit(ctx.props.onToggle, args)`**：把用户交互回调安全派发回沙箱里的 MDX `useState`，**0 次模型调用**。

```ts
import { createIntelligentUISurface } from "intelligent-ui/client";
import { APP_CATALOG } from "./shared/catalog";

const surface = createIntelligentUISurface({
  container,
  messageId: "msg_01",
  catalog: APP_CATALOG, // 若使用 wireMode: "mdx"，务必同时传入扩展目录
  components: {
    // 1. 自闭合交互组件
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
        btn.textContent = applied ? "✓ 已核销" : `使用优惠码 ${ctx.props.code}`;
      },
    },

    // 2. 带嵌套 MDX 子元素的容器组件（childrenSlot）
    BrandCallout: {
      mount(ctx) {
        const box = document.createElement("div");
        const header = document.createElement("strong");
        const slot = document.createElement("div");
        box.append(header, slot);
        ctx.el.append(box);
        return { childrenSlot: slot };
      },
      update(ctx) {
        ctx.el.querySelector("strong")!.textContent = String(ctx.props.title ?? "");
      },
    },
  },
});
```

#### 形态 B：接入 React / Vue / Shadcn / Ant Design / ECharts（零内存泄漏）

在 `mount` 创建框架根节点或图表实例，在 `update` 增量渲染，在 `unmount` 彻底卸载：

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

完整可运行代码见 [`examples/custom-component.tsx`](../examples/custom-component.tsx)。

#### 形态 C：直接覆写内置组件（无需改 Prompt）

`components` 的优先级高于内置渲染器，可以直接用你的组件库替换掉任意内置组件（如把内置 `<chart>` 换成 ECharts / Recharts，或把 `<button>` 换成 Ant Design / Shadcn 按钮）：

```ts
components: {
  chart: {
    mount(ctx) {
      const instance = echarts.init(ctx.el);
      return () => instance.dispose(); // 节点卸载时自动销毁图表实例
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

#### 形态 D：函数简写（简单无状态展示组件）

不需要复杂生命周期时，直接传单个函数即可（若返回一个清理函数也会自动在卸载时执行）：

```ts
components: {
  PriceTag(ctx) {
    ctx.el.textContent = `¥${Number(ctx.props.amount ?? 0).toFixed(2)}`;
  },
}
```

---

## 原生端（iOS / Android）接入说明

在默认的 `wireMode: "compile"` 模式下，自定义组件同样只产出 5 条标准 UI Ops（`CREATE` / `SET` / `PLACE` / `REMOVE` / `TEXT`），其中 `op.type === "CouponTicket"`。SwiftUI / Jetpack Compose 宿主只需在组件映射表里加一个 `case` 分支即可原生渲染，客户端无需内嵌 MDX 解析器。
