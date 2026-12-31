# MDX / DIL 语法规范

KinetUI 支持两种共用同一套组件目录与沙箱运行时的流式优先格式：

| 特性 | `mdx`（默认推荐） | `dil`（经典块格式） |
| --- | --- | --- |
| 状态与 JS 声明 | 行首裸写单行 `const` / `let` / `var` | 使用 `{@body ...}` 包裹 |
| 状态 Hook | `useState(init)` / `useQuery(name, params, fallback)` | `DIL.useState(init)` / `DIL.useQuery(...)` |
| 文本插值 | `${expr}`（同时兼容 `{expr}`） | `{expr}`（同时兼容 `${expr}`） |
| 流式标签修补 | 起始标签写完即隐式闭合（`implicitClose: true`），可边流边交互 | 丢弃空的未闭合标签，有内容的自动补齐 |

## 1. 标准 Markdown 原语（全量原生支持）

正文与卡片内部完整支持标准 Markdown：
- 标题 `#` ~ `######`、段落与换行
- 无序列表 `-` / `*` 与有序列表 `1.`（支持多级嵌套）
- 行内格式：**加粗**、`*斜体*`、`` `行内代码` ``、[安全链接](https://kinetui.yelao.workers.dev)
- GFM 表格（自动编译为响应式 `<table>`）
- 围栏代码块（```` ```ts ... ``` ````，内部泛型 `List<String>` 与花括号 `{}` 不会被误当成 JSX）
- 引用块 `> ...` 与分割线 `---`

## 2. 状态声明与派生计算（流式前置规则）

把 `useState`、`useQuery` 与顶层派生变量**写在 JSX 组件之前**，每条语句严格独占一行：

```mdx
const [variant, setVariant] = useState("obsidian")
const [qty, setQty] = useState(1)
const [care, setCare] = useState(false)
const current = product.variants[variant]
const total = (product.basePrice + current.delta + (care ? 199 : 0)) * qty
```

- 编译器会自动为每个 `useState` 注入稳定 `key`（如 `key: "variant"`），确保流式重编译期间用户已操作的值**绝不被初始值覆盖**。
- 禁止把 `useState` 写在 `{#if}` 或 `{#each}` 条件/循环块内部（`validateMdx` 会报 `conditional_hook` 错误）。

## 3. 插值与安全表达式规则

- **正文与标签子文本**中使用 `${expr}`：`实付 ¥${total}`
- **组件属性**中使用 `{expr}`：`value={qty}`、`tone={active ? "active" : "ghost"}`
- **比较运算符 `<` 两侧必须加空格**：写 `a < b`（不要写 `a<b`，避免与 JSX 起始标签产生歧义）
- **允许的安全内置能力**：`Math`、`Number`、`String`、`Boolean`、`Array`、`Object`、`JSON`、`Date`、`Intl`、常用数组/字符串纯方法与 `GenUI.*`
- **严格禁止**：`fetch`、`import()`、`window`、`self`、`document`、`globalThis`、`localStorage`、`postMessage`、`eval`、`Function`、`Proxy`、`Reflect`、`.constructor`、`__proto__`

## 4. 控制流：`{#if}` 与 `{#each}`

### 条件渲染

```mdx
{#if current.stock <= 5}
  <badge tone="danger">仅剩 ${current.stock} 件</badge>
{:else if current.stock <= 15}
  <badge tone="warm">库存紧张</badge>
{:else}
  <badge tone="accent">现货充足</badge>
{/if}
```

### 列表渲染（推荐带 `key`）

```mdx
{#each items as item, idx}
  <row key={item.id} justify="between" align="center">
    <text>${idx + 1}. ${item.name}</text>
    <bold>¥${item.price}</bold>
  </row>
{/each}
```

## 5. 设计令牌（`DESIGN_TOKENS`）

所有枚举属性均在编译期与校验期强校验，越界值会触发 `invalid_enum` 诊断：

| 属性 | 允许的枚举令牌 |
| --- | --- |
| `padding` / `gap` / `spacer.size` | 整数刻度，`1 = 4px`（卡片推荐 `padding={4}`、`gap={3}`） |
| `title.size` | `"md"` \| `"lg"` \| `"xl"` |
| `text.size` | `"sm"` \| `"md"` \| `"lg"` |
| `text.tone` | `"default"` \| `"muted"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"strike"` |
| `badge.tone` | `"neutral"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"dark"` |
| `button.tone` | `"default"` \| `"active"` \| `"secondary"` \| `"ghost"` \| `"danger"` |
| `box.background` / `card.background` | `"card"` \| `"soft"` \| `"accent"` \| `"warm"` \| `"dark"` |
| `icon.name` | `"check"` \| `"arrow-right"` \| `"star"` \| `"cart"` \| `"tag"` \| `"truck"` \| `"shield"` \| `"heart"` \| `"spark"` \| `"bolt"` \| `"sun"` \| `"cloud"` \| `"pin"` \| `"wifi"` \| `"coffee"` \| `"clock"` \| `"box"` |
