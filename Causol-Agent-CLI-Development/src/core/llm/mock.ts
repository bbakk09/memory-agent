/**
 * Offline provider.
 *
 * Two modes, both deterministic:
 *  - `rule`: splits the requirements into clauses and lays them out as a flow.
 *    Good enough to exercise every downstream stage without a key.
 *  - `scripted`: replays a fixed list of FlowSpecs, one per call. That is what
 *    makes the repair loop demonstrable (first response has a lint, the repair
 *    response fixes it) and what `causol demo` uses.
 */
import type { FlowNode, FlowSpec } from "../types.ts";
import {
  estimateMessages,
  estimateTokens,
  type ChatRequest,
  type ChatResult,
  type CompleteOptions,
  type ModelProvider,
} from "./provider.ts";

const DECISION_START = /^(如果|若|是否|当|一旦)/;

function splitClauses(text: string): string[] {
  const cleaned = text
    .replace(/\r/g, "")
    .split(/[。；;!?！？\n]|->|→/);

  const clauses: string[] = [];
  for (const sentence of cleaned) {
    const trimmed = sentence
      .replace(/^[\s#>*\-·•\d.、)）]+/, "")
      .replace(/^(帮我|请|麻烦)?(画|画一个|生成|做一个|做个)?(一个)?/u, "")
      .replace(/^备注[:：]?/u, "")
      .trim();
    if (trimmed.length < 2) continue;

    // A conditional sentence must stay intact; a list of steps should not.
    if (/^(如果|若|当|一旦)/u.test(trimmed)) {
      clauses.push(trimmed);
      continue;
    }
    for (const part of trimmed.split(/[、,，]/)) {
      const piece = part.trim();
      if (piece.length >= 2) clauses.push(piece);
    }
  }
  return clauses;
}

function toId(index: number, label: string): string {
  const ascii = label.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  // The index prefix is mandatory: two clauses that share a number ("< 200 元"
  // and ">= 200 元") would otherwise collapse onto the same id.
  return ascii.length >= 2 ? `n${index + 1}_${ascii}`.slice(0, 24) : `n${index + 1}`;
}

/** Shorten a clause to something a flowchart box can hold. */
function shorten(clause: string, max = 22): string {
  const head = clause.split(/[，,：:]/)[0]?.trim() ?? clause;
  return head.length <= max ? head : `${head.slice(0, max)}…`;
}

const REPAIR_HINT = /上一次输出的 FlowSpec|修复尝试|没有通过校验/;

/**
 * Repairs the spec quoted in a repair prompt instead of re-deriving it from
 * prose. Without this the offline provider would "repair" by inventing a new
 * diagram from the repair text itself, which makes the baseline meaningless.
 */
function repairFromMessages(messages: { role: string; content: string }[]): FlowSpec | undefined {
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  if (lastUser === undefined) return undefined;

  const text = lastUser.content;
  if (!REPAIR_HINT.test(text)) return undefined;

  // Start after the "原始 JSON：" marker: the system prompt also contains a JSON
  // schema example, and matching from the first `{` in the whole conversation
  // would parse that instead of the spec being repaired.
  const marker = text.indexOf("原始 JSON");
  const start = marker === -1 ? text.indexOf("{") : text.indexOf("{", marker);
  if (start === -1) return undefined;

  const json = /\{[\s\S]*\}/.exec(text.slice(start))?.[0];
  if (json === undefined) return undefined;

  let parsed: FlowSpec;
  try {
    parsed = JSON.parse(json) as FlowSpec;
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) return undefined;

  // Minimal deterministic fix for the lints the validator reports: connect any
  // node with no incident edge to its predecessor and to the terminal node.
  const nodes = parsed.nodes.map((node) => ({ ...node }));
  const edges = parsed.edges.map((edge) => ({ ...edge }));
  const touched = new Set<string>();
  for (const edge of edges) {
    touched.add(edge.from);
    touched.add(edge.to);
  }
  const terminal = nodes.find((node) => node.id === "end") ?? nodes.at(-1);

  for (const [index, node] of nodes.entries()) {
    if (touched.has(node.id)) continue;
    const previous = nodes[index - 1];
    if (previous !== undefined) edges.push({ from: previous.id, to: node.id });
    if (terminal !== undefined && terminal.id !== node.id) {
      edges.push({ from: node.id, to: terminal.id });
    }
  }

  return { ...parsed, nodes, edges };
}

export function ruleBasedSpec(requirements: string): FlowSpec {
  const clauses = splitClauses(requirements).slice(0, 8);
  const nodes: FlowNode[] = [
    { id: "start", label: "开始", shape: "stadium" },
  ];

  clauses.forEach((clause, index) => {
    const label = shorten(clause);
    nodes.push({
      id: toId(index, label),
      label,
      shape: DECISION_START.test(clause) ? "diamond" : "rect",
    });
  });
  nodes.push({ id: "end", label: "结束", shape: "stadium" });

  // A decision needs two branches; the last clause has no second target, so it
  // is emitted as a plain step.
  const lastClause = nodes.at(-2);
  if (lastClause !== undefined && lastClause.shape === "diamond") lastClause.shape = "rect";

  const edges = [];
  for (let i = 0; i < nodes.length - 1; i += 1) {
    const from = nodes[i];
    const to = nodes[i + 1];
    if (from === undefined || to === undefined) continue;
    const label = from.shape === "diamond" ? "是" : undefined;
    edges.push(label === undefined ? { from: from.id, to: to.id } : { from: from.id, to: to.id, label });
    if (from.shape === "diamond" && i + 2 < nodes.length) {
      const skip = nodes[i + 2];
      if (skip !== undefined) edges.push({ from: from.id, to: skip.id, label: "否" });
    }
  }

  const firstClause = clauses[0] ?? "未命名流程";
  return {
    version: 1,
    kind: "flowchart",
    title: shorten(firstClause, 20),
    nodes,
    edges,
    meta: { promptVersion: "mock-rules" },
  };
}

export interface MockProviderOptions {
  /** Replayed in order, one per `complete` call. Takes precedence over rules. */
  scripted?: FlowSpec[];
}

interface MockEditNode {
  id: string;
  label: string;
  shape: string;
}

const EDIT_SHAPES: Record<string, string> = {
  菱形: "diamond",
  判断: "diamond",
  矩形: "rect",
  方形: "rect",
  圆角: "stadium",
  胶囊: "stadium",
  圆柱: "cylinder",
  数据库: "cylinder",
};

function parseNodesFromEditPrompt(text: string): MockEditNode[] {
  const nodes: MockEditNode[] = [];
  for (const line of text.split("\n")) {
    const match = /^-\s+id=(\S+)\s+label=(.+?)\s+shape=(\S+)\s*$/.exec(line.trim());
    if (match !== null) {
      nodes.push({ id: match[1] as string, label: match[2] as string, shape: match[3] as string });
    }
  }
  return nodes;
}

function findMockNode(nodes: MockEditNode[], ref: string): MockEditNode | undefined {
  const needle = ref.trim().replace(/^节点/, "").replace(/[\s"'“”]+/g, "");
  return (
    nodes.find((node) => node.id === needle) ??
    nodes.find((node) => node.label.replace(/\s+/g, "").includes(needle)) ??
    nodes.find((node) => needle.includes(node.label.replace(/\s+/g, "")))
  );
}

/** Deterministic NL→EditOp for offline runs; covers the common phrasing. */
function mockEditOp(messages: { role: string; content: string }[]): unknown {
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  const text = lastUser?.content ?? "";
  const nodes = parseNodesFromEditPrompt(text);
  const instruction = /编辑指令：\s*(.+)/.exec(text)?.[1]?.trim() ?? "";

  const shapeMatch =
    /(?:把|将)?\s*(.+?)(?:的)?(?:形状)?(?:改成|改为)\s*(菱形|判断|矩形|方形|圆角|胶囊|圆柱|数据库)/.exec(
      instruction,
    );
  if (shapeMatch !== null) {
    const node = findMockNode(nodes, shapeMatch[1] as string);
    if (node !== undefined) {
      return { kind: "shape", nodeId: node.id, shape: EDIT_SHAPES[shapeMatch[2] as string] ?? "rect" };
    }
  }

  const renameMatch =
    /(?:把|将)?\s*(.+?)(?:改成|改为|重命名为|改名为|修改为)\s*(.+)/.exec(instruction);
  if (renameMatch !== null) {
    const node = findMockNode(nodes, renameMatch[1] as string);
    if (node !== undefined) {
      return { kind: "rename", nodeId: node.id, label: (renameMatch[2] as string).trim() };
    }
  }

  const disconnectMatch =
    /(?:断开|删除|移除)\s*(?:连线|连接)?\s*(.+?)\s*(?:到|至|->)\s*(.+)/.exec(instruction);
  if (disconnectMatch !== null) {
    const from = findMockNode(nodes, disconnectMatch[1] as string);
    const to = findMockNode(nodes, disconnectMatch[2] as string);
    if (from !== undefined && to !== undefined) {
      return { kind: "disconnect", from: from.id, to: to.id };
    }
  }

  const connectMatch =
    /(?:连接|连线|连到|连向|把)\s*(.+?)\s*(?:连接到|连到|连向|到|至|->)\s*(.+)/.exec(instruction);
  if (connectMatch !== null) {
    const from = findMockNode(nodes, connectMatch[1] as string);
    const to = findMockNode(nodes, connectMatch[2] as string);
    if (from !== undefined && to !== undefined) {
      return { kind: "connect", from: from.id, to: to.id };
    }
  }

  const removeMatch = /(?:删除|删掉|去掉|移除)\s*(?:节点)?\s*(.+)/.exec(instruction);
  if (removeMatch !== null) {
    const node = findMockNode(nodes, removeMatch[1] as string);
    if (node !== undefined) return { kind: "remove", nodeId: node.id };
  }

  const addMatch = /(?:添加|新增|增加|加上)\s*(?:一个)?(?:节点)?\s*(.+)/.exec(instruction);
  if (addMatch !== null) {
    return { kind: "add", id: `n_auto_${nodes.length + 1}`, label: (addMatch[1] as string).trim() };
  }

  return null;
}

export class MockProvider implements ModelProvider {
  readonly id = "mock";
  readonly live = false;
  private callIndex = 0;
  private readonly scripted: FlowSpec[] | undefined;

  constructor(options: MockProviderOptions = {}) {
    this.scripted = options.scripted;
  }

  async complete(request: ChatRequest, options: CompleteOptions = {}): Promise<ChatResult> {
    const systemText = request.messages.find((message) => message.role === "system")?.content ?? "";
    let content: string;

    if (systemText.includes("[EDIT_OP_JSON]")) {
      const op = mockEditOp(request.messages);
      content = JSON.stringify(op === undefined ? { op: null } : { op });
    } else {
      const scripted = this.scripted;
      let spec: FlowSpec;

      if (scripted !== undefined && scripted.length > 0) {
        const index = Math.min(this.callIndex, scripted.length - 1);
        const picked = scripted[index];
        spec = picked ?? ruleBasedSpec("");
      } else {
        const repaired = repairFromMessages(request.messages);
        if (repaired !== undefined) {
          spec = repaired;
        } else {
          // Only the requirements block is source text. Everything after the
          // "已知事实（来自记忆…）" marker is retrieved memory and must not be read
          // back as if the user had written it (that fabricates nodes).
          const lastUser = [...request.messages].reverse().find((m) => m.role === "user");
          const raw = lastUser?.content ?? "";
          const markerIndex = raw.indexOf("已知事实");
          const requirements = (markerIndex === -1 ? raw : raw.slice(0, markerIndex))
            .replace(/^需求文本：\s*/u, "")
            .trim();
          spec = ruleBasedSpec(requirements);
        }
      }
      content = JSON.stringify(spec);
    }
    this.callIndex += 1;

    // Simulate streaming so the CLI renderer is exercised identically offline.
    let written = 0;
    for (const piece of chunk(content, 24)) {
      written += piece.length;
      options.onDelta?.(piece);
      options.onProgress?.({ reasoningChars: 0, contentChars: written });
    }

    return {
      content,
      model: request.model,
      usage: {
        inputTokens: estimateMessages(request.messages),
        outputTokens: estimateTokens(content),
      },
    };
  }
}

function chunk(text: string, size: number): string[] {
  const pieces: string[] = [];
  for (let i = 0; i < text.length; i += size) pieces.push(text.slice(i, i + size));
  return pieces;
}

/** Exposed for tests: how the offline provider turns prose into a flow. */
export { splitClauses };
