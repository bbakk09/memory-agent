/**
 * Offline provider.
 *
 * Two modes, both deterministic:
 *  - `rule`: splits the requirements into clauses and lays them out as a flow.
 *    Good enough to exercise every downstream stage without a key.
 *  - `scripted`: replays a fixed list of FlowSpecs, one per call. That is what
 *    makes the repair loop demonstrable (first response has a lint, the repair
 *    response fixes it) and what `agent demo` uses.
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
  return ascii.length >= 2 ? `n_${ascii}`.slice(0, 24) : `n${index + 1}`;
}

/** Shorten a clause to something a flowchart box can hold. */
function shorten(clause: string, max = 22): string {
  const head = clause.split(/[，,：:]/)[0]?.trim() ?? clause;
  return head.length <= max ? head : `${head.slice(0, max)}…`;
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

export class MockProvider implements ModelProvider {
  readonly id = "mock";
  readonly live = false;
  private callIndex = 0;
  private readonly scripted: FlowSpec[] | undefined;

  constructor(options: MockProviderOptions = {}) {
    this.scripted = options.scripted;
  }

  async complete(request: ChatRequest, options: CompleteOptions = {}): Promise<ChatResult> {
    const scripted = this.scripted;
    let spec: FlowSpec;

    if (scripted !== undefined && scripted.length > 0) {
      const index = Math.min(this.callIndex, scripted.length - 1);
      const picked = scripted[index];
      spec = picked ?? ruleBasedSpec("");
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
    this.callIndex += 1;

    const content = JSON.stringify(spec);
    // Simulate streaming so the CLI renderer is exercised identically offline.
    for (const piece of chunk(content, 24)) {
      options.onDelta?.(piece);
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
