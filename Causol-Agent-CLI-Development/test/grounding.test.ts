import assert from "node:assert/strict";
import { test } from "node:test";

import { checkGrounding } from "../src/core/grounding/check.ts";
import type { FlowSpec } from "../src/core/types.ts";

const SOURCE = [
  "用户在收银台提交支付后，系统调用支付网关。",
  "如果网关返回失败，则判断失败原因是否为网络超时。",
  "如果是网络超时，则最多重试 3 次，每次间隔 3 秒。",
  "备注：单笔支付超时阈值为 3 秒；重试次数上限为 3 次。",
].join("\n");

function specWithLabels(labels: string[]): FlowSpec {
  return {
    version: 1,
    kind: "flowchart",
    title: "t",
    nodes: [
      { id: "start", label: "开始", shape: "stadium" },
      ...labels.map((label, index) => ({ id: `n${index}`, label })),
      { id: "end", label: "结束", shape: "stadium" },
    ],
    edges: [],
  };
}

test("structural start/end nodes are not counted as claims", () => {
  const report = checkGrounding(specWithLabels([]), SOURCE);
  assert.equal(report.claims.length, 0);
  assert.equal(report.rate, 1);
  assert.equal(report.passed, true);
});

test("verbatim labels are supported and carry evidence", () => {
  const report = checkGrounding(specWithLabels(["系统调用支付网关"]), SOURCE);
  assert.equal(report.supportedCount, 1);
  assert.ok(report.claims[0]?.evidence?.includes("支付网关"));
});

test("paraphrases with high character coverage are supported", () => {
  const report = checkGrounding(specWithLabels(["重试次数已达3次？", "等待3秒后重试"]), SOURCE);
  assert.deepEqual(
    report.unsupportedClaims.map((claim) => claim.text),
    [],
    "真实需求里的改写不应被判为幻觉",
  );
});

test("fabricated steps are flagged with a reason", () => {
  const report = checkGrounding(specWithLabels(["失败后触发短信告警", "调用风控评分模型"]), SOURCE);
  assert.equal(report.supportedCount, 0);
  assert.equal(report.unsupportedCount, 2);
  assert.equal(report.passed, false);
  assert.match(report.unsupportedClaims[0]?.reason ?? "", /无对应描述/);
});

test("pass/fail honours the threshold", () => {
  const labels = ["系统调用支付网关", "失败后触发短信告警"];
  const tolerant = checkGrounding(specWithLabels(labels), SOURCE, { threshold: 0.5 });
  const strict = checkGrounding(specWithLabels(labels), SOURCE, { threshold: 0.9 });

  assert.equal(tolerant.rate, 0.5);
  assert.equal(tolerant.passed, true);
  assert.equal(strict.passed, false);
});
