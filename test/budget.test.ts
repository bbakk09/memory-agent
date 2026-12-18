import assert from "node:assert/strict";
import { test } from "node:test";

import { CostMeter } from "../src/core/cost/meter.ts";
import { DEFAULT_MAX_OUTPUT_TOKENS, planCall } from "../src/core/cost/budget.ts";
import type { RouterConfig } from "../src/core/cost/router.ts";
import type { AgentEvent } from "../src/core/events.ts";
import type { ModelProvider } from "../src/core/llm/provider.ts";
import { generateDiagram } from "../src/core/orchestrator/generate.ts";
import type { FlowSpec } from "../src/core/types.ts";

const spec: FlowSpec = {
  version: 1,
  kind: "flowchart",
  title: "下单",
  nodes: [
    { id: "start", label: "开始", shape: "stadium" },
    { id: "pay", label: "提交订单" },
    { id: "end", label: "结束", shape: "stadium" },
  ],
  edges: [
    { from: "start", to: "pay" },
    { from: "pay", to: "end" },
  ],
};

test("without a budget the default output cap is used", () => {
  const plan = planCall({ model: "deepseek-flash", inputTokens: 1000 });
  assert.equal(plan.ok, true);
  if (plan.ok) assert.equal(plan.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS);
});

test("a budget shrinks max_tokens so the worst case fits", () => {
  // deepseek-v4-pro: $0.55/M in, $2.19/M out
  const plan = planCall({
    model: "deepseek-v4-pro",
    inputTokens: 1000,
    remainingBudgetUsd: 0.002,
  });
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.ok(plan.maxTokens < DEFAULT_MAX_OUTPUT_TOKENS);
  assert.ok(plan.worstCaseUsd <= 0.002 + 1e-9, `worst case ${plan.worstCaseUsd}`);
  assert.ok(plan.maxTokens >= 256);
});

test("a budget that cannot cover the minimum output is refused", () => {
  const plan = planCall({
    model: "deepseek-v4-pro",
    inputTokens: 5_000,
    remainingBudgetUsd: 0.0001,
  });
  assert.equal(plan.ok, false);
  if (!plan.ok) {
    assert.match(plan.reason, /输入预估|剩余预算/);
    assert.ok(plan.neededUsd > plan.remainingUsd);
  }
});

test("zero-priced models keep the full cap even with a budget", () => {
  const plan = planCall({ model: "mock-rule", inputTokens: 10_000, remainingBudgetUsd: 0.001 });
  assert.equal(plan.ok, true);
  if (plan.ok) assert.equal(plan.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS);
});

const router: RouterConfig = {
  routes: {
    1: { provider: "fake", model: "deepseek-flash" },
    2: { provider: "fake", model: "deepseek-flash" },
    3: { provider: "fake", model: "deepseek-flash" },
  },
  estimate: () => 0,
};

function fakeProvider(capture: { called: number; maxTokens?: number }): ModelProvider {
  return {
    id: "fake",
    live: true,
    async complete(request) {
      capture.called += 1;
      capture.maxTokens = request.maxTokens;
      return {
        content: JSON.stringify(spec),
        model: "deepseek-flash",
        usage: { inputTokens: 10, outputTokens: 10 },
      };
    },
  };
}

async function run(provider: ModelProvider, budgetUsd?: number): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of generateDiagram({
    requirements: "用户提交订单，然后支付",
    provider,
    router,
    meter: new CostMeter({ source: "live", ...(budgetUsd === undefined ? {} : { budgetUsd }) }),
    sessionId: "s_budget",
  })) {
    events.push(event);
  }
  return events;
}

test("an unaffordable request is refused before the provider is called", async () => {
  const capture = { called: 0 };
  const events = await run(fakeProvider(capture), 0.0000001);

  const error = events.find(
    (event): event is Extract<AgentEvent, { type: "error" }> => event.type === "error",
  );
  assert.ok(error !== undefined, "expected an error event");
  assert.equal(error.code, "E_BUDGET");
  assert.equal(capture.called, 0, "no model call may be made when the budget cannot cover it");
  assert.equal(events.some((event) => event.type === "final"), false);
});

test("the output cap is forwarded to the provider", async () => {
  const capture: { called: number; maxTokens?: number } = { called: 0 };
  await run(fakeProvider(capture), 0.05);
  assert.equal(capture.called, 1);
  assert.equal(capture.maxTokens, DEFAULT_MAX_OUTPUT_TOKENS);
});
