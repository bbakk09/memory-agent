import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

test("diagram generate --from - reads the requirements from stdin", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "agent-stdin-"));
  try {
    const requirements = ["用户提交订单。", "如果库存不足则提示售罄。", "否则锁定库存并创建订单。"].join("\n");

    const result = spawnSync(
      process.execPath,
      [join(repoRoot, "src", "index.ts"), "diagram", "generate", "--from", "-", "--provider", "mock", "--json", "--no-render"],
      {
        cwd: repoRoot,
        encoding: "utf8",
        input: requirements,
        timeout: 60_000,
        env: { ...process.env, AGENT_DATA_DIR: dataDir, DEEPSEEK_API_KEY: "" },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout) as {
      diagram: { mermaid: string };
      costSummary: { source: string };
    };
    assert.match(payload.diagram.mermaid, /^flowchart TD/);
    assert.ok(payload.diagram.mermaid.length > 40, "expected a real diagram, not an empty one");
    assert.equal(payload.costSummary.source, "mock");
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
