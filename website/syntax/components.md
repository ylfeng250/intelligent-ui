<script setup lang="ts">
const demoLayout = [
  'const [tab, setTab] = useState("overview")',
  'const [open, setOpen] = useState(false)',
  '',
  '<card title="京都鸭川温泉旅馆 · 布局容器组合演示" subtitle="包含 <card>、<grid>、<tabs>、<box>、<row>、<icon> 与 <modal>">',
  '  <tabs value={tab} onChange={setTab} items={[{ id: "overview", label: "房型亮点" }, { id: "amenities", label: "设施清单" }]}/>',
  '  {#if tab === "overview"}',
  '    <grid columns={2} gap={2}>',
  '      <box border padding={3} gap={1} background="soft">',
  '        <row gap={2} align="center"><icon name="pin" inline/><bold>鸭川河畔步行 2 分钟</bold></row>',
  '        <caption>推窗见川景，含私人露天风吕</caption>',
  '      </box>',
  '      <box border padding={3} gap={1} background="accent">',
  '        <row gap={2} align="center"><icon name="coffee" inline/><bold>含怀石双早</bold></row>',
  '        <caption>每日 07:00 – 10:00 客房送餐</caption>',
  '      </box>',
  '    </grid>',
  '  {:else}',
  '    <row gap={2}>',
  '      <badge tone="accent"><icon name="wifi" inline/> 极速 Wi-Fi</badge>',
  '      <badge tone="neutral"><icon name="clock" inline/> 15:00 入住</badge>',
  '      <badge tone="warm"><icon name="shield" inline/> 入住前 48 小时免费取消</badge>',
  '    </row>',
  '  {/if}',
  '  <divider/>',
  '  <row justify="between" align="center">',
  '    <text tone="muted" size="sm">点击右侧按钮体验无障碍焦点捕获弹窗</text>',
  '    <button tone="secondary" onClick={() => setOpen(true)}>查看退改政策</button>',
  '  </row>',
  '  <modal open={open} title="退改与入住政策" onClose={() => setOpen(false)}>',
  '    <stack gap={2}>',
  '      <text>入住前 **48 小时以上** 取消全额退款，不收取任何手续费。</text>',
  '      <text tone="muted" size="sm">支持键盘按 Esc 或点击右上角按钮关闭，关闭后焦点自动回归触发按钮。</text>',
  '      <row justify="end">',
  '        <button tone="active" onClick={() => setOpen(false)}>我知道了</button>',
  '      </row>',
  '    </stack>',
  '  </modal>',
  '</card>',
].join('\n');

const demoControls = [
  'const [checkin, setCheckin] = useState("2026-05-01")',
  'const [room, setRoom] = useState("river")',
  'const [prefs, setPrefs] = useState(["breakfast", "quiet"])',
  'const [nights, setNights] = useState(2)',
  'const [note, setNote] = useState("")',
  'const [agree, setAgree] = useState(true)',
  'const nightPrice = room === "suite" ? 2680 : room === "river" ? 1880 : 1280',
  'const extra = prefs.includes("onsen") ? 300 : 0',
  'const total = (nightPrice + extra) * nights',
  '',
  '<card title="A2UI 交互控件全家桶" subtitle="集成 <datetime>、<select>、<choices multiple>、<slider>、<input>、<checkbox> 与 <button once>">',
  '  <grid columns={2} gap={2}>',
  '    <datetime label="入住日期" mode="date" value={checkin} onChange={setCheckin}/>',
  '    <select label="房型选择" value={room} onChange={setRoom} options={[{ value: "standard", label: "庭院标准间（¥1,280/晚）" }, { value: "river", label: "鸭川景观房（¥1,880/晚）" }, { value: "suite", label: "私汤套房（¥2,680/晚）" }]}/>',
  '  </grid>',
  '  <choices label="入住偏好（多选）" multiple value={prefs} onChange={setPrefs} options={[{ value: "breakfast", label: "双人怀石早餐" }, { value: "quiet", label: "高楼层安静房" }, { value: "onsen", label: "加购私人包场风吕 (+¥300/晚)" }]}/>',
  '  <slider label="入住晚数" min={1} max={7} value={nights} onChange={setNights}/>',
  '  <input label="特殊备注" value={note} onChange={setNote} placeholder="例如：预计 21:00 后到店"/>',
  '  <checkbox checked={agree} onChange={setAgree} label="已阅读并同意旅馆入住须知"/>',
  '  <divider/>',
  '  <row justify="between" align="center">',
  '    <title size="xl">¥${total}</title>',
  '    <button once tone="active" disabled={!agree} onClick={() => GenUI.bookHotel({ checkin, room, prefs, nights, note, total })}>确认预订（一次性锁定）</button>',
  '  </row>',
  '</card>',
].join('\n');

