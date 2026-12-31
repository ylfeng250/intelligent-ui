# 生产部署与 Workers 实践

## 1. 托管 `<AppBlock>` 独立沙箱页（推荐）

如果你的生产站点开启了严格的 `Content-Security-Policy`（如 `script-src 'self'`），`<iframe srcdoc>` 会继承父页面的 CSP 导致 `<AppBlock>` 内的 Canvas/SVG 脚本被拦截。

KinetUI 安装包内已附带 `public/iui-sandbox.html`（静态隔离沙箱页）：

1. 将 `node_modules/kinetui/public/iui-sandbox.html` 复制到你应用的静态资源目录（例如 `public/iui-sandbox.html`）。
2. 在前端挂载时指定 `appBlockSandboxUrl: "/iui-sandbox.html"`。
3. 在 HTTP 响应头为 `/iui-sandbox.html` 配置独立的严格沙箱 CSP：

```ts
// next.config.ts 示例
const APP_CSP =
  "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'self'";

const SANDBOX_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
```

::: tip 自动降级保护
即使宿主尚未部署 `/iui-sandbox.html`，渲染器也会在 350 ms 内自动降级为 `srcdoc` 沙箱，不出现永久白框。
:::

## 2. 自定义打包器与 Worker 加载

KinetUI 在打包产物 `dist-sdk/runtime/host.js` 中使用标准静态字面量：

```ts
new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
```

Vite 5/6/8、Webpack 5、Next.js App Router 与 Rollup 均可自动识别并单独打包 Worker。如果你在特殊环境（CDN 托管、微前端、自定义测试宿主）下运行，可通过以下两个选项显式覆盖：

```ts
const surface = createIntelligentUISurface({
  container,
  messageId: "msg_1",
  // 方式 A：指定自定义 Worker 脚本 URL
  workerUrl: "https://cdn.example.com/kinetui-worker.js",
  // 方式 B：完全自定义 Worker 工厂（优先级高于 workerUrl）
  workerFactory: () => new MyCustomWorker(),
});
```

## 3. Cloudflare Workers 部署与免 Key Workers AI

仓库内的 [`examples/next-cloudflare-playground/`](https://github.com/ylfeng250/kinetui/tree/main/examples/next-cloudflare-playground) 是一个完整的生产参考实现（线上地址：[https://kinetui.yelao.workers.dev](https://kinetui.yelao.workers.dev)）：

- **零 `eval` 原生运行在 `workerd`**：`kinetui/server`、`kinetui/prompt`、`kinetui/validate` 不使用任何 Node 私有 API 或 `eval`，直接打包进 Cloudflare Workers。
- **零外部 Key 免费体验**：通过 `cf/config` 声明 `AI: bindings.ai()`，在 Next.js Route Handler 中直接 `import { env } from "cloudflare:workers"` 调用 `@cf/qwen/qwen3.8-27b`（默认关闭思考 `chat_template_kwargs: { enable_thinking: false }` 实现秒级首帧，支持一键开关思考过程与单 IP 限流）。
- **一键部署命令**：

```bash
cd examples/next-cloudflare-playground
npm install
npx cf auth login
npm run build:vinext
npx cf deploy --prebuilt
```

## 4. 生产检查清单

- [ ] 开启 `urlPolicy` 默认值（`allowedMediaOrigins: "strict-bindings"`），严禁外部伪造图片 URL 静默外传状态。
- [ ] 配置 `ActionCatalog` 与 `QueryCatalog` 白名单，防止未声明动作/查询名越权执行。
- [ ] 在 `onAction` 服务端业务接口中做真实用户鉴权与防重校验（不要仅依赖客户端校验）。
- [ ] 为历史对话归档页面传 `readOnly: true`，冻结历史表单与一次性操作按钮。
- [ ] 为 `/api/chat` 与 `/iui-sandbox.html` 配置严格 HTTP 响应头（CSP、SSRF 防护、Rate Limit）。
