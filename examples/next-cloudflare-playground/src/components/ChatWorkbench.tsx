"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Sparkles,
  Send,
  RotateCcw,
  PanelRight,
  Headphones,
  Building2,
  BarChart3,
  Music,
  CheckCircle2,
  Loader2,
  ChevronRight,
  Layers,
  Copy,
  Settings2,
  KeyRound,
  Eye,
  EyeOff,
  ShieldCheck,
  X,
  Moon,
  Sun,
  AlertCircle,
} from "lucide-react";
import {
  detectClientCapabilities,
  type IncomingStreamEvent,
  type IntelligentUIAction,
} from "kinetui/client";
import { IntelligentUIView } from "./IntelligentUIView";

type ProviderPresetId =
  | "workers-ai"
  | "openai"
  | "deepseek"
  | "openrouter"
  | "siliconflow"
  | "groq"
  | "custom";

type ProviderPreset = {
  id: ProviderPresetId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  sendThinkingParam?: boolean;
  noKeyRequired?: boolean;
};

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "workers-ai",
    label: "免费体验 (Workers AI)",
    baseUrl: "",
    defaultModel: "@cf/qwen/qwen3.8-27b",
    suggestedModels: ["@cf/qwen/qwen3.8-27b", "@cf/qwen/qwen2.5-coder-32b-instruct"],
    noKeyRequired: true,
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    suggestedModels: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-flash",
    suggestedModels: ["deepseek-flash", "deepseek-pro"],
    sendThinkingParam: true,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    suggestedModels: ["openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet", "deepseek/deepseek-chat"],
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "Qwen/Qwen2.5-72B-Instruct",
    suggestedModels: ["Qwen/Qwen2.5-72B-Instruct", "deepseek-ai/DeepSeek-V3"],
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    suggestedModels: ["llama-3.3-70b-versatile", "openai/gpt-oss-20b"],
  },
  {
    id: "custom",
    label: "自定义",
    baseUrl: "",
    defaultModel: "",
    suggestedModels: [],
  },
];

type StoredApiConfig = {
  preset: ProviderPresetId;
  baseUrl: string;
  apiKey: string;
  model: string;
  enableTools: boolean;
  enableThinking: boolean;
  sendThinkingParam: boolean;
};

const CONFIG_STORAGE_KEY = "iui:byok-openai-config:v1";

const DEFAULT_API_CONFIG: StoredApiConfig = {
  preset: "workers-ai",
  baseUrl: "",
  apiKey: "",
  model: "@cf/qwen/qwen3.8-27b",
  enableTools: true,
  enableThinking: false,
  sendThinkingParam: false,
};

type ToolTrace = {
  id: string;
  name: string;
  label: string;
  status: "running" | "ok" | "error";
  args?: Record<string, unknown>;
  summary?: string;
  bindAs?: string;
  data?: unknown;
};

type Turn = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  wireMode?: "compile" | "mdx";
  thinking?: string;
  tools?: ToolTrace[];
  patches?: IncomingStreamEvent[];
  streaming?: boolean;
  error?: string;
};

type StarterPrompt = {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  prompt: string;
  icon: "headphones" | "hotel" | "chart" | "music";
};

const STARTERS: StarterPrompt[] = [
  {
    id: "product",
    badge: "工具绑定 + SKU 商品卡",
    title: "旗舰降噪耳机智能商品卡",
    subtitle: "触发内置商品库工具，生成配色切换、延保补贴开关与实时购物车",
    prompt:
      "帮我查一下 Sony WH-1000XM6 旗舰降噪耳机的实时价格和库存，做一个好看的可交互商品卡：支持切换曜夜黑/铂金银/暖砂金配色并同步切图、开关延保和满减补贴、调整数量、显示库存进度条和立省金额，以及加入购物车和复制到手价按钮。",
    icon: "headphones",
  },
  {
    id: "hotel",
    badge: "A2UI 全家桶预订卡",
    title: "京都鸭川温泉旅馆预订",
    subtitle: "Tabs 选项卡 + 入住日期 + 多选偏好 + 滑块算总价 + 退改政策弹窗",
    prompt:
      "帮我查京都鸭川温泉旅馆的实时房态，生成一个带选项卡（预订配置 / 费用明细 / 语音导览）的预订卡片：包含入住日期选择、入住晚数滑块、房型切换、多选出行偏好芯片（如含怀石早餐、机场接机）、给前台备注多行输入框、语音导览播放器以及点击可打开的退改政策弹窗。",
    icon: "hotel",
  },
  {
    id: "saas",
    badge: "实时图表 + 报价器",
    title: "SaaS 团队套餐 ROI 报价器",
    subtitle: "人数滑块 + 按年/按月切换 + 柱状对比图 + 方案参数对比表",
    prompt:
      "帮我做一个 SaaS 团队协作工具的互动报价与 ROI 计算器：支持拖动团队人数滑块（5~100人）、切换按月/按年付费（按年享 8 折）、选择版本（专业版 / 企业版），实时展示月费与年省金额，下方用柱状图对比不同版本总成本，并附一张核心权益对比表。",
    icon: "chart",
  },
  {
    id: "appblock",
    badge: "AppBlock 隔离逃生舱",
    title: "互动 3:2 复节奏可视化",
    subtitle: "目录外 Canvas 动画自动切换 AppBlock 隔离 iframe，无缝继承主题变量",
    prompt:
      "请使用 AppBlock 逃生舱给我做一个精致的 3:2 复节奏（Polyrhythm）Canvas 互动节拍器：带开始/暂停按钮、BPM 速度滑块，上下两条轨道分别显示 3 拍与 2 拍节点并随扫描线高亮跳动，使用 --viz-* 主题变量与页面风格保持一致。",
    icon: "music",
  },
];

