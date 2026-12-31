# 架构边界与增量编译

## 核心原则：专注交互式 MDX 渲染，不绑死上游 Agent 协议

每一个生产级 AI 应用都已经拥有自己的传输协议、思考过程展示、工具调用卡片与鉴权体系。因此，KinetUI 在架构上严格划定了职责边界：

```text
Assistant Message（由你的宿主应用定义协议）
 ├── part[0]: thinking         ──► 宿主自绘 <ThinkingBlock />
 ├── part[1]: tool_call / data ──► 宿主自绘 <ToolCallCard />（同时调用 compiler.setBinding 注入真值）
 ├── part[2]: text / mdx       ──► <IntelligentUISurface />（原位替代 <ReactMarkdown />）
 └── part[3]: sources          ──► 宿主自绘 <SourcesBar />
```

### 职责划分表

| 层级 | 归属 | 核心职责 |
| --- | --- | --- |
| **Agent 与传输层** | 宿主应用 | 调度 LLM 与工具、透传 thinking/tool 帧、会话持久化与权限校验 |
| **目录与提示词** | `kinetui/catalog` + `prompt` | 定义组件 / Action / Query Schema；编译双语 Prompt；构造保护 Prompt Cache 的多轮消息 |
| **增量流式编译器** | `kinetui/server` | 只消费纯文本 `delta` 与只读 `setBinding`，产出带序号的增量补丁、高保真 `fallbackMarkdown` 与存档 |
| **沙箱与 DOM 渲染** | `kinetui/client` | 共享复用 Web Worker 沙箱执行、5 条最小 `UIOp` 原地 DOM 协调、`useQuery` / `onAction` 闭环 |

## 双线路模式：`compile` vs `mdx`

`createStreamCompiler({ wireMode })` 支持两种线路传输模式，共享同一套组件目录、状态模型与零 `eval` 安全保证：

| 对比维度 | `wireMode: "compile"`（默认推荐） | `wireMode: "mdx"`（零 JS 直传） |
| --- | --- | --- |
| 线路载荷 | 结构变更时发送编译后安全程序 + 文本变更仅发送增量 `constants` 差量 | 仅发送修补后的纯 MDX 文本 + `appData`（0 B JS） |
| 客户端开销 | 极低：无需在浏览器重新解析 Markdown/JSX，直接运行 AST 解释器 | 客户端在 Worker 内解析修补后的 MDX 并求值 |
| 增量文字更新 | `kind: "text"` 仅推送变更的常量键值对，零重编译 | 推送最新修补后的 MDX 源文本 |
| 适用场景 | 绝大多数生产应用、长流式输出、跨端渲染器 | 严格要求线路上不传输任何编译代码的场景 |

## 前缀提交式增量流式编译（消除长流 `O(N²)`）

传统流式 Markdown/MDX 编译器每次收到新 token 都要从第 0 个字节重新扫描、解析和编译整篇文档，当单条回复达到 15–30 KB 时，全流累计开销会退化为 `O(N²)`。

KinetUI 在 `src/compiler/incremental.ts` 实现了**前缀提交式增量编译器（`IncrementalCompiler`）**：

1. **可断点续扫的深度-0 状态机**：每次 `push(delta)` 只扫描新增字节，跟踪开放 JSX 标签栈、`{#if}` / `{#each}` 块深度、围栏代码块、行内反引号、`<AppBlock>` 与引号/花括号。
2. **不可变前缀提交**：一旦顶层块安全闭合（如深度-0 空行、闭合顶层标签、闭合控制块、闭合代码围栏、完成的顶层单行 `const`/`let`/`var`），立即编译为不可变 `CommittedBlock`（保留确定性槽位与常量偏移）。
3. **极短活动尾部编译**：后续每个 chunk 只对极短的未提交尾部执行 `repairPartial + parseDil + compileAstFragment`，且通过 `committedVersion + tailStructureFp` 在 `O(tail)` 内判断结构是否变化、计算常量增量。
4. **常驻降级会话**：顶层 `body` 求值环境常驻复用，尾部在子作用域渲染 `fallbackMarkdown`，避免每帧重算全文降级文本。

### 实测性能（32 字符/片，Node 20 编译态纯 ESM）

| 文档规模 | 分片数 | 前缀提交比例 | 增量编译总耗时 | 原全量重编耗时 | 加速比 |
| --- | --- | --- | --- | --- | --- |
| 40 节（~7.7 KB） | 241 chunks | 100% | **12.1 ms** | 81.5 ms | **6.7x** |
| 80 节（~15.4 KB） | 482 chunks | 100% | **11.1 ms** | 252.0 ms | **22.6x** |
| 160 节（~31.1 KB） | 973 chunks | 100% | **25.1 ms** | 956.9 ms | **38.2x** |

你可以通过 `compiler.getStats()` 或 `onTelemetry` 实时观测 `committedBytes`、`tailBytes` 与每帧 `compileMs`。
