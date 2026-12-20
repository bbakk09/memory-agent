import assert from "node:assert/strict";
import { test } from "node:test";

import { emitMermaid, escapeLabel, sanitizeId } from "../../src/core/diagram/emitter.ts";
import type { FlowSpec } from "../../src/core/types.ts";

const payment: FlowSpec = {
  version: 1,
  kind: "flowchart",
  title: "Payment retry",
  nodes: [
    { id: "start", label: "提交支付", shape: "stadium" },
    { id: "charge", label: "调用支付网关" },
    { id: "ok", label: "成功", shape: "diamond" },
    { id: "retry", label: "重试 (≤3 次)", shape: "diamond" },
  ],
  edges: [
    { from: "start", to: "charge" },
    { from: "charge", to: "ok" },
    { from: "ok", to: "retry", label: "失败" },
  ],
};

test("emits a deterministic flowchart with shapes", () => {
  const first = emitMermaid(payment).mermaid;
  const second = emitMermaid(payment).mermaid;

  assert.equal(first, second, "emission must be deterministic");
  assert.equal(
    first,
    [
      "flowchart TD",
      '  start(["提交支付"])',
      '  charge["调用支付网关"]',
      '  ok{"成功"}',
      '  retry{"重试 (≤3 次)"}',
      "  start --> charge",
      "  charge --> ok",
      "  ok -->|失败| retry",
      "",
    ].join("\n"),
  );
});

test("escapes quotes, hashes and newlines that would break Mermaid", () => {
  assert.equal(escapeLabel('say "hi"'), "say #quot;hi#quot;");
  assert.equal(escapeLabel("step #1"), "step #35;1");
  assert.equal(escapeLabel("line one\nline two"), "line one<br/>line two");
});

test("sanitizes ids and resolves collisions", () => {
  assert.equal(sanitizeId("支付 start"), "___start");
  assert.equal(sanitizeId("3rd"), "n3rd");
  assert.equal(sanitizeId(""), "node");
  assert.equal(sanitizeId("end"), "end_");

  const spec: FlowSpec = {
    version: 1,
    kind: "flowchart",
    title: "collide",
    nodes: [
      { id: "a-b", label: "one" },
      { id: "a b", label: "two" },
    ],
    edges: [{ from: "a-b", to: "a b" }],
  };
  const { mermaid, idMap } = emitMermaid(spec);

  assert.equal(idMap.get("a-b"), "a_b");
  assert.equal(idMap.get("a b"), "a_b_2");
  assert.match(mermaid, /a_b --> a_b_2/);
});

test("emits sequence and state diagrams with the right header", () => {
  const seq: FlowSpec = {
    version: 1,
    kind: "sequence",
    title: "s",
    nodes: [
      { id: "u", label: "用户" },
      { id: "s", label: "服务" },
    ],
    edges: [{ from: "u", to: "s", label: "请求" }],
  };
  const seqOut = emitMermaid(seq).mermaid;
  assert.match(seqOut, /^sequenceDiagram/);
  assert.match(seqOut, /participant u as 用户/);
  assert.match(seqOut, /u->>s: 请求/);

  const state: FlowSpec = { ...seq, kind: "state" };
  const stateOut = emitMermaid(state).mermaid;
  assert.match(stateOut, /^stateDiagram-v2/);
  assert.match(stateOut, /state "用户" as u/);
  assert.match(stateOut, /u --> s: 请求/);
});

test("skips edges that reference missing nodes instead of emitting garbage", () => {
  const spec: FlowSpec = {
    version: 1,
    kind: "flowchart",
    title: "dangling",
    nodes: [{ id: "a", label: "A" }],
    edges: [{ from: "a", to: "ghost" }],
  };
  const { mermaid } = emitMermaid(spec);
  assert.doesNotMatch(mermaid, /ghost/);
});
