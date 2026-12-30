export const PROTOCOL_VERSION = "1.1" as const;
export const CATALOG_VERSION = "1.1.0" as const;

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

export type PropKind =
  | "string"
  | "number"
  | "boolean"
  | "function"
  | "array"
  | "object"
  | "union"
  | "any";

export type PropSchema = {
  kind: PropKind;
  optional?: boolean;
  /** When true, missing this prop on an element produces a `missing_required_prop` error */
  required?: boolean;
  description?: string;
  values?: readonly string[];
  default?: unknown;
  /** Element schema when `kind === "array"` */
  items?: PropSchema;
  /** Property schemas when `kind === "object"` */
  shape?: Record<string, PropSchema>;
  /** Allowed branch schemas when `kind === "union"` */
  oneOf?: readonly PropSchema[];
  /** Numeric lower bound (when `kind === "number"`) */
  min?: number;
  /** Numeric upper bound (when `kind === "number"`) */
  max?: number;
  /** String or array minimum length */
  minLength?: number;
  /** String or array maximum length */
  maxLength?: number;
  /** Regex pattern for strings */
  pattern?: string;
  /** Optional custom runtime validator returning an error message or `null` */
  validate?: (value: unknown) => string | null;
};

/**
 * Standard Schema v1 minimal structural interface (compatible with Zod v3.24+/v4,
 * Valibot, ArkType, etc.) with ZERO runtime dependencies.
 */
export type StandardSchemaV1<TOutput = unknown> = {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) =>
      | { readonly value: TOutput; readonly issues?: undefined }
      | { readonly issues: ReadonlyArray<{ readonly message: string; readonly path?: ReadonlyArray<unknown> }> };
  };
};

export type ActionSchema = {
  description: string;
  /** Optional human-readable signature shown in prompts (auto-derived if omitted) */
  signature?: string;
  /** Payload schema (native `PropSchema` or Standard Schema v1 such as Zod) */
  payload?: PropSchema | StandardSchemaV1;
  /** Optional default confirmation message shown before executing */
  confirm?: string;
  /** Whether repeated calls with same idempotencyKey are safe */
  idempotent?: boolean;
};

export type ActionCatalog = Record<string, ActionSchema>;

export type QuerySchema = {
  description: string;
  /** Allowed query params schema (native `PropSchema` or Standard Schema v1 such as Zod) */
  params?: PropSchema | StandardSchemaV1;
  /** Example fallback shape shown to the LLM in System Prompt */
  fallbackExample?: unknown;
};

export type QueryCatalog = Record<string, QuerySchema>;

export type QueryStatus = "idle" | "loading" | "ok" | "error";

export type QueryRequestEnvelope = {
  queryId: string;
  surfaceId: string;
  name: string;
  params: unknown;
  key: string;
  seq: number;
  timestamp: number;
};

export type QueryResultPayload = {
  queryId: string;
  key: string;
  name: string;
  status: "ok" | "error";
  data?: unknown;
  error?: string;
};

export type FormFieldRule = {
  required?: boolean;
  email?: boolean;
  url?: boolean;
  numeric?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  oneOf?: readonly unknown[];
  message?: string;
};

export type FormRules = Record<string, FormFieldRule>;

export type FormValidationResult = {
  valid: boolean;
  errors: Record<string, string | undefined>;
  firstError: string | undefined;
};

export type ResourceLimits = {
  /** Maximum MDX/DIL source length accepted by compiler/validator (default 262,144 chars) */
  maxSourceLength?: number;
  /** Maximum AST element/block nesting depth (default 48) */
  maxAstDepth?: number;
  /** Maximum total AST nodes per document (default 4,000) */
  maxNodes?: number;
  /** Maximum synchronous evaluator steps (default 25,000) */
  maxSteps?: number;
  /** Maximum JS function call recursion depth (default 64) */
  maxCallDepth?: number;
  /** Maximum string allocation length in sandbox expressions (default 100,000) */
  maxStringLength?: number;
  /** Maximum array allocation length in sandbox expressions (default 10,000) */
  maxArrayLength?: number;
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
