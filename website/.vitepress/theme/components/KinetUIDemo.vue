<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useData, withBase } from "vitepress";
import { compileDil } from "../../../../src/compiler/compile.ts";
import { NativeRenderer } from "../../../../src/renderer/renderer.ts";
import { createRuntime } from "../../../../src/runtime/runtime.ts";
import { createStreamCompiler } from "../../../../src/sdk/server.ts";
import { validateMdx } from "../../../../src/sdk/validate.ts";
import { CATALOG } from "../../../../src/shared/catalog.ts";
import { emptyAppData, type AppData } from "../../../../src/shared/types.ts";

const props = withDefaults(
  defineProps<{
    title?: string;
    code: string;
    format?: "mdx" | "dil";
    bindings?: Record<string, unknown>;
    editable?: boolean;
    defaultTab?: "code" | "state" | "diagnostics";
    showInspector?: boolean;
    readOnlyToggle?: boolean;
    accent?: string;
  }>(),
  {
    format: "mdx",
    editable: true,
    defaultTab: "code",
    showInspector: true,
    readOnlyToggle: false,
  },
);

const { isDark, lang } = useData();
const isZh = computed(() => !lang.value?.toLowerCase().startsWith("en"));

const surfaceRef = ref<HTMLElement | null>(null);
const source = ref(props.code.trim());
const activeTab = ref<"code" | "state" | "diagnostics">(props.defaultTab);
const isStreaming = ref(false);
const isReadOnly = ref(false);
const actionToast = ref<string | null>(null);
const stateSnapshot = ref<Record<string, unknown>>({});
const opCount = ref(0);
const interactionCount = ref(0);
const diagnostics = ref<Array<{ severity: string; code: string; message: string }>>([]);
const runtimeError = ref<string | null>(null);

let renderer: NativeRenderer | null = null;
let runtime: ReturnType<typeof createRuntime> | null = null;
let streamTimer: ReturnType<typeof setInterval> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let editTimer: ReturnType<typeof setTimeout> | null = null;

const MOCK_ORDERS = [
  { id: "ORD-1042", customer: "林知夏", status: "paid", city: "上海", amount: 2499 },
  { id: "ORD-1043", customer: "陈序言", status: "shipped", city: "杭州", amount: 1299 },
  { id: "ORD-1044", customer: "周望舒", status: "paid", city: "北京", amount: 3899 },
  { id: "ORD-1045", customer: "许清晏", status: "pending", city: "深圳", amount: 899 },
  { id: "ORD-1046", customer: "苏沐晴", status: "shipped", city: "成都", amount: 1699 },
];

function showToast(msg: string) {
  actionToast.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    actionToast.value = null;
  }, 3600);
}

function stopStream() {
  if (streamTimer) {
    clearInterval(streamTimer);
    streamTimer = null;
  }
  isStreaming.value = false;
}

function makeAppData(extraBindings?: Record<string, unknown>): AppData {
  const base = emptyAppData();
  if (extraBindings && Object.keys(extraBindings).length > 0) {
    base.opGenui.modelDataBindings = { ...extraBindings };
  }
  return base;
}

function refreshDiagnostics(src: string) {
  try {
    const res = validateMdx(src, {
      format: props.format,
      catalog: CATALOG,
      bindings: props.bindings,
    });
    diagnostics.value = res.issues.map((d) => ({
      severity: d.severity,
      code: d.code,
      message: d.message,
    }));
  } catch {
    diagnostics.value = [];
  }
}

