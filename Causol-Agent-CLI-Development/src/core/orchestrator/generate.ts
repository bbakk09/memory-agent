/**
 * The orchestrator: one task, one event stream, no IO.
 *
 * It owns *sequence* and *decisions* (retrieve -> route -> generate -> validate
 * -> ground -> persist). It owns no rendering, no file writing, and no key
 * handling; those are injected or done by the application layer.
 */
import { createHash } from "node:crypto";

import type { AgentEvent } from "../events.ts";
import { planCall } from "../cost/budget.ts";
import type { CostMeter } from "../cost/meter.ts";
import { countConditions, decideRoute, type RouterConfig } from "../cost/router.ts";
import { emitMermaid } from "../diagram/emitter.ts";
import { FlowSpecParseError, parseFlowSpec } from "../diagram/spec.ts";
import { validateSpec } from "../diagram/validator.ts";
import { checkGrounding } from "../grounding/check.ts";
import { estimateMessages, type ModelProvider } from "../llm/provider.ts";
import type { MemoryPort } from "../memory/port.ts";
import type { DiagramKind, DiagramResult, FlowSpec, ValidationReport } from "../types.ts";
import { Channel } from "./channel.ts";
import { PROMPT_VERSION, buildGenerateMessages, buildRepairMessages } from "./prompt.ts";

export interface GenerateOptions {
  requirements: string;
  /** Where the text came from: a file path, or `inline`. Recorded in metadata. */
  source?: string;
  kind?: DiagramKind;
  sessionId: string;
  /** Omit to disable memory entirely — every memory stage then reports a skip. */
  memory?: MemoryPort;
  provider: ModelProvider;
  router: RouterConfig;
  meter: CostMeter;
  promptVersion?: string;
  maxRounds?: number;
  groundingThreshold?: number;
  /** When true, a failed grounding check blocks output instead of only reporting. */
  groundingGate?: boolean;
}

const PLAN_STEPS = [
  { id: "gate", title: "记忆门控", kind: "retrieve" as const },
  { id: "route", title: "路由决策", kind: "plan" as const },
  { id: "generate", title: "生成 FlowSpec", kind: "generate" as const },
  { id: "validate", title: "校验与修复", kind: "validate" as const },
  { id: "ground", title: "接地校验", kind: "ground" as const },
  { id: "persist", title: "写入记忆", kind: "persist" as const },
];

function parseRepairMessages(raw: string, attempt: number): { role: "system" | "user"; content: string }[] {
  return [
    {
      role: "system",
      content:
        "你是一个需求建模助手。只输出一个 JSON 对象，包含 kind、title、nodes、edges 字段，不要输出解释。",
    },
    {
      role: "user",
      content: [
        "上一次的输出无法被解析为 JSON：",
        raw.slice(0, 2000),
        `这是第 ${attempt} 次修复尝试。请重新输出完整的 FlowSpec JSON。`,
      ].join("\n\n"),
    },
  ];
}

type ChannelItem =
  | { kind: "delta"; text: string }
  | {
      kind: "progress";
      info: { reasoningChars: number; contentChars: number };
      elapsedMs: number;
    };

