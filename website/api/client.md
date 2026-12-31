# 客户端与渲染器 API

导入路径：`kinetui/client`（样式表：`kinetui/styles.css`）。

## `createIntelligentUISurface(options)`

创建并挂载单个交互式 UI Surface（多张卡片自动复用同一个共享 Web Worker 沙箱）。

### `SurfaceOptions`

```ts
type SurfaceOptions = {
  container: HTMLElement;                // 挂载容器（建议带 class="dil-root"）
  messageId: string;                     // 稳定消息 ID（用于持久化与状态快照键）
  catalog?: ComponentCatalog;            // 扩展目录（wireMode: "mdx" 时必需）
  actions?: ActionCatalog;               // 动作白名单与参数 Schema 校验门控
  queries?: QueryCatalog;                // 只读查询白名单与参数 Schema 校验门控
  components?: Record<string, CustomComponentRenderer>; // 自定义或覆写组件渲染器
  stateAdapter?: ViewStateAdapter;       // 持久化适配器（localStorage / HTTP / 自定义）
  urlPolicy?: UrlPolicy;                 // 默认 "strict-bindings" 防外传策略
  appBlockSandboxUrl?: string;           // <AppBlock> 隔离沙箱页 URL（默认 "/iui-sandbox.html"）
  workerUrl?: string | URL;              // 自定义 Worker 脚本 URL
  workerFactory?: () => Worker;          // 自定义 Worker 工厂（优先于 workerUrl）
  onConfirm?: (message: string) => boolean; // 自定义二次确认钩子
  readOnly?: boolean;                    // 初始只读模式（冻结全部交互控件并保留原值）
  timeoutMs?: number;                    // 看门狗超时（ms），默认 800
  onAction?: (action: IntelligentUIAction) => unknown | Promise<unknown>;
  onQuery?: (request: QueryRequestEnvelope) => unknown | Promise<unknown>;
  onStateChange?: (messageId: string, state: Record<string, unknown>) => void;
  onOps?: (ops: UIOp[], meta: { renderMs: number; opCount: number }) => void;
  onError?: (message: string) => void;
};
```

### `IntelligentUISurface` 实例方法

| 方法 / 属性 | 说明 |
| --- | --- |
| `hydrate()` | 异步从 `stateAdapter` 加载已保存的视图状态（含输入值、一次性锁与已完成动作状态） |
| `pushEvent(event)` | 喂入一条 `StreamEvent` 增量补丁（按 `event.seq` 自动去重） |
| `updateBindings(bindings)` | 在客户端直接更新只读绑定数据（即使流已结束仍可实时刷新价格/库存） |
| `loadArchive(archive, opts?)` | 渲染服务端导出的 `IntelligentUIArchive`，支持 `{ readOnly?: boolean }` |
| `consumeSseResponse(res, signal?)` | 直接消费标准 SSE `Response` 并驱动本 Surface |
| `setReadOnly(readOnly: boolean)` | 运行中动态切换整卡只读/可编辑状态 |
| `isReadOnly()` | 返回当前是否处于只读锁定态 |
| `getState()` / `getDirtyState()` | 获取当前公开非敏感状态 / 仅用户改动过的脏状态 |
| `getLastSeq()` | 获取最后应用的事件序号（用于 SSE 重连续传） |
| `destroy()` | 释放 DOM、卸载自定义组件并回收共享 Worker 槽位 |

## `createIntelligentUIConversation()`

管理同一会话中的多条消息 Surface：
- `mount(options)`：按 `messageId` 挂载（同名自动清理旧实例）
- `get(messageId)`：获取指定 Surface
- `getStateSnapshots()`：汇总当前会话所有 Surface 的脏非敏感状态快照，直接传给服务端 `buildModelMessages`
- `destroyAll()`：销毁全部 Surface

## 辅助工具

- `detectClientCapabilities(overrides?)`：自动采集 `viewport`（`mobile`/`tablet`/`desktop`）、`locale`、`theme`（`light`/`dark`）与 `reducedMotion`。
- `createLocalStorageStateAdapter(prefix?)`：基于浏览器 `localStorage` 的开箱持久化适配器。
- `createHttpStateAdapter(endpoint, opts?)`：基于 `GET/POST` 接口的服务端持久化适配器。
- `parseSseStream(response, signal?)`：标准 SSE 流解析异步生成器。