function initEngine() {
  if (!surfaceRef.value) return;
  renderer?.destroy();

  runtime = createRuntime({
    surfaceId: `docs_${Math.random().toString(36).slice(2, 8)}`,
    onOps(ops, meta) {
      renderer?.apply(ops);
      opCount.value = meta.opCount;
      stateSnapshot.value = runtime?.getState() ?? {};
    },
    onAction(name, payload, envelope) {
      if (name === "copy") {
        const text = typeof payload === "string" ? payload : JSON.stringify(payload);
        navigator.clipboard?.writeText(text).catch(() => {});
        showToast(isZh.value ? `已复制：${text.slice(0, 60)}` : `Copied: ${text.slice(0, 60)}`);
        runtime?.resolveActionResult({
          name,
          actionId: envelope.actionId,
          status: "ok",
          result: { copied: true },
        });
        return;
      }

      if (name === "openUrl") {
        const url = typeof payload === "string" ? payload : "";
        showToast(isZh.value ? `已拦截演示跳转：${url}` : `Demo link action: ${url}`);
        runtime?.resolveActionResult({
          name,
          actionId: envelope.actionId,
          status: "ok",
          result: { opened: false },
        });
        return;
      }

      const payloadObj =
        payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
      const shouldFail = Boolean(payloadObj?.simulateError);

      showToast(
        isZh.value
          ? `触发动作 GenUI.${name} → 处理中...`
          : `Dispatched GenUI.${name} → pending...`,
      );

      setTimeout(() => {
        if (shouldFail) {
          runtime?.resolveActionResult({
            name,
            actionId: envelope.actionId,
            status: "error",
            error: isZh.value ? "模拟服务端校验失败，已自动解锁可重试" : "Simulated server error — unlocked for retry",
          });
          showToast(
            isZh.value
              ? `GenUI.${name} 返回失败（按钮/表单已自动解锁）`
              : `GenUI.${name} failed (auto-unlocked for retry)`,
          );
        } else {
          runtime?.resolveActionResult({
            name,
            actionId: envelope.actionId,
            status: "ok",
            result: { ok: true, id: `DEMO-${Date.now().toString().slice(-4)}` },
          });
          showToast(
            isZh.value
              ? `GenUI.${name} 执行成功 · Payload: ${JSON.stringify(payload ?? {})}`
              : `GenUI.${name} succeeded · Payload: ${JSON.stringify(payload ?? {})}`,
          );
        }
      }, 320);
    },
    onQuery(request) {
      setTimeout(() => {
        const params = (request.params ?? {}) as Record<string, unknown>;
        if (request.name === "searchOrders") {
          const status = String(params.status ?? "all");
          const keyword = String(params.q ?? "").trim().toLowerCase();
          const filtered = MOCK_ORDERS.filter((row) => {
            if (status !== "all" && row.status !== status) return false;
            if (
              keyword &&
              !row.customer.toLowerCase().includes(keyword) &&
              !row.city.toLowerCase().includes(keyword) &&
              !row.id.toLowerCase().includes(keyword)
            ) {
              return false;
            }
            return true;
          });
          runtime?.resolveQueryResult({
            key: request.key,
            queryId: request.queryId,
            status: "ok",
            data: {
              total: filtered.length,
              revenue: filtered.reduce((sum, item) => sum + item.amount, 0),
              rows: filtered.map((r) => [r.id, r.customer, r.city, r.status, `¥${r.amount}`]),
            },
          });
          return;
        }
        runtime?.resolveQueryResult({
          key: request.key,
          queryId: request.queryId,
          status: "ok",
          data: { ok: true, params },
        });
      }, 220);
    },
    onError(message) {
      runtimeError.value = message;
    },
  });

  renderer = new NativeRenderer(
    surfaceRef.value,
    (fnId, args) => {
      interactionCount.value += 1;
      runtime?.dispatch(fnId, args);
    },
    {
      appBlockSandboxUrl: withBase("/iui-sandbox.html"),
      urlPolicy: { mode: "https-only" },
      readOnly: isReadOnly.value,
    },
  );
}

function renderImmediate(src: string, resetState = false) {
  stopStream();
  runtimeError.value = null;
  if (!runtime || !renderer) initEngine();
  if (!runtime || !renderer) return;

  if (resetState) {
    runtime.reset();
    renderer.reset();
    interactionCount.value = 0;
  }

  refreshDiagnostics(src);
  const appData = makeAppData(props.bindings);
  const compiled = compileDil(src, {
    format: props.format,
    catalog: CATALOG,
    appData,
  });

  renderer.setAppData(compiled.appData);
  runtime.load(compiled.code, compiled.constants, compiled.appData);
  stateSnapshot.value = runtime.getState();
}

function replayStream() {
  stopStream();
  runtimeError.value = null;
  if (!runtime || !renderer) initEngine();
  if (!runtime || !renderer) return;

  runtime.reset();
  renderer.reset();
  interactionCount.value = 0;

  const full = source.value;
  refreshDiagnostics(full);

  const compiler = createStreamCompiler({
    format: props.format,
    wireMode: "compile",
    catalog: CATALOG,
    bindings: props.bindings,
  });

  isStreaming.value = true;
  let offset = 0;
  const chunkSize = Math.max(12, Math.ceil(full.length / 42));

  const applyWireEvent = (ev: ReturnType<typeof compiler.push>) => {
    if (!ev || !ev.compiled) return;
    const { code, constants, appData } = ev.compiled;
    if (appData) renderer?.setAppData(appData);
    if (typeof code === "string") {
      runtime?.load(code, constants ?? {}, appData);
    } else if (constants || appData) {
      runtime?.updateData(constants ?? {}, appData);
    }
    stateSnapshot.value = runtime?.getState() ?? {};
  };

  streamTimer = setInterval(() => {
    if (offset >= full.length) {
      stopStream();
      void compiler.finish().then((tailEvents) => {
        for (const ev of tailEvents) applyWireEvent(ev);
      });
      return;
    }
    const delta = full.slice(offset, offset + chunkSize);
    offset += chunkSize;
    applyWireEvent(compiler.push(delta));
  }, 28);
}

function resetDemo() {
  source.value = props.code.trim();
  isReadOnly.value = false;
  renderer?.setReadOnly(false);
  renderImmediate(source.value, true);
  showToast(isZh.value ? "已重置源码与交互状态" : "Reset source and state");
}