const demoDataViz = [
  'const [quarter, setQuarter] = useState("Q4")',
  'const labels = ["10月", "11月", "12月"]',
  'const values = quarter === "Q4" ? [420, 560, 740] : [310, 380, 445]',
  'const sum = values[0] + values[1] + values[2]',
  'const target = quarter === "Q4" ? 1800 : 1200',
  'const pct = Math.min(100, Math.round((sum / target) * 100))',
  '',
  '<card title="业务指标与可视化面板" subtitle="切换季度时 <stat>、<progress>、<chart> 与 <table> 同步刷新">',
  '  <tabs value={quarter} onChange={setQuarter} items={[{ id: "Q3", label: "Q3 季度" }, { id: "Q4", label: "Q4 季度" }]}/>',
  '  <grid columns={3} gap={2}>',
  '    <stat label="季度总营收" value={"¥" + sum + "k"} hint={"目标 ¥" + target + "k"}/>',
  '    <stat label="目标完成率" value={pct + "%"} hint={pct >= 90 ? "超额达标" : "稳步推进"}/>',
  '    <stat label="峰值单月" value={"¥" + Math.max(values[0], values[1], values[2]) + "k"} hint="环比 +32%"/>',
  '  </grid>',
  '  <progress value={pct} max={100} label={"季度 KPI 完成进度（" + pct + "%）"}/>',
  '  <chart type="bar" title={quarter + " 月度营收对比（千元）"} labels={labels} values={values}/>',
  '  <table columns={["月份", "营收", "占比"]} rows={[[labels[0], "¥" + values[0] + "k", Math.round(values[0] * 100 / sum) + "%"], [labels[1], "¥" + values[1] + "k", Math.round(values[1] * 100 / sum) + "%"], [labels[2], "¥" + values[2] + "k", Math.round(values[2] * 100 / sum) + "%"]]}/>',
  '</card>',
].join('\n');

const demoAppBlock = [
  '### `<AppBlock>` 隔离沙箱逃生舱演示',
  '',
  '下方动画运行在无同源权限的 `sandbox="allow-scripts"` iframe 中（`CSP: default-src \'none\'` 彻底阻断外网请求），自动继承文档浅色/深色主题变量：',
  '',
  '<AppBlock title="交互式谐波波形可视化（Canvas 逃生舱）" height={220}>',
  '<sty' + 'le>',
  '  body { margin: 0; padding: 12px; font-family: system-ui, sans-serif; background: var(--viz-bg, #fff); color: var(--viz-text, #0f172a); }',
  '  .bar { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; font-size: 13px; }',
  '  canvas { width: 100%; height: 155px; display: block; border-radius: 10px; background: var(--viz-panel, #f8fafc); border: 1px solid var(--viz-border, rgba(15,23,42,.1)); }',
  '</sty' + 'le>',
  '<div class="bar">',
  '  <label>频率 <input id="freq" type="range" min="1" max="8" value="3" /></label>',
  '  <label>振幅 <input id="amp" type="range" min="10" max="55" value="36" /></label>',
  '</div>',
  '<canvas id="c" width="600" height="155"></canvas>',
  '<scr' + 'ipt>',
  '  const c = document.getElementById("c");',
  '  const ctx = c.getContext("2d");',
  '  const freqEl = document.getElementById("freq");',
  '  const ampEl = document.getElementById("amp");',
  '  let t = 0;',
  '  function draw() {',
  '    const w = c.width, h = c.height;',
  '    ctx.clearRect(0, 0, w, h);',
  '    const accent = getComputedStyle(document.documentElement).getPropertyValue("--viz-accent").trim() || "#0d9488";',
  '    const f = Number(freqEl.value), a = Number(ampEl.value);',
  '    ctx.beginPath();',
  '    for (let x = 0; x <= w; x += 3) {',
  '      const y = h / 2 + Math.sin((x / w) * Math.PI * 2 * f + t) * a * Math.cos((x / w) * Math.PI + t * 0.4);',
  '      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);',
  '    }',
  '    ctx.strokeStyle = accent;',
  '    ctx.lineWidth = 3;',
  '    ctx.stroke();',
  '    t += 0.04;',
  '    requestAnimationFrame(draw);',
  '  }',
  '  draw();',
  '</scr' + 'ipt>',
  '</AppBlock>',
].join('\n');
</script>

