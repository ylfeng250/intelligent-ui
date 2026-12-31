# 内置组件目录（36 组件）

内置目录（`CATALOG`）是 **Google A2UI Basic Catalog 全部 18 个基础原语的严格超集**，外加 18 个面向电商、数据分析、表单与对话场景的高频组件。未注册的组件或未声明的属性会被编译器自动剥离并产出诊断。

## 布局容器（Layout）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<box>` | 否 | `border?: boolean`, `padding?: number = 0`, `gap?: number = 2`, `background?: boxBackground`, `radius?: number = 14` | 通用纵向区块/卡片容器 |
| `<row>` | 否 | `gap?: number = 2`, `align?: "start" \| "center" \| "end" \| "baseline" \| "stretch"`, `justify?: "start" \| "center" \| "end" \| "between"` | 横向弹性行（自动换行） |
| `<stack>` | 否 | `gap?: number = 2` | 无边框纵向分组（A2UI `Column`） |
| `<column>` | 否 | `gap?: number = 2`, `align?: "start" \| "center" \| "end" \| "stretch"` | 纵向列容器别名（A2UI `Column`） |
| `<card>` | 否 | `title?: string`, `subtitle?: string`, `padding?: number = 4`, `gap?: number = 3`, `background?: boxBackground` | 语义卡片容器（A2UI `Card`） |
| `<grid>` | 否 | `columns?: number = 2`, `gap?: number = 2` | 响应式多列网格（移动端自动折叠为 1 列） |
| `<tabs>` | 是 | `items: ({ id: string, label: string } \| string)[]`, `value: any`, `onChange: (id: string) => void`, `ariaLabel?: string` | WAI-ARIA 选项卡切换条（支持键盘左右/Home/End 导航） |
| `<modal>` | 否 | `open: boolean`, `title?: string`, `onClose: () => void`, `ariaLabel?: string` | 模态弹窗（支持焦点捕获与 Esc 关闭） |
| `<divider/>` | 是 | — | 水平分隔线 |
| `<spacer/>` | 是 | `size?: number = 2` | 纵向留白占位（`size * 4px`） |

## 排版与语义标签（Typography）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<title>` | 否 | `size?: "md" \| "lg" \| "xl"` | 显著标题或大号 KPI / 价格 |
| `<text>` | 否 | `size?: "sm" \| "md" \| "lg"`, `tone?: textTone` | 正文与语义色文本（`tone="strike"` 原价划线） |
| `<caption>` | 否 | — | 辅助小字（SKU、商家、配送提示） |
| `<badge>` | 否 | `tone?: badgeTone` | 胶囊徽标 |
| `<bold>` / `<italic>` / `<code>` | 否 | — | 行内加粗、斜体、等宽代码 |
| `<codeblock/>` | 是 | `lang?: string`, `code?: string` | 多行代码块（Markdown 代码围栏自动编译至此） |
| `<blockquote>` | 否 | — | 引用块 |
| `<link>` | 否 | `href?: string`, `title?: string` | 安全超链接（拦截 `javascript:` / `vbscript:`） |
| `<list>` / `<item>` | 否 | `list.ordered?: boolean` | 无序/有序嵌套列表 |
| `<markdown>` | 否 | — | 内嵌 Markdown 区块 |

## 本地交互控件（Interactive Controls）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<button>` | 否 | `onClick`, `block?`, `tone?`, `submit?`, `disabled?`, `once?`, `loading?`, `confirm?`, `ariaLabel?` | 按钮或选项芯片；`once` 成功后自动禁用并持久化，`loading` 自动防连点 |
| `<form>` | 否 | `onSubmit?`, `disabled?`, `lockOnSubmit?` | 原生语义表单；底层 `<fieldset disabled>` 真禁用子树，`lockOnSubmit` 提交成功后保留原值并永久锁表 |
| `<slider/>` | 是 | `min?`, `max?`, `step?`, `value`, `onChange`, `label?`, `disabled?`, `helperText?` | 连续数值滑块，原地 DOM 更新零闪烁 |
| `<switch/>` | 是 | `checked`, `onChange`, `label?`, `disabled?`, `required?`, `error?` | 滑动开关（`role="switch"`） |
| `<checkbox/>` | 是 | `checked`, `onChange`, `label?`, `disabled?`, `required?`, `error?` | 复选框 |
| `<input/>` | 是 | `value`, `onChange`, `placeholder?`, `label?`, `type?: "text"\|"textarea"\|"number"\|"password"\|"email"`, `disabled?`, `required?`, `error?`, `helperText?`, `minLength?`, `maxLength?`, `pattern?`, `min?`, `max?`, `sensitive?` | 文本/多行/数字/密码/邮箱输入框；`password` / `sensitive` 自动脱敏 |
| `<select/>` | 是 | `value`, `onChange`, `options`, `label?`, `disabled?`, `required?`, `error?`, `helperText?` | 下拉选择器 |
| `<choices/>` | 是 | `options`, `value`, `onChange`, `multiple?`, `label?`, `disabled?`, `required?`, `error?`, `helperText?` | 单选/多选选项芯片组（A2UI `MultipleChoice`） |
| `<datetime/>` | 是 | `value`, `onChange`, `mode?: "date"\|"time"\|"datetime"`, `label?`, `min?`, `max?`, `disabled?`, `required?`, `error?`, `helperText?` | 日期/时间选择器（A2UI `DateTimeInput`） |

## 数据展示（Data Display）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<table>` | 是/否 | `columns: string[]`, `rows: (string \| number)[][]` | 响应式参数对比表（小屏自动横向滚动） |
| `<chart/>` | 是 | `type?: "bar"`, `labels: string[]`, `values: number[]`, `title?: string` | 轻量柱状对比图 |
| `<stat/>` | 是 | `label?: string`, `value: any`, `hint?: string` | KPI 指标块 |
| `<progress/>` | 是 | `value?: number = 0`, `max?: number = 100`, `label?: string` | 进度条 |

## 媒体、引用与逃生舱

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<image/>` | 是 | `src: string`, `alt?`, `aspectRatio?`, `maxWidth?` | 静态图片（默认遵循 `strict-bindings` URL 策略） |
| `<AsyncImage/>` | 是 | `query: string`, `aspectRatio?`, `maxWidth?`, `id?` | 服务端异步搜图占位，标签闭合即并发解析并补回 `appData` |
| `<video/>` | 是 | `src: string`, `poster?`, `caption?`, `aspectRatio?`, `controls?` | 内联视频播放器（A2UI `Video`） |
| `<audio/>` | 是 | `src?`, `title?`, `subtitle?` | 内联音频卡片（A2UI `AudioPlayer`） |
| `<cite/>` | 是 | `title?`, `url?`, `domain?` | 来源引用徽章 |
| `<icon/>` | 是 | `name: iconName`, `inline?` | 内置轻量矢量图标 |
| `<AppBlock>` | 否（原始 HTML） | `title?`, `height?: number = 260` | 隔离 `sandbox="allow-scripts"` iframe 逃生舱（`CSP: default-src 'none'`），专用于目录外 Canvas / 物理模拟 / 音频可视化 |