function toggleReadOnly() {
  isReadOnly.value = !isReadOnly.value;
  renderer?.setReadOnly(isReadOnly.value);
}

function onSourceInput() {
  if (editTimer) clearTimeout(editTimer);
  editTimer = setTimeout(() => {
    renderImmediate(source.value, false);
  }, 180);
}

watch(
  () => props.code,
  (next) => {
    source.value = next.trim();
    renderImmediate(source.value, true);
  },
);

onMounted(() => {
  initEngine();
  renderImmediate(source.value, true);
});

onBeforeUnmount(() => {
  stopStream();
  if (toastTimer) clearTimeout(toastTimer);
  if (editTimer) clearTimeout(editTimer);
  renderer?.destroy();
});

const formattedState = computed(() => JSON.stringify(stateSnapshot.value, null, 2));
</script>

<template>
  <div class="kui-demo" :data-iui-theme="isDark ? 'dark' : 'light'" :data-iui-accent="accent || undefined">
    <div class="kui-demo-header">
      <div class="kui-demo-title-wrap">
        <span class="kui-demo-badge">{{ format.toUpperCase() }}</span>
        <strong v-if="title" class="kui-demo-title">{{ title }}</strong>
        <span class="kui-demo-meta">
          {{ isZh ? `本地交互 ${interactionCount} 次 · 0 次模型调用` : `${interactionCount} local actions · 0 LLM calls` }}
        </span>
      </div>
      <div class="kui-demo-actions">
        <button
          v-if="readOnlyToggle"
          type="button"
          class="kui-demo-btn"
          :class="{ active: isReadOnly }"
          @click="toggleReadOnly"
        >
          {{ isReadOnly ? (isZh ? "只读已锁定" : "Read-Only ON") : (isZh ? "切换只读态" : "Read-Only") }}
        </button>
        <button type="button" class="kui-demo-btn primary" :disabled="isStreaming" @click="replayStream">
          {{ isStreaming ? (isZh ? "流式渲染中..." : "Streaming...") : (isZh ? "▶ 流式回放" : "▶ Stream") }}
        </button>
        <button type="button" class="kui-demo-btn" @click="resetDemo">
          {{ isZh ? "↻ 重置" : "↻ Reset" }}
        </button>
      </div>
    </div>

    <div class="kui-demo-stage">
      <div ref="surfaceRef" class="kui-demo-surface"></div>
      <div v-if="runtimeError" class="kui-demo-error">
        {{ isZh ? "运行时提示：" : "Runtime notice: " }}{{ runtimeError }}
      </div>
      <div v-if="actionToast" class="kui-demo-toast">
        {{ actionToast }}
      </div>
    </div>

    <div v-if="showInspector" class="kui-demo-inspector">
      <div class="kui-demo-tabs">
        <button
          type="button"
          class="kui-demo-tab"
          :class="{ active: activeTab === 'code' }"
          @click="activeTab = 'code'"
        >
          {{ isZh ? (editable ? "可编辑源码" : "源码") : (editable ? "Live Source" : "Source") }}
        </button>
        <button
          type="button"
          class="kui-demo-tab"
          :class="{ active: activeTab === 'state' }"
          @click="activeTab = 'state'"
        >
          {{ isZh ? "实时状态" : "Live State" }}
        </button>
        <button
          type="button"
          class="kui-demo-tab"
          :class="{ active: activeTab === 'diagnostics' }"
          @click="activeTab = 'diagnostics'"
        >
          {{ isZh ? `静态校验 (${diagnostics.length})` : `Diagnostics (${diagnostics.length})` }}
        </button>
        <span class="kui-demo-ops">UI Ops: {{ opCount }}</span>
      </div>

      <div v-if="activeTab === 'code'" class="kui-demo-pane">
        <textarea
          v-if="editable"
          v-model="source"
          class="kui-demo-editor"
          spellcheck="false"
          :rows="Math.min(18, Math.max(5, source.split('\n').length + 1))"
          @input="onSourceInput"
        />
        <pre v-else class="kui-demo-pre"><code>{{ source }}</code></pre>
      </div>

      <div v-else-if="activeTab === 'state'" class="kui-demo-pane">
        <pre class="kui-demo-pre"><code>{{ formattedState }}</code></pre>
      </div>

      <div v-else class="kui-demo-pane">
        <div v-if="diagnostics.length === 0" class="kui-demo-ok">
          {{ isZh ? "✓ 通过 validateMdx 全部语法、组件目录与安全校验，0 条告警。" : "✓ Passed all validateMdx syntax, catalog, and security checks." }}
        </div>
        <ul v-else class="kui-demo-diags">
          <li v-for="(d, idx) in diagnostics" :key="idx" :class="`diag-${d.severity}`">
            <code>{{ d.code }}</code>
            <span>{{ d.message }}</span>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>
