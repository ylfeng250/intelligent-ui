export type ExprValue =
  | { kind: "literal"; value: string | number | boolean | null }
  | { kind: "expr"; code: string };

export type Node =
  | { type: "text"; value: string }
  | { type: "interp"; expr: string }
  | { type: "bold"; children: Node[] }
  | { type: "italic"; children: Node[] }
  | { type: "code"; value: string }
  | { type: "link"; href: string; title?: string; children: Node[] }
  | { type: "codeblock"; lang: string; code: string }
  | { type: "blockquote"; children: Node[] }
  | { type: "hr" }
  | { type: "md_table"; columns: Node[][]; rows: Node[][][] }
  | { type: "heading"; level: number; children: Node[] }
  | { type: "paragraph"; children: Node[] }
  | { type: "list"; ordered: boolean; items: Node[][] }
  | { type: "body"; code: string }
  | { type: "if"; branches: { test: string | null; children: Node[] }[] }
  | { type: "each"; list: string; item: string; index: string | null; children: Node[] }
  | {
      type: "element";
      tag: string;
      keyProp?: ExprValue;
      props: Record<string, ExprValue>;
      children: Node[];
      selfClosing: boolean;
    };
