/**
 * Prompts and their version.
 *
 * `PROMPT_VERSION` is stored with every memory entry and every cost log line,
 * because swapping a prompt changes cost and quality at once — without it,
 * comparing today's numbers with last week's is meaningless.
 */
import type { FlowSpec, ValidationReport } from "../types.ts";
import type { LlmMessage } from "../llm/provider.ts";

export const PROMPT_VERSION = "2026-11-27.1";

const SYSTEM = [
  "你是一个需求建模助手。把用户给出的需求文本转换成一个流程图（FlowSpec）。",
  "",
  "只输出一个 JSON 对象，不要输出解释、不要用 Markdown 代码块。结构如下：",
  "{",
  '  "kind": "flowchart" | "sequence" | "state",',
  '  "title": "简短标题",',
  '  "nodes": [{ "id": "英文短id", "label": "中文标签", "shape": "rect" | "diamond" | "stadium" | "cylinder" }],',
  '  "edges": [{ "from": "节点id", "to": "节点id", "label": "可选的分支说明" }]',
  "}",
  "",
  "规则：",
  "1. id 用英文、数字、下划线，必须唯一；label 用需求文本里的中文表达，不要自己发明业务名词。",
  "2. 判断/条件用 diamond；开始与结束节点用 stadium；普通步骤用 rect。",
  "3. 每条边必须有明确的方向；条件分支在边的 label 上写“是”/“否”。",
  "4. 节点数量控制在 4-12 个之间，不要为了凑数添加需求里没有的步骤。",
  "5. 需求文本没有提到的步骤，宁可不画，也不要补充——画多了会被接地校验判定为幻觉。",
].join("\n");

export interface GeneratePromptInput {
  requirements: string;
  /** Memory facts already known, injected so the model need not re-derive them. */
  memoryFacts?: string[];
  kind?: string;
}

export function buildGenerateMessages(input: GeneratePromptInput): LlmMessage[] {
  const parts = [`需求文本：\n${input.requirements.trim()}`];
  if (input.kind !== undefined && input.kind !== "auto") {
    parts.push(`指定图类型：${input.kind}`);
  }
  if (input.memoryFacts !== undefined && input.memoryFacts.length > 0) {
    parts.push(
      [
        "已知事实（来自记忆，直接采用，不要与之冲突）：",
        ...input.memoryFacts.map((fact) => `- ${fact}`),
      ].join("\n"),
    );
  }
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: parts.join("\n\n") },
  ];
}

export function buildRepairMessages(
  spec: FlowSpec,
  report: ValidationReport,
  attempt: number,
): LlmMessage[] {
  const problems = report.syntaxOk ? report.lintIssues : report.errors;
  const heading = report.syntaxOk
    ? "没有结构性错误，但存在以下风格问题，请一并修正："
    : "存在结构性错误，必须修复后再输出：";

  const lines: string[] = [
    `上一次输出的 FlowSpec 没有通过校验（第 ${report.round} 轮）。`,
    `原始 JSON：\n${JSON.stringify(spec)}`,
    heading,
    ...problems.map((issue) => `- [${issue.severity}] ${issue.code}: ${issue.message}`),
  ];
  if (problems.length === 0) lines.push("- 输出无法构成有效流程图");
  lines.push(`这是第 ${attempt} 次修复尝试。只输出修复后的完整 JSON，不要输出别的。`);
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: lines.join("\n") },
  ];
}

export const EDIT_PROMPT_VERSION = "2026-12-18.1";

const EDIT_SYSTEM = [
  "[EDIT_OP_JSON]",
  "你是流程图编辑指令解析器。根据用户的中文指令和当前流程图，只输出一个 JSON 对象，不要输出解释。",
  '输出格式：{"op": {"kind": "...", ...}}',
  "允许的 op：",
  '- {"kind":"rename","nodeId":"<id>","label":"<新标签>"}',
  '- {"kind":"shape","nodeId":"<id>","shape":"rect|diamond|stadium|cylinder"}',
  '- {"kind":"connect","from":"<id>","to":"<id>","label":"可选"}',
  '- {"kind":"disconnect","from":"<id>","to":"<id>"}',
  '- {"kind":"add","id":"<新id>","label":"...","after":"可选"}',
  '- {"kind":"remove","nodeId":"<id>"}',
  'nodeId、from、to 必须使用当前图中已有的 id；无法理解指令时输出 {"op":null}。',
].join("\n");

/** Messages for turning a natural-language edit instruction into one EditOp. */
export function buildEditMessages(spec: FlowSpec, instruction: string): LlmMessage[] {
  const nodes = spec.nodes
    .map((node) => `- id=${node.id} label=${node.label} shape=${node.shape ?? "rect"}`)
    .join("\n");
  const edges =
    spec.edges.length === 0
      ? "（无）"
      : spec.edges
          .map((edge) => `- ${edge.from} -> ${edge.to}${edge.label === undefined ? "" : ` (${edge.label})`}`)
          .join("\n");

  return [
    { role: "system", content: EDIT_SYSTEM },
    {
      role: "user",
      content: [
        `编辑指令：${instruction.trim()}`,
        "",
        `当前图：${spec.title}`,
        "节点：",
        nodes,
        "边：",
        edges,
      ].join("\n"),
    },
  ];
}
