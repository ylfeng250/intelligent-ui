import { CATALOG } from "../shared/catalog.ts";
import type { AppData, AsyncRequest, ComponentCatalog, Diagnostic } from "../shared/types.ts";
import { emptyAppData } from "../shared/types.ts";
import type { Node } from "./ast.ts";
import { parseDil } from "./parse.ts";
import { repairPartial } from "./repair.ts";

export type PreparedMdx = {
  repairedSource: string;
  recoveryDiagnostics: Diagnostic[];
  diagnostics: Diagnostic[];
  appData: AppData;
  asyncRequests: AsyncRequest[];
  fallbackMarkdown: string;
};

export function prepareMdx(
  source: string,
  options: {
    bindings?: Record<string, unknown>;
    componentResults?: Record<string, unknown>;
    catalog?: ComponentCatalog;
  } = {},
): PreparedMdx {
  const catalog = options.catalog ?? CATALOG;
  const repaired = repairPartial(source, { implicitClose: true });
  const parsed = parseDil(repaired.source);
  const diagnostics: Diagnostic[] = [...parsed.diagnostics];
  const asyncRequests: AsyncRequest[] = [];

  const walk = (nodes: Node[]) => {
    for (const node of nodes) {
      if (node.type === "element") {
        const schema = catalog[node.tag];
        if (!schema) {
          diagnostics.push({ code: "unknown_component", message: `unknown component <${node.tag}>` });
        } else {
          for (const name of Object.keys(node.props)) {
            if (!schema.props[name]) diagnostics.push({ code: "unknown_prop", message: `${node.tag}.${name}` });
          }
          if (node.tag === "AsyncImage") {
            const query = node.props.query?.kind === "literal" ? String(node.props.query.value ?? "") : "";
            const id = node.props.id?.kind === "literal" ? String(node.props.id.value ?? "") : `img_${asyncRequests.length}`;
            asyncRequests.push({ id, componentName: "AsyncImage", query });
          }
        }
        walk(node.children);
      }
      if (node.type === "if") node.branches.forEach((branch) => walk(branch.children));
      if (node.type === "each") walk(node.children);
    }
  };
  walk(parsed.nodes);

  const appData = emptyAppData();
  appData.opGenui.modelDataBindings = options.bindings ?? {};
  appData.opGenui.componentResults = options.componentResults ?? {};

  return {
    repairedSource: repaired.source,
    recoveryDiagnostics: repaired.diagnostics,
    diagnostics,
    appData,
    asyncRequests,
    fallbackMarkdown: toMdxFallbackMarkdown(parsed.nodes),
  };
}

function toMdxFallbackMarkdown(nodes: Node[]): string {
  const walk = (node: Node): string => {
    switch (node.type) {
      case "text": return node.value;
      case "bold": return `**${node.children.map(walk).join("")}**`;
      case "italic": return `*${node.children.map(walk).join("")}*`;
      case "code": return `\`${node.value}\``;
      case "heading": return `${"#".repeat(node.level)} ${node.children.map(walk).join("")}\n\n`;
      case "paragraph": return `${node.children.map(walk).join("")}\n\n`;
      case "list": return node.items.map((item, i) => `${node.ordered ? `${i + 1}.` : "-"} ${item.map(walk).join("")}`).join("\n") + "\n\n";
      case "element":
        if (node.tag === "AsyncImage") return "[图片]\n\n";
        if (node.tag === "AppBlock") {
          const title = node.props.title?.kind === "literal" ? String(node.props.title.value) : "AppBlock";
          return `> [交互组件：${title}]\n\n`;
        }
        if (node.tag === "slider" || node.tag === "button" || node.tag === "checkbox" || node.tag === "switch") return "";
        return node.children.map(walk).join("");
      default: return "";
    }
  };
  return nodes.map(walk).join("").trim();
}
