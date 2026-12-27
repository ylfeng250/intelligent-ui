/**
 * Example: Combining Intelligent UI with your host chat app's own Thinking & Tool cards in React.
 *
 * The host renders `message.parts[]` using its own components for reasoning and tool calls,
 * and drops `<IntelligentUIBlock />` into the exact spot where `<ReactMarkdown />` used to live.
 */
import { useEffect, useRef } from "react";
import {
  createIntelligentUISurface,
  createHttpStateAdapter,
  type IncomingStreamEvent,
  type IntelligentUIAction,
  type IntelligentUISurface,
} from "../src/sdk/client.ts";

const stateAdapter = createHttpStateAdapter("/api/view-state");

type BlockProps = {
  blockId: string;
  /** Latest UI patch pushed from your host WebSocket / SSE / useChat store */
  latestPatch: IncomingStreamEvent | null;
  onStateChange?: (blockId: string, state: Record<string, unknown>) => void;
  onFollowUp?: (prompt: string, state: Record<string, unknown>) => void;
};

export function IntelligentUIBlock({ blockId, latestPatch, onStateChange, onFollowUp }: BlockProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<IntelligentUISurface | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const surface = createIntelligentUISurface({
      container: el,
      messageId: blockId,
      stateAdapter,
      // Optional: register custom domain components or override built-in ones
      components: {
        CouponTag({ el: host, props }) {
          host.textContent = `优惠码 ${String(props.code ?? "")} · 立减 ¥${String(props.discount ?? 0)}`;
          host.className = "dil dil-badge";
          host.dataset.tone = "warm";
        },
      },
      onStateChange(id, state) {
        onStateChange?.(id, state);
      },
      onAction(action: IntelligentUIAction) {
        if (action.name === "copy") {
          navigator.clipboard?.writeText(String(action.payload)).catch(() => undefined);
        }
        if (action.name === "issueNewTurn") {
          onFollowUp?.(String(action.payload), surface.getState());
        }
        if (action.name === "openUrl") {
          window.open(String(action.payload), "_blank", "noopener");
        }
      },
    });
    surfaceRef.current = surface;
    void surface.hydrate();

    return () => {
      surface.destroy();
      surfaceRef.current = null;
    };
  }, [blockId]);

  useEffect(() => {
    if (latestPatch) surfaceRef.current?.pushEvent(latestPatch);
  }, [latestPatch]);

  return <div ref={containerRef} className="dil-root" />;
}
