/**
 * Plain data shapes shared by the whole core.
 *
 * Nothing in this file — or in anything it is imported by — may touch the
 * terminal, the filesystem, or the network. It is data only, so that a future
 * GUI/web adapter can consume the exact same structures a terminal does.
 */

/** The five-tier memory model. `working` is session-scoped, the rest persist. */
export type MemoryTier = "working" | "semantic" | "episodic" | "procedural";

export const MEMORY_TIERS: readonly MemoryTier[] = [
  "working",
  "semantic",
  "episodic",
  "procedural",
];

/** One stored unit of memory. */
export interface MemoryItem {
  id: string;
  tier: MemoryTier;
  /** Natural-language content; for procedural memory this is a serialized plan. */
  content: string;
  /** Where the fact came from, e.g. `payment-retry.md#L12`. */
  source?: string;
  /** Retrieval relevance in 0..1, filled in by the query layer. */
  score?: number;
  /** ISO-8601 timestamp. */
  createdAt: string;
  /** Bumped whenever the on-disk schema changes, so old rows stay readable. */
  schemaVersion: number;
  /** `flowspec:<id>` links an episodic entry to the diagram it produced. */
  meta?: Record<string, string>;
}

/** How much "thinking" a task is predicted to need. Cheapest is 1. */
export type RoutingTier = 1 | 2 | 3;

export interface RoutingDecision {
  tier: RoutingTier;
  provider: string;
  model: string;
  /** Human-readable justification, shown in the CLI and kept in the cost log. */
  reason: string;
  estimatedCostUsd: number;
}

/** One step of the plan the orchestrator announces before it runs. */
export interface PlanStep {
  id: string;
  title: string;
  kind: "retrieve" | "plan" | "generate" | "validate" | "ground" | "persist";
}

export type DiagramKind = "flowchart" | "sequence" | "state";

export type NodeShape = "rect" | "diamond" | "stadium" | "cylinder";

export interface FlowNode {
  id: string;
  label: string;
  shape?: NodeShape;
}

export interface FlowEdge {
  from: string;
  to: string;
  label?: string;
}

/**
 * The intermediate representation. Mermaid is generated from this, never the
 * other way around, which is what makes validation and repair cheap.
 */
export interface FlowSpec {
  /** IR schema version; stored with every memory entry that references it. */
  version: 1;
  kind: DiagramKind;
  title: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  /** Optional free-form note rendered as a Mermaid comment. */
  note?: string;
  meta?: {
    source?: string;
    promptVersion?: string;
  };
}

export interface ValidationIssue {
  code: string;
  message: string;
  severity: "error" | "warn";
  /** Node or edge id the issue points at, when known. */
  target?: string;
}

export interface ValidationReport {
  syntaxOk: boolean;
  /** Structural problems that block output. */
  errors: ValidationIssue[];
  /** Style problems that trigger a bounded repair attempt. */
  lintIssues: ValidationIssue[];
  /** Which generate→validate→repair round produced this report, 1-based. */
  round: number;
}

export interface GroundingClaim {
  text: string;
  supported: boolean;
  reason?: string;
  /** Quoted span from the source requirements that supports the claim. */
  evidence?: string;
}

export interface GroundingReport {
  claims: GroundingClaim[];
  supportedCount: number;
  unsupportedCount: number;
  /** supportedCount / claims.length, 0 when there are no claims. */
  rate: number;
  threshold: number;
  passed: boolean;
  /** Claims with no support in the source, newest first. */
  unsupportedClaims: GroundingClaim[];
}

/** Cost breakdown in USD. Every field is computed, never estimated, except
 * `estimatedCostUsd` on a routing decision. */
export interface CostSummary {
  retrievalUsd: number;
  generationUsd: number;
  validationUsd: number;
  memoryWriteUsd: number;
  totalUsd: number;
  budgetUsd?: number;
  tokens: { input: number; output: number };
  /** `mock` = fixtures/rules, `live` = real model calls, `local` = no model at
   * all (e.g. editing a stored diagram). Never mix them up in a report. */
  source: "mock" | "live" | "local";
}

/** A stored diagram, restorable for later editing (episodic memory payload). */
export interface DiagramRecord {
  id: string;
  spec: FlowSpec;
  mermaid: string;
  /** Original requirements text, kept so grounding can be recomputed after an edit. */
  requirements: string;
  source?: string;
  sessionId: string;
  /** 1 on creation, +1 on every edit. */
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface RenderedArtifacts {
  mmdPath: string;
  svgPath?: string;
}

/** The payload of the `final` event. */
export interface DiagramResult {
  id: string;
  spec: FlowSpec;
  mermaid: string;
  artifacts?: RenderedArtifacts;
}
