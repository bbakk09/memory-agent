import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

test("chat --script generates, edits at zero cost, and saves", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "agent-chat-"));
  try {
    const result = spawnSync(
      process.execPath,
      [join(repoRoot, "src", "index.ts"), "chat", "--script", join(repoRoot, "demo", "chat-session.txt")],
      {
        cwd: repoRoot,
        encoding: "utf8",
        timeout: 120_000,
        env: { ...process.env, AGENT_DATA_DIR: dataDir, DEEPSEEK_API_KEY: "" },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout;

    // generation wrote every tier, including the new episodic one
    assert.match(out, /Episodic \+1/);
    // the edit ran without a model call
    assert.match(out, /本地编辑: 未调用模型/);
    // and it actually changed the diagram
    assert.match(out, /start\(\["开始注册"\]\)/);
    assert.match(out, /已保存/);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("an edit before any diagram exists fails with a helpful error", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "agent-chat-empty-"));
  try {
    const result = spawnSync(
      process.execPath,
      [join(repoRoot, "src", "index.ts"), "chat", "--script", "-"],
      {
        cwd: repoRoot,
        encoding: "utf8",
        input: "/rename start 新标签\n/quit\n",
        timeout: 60_000,
        env: { ...process.env, AGENT_DATA_DIR: dataDir, DEEPSEEK_API_KEY: "" },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout + result.stderr, /还没有流程图/);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
