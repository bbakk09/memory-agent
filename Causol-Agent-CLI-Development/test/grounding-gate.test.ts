import assert from "node:assert/strict";
import { test } from "node:test";

import { CostMeter } from "../src/core/cost/meter.ts";
import type { RouterConfig } from "../src/core/cost/router.ts";
import type { AgentEvent } from "../src/core/events.ts";
import type { ModelProvider } from "../src/core/llm/provider.ts";
import { generateDiagram } from "../src/core/orchestrator/generate.ts";
import type { FlowSpec } from "../src/core/types.ts";

const router: RouterConfig = {
  routes: {
    1: { provider: "fake", model: "mock-rule" },
    2: { provider: "fake", model: "mock-rule" },
    3: { provider: "fake", model: "mock-rule" },
  },
  estimate: () => 0,
};

const hallucinated: FlowSpec = {
  version: 1,
  kind: "flowchart",
  title: "支付",
  nodes: [
    { id: "start", label: "开始", shape: "stadium" },
    { id: "sms", label: "失败后触发短信告警" },
    { id: "end", label: "结束", shape: "stadium" },
  ],
  edges: [
    { from: "start", to: "sms" },
    { from: "sms", to: "end" },
  ],
};

function fakeProvider(): ModelProvider {
  return {
    id: "fake",
    live: false,
    async complete() {
      return {
        content: JSON.stringify(hallucinated),
        model: "mock-rule",
        usage: { inputTokens: 10, outputTokens: 10 },
      };
    },
  };
}

async function run(groundingGate: boolean): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of generateDiagram({
    requirements: "用户提交支付，系统调用支付网关。",
    provider: fakeProvider(),
    router,
    meter: new CostMeter({ source: "mock" }),
    sessionId: "s_gate",
    groundingGate,
  })) {
    events.push(event);
  }
  return events;
}

test("grounding failure is only reported by default", async () => {
  const events = await run(false);
  const grounding = events.find(
    (event): event is Extract<AgentEvent, { type: "grounding" }> => event.type === "grounding",
  );
  assert.ok(grounding !== undefined);
  assert.equal(grounding.report.passed, false);
  assert.ok(events.some((event) => event.type === "final"));
});

test("--grounding-gate turns the failed check into E_GROUNDING and stops output", async () => {
  const events = await run(true);
  const error = events.find(
    (event): event is Extract<AgentEvent, { type: "error" }> => event.type === "error",
  );
  assert.ok(error !== undefined);
  assert.equal(error.code, "E_GROUNDING");
  assert.match(error.message, /短信告警/);
  assert.equal(events.some((event) => event.type === "final"), false);
});
