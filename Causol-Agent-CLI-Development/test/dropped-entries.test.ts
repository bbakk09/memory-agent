import assert from "node:assert/strict";
import { test } from "node:test";

import { CostMeter } from "../src/core/cost/meter.ts";
import type { RouterConfig } from "../src/core/cost/router.ts";
import { normalizeSpec } from "../src/core/diagram/spec.ts";
import type { AgentEvent } from "../src/core/events.ts";
import type { ModelProvider } from "../src/core/llm/provider.ts";
import { generateDiagram } from "../src/core/orchestrator/generate.ts";

test("normalizeSpec reports dropped malformed nodes and edges", () => {
  let dropped = { nodes: 0, edges: 0 };
  normalizeSpec(
    {
      kind: "flowchart",
      title: "t",
      nodes: [{ id: "a", label: "A" }, { id: "b" }, "not-an-object"],
      edges: [
        { from: "a", to: "b" },
        { from: "a" },
        { from: "a", to: "b", label: "ok" },
      ],
    },
    {
      onDropped: (count) => {
        dropped = count;
      },
    },
  );
  assert.deepEqual(dropped, { nodes: 2, edges: 1 });
});

test("dropped entries surface as a lint so the repair round can fix them", async () => {
  const router: RouterConfig = {
    routes: {
      1: { provider: "fake", model: "mock-rule" },
      2: { provider: "fake", model: "mock-rule" },
      3: { provider: "fake", model: "mock-rule" },
    },
    estimate: () => 0,
  };
  const provider: ModelProvider = {
    id: "fake",
    live: false,
    async complete() {
      return {
        content: JSON.stringify({
          kind: "flowchart",
          title: "支付",
          nodes: [
            { id: "start", label: "开始", shape: "stadium" },
            { id: "pay", label: "提交支付" },
            { id: "end", label: "结束", shape: "stadium" },
            { id: "broken" },
          ],
          edges: [
            { from: "start", to: "pay" },
            { from: "pay", to: "end" },
            { from: "pay" },
          ],
        }),
        model: "mock-rule",
        usage: { inputTokens: 1, outputTokens: 1 },
      };
    },
  };

  const events: AgentEvent[] = [];
  for await (const event of generateDiagram({
    requirements: "用户提交支付",
    provider,
    router,
    meter: new CostMeter({ source: "mock" }),
    sessionId: "s_drop",
    maxRounds: 1,
  })) {
    events.push(event);
  }

  const validation = events.find(
    (event): event is Extract<AgentEvent, { type: "validation" }> => event.type === "validation",
  );
  assert.ok(validation !== undefined);
  assert.ok(
    validation.lintIssues.some((issue) => issue.code === "L_DROPPED_ENTRIES"),
    JSON.stringify(validation.lintIssues),
  );
  assert.match(
    validation.lintIssues.find((issue) => issue.code === "L_DROPPED_ENTRIES")?.message ?? "",
    /1 个无效节点.*1 条无效边/,
  );
});
