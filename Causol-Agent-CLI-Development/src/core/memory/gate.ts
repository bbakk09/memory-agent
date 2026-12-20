/**
 * Memory gating: is retrieval worth its tokens at all?
 *
 * This is the cheapest possible classifier — string heuristics, no model call.
 * That is intentional: the whole economic argument for smart memory collapses if
 * deciding *whether* to remember costs as much as remembering. A learned
 * classifier can replace this function later without touching anything else.
 */
import type { MemoryTier } from "../types.ts";

export interface GateInput {
  requirements: string;
  /** True when the current REPL session already has working memory. */
  hasWorking?: boolean;
}

export interface GateDecision {
  shouldQuery: boolean;
  reason?: string;
  tiers: MemoryTier[];
}

const SMALL_TALK = /^(你好|您好|hi|hello|hey|谢谢|多谢|ok|okay|嗯+|收到|测试|test)[\s!！。.?？]*$/i;

export function gateMemory(input: GateInput): GateDecision {
  const text = input.requirements.trim();

  if (text.length === 0) {
    return { shouldQuery: false, reason: "输入为空", tiers: [] };
  }
  if (SMALL_TALK.test(text)) {
    return { shouldQuery: false, reason: "闲聊输入，检索无收益", tiers: [] };
  }
  if (text.length < 8) {
    return { shouldQuery: false, reason: "输入过短，检索无收益", tiers: [] };
  }

  const tiers: MemoryTier[] = [];
  if (input.hasWorking === true) tiers.push("working");
  // Plans first: a reusable plan is worth far more than a single fact.
  tiers.push("procedural", "semantic");

  return { shouldQuery: true, tiers };
}
