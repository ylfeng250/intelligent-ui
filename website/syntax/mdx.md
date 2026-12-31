<script setup lang="ts">
const demoPricing = [
  'const [seats, setSeats] = useState(12)',
  'const [annual, setAnnual] = useState(true)',
  'const [sso, setSso] = useState(false)',
  'const baseUnit = annual ? 23 : 29',
  'const unit = baseUnit + (sso ? 6 : 0)',
  'const monthly = seats * unit',
  'const saved = annual ? seats * 6 * 12 : 0',
  '',
  '## SaaS 团队套餐实时报价',
  '',
  '拖动滑块或切换计费周期，价格在本地沙箱即时重算，**全程 0 次模型调用**。点击右上角「▶ 流式回放」可观察隐式闭合流式渲染过程。',
  '',
  '<card title="KinetUI Enterprise" subtitle="按席位透明计费 · 随时升降配">',
  '  <row gap={2} align="center" justify="between">',
  '    <row gap={2} align="center">',
  '      <badge tone="accent">${annual ? "按年 8 折" : "按月灵活"}</badge>',
  '      {#if seats >= 25}',
  '        <badge tone="warm">含专属技术顾问</badge>',
  '      {/if}',
  '    </row>',
  '    <text tone="muted" size="sm">单价 $${unit} / 席 / 月</text>',
  '  </row>',
  '  <slider min={1} max={100} step={1} value={seats} onChange={setSeats} label="团队席位数"/>',
  '  <switch checked={annual} onChange={setAnnual} label="按年付费（每席每月立省 $6）"/>',
  '  <switch checked={sso} onChange={setSso} label="附加 SAML SSO 与审计日志（+$6 / 席 / 月）"/>',
  '  <divider/>',
  '  <row justify="between" align="baseline">',
  '    <stack gap={1}>',
  '      <title size="xl">$${monthly}/月</title>',
  '      <caption>${seats} 席 × $${unit}${saved > 0 ? " · 每年立省 $" + saved : ""}</caption>',
  '    </stack>',
  '    <button tone="active" onClick={() => GenUI.copy("KinetUI 报价：" + seats + " 席 / $" + monthly + " 每月")}>复制报价单</button>',
  '  </row>',
  '</card>',
].join('\n');

const demoDil = [
  '{@body const [servings, setServings] = DIL.useState(4)}',
  '{@body const flour = servings * 65}',
  '{@body const water = Math.round(flour * 0.62)}',
  '{@body const salt = Math.round(flour * 0.02 * 10) / 10}',
  '',
  '### 手工贝果配方换算（DIL 格式）',
  '',
  '<box border padding={4} gap={3} background="soft">',
  '  <row gap={2} align="center" justify="between">',
  '    <text>制作份数：<bold>{servings} 个</bold></text>',
  '    <row gap={2}>',
  '      <button tone="secondary" onClick={() => setServings(Math.max(1, servings - 1))}>− 减少</button>',
  '      <button tone="active" onClick={() => setServings(Math.min(24, servings + 1))}>+ 增加</button>',
  '    </row>',
  '  </row>',
  '  <table columns={["原料", "精准克重", "配比说明"]} rows={[["高筋面粉", flour + " g", "100% 基准"], ["冰水", water + " g", "62% 含水率"], ["海盐", salt + " g", "2% 调味"]]}/>',
  '</box>',
].join('\n');

const skuBindings = {
  product: {
    name: "AirPulse Studio ANC 旗舰耳机",
    basePrice: 2299,
    listPrice: 2799,
    variants: {
      obsidian: { label: "曜夜黑", sku: "AP-BLK-01", delta: 0, stock: 16 },
      silver: { label: "铂金银", sku: "AP-SLV-02", delta: 0, stock: 4 },
      sand: { label: "暖砂金", sku: "AP-SND-03", delta: 100, stock: 9 },
    },
  },
};

