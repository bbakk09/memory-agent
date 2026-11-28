import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { openSessionLog, redactSecrets } from "../src/application/storage/session-log.ts";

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