# 内置组件目录（36 组件 · 含实时演示）

内置目录（`CATALOG`）是 **Google A2UI Basic Catalog 全部 18 个基础原语的严格超集**，外加 18 个面向电商、数据分析、表单与对话场景的高频组件。未注册的组件或未声明的属性会被编译器自动剥离并产出诊断。

---

## 1. 布局容器（Layout）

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

### 实时演示：布局容器与无障碍弹窗

<KinetUIDemo title="布局组合（card / grid / tabs / box / icon / modal）" :code="demoLayout" />

---

## 2. 排版与语义标签（Typography）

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

---

## 3. 本地交互控件（Interactive Controls）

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

### 实时演示：A2UI 交互控件全家桶

<KinetUIDemo title="日期 + 下拉 + 多选芯片 + 滑块 + 输入框 + 一次性按钮" :code="demoControls" />

---

## 4. 数据展示（Data Display）

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<table>` | 是/否 | `columns: string[]`, `rows: (string \| number)[][]` | 响应式参数对比表（小屏自动横向滚动） |
| `<chart/>` | 是 | `type?: "bar"`, `labels: string[]`, `values: number[]`, `title?: string` | 轻量柱状对比图 |
| `<stat/>` | 是 | `label?: string`, `value: any`, `hint?: string` | KPI 指标块 |
| `<progress/>` | 是 | `value?: number = 0`, `max?: number = 100`, `label?: string` | 进度条 |

### 实时演示：KPI 指标 + 进度条 + 柱状图 + 数据表联动

<KinetUIDemo title="季度业务仪表盘（stat / progress / chart / table）" :code="demoDataViz" />

---

## 5. 媒体、引用与 `<AppBlock>` 逃生舱

| 组件 | 自闭合 | 属性（Props） | 说明 |
| --- | --- | --- | --- |
| `<image/>` | 是 | `src: string`, `alt?`, `aspectRatio?`, `maxWidth?` | 静态图片（默认遵循 `strict-bindings` URL 策略） |
| `<AsyncImage/>` | 是 | `query: string`, `aspectRatio?`, `maxWidth?`, `id?` | 服务端异步搜图占位，标签闭合即并发解析并补回 `appData` |
| `<video/>` | 是 | `src: string`, `poster?`, `caption?`, `aspectRatio?`, `controls?` | 内联视频播放器（A2UI `Video`） |
| `<audio/>` | 是 | `src?`, `title?`, `subtitle?` | 内联音频卡片（A2UI `AudioPlayer`） |
| `<cite/>` | 是 | `title?`, `url?`, `domain?` | 来源引用徽章 |
| `<icon/>` | 是 | `name: iconName`, `inline?` | 内置轻量矢量图标 |
| `<AppBlock>` | 否（原始 HTML） | `title?`, `height?: number = 260` | 隔离 `sandbox="allow-scripts"` iframe 逃生舱（`CSP: default-src 'none'`），专用于目录外 Canvas / 物理模拟 / 音频可视化 |

### 实时演示：`<AppBlock>` 隔离沙箱 Canvas 动画

<KinetUIDemo title="AppBlock 隔离 iframe 逃生舱（拖动频率/振幅实时绘制）" :code="demoAppBlock" />
