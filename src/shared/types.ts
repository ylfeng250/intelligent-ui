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
  v?: StreamPatch[];
  message?: unknown;
  meta?: Record<string, unknown>;
};

export type UpdateKind = "create" | "structure" | "text" | "incomplete" | "data" | "done";

export type SourceFormat = "dil" | "mdx";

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
