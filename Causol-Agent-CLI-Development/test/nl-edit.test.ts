import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  chatTurn,
  looksLikeEditInstruction,
  type ChatSession,
} from "../src/application/chat.ts";
import { openMemory } from "../src/application/storage/open-memory.ts";
import { resolvePaths } from "../src/application/storage/paths.ts";
import { parseEditOp, EditOpParseError } from "../src/core/diagram/edit.ts";
import type { AgentEvent } from "../src/core/events.ts";
import type { ModelProvider } from "../src/core/llm/provider.ts";
import type { FlowSpec } from "../src/core/types.ts";

const spec: FlowSpec = {
  version: 1,
  kind: "flowchart",
  title: "注册流程",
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

test("parseEditOp accepts wrapped and bare op JSON", () => {
  const wrapped = parseEditOp('好的：{"op":{"kind":"rename","nodeId":"email","label":"短信验证"}}');
  assert.deepEqual(wrapped, { kind: "rename", nodeId: "email", label: "短信验证" });

  const bare = parseEditOp('{"kind":"shape","nodeId":"email","shape":"diamond"}');
  assert.deepEqual(bare, { kind: "shape", nodeId: "email", shape: "diamond" });

  const add = parseEditOp('{"op":{"kind":"add","id":"sms","label":"短信验证","after":"email"}}');
  assert.deepEqual(add, { kind: "add", id: "sms", label: "短信验证", after: "email" });
});

test("parseEditOp rejects malformed payloads", () => {
  assert.throws(() => parseEditOp("没有 JSON"), EditOpParseError);
  assert.throws(() => parseEditOp('{"op":null}'), EditOpParseError);
  assert.throws(() => parseEditOp('{"op":{"kind":"rename","nodeId":"email"}}'), EditOpParseError);
  assert.throws(
    () => parseEditOp('{"op":{"kind":"shape","nodeId":"email","shape":"hexagon"}}'),
    EditOpParseError,
  );
  assert.throws(() => parseEditOp('{"op":{"kind":"explode"}}'), EditOpParseError);
});

test("looksLikeEditInstruction separates edits from generation requests", () => {
  assert.equal(looksLikeEditInstruction("把邮箱验证改成短信验证"), true);
  assert.equal(looksLikeEditInstruction("删除节点 email"), true);
  assert.equal(looksLikeEditInstruction("连接 start 到 end"), true);
  assert.equal(looksLikeEditInstruction("帮我画一个用户注册流程，包含邮箱验证"), false);
  assert.equal(looksLikeEditInstruction("生成一张新图"), false);
  assert.equal(looksLikeEditInstruction(""), false);
});

test("a natural-language edit asks the model for an op, then edits the stored diagram", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "agent-nledit-"));
  const previous = process.env["AGENT_DATA_DIR"];
  process.env["AGENT_DATA_DIR"] = dataDir;

  try {
    const paths = resolvePaths();
    const store = openMemory("s_test", paths);
    await store.recordEpisode({
      requirements: "用户注册，需要邮箱验证",
      spec,
      mermaid: 'flowchart TD\n  start(["开始"])\n  email["邮箱验证"]\n  end_(["结束"])\n',
      sessionId: "s_test",
      diagramId: "d_nl1",
    });
    store.close();

    const captured: { system?: string; user?: string } = {};
    const fake: ModelProvider = {
      id: "mock",
      live: false,
      async complete(request) {
        captured.system = request.messages.find((m) => m.role === "system")?.content;
        captured.user = request.messages.find((m) => m.role === "user")?.content;
        return {
          content: JSON.stringify({ op: { kind: "rename", nodeId: "email", label: "短信验证" } }),
          model: "mock-rule",
          usage: { inputTokens: 20, outputTokens: 10 },
        };
      },
    };

    const session: ChatSession = {
      sessionId: "s_test",
      currentDiagramId: "d_nl1",
      currentTitle: spec.title,
      currentMermaid: "",
      edits: 0,
    };

    const events: AgentEvent[] = [];
    for await (const event of chatTurn(
      session,
      { kind: "nl-edit", instruction: "把邮箱验证改成短信验证" },
      { provider: "mock", providerInstance: fake },
    )) {
      events.push(event);
    }

    assert.match(captured.system ?? "", /\[EDIT_OP_JSON\]/);
    assert.match(captured.user ?? "", /邮箱验证/);
    assert.ok(events.some((event) => event.type === "cost-tick"));
    assert.ok(events.some((event) => event.type === "final"));
    assert.equal(events.some((event) => event.type === "error"), false);
    assert.match(session.currentMermaid ?? "", /短信验证/);
    assert.equal(session.edits, 1);

    const check = openMemory("s_test", paths);
    const record = await check.loadDiagram("d_nl1");
    check.close();
    assert.equal(record?.revision, 2);
    assert.equal(record?.spec.nodes.find((node) => node.id === "email")?.label, "短信验证");
  } finally {
    if (previous === undefined) delete process.env["AGENT_DATA_DIR"];
    else process.env["AGENT_DATA_DIR"] = previous;
    await rm(dataDir, { recursive: true, force: true });
  }
});
