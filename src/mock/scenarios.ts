import type { Scenario } from "../shared/types.ts";

export const SCENARIOS: Scenario[] = [
  {
    id: "team-plan",
    title: "团队套餐估价",
    group: "demo",
    prompt: "帮我估一下团队版每月多少钱，座位可以调。",
    description: "经典滑块：本地改状态，不再调用模型。",
    dil: `## Team plan estimate

Drag the slider to see the **monthly price** for your team.

{@body const [seats, setSeats] = DIL.useState(8)}
{@body const price = seats * 29}
<box border padding={3} gap={2}>
  <slider min={1} max={50} value={seats} onChange={setSeats} label="座位数"/>
  <title size="xl">\${price}/mo</title>
  <caption>{seats} seats × $29</caption>
</box>
`,
  },
  {
    id: "product-card",
    title: "旗舰耳机商品卡",
    group: "demo",
    prompt: "帮我看看 Sony WH-1000XM6 耳机，做成能选配色、延保、算补贴价的商品卡。",
    description: "复杂电商商品卡：SKU 切换、补贴开关、库存进度与购物车状态本地联动。",
    bindings: {
      product: {
        title: "Sony WH-1000XM6 旗舰头戴降噪耳机",
        merchant: "品牌官方旗舰店 · 顺丰次日达",
        rating: "4.9",
        reviews: 1842,
        listPrice: 2999,
        basePrice: 2499,
        variants: {
          obsidian: {
            name: "曜夜黑",
            sku: "XM6-BLK-01",
            stock: 18,
            delta: 0,
            img: "/mock/headphones-obsidian.svg",
            ship: "今日 18:00 前下单明天送达",
          },
          silver: {
            name: "铂金银",
            sku: "XM6-SLV-02",
            stock: 11,
            delta: 0,
            img: "/mock/headphones-silver.svg",
            ship: "今日 18:00 前下单明天送达",
          },
          sand: {
            name: "暖砂金（限定）",
            sku: "XM6-SND-03",
            stock: 4,
            delta: 100,
            img: "/mock/headphones-sand.svg",
            ship: "限定配色 · 48 小时内顺丰发出",
          },
        },
      },
    },
    dil: `## 旗舰商品推荐

已从工具结果绑定实时价格与库存。切换配色、服务与补贴项全部在本地即时重算，不重复调用模型。

{@body const [color, setColor] = DIL.useState("obsidian")}
{@body const [care, setCare] = DIL.useState(false)}
{@body const [coupon, setCoupon] = DIL.useState(true)}
{@body const [tradeIn, setTradeIn] = DIL.useState(false)}
{@body const [qty, setQty] = DIL.useState(1)}
{@body const [fav, setFav] = DIL.useState(false)}
{@body const [added, setAdded] = DIL.useState(0)}
{@body const current = product.variants[color] || product.variants.obsidian}
{@body const safeQty = Math.min(qty, current.stock)}
{@body const unitPrice = product.basePrice + current.delta + (care ? 299 : 0)}
{@body const discount = (coupon ? 150 : 0) + (tradeIn ? 300 : 0)}
{@body const total = Math.max(0, unitPrice * safeQty - discount)}
{@body const listTotal = (product.listPrice + current.delta + (care ? 299 : 0)) * safeQty}
{@body const saved = Math.max(0, listTotal - total)}

<box border padding={4} gap={3} background="card">
  <row justify="between" align="center" gap={2}>
    <row gap={2} align="center">
      <badge tone="dark">官方自营</badge>
      <badge tone="accent">★ {product.rating} · {product.reviews} 条评价</badge>
      {#if current.stock <= 5}
        <badge tone="danger">仅剩 {current.stock} 件</badge>
      {:else}
        <badge tone="neutral">现货充足</badge>
      {/if}
    </row>
    <button tone={fav ? "active" : "ghost"} onClick={() => setFav(!fav)}>{fav ? "♥ 已收藏" : "♡ 收藏"}</button>
  </row>

  <image src={current.img} alt={current.name} aspectRatio="16:10"/>

  <stack gap={1}>
    <title size="lg">{product.title}</title>
    <caption>{product.merchant} · SKU {current.sku}</caption>
  </stack>

  <box background="soft" padding={3} gap={2} radius={12}>
    <row gap={2} align="baseline" justify="between">
      <row gap={2} align="baseline">
        <title size="xl">¥{total}</title>
        <text tone="strike">¥{listTotal}</text>
      </row>
      <badge tone="warm">预计立省 ¥{saved}</badge>
    </row>
    <row justify="between" align="center" gap={2}>
      <caption>{current.ship}</caption>
      <caption>当前库存 {current.stock} / 20</caption>
    </row>
    <progress value={current.stock} max={20}/>
  </box>

  <stack gap={2}>
    <text size="sm" tone="muted">选择配色（{current.name}）</text>
    <row gap={2}>
      <button tone={color === "obsidian" ? "active" : "ghost"} onClick={() => setColor("obsidian")}>曜夜黑</button>
      <button tone={color === "silver" ? "active" : "ghost"} onClick={() => setColor("silver")}>铂金银</button>
      <button tone={color === "sand" ? "active" : "ghost"} onClick={() => setColor("sand")}>暖砂金 +¥100</button>
    </row>
  </stack>

  <divider/>

  <stack gap={1}>
    <switch checked={care} onChange={setCare} label="两年只换不修延保（+¥299 / 件）"/>
    <switch checked={coupon} onChange={setCoupon} label="平台数码补贴券（立减 ¥150）"/>
    <switch checked={tradeIn} onChange={setTradeIn} label="旧耳机以旧换新抵扣（立减 ¥300）"/>
  </stack>

  <row justify="between" align="center" gap={2}>
    <text size="sm" tone="muted">购买数量</text>
    <row gap={2} align="center">
      <button tone="ghost" onClick={() => setQty(Math.max(1, safeQty - 1))}>−</button>
      <title size="md">{safeQty}</title>
      <button tone="ghost" onClick={() => setQty(Math.min(current.stock, safeQty + 1))}>+</button>
    </row>
  </row>

  {#if added > 0}
    <box background="accent" padding={3} gap={1} radius={12}>
      <row justify="between" align="center" gap={2}>
        <text tone="accent">✓ 已加入购物车（共 {added} 件 · {current.name}）</text>
        <button tone="ghost" onClick={() => setAdded(0)}>清空</button>
      </row>
    </box>
  {/if}

  <row gap={2}>
    <button tone="default" onClick={() => setAdded(added + safeQty)}>加入购物车 · ¥{total}</button>
    <button tone="secondary" onClick={() => GenUI.copy(product.title + "（" + current.name + " ×" + safeQty + "）到手价 ¥" + total)}>复制到手价</button>
  </row>
</box>
`,
  },
  {
    id: "product-shelf",
    title: "桌面好物多商品卡",
    group: "demo",
    prompt: "推荐 3 件提升居家办公幸福感的桌面好物，可以按预算筛选、排序、凑单满减并对比参数。",
    description: "多商品网格货架 + 筛选排序 + 满 ¥3,000 赠品凑单条 + 参数对比表。",
    bindings: {
      catalog: [
        {
          id: "monitor",
          name: "StudioView 27U 4K 显示器",
          category: "显示设备",
          tag: "编辑精选",
          price: 2699,
          orig: 3199,
          rating: 4.9,
          img: "/mock/monitor-4k.svg",
          highlight: "98% P3 · 90W C 口一线通",
          ship: "次日达",
        },
        {
          id: "keyboard",
          name: "KeyCraft 75 Pro 机械键盘",
          category: "桌面外设",
          tag: "热卖口碑",
          price: 899,
          orig: 1099,
          rating: 4.8,
          img: "/mock/keyboard-75.svg",
          highlight: "CNC 铝坨坨 · 热插拔三模",
          ship: "现货当日发",
        },
        {
          id: "coffee",
          name: "Barista Pro 意式咖啡机",
          category: "提神好物",
          tag: "高分 4.9",
          price: 2199,
          orig: 2599,
          rating: 4.9,
          img: "/mock/coffee-espresso.svg",
          highlight: "9 Bar PID 控温 · 58mm 冲煮头",
          ship: "顺丰包邮",
        },
      ],
    },
    dil: `## 居家办公桌面好物推荐

支持按预算筛选、切换排序、多件加入购物车凑单，底部附三款商品核心参数对比表。

{@body const [filter, setFilter] = DIL.useState("all")}
{@body const [sortBy, setSortBy] = DIL.useState("rec")}
{@body const [q0, setQ0] = DIL.useState(0)}
{@body const [q1, setQ1] = DIL.useState(1)}
{@body const [q2, setQ2] = DIL.useState(0)}
{@body const filtered = catalog.filter(item => filter === "all" ? true : filter === "budget" ? item.price <= 2200 : item.rating >= 4.9)}
{@body const sorted = filtered.slice().sort((a, b) => sortBy === "price-asc" ? a.price - b.price : sortBy === "rating-desc" ? b.rating - a.rating : 0)}
{@body const cartCount = q0 + q1 + q2}
{@body const cartTotal = q0 * catalog[0].price + q1 * catalog[1].price + q2 * catalog[2].price}
{@body const gapToGift = Math.max(0, 3000 - cartTotal)}

<row justify="between" align="center" gap={2}>
  <row gap={2}>
    <button tone={filter === "all" ? "active" : "ghost"} onClick={() => setFilter("all")}>全部 (3)</button>
    <button tone={filter === "budget" ? "active" : "ghost"} onClick={() => setFilter("budget")}>¥2,200 以内</button>
    <button tone={filter === "top" ? "active" : "ghost"} onClick={() => setFilter("top")}>4.9 高分</button>
  </row>
  <select value={sortBy} onChange={setSortBy} options={[{ label: "综合推荐", value: "rec" }, { label: "价格从低到高", value: "price-asc" }, { label: "评分从高到低", value: "rating-desc" }]}/>
</row>

<grid columns={3} gap={3}>
  {#each sorted as item}
    <box border padding={3} gap={2} background="card">
      <row justify="between" align="center" gap={1}>
        <badge tone="accent">{item.tag}</badge>
        <caption>★ {item.rating}</caption>
      </row>
      <image src={item.img} alt={item.name} aspectRatio="16:10"/>
      <title size="md">{item.name}</title>
      <text size="sm" tone="muted">{item.highlight}</text>
      <row gap={2} align="baseline">
        <title size="lg">¥{item.price}</title>
        <text tone="strike">¥{item.orig}</text>
      </row>
      <caption>{item.category} · {item.ship}</caption>
      {#if item.id === "monitor"}
        <row justify="between" align="center" gap={2}>
          <button tone={q0 > 0 ? "active" : "default"} block onClick={() => setQ0(q0 + 1)}>{q0 > 0 ? "已选 " + q0 + " 件（再加）" : "加入清单"}</button>
        </row>
      {:else if item.id === "keyboard"}
        <row justify="between" align="center" gap={2}>
          <button tone={q1 > 0 ? "active" : "default"} block onClick={() => setQ1(q1 + 1)}>{q1 > 0 ? "已选 " + q1 + " 件（再加）" : "加入清单"}</button>
        </row>
      {:else}
        <row justify="between" align="center" gap={2}>
          <button tone={q2 > 0 ? "active" : "default"} block onClick={() => setQ2(q2 + 1)}>{q2 > 0 ? "已选 " + q2 + " 件（再加）" : "加入清单"}</button>
        </row>
      {/if}
    </box>
  {/each}
</grid>

<box border padding={3} gap={2} background={gapToGift === 0 ? "accent" : "soft"}>
  <row justify="between" align="center" gap={2}>
    <stack gap={1}>
      <title size="md">采购清单 · {cartCount} 件 · 合计 ¥{cartTotal}</title>
      <caption>{gapToGift === 0 ? "✓ 已满足满 ¥3,000 赠桌面理线套装与顺丰保价" : "再凑 ¥" + gapToGift + " 即赠桌面理线套装与顺丰保价"}</caption>
    </stack>
    <row gap={2}>
      <button tone="default" onClick={() => GenUI.copy("桌面好物清单：显示器×" + q0 + "、键盘×" + q1 + "、咖啡机×" + q2 + "，合计 ¥" + cartTotal)}>复制清单</button>
      <button tone="ghost" onClick={() => { setQ0(0); setQ1(0); setQ2(0); }}>清空</button>
    </row>
  </row>
  <progress value={Math.min(3000, cartTotal)} max={3000}/>
</box>

<table columns={["商品型号", "分类", "到手价", "评分", "核心卖点", "时效"]} rows={catalog.map(p => [p.name, p.category, "¥" + p.price, "★ " + p.rating, p.highlight, p.ship])}/>
`,
  },
  {
    id: "bagel",
    title: "贝果配方换算",
    group: "demo",
    prompt: "帮我把做 3 个贝果的配方调整为做 7 个的用量。",
    description: "按钮改数量，配料按比例即时重算。",
    dil: `## 贝果配方

原来做 3 个。用下面的按钮改数量，用量会按比例换算。

{@body const [n, setN] = DIL.useState(7)}
{@body const scale = n / 3}
<box border padding={3} gap={2}>
  <row gap={2} align="center">
    <button onClick={() => setN(Math.max(1, n - 1))}>减少</button>
    <title size="xl">{n} 个</title>
    <button onClick={() => setN(n + 1)}>增加</button>
  </row>
  <row gap={2}><text>高筋面粉</text><title>{Math.round(225 * scale)} 克</title></row>
  <row gap={2}><text>水</text><title>{Math.round(135 * scale)} 克</title></row>
  <row gap={2}><text>盐</text><title>{Math.round(6 * scale)} 克</title></row>
</box>
`,
  },
  {
    id: "weather",
    title: "西雅图 vs 波特兰",
    group: "demo",
    prompt: "对比西雅图和波特兰周日的天气。",
    description: "并排对比卡，不再上下堆两张预制天气卡。",
    dil: `## 周日天气对比

周日两地都比较干爽。波特兰稍暖，阳光也更早出来。

<grid columns={2} gap={3}>
  <box border padding={3} gap={2}>
    <caption>华盛顿州西雅图</caption>
    <title size="xl">53°F</title>
    <text>雾 → 晴</text>
    <caption>最低温 38°F · 降雨 2%</caption>
  </box>
  <box border padding={3} gap={2}>
    <caption>俄勒冈州波特兰</caption>
    <title size="xl">56°F</title>
    <text>以晴为主</text>
    <caption>最低温 39°F · 降雨 3%</caption>
  </box>
</grid>
<box border padding={3} gap={2}>
  <title size="md">哪座城市更适合出门？</title>
  <text>波特兰更暖和、阳光更充足。如果安排户外活动，优先波特兰；西雅图建议等下午雾散再出门。</text>
</box>
`,
  },
  {
    id: "dinner",
    title: "晚餐采购清单",
    group: "demo",
    prompt: "给我一份周日晚餐菜单，采购数量可以改。",
    description: "可改数量的清单，总价本地计算。",
    dil: `## Sunday lamb roast

Adjust quantities before you shop. Prices stay on this reply.

{@body const [lamb, setLamb] = DIL.useState(1)}
{@body const [potato, setPotato] = DIL.useState(4)}
{@body const total = lamb * 86 + potato * 6}
<box border padding={3} gap={2}>
  <row gap={2}><text>Lamb shoulder</text><slider min={1} max={4} value={lamb} onChange={setLamb} label="份"/></row>
  <row gap={2}><text>Potatoes</text><slider min={2} max={12} value={potato} onChange={setPotato} label="个"/></row>
  <divider/>
  <title size="lg">Total \${total}</title>
  <button onClick={() => GenUI.issueNewTurn("按当前采购数量生成详细烹饪步骤：lamb=" + lamb + ", potatoes=" + potato)}>按这个数量生成步骤</button>
</box>
`,
    followUps: {
      default: `## 烹饪步骤

按你刚才确认的数量来做。先把羊肩室温回温，土豆切块。烤箱 160°C，先烤 90 分钟，再收汁 20 分钟。
`,
    },
  },
  {
    id: "dashboard",
    title: "跑步成绩仪表盘",
    group: "demo",
    prompt: "把我最近八次 5 公里跑的成绩画成图表。",
    description: "切换指标只改本地状态，图表跟着变。",
    dil: `## 最近八次 5K

成绩从 28:10 提升到 25:40。切换指标查看配速或心率。

{@body const [metric, setMetric] = DIL.useState("time")}
{@body const times = [1690, 1662, 1640, 1611, 1598, 1574, 1555, 1540]}
{@body const paces = [338, 332, 328, 322, 320, 315, 311, 308]}
{@body const labels = ["1","2","3","4","5","6","7","8"]}
<box border padding={3} gap={2}>
  <row gap={2}>
    <button onClick={() => setMetric("time")}>完赛时间</button>
    <button onClick={() => setMetric("pace")}>配速</button>
  </row>
  <chart type="bar" title={metric === "time" ? "完赛秒数" : "配速秒/公里"} labels={labels} values={metric === "time" ? times : paces}/>
  <stat label="最近一次" value={metric === "time" ? "25:40" : "5:08/km"} hint="比首次快了 2:30"/>
</box>
`,
  },
  {
    id: "async-image",
    title: "慢烤羊肩配图",
    group: "demo",
    prompt: "给我看看慢烤迷迭香蒜香羊肩出炉的样子。",
    description: "模型只写查询词，图片由服务器稍后补进 appData。",
    dil: `## 慢烤羊肩

标签闭合后，服务器开始搜图。结果通常晚 1 秒左右到达。

<AsyncImage query="slow roasted rosemary garlic lamb shoulder" aspectRatio="5:4" maxWidth="320px" id="lamb-hero"/>
<caption>图片 URL 来自服务器，不经过模型抄写。</caption>
`,
    images: {
      "lamb-hero": {
        url: "/mock/lamb.svg",
        alt: "slow roasted rosemary garlic lamb shoulder",
      },
    },
  },
  {
    id: "product-bind",
    title: "商品价格绑定",
    group: "demo",
    prompt: "这款耳机现在多少钱？",
    description: "价格从工具结果绑定，不让模型自己抄数字。",
    dil: `## 搜索结果

屏幕上的价格来自工具结果本身。

<title size="lg">{product0.displayed_price}</title>
<caption>{product0.merchant}</caption>
<text>{product0.title}</text>
<button onClick={() => GenUI.copy(product0.displayed_price)}>复制价格</button>
`,
    bindings: {
      product0: {
        title: "Sony WH-1000XM6 Wireless Noise-Canceling Headphones",
        displayed_price: "¥2,499",
        merchant: "示例商城",
      },
    },
  },
  {
    id: "stream-interact",
    title: "边流边交互",
    group: "demo",
    prompt: "先给我一个可拖的滑块，后面再补充说明。",
    description: "滑块先出现。流式过程中拖动，后续重编译不能把值弹回去。",
    dil: `## 先交互，后写完

滑块出现后就可以拖。后面的说明还在生成。

{@body const [n, setN] = DIL.useState(3)}
<box border padding={3} gap={2}>
  <slider min={1} max={10} value={n} onChange={setN} label="当前值"/>
  <title size="xl">{n}</title>
</box>

后面这段说明会继续流式写完：智能界面允许用户在回复尚未结束时先用已经出现的控件。状态键在每次重编译后保持不变，所以你拖过的值不会被初始值覆盖。
`,
  },
  {
    id: "edge-invalid-props",
    title: "非法属性",
    group: "edge",
    prompt: "渲染一个带非法属性的盒子。",
    description: "unknown_prop 与 invalid_literal 应被编译器剥掉。",
    dil: `## 属性校验

<box border padding={3} gap="1" fill="#fff">
  <icon name="check" fill="#0f0"/>
  <text>非法属性应被移除，界面仍要画出来。</text>
</box>
`,
  },
  {
    id: "edge-throw",
    title: "表达式抛错",
    group: "edge",
    prompt: "这段逻辑里有一处会抛错。",
    description: "__dilSafe 只拿掉出错节点，其余内容继续渲染。",
    dil: `## 错误隔离

正常文本还在。

<title size="lg">{missing.value.toFixed(2)}</title>
<text>抛错的表达式不应拖垮整页。</text>
`,
  },
  {
    id: "edge-xss",
    title: "文本注入",
    group: "edge",
    prompt: "把这段用户文本原样显示出来。",
    description: "渲染器只用 textContent，不把模型文本当 HTML。",
    dil: `## 注入测试

<text>{"<img src=x onerror=alert(1)>"}</text>
<text>{"<script>alert(1)</script>"}</text>
<box border padding={2}>
  <caption>如果页面弹出对话框，说明渲染器把文本当 HTML 执行了。</caption>
</box>
`,
  },
  {
    id: "edge-network",
    title: "沙箱禁网",
    group: "edge",
    prompt: "尝试在界面逻辑里发网络请求。",
    description: "Worker 启动后拿掉 fetch，表达式失败但页面还在。",
    dil: `## 沙箱

{@body const leaked = fetch("https://example.com")}
<text>如果看到这句话，说明 fetch 没有把整次渲染打死。</text>
<title>{String(typeof fetch)}</title>
`,
  },
  {
    id: "edge-loop",
    title: "死循环看门狗",
    group: "edge",
    prompt: "运行一段不会结束的逻辑。",
    description: "超时后隔离 Worker，保留上一份可用界面。",
    dil: `## 看门狗

这段程序会卡住运行时。

{@body while (true) {}}
<text>你不应看到这行，因为程序无法完成渲染。</text>
`,
  },
  {
    id: "edge-unknown",
    title: "未知组件",
    group: "edge",
    prompt: "使用一个目录里没有的组件。",
    description: "未知标签被丢掉，子节点提升，避免任意标记进入页面。",
    dil: `## 未知组件

<widget foo="bar">
  <text>未知组件的子节点应被保留。</text>
</widget>
`,
  },
  {
    id: "perf-long",
    title: "长回复压力",
    group: "perf",
    prompt: "生成一份很长的对照说明，并带上可交互控件。",
    description: "用来观察整份程序重发、重编译和 diff 的成本。",
    dil: buildLongDil(),
  },
  {
    id: "mdx-agent-travel",
    title: "Agent 工具调用 + A2UI 全家桶",
    group: "demo",
    format: "mdx",
    prompt: "帮我查元旦去京都的机票和鸭川旅馆实时价，做成带日期、多选偏好、选项卡、语音导览和退改弹窗的预订卡。",
    description: "完整展示 Thinking → Tool Call 自动绑定数据 → A2UI 超集组件（Tabs/DateTime/Choices/TextField/Audio/Modal）+ 引用来源。",
    thinking: [
      "1. 用户需要元旦京都机票 + 鸭川温泉旅馆的实时报价与交互式预订界面。\n",
      "2. 先并发调用航班查询与旅馆库存工具，把真实价格与房态绑定到 appData，避免直接抄写数字。\n",
      "3. 界面需覆盖日期选择、多选偏好、选项卡切换、语音导览和退改政策弹窗，全程本地状态联动。",
    ],
    toolCalls: [
      {
        id: "tc_flight",
        name: "search_flights",
        label: "查询上海→大阪往返航班",
        args: { from: "PVG", to: "KIX", depart: "2026-12-30", return: "2027-01-02" },
        delayMs: 260,
        summary: "找到 1 班直飞低价票 ¥2,180",
        bindAs: "flight",
        data: {
          airline: "ANA 全日空 NH922",
          route: "上海浦东 PVG → 大阪关西 KIX",
          departTime: "10:15 - 13:35（直飞 2h20m）",
          price: 2180,
          baggage: "含 2 件 23kg 托运行李",
        },
      },
      {
        id: "tc_ryokan",
        name: "search_ryokan",
        label: "查询鸭川温泉旅馆实时房态",
        args: { area: "京都鸭川", nights: 2, guests: 2 },
        delayMs: 320,
        summary: "已返回 2 个可订房型与官方价格",
        bindAs: "ryokan",
        data: {
          name: "鸭川月见町屋温泉旅馆",
          rating: "4.9",
          nightly: 2180,
          address: "京都市东山区木屋町通 · 近祇园",
          policy: "入住前 72 小时可免费全额取消；72 小时内取消收取首晚房费的 30%，支持免费改期一次。",
        },
      },
    ],
    citations: [
      { id: "c1", title: "ANA 官方行李与退改规则", domain: "ana.co.jp", url: "https://www.ana.co.jp" },
      { id: "c2", title: "京都东山区观光指南", domain: "kyoto.travel", url: "https://kyoto.travel" },
    ],
    dil: `## 京都元旦行程与预订工作台

上方工具调用的返回结果已自动绑定到 \`flight\` 与 \`ryokan\` 变量，下方卡片使用 **A2UI 全量超集组件** 渲染。

const [tab, setTab] = useState("book")
const [checkIn, setCheckIn] = useState("2026-12-30")
const [nights, setNights] = useState(2)
const [prefs, setPrefs] = useState(["靠窗座位", "含怀石早餐"])
const [note, setNote] = useState("")
const [showPolicy, setShowPolicy] = useState(false)
const [locked, setLocked] = useState(false)
const breakfastCost = prefs.includes("含怀石早餐") ? 240 * nights : 0
const transferCost = prefs.includes("关西机场接机") ? 420 : 0
const total = flight.price + ryokan.nightly * nights + breakfastCost + transferCost

<card title={ryokan.name} subtitle={"★ " + ryokan.rating + " · " + ryokan.address} padding={4} gap={3}>
  <tabs value={tab} onChange={setTab} items={[{ id: "book", label: "预订配置" }, { id: "flight", label: "航班与明细" }, { id: "audio", label: "语音导览" }]}/>

  {#if tab === "book"}
    <image src="/mock/hotel-kyoto.svg" alt={ryokan.name} aspectRatio="16:10"/>
    <grid columns={2} gap={3}>
      <datetime label="入住日期" mode="date" value={checkIn} min="2026-12-28" max="2027-01-10" onChange={setCheckIn}/>
      <stat label="预估含机酒总价" value={"¥" + total} hint={"入住 " + checkIn + " · " + nights + " 晚"}/>
    </grid>
    <slider min={1} max={5} value={nights} onChange={setNights} label="入住晚数"/>
    <choices multiple label="出行与住宿偏好（可多选，实时计价）" value={prefs} onChange={setPrefs} options={["靠窗座位", "含怀石早餐", "关西机场接机", "高楼层安静房"]}/>
    <input label="给酒店前台的特殊备注" type="textarea" value={note} onChange={setNote} placeholder="例如：预计 19:00 抵达，需要准备儿童拖鞋..."/>
    <row justify="between" align="center" gap={2}>
      <button tone="ghost" onClick={() => setShowPolicy(true)}>查看退改政策（弹窗）</button>
      <row gap={2}>
        <button tone="secondary" onClick={() => GenUI.copy(ryokan.name + " " + checkIn + "入住" + nights + "晚 + " + flight.airline + "，总价 ¥" + total)}>复制报价</button>
        <button tone="default" onClick={() => setLocked(true)}>\${locked ? "✓ 已锁定草稿" : "锁定行程 · ¥" + total}</button>
      </row>
    </row>
  {:else if tab === "flight"}
    <box background="soft" padding={3} gap={2} radius={12}>
      <row justify="between" align="center">
        <title size="md">\${flight.airline}</title>
        <badge tone="accent">直飞</badge>
      </row>
      <text size="sm">\${flight.route} · \${flight.departTime}</text>
      <caption>\${flight.baggage}</caption>
    </box>
    <table columns={["费用项", "说明", "小计"]} rows={[["往返机票", flight.airline, "¥" + flight.price], ["旅馆房费", ryokan.name + " ×" + nights + "晚", "¥" + (ryokan.nightly * nights)], ["怀石早餐", prefs.includes("含怀石早餐") ? "已选" : "未选", "¥" + breakfastCost], ["机场接机", prefs.includes("关西机场接机") ? "已选" : "未选", "¥" + transferCost]]}/>
  {:else}
    <audio title="鸭川与祇园漫步前导音频" subtitle="示例提示音 · 00:02" src="/mock/kyoto-guide.wav"/>
    <text size="sm" tone="muted">支持 A2UI 原生 AudioPlayer / Video 媒体组件，可直接在对话卡片内播放语音导览或酒店实拍视频。</text>
    <row gap={2}>
      <cite title="京都东山区观光指南" domain="kyoto.travel" url="https://kyoto.travel"/>
      <cite title="ANA 航班说明" domain="ana.co.jp" url="https://www.ana.co.jp"/>
    </row>
  {/if}

  {#if locked}
    <box background="accent" padding={3} radius={12}>
      <row justify="between" align="center" gap={2}>
        <text tone="accent">✓ 已保存行程草稿（\${checkIn} · \${nights}晚 · 已选 \${prefs.length} 项偏好 · ¥\${total}）</text>
        <button tone="ghost" onClick={() => setLocked(false)}>取消</button>
      </row>
    </box>
  {/if}

  <modal open={showPolicy} title="退改政策与费用确认" onClose={() => setShowPolicy(false)}>
    <text>\${ryokan.policy}</text>
    <box background="soft" padding={3} gap={1} radius={10}>
      <caption>当前配置：\${checkIn} 入住 · \${nights} 晚</caption>
      <caption>已选偏好：\${prefs.join("、") || "无"}</caption>
      <title size="lg">总计 ¥\${total}</title>
    </box>
    <button block onClick={() => setShowPolicy(false)}>我知道了</button>
  </modal>
</card>
`,
  },
  {
    id: "mdx-bakesale",
    title: "糕点义卖",
    group: "demo",
    format: "mdx",
    prompt: "做一个可以点一下就卖出曲奇的小柜台。",
    description: "官方类 MDX 最小例子：Markdown + useState + JSX。",
    dil: `## 糕点义卖

const [n, setN] = useState(10)

已筹得 \${n * 2}
<button onClick={() => setN(n + 1)}>
  卖出一块曲奇
</button>
`,
  },
  {
    id: "mdx-product-card",
    title: "旗舰耳机商品卡",
    group: "demo",
    format: "mdx",
    prompt: "用类 MDX 方案做一个旗舰降噪耳机商品卡，支持切换配色、勾选补贴、改数量并恢复刷新状态。",
    description: "方案二复杂商品卡：服务端零 JS 下发，前端运行时直接解析 MDX 并持久化操作状态。",
    bindings: {
      product: {
        title: "Sony WH-1000XM6 旗舰头戴降噪耳机",
        merchant: "品牌官方旗舰店 · 顺丰次日达",
        rating: "4.9",
        reviews: 1842,
        listPrice: 2999,
        basePrice: 2499,
        variants: {
          obsidian: {
            name: "曜夜黑",
            sku: "XM6-BLK-01",
            stock: 18,
            delta: 0,
            img: "/mock/headphones-obsidian.svg",
            ship: "今日 18:00 前下单明天送达",
          },
          silver: {
            name: "铂金银",
            sku: "XM6-SLV-02",
            stock: 11,
            delta: 0,
            img: "/mock/headphones-silver.svg",
            ship: "今日 18:00 前下单明天送达",
          },
          sand: {
            name: "暖砂金（限定）",
            sku: "XM6-SND-03",
            stock: 4,
            delta: 100,
            img: "/mock/headphones-sand.svg",
            ship: "限定配色 · 48 小时内顺丰发出",
          },
        },
      },
    },
    dil: `## 旗舰商品推荐（MDX 运行时）

本卡走**方案二（服务端只补全 MDX，不重发 JS）**。试试切换配色、打开补贴开关，再刷新页面观察状态恢复。

const [color, setColor] = useState("obsidian")
const [care, setCare] = useState(false)
const [coupon, setCoupon] = useState(true)
const [tradeIn, setTradeIn] = useState(false)
const [qty, setQty] = useState(1)
const [fav, setFav] = useState(false)
const [added, setAdded] = useState(0)
const current = product.variants[color] || product.variants.obsidian
const safeQty = Math.min(qty, current.stock)
const unitPrice = product.basePrice + current.delta + (care ? 299 : 0)
const discount = (coupon ? 150 : 0) + (tradeIn ? 300 : 0)
const total = Math.max(0, unitPrice * safeQty - discount)
const listTotal = (product.listPrice + current.delta + (care ? 299 : 0)) * safeQty
const saved = Math.max(0, listTotal - total)

<box border padding={4} gap={3} background="card">
  <row justify="between" align="center" gap={2}>
    <row gap={2} align="center">
      <badge tone="dark">官方自营</badge>
      <badge tone="accent">★ \${product.rating} · \${product.reviews} 条评价</badge>
      {#if current.stock <= 5}
        <badge tone="danger">仅剩 \${current.stock} 件</badge>
      {:else}
        <badge tone="neutral">现货充足</badge>
      {/if}
    </row>
    <button tone={fav ? "active" : "ghost"} onClick={() => setFav(!fav)}>\${fav ? "♥ 已收藏" : "♡ 收藏"}</button>
  </row>

  <image src={current.img} alt={current.name} aspectRatio="16:10"/>

  <stack gap={1}>
    <title size="lg">\${product.title}</title>
    <caption>\${product.merchant} · SKU \${current.sku}</caption>
  </stack>

  <box background="soft" padding={3} gap={2} radius={12}>
    <row gap={2} align="baseline" justify="between">
      <row gap={2} align="baseline">
        <title size="xl">¥\${total}</title>
        <text tone="strike">¥\${listTotal}</text>
      </row>
      <badge tone="warm">预计立省 ¥\${saved}</badge>
    </row>
    <row justify="between" align="center" gap={2}>
      <caption>\${current.ship}</caption>
      <caption>当前库存 \${current.stock} / 20</caption>
    </row>
    <progress value={current.stock} max={20}/>
  </box>

  <stack gap={2}>
    <text size="sm" tone="muted">选择配色（\${current.name}）</text>
    <row gap={2}>
      <button tone={color === "obsidian" ? "active" : "ghost"} onClick={() => setColor("obsidian")}>曜夜黑</button>
      <button tone={color === "silver" ? "active" : "ghost"} onClick={() => setColor("silver")}>铂金银</button>
      <button tone={color === "sand" ? "active" : "ghost"} onClick={() => setColor("sand")}>暖砂金 +¥100</button>
    </row>
  </stack>

  <divider/>

  <stack gap={1}>
    <switch checked={care} onChange={setCare} label="两年只换不修延保（+¥299 / 件）"/>
    <switch checked={coupon} onChange={setCoupon} label="平台数码补贴券（立减 ¥150）"/>
    <switch checked={tradeIn} onChange={setTradeIn} label="旧耳机以旧换新抵扣（立减 ¥300）"/>
  </stack>

  <row justify="between" align="center" gap={2}>
    <text size="sm" tone="muted">购买数量</text>
    <row gap={2} align="center">
      <button tone="ghost" onClick={() => setQty(Math.max(1, safeQty - 1))}>−</button>
      <title size="md">\${safeQty}</title>
      <button tone="ghost" onClick={() => setQty(Math.min(current.stock, safeQty + 1))}>+</button>
    </row>
  </row>

  {#if added > 0}
    <box background="accent" padding={3} gap={1} radius={12}>
      <row justify="between" align="center" gap={2}>
        <text tone="accent">✓ 已加入购物车（共 \${added} 件 · \${current.name}）</text>
        <button tone="ghost" onClick={() => setAdded(0)}>清空</button>
      </row>
    </box>
  {/if}

  <row gap={2}>
    <button tone="default" onClick={() => setAdded(added + safeQty)}>加入购物车 · ¥\${total}</button>
    <button tone="secondary" onClick={() => GenUI.copy(product.title + "（" + current.name + " ×" + safeQty + "）到手价 ¥" + total)}>复制到手价</button>
  </row>
</box>
`,
  },
  {
    id: "mdx-shop-shelf",
    title: "桌面好物货架与比价",
    group: "demo",
    format: "mdx",
    prompt: "用类 MDX 列出 3 款办公桌面好物，能筛选、排序、凑单满减并看参数对比表。",
    description: "MDX 多商品卡货架 + 实时凑单进度 + 参数表，验证复杂布局下流式隐式闭合。",
    bindings: {
      catalog: [
        {
          id: "monitor",
          name: "StudioView 27U 4K 显示器",
          category: "显示设备",
          tag: "编辑精选",
          price: 2699,
          orig: 3199,
          rating: 4.9,
          img: "/mock/monitor-4k.svg",
          highlight: "98% P3 · 90W C 口一线通",
          ship: "次日达",
        },
        {
          id: "keyboard",
          name: "KeyCraft 75 Pro 机械键盘",
          category: "桌面外设",
          tag: "热卖口碑",
          price: 899,
          orig: 1099,
          rating: 4.8,
          img: "/mock/keyboard-75.svg",
          highlight: "CNC 铝坨坨 · 热插拔三模",
          ship: "现货当日发",
        },
        {
          id: "coffee",
          name: "Barista Pro 意式咖啡机",
          category: "提神好物",
          tag: "高分 4.9",
          price: 2199,
          orig: 2599,
          rating: 4.9,
          img: "/mock/coffee-espresso.svg",
          highlight: "9 Bar PID 控温 · 58mm 冲煮头",
          ship: "顺丰包邮",
        },
      ],
    },
    dil: `## 桌面好物货架与比价（MDX）

服务端流式修补 MDX，客户端直接求值渲染 3 列商品卡、购物车与参数对比表。

const [filter, setFilter] = useState("all")
const [sortBy, setSortBy] = useState("rec")
const [q0, setQ0] = useState(0)
const [q1, setQ1] = useState(1)
const [q2, setQ2] = useState(0)
const filtered = catalog.filter(item => filter === "all" ? true : filter === "budget" ? item.price <= 2200 : item.rating >= 4.9)
const sorted = filtered.slice().sort((a, b) => sortBy === "price-asc" ? a.price - b.price : sortBy === "rating-desc" ? b.rating - a.rating : 0)
const cartCount = q0 + q1 + q2
const cartTotal = q0 * catalog[0].price + q1 * catalog[1].price + q2 * catalog[2].price
const gapToGift = Math.max(0, 3000 - cartTotal)

<row justify="between" align="center" gap={2}>
  <row gap={2}>
    <button tone={filter === "all" ? "active" : "ghost"} onClick={() => setFilter("all")}>全部 (3)</button>
    <button tone={filter === "budget" ? "active" : "ghost"} onClick={() => setFilter("budget")}>¥2,200 以内</button>
    <button tone={filter === "top" ? "active" : "ghost"} onClick={() => setFilter("top")}>4.9 高分</button>
  </row>
  <select value={sortBy} onChange={setSortBy} options={[{ label: "综合推荐", value: "rec" }, { label: "价格从低到高", value: "price-asc" }, { label: "评分从高到低", value: "rating-desc" }]}/>
</row>

<grid columns={3} gap={3}>
  {#each sorted as item}
    <box border padding={3} gap={2} background="card">
      <row justify="between" align="center" gap={1}>
        <badge tone="accent">\${item.tag}</badge>
        <caption>★ \${item.rating}</caption>
      </row>
      <image src={item.img} alt={item.name} aspectRatio="16:10"/>
      <title size="md">\${item.name}</title>
      <text size="sm" tone="muted">\${item.highlight}</text>
      <row gap={2} align="baseline">
        <title size="lg">¥\${item.price}</title>
        <text tone="strike">¥\${item.orig}</text>
      </row>
      <caption>\${item.category} · \${item.ship}</caption>
      {#if item.id === "monitor"}
        <button tone={q0 > 0 ? "active" : "default"} block onClick={() => setQ0(q0 + 1)}>\${q0 > 0 ? "已选 " + q0 + " 件（再加）" : "加入清单"}</button>
      {:else if item.id === "keyboard"}
        <button tone={q1 > 0 ? "active" : "default"} block onClick={() => setQ1(q1 + 1)}>\${q1 > 0 ? "已选 " + q1 + " 件（再加）" : "加入清单"}</button>
      {:else}
        <button tone={q2 > 0 ? "active" : "default"} block onClick={() => setQ2(q2 + 1)}>\${q2 > 0 ? "已选 " + q2 + " 件（再加）" : "加入清单"}</button>
      {/if}
    </box>
  {/each}
</grid>

<box border padding={3} gap={2} background={gapToGift === 0 ? "accent" : "soft"}>
  <row justify="between" align="center" gap={2}>
    <stack gap={1}>
      <title size="md">采购清单 · \${cartCount} 件 · 合计 ¥\${cartTotal}</title>
      <caption>\${gapToGift === 0 ? "✓ 已满足满 ¥3,000 赠桌面理线套装与顺丰保价" : "再凑 ¥" + gapToGift + " 即赠桌面理线套装与顺丰保价"}</caption>
    </stack>
    <row gap={2}>
      <button tone="default" onClick={() => GenUI.copy("桌面好物清单：显示器×" + q0 + "、键盘×" + q1 + "、咖啡机×" + q2 + "，合计 ¥" + cartTotal)}>复制清单</button>
      <button tone="ghost" onClick={() => { setQ0(0); setQ1(0); setQ2(0); }}>清空</button>
    </row>
  </row>
  <progress value={Math.min(3000, cartTotal)} max={3000}/>
</box>

<table columns={["商品型号", "分类", "到手价", "评分", "核心卖点", "时效"]} rows={catalog.map(p => [p.name, p.category, "¥" + p.price, "★ " + p.rating, p.highlight, p.ship])}/>
`,
  },
  {
    id: "mdx-hotel-booking",
    title: "京都旅馆预订卡",
    group: "demo",
    format: "mdx",
    prompt: "推荐一家京都鸭川边的温泉旅馆，可以选房型、入住晚数、加选早餐并算含税总价。",
    description: "AsyncImage 异步配图 + 房型切换 + 入住晚数滑块 + 附加服务实时算总价。",
    images: {
      "kyoto-hero": {
        url: "/mock/hotel-kyoto.svg",
        alt: "鸭川月见町屋温泉旅馆实景",
      },
    },
    bindings: {
      hotel: {
        name: "鸭川月见町屋温泉旅馆",
        location: "京都市东山区 · 步行至祇园 6 分钟",
        rating: "4.9",
        reviews: 628,
        rooms: {
          garden: { name: "庭院大床房", area: "38㎡", rate: 1680, perk: "含公共桧木温泉" },
          river: { name: "鸭川河景双床", area: "46㎡", rate: 2180, perk: "全景露台 · 免费迷你吧" },
          onsen: { name: "露天私汤套房", area: "64㎡", rate: 3280, perk: "独立露天温泉 · 延迟退房" },
        },
      },
    },
    dil: `## 京都鸭川温泉旅馆推荐

配图通过 \`AsyncImage\` 异步补入；房型、晚数与附加服务切换后，**图片不会重新闪烁**，总价在本地实时计算。

const [room, setRoom] = useState("river")
const [nights, setNights] = useState(2)
const [breakfast, setBreakfast] = useState(true)
const [pickup, setPickup] = useState(false)
const [booked, setBooked] = useState(false)
const info = hotel.rooms[room] || hotel.rooms.river
const roomSubtotal = info.rate * nights
const addonSubtotal = (breakfast ? 240 * nights : 0) + (pickup ? 360 : 0)
const tax = Math.round((roomSubtotal + addonSubtotal) * 0.1)
const grandTotal = roomSubtotal + addonSubtotal + tax

<box border padding={4} gap={3} background="card">
  <row justify="between" align="center" gap={2}>
    <row gap={2}>
      <badge tone="accent">★ \${hotel.rating} · \${hotel.reviews} 评</badge>
      <badge tone="warm">入住前 72h 免费取消</badge>
    </row>
    <caption>\${info.area}</caption>
  </row>

  <AsyncImage query="kyoto kamogawa riverside ryokan hot spring" aspectRatio="16:10" id="kyoto-hero"/>

  <stack gap={1}>
    <title size="lg">\${hotel.name}</title>
    <caption>📍 \${hotel.location}</caption>
  </stack>

  <stack gap={2}>
    <text size="sm" tone="muted">选择房型（\${info.perk}）</text>
    <row gap={2}>
      <button tone={room === "garden" ? "active" : "ghost"} onClick={() => setRoom("garden")}>庭院大床 ¥1,680</button>
      <button tone={room === "river" ? "active" : "ghost"} onClick={() => setRoom("river")}>鸭川河景 ¥2,180</button>
      <button tone={room === "onsen" ? "active" : "ghost"} onClick={() => setRoom("onsen")}>私汤套房 ¥3,280</button>
    </row>
  </stack>

  <slider min={1} max={7} value={nights} onChange={setNights} label="入住晚数"/>

  <stack gap={1}>
    <switch checked={breakfast} onChange={setBreakfast} label="双人京怀石早餐（+¥240 / 晚）"/>
    <switch checked={pickup} onChange={setPickup} label="京都站商务车专车接送（+¥360 / 次）"/>
  </stack>

  <box background="soft" padding={3} gap={2} radius={12}>
    <row justify="between" align="center"><text size="sm" tone="muted">\${info.name} × \${nights} 晚</text><text size="sm">¥\${roomSubtotal}</text></row>
    <row justify="between" align="center"><text size="sm" tone="muted">餐食与接送附加项</text><text size="sm">¥\${addonSubtotal}</text></row>
    <row justify="between" align="center"><text size="sm" tone="muted">税费与入汤税（10%）</text><text size="sm">¥\${tax}</text></row>
    <divider/>
    <row justify="between" align="baseline">
      <text size="md">含税总价</text>
      <title size="xl">¥\${grandTotal}</title>
    </row>
  </box>

  {#if booked}
    <box background="accent" padding={3} radius={12}>
      <row justify="between" align="center" gap={2}>
        <text tone="accent">✓ 已锁定行程草稿：\${info.name} · \${nights} 晚（¥\${grandTotal}）</text>
        <button tone="ghost" onClick={() => setBooked(false)}>修改</button>
      </row>
    </box>
  {/if}

  <row gap={2}>
    <button tone="default" onClick={() => setBooked(true)}>\${booked ? "已保存行程草稿" : "锁定行程报价 · ¥" + grandTotal}</button>
    <button tone="secondary" onClick={() => GenUI.copy(hotel.name + " · " + info.name + " " + nights + "晚，含税 ¥" + grandTotal)}>复制报价单</button>
  </row>
</box>
`,
  },
  {
    id: "mdx-appblock",
    title: "复节奏可视化 · AppBlock",
    group: "demo",
    format: "mdx",
    prompt: "用互动可视化帮我直观感受音乐里的「三对二（3:2）」复节奏。",
    description: "AppBlock 逃生舱：在无同源权限的隔离 iframe 中运行自定义 Canvas 动画并继承主题令牌。",
    dil: `## 三对二（3:2）复节奏可视化

内置组件目录适合表单与商品卡；涉及 Canvas 节拍动画或自定义可视化时，模型切换到 **AppBlock 逃生舱**，由宿主注入 \`--viz-*\` 主题变量并在严格隔离 iframe 中运行。

<AppBlock title="3:2 Polyrhythm · Canvas 节拍器" height={230}>
<div class="wrap">
  <div class="bar">
    <button id="toggle" class="primary">▶ 开始演奏</button>
    <label class="bpm">速度 <input id="bpm" type="range" min="50" max="140" value="84"/> <b id="bpmVal">84 BPM</b></label>
  </div>
  <canvas id="cv" width="600" height="126"></canvas>
  <div class="hint">上轨：3 拍（红砂） · 下轨：2 拍（翠绿） · 在第 1 拍同时重合</div>
</div>
<style>
  .wrap { display: flex; flex-direction: column; gap: 10px; }
  .bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
  .bpm { display: inline-flex; align-items: center; gap: 8px; color: var(--viz-muted); font-size: 13px; }
  canvas { width: 100%; height: 126px; background: var(--viz-panel); border: 1px solid var(--viz-border); border-radius: 12px; display: block; }
  .hint { font-size: 12px; color: var(--viz-muted); }
</style>
<script>
(function(){
  var cv = document.getElementById("cv"), ctx = cv.getContext("2d");
  var btn = document.getElementById("toggle"), bpmEl = document.getElementById("bpm"), bpmVal = document.getElementById("bpmVal");
  var running = false, phase = 0, last = 0;
  bpmEl.addEventListener("input", function(){ bpmVal.textContent = bpmEl.value + " BPM"; });
  btn.addEventListener("click", function(){
    running = !running;
    btn.textContent = running ? "⏸ 暂停" : "▶ 开始演奏";
    if (running) { last = performance.now(); requestAnimationFrame(loop); }
  });
  function draw(){
    var w = cv.width, h = cv.height;
    ctx.clearRect(0, 0, w, h);
    var pad = 42, span = w - pad * 2;
    [38, 88].forEach(function(y){
      ctx.strokeStyle = "#d8cfc0"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(w - pad, y); ctx.stroke();
    });
    var px = pad + phase * span;
    ctx.strokeStyle = "rgba(31,27,22,0.22)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px, 16); ctx.lineTo(px, h - 16); ctx.stroke();
    for (var i = 0; i < 3; i++) {
      var t = i / 3, x = pad + t * span, hot = Math.abs(phase - t) < 0.05;
      ctx.fillStyle = hot ? "#c94c2e" : "#d9826c";
      ctx.beginPath(); ctx.arc(x, 38, hot ? 12 : 8, 0, Math.PI * 2); ctx.fill();
    }
    for (var j = 0; j < 2; j++) {
      var t2 = j / 2, x2 = pad + t2 * span, hot2 = Math.abs(phase - t2) < 0.05;
      ctx.fillStyle = hot2 ? "#0f7a5a" : "#67ad96";
      ctx.beginPath(); ctx.arc(x2, 88, hot2 ? 12 : 8, 0, Math.PI * 2); ctx.fill();
    }
  }
  function loop(now){
    if (!running) return;
    var dt = (now - last) / 1000; last = now;
    phase = (phase + dt * (Number(bpmEl.value) / 120)) % 1;
    draw();
    requestAnimationFrame(loop);
  }
  draw();
})();
</script>
</AppBlock>
`,
  },
  {
    id: "mdx-bagel",
    title: "贝果配方换算",
    group: "demo",
    format: "mdx",
    prompt: "帮我把做 3 个贝果的配方调整为做 7 个的用量。",
    description: "类 MDX：按钮改数量，用量本地重算。",
    dil: `## 贝果配方

要做 \${n} 个贝果，将原来做 3 个的用量乘以 \${n}/3。

const [n, setN] = useState(7)
const scale = n / 3

<box border padding={3} gap={2}>
  <row gap={2}>
    <button onClick={() => setN(Math.max(1, n - 1))}>减少贝果数量</button>
    <title size="xl">\${n}</title>
    <button onClick={() => setN(n + 1)}>增加贝果数量</button>
  </row>
  <row gap={2}><text>高筋面粉</text><title>\${Math.round(225 * scale)} 克</title></row>
  <row gap={2}><text>水</text><title>\${Math.round(135 * scale)} 克</title></row>
  <row gap={2}><text>盐</text><title>\${Math.round(6 * scale)} 克</title></row>
</box>
`,
  },
  {
    id: "mdx-startrail",
    title: "星轨曝光",
    group: "demo",
    format: "mdx",
    prompt: "为什么星轨是弯曲的？",
    description: "滑块改曝光时间，说明文字跟着变。",
    dil: `## 为什么星轨是弯曲的？

星轨之所以呈弧形，是因为地球在自转。曝光越长，弧线越明显。

const [mins, setMins] = useState(15)

<box border padding={3} gap={2}>
  <caption>曝光时间</caption>
  <slider min={5} max={60} value={mins} onChange={setMins} label="分钟"/>
  <title size="xl">\${mins} 分钟</title>
  <text>\${mins < 10 ? "短曝光只能看到很短的弧。" : mins < 30 ? "中等曝光已经能看出弯曲。" : "长曝光会拉出明显的同心弧。"}</text>
</box>
`,
  },
  {
    id: "mdx-sunset",
    title: "海岸日落模拟",
    group: "demo",
    format: "mdx",
    prompt: "为什么年中和年末在海边看到的日落位置不一样？",
    description: "滑块改日期，方位角本地计算，不重调模型。",
    dil: `## 海岸日落

太阳落点随季节移动，是因为地球有 23.4° 的轴倾角。

const [day, setDay] = useState(172)
const bearing = Math.round(270 + 30 * Math.sin(((day - 80) / 365) * Math.PI * 2))

<box border padding={3} gap={2}>
  <caption>模拟日期</caption>
  <slider min={1} max={365} value={day} onChange={setDay} label="一年中的第几天"/>
  <stat label="日落方位" value={bearing + "°"} hint={bearing > 285 ? "偏西北" : bearing < 255 ? "偏西南" : "接近正西"}/>
  <text>拖动滑块，看日落沿地平线移动。方位是近似值。</text>
</box>
`,
  },
  {
    id: "mdx-weather",
    title: "西雅图 vs 波特兰",
    group: "demo",
    format: "mdx",
    prompt: "对比西雅图和波特兰周日的天气。",
    description: "类 MDX 并排对比，不再堆两张预制天气卡。",
    dil: `## 周日天气对比

周日两地都比较干爽。波特兰稍暖，阳光也更早出来。

<grid columns={2} gap={3}>
  <box border padding={3} gap={2}>
    <caption>华盛顿州西雅图</caption>
    <title size="xl">53°F</title>
    <text>雾 → 晴</text>
    <caption>最低温 38°F · 降雨 2%</caption>
  </box>
  <box border padding={3} gap={2}>
    <caption>俄勒冈州波特兰</caption>
    <title size="xl">56°F</title>
    <text>以晴为主</text>
    <caption>最低温 39°F · 降雨 3%</caption>
  </box>
</grid>
`,
  },
  {
    id: "mdx-custom-components",
    title: "自定义组件接入",
    group: "demo",
    format: "mdx",
    prompt: "演示业务自定义优惠券组件 CouponTicket 和嵌套容器 BrandCallout。",
    description: "extendCatalog + lifecycle（mount/update/unmount + childrenSlot）双向联动 MDX 状态。",
    dil: `## 业务自定义组件演示

下面这张卡片里，\`CouponTicket\`（领券票据）和 \`BrandCallout\`（带子插槽的高亮容器）都是宿主通过 \`extendCatalog\` + \`components\` 注册的业务组件，与标准组件无缝混排并共享本地 \`useState\`。

const [qty, setQty] = useState(1)
const [coupon, setCoupon] = useState(false)
const subtotal = qty * 1299
const finalPrice = Math.max(0, subtotal - (coupon ? 150 : 0))

<card title="Pro Studio 无线麦克风" subtitle="自定义组件 + 内置组件混排">
  <slider min={1} max={5} value={qty} onChange={setQty} label="购买数量"/>
  <CouponTicket code="IUI2026" discount={150} applied={coupon} onToggle={() => setCoupon(!coupon)}/>
  <BrandCallout title="实时结算提示">
    <row justify="between" align="baseline">
      <text tone="muted">应付金额（共 \${qty} 件）</text>
      <title size="xl">¥\${finalPrice}</title>
    </row>
    <caption>点击上方自定义 CouponTicket，将直接通过 ctx.emit 更新 MDX 里的 coupon 状态，0 次模型调用。</caption>
  </BrandCallout>
</card>
`,
  },
  {
    id: "mdx-stream",
    title: "边流边交互",
    group: "demo",
    format: "mdx",
    prompt: "先给我一个可拖的滑块，后面再补充说明。",
    description: "起始标签写完就隐式闭合，控件可以先用。",
    dil: `## 先交互，后写完

const [n, setN] = useState(3)

<box border padding={3} gap={2}>
  <slider min={1} max={10} value={n} onChange={setN} label="当前值"/>
  <title size="xl">\${n}</title>
</box>

后面这段说明会继续流式写完。类 MDX 方案在起始标签写完后立刻隐式闭合，所以滑块可以在后文到达之前先拖。
`,
  },
  {
    id: "mdx-throw",
    title: "表达式抛错",
    group: "edge",
    format: "mdx",
    prompt: "这段 MDX 里有一处会抛错。",
    description: "运行时只拿掉出错节点，前后文继续显示。",
    dil: `## 错误隔离

正常文本还在。

<title>\${missing.value}</title>
<text>抛错的表达式不应拖垮整页。</text>
`,
  },
  {
    id: "mdx-binding-miss",
    title: "绑定缺失",
    group: "edge",
    format: "mdx",
    prompt: "引用一个并不存在的商品字段。",
    description: "绑定失败时插值为空，其余界面继续渲染。",
    dil: `## 绑定缺失

<title>\${product0.displayed_price}</title>
<text>没有商品数据时，这一行可以为空，但页面不能崩。</text>
`,
  },
  {
    id: "mdx-refresh",
    title: "刷新后状态",
    group: "edge",
    format: "mdx",
    prompt: "先点几次按钮，再刷新页面。",
    description: "点几次加一后刷新，应恢复到上次的值。",
    dil: `## 刷新观察

const [n, setN] = useState(1)

当前值 \${n}
<button onClick={() => setN(n + 1)}>加一</button>
`,
  },
  {
    id: "mdx-implicit",
    title: "隐式闭合",
    group: "edge",
    format: "mdx",
    prompt: "流式输出一个还没写完结束标签的盒子。",
    description: "MDX 方案在起始标签完成后立刻隐式闭合，空盒子也会先出现。",
    dil: `## 隐式闭合

<box border padding={3} gap={2}>
  <text>起始标签写完后，盒子会先出现，子节点继续往里填。</text>
</box>
`,
  },
];

export function getScenario(id: string): Scenario | undefined {
  const found = SCENARIOS.find((item) => item.id === id);
  if (!found) return undefined;
  return { ...found, format: found.format ?? "dil" };
}

function buildLongDil(): string {
  const sections = Array.from({ length: 18 }, (_, i) => {
    return `## 第 ${i + 1} 节

这是一段用来拉长回复的说明文字，编号 ${i + 1}。它会进入常量表，结构稳定后只打文本补丁。

<box border padding={2} gap={1}>
  <caption>条目 ${i + 1}</caption>
  <text>长回复用来观察编译耗时、补丁体积和渲染 diff。</text>
</box>
`;
  }).join("\n");
  return `## 长回复压力测试

{@body const [n, setN] = DIL.useState(5)}
<box border padding={3} gap={2}>
  <slider min={1} max={20} value={n} onChange={setN} label="密度"/>
  <title>当前值 {n}</title>
</box>

${sections}
`;
}