const demoBindingsControl = [
  'const [color, setColor] = useState("obsidian")',
  'const [coupon, setCoupon] = useState(true)',
  'const [qty, setQty] = useState(1)',
  'const current = product.variants[color] || product.variants.obsidian',
  'const safeQty = Math.min(qty, current.stock)',
  'const unit = product.basePrice + current.delta',
  'const total = Math.max(0, unit * safeQty - (coupon ? 150 : 0))',
  '',
  '<card title={product.name} subtitle={"SKU " + current.sku + " · 价格与库存来自服务端只读绑定 product"}>',
  '  <row gap={2} align="center">',
  '    <badge tone="dark">官方自营</badge>',
  '    {#if current.stock <= 5}',
  '      <badge tone="danger">仅剩 ${current.stock} 件</badge>',
  '    {:else if current.stock <= 10}',
  '      <badge tone="warm">库存偏紧（${current.stock} 件）</badge>',
  '    {:else}',
  '      <badge tone="accent">现货充足（${current.stock} 件）</badge>',
  '    {/if}',
  '  </row>',
  '  <row gap={2}>',
  '    <button tone={color === "obsidian" ? "active" : "secondary"} onClick={() => setColor("obsidian")}>曜夜黑</button>',
  '    <button tone={color === "silver" ? "active" : "secondary"} onClick={() => setColor("silver")}>铂金银</button>',
  '    <button tone={color === "sand" ? "active" : "secondary"} onClick={() => setColor("sand")}>暖砂金 +¥100</button>',
  '  </row>',
  '  <switch checked={coupon} onChange={setCoupon} label="使用平台立减券（−¥150）"/>',
  '  <slider min={1} max={current.stock} value={safeQty} onChange={setQty} label="购买数量"/>',
  '  <row justify="between" align="baseline">',
  '    <row gap={2} align="baseline">',
  '      <title size="xl">¥${total}</title>',
  '      <text tone="strike">¥${product.listPrice * safeQty}</text>',
  '    </row>',
  '    <button once tone="active" onClick={() => GenUI.addToCart({ sku: current.sku, qty: safeQty, total })}>加入购物车（防连点）</button>',
  '  </row>',
  '</card>',
].join('\n');

const demoListFilter = [
  'const [cat, setCat] = useState("all")',
  'const [items, setItems] = useState([{ id: "m1", name: "机械键盘", cat: "desk", price: 699, checked: true }, { id: "m2", name: "4K 显示器", cat: "desk", price: 2499, checked: false }, { id: "m3", name: "人体工学椅", cat: "chair", price: 1899, checked: true }, { id: "m4", name: "显示器挂灯", cat: "light", price: 299, checked: false }])',
  'const visible = cat === "all" ? items : items.filter(x => x.cat === cat)',
  'const picked = items.filter(x => x.checked)',
  'const sum = picked.reduce((acc, x) => acc + x.price, 0)',
  'const pct = Math.min(100, Math.round((sum / 3000) * 100))',
  '',
  '<card title="桌面升级采购清单" subtitle="列表 key 渲染 + 凑单满减实时进度">',
  '  <tabs value={cat} onChange={setCat} items={[{ id: "all", label: "全部" }, { id: "desk", label: "桌面外设" }, { id: "chair", label: "座椅" }, { id: "light", label: "照明" }]}/>',
  '  <progress value={pct} max={100} label={"满 ¥3,000 送桌面理线架（当前 ¥" + sum + " / " + pct + "%）"}/>',
  '  <stack gap={2}>',
  '    {#each visible as item, idx}',
  '      <row key={item.id} justify="between" align="center">',
  '        <checkbox checked={item.checked} label={(idx + 1) + ". " + item.name} onChange={(v) => setItems(items.map(x => x.id === item.id ? Object.assign({}, x, { checked: v }) : x))}/>',
  '        <badge tone={item.checked ? "accent" : "neutral"}>¥${item.price}</badge>',
  '      </row>',
  '    {/each}',
  '  </stack>',
  '  <divider/>',
  '  <row justify="between" align="center">',
  '    <text tone="muted">已勾选 ${picked.length} 件</text>',
  '    <title size="lg">合计 ¥${sum}</title>',
  '  </row>',
  '</card>',
].join('\n');

