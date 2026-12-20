/**
 * Pre-flight budget planning.
 *
 * The meter can only tell you what was spent after a call returns — which is
 * too late: one frontier-model call can blow a $0.005 budget. This module turns
 * the remaining budget into a hard cap on `max_tokens` *before* the request is
 * sent, or refuses to send it at all.
 */
import { priceOf } from "./pricing.ts";

export const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
export const MIN_OUTPUT_TOKENS = 256;

export interface BudgetPlanInput {
  model: string;
  inputTokens: number;
  /** Undefined means "no budget set". */
  remainingBudgetUsd?: number;
  /** Cap chosen when budget allows it (or when there is no budget). */
  maxOutputTokens?: number;
}

export type BudgetPlan =
  | { ok: true; maxTokens: number; worstCaseUsd: number }
  | { ok: false; reason: string; neededUsd: number; remainingUsd: number };

export function planCall(input: BudgetPlanInput): BudgetPlan {
  const price = priceOf(input.model);
  const cap = input.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
  const inputUsd = (input.inputTokens / 1_000_000) * price.inputPerMTok;
  const minOutputUsd = (MIN_OUTPUT_TOKENS / 1_000_000) * price.outputPerMTok;

  if (input.remainingBudgetUsd === undefined) {
    return { ok: true, maxTokens: cap, worstCaseUsd: inputUsd + minOutputUsd };
  }

  const remaining = input.remainingBudgetUsd;
  const afterInput = remaining - inputUsd;

  if (afterInput <= 0) {
    return {
      ok: false,
      reason: `输入预估约 $${inputUsd.toFixed(6)}，已超过剩余预算 $${remaining.toFixed(6)}`,
      neededUsd: inputUsd + minOutputUsd,
      remainingUsd: remaining,
    };
  }

  const outputPrice = price.outputPerMTok;
  const affordable =
    outputPrice <= 0 ? cap : Math.floor((afterInput / outputPrice) * 1_000_000);
  const maxTokens = Math.min(cap, affordable);

  if (maxTokens < MIN_OUTPUT_TOKENS) {
    return {
      ok: false,
      reason: `剩余预算只够约 ${maxTokens} 个输出 token（至少需要 ${MIN_OUTPUT_TOKENS}）`,
      neededUsd: inputUsd + minOutputUsd,
      remainingUsd: remaining,
    };
  }

  return {
    ok: true,
    maxTokens,
    worstCaseUsd: inputUsd + (maxTokens / 1_000_000) * outputPrice,
  };
}
