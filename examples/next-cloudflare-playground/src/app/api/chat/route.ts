import { NextRequest } from "next/server";
import {
  CATALOG,
  buildModelMessages,
  buildSystemPrompt,
  createStreamCompiler,
  type ChatMessage,
  type ClientCapabilities,
  type StateSnapshotMap,
} from "intelligent-ui/server";
import { HOST_TOOLS, executeHostTool } from "@/lib/tools";

export const dynamic = "force-dynamic";

type OpenAIMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
};

type ApiConfigInput = {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  enableTools?: boolean;
  enableThinking?: boolean;
  sendThinkingParam?: boolean;
};

type IncomingRequest = {
  messages?: ChatMessage[];
  wireMode?: "compile" | "mdx";
  genuiStateSnapshots?: StateSnapshotMap;
  capabilities?: ClientCapabilities;
  apiConfig?: ApiConfigInput;
  testConnection?: boolean;
};

const EXTRA_RULES = [
  "直接输出 Markdown 正文和组件标签，绝对不要用 ```mdx 或 ``` 代码块包裹整个回复。",
  "所有 `const [x, setX] = useState(...)` 与派生 `const` 变量必须严格单行写在最前面（在任何 JSX 组件标签之前），不要跨行书写对象或函数。",
  "如果本轮已通过工具获得绑定变量（如 `product`、`catalog`、`hotel`），必须优先直接引用变量里的价格、标题和图片路径（如 `src={current.img}`、`${product.basePrice}`），绝不编造外链图片 URL。",
  "状态更新必须简洁可预测：例如使用 `useState(\"obsidian\")`、`useState(1)`、`useState(true)`，按钮文字和动态价格用 `${expr}`，属性表达式用 `{expr}`。",
  "优先把界面做得精致、层次清晰、紧凑好看：善用 `<card>`、`<box background=\"soft\" padding={3}>`、`<row justify=\"between\" align=\"center\">`、`<badge>`、`<progress>`、`<tabs>`、`<switch>`、`<slider>`、`<choices>`、`<datetime>`、`<modal>`。",
  "如果是纯文字追问（例如让写采购申请、解释原因、总结建议），直接输出高质量 Markdown 即可，不要强行再画重复卡片。",
];

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  ) {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function resolveChatEndpoint(rawBaseUrl: string): { endpoint?: string; error?: string } {
  const trimmed = rawBaseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return { error: "请填写有效的 API Base URL（例如 https://api.openai.com/v1）。" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { error: `Base URL 格式无效：${trimmed}` };
  }
  const isDev = process.env.NODE_ENV === "development";
  if (parsed.protocol !== "https:" && !(isDev && parsed.protocol === "http:")) {
    return { error: "出于安全限制，公网环境仅支持 HTTPS 协议的 OpenAI 兼容端点。" };
  }
  if (!isDev && isPrivateOrBlockedHost(parsed.hostname)) {
    return { error: "不支持访问内网或回环地址作为 API Base URL。" };
  }
  if (/\/chat\/completions$/i.test(parsed.pathname)) {
    return { endpoint: parsed.toString() };
  }
  return { endpoint: `${trimmed}/chat/completions` };
}

function createFenceStripper() {
  let started = false;
  let pending = "";
  let strippedLeading = false;

  return {
    push(delta: string): string {
      if (!delta) return "";
      if (!started) {
        pending += delta;
        if (pending.length < 10 && !pending.includes("\n")) return "";
        started = true;
        const m = pending.match(/^\s*```(?:mdx|jsx|tsx|markdown)?\s*\n/i);
        if (m) {
          strippedLeading = true;
          const rest = pending.slice(m[0].length);
          pending = "";
          return rest;
        }
        const out = pending;
        pending = "";
        return out;
      }
      if (strippedLeading) {
        return delta.replace(/\n```\s*$/g, "");
      }
      return delta;
    },
    flush(): string {
      if (!pending) return "";
      const out = pending;
      pending = "";
      return out;
    },
  };
}

export async function POST(req: NextRequest) {
  let body: IncomingRequest;
  try {
    body = (await req.json()) as IncomingRequest;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  const cfg = body.apiConfig ?? {};
  const apiKey = (cfg.apiKey ?? "").trim();
  const model = (cfg.model ?? "").trim();
  const rawBaseUrl = (cfg.baseUrl ?? "").trim();

  if (!apiKey) {
    return new Response(
      JSON.stringify({
        code: "MISSING_API_KEY",
        error: "请先在右上角「API 配置」中填入你自己的 OpenAI 兼容 API Key。",
      }),
      { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }
  if (!model) {
    return new Response(
      JSON.stringify({ error: "请在「API 配置」中指定模型名称（例如 gpt-4o-mini / deepseek-chat）。" }),
      { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }

  const resolved = resolveChatEndpoint(rawBaseUrl);
  if (resolved.error || !resolved.endpoint) {
    return new Response(JSON.stringify({ error: resolved.error }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const endpoint = resolved.endpoint;

  // Lightweight connection check used by the Settings modal
  if (body.testConnection) {
    const t0 = Date.now();
    try {
      const testRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Reply with OK" }],
          max_tokens: 8,
          stream: false,
        }),
        signal: req.signal,
      });
      if (!testRes.ok) {
        const text = await testRes.text().catch(() => testRes.statusText);
        return new Response(
          JSON.stringify({ ok: false, error: `HTTP ${testRes.status}: ${text.slice(0, 240)}` }),
          { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } },
        );
      }
      return new Response(
        JSON.stringify({ ok: true, model, latencyMs: Date.now() - t0 }),
        { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } },
      );
    } catch (err) {
      return new Response(
        JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } },
      );
    }
  }

  const wireMode = body.wireMode === "mdx" ? "mdx" : "compile";
  const enableTools = cfg.enableTools !== false;
  const sendThinkingParam = Boolean(cfg.sendThinkingParam);
  const enableThinking = Boolean(cfg.enableThinking);
  const incomingMessages = Array.isArray(body.messages) ? body.messages : [];
  const snapshots = body.genuiStateSnapshots ?? {};

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };

      const compiler = createStreamCompiler({
        format: "mdx",
        wireMode,
        catalog: CATALOG,
        compileIntervalMs: 65,
      });

      const bindings: Record<string, unknown> = {};
      const stripper = createFenceStripper();

      const buildMessagesForRound = (extraTurns: OpenAIMessage[] = []): OpenAIMessage[] => {
        const systemPrompt = buildSystemPrompt({
          catalog: CATALOG,
          format: "mdx",
          dataBindings: Object.keys(bindings).length ? bindings : undefined,
          capabilities: body.capabilities,
          allowAppBlock: true,
          includeExamples: true,
          extraRules: EXTRA_RULES,
        });
        const cleanHistory = buildModelMessages(
          [{ role: "system", content: systemPrompt }, ...incomingMessages],
          snapshots,
        );
        return [...cleanHistory, ...extraTurns];
      };

      const latestUserText =
        [...incomingMessages].reverse().find((m) => m.role === "user")?.content ?? "";
      const activeTools = enableTools
        ? HOST_TOOLS.filter((tool) => {
            if (tool.function.name === "search_products") {
              return /耳机|sony|xm6|商品|桌面|好物|显示器|键盘|咖啡机|货架|购买|采购|库存|SKU/i.test(
                latestUserText,
              );
            }
            if (tool.function.name === "search_hotels") {
              return /酒店|旅馆|京都|鸭川|民宿|房态|入住|住宿/i.test(latestUserText);
            }
            return false;
          })
        : [];

      const callUpstream = async (
        messages: OpenAIMessage[],
        allowTools: boolean,
      ): Promise<{
        toolCalls: Array<{ id: string; name: string; arguments: string }>;
        hasContent: boolean;
      }> => {
        const useTools = allowTools && activeTools.length > 0;
        const makePayload = (withTools: boolean) => ({
          model,
          messages,
          stream: true,
          temperature: 0.3,
          ...(sendThinkingParam
            ? { thinking: { type: enableThinking ? "enabled" : "disabled" } }
            : {}),
          ...(withTools ? { tools: activeTools, tool_choice: "auto" } : {}),
        });

        let resp = await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(makePayload(useTools)),
          signal: req.signal,
        });

        // Graceful fallback if an OpenAI-compatible model rejects `tools`
        if (!resp.ok && useTools && (resp.status === 400 || resp.status === 422)) {
          resp = await fetch(endpoint, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(makePayload(false)),
            signal: req.signal,
          });
        }

        if (!resp.ok || !resp.body) {
          const errText = await resp.text().catch(() => resp.statusText);
          throw new Error(`Upstream API HTTP ${resp.status}: ${errText.slice(0, 300)}`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let hasContent = false;
        const toolCallMap = new Map<number, { id: string; name: string; arguments: string }>();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === "[DONE]") continue;
            let parsed: {
              choices?: Array<{
                delta?: {
                  content?: string | null;
                  reasoning_content?: string | null;
                  reasoning?: string | null;
                  tool_calls?: Array<{
                    index: number;
                    id?: string;
                    function?: { name?: string; arguments?: string };
                  }>;
                };
              }>;
            };
            try {
              parsed = JSON.parse(dataStr);
            } catch {
              continue;
            }
            const delta = parsed.choices?.[0]?.delta;
            if (!delta) continue;

            const reasoningDelta = delta.reasoning_content || delta.reasoning;
            if (reasoningDelta) {
              send({ type: "thinking", delta: reasoningDelta });
            }

            if (delta.tool_calls?.length) {
              for (const tc of delta.tool_calls) {
                const existing = toolCallMap.get(tc.index) ?? {
                  id: tc.id || `tc_${tc.index}`,
                  name: "",
                  arguments: "",
                };
                if (tc.id) existing.id = tc.id;
                if (tc.function?.name) existing.name += tc.function.name;
                if (tc.function?.arguments) existing.arguments += tc.function.arguments;
                toolCallMap.set(tc.index, existing);
              }
            }

            if (delta.content) {
              hasContent = true;
              const clean = stripper.push(delta.content);
              if (clean) {
                const patch = compiler.push(clean);
                if (patch) {
                  send({ type: "ui_patch", patch, rawDelta: clean });
                }
              }
            }
          }
        }

        const leftover = stripper.flush();
        if (leftover) {
          const patch = compiler.push(leftover);
          if (patch) send({ type: "ui_patch", patch, rawDelta: leftover });
        }

        const toolCalls = [...toolCallMap.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, v]) => v);
        return { toolCalls, hasContent };
      };

      try {
        send({ type: "meta", model, wireMode });

        const round1 = await callUpstream(buildMessagesForRound(), true);

        if (round1.toolCalls.length > 0) {
          const toolResultMsgs: OpenAIMessage[] = [];
          const assistantToolMsg: OpenAIMessage = {
            role: "assistant",
            content: null,
            tool_calls: round1.toolCalls.map((tc) => ({
              id: tc.id,
              type: "function",
              function: { name: tc.name, arguments: tc.arguments || "{}" },
            })),
          };

          for (const tc of round1.toolCalls) {
            let parsedArgs: Record<string, unknown> = {};
            try {
              parsedArgs = JSON.parse(tc.arguments || "{}") as Record<string, unknown>;
            } catch {
              parsedArgs = {};
            }

            send({
              type: "tool_call",
              tool: {
                id: tc.id,
                name: tc.name,
                label: tc.name === "search_products" ? "查询商品实时库" : "查询酒店实时房态",
                status: "running",
                args: parsedArgs,
              },
            });

            const executed = executeHostTool(tc.name, parsedArgs);
            bindings[executed.bindAs] = executed.data;
            compiler.setBinding(executed.bindAs, executed.data);

            send({
              type: "tool_result",
              tool: {
                id: tc.id,
                name: tc.name,
                label: executed.label,
                status: "ok",
                args: parsedArgs,
                summary: executed.summary,
                bindAs: executed.bindAs,
                data: executed.data,
              },
            });

            toolResultMsgs.push({
              role: "tool",
              tool_call_id: tc.id,
              content: JSON.stringify({
                bindingVariable: executed.bindAs,
                note: `已在界面运行时作用域自动注入变量 ${executed.bindAs}，请在 MDX 中直接引用 ${executed.bindAs}.* 字段。`,
                data: executed.data,
              }),
            });
          }

          await callUpstream(buildMessagesForRound([assistantToolMsg, ...toolResultMsgs]), false);
        }

        for (const finalPatch of await compiler.finish()) {
          send({ type: "ui_patch", patch: finalPatch });
        }

        send({
          type: "done",
          source: compiler.getSource(),
          model,
          wireMode,
          bindings: Object.keys(bindings),
        });
      } catch (error) {
        send({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
