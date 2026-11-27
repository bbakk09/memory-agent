/**
 * The memory services expose to the orchestrator.
 *
 * An interface rather than a class on purpose: the orchestrator must be
 * testable with an in-memory fake, and the storage layer (SQLite) lives in the
 * application/adapters side. This is also where `--no-memory` plugs in: pass
 * `undefined` and every memory stage becomes an explicit, visible skip.
 */
import type { FlowSpec, MemoryItem, MemoryTier } from "../types.ts";

export interface MemoryGateDecision {
  shouldQuery: boolean;
  /** Why we skipped, shown in the CLI. Required when shouldQuery is false. */
  reason?: string;
  tiers: MemoryTier[];
}

export interface MemoryQueryResult {
  tier: MemoryTier;
  items: MemoryItem[];
  /** Tokens the retrieved text costs once injected into the prompt. */
  tokenCost: number;
}

export interface MemoryWriteResult {
  tier: MemoryTier;
  count: number;
}

export interface MemoryPort {
  /** Cheap classifier: decides whether retrieval is worth the tokens at all. */
  gate(requirements: string): MemoryGateDecision;
  query(requirements: string, tiers: MemoryTier[]): Promise<MemoryQueryResult[]>;
  /** Persist facts/plans learned from a successful run. */
  write(input: {
    requirements: string;
    spec: FlowSpec;
    mermaid: string;
    sessionId: string;
  }): Promise<MemoryWriteResult[]>;
}
