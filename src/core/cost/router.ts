/**
 * Cost routing: pick the cheapest model that is still predicted to succeed.
 *
 * The prediction is deliberately simple and explainable — the point of the
 * feature is that the *reason* is visible, not that the heuristic is clever.
 * Every decision carries a human-readable justification.
 */
import type { RoutingDecision, RoutingTier } from "../types.ts";

export interface ModelRoute {
  provider: string;
  model: string;
}

export interface RouterConfig {
  routes: Record<RoutingTier, ModelRoute>;
  /** USD per 1M input / output, mirrored from the pricing table for estimates. */
  estimate: (route: ModelRoute, inputTokens: number) => number;
}

export interface RoutingInput {
  /** Requirements text length in characters. */
  inputChars: number;
  /** How many memory items the gate decided to feed in. */
  memoryHitCount: number;
  /** Count of conditional keywords in the source (if/否则/超时/失败...). */
  conditionCount: number;
  /** Pre-computed input token estimate. */
  inputTokens: number;
}

const CONDITION_RE = /如果|若|否则|超时|失败|重试|超过|不足|是否|当/g;

export function countConditions(text: string): number {
  return (text.match(CONDITION_RE) ?? []).length;
}

export function decideRoute(config: RouterConfig, input: RoutingInput): RoutingDecision {
  let tier: RoutingTier = 2;
  const reasons: string[] = [];

  if (input.memoryHitCount >= 3) {
    tier = 1;
    reasons.push(`记忆命中 ${input.memoryHitCount} 条，无需前沿模型`);
  } else if (input.memoryHitCount === 0) {
    tier = 3;
    reasons.push("无记忆可依，需要更强模型自行推导");
  } else {
    reasons.push(`记忆命中 ${input.memoryHitCount} 条`);
  }

  // Branchy requirements push the task up a tier — but only when memory did not
  // already supply the plan. Re-deriving a known flow is exactly what memory is
  // meant to avoid paying for.
  if (input.conditionCount >= 4 && input.memoryHitCount < 3 && tier < 3) {
    tier = (tier + 1) as RoutingTier;
    reasons.push(`源文本含 ${input.conditionCount} 处条件分支`);
  }

  if (input.inputChars > 1500 && tier < 3) {
    tier = (tier + 1) as RoutingTier;
    reasons.push(`需求文本较长（${input.inputChars} 字符）`);
  }

  const route = config.routes[tier];
  return {
    tier,
    provider: route.provider,
    model: route.model,
    reason: reasons.join("；"),
    estimatedCostUsd: config.estimate(route, input.inputTokens),
  };
}
