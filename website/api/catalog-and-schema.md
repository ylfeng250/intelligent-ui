# 组件目录与 Schema API

导入路径：`kinetui/catalog`（也已聚合在 `kinetui` 与 `kinetui/server`）。

## 组件目录构建

### `CATALOG`
内置 36 个组件的只读默认目录（18/18 Google A2UI Basic Catalog 原语 + 18 项扩展）。

### `defineComponent(spec)` & `extendCatalog(base, additions)`
```ts
import { CATALOG, defineComponent, extendCatalog } from "kinetui/catalog";

const myCatalog = extendCatalog(CATALOG, {
  PriceBadge: defineComponent({
    props: {
      amount: { kind: "number", required: true, min: 0 },
      currency: { kind: "string", values: ["CNY", "USD", "JPY"], default: "CNY" },
    },
    void: true,
    category: "typography",
    description: "带币种的价格徽章",
  }),
});
```

### `defineCatalog(components)`
从零构建完全自定义的精简组件目录。

## 结构化 `PropSchema`

支持 8 种形态及完整静态/运行时校验：

```ts
type PropSchema = {
  kind: "string" | "number" | "boolean" | "function" | "array" | "object" | "union" | "any";
  description?: string;
  required?: boolean;
  default?: unknown;
  values?: readonly (string | number | boolean)[]; // 枚举白名单
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  items?: PropSchema;                              // kind === "array"
  shape?: Record<string, PropSchema>;              // kind === "object"
  oneOf?: readonly PropSchema[];                   // kind === "union"
  validate?: (value: unknown) => true | string;
};
```

## Standard Schema v1 零依赖互操作

### `fromStandardSchema(schema, meta?)`
直接将任意实现了 [Standard Schema v1](https://standardschema.dev/) 规范的 Schema（**Zod v3.24+/v4**、**Valibot**、**ArkType**）转换为 KinetUI `PropSchema`，SDK 本身保持 **0 依赖**：

```ts
import { z } from "zod";
import { fromStandardSchema } from "kinetui/catalog";

const EmailSchema = fromStandardSchema(z.string().email(), {
  description: "有效邮箱地址",
  required: true,
});
```

## 动作目录与查询目录

### `defineAction(spec)` & `defineActionCatalog(map)`
```ts
import { defineActionCatalog } from "kinetui/catalog";

const actions = defineActionCatalog({
  approveOrder: {
    description: "审批通过指定订单",
    confirm: "确认通过该审批？",
    payload: {
      kind: "object",
      required: true,
      shape: { orderId: { kind: "string", required: true } },
    },
  },
});
```

### `defineQuery(spec)` & `defineQueryCatalog(map)`
```ts
import { defineQueryCatalog } from "kinetui/catalog";

const queries = defineQueryCatalog({
  listFlights: {
    description: "按起降城市与日期查询航班列表",
    params: {
      kind: "object",
      shape: {
        from: { kind: "string", required: true },
        to: { kind: "string", required: true },
      },
    },
  },
});
```

将 `actions` / `queries` 同时传给服务端 `buildSystemPrompt({ actionCatalog: actions, queryCatalog: queries })` 与客户端 `createIntelligentUISurface({ actions, queries })`，即可做到**提示词、白名单、参数校验三端完全一致**。
