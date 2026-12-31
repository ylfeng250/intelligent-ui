# 服务端与编译器 API

导入路径：`kinetui/server`（也包含 `kinetui/prompt` 与 `kinetui/validate` 的全部导出）。

## `createStreamCompiler(options?)`

创建增量流式编译器实例，专为嵌入你已有的 Agent 流循环设计。

### `StreamCompilerOptions`

```ts
type StreamCompilerOptions = {
  format?: "mdx" | "dil";                       // 默认 "mdx"
  wireMode?: "compile" | "mdx";                 // 默认 "compile"
  catalog?: ComponentCatalog;                   // 默认 CATALOG
  surfaceId?: string;                           // 可选，默认自动生成
  compileIntervalMs?: number;                   // 节流间隔（ms），默认 65
  bindings?: Record<string, unknown>;           // 初始只读绑定
  resolveAsyncComponent?: AsyncComponentResolver; // <AsyncImage> 服务端解析器
  asyncTimeoutMs?: number;                      // 异步组件超时（ms），默认 6000
  limits?: ResourceLimits;                      // 抗 DoS 源码/AST/节点上限
  onTelemetry?: (event: StreamTelemetryEvent) => void; // 结构化性能/诊断观测钩子
};
```

### 返回的 `StreamCompiler` 方法

| 方法 | 说明 |
| --- | --- |
| `push(delta: string)` | 喂入一段纯文本增量，返回待下发的 `IntelligentUIStreamEvent \| null` |
| `setBinding(name, value)` | 注入只读权威数据绑定（工具返回结果） |
| `pushDataUpdate(bindings)` | 流结束后实时推送最新绑定数据，返回 `kind: "data"` 补丁 |
| `finish()` | 结束流并等待未完成的异步解析，返回尾帧数组 `Promise<IntelligentUIStreamEvent[]>` |
| `getEventsSince(lastSeq)` | 返回 `seq > lastSeq` 的历史缓存帧（最多 512 帧），用于 SSE 断线续传 |
| `toArchive(viewState?)` | 导出标准版本化 `IntelligentUIArchive` 归档对象 |
| `getSource()` | 获取完整原始 MDX 源文本 |
| `getStats()` | 获取增量编译统计（`committedBlocks`、`committedBytes`、`tailBytes` 等） |

## `createIntelligentUIStream(chunks, options?)` & `toSseResponse(stream)`

将任意 `AsyncIterable<string>` 文本流直接包装成标准 `IntelligentUIStreamEvent` 异步迭代器或 Web Standard SSE `Response`：

```ts
import { createIntelligentUIStream, toSseResponse } from "kinetui/server";

const uiStream = createIntelligentUIStream(openaiTextChunks, {
  format: "mdx",
  wireMode: "compile",
});
return toSseResponse(uiStream);
```

## `buildSystemPrompt(options?)`

```ts
type BuildPromptOptions = {
  catalog?: ComponentCatalog;
  format?: "mdx" | "dil";
  locale?: "zh" | "en";               // 未传时自动从 capabilities.locale 推导
  dataBindings?: Record<string, unknown> | DataBindingDoc[];
  actions?: ActionDoc[];
  actionCatalog?: ActionCatalog;      // 自动生成带参数 Schema 的动作说明
  queryCatalog?: QueryCatalog;        // 自动生成只读查询说明
  capabilities?: ClientCapabilities;  // 客户端能力协商（viewport / locale / theme / supportedComponents）
  allowAppBlock?: boolean;
  includeExamples?: boolean;
  extraRules?: string[];
};
```

## `buildModelMessages(messages, stateSnapshots?, options?)`

- 保持所有历史 `assistant` 消息的原始 MDX 文本不动（保护上游 Prompt Cache）。
- 自动剥离内部 `__iui_*` 键与敏感字段（`password` / `secret` / `token` 等）。
- 仅将用户修改过的脏状态（`<genui_state_snapshots>`）与历史工具绑定真值（`<genui_binding_facts>`）追加到最新 `user` 消息末尾，并对 `<`、`>`、`&` 做 Unicode 转义。

## `validateMdx` / `autoFixMdx` / `formatValidationFeedback`

- `validateMdx(source, options?)`: 返回 `{ ok, issues, stats }`
- `autoFixMdx(source, options?)`: 自动剥离外层围栏、修补半成品标签，返回 `{ source, fixes }`
- `formatValidationFeedback(result, locale?)`: 将诊断数组格式化为可直接回喂给 LLM 的自修复提示
