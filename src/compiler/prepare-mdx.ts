import { CATALOG } from "../shared/catalog.ts";
import type { AppData, AsyncRequest, ComponentCatalog, Diagnostic } from "../shared/types.ts";
import { emptyAppData } from "../shared/types.ts";
import { parseSafeExpr, parseSafeProgram, scanAstSecurity } from "../runtime/safe-expr.ts";
import type { Node } from "./ast.ts";
import { literalMatches, renderHighFidelityFallbackMarkdown, scanAppBlockSecurity } from "./compile.ts";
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
  const repaired = repairPartial(source, { implicitClose: true, catalog });
  const parsed = parseDil(repaired.source, catalog);
  const diagnostics: Diagnostic[] = [...parsed.diagnostics];
  const asyncRequests: AsyncRequest[] = [];

  const checkExprSecurity = (expr: string, context: string) => {
    if (/^\s*typeof\s+[A-Za-z_$][\w$]*\s*$/.test(expr)) return;
    try {
      const ast = parseSafeExpr(expr);
      for (const v of scanAstSecurity(ast)) {
        diagnostics.push({ code: v.code, message: `${context}: ${v.message}` });
      }
    } catch {
      diagnostics.push({ code: "js_syntax_error", message: `${context}: invalid expression syntax` });
    }
  };

  const checkStmtSecurity = (code: string) => {
    try {
      const ast = parseSafeProgram(code);
      for (const v of scanAstSecurity(ast)) {
        diagnostics.push({ code: v.code, message: `body statement: ${v.message}` });
      }
    } catch {
      diagnostics.push({ code: "js_syntax_error", message: `body statement: invalid syntax` });
    }
  };

  const walk = (nodes: Node[]) => {
    for (const node of nodes) {
      if (node.type === "body") {
        checkStmtSecurity(node.code);
      } else if (node.type === "interp") {
        checkExprSecurity(node.expr, "interpolation");
      } else if (node.type === "element") {
        const schema = catalog[node.tag];
        if (!schema) {
          diagnostics.push({ code: "unknown_component", message: `unknown component <${node.tag}>` });
        } else {
          if (node.tag === "AppBlock") {
            const rawHtml = node.props.html?.kind === "literal" ? String(node.props.html.value ?? "") : "";
            const issue = scanAppBlockSecurity(rawHtml);
            if (issue) diagnostics.push({ code: "forbidden_identifier", message: `AppBlock: ${issue}` });
          }
          if (node.keyProp?.kind === "expr") {
            checkExprSecurity(node.keyProp.code, `${node.tag}.key`);
          }
          for (const [name, value] of Object.entries(node.props)) {
            const spec = schema.props[name];
            if (!spec) {
              diagnostics.push({ code: "unknown_prop", message: `${node.tag}.${name}` });
              continue;
            }
            if (value.kind === "literal") {
              if (!literalMatches(spec.kind, value.value)) {
                diagnostics.push({ code: "invalid_literal", message: `${node.tag}.${name}` });
              } else if (
                spec.values?.length &&
                typeof value.value === "string" &&
                !spec.values.includes(value.value)
              ) {
                diagnostics.push({ code: "invalid_enum", message: `${node.tag}.${name}=${value.value}` });
              }
            } else {
              checkExprSecurity(value.code, `${node.tag}.${name}`);
            }
          }
          if (node.tag === "AsyncImage") {
            const query = node.props.query?.kind === "literal" ? String(node.props.query.value ?? "") : "";
            const id = node.props.id?.kind === "literal" ? String(node.props.id.value ?? "") : `img_${asyncRequests.length}`;
            asyncRequests.push({ id, componentName: "AsyncImage", query });
          }
        }
        walk(node.children);
      } else if (node.type === "if") {
        node.branches.forEach((branch) => {
          if (branch.test != null) checkExprSecurity(branch.test, "{#if}");
          walk(branch.children);
        });
      } else if (node.type === "each") {
        checkExprSecurity(node.list, "{#each}");
        walk(node.children);
      } else if (
        node.type === "heading" ||
        node.type === "paragraph" ||
        node.type === "bold" ||
        node.type === "italic" ||
        node.type === "link" ||
        node.type === "blockquote"
      ) {
        walk(node.children);
      } else if (node.type === "list") {
        node.items.forEach(walk);
      } else if (node.type === "md_table") {
        node.columns.forEach(walk);
        node.rows.forEach((r) => r.forEach(walk));
      }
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
    fallbackMarkdown: renderHighFidelityFallbackMarkdown(parsed.nodes, options.bindings ?? {}),
  };
}
