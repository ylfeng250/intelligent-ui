# Wire & Runtime Protocol v1.1 规范

> **协议版本**：`PROTOCOL_VERSION = "1.1"` · `CATALOG_VERSION = "1.1.0"`  
> **适用范围**：传输无关的流式 UI 补丁、能力协商、动作闭环、只读响应式查询、表单校验、一次性锁定、归档回放与沙箱安全不变量。

## 1. 流式信封格式（`StreamEvent`）

`createStreamCompiler` / `createIntelligentUIStream` 输出的每一帧都遵循统一信封结构：

```ts
type StreamEvent = {
  o: "add" | "patch" | "done" | "error";
  protocolVersion?: "1.1";
  surfaceId?: string;
  seq?: number; // 单调递增序号，客户端自动丢弃 seq <= lastSeq 的重复帧
  kind?: "create" | "structure" | "text" | "incomplete" | "data" | "done";
  v?: Array<{ p: string; o: "append" | "replace" | "add"; v: unknown }>;
  compiled?: {
    code?: string;                     // 仅在 structure / done 帧下发
    constants: Record<string, string>; // text 帧仅下发变更常量差量
    fallbackMarkdown?: string;         // 高保真纯文本降级
    diagnostics?: Diagnostic[];
    appData?: AppData;
  };
  prepared?: {                         // wireMode: "mdx" 零 JS 模式载荷
    repairedSource: string;
    diagnostics: Diagnostic[];
    recoveryDiagnostics: Diagnostic[];
    appData?: AppData;
    fallbackMarkdown?: string;
  };
  meta?: Record<string, unknown>;
};
```

### 断线续传与归档回放
- **SSE 断线续传**：服务端编译器最多缓存最近 512 帧，重连时调用 `compiler.getEventsSince(lastSeq)` 即可精确补发缺失帧；客户端可通过 `surface.getLastSeq()` 读取最后已应用序号。
- **版本化归档（`IntelligentUIArchive`）**：调用 `compiler.toArchive(viewState)` 导出完整自包含 JSON，后续通过 `surface.loadArchive(archive, { readOnly: true })` 无损回放。

## 2. 沙箱到渲染器的 5 条最小原语（`UIOp`）

无论使用 `compile` 还是 `mdx` 模式，沙箱输出的渲染指令严格收敛为 5 条极简操作（方便移植到 React / Vue / SwiftUI / Compose / Flutter 等任意端）：

```ts
type UIOp =
  | { op: "CREATE"; id: number; type: string; text?: string }
  | { op: "SET"; id: number; props: Record<string, unknown> }
  | { op: "PLACE"; id: number; parent: number; index: number }
  | { op: "REMOVE"; id: number }
  | { op: "TEXT"; id: number; text: string };
```

## 3. 动作信封与持久化幂等（`ActionEnvelope`）

仅当 `inUserDispatch === true`（真实用户点击/提交）时，沙箱才会向上发出动作信封：

```ts
type ActionEnvelope = {
  actionId: string;
  surfaceId: string;
  name: string;
  payload: unknown;
  seq: number;
  timestamp: number;
  userGesture: true;
  idempotencyKey?: string;
  confirm?: string;
};
```

宿主完成或拒绝 `onAction` 后自动回传 `ActionResultPayload`（`status: "ok" | "error" | "cancelled"`）：
- `idempotencyKey` 同时阻止进行中（`pending`）和已完成（`ok`）的重复调用，仅失败或取消后允许重试。
- 已完成状态（`__iui_actions`）、一次性锁（`__iui_locks`）与幂等记录（`__iui_idem`）随 `viewState` 持久化，且 `buildModelMessages` 自动剔除所有 `__iui_*` 内部键。

## 4. 只读查询信封（`QueryRequestEnvelope`）

- 沙箱 → 宿主：`{ queryId, surfaceId, name, params, key, seq, timestamp }`
- 宿主 → 沙箱：`{ queryId, key, name, status: "ok" | "error", data?, error? }`
- 缓存键 `key` 由 `name + canonicalJson(params)` 确定性生成，过期 `queryId` 响应自动丢弃防乱序。

## 5. 可观测性钩子（`onTelemetry`）

`createStreamCompiler({ onTelemetry })` 会在每次 `push` / `finish` / 异步解析事件触发结构化指标：
- `event`: `"push" | "finish" | "async_resolved" | "async_timeout" | "data_update"`
- `compileMs`、`committedBytes`、`tailBytes`、`sourceLength`、`seq`、`kind`