const demoFormLock = [
  'const [name, setName] = useState("林知夏")',
  'const [email, setEmail] = useState("zhixia@example.com")',
  'const [leaveType, setLeaveType] = useState("annual")',
  'const [days, setDays] = useState(2)',
  'const [simulateError, setSimulateError] = useState(false)',
  'const check = GenUI.validate({ name, email }, { name: { required: true, minLength: 2 }, email: { required: true, email: true } }, "zh")',
  'const status = GenUI.status("submitLeave")',
  '',
  '<card title="请假申请单（校验 + 提交后永久锁表）" subtitle="清空邮箱可看表单拦截；勾选「模拟失败」可看自动解锁重试">',
  '  <form lockOnSubmit onSubmit={() => GenUI.submitLeave({ name, email, leaveType, days, simulateError }, { validate: check, idempotencyKey: "leave-demo-01" })}>',
  '    <input label="申请人姓名" value={name} onChange={setName} required error={check.errors.name} placeholder="至少 2 个字"/>',
  '    <input label="通知邮箱" type="email" value={email} onChange={setEmail} required error={check.errors.email} placeholder="name@company.com"/>',
  '    <select label="假期类型" value={leaveType} onChange={setLeaveType} options={[{ value: "annual", label: "年假" }, { value: "sick", label: "病假" }, { value: "personal", label: "事假" }]}/>',
  '    <slider label="请假天数" min={1} max={10} value={days} onChange={setDays}/>',
  '    <switch checked={simulateError} onChange={setSimulateError} label="模拟服务端返回失败（验证失败后自动解锁）"/>',
  '    <row justify="between" align="center">',
  '      <badge tone={status === "ok" ? "accent" : status === "error" ? "danger" : "neutral"}>状态：${status}</badge>',
  '      <button submit tone="active" loading={status === "pending"}>${status === "ok" ? "已提交并锁定" : "提交申请"}</button>',
  '    </row>',
  '  </form>',
  '  {#if status === "error"}',
  '    <text tone="danger" size="sm">错误：${GenUI.error("submitLeave")}</text>',
  '  {/if}',
  '</card>',
].join('\n');

const demoUseQuery = [
  'const [status, setStatus] = useState("all")',
  'const [q, setQ] = useState("")',
  'const res = useQuery("searchOrders", { status, q }, { total: 0, revenue: 0, rows: [] })',
  '',
  '<card title="订单实时筛选（useQuery 响应式只读查询）" subtitle="切换状态或输入关键字（如「上海」「林知夏」），自动触发宿主 onQuery 拉数，0 次模型调用">',
  '  <row gap={2} align="center" justify="between">',
  '    <tabs value={status} onChange={setStatus} items={[{ id: "all", label: "全部" }, { id: "paid", label: "已支付" }, { id: "shipped", label: "已发货" }, { id: "pending", label: "待付款" }]}/>',
  '    <button tone="secondary" onClick={res.refetch}>刷新</button>',
  '  </row>',
  '  <input value={q} onChange={setQ} placeholder="按订单号、客户名或城市搜索（例如：上海 / 1044）"/>',
  '  <grid columns={2} gap={2}>',
  '    <stat label="命中订单数" value={res.loading ? "查询中..." : res.data.total + " 笔"}/>',
  '    <stat label="筛选总金额" value={res.loading ? "..." : "¥" + res.data.revenue}/>',
  '  </grid>',
  '  {#if res.data.rows.length > 0}',
  '    <table columns={["订单号", "客户", "城市", "状态", "金额"]} rows={res.data.rows}/>',
  '  {:else}',
  '    <text tone="muted">没有匹配的订单记录。</text>',
  '  {/if}',
  '</card>',
].join('\n');

