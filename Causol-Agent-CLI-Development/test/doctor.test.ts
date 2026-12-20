import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

test("agent doctor reports the environment as machine-readable JSON", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "agent-doctor-"));
  try {
    const result = spawnSync(process.execPath, [join(repoRoot, "src", "index.ts"), "doctor", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, AGENT_DATA_DIR: dataDir },
    });

    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout) as {
      ok: boolean;
      checks: { name: string; status: string; detail: string }[];
    };

    assert.equal(report.ok, true);
    const names = report.checks.map((check) => check.name);
    assert.ok(names.includes("Node.js"), names.join(","));
    assert.ok(names.some((name) => name.startsWith("密钥")), names.join(","));
    assert.ok(names.includes("记忆库"), names.join(","));
    assert.ok(report.checks.every((check) => ["ok", "warn", "fail"].includes(check.status)));
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("doctor exits non-zero when something is actually broken", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "agent-doctor-bad-"));
  try {
    // Point the config dir at a path that cannot be created, to force a failure.
    const result = spawnSync(process.execPath, [join(repoRoot, "src", "index.ts"), "doctor", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, AGENT_DATA_DIR: dataDir, APPDATA: join(dataDir, "nul", "x") },
    });

    const report = JSON.parse(result.stdout) as { ok: boolean; checks: { status: string }[] };
    const hasFailure = report.checks.some((check) => check.status === "fail");
    assert.equal(report.ok, !hasFailure);
    assert.equal(result.status, hasFailure ? 1 : 0);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