const FOLLOW_UP_CHIPS = [
  "按我刚才在卡片里选的配置，帮我生成一段简洁的采购/预订确认摘要",
  "把上面的方案再做一个并排对比表格",
];

function StarterIcon({ kind }: { kind: StarterPrompt["icon"] }) {
  if (kind === "headphones") return <Headphones size={18} />;
  if (kind === "hotel") return <Building2 size={18} />;
  if (kind === "chart") return <BarChart3 size={18} />;
  return <Music size={18} />;
}

export function ChatWorkbench() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [wireMode, setWireMode] = useState<"compile" | "mdx">("compile");
  const [isStreaming, setIsStreaming] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<"mdx" | "compiled" | "state" | "ops">("mdx");
  const [modelCalls, setModelCalls] = useState(0);
  const [localInteractions, setLocalInteractions] = useState(0);
  const [pulseInteraction, setPulseInteraction] = useState(false);
  const [stateSnapshots, setStateSnapshots] = useState<Record<string, Record<string, unknown>>>({});
  const [opsLog, setOpsLog] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  // BYOK OpenAI-compatible config state
  const [apiConfig, setApiConfig] = useState<StoredApiConfig>(DEFAULT_API_CONFIG);
  const [draftConfig, setDraftConfig] = useState<StoredApiConfig>(DEFAULT_API_CONFIG);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [hydratedConfig, setHydratedConfig] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const chatScrollRef = useRef<HTMLElement | null>(null);
  const chatThreadRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const autoFollowRef = useRef(true);
  const scrollRafRef = useRef<number | null>(null);
  const isStreamingRef = useRef(false);
  isStreamingRef.current = isStreaming;
  const snapshotsRef = useRef(stateSnapshots);
  snapshotsRef.current = stateSnapshots;

  const isWorkersAi = apiConfig.preset === "workers-ai";
  const isConfigured =
    isWorkersAi ||
    Boolean(apiConfig.apiKey.trim() && apiConfig.baseUrl.trim() && apiConfig.model.trim());
  const displayModelName = isWorkersAi
    ? apiConfig.model.replace(/^@cf\/qwen\//, "")
    : apiConfig.model;

  // Load saved API config & theme from browser localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredApiConfig>;
        if (parsed.preset === "workers-ai" || (parsed.apiKey && parsed.apiKey.trim())) {
          const merged: StoredApiConfig = { ...DEFAULT_API_CONFIG, ...parsed };
          setApiConfig(merged);
          setDraftConfig(merged);
        }
      }
      const savedTheme = localStorage.getItem("iui:next-theme");
      if (savedTheme === "dark") {
        setTheme("dark");
        document.documentElement.dataset.iuiTheme = "dark";
      }
    } catch {
      // ignore storage errors
    } finally {
      setHydratedConfig(true);
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.iuiTheme = next;
    try {
      localStorage.setItem("iui:next-theme", next);
    } catch {
      // ignore
    }
  };

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2400);
  }, []);

  const scheduleScrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    if (!autoFollowRef.current) return;
    if (scrollRafRef.current != null) {
      cancelAnimationFrame(scrollRafRef.current);
    }
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = chatScrollRef.current;
      if (!el || !autoFollowRef.current) return;
      el.scrollTo({ top: el.scrollHeight, behavior });
    });
  }, []);

  const handleChatScroll = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    autoFollowRef.current = distanceFromBottom <= 96;
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current != null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  // Scroll when new turns are added or streaming updates arrive
  useEffect(() => {
    if (turns.length === 0) return;
    scheduleScrollToBottom(isStreaming ? "auto" : "smooth");
  }, [turns, isStreaming, scheduleScrollToBottom]);

  // Continuously follow DOM height growth during streaming (Worker UIOps, thinking, tools, images)
  useEffect(() => {
    const threadEl = chatThreadRef.current;
    if (!threadEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (isStreamingRef.current && autoFollowRef.current) {
        scheduleScrollToBottom("auto");
      }
    });
    observer.observe(threadEl);
    return () => observer.disconnect();
  }, [turns.length > 0, scheduleScrollToBottom]);

  const setThinkingEnabled = useCallback((enabled: boolean) => {
    setApiConfig((prev) => {
      const next = { ...prev, enableThinking: enabled };
      try {
        if (localStorage.getItem(CONFIG_STORAGE_KEY)) {
          localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(next));
        }
      } catch {
        // ignore
      }
      return next;
    });
    setDraftConfig((prev) => ({ ...prev, enableThinking: enabled }));
  }, []);

  const openSettings = useCallback(() => {
    setDraftConfig(apiConfig);
    setTestResult(null);
    setSettingsOpen(true);
  }, [apiConfig]);

  const applyPreset = (presetId: ProviderPresetId) => {
    const p = PROVIDER_PRESETS.find((item) => item.id === presetId);
    if (!p) return;
    setTestResult(null);
    setDraftConfig((prev) => ({
      ...prev,
      preset: presetId,
      baseUrl: presetId === "custom" ? prev.baseUrl : p.baseUrl,
      model: presetId === "custom" ? prev.model : p.defaultModel,
      sendThinkingParam: Boolean(p.sendThinkingParam),
    }));
  };

  const saveConfig = () => {
    const cleaned: StoredApiConfig = {
      ...draftConfig,
      baseUrl: draftConfig.baseUrl.trim(),
      apiKey: draftConfig.apiKey.trim(),
      model: draftConfig.model.trim(),
    };
    setApiConfig(cleaned);
    try {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cleaned));
    } catch {
      // ignore
    }
    setSettingsOpen(false);
    showToast(
      cleaned.preset === "workers-ai"
        ? `已切换至免费体验模型 ${cleaned.model.replace(/^@cf\/qwen\//, "")}`
        : cleaned.apiKey
          ? `已保存 ${cleaned.model} 配置（仅存于本地浏览器）`
          : "已更新配置",
    );
  };

  const clearConfig = () => {
    setApiConfig(DEFAULT_API_CONFIG);
    setDraftConfig(DEFAULT_API_CONFIG);
    setTestResult(null);
    try {
      localStorage.removeItem(CONFIG_STORAGE_KEY);
    } catch {
      // ignore
    }
    showToast("已恢复默认免费体验模式（Cloudflare Workers AI · Qwen）");
  };

  const runTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          testConnection: true,
          apiConfig: {
            provider: draftConfig.preset === "workers-ai" ? "workers-ai" : "byok",
            baseUrl: draftConfig.baseUrl.trim(),
            apiKey: draftConfig.apiKey.trim(),
            model: draftConfig.model.trim(),
          },
        }),
      });
      const data = (await res.json()) as { ok?: boolean; latencyMs?: number; error?: string };
      if (data.ok) {
        setTestResult({ ok: true, text: `连接成功 · 响应耗时 ${data.latencyMs ?? 0}ms` });
      } else {
        setTestResult({ ok: false, text: data.error || `HTTP ${res.status}` });
      }
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setTestingConn(false);
    }
  };

  const handleLocalInteraction = useCallback(() => {
    setLocalInteractions((n) => n + 1);
    setPulseInteraction(true);
    window.setTimeout(() => setPulseInteraction(false), 600);
  }, []);

  const handleStateChange = useCallback((messageId: string, state: Record<string, unknown>) => {
    setStateSnapshots((prev) => ({ ...prev, [messageId]: state }));
  }, []);

  const handleOps = useCallback((ops: unknown[]) => {
    if (!ops.length) return;
    setOpsLog((prev) => {
      const next = [
        ...prev,
        ...ops.slice(0, 30).map((op) => {
          const item = op as { op: string; id: number; type?: string; text?: string; props?: unknown };
          if (item.op === "CREATE") return `CREATE #${item.id} <${item.type}>${item.text ? ` "${item.text}"` : ""}`;
          if (item.op === "TEXT") return `TEXT   #${item.id} "${item.text}"`;
          if (item.op === "SET") return `SET    #${item.id} ${JSON.stringify(item.props).slice(0, 80)}`;
          if (item.op === "REMOVE") return `REMOVE #${item.id}`;
          return `${item.op} #${item.id}`;
        }),
      ];
      return next.slice(-120);
    });
    if (isStreamingRef.current && autoFollowRef.current) {
      scheduleScrollToBottom("auto");
    }
  }, [scheduleScrollToBottom]);

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isStreaming) return;

      if (
        apiConfig.preset !== "workers-ai" &&
        (!apiConfig.apiKey.trim() || !apiConfig.baseUrl.trim() || !apiConfig.model.trim())
      ) {
        showToast("请先配置你自己的 OpenAI 兼容 API Key，或切换为免费体验模式");
        openSettings();
        return;
      }

      abortRef.current?.abort();
      const abort = new AbortController();
      abortRef.current = abort;

      const userTurn: Turn = {
        id: `usr_${Date.now().toString(36)}`,
        role: "user",
        content: trimmed,
      };
      const assistantId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const assistantTurn: Turn = {
        id: assistantId,
        role: "assistant",
        content: "",
        model: apiConfig.model,
        wireMode,
        thinking: "",
        tools: [],
        patches: [],
        streaming: true,
      };

      const historyPayload = [...turns, userTurn].map((t) => {
        const turnBindings: Record<string, unknown> = {};
        if (t.role === "assistant" && t.tools?.length) {
          for (const tool of t.tools) {
            if (tool.bindAs && tool.data !== undefined) {
              turnBindings[tool.bindAs] = tool.data;
            }
          }
        }
        return {
          id: t.id,
          role: t.role,
          content: t.content,
          ...(Object.keys(turnBindings).length ? { bindings: turnBindings } : {}),
        };
      });

      autoFollowRef.current = true;
      setTurns((prev) => [...prev, userTurn, assistantTurn]);
      setInput("");
      setIsStreaming(true);
      setModelCalls((n) => n + 1);
      setOpsLog([]);

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: historyPayload,
            wireMode,
            genuiStateSnapshots: snapshotsRef.current,
            capabilities: detectClientCapabilities({ theme }),
            apiConfig: {
              provider: apiConfig.preset === "workers-ai" ? "workers-ai" : "byok",
              baseUrl: apiConfig.baseUrl,
              apiKey: apiConfig.apiKey,
              model: apiConfig.model,
              enableTools: apiConfig.enableTools,
              enableThinking: apiConfig.enableThinking,
              sendThinkingParam: apiConfig.sendThinkingParam,
            },
          }),
          signal: abort.signal,
        });

        if (!res.ok || !res.body) {
          let errText = `HTTP ${res.status}`;
          try {
            const j = (await res.json()) as { error?: string; code?: string };
            errText = j.error || errText;
            if (j.code === "MISSING_API_KEY") openSettings();
          } catch {
            errText = (await res.text().catch(() => errText)) || errText;
          }
          throw new Error(errText);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const frames = buf.split("\n\n");
          buf = frames.pop() ?? "";
          for (const frame of frames) {
            const line = frame.replace(/^data:\s*/, "").trim();
            if (!line) continue;
            const ev = JSON.parse(line) as {
              type: string;
              delta?: string;
              tool?: ToolTrace;
              patch?: IncomingStreamEvent;
              rawDelta?: string;
              source?: string;
              message?: string;
            };

            if (ev.type === "thinking" && ev.delta) {
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === assistantId ? { ...t, thinking: `${t.thinking ?? ""}${ev.delta}` } : t,
                ),
              );
            } else if ((ev.type === "tool_call" || ev.type === "tool_result") && ev.tool) {
              const incomingTool = ev.tool;
              setTurns((prev) =>
                prev.map((t) => {
                  if (t.id !== assistantId) return t;
                  const list = [...(t.tools ?? [])];
                  const idx = list.findIndex((item) => item.id === incomingTool.id);
                  if (idx >= 0) list[idx] = incomingTool;
                  else list.push(incomingTool);
                  return { ...t, tools: list };
                }),
              );
            } else if (ev.type === "ui_patch" && ev.patch) {
              const nextPatch = ev.patch;
              const rawDelta = ev.rawDelta ?? "";
              const keepPatch = nextPatch.kind !== "incomplete";
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === assistantId
                    ? {
                        ...t,
                        content: `${t.content}${rawDelta}`,
                        patches: keepPatch ? [...(t.patches ?? []), nextPatch] : (t.patches ?? []),
                      }
                    : t,
                ),
              );
            } else if (ev.type === "done") {
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === assistantId
                    ? { ...t, content: ev.source ?? t.content, streaming: false }
                    : t,
                ),
              );
            } else if (ev.type === "error") {
              setTurns((prev) =>
                prev.map((t) =>
                  t.id === assistantId ? { ...t, streaming: false, error: ev.message } : t,
                ),
              );
            }
          }
        }
      } catch (error) {
        if ((error as Error)?.name !== "AbortError") {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === assistantId
                ? { ...t, streaming: false, error: error instanceof Error ? error.message : String(error) }
                : t,
            ),
          );
        }
      } finally {
        setIsStreaming(false);
      }
    },
    [apiConfig, isStreaming, openSettings, showToast, turns, wireMode],
  );

  const handleAction = useCallback(
    (action: IntelligentUIAction) => {
      if (action.name === "copy") {
        navigator.clipboard?.writeText(String(action.payload)).catch(() => undefined);
        showToast(`已复制：${String(action.payload).slice(0, 48)}`);
      } else if (action.name === "issueNewTurn") {
        void sendMessage(String(action.payload));
      } else if (action.name === "openUrl") {
        const targetUrl = String(action.payload);
        if (/^https?:\/\//i.test(targetUrl)) {
          window.open(targetUrl, "_blank", "noopener,noreferrer");
        }
      } else {
        showToast(`已执行动作 ${action.name}`);
      }
    },
    [sendMessage, showToast],
  );

  const resetChat = () => {
    abortRef.current?.abort();
    setTurns([]);
    setIsStreaming(false);
    setModelCalls(0);
    setLocalInteractions(0);
    setStateSnapshots({});
    setOpsLog([]);
  };

  const activePreset = PROVIDER_PRESETS.find((p) => p.id === draftConfig.preset);
  const latestAssistant = [...turns].reverse().find((t) => t.role === "assistant");
  const latestPatch = latestAssistant?.patches?.at(-1);
  const compiledPreview =
    latestPatch?.compiled?.code ||
    (latestPatch?.prepared?.repairedSource
      ? `// wireMode="mdx"：服务端不编译也不下发 JS（0 B JS）\n// 前端沙箱 Worker 直接求值修补后的 MDX：\n\n${latestPatch.prepared.repairedSource}`
      : "// 等待模型流式输出...");

  return (
    <div className={`studio-shell ${inspectorOpen ? "inspector-open" : ""}`}>
      {/* Left Navigation Rail */}
      <aside className="rail">
        <div className="rail-brand">
          <div className="brand-mark">
            <Sparkles size={16} />
          </div>
          <div>
            <strong>KinetUI</strong>
            <span>kinetui v0.6.0 × Workers</span>
          </div>
        </div>

        {/* Model / BYOK Status Card */}
        <div className="rail-section">
          <div className="rail-label">模型接口（免 Key 免费体验 / BYOK）</div>
          <button
            type="button"
            className={`byok-card ${isConfigured ? "ready" : "unconfigured"}`}
            onClick={openSettings}
            data-testid="open-api-settings"
          >
            <div className="byok-card-top">
              <span className="byok-title">
                <KeyRound size={13} />
                {isConfigured ? displayModelName : "尚未配置 API Key"}
              </span>
              <Settings2 size={13} />
            </div>
            <span className="byok-sub">
              {isWorkersAi
                ? "Cloudflare Workers AI · 免费直连"
                : isConfigured
                  ? apiConfig.baseUrl.replace(/^https?:\/\//, "")
                  : "点击填入 OpenAI / DeepSeek / OpenRouter 等接口"}
            </span>
          </button>
        </div>

        <div className="rail-section">
          <div className="rail-label">SDK 传输编译模式</div>
          <div className="seg-control">
            <button
              type="button"
              className={wireMode === "compile" ? "active" : ""}
              onClick={() => setWireMode("compile")}
            >
              服务端编译
            </button>
            <button
              type="button"
              className={wireMode === "mdx" ? "active" : ""}
              onClick={() => setWireMode("mdx")}
            >
              零 JS 直传
            </button>
          </div>
        </div>

        <div className="rail-section">
          <div className="rail-label">思考过程（Thinking）</div>
          <div className="seg-control">
            <button
              type="button"
              className={!apiConfig.enableThinking ? "active" : ""}
              onClick={() => setThinkingEnabled(false)}
            >
              关闭（更快）
            </button>
            <button
              type="button"
              className={apiConfig.enableThinking ? "active" : ""}
              onClick={() => setThinkingEnabled(true)}
            >
              开启思考
            </button>
          </div>
        </div>

        <div className="rail-section rail-starters">
          <div className="rail-label">一键实测场景</div>
          {STARTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="starter-btn"
              data-testid={`starter-${item.id}`}
              disabled={isStreaming}
              onClick={() => void sendMessage(item.prompt)}
            >
              <div className="starter-icon">
                <StarterIcon kind={item.icon} />
              </div>
              <div className="starter-meta">
                <strong>{item.title}</strong>
                <span>{item.badge}</span>
              </div>
              <ChevronRight size={14} className="starter-arrow" />
            </button>
          ))}
        </div>

        <div className="rail-foot">
          <div className="boundary-pill">
            <Layers size={13} />
            <span>宿主管工具/思考 · SDK 只管 MDX</span>
          </div>
        </div>
      </aside>

      {/* Center Stage */}
      <main className="main-stage">
        <header className="stage-header">
          <div className="header-left">
            <span className={`live-dot ${isConfigured ? "" : "idle"}`} />
            <span className="header-title">KinetUI Live</span>
            <span className="header-chip">
              {isWorkersAi ? `${displayModelName} · 免费` : isConfigured ? apiConfig.model : "未配置模型"}
            </span>
            <span className="header-chip subtle">
              {wireMode === "compile" ? "compile 模式" : "mdx 零JS模式"}
            </span>
          </div>
          <div className="header-right">
            <div className="telemetry-pill" title="大模型 API 调用次数">
              模型调用 <b>{modelCalls}</b>
            </div>
            <div
              className={`telemetry-pill accent ${pulseInteraction ? "pulse" : ""}`}
              data-testid="local-interactions"
              title="所有滑块、SKU 切换、开关均在 Worker 沙箱本地执行，0 次模型调用"
            >
              本地交互 <b>{localInteractions}</b>
            </div>
            <button
              type="button"
              className={`config-btn ${isConfigured ? "" : "highlight"}`}
              onClick={openSettings}
              title="配置 OpenAI 兼容 API"
            >
              <KeyRound size={14} />
              <span>API 配置</span>
            </button>
            <button type="button" className="icon-btn" onClick={toggleTheme} title="切换浅色/深色主题">
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button type="button" className="icon-btn" onClick={resetChat} title="新对话">
              <RotateCcw size={15} />
            </button>
            <button
              type="button"
              className={`icon-btn ${inspectorOpen ? "active" : ""}`}
              onClick={() => setInspectorOpen((v) => !v)}
              title="切换开发者检查器"
            >
              <PanelRight size={15} />
            </button>
          </div>
        </header>

        <section className="chat-scroll" ref={chatScrollRef} onScroll={handleChatScroll}>
          {turns.length === 0 ? (
            <div className="welcome">
              <div className="welcome-badge">
                <Sparkles size={13} /> OpenAI-Compatible API + kinetui v0.6.0 SDK
              </div>
              <h1>接入任意 OpenAI 兼容模型，实时长出原生交互界面</h1>
              <p>
                填入你自己的 <strong>OpenAI / DeepSeek / OpenRouter / 硅基流动 / Groq</strong> 或任意 OpenAI-Like 接口。
                由 <code>kinetui/prompt</code> 自动编译提示词、<code>createStreamCompiler</code> 流式编译、
                客户端 Worker 沙箱本地响应交互——拖滑块、切配色、开弹窗全程 <strong>0 次模型调用</strong>。
              </p>

              {hydratedConfig && (
                <div className="setup-banner">
                  <div className="setup-banner-text">
                    <ShieldCheck size={18} />
                    <div>
                      <strong>
                        {isWorkersAi
                          ? `免 Key 开箱体验已就绪（Cloudflare Workers AI · ${displayModelName}）`
                          : isConfigured
                            ? `当前使用自定义模型：${apiConfig.model}`
                            : "先配置你的 API Key 即可开玩"}
                      </strong>
                      <span>
                        {isWorkersAi
                          ? "直接点击下方任意场景即可体验真模型流式长出界面；如需体验 DeepSeek / OpenAI 等更强模型，可随时配置自己的 API Key。"
                          : "密钥仅保存在本地浏览器 localStorage，Workers 仅做实时流式转发，不存储任何 Key。"}
                      </span>
                    </div>
                  </div>
                  <button type="button" className="setup-banner-btn" onClick={openSettings}>
                    <KeyRound size={14} /> {isWorkersAi ? "切换自有 Key" : "修改 API 配置"}
                  </button>
                </div>
              )}

              <div className="welcome-grid">
                {STARTERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="welcome-card"
                    data-testid={`hero-${item.id}`}
                    onClick={() => void sendMessage(item.prompt)}
                  >
                    <div className="welcome-card-top">
                      <span className="welcome-card-icon">
                        <StarterIcon kind={item.icon} />
                      </span>
                      <span className="welcome-card-badge">{item.badge}</span>
                    </div>
                    <strong>{item.title}</strong>
                    <span>{item.subtitle}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="chat-thread" ref={chatThreadRef} data-testid="chat-thread">
              {turns.map((turn) =>
                turn.role === "user" ? (
                  <div key={turn.id} className="turn-user">
                    <div className="bubble-user">{turn.content}</div>
                  </div>
                ) : (
                  <div key={turn.id} className="turn-assistant">
                    <div className="assistant-meta">
                      <span className="assistant-avatar">
                        <Sparkles size={12} />
                      </span>
                      <strong>Assistant</strong>
                      <span className="meta-tag">{turn.model}</span>
                      {turn.streaming && (
                        <span className="streaming-pill">
                          <Loader2 size={11} className="spin" /> 实时生成界面中...
                        </span>
                      )}
                    </div>

                    <div className="assistant-card">
                      {turn.thinking && (
                        <details className="host-thinking" open={turn.streaming && !turn.content}>
                          <summary>宿主思考过程（{turn.thinking.length} 字）</summary>
                          <pre>{turn.thinking}</pre>
                        </details>
                      )}

                      {turn.tools && turn.tools.length > 0 && (
                        <div className="host-tools">
                          {turn.tools.map((tool) => (
                            <details key={tool.id} className="host-tool" data-status={tool.status}>
                              <summary>
                                <span className="tool-status-icon">
                                  {tool.status === "running" ? (
                                    <Loader2 size={13} className="spin" />
                                  ) : (
                                    <CheckCircle2 size={13} />
                                  )}
                                </span>
                                <span className="tool-title">{tool.label}</span>
                                {tool.summary && <span className="tool-summary">— {tool.summary}</span>}
                                {tool.bindAs && (
                                  <span className="tool-bind">注入 bindings.{tool.bindAs}</span>
                                )}
                              </summary>
                              <pre>{JSON.stringify({ tool: tool.name, args: tool.args, data: tool.data }, null, 2)}</pre>
                            </details>
                          ))}
                        </div>
                      )}

                      <IntelligentUIView
                        messageId={turn.id}
                        patches={turn.patches ?? []}
                        onStateChange={handleStateChange}
                        onAction={handleAction}
                        onOps={handleOps}
                        onInteraction={handleLocalInteraction}
                      />

                      {turn.error && <div className="turn-error">错误：{turn.error}</div>}
                    </div>
                  </div>
                ),
              )}
              <div ref={scrollEndRef} />
            </div>
          )}
        </section>

        {/* Bottom Floating Composer */}
        <footer className="composer-wrap">
          {turns.length > 0 && !isStreaming && (
            <div className="followup-bar">
              {FOLLOW_UP_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="followup-chip"
                  onClick={() => void sendMessage(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
          )}
          <form
            className="composer-form"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                isWorkersAi
                  ? `免 Key 体验中（${displayModelName}），直接输入需求实时生成交互界面...`
                  : isConfigured
                    ? `使用 ${apiConfig.model} 实时生成可交互界面...`
                    : "请先点右上角「API 配置」填入你的 OpenAI 兼容 API Key..."
              }
              disabled={isStreaming}
              data-testid="chat-input"
            />
            <button type="submit" disabled={isStreaming || !input.trim()} data-testid="chat-send">
              {isStreaming ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
              <span>发送</span>
            </button>
          </form>
        </footer>
      </main>

      {/* Right Developer Inspector */}
      {inspectorOpen && (
        <aside className="inspector-pane">
          <div className="inspector-head">
            <strong>SDK 实时检查器</strong>
            <button
              type="button"
              className="copy-mini"
              onClick={() => {
                const payload =
                  inspectorTab === "mdx"
                    ? latestAssistant?.content ?? ""
                    : inspectorTab === "compiled"
                      ? compiledPreview
                      : inspectorTab === "state"
                        ? JSON.stringify(stateSnapshots, null, 2)
                        : opsLog.join("\n");
                navigator.clipboard?.writeText(payload).catch(() => undefined);
                showToast("已复制检查器内容");
              }}
            >
              <Copy size={12} /> 复制
            </button>
          </div>
          <div className="inspector-tabs">
            {(
              [
                ["mdx", "MDX 源码"],
                ["compiled", "编译产物"],
                ["state", "状态快照"],
                ["ops", "UI Ops"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={inspectorTab === key ? "active" : ""}
                onClick={() => setInspectorTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <pre className="inspector-code">
            {inspectorTab === "mdx" &&
              (latestAssistant?.content || "// 发起对话后实时显示模型输出的 MDX 源码...")}
            {inspectorTab === "compiled" && compiledPreview}
            {inspectorTab === "state" &&
              (Object.keys(stateSnapshots).length
                ? `// 随下一轮对话附在最新用户轮的 <genui_state_snapshots>：\n// 历史助手消息保持原始 MDX，保护 Prompt Cache 命中！\n\n${JSON.stringify(stateSnapshots, null, 2)}`
                : "// 拖动滑块、切换配色或点击按钮后，实时状态快照会显示在这里...")}
            {inspectorTab === "ops" && (opsLog.length ? opsLog.join("\n") : "// 暂无 UI Ops")}
          </pre>
        </aside>
      )}

      {/* BYOK OpenAI-Compatible API Settings Modal */}
      {settingsOpen && (
        <div
          className="settings-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettingsOpen(false);
          }}
        >
          <div className="settings-modal">
            <div className="settings-head">
              <div>
                <strong>配置 OpenAI 兼容接口（BYOK）</strong>
                <span>支持 OpenAI、DeepSeek、OpenRouter、硅基流动、Groq 及任意兼容 `/chat/completions` 的服务</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSettingsOpen(false)}
                aria-label="关闭"
              >
                <X size={16} />
              </button>
            </div>

            <div className="settings-body">
              <div className="settings-field">
                <label>快速预设</label>
                <div className="preset-grid">
                  {PROVIDER_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`preset-chip ${draftConfig.preset === p.id ? "active" : ""}`}
                      onClick={() => applyPreset(p.id)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {draftConfig.preset !== "workers-ai" && (
                <>
                  <div className="settings-field">
                    <label htmlFor="cfg-base-url">API Base URL</label>
                    <input
                      id="cfg-base-url"
                      type="url"
                      value={draftConfig.baseUrl}
                      onChange={(e) => setDraftConfig((prev) => ({ ...prev, baseUrl: e.target.value }))}
                      placeholder="https://api.openai.com/v1"
                    />
                  </div>

                  <div className="settings-field">
                    <label htmlFor="cfg-api-key">API Key</label>
                    <div className="key-input-wrap">
                      <input
                        id="cfg-api-key"
                        type={showKey ? "text" : "password"}
                        value={draftConfig.apiKey}
                        onChange={(e) => setDraftConfig((prev) => ({ ...prev, apiKey: e.target.value }))}
                        placeholder="sk-..."
                        autoComplete="off"
                      />
                      <button
                        type="button"
                        className="key-eye-btn"
                        onClick={() => setShowKey((v) => !v)}
                        title={showKey ? "隐藏 Key" : "显示 Key"}
                      >
                        {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>
                </>
              )}

              <div className="settings-field">
                <label htmlFor="cfg-model">模型名称（Model）</label>
                <input
                  id="cfg-model"
                  type="text"
                  value={draftConfig.model}
                  onChange={(e) => setDraftConfig((prev) => ({ ...prev, model: e.target.value }))}
                  placeholder="gpt-4o-mini / deepseek-flash / ..."
                />
                {activePreset && activePreset.suggestedModels.length > 0 && (
                  <div className="model-pills">
                    {activePreset.suggestedModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`model-pill ${draftConfig.model === m ? "active" : ""}`}
                        onClick={() => setDraftConfig((prev) => ({ ...prev, model: m }))}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="settings-toggles">
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={draftConfig.enableTools}
                    onChange={(e) =>
                      setDraftConfig((prev) => ({ ...prev, enableTools: e.target.checked }))
                    }
                  />
                  <span>启用演示商品/酒店 Function Calling 工具（不支持工具的模型可关闭）</span>
                </label>

                {draftConfig.preset !== "workers-ai" && (
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={draftConfig.sendThinkingParam}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({ ...prev, sendThinkingParam: e.target.checked }))
                      }
                    />
                    <span>透传 DeepSeek `thinking` 控制参数（仅 DeepSeek 接口需要）</span>
                  </label>
                )}

                {(draftConfig.preset === "workers-ai" || draftConfig.sendThinkingParam) && (
                  <label
                    className={`settings-check ${draftConfig.preset !== "workers-ai" ? "indent" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={draftConfig.enableThinking}
                      onChange={(e) =>
                        setDraftConfig((prev) => ({ ...prev, enableThinking: e.target.checked }))
                      }
                    />
                    <span>开启深度思考（关闭时首帧延迟最低、更省额度）</span>
                  </label>
                )}
              </div>

              {testResult && (
                <div className={`test-result ${testResult.ok ? "ok" : "err"}`}>
                  {testResult.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                  <span>{testResult.text}</span>
                </div>
              )}

              <div className="privacy-note">
                <ShieldCheck size={15} />
                <span>
                  {draftConfig.preset === "workers-ai" ? (
                    <>
                      免费体验说明：由 Cloudflare Workers AI 免费层驱动（默认 <code>@cf/qwen/qwen3.8-27b</code>），无需填写 Key，服务端按 IP 限流保护每日 10,000 Neurons 额度。
                    </>
                  ) : (
                    <>
                      安全说明：你的 API Key 仅保存在当前浏览器的 <code>localStorage</code> 中，仅在发起对话时经由 HTTPS 转发至你填写的接口，Cloudflare Workers 不保存也不记录任何密钥。
                    </>
                  )}
                </span>
              </div>
            </div>

            <div className="settings-foot">
              <button type="button" className="btn-subtle danger" onClick={clearConfig}>
                恢复免费模式
              </button>
              <div className="settings-foot-right">
                <button
                  type="button"
                  className="btn-subtle"
                  disabled={
                    testingConn ||
                    (draftConfig.preset !== "workers-ai" &&
                      (!draftConfig.apiKey.trim() || !draftConfig.baseUrl.trim()))
                  }
                  onClick={() => void runTestConnection()}
                >
                  {testingConn ? <Loader2 size={14} className="spin" /> : null}
                  <span>测试连接</span>
                </button>
                <button type="button" className="btn-primary" onClick={saveConfig}>
                  保存配置
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="studio-toast">{toast}</div>}
    </div>
  );
}
