import type { ComponentCatalog, ComponentSchema, PropSchema } from "./types.ts";

const str = (description?: string, values?: readonly string[]): PropSchema => ({
  kind: "string",
  optional: true,
  ...(description ? { description } : {}),
  ...(values ? { values } : {}),
});
const num = (description?: string, def?: number): PropSchema => ({
  kind: "number",
  optional: true,
  ...(description ? { description } : {}),
  ...(def !== undefined ? { default: def } : {}),
});
const bool = (description?: string): PropSchema => ({
  kind: "boolean",
  optional: true,
  ...(description ? { description } : {}),
});
const fn = (description?: string): PropSchema => ({
  kind: "function",
  optional: true,
  ...(description ? { description } : {}),
});
const any = (description?: string): PropSchema => ({
  kind: "any",
  optional: true,
  ...(description ? { description } : {}),
});
const arr = (items: PropSchema, description?: string): PropSchema => ({
  kind: "array",
  optional: true,
  items,
  ...(description ? { description } : {}),
});
const obj = (shape: Record<string, PropSchema>, description?: string): PropSchema => ({
  kind: "object",
  optional: true,
  shape,
  ...(description ? { description } : {}),
});
const union = (oneOf: readonly PropSchema[], description?: string): PropSchema => ({
  kind: "union",
  optional: true,
  oneOf,
  ...(description ? { description } : {}),
});

const OPTION_ITEM_SCHEMA = union([
  str(),
  obj({ label: str(), value: { kind: "string", required: true } }),
]);
const TAB_ITEM_SCHEMA = union([
  str(),
  obj({ id: { kind: "string", required: true }, label: str() }),
]);

export const DESIGN_TOKENS = {
  spacingUnitPx: 4,
  paddingScale: [0, 1, 2, 3, 4, 5, 6] as const,
  gapScale: [1, 2, 3, 4] as const,
  titleSizes: ["md", "lg", "xl"] as const,
  textSizes: ["sm", "md", "lg"] as const,
  textTones: ["default", "muted", "accent", "warm", "danger", "strike"] as const,
  badgeTones: ["neutral", "accent", "warm", "danger", "dark"] as const,
  buttonTones: ["default", "active", "secondary", "ghost", "danger"] as const,
  boxBackgrounds: ["card", "soft", "accent", "warm", "dark"] as const,
};