export async function* generateDiagram(options: GenerateOptions): AsyncGenerator<AgentEvent> {
  const { requirements, provider, meter } = options;
  const promptVersion = options.promptVersion ?? PROMPT_VERSION;
  const maxRounds = options.maxRounds ?? 2;
  const memory = options.memory;

  yield { type: "plan", steps: PLAN_STEPS };

  // ---- memory retrieval -------------------------------------------------
  let facts: string[] = [];
  if (memory === undefined) {
    yield {
      type: "memory-query",
      tier: "semantic",
      query: requirements.slice(0, 60),
      skipped: true,
      reason: "记忆已禁用（--no-memory）",
    };
  } else {
    const gate = memory.gate(requirements);
    if (!gate.shouldQuery) {
      yield {
        type: "memory-query",
        tier: "semantic",
        query: requirements.slice(0, 60),
        skipped: true,
        reason: gate.reason ?? "门控判定无需检索",
      };
    } else {
      const results = await memory.query(requirements, gate.tiers);
      for (const result of results) {
        if (result.items.length === 0) continue;
        yield {
          type: "memory-query",
          tier: result.tier,
          query: requirements.slice(0, 60),
          skipped: false,
        };
        yield {
          type: "memory-hit",
          tier: result.tier,
          items: result.items,
          tokenCost: result.tokenCost,
        };
        facts.push(...result.items.map((item) => item.content));
      }
      if (facts.length === 0) {
        yield {
          type: "memory-query",
          tier: "semantic",
          query: requirements.slice(0, 60),
          skipped: false,
        };
      }
    }
  }

  // ---- routing ----------------------------------------------------------
  const messages = buildGenerateMessages({ requirements, memoryFacts: facts, kind: options.kind });
  const decision = decideRoute(options.router, {
    inputChars: requirements.length,
    memoryHitCount: facts.length,
    conditionCount: countConditions(requirements),
    inputTokens: estimateMessages(messages),
  });
  yield { type: "routing", decision };

  // ---- generate / validate / repair ------------------------------------
  let conversation = messages;
  let spec: FlowSpec | undefined;
  let report: ValidationReport | undefined;

  for (let round = 1; round <= maxRounds; round += 1) {
    // Pre-flight: refuse to send a request the budget cannot pay for, and cap
    // output tokens so a single call cannot overshoot.
    const remaining = meter.remainingBudgetUsd();
    const plan = planCall({
      model: decision.model,
      inputTokens: estimateMessages(conversation),
      ...(remaining === undefined ? {} : { remainingBudgetUsd: remaining }),
    });
    if (!plan.ok) {
      yield {
        type: "error",
        code: "E_BUDGET",
        message:
          `预算不足，未发起模型调用：${plan.reason}。` +
          `剩余 $${plan.remainingUsd.toFixed(6)}，至少需要 $${plan.neededUsd.toFixed(6)}。`,
        recoverable: false,
      };
      return;
    }

    const channel = new Channel<ChannelItem>();
    const roundStartedAt = Date.now();
    let lastProgressAt = 0;
    const pending = provider.complete(
      { messages: conversation, model: decision.model, temperature: 0, maxTokens: plan.maxTokens },
      {
        onDelta: (delta) => channel.push({ kind: "delta", text: delta }),
        onProgress: (info) => {
          // Throttle: the provider reports every chunk, the UI needs ~5 Hz.
          const now = Date.now();
          if (now - lastProgressAt < 200) return;
          lastProgressAt = now;
          channel.push({ kind: "progress", info, elapsedMs: now - roundStartedAt });
        },
      },
    );
    const settled = pending.then(
      () => channel.close(),
      () => channel.close(),
    );

    for (;;) {
      const item = await channel.next();
      if (item === undefined) break;
      if (item.kind === "delta") {
        yield { type: "generate-chunk", content: item.text };
      } else {
        yield {
          type: "progress",
          elapsedMs: item.elapsedMs,
          reasoningChars: item.info.reasoningChars,
          contentChars: item.info.contentChars,
        };
      }
    }

    let result;
    try {
      result = await pending;
    } catch (error) {
      await settled;
      const message = error instanceof Error ? error.message : String(error);
      yield {
        type: "error",
        code: "E_PROVIDER",
        message,
        recoverable: true,
      };
      return;
    }
    await settled;

    meter.charge({
      purpose: round === 1 ? "generation" : "validation",
      model: result.model,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
    });
    yield {
      type: "cost-tick",
      tokens: result.usage.inputTokens + result.usage.outputTokens,
      cumulativeCost: meter.total(),
    };

    if (meter.overBudget()) {
      yield {
        type: "error",
        code: "E_BUDGET",
        message: `已超出单任务预算上限：$${meter.total().toFixed(4)}`,
        recoverable: false,
      };
      return;
    }

    let dropped = { nodes: 0, edges: 0 };
    try {
      spec = parseFlowSpec(result.content, {
        source: options.source,
        promptVersion,
        onDropped: (count) => {
          dropped = count;
        },
      });
    } catch (error) {
      const detail = error instanceof FlowSpecParseError ? error.message : String(error);
      yield {
        type: "validation",
        syntaxOk: false,
        errors: [{ code: "E_PARSE", message: detail, severity: "error" }],
        lintIssues: [],
        round,
        willRepair: round < maxRounds,
      };
      if (round < maxRounds) {
        conversation = parseRepairMessages(result.content, round + 1);
        continue;
      }
      yield { type: "error", code: "E_PARSE", message: detail, recoverable: false };
      return;
    }

    report = validateSpec(spec, { round });
    if (dropped.nodes > 0 || dropped.edges > 0) {
      report.lintIssues.push({
        code: "L_DROPPED_ENTRIES",
        message: `模型输出中有 ${dropped.nodes} 个无效节点、${dropped.edges} 条无效边被丢弃`,
        severity: "warn",
      });
    }
    const clean = report.syntaxOk && report.lintIssues.length === 0;
    yield {
      type: "validation",
      syntaxOk: report.syntaxOk,
      errors: report.errors,
      lintIssues: report.lintIssues,
      round,
      willRepair: !clean && round < maxRounds,
    };

    if (clean) break;
    if (round >= maxRounds) break;

    conversation = buildRepairMessages(spec, report, round + 1);
  }

  if (spec === undefined) {
    yield { type: "error", code: "E_NO_SPEC", message: "模型未产出可用的 FlowSpec", recoverable: false };
    return;
  }

  // An empty diagram is a failure, not a result: it usually means the input was
  // not a flow description at all (e.g. "你是什么模型"), or the model answered in
  // prose instead of the requested JSON.
  if (spec.nodes.length === 0 || (report !== undefined && !report.syntaxOk)) {
    yield {
      type: "error",
      code: "E_EMPTY_RESULT",
      message:
        "模型没有返回可用的流程图。这句输入可能不是流程图需求（比如在询问模型自身），" +
        "或模型没有按要求输出 FlowSpec JSON。换一种描述再试，或加 --provider mock 先验证链路。",
      recoverable: false,
    };
    return;
  }

  yield { type: "ir-ready", spec };
  const { mermaid } = emitMermaid(spec);

  // ---- grounding --------------------------------------------------------
  const grounding = checkGrounding(spec, requirements, {
    ...(options.groundingThreshold === undefined ? {} : { threshold: options.groundingThreshold }),
  });
  yield { type: "grounding", report: grounding };

  if (options.groundingGate === true && !grounding.passed) {
    const unsupported = grounding.unsupportedClaims.map((claim) => `「${claim.text}」`).join("、");
    yield {
      type: "error",
      code: "E_GROUNDING",
      message:
        `接地率 ${(grounding.rate * 100).toFixed(1)}% 低于阈值 ${(grounding.threshold * 100).toFixed(0)}%，` +
        `已按门控停止输出${unsupported.length > 0 ? `：${unsupported}` : ""}`,
      recoverable: false,
    };
    return;
  }

  // ---- persist ----------------------------------------------------------
  let id = `d_${createHash("sha1").update(mermaid).digest("hex").slice(0, 8)}`;
  if (memory !== undefined) {
    const written = await memory.write({
      requirements,
      spec,
      mermaid,
      sessionId: options.sessionId,
    });
    // Episodic row + stored diagram: what makes a later turn able to *restore*
    // this diagram instead of regenerating it. The store may pick a different
    // id when the same mermaid was first generated from a different source.
    const episode = await memory.recordEpisode({
      requirements,
      spec,
      mermaid,
      sessionId: options.sessionId,
      diagramId: id,
    });
    id = episode.diagramId;
    if (episode.created) written.push({ tier: "episodic", count: 1 });
    if (written.length > 0) {
      yield { type: "memory-write", written, costUsd: 0 };
    }
  }

  const result: DiagramResult = { id, spec, mermaid };
  yield {
    type: "final",
    result,
    costSummary: meter.summary(),
  };
}