const demoMarkdownMix = [
  '## 为什么选择 MDX 而不是纯 JSON？',
  '',
  '在 **KinetUI** 里，普通 *Markdown* 与交互组件自然混排：行内代码 `useState(0)`、[官方文档](https://ylfeng250.github.io/kinetui/) 与 GFM 表格均可直接书写。',
  '',
  '> 提示：围栏代码块内部的泛型 `List<String>` 与 `{}` 不会被误解析为组件标签。',
  '',
  '```ts',
  'function pick<T>(items: Array<T>): T | undefined {',
  '  return items[0];',
  '}',
  '```',
  '',
  '| 维度 | 纯 JSON 协议 | KinetUI MDX |',
  '| --- | --- | --- |',
  '| Token 消耗 | 高（深层嵌套括号） | 低（平均 663 tokens） |',
  '| 本地 0-RTT 状态 | 弱 / 需回服务端 | 原生 `useState` 沙箱 |',
  '| 流式容错 | 易半截断裂 | 起始标签即隐式闭合 |',
].join('\n');
</script>

# MDX / DIL 语法规范（含可交互演示）

本文档是 **KinetUI**（支持 `mdx` 与 `dil` 双格式）的完整权威语法参考，所有规则均与编译器及静态校验器（`src/compiler/*`、`src/shared/catalog.ts`、`src/sdk/validate.ts`）保持逐行一致。

::: tip 本页所有示例均可直接交互、修改源码与流式回放
你可以直接拖动控件、点击 **「▶ 流式回放」** 观察流式隐式闭合，或在下方 **「可编辑源码」** 框中修改 MDX 实时查看渲染结果、状态快照与静态校验诊断。
:::

---

## 1. MDX 与 DIL 两种格式对比

KinetUI 提供两种共用同一套组件目录（36 组件）、同一套 `UIOp` 虚拟树协议与同一套零 `eval` 沙箱的流式优先语法：

| 特性 | `mdx`（默认推荐） | `dil`（经典块格式） |
| --- | --- | --- |
| **顶层 JS / 状态声明** | 行首裸写单行 `const` / `let` / `var` | 使用 `{@body ...}` 显式包裹 |
| **状态 Hook** | `useState(init)` / `useQuery(name, params, fallback)` | `DIL.useState(init)` / `DIL.useQuery(...)` |
| **文本插值** | `${expr}`（同时兼容 `{expr}`） | `{expr}`（同时兼容 `${expr}`） |
| **流式半成品修补** | 起始标签写完即**隐式闭合**（`implicitClose: true`），控件可边流边交互 | 丢弃空的未闭合标签，已有子内容的标签自动补齐闭合 |
| **模型生成准确率** | 最高（实测 `pass@1 = 100%`，更贴近 LLM 预训练分布） | 稳定、显式边界清晰，适合强模板生成场景 |

### 可交互对比：DIL 格式（`{@body ...}`）

<KinetUIDemo title="DIL 格式配方换算器（点击加减实时重算）" format="dil" :code="demoDil" />

---

## 2. 全量 Markdown 混排规范

普通 Markdown 正文可与交互组件在同一条回复中自由混排，编译器会将其统一编译为标准目录原语：

| Markdown 语法 | 编译产物 | 说明与边界保护 |
| --- | --- | --- |
| `#` / `##` / `###` 标题 | `<title size="xl\|lg\|md">` | 自动映射标题层级 |
| 普通段落 | `<text>` | 以空行（`\n\n`）或组件标签自动分段 |
| `**加粗**` / `*斜体*` / `` `行内代码` `` | `<bold>` / `<italic>` / `<code>` | 支持在段落、列表与组件文本内嵌套 |
| `[文本](https://...)` | `<link href="...">` | 自动校验 URL 协议（拦截 `javascript:`）并附带 `noopener` |
| ```` ```lang ... ``` ```` 围栏代码块 | `<codeblock lang code/>` | **完整保护**内部 `<T>` 泛型与 `{}` 花括号，绝不误判为 JSX |
| `> 引用内容` | `<blockquote>` | 高亮引用说明块 |
| GFM 表格（`\| A \| B \|`） | `<table columns rows/>` | 自动转换为响应式表格组件 |
| `-` / `*` / `1.` 列表 | `<list><item>...</item></list>` | 支持多级缩进嵌套 |
| `---` | `<divider/>` | 水平分隔线 |

