"use client";

import { useEffect, useRef } from "react";
import {
  createIntelligentUISurface,
  createLocalStorageStateAdapter,
  type IncomingStreamEvent,
  type IntelligentUIAction,
  type IntelligentUISurface,
} from "kinetui/client";

type Props = {
  messageId: string;
  patches: IncomingStreamEvent[];
  readOnly?: boolean;
  onStateChange?: (messageId: string, state: Record<string, unknown>) => void;
  onAction?: (action: IntelligentUIAction, state: Record<string, unknown>) => unknown | Promise<unknown>;
  onOps?: (ops: unknown[], meta: { renderMs: number; opCount: number }) => void;
  onInteraction?: () => void;
  onError?: (message: string) => void;
};

const sharedStateAdapter = createLocalStorageStateAdapter("iui-next:");

export function IntelligentUIView({
  messageId,
  patches,
  readOnly = false,
  onStateChange,
  onAction,
  onOps,
  onInteraction,
  onError,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<IntelligentUISurface | null>(null);
  const appliedCountRef = useRef(0);
  const callbacksRef = useRef({ onStateChange, onAction, onOps, onInteraction, onError });
  callbacksRef.current = { onStateChange, onAction, onOps, onInteraction, onError };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    appliedCountRef.current = 0;
    const surface = createIntelligentUISurface({
      container: el,
      messageId,
      appBlockSandboxUrl: "/iui-sandbox.html",
      stateAdapter: sharedStateAdapter,
      readOnly,
      onStateChange(id, state) {
        callbacksRef.current.onStateChange?.(id, state);
      },
      onAction(action) {
        return callbacksRef.current.onAction?.(action, surface.getDirtyState());
      },
      onOps(ops, meta) {
        callbacksRef.current.onOps?.(ops, meta);
      },
      onError(msg) {
        callbacksRef.current.onError?.(msg);
      },
    });
    surfaceRef.current = surface;

    const handleUserInput = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("button, input, select, textarea")) {
        callbacksRef.current.onInteraction?.();
      }
    };
    el.addEventListener("click", handleUserInput, true);
    el.addEventListener("change", handleUserInput, true);

    void surface.hydrate().then(() => {
      for (let i = appliedCountRef.current; i < patches.length; i += 1) {
        surface.pushEvent(patches[i]);
        appliedCountRef.current = i + 1;
      }
    });

    return () => {
      el.removeEventListener("click", handleUserInput, true);
      el.removeEventListener("change", handleUserInput, true);
      surface.destroy();
      surfaceRef.current = null;
      appliedCountRef.current = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageId]);

  useEffect(() => {
    surfaceRef.current?.setReadOnly(readOnly);
  }, [readOnly]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    while (appliedCountRef.current < patches.length) {
      surface.pushEvent(patches[appliedCountRef.current]);
      appliedCountRef.current += 1;
    }
  }, [patches]);

  return <div ref={containerRef} className="dil-root" data-testid={`surface-${messageId}`} />;
}
