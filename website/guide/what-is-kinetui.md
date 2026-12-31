# 什么是 KinetUI

**KinetUI**（npm 包名 `kinetui`）是一个受 ChatGPT Intelligent UI 启发的**开源流式 Markdown / MDX 生成式 UI 协议与零 `eval` 沙箱 SDK**。

它解决的核心问题非常明确：

> 当大模型不再只输出静态文本，而是需要在回答里直接长出**价格计算器、SKU 商品卡、实时筛选表格、可校验表单、日期预订卡、甚至自定义 Canvas 动画**时，如何做到：
> 1. **省 Token、模型写得准**（自然 Markdown 与 JSX 在同一流内无缝混排）
> 2. **拖滑块 / 切选项 0 延迟、0 次模型调用**（本地状态在沙箱内即时重算）
> 3. **绝对安全且零 `eval`**（无需放宽 CSP，原生跑在浏览器 Web Worker 与 Cloudflare Workers）
> 4. **不绑架你的 Agent 框架**（原位替代 `<ReactMarkdown />`，不接管你的 thinking / tool 协议）

## 核心设计理念

1. **单一事实来源（Single Source of Truth）**
   组件目录（`CATALOG`）、动作目录（`ActionCatalog`）、查询目录（`QueryCatalog`）只定义一次，自动驱动：
   - System Prompt 编译（`buildSystemPrompt`）
   - 流式增量编译与属性校验（`createStreamCompiler` / `compileDil`）
   - 静态校验与 CLI 门禁（`validateMdx` / `npx kinetui validate`）
   - 客户端沙箱与 DOM 渲染（`createIntelligentUISurface`）

2. **流式优先，告别白屏**
   - 顶层 `useState` / `useQuery` 与派生表达式前置，流式半成品修补器（`repairPartial`）在起始标签写完后立刻隐式闭合，用户无需等全文输出完毕就能实时点击交互。
   - 内置前缀提交式增量编译器（`IncrementalCompiler`），31 KB 长流提速 **38.2x**。

3. **Prompt Cache 友好与隐私保护**
   - 多轮对话中，历史助手消息的原始 MDX **一字不改**（完整命中上游 LLM Prompt Cache）。
   - 仅将用户实际修改过的非敏感脏状态（自动脱敏密码与敏感输入、过滤内部锁键、转义 XML 分隔符）附在最新用户轮末尾，并保留历史工具绑定真值。

## 与主流开源方案对比

| 维度 | **KinetUI (`kinetui`)** | Google A2UI | Vercel `json-render` | Thesys OpenUI |
| --- | --- | --- | --- | --- |
| 描述格式 | **流式 MDX + `useState`**（兼容 DIL） | JSONL 扁平邻接表 | JSON / JSON Patch | 紧凑 DSL (`openui-lang`) |
| 正文与 UI 混排 | **同一流内原生 Markdown + JSX 混排** | 独立 Surface 消息 | 组件树 | DSL 树 |
| 本地交互（0 模型调用） | **内置 `useState` + 派生算式 + `useQuery`** | JSON Pointer 数据模型 | 状态绑定 | 有限状态 |
| 防重复提交与锁定 | **`<button once>` / `<form lockOnSubmit>` / `readOnly`** | 需宿主自建 | 需宿主自建 | 需宿主自建 |
| Schema 生态 | **内置结构化 Schema + 零依赖 Standard Schema v1（Zod/Valibot/ArkType）** | JSON Schema | 强依赖 Zod | 内置组件库 |
| 静态校验与 CLI | **`validateMdx` / `autoFixMdx` / `npx kinetui`** | Schema 重试 | `validateSpec` | 解析器校验 |
| 逃生舱能力 | **`<AppBlock>` 独立沙箱 iframe** | 自定义组件注册 | 自定义组件注册 | 自定义组件注册 |
| 运行时依赖 | **0 依赖（Node 20 LTS+）** | 框架适配器 | React + Zod | React + 运行时 |

## 实测基准（12 题真模型评测）

仓库内置了 12 道覆盖表单、仪表盘、电商商品卡、酒店预订、核对清单与纯问答克制的评测集（`scripts/eval-benchmark.ts`）：

| 指标 | 结果 |
| --- | --- |
| **严格 `pass@1`**（目录校验 + 编译 + 渲染 + 交互） | **100%（12 / 12）** |
| **白屏率** | **0%（0 / 12）** |
| **平均输出 Token** | **663 tokens**（`simple-table` 450、`contact-form` 639、`dashboard` 653） |
| **服务端单次编译延迟** | **0.16 ms / chunk** |
| **24 字符切碎流式崩溃数** | **0** |

下一步：[快速开始 →](/guide/getting-started)
