/**
 * The one channel from core to adapters.
 *
 * Core emits these events; the CLI renders them, and a future GUI would render
 * the same objects differently. If a piece of information is not in this union,
 * the user cannot see it — so any new user-visible fact must be added here
 * first, never printed directly from core.
 */
import type {
  CostSummary,
  DiagramResult,
  GroundingReport,
  MemoryItem,
  MemoryTier,
  PlanStep,
  RoutingDecision,
  ValidationIssue,
} from "./types.ts";

export type AgentEvent =
  | { type: "plan"; steps: PlanStep[] }
  | {
      type: "memory-query";
      tier: MemoryTier;
      query: string;
      skipped: boolean;
      reason?: string;
    }
  | { type: "memory-hit"; tier: MemoryTier; items: MemoryItem[]; tokenCost: number }
  | {
      type: "memory-write";
      written: { tier: MemoryTier; count: number }[];
      costUsd: number;
    }
  | { type: "routing"; decision: RoutingDecision }
  | { type: "generate-chunk"; content: string }
  | {
      /** Heartbeat while the model is thinking; keeps the screen alive. */
      type: "progress";
      elapsedMs: number;
      reasoningChars: number;
      contentChars: number;
    }
  | { type: "ir-ready"; spec: unknown }
  | {
      type: "validation";
      syntaxOk: boolean;
      errors: ValidationIssue[];
      lintIssues: ValidationIssue[];
      round: number;
      willRepair?: boolean;
    }
  | { type: "grounding"; report: GroundingReport }
  | { type: "cost-tick"; tokens: number; cumulativeCost: number }
  | { type: "render"; mmdPath: string; svgPath?: string }
  | { type: "final"; result: DiagramResult; costSummary: CostSummary }
  | { type: "error"; code: string; message: string; recoverable: boolean };

/**
 * Events are wrapped with a monotonic sequence and timestamp so a session can be
 * recorded to JSONL and replayed byte-identically (that is what `causol replay`
 * does, and it is how the demo runs without spending tokens).
 */
export interface EventEnvelope {
  seq: number;
  at: string;
  event: AgentEvent;
}

export type EventSink = (envelope: EventEnvelope) => void;

/** Monotonic event numbering plus timestamps, shared by every code path. */
export function createEventStream(sink: EventSink): {
  emit: (event: AgentEvent) => void;
  nextSeq: () => number;
} {
  let seq = 0;
  return {
    emit(event) {
      seq += 1;
      sink({ seq, at: new Date().toISOString(), event });
    },
    nextSeq: () => seq + 1,
  };
}