::: warning 禁止外层代码块包裹
模型**不应**用 ```` ```mdx ... ``` ```` 包裹整条回复。如果模型意外输出了外层围栏，`autoFixMdx()` 会自动剥离，`validateMdx()` 会给出 `outer_code_fence` 警告。
:::

### 可交互演示：Markdown + 泛型代码围栏 + GFM 表格混排

<KinetUIDemo title="完整 Markdown 语法兼容（含 TypeScript 泛型与 GFM 表格）" :code="demoMarkdownMix" />

---

## 3. 状态声明与派生计算（流式前置规则）

在 `mdx` 模式下，将响应式状态与派生变量**写在 JSX 组件之前**，并遵守以下 **4 条核心规则**：

1. **必须位于行首**：以 `const `、`let ` 或 `var ` 开头。
2. **严格单行书写**：解析器按换行符 `\n` 切分裸 JS 声明，因此不要跨行拆开对象字面量或函数块；复杂推导拆成多条单行 `const` 即可。
3. **自动注入稳定 `key`**：`const [seats, setSeats] = useState(12)` 会在编译期自动改写为 `DIL.useState(12, { key: "seats" })`，确保流式增量重编译与刷新页面后，用户已经改动过的值**绝不会被初始值覆盖**（同时完整保留自定义 setter 名称）。
4. **Hook 必须在顶层且唯一**：
   - 禁止在 `{#if}` 或 `{#each}` 内部声明 `useState`（否则 `validateMdx` 报 `conditional_hook` 错误）；
   - 同一条消息内禁止重复使用相同的状态变量名（否则报 `duplicate_state_key` 错误）。

### 可交互演示：多状态联动 + 派生计算 + 流式回放

试着拖动滑块、切换开关，再点右上角 **「▶ 流式回放」** 观察流式渲染效果，或直接修改下方源码里的折扣数字：

<KinetUIDemo title="SaaS 团队套餐实时报价器（useState + 派生计算 + GenUI.copy）" :code="demoPricing" />

---

## 4. 插值、属性写法与安全表达式

### 4.1 文本插值与容错降级（`__dilSafe`）

- 在 Markdown 正文或组件子文本中使用 `${expr}`（推荐）或 `{expr}`：
  ```mdx
  合计：**¥${total}**（共 ${seats} 席位）
  ```
- 编译器会自动将每个动态表达式包裹在 `__dilSafe(() => (...), null)` 中。即便某个可选字段缺失或临时除零抛错，也**只会静默降级当前节点**，绝不会导致整张交互卡片白屏。

### 4.2 组件属性（Props）的 4 种写法

| 写法 | 解析类型 | 示例 |
| --- | --- | --- |
| `prop="文本"` 或 `prop='文本'` | 字符串字面量（`"true"` / `"false"` 自动转布尔） | `tone="accent"`、`label="团队席位数"` |
| `prop`（无 `=`） | 布尔字面量 `true` | `<box border>`、`<button once>`、`<form lockOnSubmit>` |
| `prop={42}` / `prop={true}` / `prop={null}` | 数字 / 布尔 / null 字面量 | `padding={4}`、`columns={2}` |
| `prop={expr}` | 沙箱动态表达式或事件回调 | `value={seats}`、`onClick={() => setSeats(seats + 1)}` |

::: tip 词法自动消歧：比较运算符 `<` 无需刻意加空格
编译器在顶层裸 JS 语句（`const`/`let`/`var`）、`{#if ...}`、属性 `{expr}` 与段落插值 `${expr}` / `{expr}` 内均已跳过 JSX 标签扫描，写 `a<b`、`a<box` 或 `a < b` 均可稳定解析，不会被误判为 JSX 起始标签。
:::

### 4.3 沙箱表达式白名单与禁用清单

