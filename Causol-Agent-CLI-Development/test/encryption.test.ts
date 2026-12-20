import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { SqliteMemory } from "../src/application/storage/memory-store.ts";
import { decryptField, encryptField, isEncryptedField } from "../src/application/storage/field-crypto.ts";

const KEY = Buffer.alloc(32, 3);
const OTHER = Buffer.alloc(32, 9);

const SPEC = {
  version: 1 as const,
  kind: "flowchart" as const,
  title: "支付",
  nodes: [{ id: "a", label: "重试" }],
  edges: [],
};

test("field crypto round-trips and detects tampering", () => {
  const payload = encryptField("用户提交支付，重试 3 次", KEY);
  assert.ok(isEncryptedField(payload));
  assert.notEqual(payload, "用户提交支付，重试 3 次");
  assert.equal(decryptField(payload, KEY), "用户提交支付，重试 3 次");

  assert.throws(() => decryptField(payload, OTHER));
  const tampered = `${payload.slice(0, -6)}${payload.at(-6) === "A" ? "B" : "A"}${payload.slice(-5)}`;
  assert.throws(() => decryptField(tampered, KEY));
  assert.equal(decryptField("plain text", KEY), "plain text");
});

test("encrypted writes keep plaintext out of the database file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-enc-raw-"));
  const dbPath = join(dir, "memory.db");
  try {
    const store = SqliteMemory.open(dbPath, "s_test", { encryptionKey: KEY });
    await store.write({
      requirements: "支付超时阈值为 3 秒",
      spec: SPEC,
      mermaid: "flowchart TD\n  a[\"重试\"]\n",
      sessionId: "s_test",
    });

    const items = store.list("semantic");
    assert.equal(items.length, 1);
    assert.match(items[0]?.content ?? "", /超时/);

    const raw = new DatabaseSync(dbPath);
    const row = raw.prepare("SELECT content, meta FROM memories LIMIT 1").get() as {
      content: string;
      meta: string;
    };
    raw.close();
    store.close();

    assert.ok(isEncryptedField(row.content));
    assert.ok(isEncryptedField(row.meta));
    assert.doesNotMatch(row.content, /超时/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("reading encrypted rows without a key fails loudly", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-enc-key-"));
  const dbPath = join(dir, "memory.db");
  try {
    const writer = SqliteMemory.open(dbPath, "s_test", { encryptionKey: KEY });
    await writer.write({
      requirements: "支付超时阈值为 3 秒",
      spec: SPEC,
      mermaid: "x",
      sessionId: "s_test",
    });
    writer.close();

    const reader = SqliteMemory.open(dbPath, "s_test");
    assert.throws(() => reader.list("semantic"), /加密/);
    reader.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("encryptAll migrates existing plaintext rows and is idempotent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-enc-migrate-"));
  const dbPath = join(dir, "memory.db");
  try {
    const plain = SqliteMemory.open(dbPath, "s_test");
    await plain.write({
      requirements: "重试次数上限为 3 次",
      spec: SPEC,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
    });
    await plain.recordEpisode({
      requirements: "重试次数上限为 3 次",
      spec: SPEC,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
      diagramId: "d_plain1",
    });
    plain.close();

    const enc = SqliteMemory.open(dbPath, "s_test", { encryptionKey: KEY });
    const first = enc.encryptAll();
    assert.ok(first.memories >= 1);
    assert.ok(first.diagrams >= 1);
    const second = enc.encryptAll();
    assert.deepEqual(second, { memories: 0, diagrams: 0 });
    enc.setEncryptionEnabled(true);
    assert.equal(enc.encryptionEnabled(), true);

    const items = enc.list("semantic");
    assert.match(items[0]?.content ?? "", /重试/);
    const record = await enc.loadDiagram("d_plain1");
    assert.equal(record?.spec.title, "支付");
    enc.close();

    const raw = new DatabaseSync(dbPath);
    const row = raw.prepare("SELECT content FROM memories LIMIT 1").get() as { content: string };
    raw.close();
    assert.ok(isEncryptedField(row.content));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
