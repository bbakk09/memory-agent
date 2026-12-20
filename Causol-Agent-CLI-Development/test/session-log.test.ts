import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  openSessionLog,
  purgeSessions,
  redactSecrets,
} from "../src/application/storage/session-log.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

test("redactSecrets masks anything that looks like an API key", () => {
  const line = JSON.stringify({
    message: "bad key sk-abcdefghijklmnopqrstuvwxyz in output",
    other: "sk-1234567890abcdefgh",
  });
  const redacted = redactSecrets(line);
  assert.doesNotMatch(redacted, /sk-abcdefghijklmnopqrstuvwxyz/);
  assert.match(redacted, /sk-\*\*\*REDACTED\*\*\*/);
});

test("redactSecrets leaves ordinary text alone", () => {
  const line = '{"content":"流程图中没有密钥 sk-short 这种短串"}';
  assert.equal(redactSecrets(line), line);
});

test("session logs are written with secrets masked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-log-"));
  try {
    const log = await openSessionLog(dir, "s_test");
    await log.append({
      seq: 1,
      at: new Date().toISOString(),
      event: {
        type: "error",
        code: "E_PROVIDER",
        message: "auth failed with sk-abcdefghijklmnopqrstuvwxyz",
        recoverable: true,
      },
    });
    await log.close();

    const raw = await readFile(join(dir, "s_test.jsonl"), "utf8");
    assert.doesNotMatch(raw, /sk-abcdefghijklmnopqrstuvwxyz/);
    assert.match(raw, /REDACTED/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("purgeSessions deletes only old logs, and dry-run deletes nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-log-purge-"));
  try {
    const oldFile = join(dir, "s_old.jsonl");
    const newFile = join(dir, "s_new.jsonl");
    await writeFile(oldFile, "{}\n", "utf8");
    await writeFile(newFile, "{}\n", "utf8");
    const longAgo = new Date("2000-01-01T00:00:00Z");
    await utimes(oldFile, longAgo, longAgo);

    const cutoff = Date.parse("2001-01-01T00:00:00Z");
    assert.equal(await purgeSessions(dir, cutoff, true), 1);
    assert.deepEqual((await readdir(dir)).sort(), ["s_new.jsonl", "s_old.jsonl"]);

    assert.equal(await purgeSessions(dir, cutoff), 1);
    assert.deepEqual(await readdir(dir), ["s_new.jsonl"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CAUSOL_NO_SESSION_LOG=1 keeps the session log off disk", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "agent-nolog-"));
  try {
    const result = spawnSync(
      process.execPath,
      [
        join(repoRoot, "src", "index.ts"),
        "diagram",
        "generate",
        "--from",
        "用户提交支付",
        "--provider",
        "mock",
        "--no-render",
      ],
      {
        cwd: repoRoot,
        encoding: "utf8",
        timeout: 60_000,
        env: {
          ...process.env,
          AGENT_DATA_DIR: dataDir,
          CAUSOL_NO_SESSION_LOG: "1",
          DEEPSEEK_API_KEY: "",
        },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    let entries: string[] = [];
    try {
      entries = await readdir(join(dataDir, "sessions"));
    } catch {
      entries = [];
    }
    assert.deepEqual(entries, []);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
