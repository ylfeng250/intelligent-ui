# 状态、动作闭环与防重复锁定

## 1. 本地状态 `useState`（0 次模型调用）

在 MDX 顶部单行声明 `useState` 和派生计算变量，所有滑块、选项卡、开关、SKU 切换全部在客户端 Worker 沙箱内即时计算，**零网络往返、零模型调用**：

```mdx
const [qty, setQty] = useState(1)
const [coupon, setCoupon] = useState(true)
const total = Math.max(0, product.basePrice * qty - (coupon ? 150 : 0))

<card title={product.title}>
  <switch checked={coupon} onChange={setCoupon} label="使用满减券（立减 ¥150）"/>
  <slider min={1} max={10} value={qty} onChange={setQty} label="购买数量"/>
  <title size="xl">实付 ¥${total}</title>
</card>
```

::: tip 焦点不丢失的 Keyed 协调
动态列表请使用 `key={item.id}`，即使在 `{#if}` 条件插入或 `{#each}` 排序变化时，兄弟 `<input>` 的 DOM 节点与光标焦点也会被完整保留。
:::

## 2. 宿主动作闭环（`GenUI.*`）

需要触发宿主副作用（复制、提交订单、发下一轮对话、跳转链接）时，在用户手势事件回调（`onClick` / `onSubmit`）中调用 `GenUI.<action>`：

- **硬用户手势门控**：渲染期直接写 `${GenUI.issueNewTurn("auto")}` 会被运行时静默拦截，只有真实点击或表单提交才会发出 `ActionEnvelope`。
- **异步状态回传**：宿主 `onAction` 可以返回同步值或 `Promise`，结果或异常会自动回传沙箱，驱动响应式状态查询：
  - `GenUI.isPending("submit")`
  - `GenUI.status("submit")` → `"idle" | "pending" | "ok" | "error" | "cancelled"`
  - `GenUI.result("submit")`
  - `GenUI.error("submit")`

```mdx
<button
  loading={GenUI.isPending("createOrder")}
  onClick={() => GenUI.createOrder({ sku, qty }, { idempotencyKey: "order-" + sku })}
>
  {GenUI.status("createOrder") === "ok" ? "下单成功" : "立即下单"}
</button>
```

## 3. 一次性按钮与表单提交后锁定（`v0.6.0`）

在审批、领券、确认下单、意见提交等业务场景里，最常见的需求是**“允许操作一次，成功后保留原值并永久禁用，防止重复提交”**。KinetUI 在协议与运行时层原生提供了声明式支持：

### 一次性按钮：`<button once>`

```mdx
<button once onClick={() => GenUI.approveLeave({ id: ticket.id })}>
  {GenUI.status("approveLeave") === "ok" ? "已同意" : "同意审批"}
</button>
```

行为保障：
1. 点击瞬间若触发宿主动作，按钮立即进入 `disabled` + `loading` 态，运行时硬拦截连点。
2. 若前置 `GenUI.validate` 校验不通过，或宿主 `onAction` 返回错误 / 用户取消二次确认，**自动解锁**允许修改重试。
3. 执行成功后永久锁定，并随 `stateAdapter` 持久化——**刷新页面或重新打开历史消息后依然保持禁用**。

### 表单提交后整表锁定：`<form lockOnSubmit>`

```mdx
const [name, setName] = useState("")
const [email, setEmail] = useState("")
const check = GenUI.validate({ name, email }, {
  name: { required: true },
  email: { required: true, email: true },
})

<form lockOnSubmit onSubmit={() => GenUI.submitBooking({ name, email }, { validate: check })}>
  <input label="姓名" required value={name} onChange={setName} error={check.errors.name}/>
  <input label="邮箱" type="email" required value={email} onChange={setEmail} error={check.errors.email}/>
  <button submit loading={GenUI.isPending("submitBooking")}>
    {GenUI.status("submitBooking") === "ok" ? "已提交" : "确认提交"}
  </button>
</form>
```

行为保障：
- 底层通过原生 `<fieldset class="dil-form-fieldset" disabled>` 实现**真禁用**：提交成功后**完整保留所有输入框、开关、滑块、选项的填写值**，同时彻底禁用鼠标点击、键盘 `Tab` 聚焦与程序派发。
- 若校验失败或宿主接口报错，整表自动解锁以便修正后重试；成功后永久锁定并持久化。

## 4. 真幂等与完成态持久化

- 传入 `{ idempotencyKey: "ord-1001" }` 时，运行时不仅拦截进行中（`pending`）的重复点击，也会永久拦截已完成（`ok`）的重复调用（仅在 `error` 或 `cancelled` 后允许重试）。
- `GenUI.status(name) === "ok"`、一次性锁和已完成幂等键全部随 `viewState` 通过 `stateAdapter` / `IntelligentUIArchive` 持久化；同时 `buildModelMessages()` 会自动过滤内部 `__iui_*` 键，**绝不污染发给大模型的 `<genui_state_snapshots>`**。

## 5. 宿主 Surface 级只读模式（`readOnly`）

在对话产品中，常需要把历史轮次的卡片或归档记录整体冻结为只读展示（保留用户当时填写的数据，但禁止一切交互和动作触发）：

```ts
// 方式 1：挂载时直接指定只读
const surface = createIntelligentUISurface({
  container,
  messageId: "msg_history_01",
  readOnly: true,
});

// 方式 2：运行中动态冻结/解冻
surface.setReadOnly(true);
console.log(surface.isReadOnly()); // true

// 方式 3：恢复历史存档时直接以只读模式渲染
await surface.loadArchive(savedArchive, { readOnly: true });
```

## 6. 多轮上下文感知与敏感状态脱敏

- 标记了 `<input type="password">` 或 `<input sensitive>` 的字段会被自动排除在 `getState()`、`stateAdapter` 持久化与 `<genui_state_snapshots>` 之外。
- `buildModelMessages()` 仅把用户实际改动过的脏状态（JSON 内 `<` / `>` / `&` 均做 Unicode 转义防提示注入）以及历史绑定真值 `<genui_binding_facts>` 追加到最新用户轮，历史助手消息保持原文不动以保护 Prompt Cache。