export const CATALOG: ComponentCatalog = {
  fragment: {
    props: {},
    allowChildren: true,
    category: "layout",
    description: "无包装分组容器（内部自动使用，一般无需手写）。",
  },
  box: {
    props: {
      border: bool("显示细边框与卡片圆角"),
      padding: num("内边距刻度，1 = 4px，卡片推荐 3 或 4", 0),
      gap: num("子元素纵向间距刻度，1 = 4px", 2),
      background: str("语义底色令牌", DESIGN_TOKENS.boxBackgrounds),
      radius: num("自定义圆角像素，默认 14", 14),
    },
    allowChildren: true,
    category: "layout",
    description: "纵向卡片/区块容器，适合包裹商品卡、报价面板、提示条。",
    example: `<box border padding={4} gap={3} background="card">...</box>`,
  },
  row: {
    props: {
      gap: num("子元素横向间距刻度，1 = 4px", 2),
      align: str("交叉轴对齐", ["start", "center", "end", "baseline", "stretch"]),
      justify: str("主轴对齐，between 常用于左右两端分布", ["start", "center", "end", "between"]),
    },
    allowChildren: true,
    category: "layout",
    description: "横向弹性排布行（自动换行），用于标签组、价格行、按钮组。",
    example: `<row justify="between" align="center" gap={2}>...</row>`,
  },
  stack: {
    props: { gap: num("纵向间距刻度，1 = 4px", 2) },
    allowChildren: true,
    category: "layout",
    description: "无边框纵向分组容器（对应 A2UI Column）。",
  },
  column: {
    props: { gap: num("纵向间距刻度，1 = 4px", 2), align: str("横向对齐", ["start", "center", "end", "stretch"]) },
    allowChildren: true,
    category: "layout",
    description: "纵向列容器（A2UI Column 兼容别名）。",
  },
  card: {
    props: {
      title: str("可选卡片标题"),
      subtitle: str("可选卡片副标题"),
      padding: num("内边距刻度，默认 4", 4),
      gap: num("纵向间距刻度，默认 3", 3),
      background: str("底色令牌", DESIGN_TOKENS.boxBackgrounds),
    },
    allowChildren: true,
    category: "layout",
    description: "带默认边框与阴影的语义卡片容器（对应 A2UI Card）。",
    example: `<card title="订单摘要" subtitle="顺丰次日达">...</card>`,
  },
  tabs: {
    props: {
      items: arr(TAB_ITEM_SCHEMA, "标签项数组：{ id: string, label: string }[] 或 string[]"),
      value: any("当前激活的 tab id"),
      onChange: fn("切换回调 (tabId: string) => void"),
      ariaLabel: str("选项卡无障碍名称"),
    },
    void: true,
    category: "layout",
    description: "选项卡切换条（对应 A2UI Tabs），配合 {#if tab === ...} 切换多面板内容。",
    example: `<tabs value={tab} onChange={setTab} items={[{ id: "info", label: "概览" }, { id: "spec", label: "参数" }]}/>`,
  },
  modal: {
    props: {
      open: any("布尔状态，控制弹窗显示/隐藏"),
      title: str("弹窗标题"),
      onClose: fn("关闭弹窗回调 () => void"),
      ariaLabel: str("无障碍对话框标题"),
    },
    allowChildren: true,
    category: "layout",
    description: "模态弹窗容器（对应 A2UI Modal），支持焦点捕获与 Esc 关闭。",
    example: `<modal open={showPolicy} title="退改政策" onClose={() => setShowPolicy(false)}>...</modal>`,
  },
  grid: {
    props: {
      columns: num("桌面端列数（2 或 3），移动端自动折叠为 1 列", 2),
      gap: num("网格间距刻度，1 = 4px", 2),
    },
    allowChildren: true,
    category: "layout",
    description: "响应式多列网格，适合天气对比或多商品卡货架。",
    example: `<grid columns={3} gap={3}>...</grid>`,
  },
  divider: {
    props: {},
    void: true,
    category: "layout",
    description: "水平分隔线。",
  },
  spacer: {
    props: { size: num("纵向留白刻度，1 = 4px", 2) },
    void: true,
    category: "layout",
    description: "纵向空白占位。",
  },
  title: {
    props: { size: str("字号令牌", DESIGN_TOKENS.titleSizes) },
    allowChildren: true,
    category: "typography",
    description: "显著标题或核心大数字（如价格、指标值）。",
    example: `<title size="xl">¥\${total}</title>`,
  },
  text: {
    props: {
      size: str("字号令牌", DESIGN_TOKENS.textSizes),
      tone: str("语义色/划线样式，strike 用于原价划线", DESIGN_TOKENS.textTones),
    },
    allowChildren: true,
    category: "typography",
    description: "正文或带语义色的文本行。",
  },
  caption: {
    props: {},
    allowChildren: true,
    category: "typography",
    description: "辅助说明小字（SKU、商家信息、配送提示）。",
  },
  bold: { props: {}, allowChildren: true, category: "typography", description: "行内加粗。" },
  italic: { props: {}, allowChildren: true, category: "typography", description: "行内斜体。" },
  code: { props: {}, allowChildren: true, category: "typography", description: "行内等宽代码。" },
  codeblock: {
    props: {
      lang: str("代码语言标识，如 ts、json、bash"),
      code: str("多行代码内容"),
    },
    void: true,
    category: "typography",
    description: "多行代码围栏块（Markdown ``` 代码块自动编译为此组件）。",
  },
  blockquote: {
    props: {},
    allowChildren: true,
    category: "typography",
    description: "引用说明块（Markdown > 引用自动编译为此组件）。",
  },
  link: {
    props: {
      href: str("安全链接地址（https / http / mailto / 站内相对路径）"),
      title: str("可选悬停说明"),
    },
    allowChildren: true,
    category: "typography",
    description: "行内超链接（Markdown [文本](url) 自动编译为此组件）。",
  },
  badge: {
    props: { tone: str("标签色调", DESIGN_TOKENS.badgeTones) },
    allowChildren: true,
    category: "typography",
    description: "胶囊徽标（自营、评分、库存告急、优惠立省）。",
    example: `<badge tone="accent">★ 4.9</badge>`,
  },
  list: {
    props: { ordered: bool("是否有序编号列表") },
    allowChildren: true,
    category: "typography",
    description: "无序/有序列表容器（支持嵌套子列表）。",
  },
  item: { props: {}, allowChildren: true, category: "typography", description: "列表项。" },
  markdown: { props: {}, allowChildren: true, category: "typography", description: "内嵌 Markdown 区块。" },
  slider: {
    props: {
      min: num("最小值", 0),
      max: num("最大值", 100),
      step: num("步进", 1),
      value: any("绑定状态值"),
      onChange: fn("值变化回调 (val: number) => void"),
      label: str("左侧标签文字"),
      disabled: bool("禁用状态"),
      helperText: str("辅助提示文案"),
    },
    void: true,
    category: "input",
    description: "连续数值滑块，原地更新不闪烁。",
    example: `<slider min={1} max={50} value={seats} onChange={setSeats} label="座位数"/>`,
  },
  button: {
    props: {
      onClick: fn("点击回调 () => void"),
      block: bool("是否占满整行宽度"),
      tone: str("按钮视觉样式，active 常用于选中态 SKU 芯片", DESIGN_TOKENS.buttonTones),
      submit: bool("作为表单提交按钮"),
      disabled: bool("禁用状态"),
      once: bool("一次性按钮：触发成功后自动禁用并持久化，防止重复操作（若关联动作失败会自动解锁重试）"),
      loading: bool("加载/提交中状态（自动禁用防连点）"),
      confirm: str("点击后二次确认提示文案"),
      ariaLabel: str("无障碍按钮说明"),
    },
    allowChildren: true,
    category: "input",
    description: "交互按钮或选项芯片；纯本地状态切换不触发模型调用；关键单次操作可加 once。",
    example: `<button tone={tab === "a" ? "active" : "ghost"} onClick={() => setTab("a")}>选项 A</button>`,
  },
  checkbox: {
    props: {
      checked: any("布尔状态"),
      onChange: fn("状态变更回调 (checked: boolean) => void"),
      label: str("复选框文案"),
      disabled: bool("禁用状态"),
      required: bool("是否必选"),
      error: str("错误提示文案"),
    },
    void: true,
    category: "input",
    description: "复选框。",
  },
  switch: {
    props: {
      checked: any("布尔状态"),
      onChange: fn("状态变更回调 (checked: boolean) => void"),
      label: str("开关行左侧说明文案"),
      disabled: bool("禁用状态"),
      required: bool("是否必选"),
      error: str("错误提示文案"),
    },
    void: true,
    category: "input",
    description: "整行左右分布的滑动开关，适合延保、优惠券、附加服务。",
    example: `<switch checked={coupon} onChange={setCoupon} label="使用补贴券（立减 ¥150）"/>`,
  },
  input: {
    props: {
      value: any("输入值状态"),
      onChange: fn("输入变更回调 (val: string) => void"),
      placeholder: str("占位提示文本"),
      label: str("输入框上方标签文案"),
      type: str("输入类型（对齐 A2UI TextField 全变体）", ["text", "textarea", "number", "password", "email"]),
      disabled: bool("禁用状态"),
      required: bool("是否必填"),
      error: str("校验错误提示文案"),
      helperText: str("辅助提示文案"),
      minLength: num("最小字符数"),
      maxLength: num("最大字符数"),
      pattern: str("正则校验模式"),
      min: num("数值下限"),
      max: num("数值上限"),
      sensitive: bool("敏感字段标记（与 password 一样绝不写入持久化或模型上下文快照）"),
    },
    void: true,
    category: "input",
    description: "文本/多行/数字/密码/邮箱输入框（对应 A2UI TextField，内置校验与无障碍属性）。",
    example: `<input label="特殊要求" type="textarea" value={note} onChange={setNote} placeholder="如：高楼层、无烟房"/>`,
  },
  datetime: {
    props: {
      value: any("日期/时间字符串（如 2026-12-30 或 14:30）"),
      onChange: fn("变更回调 (val: string) => void"),
      mode: str("选择模式", ["date", "time", "datetime"]),
      label: str("标签说明"),
      min: str("最小可选日期/时间"),
      max: str("最大可选日期/时间"),
      disabled: bool("禁用状态"),
      required: bool("是否必填"),
      error: str("校验错误提示文案"),
      helperText: str("辅助说明"),
    },
    void: true,
    category: "input",
    description: "日期/时间选择器（对应 A2UI DateTimeInput），常用于酒店入住、航班与日程预约。",
    example: `<datetime label="入住日期" mode="date" value={checkIn} onChange={setCheckIn}/>`,
  },
  choices: {
    props: {
      options: arr(OPTION_ITEM_SCHEMA, "选项数组：string[] 或 { label: string, value: string }[]"),
      value: any("单选传 string，多选传 string[]"),
      onChange: fn("变更回调（单选传 string，多选传更新后的 string[]）"),
      multiple: bool("是否支持多选（默认 false 单选）"),
      label: str("分组标题"),
      disabled: bool("禁用状态"),
      required: bool("是否必选"),
      error: str("校验错误提示文案"),
      helperText: str("辅助说明"),
    },
    void: true,
    category: "input",
    description: "单选/多选选项芯片组（对应 A2UI MultipleChoice / ChoicePicker）。",
    example: `<choices multiple label="出行偏好" value={prefs} onChange={setPrefs} options={["靠窗","含早餐","近地铁"]}/>`,
  },
  select: {
    props: {
      value: any("当前选中项的 value"),
      onChange: fn("选择变更回调 (val: string) => void"),
      options: arr(OPTION_ITEM_SCHEMA, "选项数组：string[] 或 { label, value }[]"),
      label: str("下拉框上方标签文案"),
      disabled: bool("禁用状态"),
      required: bool("是否必选"),
      error: str("校验错误提示文案"),
      helperText: str("辅助说明"),
    },
    void: true,
    category: "input",
    description: "下拉选择器，常用于列表排序或规格选择。",
    example: `<select label="排序" value={sort} onChange={setSort} options={[{ label: "综合推荐", value: "rec" }]}/>`,
  },
  form: {
    props: {
      onSubmit: fn("提交回调 () => void"),
      disabled: bool("整表禁用状态（通过原生 fieldset 禁用全部子控件并保留原值）"),
      lockOnSubmit: bool("提交后整表锁定：通过校验并提交成功后保留原值并自动永久禁用整张表单（失败自动解锁重试）"),
    },
    allowChildren: true,
    category: "input",
    description: "原生语义表单容器，支持 <button submit>、回车校验提交以及 lockOnSubmit 提交后锁定。",
  },
  table: {
    props: {
      columns: arr(str(), "表头字符串数组 string[]"),
      rows: arr(arr(union([str(), num()])), "二维数据数组 (string | number)[][]"),
    },
    allowChildren: true,
    category: "data",
    description: "响应式参数对比表格（小屏支持横向滚动，Markdown 表格亦自动编译至此）。",
    example: `<table columns={["型号", "价格"]} rows={items.map(i => [i.name, "¥" + i.price])}/>`,
  },
  chart: {
    props: {
      type: str("图表类型", ["bar"]),
      labels: arr(str(), "维度标签数组 string[]"),
      values: arr(num(), "数值数组 number[]"),
      title: str("图表标题"),
    },
    void: true,
    category: "data",
    description: "轻量条形对比图表。",
  },
  stat: {
    props: {
      label: str("指标名称"),
      value: any("指标核心值"),
      hint: str("补充趋势说明"),
    },
    void: true,
    category: "data",
    description: "核心 KPI 指标块。",
  },
  progress: {
    props: {
      value: num("当前进度值", 0),
      max: num("最大值", 100),
      label: str("无障碍进度名称"),
    },
    void: true,
    category: "data",
    description: "进度条（库存剩余、满减凑单进度、完成率）。",
  },
  image: {
    props: {
      src: str("图片 URL（必须来自绑定数据或受信任路径，禁止编造外链）"),
      alt: str("替代文本"),
      aspectRatio: str("宽高比，如 16:10、4:3、1:1"),
      maxWidth: str("最大宽度，如 320px"),
    },
    void: true,
    category: "media",
    description: "受控静态图片（受 URL 来源策略保护，原地复用节点不闪烁）。",
  },
  AsyncImage: {
    props: {
      query: str("英文或中文搜图描述词（由服务端异步搜图，模型不编造 URL）"),
      aspectRatio: str("宽高比，如 16:10、5:4"),
      maxWidth: str("最大宽度，如 320px"),
      id: str("唯一标识，供服务端补回图片结果"),
    },
    void: true,
    category: "media",
    description: "服务端异步解析配图组件：标签闭合即并发搜图，结果通过 appData 补入。",
    example: `<AsyncImage query="kyoto riverside ryokan" aspectRatio="16:10" id="kyoto-hero"/>`,
  },
  video: {
    props: {
      src: str("视频地址（需来自受信任源或工具结果）"),
      poster: str("封面预览图地址"),
      caption: str("视频标题或说明"),
      aspectRatio: str("宽高比，默认 16:9"),
      controls: bool("是否显示原生播放控制条，默认 true"),
    },
    void: true,
    category: "media",
    description: "内联视频播放器（对应 A2UI Video）。",
  },
  audio: {
    props: {
      src: str("音频地址（可选；无外链时仍可展示语音导览播放器卡片）"),
      title: str("音频标题"),
      subtitle: str("作者、时长或说明"),
    },
    void: true,
    category: "media",
    description: "内联音频播放器（对应 A2UI AudioPlayer）。",
    example: `<audio title="鸭川与祇园 2 分钟语音导览" subtitle="普通话 · 01:48" src="/mock/guide.wav"/>`,
  },
  cite: {
    props: {
      title: str("来源标题"),
      url: str("来源链接"),
      domain: str("来源域名"),
    },
    void: true,
    category: "media",
    description: "行内来源引用徽章（对应 ChatGPT Cite）。",
    example: `<cite title="京都观光协会" domain="kyoto.travel" url="https://kyoto.travel"/>`,
  },
  icon: {
    props: {
      name: str("内置图标名", ["check", "arrow-right", "star", "cart", "tag", "truck", "shield", "heart", "spark", "bolt", "sun", "cloud", "pin", "wifi", "coffee", "clock", "box"]),
      inline: bool("行内间距模式"),
    },
    void: true,
    category: "media",
    description: "轻量图标字符。",
  },
  AppBlock: {
    props: {
      title: str("交互小组件标题"),
      height: num("初始高度像素，默认 260", 260),
      html: str("内部透传字段（由编译器自动提取标签内源码）"),
      status: str("流式状态（streaming / ready）"),
    },
    void: true,
    category: "escape",
    description: "HTML/CSS/JS 逃生舱：仅用于 Canvas、SVG 物理模拟、Web Audio 等目录无法表达的交互小工具；运行在无同源权限、禁网禁跳转的隔离 iframe 中，使用 --viz-* 主题变量。",
    example: `<AppBlock title="节拍器" height={240}><div>...</div><script>...</script></AppBlock>`,
  },
};

export const KNOWN_COMPONENTS = new Set(Object.keys(CATALOG));

export function headingSize(level: number): string {
  if (level <= 1) return "xl";
  if (level === 2) return "lg";
  return "md";
}

export function defineComponent<TName extends string>(
  name: TName,
  schema: ComponentSchema,
): Record<TName, ComponentSchema> {
  return { [name]: schema } as Record<TName, ComponentSchema>;
}

export function defineCatalog(components: Record<string, ComponentSchema>): ComponentCatalog {
  return { ...components };
}

export function extendCatalog(
  base: ComponentCatalog,
  extra: Record<string, ComponentSchema>,
): ComponentCatalog {
  return { ...base, ...extra };
}
