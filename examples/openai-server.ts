/**
 * Example: Integrating `createStreamCompiler` into your EXISTING Agent server loop.
 *
 * Notice the clean boundary:
 * - Your server keeps 100% control over its own Agent protocol (thinking, tool_call,
 *   tool_result, citations, WebSocket/SSE framing).
 * - Intelligent UI SDK ONLY receives raw Markdown/MDX text deltas (`compiler.push(delta)`)
 *   and optional authoritative read-only data bindings (`compiler.setBinding(name, data)`).
 */
import {
  CATALOG,
  extendCatalog,
  buildSystemPrompt,
  buildModelMessages,
  createStreamCompiler,
  type ChatMessage,
  type StateSnapshotMap,
} from "../src/sdk/server.ts";

// 1. (Optional) Extend the built-in A2UI-superset catalog with your domain component
const myCatalog = extendCatalog(CATALOG, {
  CouponTag: {
    props: { code: { kind: "string" }, discount: { kind: "number" } },
    void: true,
    category: "typography",
    description: "业务专属优惠码徽章。",
  },
});

// Example shape of your host app's own Agent stream (OpenAI / Anthropic / Vercel AI SDK / custom)
type HostAgentChunk =
  | { type: "thinking"; text: string }
  | { type: "tool_call"; id: string; name: string; args: unknown }
  | { type: "tool_result"; id: string; name: string; bindingKey?: string; result: unknown }
  | { type: "text_delta"; delta: string };

export async function pipeHostAgentTurn(input: {
  history: ChatMessage[];
  userMessage: string;
  initialBindings?: Record<string, unknown>;
  genuiStateSnapshots?: StateSnapshotMap;
  runHostAgent: (messages: Array<{ role: "system" | "user" | "assistant"; content: string }>) => AsyncIterable<HostAgentChunk>;
  sendToClient: (hostEnvelope: Record<string, unknown>) => void;
}) {
  // 2. Generate MDX System Prompt from Catalog + known tool bindings
  const systemPrompt = buildSystemPrompt({
    catalog: myCatalog,
    format: "mdx",
    dataBindings: input.initialBindings,
    allowAppBlock: true,
  });

  // 3. Preserve LLM Prompt Cache: keep historical assistant MDX untouched,
  //    attach user interaction snapshots ONLY to the latest user turn.
  const messages = buildModelMessages(
    [
      { role: "system", content: systemPrompt },
      ...input.history,
      { role: "user", content: input.userMessage },
    ],
    input.genuiStateSnapshots,
  );

  // 4. Create a lightweight, transport-agnostic MDX compiler for the text part
  const compiler = createStreamCompiler({
    format: "mdx",
    wireMode: "compile", // "compile" (official ChatGPT stack) or "mdx" (zero-JS lightweight mode)
    catalog: myCatalog,
    bindings: input.initialBindings,
    compileIntervalMs: 90,
    async resolveAsyncComponent(req) {
      if (req.componentName === "AsyncImage") {
        return [{ content_url: "/mock/hotel-kyoto.svg", alt: req.query }];
      }
      return null;
    },
  });

  // 5. Run YOUR own Agent loop: pass thinking/tools straight through in your own protocol,
  //    and feed ONLY text deltas (+ optional bindings) into `compiler`.
  for await (const chunk of input.runHostAgent(messages)) {
    if (chunk.type === "thinking" || chunk.type === "tool_call") {
      input.sendToClient(chunk);
      continue;
    }
    if (chunk.type === "tool_result") {
      if (chunk.bindingKey) {
        compiler.setBinding(chunk.bindingKey, chunk.result);
      }
      input.sendToClient(chunk);
      continue;
    }
    if (chunk.type === "text_delta") {
      const uiPatch = compiler.push(chunk.delta);
      if (uiPatch) {
        input.sendToClient({ type: "ui_patch", patch: uiPatch });
      }
    }
  }

  for (const finalEvent of await compiler.finish()) {
    input.sendToClient({ type: "ui_patch", patch: finalEvent });
  }
}
