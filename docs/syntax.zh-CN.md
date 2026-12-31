# KinetUI 语法与组件规范

<p align="left">
  <a href="./syntax.md">English</a> | <strong>简体中文</strong>
</p>

本文档是 **KinetUI**（`kinetui`，支持 `MDX` / `DIL`）的权威语法与组件目录参考。所有规则均与编译器及校验器实现（`src/compiler/repair.ts`、`src/compiler/parse.ts`、`src/compiler/compile.ts`、`src/shared/catalog.ts`、`src/sdk/validate.ts`）严格一致。

---

## 1. 两种格式对比：MDX 与 DIL

KinetUI 支持两种共用同一套组件目录的流式优先语法：

| 特性 | `mdx`（默认推荐） | `dil`（经典块格式） |
| --- | --- | --- |
| 状态与 JS 声明 | 行首裸写单行 `const` / `let` / `var` | 使用 `{@body ...}` 包裹 |
| 状态 Hook | `useState(init)`（编译期自动补稳态 `key` 并改写为 `DIL.useState`） | `DIL.useState(init)` |
| 文本插值 | `${expr}`（同时兼容 `{expr}`） | `{expr}`（同时兼容 `${expr}`） |
| 流式半成品修补 | 起始标签写完即隐式闭合（`implicitClose: true`），可边流边交互 | 丢弃空的未闭合标签，有内容的未闭合标签自动补齐 |

---

## 2. Markdown 基础语法

普通 Markdown 正文可与交互组件在同一条回复中自由混排：

| Markdown 写法 | 编译结果 | 说明 |
| --- | --- | --- |
| `# 一级标题` | `<title size="xl">` | 一级标题 |
| `## 二级标题` | `<title size="lg">` | 二级标题 |
| `### 三级标题` | `<title size="md">` | 三级及以下标题 |
| 普通段落 | `<text>` | 以空行（`\n\n`）或组件标签分段 |
| `**加粗**` | `<bold>` | 行内加粗 |
| `*斜体*` | `<italic>` | 行内斜体 |
| `` `代码` `` | `<code>` | 行内等宽代码 |
| `[文本](https://...)` | `<link href="...">` | 行内安全超链接（自动校验协议并添加 `noopener`） |
| ```` ```lang ... ``` ```` | `<codeblock lang code/>` | 多行代码围栏块（内部 `{}` 与 `<T>` 泛型不会被误解析为组件标签） |
| `> 引用内容` | `<blockquote>` | 引用说明块 |
| `\| 列A \| 列B \|` + `\|---\|---\|` | `<table columns rows/>` | GFM Markdown 表格 |
| `- 列表项` / `* 列表项` / `1. 列表项` | `<list><item>...</item></list>` | 无序 / 有序列表（支持缩进嵌套子列表） |

