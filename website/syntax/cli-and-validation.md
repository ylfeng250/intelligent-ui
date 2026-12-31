# 静态校验与 CLI 工具

KinetUI 在 `kinetui/validate` 中提供纯 TypeScript、零 `eval` 的静态 MDX/DIL 校验器（原生兼容 Cloudflare Workers），并内置零依赖 CLI `kinetui`。

## 1. 编程式校验与自修复重试

```ts
import {
  validateMdx,
  autoFixMdx,
  formatValidationFeedback,
} from "kinetui/validate";

// 1. 一键自动修复常见模型输出瑕疵（剥离外层 ```mdx 围栏、闭合未完成标签等）
const { source, fixes } = autoFixMdx(rawModelOutput);

// 2. 执行完整 AST 语法、目录、必填项、枚举、Hook、资源配额与安全扫描
const result = validateMdx(source, {
  catalog: myCatalog,
  format: "mdx",
  strict: false, // true 时将 warning 也视为失败
  locale: "zh",  // "zh" | "en"
});

if (!result.ok) {
  // 3. 将结构化诊断直接喂回给大模型做 1 轮精准自修复
  const feedback = formatValidationFeedback(result, "zh");
  console.error(feedback);
}
```

## 2. 全部诊断码参考

| 诊断码 | 默认级别 | 说明 |
| --- | --- | --- |
| `outer_code_fence` | warning | 整段输出被外层 ```` ```mdx ```` 代码块包裹（`autoFixMdx` 可自动剥离） |
| `unterminated_tag` | error | JSX 标签未正确闭合 |
| `unclosed_block` | error | `{#if}` / `{#each}` 控制块缺少对应的 `{/if}` / `{/each}` |
| `unknown_component` | error | 使用了未在 Catalog 中注册的组件标签 |
| `unknown_prop` | warning | 组件上写了目录未声明的属性 |
| `missing_required_prop` | error | 缺少 Schema 中标记 `required: true` 的必填属性 |
| `invalid_literal` | error | 字面量类型或结构与 `PropSchema` 不匹配（如 `once="yes"` 应为布尔值） |
| `invalid_enum` | error | 枚举属性的值不在 `DESIGN_TOKENS` / `values` 允许列表中 |
| `js_syntax_error` | error | 表达式或顶层语句存在 JS 语法错误 |
| `forbidden_identifier` | error | 表达式引用了安全黑名单能力（如 `fetch`、`window`、`import()`、`__proto__`） |
| `duplicate_state_key` | error | 同名 `useState` 键被重复声明 |
| `conditional_hook` | error | `useState` / `useQuery` 被放进了 `{#if}` 或 `{#each}` 条件/循环块内部 |
| `resource_limit` | error | 源码大小、AST 嵌套深度或节点总数超过 `ResourceLimits` 安全阈值 |

## 3. 内置 `kinetui` CLI

安装 `kinetui` 后可直接使用 `npx kinetui`：

```bash
# 查看版本号
npx kinetui --version

# 校验本地 MDX 文件（通过退出码 0，失败退出码 1，可直接接入 CI）
npx kinetui validate ./response.mdx

# 从标准输入读取 + 自动修复 + JSON 格式输出
cat response.mdx | npx kinetui validate --stdin --fix --json

# 严格模式校验并直接原地写回修复结果
npx kinetui validate ./card.mdx --fix --write --strict

# 导出由内置目录编译的 System Prompt
npx kinetui prompt --format mdx
```
