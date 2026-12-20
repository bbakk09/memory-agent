import assert from "node:assert/strict";
import { test } from "node:test";

import { CostMeter } from "../src/core/cost/meter.ts";
import type { RouterConfig } from "../src/core/cost/router.ts";
import type { AgentEvent } from "../src/core/events.ts";
import { MockProvider } from "../src/core/llm/mock.ts";
import { generateDiagram } from "../src/core/orchestrator/generate.ts";
import type { FlowSpec } from "../src/core/types.ts";

const broken: FlowSpec = {
  version: 1,
  kind: "flowchart",
  title: "broken",
  nodes: [
    { id: "start", label: "开始", shape: "stadium" },
    { id: "orphan", label: "孤立步骤" },
    { id: "end", label: "结束", shape: "stadium" },
  ],
  edges: [{ from: "start", to: "end" }],
};

const router: RouterConfig = {
  routes: {
    1: { provider: "mock", model: "mock-rule" },
    2: { provider: "mock", model: "mock-rule" },
    3: { provider: "mock", model: "mock-rule" },
  },
  estimate: () => 0,
};

async function run(maxRounds: number): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of generateDiagram({
    requirements: "测试孤立节点",
    provider: new MockProvider({ scripted: [broken] }),
    router,
    meter: new CostMeter({ source: "mock" }),
    sessionId: "s_test",
    maxRounds,
  })) {
    events.push(event);
  }
  return events;
}

test("a lint left unfixed on the last round is reported as willRepair=false", async () => {
  const events = await run(1);
  const validation = events.find(
    (event): event is Extract<AgentEvent, { type: "validation" }> => event.type === "validation",
  );

  assert.ok(validation !== undefined);
  assert.ok(validation.lintIssues.length > 0, "expected the isolated node lint");
  assert.equal(validation.willRepair, false);
  // the run still finishes with a diagram rather than failing outright
  assert.ok(events.some((event) => event.type === "final"));
});

test("a lint with repair budget left is reported as willRepair=true", async () => {
  const events = await run(2);
  const first = events.find(
    (event): event is Extract<AgentEvent, { type: "validation" }> => event.type === "validation",
  );
  assert.ok(first !== undefined);
  assert.equal(first.willRepair, true);
});

test("an empty diagram is an error, not a successful result", async () => {
  const empty: FlowSpec = { version: 1, kind: "flowchart", title: "空", nodes: [], edges: [] };
  const events: AgentEvent[] = [];
  for await (const event of generateDiagram({
    requirements: "你是什么模型",
    provider: new MockProvider({ scripted: [empty] }),
    router,
    meter: new CostMeter({ source: "mock" }),
    sessionId: "s_test",
    maxRounds: 1,
  })) {
    events.push(event);
  }

  const error = events.find(
    (event): event is Extract<AgentEvent, { type: "error" }> => event.type === "error",
  );
  assert.ok(error !== undefined, "expected an error event");
  assert.equal(error.code, "E_EMPTY_RESULT");
  assert.match(error.message, /不是流程图需求/);
  assert.equal(
    events.some((event) => event.type === "final"),
    false,
    "an empty diagram must not be reported as a finished result",
  );
});