| 类别 | 具体项 |
| --- | --- |
| **安全内置能力（允许）** | `Math`、`Number`、`String`、`Boolean`、`Array`、`Object`、`JSON`、`Date`、`Intl`、常用数组/字符串纯方法（`map`/`filter`/`reduce`/`slice`/`includes`/`join`/`toFixed` 等）、`GenUI.*` |
| **严格禁止（静态与运行时双拦截）** | `fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`window`、`self`、`document`、`globalThis`、`localStorage`、`sessionStorage`、`indexedDB`、`postMessage`、`import()`、`importScripts`、`setTimeout`、`setInterval`、`eval`、`Function`、`Proxy`、`Reflect`、`process`、`.constructor`、`__proto__`、`prototype` |
| **抗 DoS 资源配额** | 单次执行步数看门狗（800ms）、最大递归深度 `64`、最大字符串长度 `100,000`、最大数组长度 `10,000`、嵌套量词 ReDoS 正则拦截、`try/catch` 不可吞掉安全或看门狗异常 |

> 你可以现在就试试在任意示例的 **「可编辑源码」** 里写一行 `const x = fetch("https://a.com")`，然后切到 **「静态校验」** 标签查看 `forbidden_identifier` 报错！

---

## 5. 服务端数据绑定与控制流（`{#if}` / `{#each}`）

### 5.1 服务端只读绑定（防止模型编造价格与 URL）

通过 `compiler.setBinding("product", data)`（或初始化 `bindings`）传入工具返回真值后，MDX 可直接读取 `product.basePrice`、`product.variants[color]` 等字段。由于默认启用 `strict-bindings` 策略，图片与外链 URL 只有在绑定真值中出现过才会被放行，彻底杜绝幻觉图片或隐私外传。

### 5.2 条件渲染：`{#if}` / `{:else if}` / `{:else}` / `{/if}`

支持任意多层嵌套与布尔表达式，所有分支共用顶层状态与派生变量。

### 可交互演示：服务端绑定 `product` + 条件库存徽章 + `<button once>`

<KinetUIDemo title="SKU 商品卡（只读绑定 product + {#if} 分支 + <button once> 防连点）" :code="demoBindingsControl" :bindings="skuBindings" />

### 5.3 列表渲染：`{#each list as item, idx}` + 稳定 `key`

```mdx
{#each visible as item, idx}
  <row key={item.id} justify="between" align="center">
    <text>${idx + 1}. ${item.name}</text>
    <badge tone="accent">¥${item.price}</badge>
  </row>
{/each}
```

- 索引变量 `idx` 可选（也可写成 `{#each items as item}`）。
- **强烈建议给列表项加稳定 `key={item.id}`**：列表筛选、排序或前面插入元素时，带 `key` 的原地 DOM 协调会复用原 DOM 节点，输入框与复选框状态绝不串位、绝不失焦。
- 更新数组/对象状态时请使用不可变写法（`items.map(...)`、`items.filter(...)`、`Object.assign({}, x, { checked: v })`）。

### 可交互演示：分类筛选 + `{#each}` 列表 + 满减凑单条

<KinetUIDemo title="桌面升级采购清单（{#each} + key + 实时进度条）" :code="demoListFilter" />

---

## 6. 表单校验、一次性锁定与动作闭环（`GenUI.*`）

所有本地交互（拖滑块、切 SKU、筛选列表）都只在客户端沙箱更新 `useState`。只有在需要宿主副作用（复制、提交表单、发起下单、追问下一轮）时才调用 `GenUI.*`：

| 内置方法 / 属性 | 语法与行为 |
| --- | --- |
| `GenUI.copy(text)` | 请求宿主复制文本到剪贴板 |
| `GenUI.openUrl(url)` | 请求宿主打开受策略校验的外部链接 |
| `GenUI.issueNewTurn(prompt)` | 携带当前脏状态快照，向模型发起下一轮追问 |
| `GenUI.<customAction>(payload, opts?)` | 调用宿主自定义业务动作；`opts` 支持 `{ validate, idempotencyKey, confirm }` |
| `GenUI.validate(values, rules, locale?)` | 沙箱内置表单校验，返回 `{ valid, errors, firstError }`；支持 `required`、`email`、`url`、`numeric`、`min`、`max`、`minLength`、`maxLength`、`pattern`、`oneOf`、`message` |
| `GenUI.status(name)` / `GenUI.error(name)` | 响应式读取某动作状态（`"idle" \| "pending" \| "ok" \| "error"`）与错误信息；成功后自动持久化 |
| `<button once>` | 一次性点击按钮：动作成功后自动永久禁用（校验或服务端失败则自动解锁可重试） |
| `<form lockOnSubmit>` | 提交后锁表：底层使用原生 `<fieldset disabled>` 保留全部表单值并真正禁用所有子控件；失败自动解锁 |

### 可交互演示：请假单（体验校验拦截、锁表、失败自动解锁、Surface 只读切换）

试试下面 3 种操作：
1. 把「通知邮箱」改成非法格式后点提交 → `GenUI.validate` 直接在客户端拦截，不触发宿主动作；
2. 勾选 **「模拟服务端返回失败」** 后点提交 → 触发 `pending → error`，表单**自动解锁**允许修改重试；
3. 取消勾选后再次提交 → `ok` 成功后整张表单通过 `<fieldset disabled>` **保留全部填写值并永久锁定**（也可点击右上角「切换只读态」体验历史消息 `setReadOnly(true)`）。

<KinetUIDemo title="请假申请单（GenUI.validate + <form lockOnSubmit> + idempotencyKey）" :code="demoFormLock" :read-only-toggle="true" />

---

## 7. 响应式只读查询（`useQuery`）

当 UI 需要根据用户的筛选、搜索、分页条件向宿主服务端拉取新数据（且**不需要重新调用大模型**）时，使用顶层 Hook `useQuery`：

```mdx
const res = useQuery("searchOrders", { status, q }, { total: 0, revenue: 0, rows: [] })
```

- **返回值**：只读响应式对象 `{ data, loading, status, error, refetch }`。
- **自动重查与防竞态**：每当参数 `{ status, q }` 的规范化 key 发生变化，运行时自动派发 `QueryRequestEnvelope` 给宿主 `onQuery`；如果连续快速输入，旧请求的过期 `queryId` 响应会被自动丢弃，绝不出现结果乱序闪烁。
- **单帧配额保护**：每帧最多派发 16 个查询，防止异常循环拖垮后端。

### 可交互演示：零 LLM 延迟的订单筛选查询

<KinetUIDemo title="订单实时筛选（useQuery + 过期竞态保护）" :code="demoUseQuery" />

---

## 8. 设计令牌（`DESIGN_TOKENS`）速查

布局间距统一使用 **4px 基准刻度**（`1 = 4px`、`2 = 8px`、`3 = 12px`、`4 = 16px`、`5 = 20px`、`6 = 24px`）。所有枚举属性在编译期和校验期强制检查，越界值触发 `invalid_enum` 诊断：

| 令牌组 | 允许值 |
| --- | --- |
| `padding` / `spacer.size` | 整数刻度 `0` ~ `6`（卡片推荐 `3` 或 `4`） |
| `gap` | 整数刻度 `1` ~ `4` |
| `title.size` | `"md"` \| `"lg"` \| `"xl"` |
| `text.size` | `"sm"` \| `"md"` \| `"lg"` |
| `text.tone` | `"default"` \| `"muted"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"strike"` |
| `badge.tone` | `"neutral"` \| `"accent"` \| `"warm"` \| `"danger"` \| `"dark"` |
| `button.tone` | `"default"` \| `"active"` \| `"secondary"` \| `"ghost"` \| `"danger"` |
| `box.background` / `card.background` | `"card"` \| `"soft"` \| `"accent"` \| `"warm"` \| `"dark"` |
| `row.align` / `column.align` | `"start"` \| `"center"` \| `"end"` \| `"baseline"` \| `"stretch"` |
| `row.justify` | `"start"` \| `"center"` \| `"end"` \| `"between"` |
| `icon.name` | `"check"` \| `"arrow-right"` \| `"star"` \| `"cart"` \| `"tag"` \| `"truck"` \| `"shield"` \| `"heart"` \| `"spark"` \| `"bolt"` \| `"sun"` \| `"cloud"` \| `"pin"` \| `"wifi"` \| `"coffee"` \| `"clock"` \| `"box"` |

---

## 9. 流式半成品修补与常见误区对比

### 9.1 `repairPartial` 流式修补机制

大模型逐 token 输出时，编译器会在每一帧做确定性修补，保证**零白屏、零闪烁**：

1. **未写完的起始标签**（如 `<slider min={1`）：临时截断不输出，直到闭合 `>` 到达；
2. **`mdx` 隐式闭合**：起始标签写完（如 `<card title="报价">`）立刻补全闭合标签，子控件写一个亮一个；
3. **流式末尾未换行的裸 JS 行**（如 `const [n, setN] = useS`）：等待 `\n` 到达后再编译，杜绝中间帧 `ReferenceError`；
4. **`<AppBlock>` 占位态**：在 `</AppBlock>` 完整闭合前自动渲染流式加载占位，不会执行半截 `<script>`。

### 9.2 常见语法误区（正例 vs 反例）

| 场景 | 反例（会被校验拦截或行为异常） | 正例（推荐写法） |
| --- | --- | --- |
| 多行状态声明 | `const cfg = {\n  a: 1\n}` | `const cfg = { a: 1 }`（每条声明严格单行） |
| 列表未加 `key` | `{#each items as item}<row>...</row>{/each}` | `{#each items as item}<row key={item.id}>...</row>{/each}`（防输入框失焦） |
| 条件内写 Hook | `{#if open}\nconst [x, setX] = useState(0)\n{/if}` | 把 `useState` 提升到顶层，仅在 JSX 中用 `{#if open}` |
| 重复状态 key | 两条 `const [x, setX] = useState(...)` | 每个状态使用唯一变量名 |
| 伪造图片外链 | `<image src="https://random.example/a.jpg"/>` | 使用绑定 `<image src={product.img}/>` 或 `<AsyncImage query="..."/>` |
| 整篇包代码围栏 | ```` ```mdx\n...\n``` ```` | 直接输出纯 Markdown + MDX 正文 |

---

## 10. 静态校验诊断码完整参考

通过 `validateMdx()` 或 CLI `npx kinetui validate` 可在发送/落库前捕获以下全部诊断码：

| 诊断码 | 级别 | 含义与处理方式 |
| --- | --- | --- |
| `outer_code_fence` | `warning` | 全文被 ```` ```mdx ```` 包裹；调用 `autoFixMdx()` 自动剥离 |
| `unterminated_tag` | `error` | 存在未闭合或不完整的 JSX 标签 |
| `unclosed_block` | `error` | `{#if}`/`{/if}`、`{#each}`/`{/each}` 或 `{@body ...}` 未配对闭合 |
| `unterminated_braced_value` | `error` | `{...}` 或 `${...}` 花括号未闭合 |
| `unknown_component` | `error` | 使用了当前 `Catalog` 中未注册的标签 |
| `unknown_prop` | `error` | 使用了该组件未声明的属性 |
| `missing_required_prop` | `error` | 缺少 Schema 中标记 `required: true` 的必填属性 |
| `invalid_literal` | `error` | 静态字面量类型与 `PropSchema` 不符（如给 `number` 传字符串） |
| `invalid_enum` | `warning` | 字符串字面量不在允许的枚举 `values` 范围内 |
| `js_syntax_error` | `error` | 顶层语句或表达式存在 JS 语法错误 |
| `forbidden_identifier` | `error` | 引用了沙箱禁用标识符（网络 / DOM / 存储 / `eval` 等） |
| `duplicate_state_key` | `error` | 多个 `useState` 声明了相同的状态变量名 |
| `conditional_hook` | `error` | 在 `{#if}` 或 `{#each}` 控制流内部调用了 `useState` / `useQuery` |
| `resource_limit` | `error` | 超出 `ResourceLimits`（源码长度、AST 嵌套深度或节点数上限） |
