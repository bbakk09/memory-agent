import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { SqliteMemory } from "../src/application/storage/memory-store.ts";
import type { EmbeddingClient } from "../src/core/llm/embeddings.ts";
import type { FlowSpec } from "../src/core/types.ts";

/**
 * A deterministic fake embedder: both "超时" and "等了很久" map to the same
 * direction, so semantic recall is exercised without a real model.
 */
const semanticEmbedder: EmbeddingClient = {
  id: "fake",
  model: "fake-semantic-3d",
  async embed(texts) {
    return texts.map((text) => [
      /超时|等了很久|慢|延迟/.test(text) ? 1 : 0,
      /退款|退回/.test(text) ? 1 : 0,
      /注册|登录/.test(text) ? 1 : 0,
    ]);
  },
};

const spec: FlowSpec = {
  version: 1,
  kind: "flowchart",
  title: "支付",
  nodes: [{ id: "a", label: "提交支付" }],
  edges: [],
};

async function withDb(
  fn: (dbPath: string, dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "agent-vec-"));
  try {
    await fn(join(dir, "memory.db"), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function writeTimeoutMemory(store: SqliteMemory): Promise<void> {
  await store.write({
    requirements: "单笔支付超时阈值为 3 秒",
    spec,
    mermaid: "flowchart TD\n",
    sessionId: "s_test",
  });
}

test("vector retrieval finds a paraphrase that lexical matching misses", async () => {
  await withDb(async (dbPath) => {
    const writer = SqliteMemory.open(dbPath, "s_test", { embedder: semanticEmbedder });
    await writeTimeoutMemory(writer);
    writer.close();

    // Reading the same database without an embedding client: lexical only.
    const lexical = SqliteMemory.open(dbPath, "s_test");
    const before = await lexical.query("用户等了很久", ["semantic"]);
    lexical.close();
    assert.equal(before[0]?.items.length, 0, "lexical matching should miss the paraphrase");

    const vector = SqliteMemory.open(dbPath, "s_test", { embedder: semanticEmbedder });
    const after = await vector.query("用户等了很久", ["semantic"]);
    vector.close();

    assert.equal(after[0]?.items.length, 1);
    assert.match(after[0]?.items[0]?.content ?? "", /超时/);
    assert.ok((after[0]?.items[0]?.score ?? 0) > 0.5);
  });
});

test("reindexEmbeddings backfills rows written before a vector backend existed", async () => {
  await withDb(async (dbPath) => {
    const plain = SqliteMemory.open(dbPath, "s_test");
    await writeTimeoutMemory(plain);
    plain.close();

    const vector = SqliteMemory.open(dbPath, "s_test", { embedder: semanticEmbedder });
    const first = await vector.reindexEmbeddings();
    assert.equal(first.total, first.embedded + first.failed);
    assert.ok(first.embedded >= 1);
    assert.equal(first.failed, 0);

    const second = await vector.reindexEmbeddings();
    assert.equal(second.embedded, 0);
    assert.equal(second.skipped, second.total);

    const hits = await vector.query("用户等了很久", ["semantic"]);
    vector.close();
    assert.equal(hits[0]?.items.length, 1);
  });
});

test("reindexEmbeddings without a client fails with an actionable message", async () => {
  await withDb(async (dbPath) => {
    const plain = SqliteMemory.open(dbPath, "s_test");
    try {
      await assert.rejects(() => plain.reindexEmbeddings(), /未配置 embedding 客户端/);
    } finally {
      plain.close();
    }
  });
});