> **不要用外层 ```` ```mdx ```` 代码块包裹整条回复。** 若模型意外输出了外层围栏，`autoFixMdx()` 会自动剥离，`validateMdx()` 会给出 `outer_code_fence` 警告。

---

## 3. 状态声明与派生计算

### MDX 模式（推荐）

将响应式状态与派生变量**前置写在最前面**（所有 JSX 标签之前），**每条语句严格独占一行**：

```mdx
const [seats, setSeats] = useState(8)
const [annual, setAnnual] = useState(true)
const unit = annual ? 23 : 29
const total = seats * unit
```

**解析规则与约束**：
- 裸 JS 声明必须位于行首，以 `const `、`let ` 或 `var ` 开头。
- 每条裸 JS 语句必须**单行写完**（解析器按 `\n` 断行），不要跨行书写多行对象或函数块。
- `const [name, setName] = useState(initialValue)` 在编译期会自动注入 `{ key: "name" }`，确保流式重编译和刷新回访时状态不丢失，并完整保留自定义的 setter 名称。
- 同一次回复内 `useState` 的变量名（key）必须**唯一**，且**只能声明在顶层**（禁止写在 `{#if}` 或 `{#each}` 分支内部）。

### DIL 模式

每条 JS 语句用 `{@body ...}` 包裹：

```dil
{@body const [seats, setSeats] = DIL.useState(8)}
{@body const total = seats * 29}
```

---

## 4. 插值与组件属性

### 文本插值

在正文或标签子文本中使用 `${expr}`（MDX 推荐）或 `{expr}`：

```mdx
合计：**¥${total}**（共 ${seats} 席位）
```

所有表达式在编译期都会自动包裹在 `__dilSafe(() => (...), null)` 中：即便某个字段缺失或表达式抛错，也只会静默降级该节点，不会拖垮整张卡片。

### 属性写法

| 写法 | 解析类型 | 示例 |
| --- | --- | --- |
| `prop="文本"` 或 `prop='文本'` | 字符串字面量（`"true"` / `"false"` 会转为布尔值） | `tone="accent"` |
| `prop`（无 `=`） | 布尔字面量 `true` | `<box border>` |
| `prop={42}` / `prop={true}` / `prop={null}` | 数字 / 布尔 / null 字面量 | `padding={4}` |
| `prop={expr}` | 动态 JS 表达式（在沙箱中求值） | `value={seats}`、`onClick={() => setSeats(seats + 1)}` |

> **小于号 `<` 自动消歧**：编译器已自动隔离顶层裸 JS 语句、`{#if ...}`、属性 `{expr}` 以及正文 `${expr}`/`{expr}` 内部的表达式词法，写 `a<b` 或 `a < b` 均可正确解析，不会被误判为 JSX 起始标签。

---

## 5. 控制流语法

### 条件渲染（`{#if}`）

```mdx
{#if total >= 500}
  <badge tone="accent">已享包邮</badge>
{:else if total >= 200}
  <badge tone="warm">再凑 ¥${500 - total} 免运费</badge>
{:else}
  <text tone="muted">需另付标准运费</text>
{/if}
```

### 列表渲染（`{#each}`）

```mdx
{#each items as item, idx}
  <row justify="between" align="center">
    <text>${idx + 1}. ${item.name}</text>
    <badge tone="neutral">¥${item.price}</badge>
  </row>
{/each}
```

索引变量（`idx`）可选：`{#each items as item} ... {/each}`。

---

## 6. 设计令牌（`DESIGN_TOKENS`）

布局间距统一使用 **4px 基准刻度**（`1 = 4px`、`2 = 8px`、`3 = 12px`、`4 = 16px`、`5 = 20px`、`6 = 24px`）。

| 令牌组 | 允许值 |
| --- | --- |
| `padding` 刻度 | `0`、`1`、`2`、`3`、`4`、`5`、`6`（卡片推荐 `3` 或 `4`） |
| `gap` 刻度 | `1`、`2`、`3`、`4` |
| `title.size` | `"md"` \| `"lg"` \| `"xl"` |
| `text.size` | `"sm"` \| `"md"` \| `"lg"` |
| `text.tone` | `"default"` \| `"muted"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"strike"` |
| `badge.tone` | `"neutral"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"dark"` |
| `button.tone` | `"default"` \| `"active"` \| `"secondary"` \| `"ghost"` \| `"danger"` |
| `box.background` / `card.background` | `"card"` \| `"soft"` \| `"accent"` \| `"warm"` \| `"dark"` |
| `icon.name` | `"check"` \| `"arrow-right"` \| `"star"` \| `"cart"` \| `"tag"` \| `"truck"` \| `"shield"` \| `"heart"` \| `"spark"` \| `"bolt"` \| `"sun"` \| `"cloud"` \| `"pin"` \| `"wifi"` \| `"coffee"` \| `"clock"` \| `"box"` |

---

## 7. 内置组件目录（Google A2UI 严格超集）

内置目录覆盖 Google A2UI Basic Catalog 全部 18 个原语，并扩展了电商商品卡、数据分析与 ChatGPT 风格组件。任何未注册组件、未声明属性、类型不匹配字面量或越界枚举值都会被编译器自动剥离并记录诊断。

### 布局容器（Layout）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<box>` | 否 | `border?: boolean`, `padding?: number = 0`, `gap?: number = 2`, `background?: boxBackground`, `radius?: number = 14` | 纵向卡片 / 区块容器 |
| `<row>` | 否 | `gap?: number = 2`, `align?: "start" \| "center" \| "end" \| "baseline" \| "stretch"`, `justify?: "start" \| "center" \| "end" \| "between"` | 横向弹性行（自动换行） |
| `<stack>` | 否 | `gap?: number = 2` | 无边框纵向分组（对应 A2UI `Column`） |
| `<column>` | 否 | `gap?: number = 2`, `align?: "start" \| "center" \| "end" \| "stretch"` | 纵向列容器（A2UI `Column` 别名） |
| `<card>` | 否 | `title?: string`, `subtitle?: string`, `padding?: number = 4`, `gap?: number = 3`, `background?: boxBackground` | 带默认边框与阴影的语义卡片（对应 A2UI `Card`） |
| `<grid>` | 否 | `columns?: number = 2`, `gap?: number = 2` | 响应式多列网格（移动端自动折叠为 1 列） |
| `<tabs>` | 是 | `items: ({ id: string, label: string } \| string)[]`, `value: any`, `onChange: (id: string) => void` | 选项卡切换条（配合 `{#if tab === ...}`，对应 A2UI `Tabs`） |
| `<modal>` | 否 | `open: boolean`, `title?: string`, `onClose: () => void` | 模态弹窗容器（对应 A2UI `Modal`） |
| `<divider/>` | 是 | — | 水平分隔线 |
| `<spacer/>` | 是 | `size?: number = 2` | 纵向留白占位（`size * 4px`） |

### 排版与语义标签（Typography）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<title>` | 否 | `size?: "md" \| "lg" \| "xl"` | 显著标题或核心大数字（价格、KPI） |
| `<text>` | 否 | `size?: "sm" \| "md" \| "lg"`, `tone?: textTone` | 正文或语义色文本（`tone="strike"` 用于原价划线） |
| `<caption>` | 否 | — | 辅助小字（SKU、商家、配送提示） |
| `<badge>` | 否 | `tone?: badgeTone` | 胶囊徽标（自营、评分、库存、立省） |
| `<bold>` / `<italic>` / `<code>` | 否 | — | 行内加粗 / 斜体 / 代码 |
| `<list>` / `<item>` | 否 | — | 列表容器与列表项 |
| `<markdown>` | 否 | — | 内嵌 Markdown 区块 |

### 本地交互控件（Interactive Controls，0 次模型调用）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<button>` | 否 | `onClick: () => void`, `block?: boolean`, `tone?: buttonTone`, `submit?: boolean`, `disabled?: boolean`, `once?: boolean`, `loading?: boolean`, `confirm?: string` | 按钮或选项芯片；`once` 支持一次性点击后自动禁用并持久化（校验或动作失败自动解锁重试） |
| `<slider/>` | 是 | `min?: number = 0`, `max?: number = 100`, `step?: number = 1`, `value: number`, `onChange: (v: number) => void`, `label?: string` | 连续数值滑块，原地 DOM 更新不闪烁 |
| `<switch/>` | 是 | `checked: boolean`, `onChange: (v: boolean) => void`, `label?: string` | 整行左右分布滑动开关（优惠券、延保、设置项） |
| `<checkbox/>` | 是 | `checked: boolean`, `onChange: (v: boolean) => void`, `label?: string` | 复选框 |
| `<input/>` | 是 | `value: string`, `onChange: (v: string) => void`, `placeholder?: string`, `label?: string`, `type?: "text" \| "textarea" \| "number" \| "password" \| "email"` | 单行/多行/数字/密码/邮箱输入框（对应 A2UI `TextField`） |
| `<select/>` | 是 | `value: string`, `onChange: (v: string) => void`, `options: (string \| { label, value })[]`, `label?: string` | 下拉选择器 |
| `<choices/>` | 是 | `options: (string \| { label, value })[]`, `value: string \| string[]`, `onChange`, `multiple?: boolean`, `label?: string` | 单选/多选选项芯片组（对应 A2UI `MultipleChoice`） |
| `<datetime/>` | 是 | `value: string`, `onChange: (v: string) => void`, `mode?: "date" \| "time" \| "datetime"`, `label?: string`, `min?: string`, `max?: string` | 日期/时间选择器（对应 A2UI `DateTimeInput`） |
| `<form>` | 否 | `onSubmit?: () => void`, `disabled?: boolean`, `lockOnSubmit?: boolean` | 原生语义表单容器（底层通过 `<fieldset disabled>` 真禁用全子树；`lockOnSubmit` 提交成功后保留原值并自动锁定整张表单） |

### 数据展示（Data Display）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<table>` | 是/否 | `columns: string[]`, `rows: (string \| number)[][]` | 响应式参数对比表（小屏支持横向滚动） |
| `<chart/>` | 是 | `type?: "bar"`, `labels: string[]`, `values: number[]`, `title?: string` | 轻量柱状对比图 |
| `<stat/>` | 是 | `label?: string`, `value: any`, `hint?: string` | KPI 核心指标卡 |
| `<progress/>` | 是 | `value?: number = 0`, `max?: number = 100` | 进度条 |

### 媒体与引用（Media）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<image/>` | 是 | `src: string`, `alt?: string`, `aspectRatio?: string`, `maxWidth?: string` | 受控静态图片（必须来自绑定数据或受信任路径，禁止编造外链） |
| `<AsyncImage/>` | 是 | `query: string`, `aspectRatio?: string`, `maxWidth?: string`, `id?: string` | 服务端异步解析配图：标签闭合即并发搜图，稍后通过 `appData` 补入 |
| `<video/>` | 是 | `src: string`, `poster?: string`, `caption?: string`, `aspectRatio?: string`, `controls?: boolean` | 内联视频播放器（对应 A2UI `Video`） |
| `<audio/>` | 是 | `src?: string`, `title?: string`, `subtitle?: string` | 内联音频播放器卡片（对应 A2UI `AudioPlayer`） |
| `<cite/>` | 是 | `title?: string`, `url?: string`, `domain?: string` | 行内来源引用徽章 |
| `<icon/>` | 是 | `name: iconName`, `inline?: boolean` | 内置轻量图标 |

### 逃生舱（Escape Hatch）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<AppBlock>` | 否（内嵌原始 HTML） | `title?: string`, `height?: number = 260` | 仅用于目录无法表达的 Canvas、SVG 物理模拟、Web Audio 等交互小工具；运行在无同源权限的 `sandbox="allow-scripts"` `srcdoc` iframe 中 |

`<AppBlock>...</AppBlock>` 内部规范：
- 编写自包含的 HTML + `<style>` + `<script>`。
- 严禁发起网络请求（`fetch` / `XMLHttpRequest` / 外链 CDN），iframe 内置 `CSP: default-src 'none'` 已彻底阻断网络。
- 使用宿主注入的主题变量保持视觉统一：`--viz-bg`、`--viz-panel`、`--viz-text`、`--viz-muted`、`--viz-border`、`--viz-accent`。

---

## 8. 权威数据绑定与宿主动作（`GenUI`）

### 服务端只读数据绑定

当宿主通过 `compiler.setBinding("product", data)`（或初始化 `bindings: { product }`）注入工具真值后，该变量会直接出现在运行时作用域中，MDX 应直接引用而非手抄价格或 URL：

```mdx
<title size="lg">${product.title}</title>
<image src={current.img} alt={current.name} aspectRatio="16:10"/>
```

### 宿主动作（`GenUI.*`）

所有本地交互（切 SKU、拖滑块、开关优惠）都只改本地 `useState`，不消耗模型调用。仅在需要宿主副作用时调用 `GenUI`：

| 动作 | 签名 | 用途 |
| --- | --- | --- |
| `GenUI.copy` | `GenUI.copy(text: string)` | 复制报价、摘要或清单到剪贴板 |
| `GenUI.issueNewTurn` | `GenUI.issueNewTurn(prompt: string)` | 携带最新交互状态快照向模型发起下一轮追问 |
| `GenUI.openUrl` | `GenUI.openUrl(url: string)` | 请求宿主打开受信任的外部链接 |

---

## 9. 流式修补机制与表达边界

1. **流式半成品修补（`repairPartial`）**：
   - 未写完的起始标签（如 `<slider min={1`）会被临时丢弃，直到 `>` 到达。
   - `mdx` 模式下，起始标签写完（如 `<box border>`）即隐式闭合，控件可边流边交互。
   - 流式末尾未换行的 `const`/`let`/`var` 半行（如 `const [n, setN] = useS`）会等待换行符到达后再编译，避免中间帧出现 `ReferenceError`。
   - `<AppBlock>` 在 `</AppBlock>` 闭合前会渲染流式占位态。
2. **有意设定的沙箱表达边界**（而非通用任意 React 应用）：
   - 不支持 `import` / `export` 或引入第三方 npm 包。
   - 禁用一切网络、存储、DOM 与定时器全局对象（`fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`BroadcastChannel`、`localStorage`、`sessionStorage`、`indexedDB`、`document`、`window`、`globalThis`、`importScripts`、`setTimeout`、`setInterval`、`eval`、`Function`、`process`、`__proto__`）。
   - 执行受 **800ms 看门狗**保护，死循环会自动回滚或降级为 `fallbackMarkdown`。

---

## 10. 静态校验诊断码（`validateMdx` 与 CLI）

可通过 `kinetui/validate` API 或 `npx kinetui validate <file>` 进行静态校验：

| 诊断码 | 级别 | 含义 |
| --- | --- | --- |
| `outer_code_fence` | `warning` | 全文被 ```` ```mdx ... ``` ```` 代码围栏包裹（`autoFixMdx` 可自动剥离） |
| `unterminated_tag` | `error` | 存在未闭合或不完整的 JSX 标签 |
| `unclosed_block` | `error` | `{#if}`/`{/if}`、`{#each}`/`{/each}` 或 `{@body ...}` 未配对闭合 |
| `unterminated_braced_value` | `error` | `{...}` 或 `${...}` 括号未闭合 |
| `unknown_component` | `error` | 使用了当前 `ComponentCatalog` 中未注册的标签 |
| `unknown_prop` | `error` | 使用了该组件未声明的属性 |
| `invalid_literal` | `error` | 字面量类型与 Schema 的 `kind` 不符（如给 `number` 属性传字符串） |
| `invalid_enum` | `warning` | 字符串字面量不在该属性允许的枚举 `values` 范围内 |
| `js_syntax_error` | `error` | 语句、表达式或编译后 JS 存在语法错误 |
| `forbidden_identifier` | `error` | 在非字符串位置引用了禁用标识符（网络/DOM/存储/定时器等） |
| `duplicate_state_key` | `error` | 多个 `useState` 声明了相同的状态 key |
| `conditional_hook` | `error` | 在 `{#if}` 或 `{#each}` 内部调用了 `useState` |

相关文档：[架构边界说明](./architecture.md) · [OpenAI 服务端示例](../examples/openai-server.ts) · [React 客户端示例](../examples/react-client.tsx)
