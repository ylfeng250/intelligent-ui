# 导出模块总览

`kinetui` 以标准纯 ESM `.js` + `.d.ts` 发布，零运行时依赖，支持按子路径按需导入（完整 Tree-Shaking）：

| 导入路径 | 适用环境 | 核心导出 |
| --- | --- | --- |
| `kinetui` | 全环境 | 聚合导出 `catalog`、`prompt`、`validate`、`server`、`client` 全部符号 |
| `kinetui/catalog` | 服务端 / 客户端 / 共享 | `CATALOG`, `defineCatalog`, `extendCatalog`, `defineComponent`, `DESIGN_TOKENS`, `fromStandardSchema`, `defineAction`, `defineActionCatalog`, `defineQuery`, `defineQueryCatalog` |
| `kinetui/prompt` | 服务端 / Edge | `buildSystemPrompt`, `buildModelMessages` |
| `kinetui/validate` | 服务端 / Edge / CLI | `validateMdx`, `autoFixMdx`, `formatValidationFeedback`, `stripOuterCodeFence` |
| `kinetui/server` | Node 20+ / Workers / Edge | `createStreamCompiler`, `createIntelligentUIStream`, `toSseResponse`, `encodeSseEvent`, `IncrementalCompiler`（同时重导出 `catalog` / `prompt` / `validate`） |
| `kinetui/client` | 浏览器 / SPA / Next.js Client | `createIntelligentUISurface`, `createIntelligentUIConversation`, `detectClientCapabilities`, `parseSseStream`, `createLocalStorageStateAdapter`, `createHttpStateAdapter`, `NativeRenderer`, `RuntimeHost` |
| `kinetui/styles.css` | 浏览器 / CSS | 零依赖默认样式表（含浅色/深色主题、`--iui-*` 变量、表单/卡片/表格/图表样式） |

## 运行时兼容性

- **Node.js**：`>= 20.0.0`（Node 20 LTS / 22 / 24 全矩阵 CI 验证）
- **边缘运行时**：Cloudflare Workers (`workerd`)、Vercel Edge、Deno Deploy、Bun
- **打包器**：Vite 5/6/8、Next.js 15+ (App Router & `vinext`)、Webpack 5、Rollup、esbuild
