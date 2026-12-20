import assert from "node:assert/strict";
import { test } from "node:test";

import { applyEdit, describeEdit, EditError } from "../src/core/diagram/edit.ts";
import type { FlowSpec } from "../src/core/types.ts";

const base: FlowSpec = {
  version: 1,
  kind: "flowchart",
  title: "注册",
  nodes: [
    { id: "start", label: "开始", shape: "stadium" },
    { id: "email", label: "邮箱验证" },
    { id: "end", label: "结束", shape: "stadium" },
  ],
  edges: [
    { from: "start", to: "email" },
    { from: "email", to: "end" },
  ],
};

test("rename changes only the label", () => {
  const next = applyEdit(base, { kind: "rename", nodeId: "email", label: "短信验证" });
  assert.equal(next.nodes.find((n) => n.id === "email")?.label, "短信验证");
  assert.equal(next.edges.length, base.edges.length);
});

test("edit returns a new spec and leaves the original untouched", () => {
  const next = applyEdit(base, { kind: "rename", nodeId: "email", label: "短信验证" });
  assert.notEqual(next, base);
  assert.equal(base.nodes.find((n) => n.id === "email")?.label, "邮箱验证");
  assert.notEqual(next.nodes[0], base.nodes[0]);
});

test("shape edits validate the node exists", () => {
  const next = applyEdit(base, { kind: "shape", nodeId: "email", shape: "diamond" });
  assert.equal(next.nodes.find((n) => n.id === "email")?.shape, "diamond");
  assert.throws(
    () => applyEdit(base, { kind: "shape", nodeId: "ghost", shape: "rect" }),
    (error: unknown) => error instanceof EditError && error.code === "E_NODE_NOT_FOUND",
  );
});

test("connect adds an edge and updates the label of an existing one", () => {
  const added = applyEdit(base, { kind: "connect", from: "start", to: "end", label: "跳过" });
  assert.equal(added.edges.length, 3);

  const relabeled = applyEdit(added, { kind: "connect", from: "start", to: "end", label: "直达" });
  assert.equal(relabeled.edges.length, 3);
  assert.equal(
    relabeled.edges.find((e) => e.from === "start" && e.to === "end")?.label,
    "直达",
  );
});

test("disconnect removes exactly one edge", () => {
  const next = applyEdit(base, { kind: "disconnect", from: "start", to: "email" });
  assert.equal(next.edges.length, 1);
  assert.throws(
    () => applyEdit(base, { kind: "disconnect", from: "start", to: "end" }),
    (error: unknown) => error instanceof EditError && error.code === "E_EDGE_NOT_FOUND",
  );
});

test("add inserts after a given node or appends", () => {
  const appended = applyEdit(base, { kind: "add", id: "sms", label: "短信验证" });
  assert.equal(appended.nodes.at(-1)?.id, "sms");

  const inserted = applyEdit(base, { kind: "add", id: "sms", label: "短信验证", after: "email" });
  assert.deepEqual(
    inserted.nodes.map((n) => n.id),
    ["start", "email", "sms", "end"],
  );

  assert.throws(
    () => applyEdit(base, { kind: "add", id: "email", label: "重复" }),
    (error: unknown) => error instanceof EditError && error.code === "E_DUPLICATE_ID",
  );
});

test("remove drops the node and its incident edges", () => {
  const next = applyEdit(base, { kind: "remove", nodeId: "email" });
  assert.equal(next.nodes.length, 2);
  assert.equal(next.edges.length, 0);
});

test("describeEdit is human readable for every op", () => {
  assert.match(describeEdit({ kind: "rename", nodeId: "a", label: "b" }), /a/);
  assert.match(describeEdit({ kind: "remove", nodeId: "a" }), /删除/);
});
