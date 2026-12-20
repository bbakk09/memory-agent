import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

test("causol --version prints the package version", () => {
  const result = spawnSync(process.execPath, [join(repoRoot, "src", "index.ts"), "--version"], {
    cwd: repoRoot,
    encoding: "utf8",
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test("causol with no arguments prints banner and usage and exits 0", () => {
  const result = spawnSync(process.execPath, [join(repoRoot, "src", "index.ts")], {
    cwd: repoRoot,
    encoding: "utf8",
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Usage: causol/);
});
