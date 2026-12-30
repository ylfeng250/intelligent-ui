export const PROTOCOL_VERSION = "1.0" as const;
export const CATALOG_VERSION = "1.0.0" as const;

/**
 * Tracks which keys in a `runtime.getState()` snapshot were explicitly modified
 * by user interaction or restored from persistence (as opposed to untouched initial defaults).
 * Stored in a WeakMap so `getState()` returns a plain object with zero extra properties.
 */
export const STATE_DIRTY_META = new WeakMap<Record<string, unknown>, Set<string>>();

export type Diagnostic = {
  code: string;
  message: string;
};

export type PropKind = "string" | "number" | "boolean" | "function" | "any";

export type PropSchema = {
  kind: PropKind;
  optional?: boolean;
  description?: string;
  values?: readonly string[];
  default?: unknown;
};

export type ComponentCategory = "layout" | "typography" | "input" | "data" | "media" | "escape";

export type ComponentSchema = {
  props: Record<string, PropSchema>;
  allowChildren?: boolean;
  void?: boolean;
  category?: ComponentCategory;
  description?: string;
  example?: string;
};

export type ComponentCatalog = Record<string, ComponentSchema>;

export type AppData = {
  opGenui: {
    componentResults: Record<string, unknown>;
    modelDataBindings: Record<string, unknown>;
  };
};

export type CompiledProgram = {
  code: string;
  constants: Record<string, string>;
  fallbackMarkdown: string;
  diagnostics: Diagnostic[];
  recoveryDiagnostics: Diagnostic[];
  appData: AppData;
  repairedSource: string;
  asyncRequests: AsyncRequest[];
};

export type AsyncRequest = {
  id: string;
  componentName: string;
  query: string;
};

export type UIOp =
  | { op: "CREATE"; id: number; type: string; text?: string }
  | { op: "SET"; id: number; props: Record<string, unknown> }
  | { op: "PLACE"; id: number; parent: number; index: number }
  | { op: "REMOVE"; id: number }
  | { op: "TEXT"; id: number; text: string };

export type StreamPatch = {
  p: string;
  o: "append" | "replace" | "add";
  v: unknown;
};

export type StreamEvent = {
  o: "add" | "patch" | "done" | "error";
  protocolVersion?: string;
  surfaceId?: string;
  seq?: number;
  v?: StreamPatch[];
  message?: unknown;
  meta?: Record<string, unknown>;
};

export type UpdateKind = "create" | "structure" | "text" | "incomplete" | "data" | "done";

export type SourceFormat = "dil" | "mdx";

export type ActionStatus = "idle" | "pending" | "ok" | "error" | "cancelled";

export type ActionEnvelope = {
  actionId: string;
  surfaceId: string;
  name: string;
  payload: unknown;
  seq: number;
  timestamp: number;
  userGesture: true;
  idempotencyKey?: string;
  confirm?: string;
};

export type ActionResultPayload = {
  actionId: string;
  name: string;
  status: "ok" | "error" | "cancelled";
  result?: unknown;
  error?: string;
};

export type ClientCapabilities = {
  viewport?: "mobile" | "tablet" | "desktop" | { width: number; height: number };
  locale?: string;
  theme?: "light" | "dark";
  displayMode?: "inline" | "fullscreen" | "pip";
  supportedComponents?: string[];
  allowAppBlock?: boolean;
  reducedMotion?: boolean;
};

export type UrlPolicy = {
  /**
   * Allowed external origins for `<image>`, `<video>`, and `<audio>` (e.g. `["https://cdn.example.com"]`),
   * or `"*"` to allow any HTTPS/HTTP origin.
   * Defaults to `"strict-bindings"`: only same-origin relative paths (`/mock/...`), `data:image/*`,
   * and exact URL strings present verbatim in server `bindings` / `componentResults` are loaded,
   * preventing secret exfiltration via dynamic query strings.
   */
  allowedMediaOrigins?: string[] | "*" | "strict-bindings";
  /** Allowed URL schemes for links, citations, and `openUrl` (default: `["https:", "http:", "mailto:"]`) */
  allowedLinkSchemes?: string[];
  /** Optional custom hook overriding URL validation */
  validateUrl?: (url: string, kind: "media" | "link") => boolean;
};

export type IntelligentUIArchive = {
  protocolVersion: string;
  catalogVersion: string;
  surfaceId: string;
  format: SourceFormat;
  source: string;
  bindings: Record<string, unknown>;
  componentResults?: Record<string, unknown>;
  viewState?: Record<string, unknown>;
  fallbackMarkdown: string;
  createdAt?: string;
};

/** Demo-only scenario fixture metadata (host layer, not part of SDK protocol) */
export type DemoScenarioToolCall = {
  id: string;
  name: string;
  label: string;
  args: Record<string, unknown>;
  delayMs?: number;
  summary: string;
  bindAs?: string;
  data?: unknown;
};

export type DemoScenarioCitation = {
  id: string;
  title: string;
  url: string;
  domain?: string;
};

export type Scenario = {
  id: string;
  title: string;
  group: "demo" | "edge" | "perf";
  format?: SourceFormat;
  prompt: string;
  dil: string;
  description: string;
  bindings?: Record<string, unknown>;
  images?: Record<string, { url: string; alt: string }>;
  thinking?: string[];
  toolCalls?: DemoScenarioToolCall[];
  citations?: DemoScenarioCitation[];
  followUps?: Record<string, string>;
};

export function emptyAppData(): AppData {
  return {
    opGenui: {
      componentResults: {},
      modelDataBindings: {},
    },
  };
}

export function catalogFingerprint(catalog: ComponentCatalog): string {
  const keys = Object.keys(catalog).sort();
  let hash = 2166136261;
  for (const key of keys) {
    const props = Object.keys(catalog[key]?.props ?? {}).sort().join(",");
    const entry = `${key}:${props};`;
    for (let i = 0; i < entry.length; i += 1) {
      hash ^= entry.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `${CATALOG_VERSION}+${(hash >>> 0).toString(16)}`;
}
