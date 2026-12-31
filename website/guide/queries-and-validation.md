# 响应式查询与表单校验

## 1. 响应式只读查询 `useQuery`（0 轮模型调用）

传统的生成式 UI 在用户切换筛选条件、排序方式或页码时，往往需要把请求重新发回大模型让它再吐一遍界面，耗时数秒且烧 Token。

KinetUI 原生支持只读响应式查询 **`useQuery(name, params, fallback)`**：当本地 `useState` 变更导致查询参数变化时，沙箱直接通过规范化缓存键触发宿主的 `onQuery` 回调拉取新数据并原地刷新组件——**全程 0 次模型调用**。

### 在 MDX 中使用

```mdx
const [category, setCategory] = useState("all")
const [sort, setSort] = useState("price_asc")
const result = useQuery("searchProducts", { category, sort }, [])

<row gap={2}>
  <select label="分类" value={category} onChange={setCategory} options={["all", "audio", "desk"]}/>
  <select label="排序" value={sort} onChange={setSort} options={[{ label: "价格从低到高", value: "price_asc" }, { label: "评分优先", value: "rating_desc" }]}/>
</row>

{#if result.loading}
  <text tone="muted">正在加载最新列表...</text>
{:else if result.error}
  <text tone="danger">查询失败：${result.error}</text>
  <button onClick={result.refetch}>重试</button>
{:else}
  <table columns={["商品", "价格"]} rows={result.data.map(p => [p.name, "¥" + p.price])}/>
{/if}
```

### 在宿主中注册 `QueryCatalog` 与 `onQuery`

```ts
import { defineQueryCatalog, createIntelligentUISurface } from "kinetui";

const queries = defineQueryCatalog({
  searchProducts: {
    description: "按分类与排序方式检索商品列表",
    params: {
      kind: "object",
      shape: {
        category: { kind: "string", values: ["all", "audio", "desk"] },
        sort: { kind: "string", values: ["price_asc", "rating_desc"] },
      },
    },
  },
});

const surface = createIntelligentUISurface({
  container,
  messageId: "msg_list",
  queries, // 自动执行白名单与参数 Schema 强校验
  async onQuery({ name, params }) {
    if (name === "searchProducts") {
      const res = await fetch(`/api/products?${new URLSearchParams(params as Record<string, string>)}`);
      return res.json();
    }
  },
});
```

### 内置工程保障
- **竞态防乱序**：每次查询生成单调 `queryId`，若用户连续快速切筛选，过期晚到的响应会被静默丢弃。
- **防滥用配额**：单次渲染最多发出 16 次查询（`MAX_QUERIES_PER_RENDER = 16`），且 `QueryCatalog` 强制拦截未注册查询名或非法参数。
- **`compile` / `mdx` 双模式一致**，并且可通过 `buildSystemPrompt({ queryCatalog: queries })` 自动把可用查询文档编译进系统提示词。

---

## 2. 声明式表单校验 `GenUI.validate`

沙箱内置 `GenUI.validate(values, rules, locale?)`，支持在不引入外部库的情况下完成集中式多字段校验并自动门控提交：

```mdx
const [email, setEmail] = useState("")
const [seats, setSeats] = useState(5)
const check = GenUI.validate(
  { email, seats },
  {
    email: { required: true, email: true, message: "请输入有效的工作邮箱" },
    seats: { required: true, numeric: true, min: 1, max: 50 },
  },
  "zh",
)

<form lockOnSubmit onSubmit={() => GenUI.requestQuote({ email, seats }, { validate: check })}>
  <input label="工作邮箱" type="email" value={email} onChange={setEmail} error={check.errors.email}/>
  <slider label="团队人数" min={1} max={50} value={seats} onChange={setSeats}/>
  <button submit block>获取报价</button>
</form>
```

### 支持的校验规则

| 规则 | 类型 | 说明 |
| --- | --- | --- |
| `required` | `boolean` | 非空检查（拦截 `""`、`null`、`undefined`、`[]`） |
| `email` | `boolean` | 标准邮箱格式校验 |
| `url` | `boolean` | 合法 `http(s)` URL 校验 |
| `numeric` | `boolean` | 数值合法性检查 |
| `min` / `max` | `number` | 数值上下界 |
| `minLength` / `maxLength` | `number` | 字符串或数组长度上下界 |
| `pattern` | `string` | 受 ReDoS 安全检查保护的正则校验 |
| `oneOf` | `readonly unknown[]` | 枚举值白名单 |
| `message` | `string` | 自定义错误提示文案 |

将 `{ validate: check }` 传给 `GenUI.<action>(payload, { validate: check })` 后，若 `check.valid === false`，运行时直接阻断提交、置 `GenUI.status(name) === "error"` 并写入 `GenUI.error(name) = check.firstError`，**绝不误触宿主回调**。

---

## 3. 结构化 `PropSchema` 与 Standard Schema v1（零依赖兼容 Zod）

KinetUI 的 `PropSchema` 原生支持嵌套 `array`（`items`）、`object`（`shape`）、`union`（`oneOf`）、`required` 必填检查、范围/长度/正则约束与自定义 `validate`。

如果你项目里已经在用 **Zod (v3.24+/v4)**、**Valibot** 或 **ArkType**，可以通过零依赖适配器 **`fromStandardSchema`** 直接复用现有 Schema，既能校验组件属性，也能校验 `ActionCatalog` / `QueryCatalog` 参数：

```ts
import { z } from "zod";
import { defineActionCatalog, fromStandardSchema } from "kinetui/catalog";

const OrderPayload = z.object({
  sku: z.string().min(3),
  qty: z.number().int().min(1).max(20),
  couponCode: z.string().optional(),
});

const actions = defineActionCatalog({
  submitOrder: {
    description: "提交商品订单",
    confirm: "确认提交此订单？",
    payload: fromStandardSchema(OrderPayload, {
      description: "{ sku: string, qty: number, couponCode?: string }",
      required: true,
    }),
  },
});
```
