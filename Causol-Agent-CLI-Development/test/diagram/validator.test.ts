import assert from "node:assert/strict";
import { test } from "node:test";

import { validateSpec } from "../../src/core/diagram/validator.ts";
import type { FlowSpec } from "../../src/core/types.ts";

function spec(partial: Partial<FlowSpec>): FlowSpec {
  return {
    version: 1,
    kind: "flowchart",
    title: "t",
    nodes: [],
    edges: [],
    ...partial,
  };
}

test("a clean linear flow passes with no issues", () => {
  const report = validateSpec(
    spec({
      nodes: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
      ],
      edges: [{ from: "a", to: "b" }],
    }),
  );

  assert.equal(report.syntaxOk, true);
  assert.deepEqual(report.lintIssues, []);
  assert.equal(report.round, 1);
});

test("empty spec is a syntax error", () => {
  const report = validateSpec(spec({}));
  assert.equal(report.syntaxOk, false);
  assert.equal(report.round, 1);
  assert.ok(report.lintIssues.every((i) => i.severity === "warn"));
});

test("duplicate node ids are syntax errors", () => {
  const report = validateSpec(
    spec({
      nodes: [
        { id: "a", label: "A" },
        { id: "a", label: "A again" },
      ],
    }),
  );
  assert.equal(report.syntaxOk, false);
});

test("edges pointing at unknown nodes are syntax errors (dangling edges)", () => {
  const report = validateSpec(
    spec({
      nodes: [{ id: "a", label: "A" }],
      edges: [{ from: "a", to: "ghost" }],
    }),
  );
  assert.equal(report.syntaxOk, false);
});

test("an isolated node is a lint, not a syntax error", () => {
  const report = validateSpec(
    spec({
      nodes: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
        { id: "orphan", label: "没人指向我" },
      ],
      edges: [{ from: "a", to: "b" }],
    }),
  );

  assert.equal(report.syntaxOk, true);
  const codes = report.lintIssues.map((i) => i.code).sort();
  assert.deepEqual(codes, ["L_ISOLATED_NODE", "L_MULTI_START"]);
  const isolated = report.lintIssues.find((i) => i.code === "L_ISOLATED_NODE");
  assert.equal(isolated?.target, "orphan");
});

test("unreachable nodes and self loops are reported", () => {
  const report = validateSpec(
    spec({
      nodes: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
        { id: "c", label: "C" },
      ],
      edges: [
        { from: "a", to: "b" },
        { from: "c", to: "c" },
      ],
    }),
  );

  const codes = report.lintIssues.map((i) => i.code).sort();
  assert.ok(codes.includes("L_SELF_LOOP"), codes.join(","));
  assert.ok(codes.includes("L_UNREACHABLE"), codes.join(","));
});

test("round is echoed for repair accounting", () => {
  const report = validateSpec(spec({ nodes: [{ id: "a", label: "A" }], edges: [] }), { round: 3 });
  assert.equal(report.round, 3);
});

test("a decision node needs at least two outgoing edges", () => {
  const report = validateSpec(
    spec({
      nodes: [
        { id: "start", label: "开始", shape: "stadium" },
        { id: "d", label: "支付成功？", shape: "diamond" },
        { id: "end", label: "结束", shape: "stadium" },
      ],
      edges: [
        { from: "start", to: "d" },
        { from: "d", to: "end", label: "是" },
      ],
    }),
  );
  assert.ok(report.lintIssues.some((issue) => issue.code === "L_DECISION_BRANCHES"), JSON.stringify(report.lintIssues));
});

test("decision edges without a branch label are flagged", () => {
  const report = validateSpec(
    spec({
      nodes: [
        { id: "start", label: "开始", shape: "stadium" },
        { id: "d", label: "支付成功？", shape: "diamond" },
        { id: "ok", label: "成功" },
        { id: "fail", label: "失败" },
      ],
      edges: [
        { from: "start", to: "d" },
        { from: "d", to: "ok" },
        { from: "d", to: "fail" },
      ],
    }),
  );
  assert.ok(report.lintIssues.some((issue) => issue.code === "L_BRANCH_LABEL"), JSON.stringify(report.lintIssues));
});

test("a properly branched and labelled diamond produces no branch lint", () => {
  const report = validateSpec(
    spec({
      nodes: [
        { id: "start", label: "开始", shape: "stadium" },
        { id: "d", label: "支付成功？", shape: "diamond" },
        { id: "ok", label: "成功" },
        { id: "fail", label: "失败" },
      ],
      edges: [
        { from: "start", to: "d" },
        { from: "d", to: "ok", label: "是" },
        { from: "d", to: "fail", label: "否" },
      ],
    }),
  );
  assert.equal(report.syntaxOk, true);
  assert.equal(
    report.lintIssues.some((issue) => issue.code.startsWith("L_DECISION") || issue.code === "L_BRANCH_LABEL"),
    false,
    JSON.stringify(report.lintIssues),
  );
});
