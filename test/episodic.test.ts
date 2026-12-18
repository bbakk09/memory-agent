import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { MEMORY_SCHEMA_VERSION, SqliteMemory } from "../src/application/storage/memory-store.ts";
import type { FlowSpec } from "../src/core/types.ts";

const spec: FlowSpec = {
  version: 1,
  kind: "flowchart",
  title: "注册流程",
  nodes: [
    { id: "start", label: "开始", shape: "stadium" },
    { id: "email", label: "邮箱验证" },
  ],
  edges: [{ from: "start", to: "email" }],
  meta: { source: "test.md" },
};

async function withStore(
  fn: (store: SqliteMemory, dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "agent-mem-"));
  const store = SqliteMemory.open(join(dir, "memory.db"), "s_test");
  try {
    await fn(store, dir);
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("recordEpisode stores the diagram and an episodic memory row", async () => {
  await withStore(async (store) => {
    const { diagramId, episodeId } = await store.recordEpisode({
      requirements: "用户注册，需要邮箱验证",
      spec,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
      diagramId: "d_test1",
    });

    assert.equal(diagramId, "d_test1");
    assert.ok(episodeId.startsWith("m_"));

    const record = await store.loadDiagram("d_test1");
    assert.ok(record !== null);
    assert.equal(record.spec.title, "注册流程");
    assert.equal(record.revision, 1);
    assert.equal(record.requirements, "用户注册，需要邮箱验证");

    const episodes = store.list("episodic");
    assert.equal(episodes.length, 1);
    assert.equal(episodes[0]?.meta?.["diagramId"], "d_test1");
  });
});

test("saveDiagram bumps the revision and keeps the old id", async () => {
  await withStore(async (store) => {
    await store.recordEpisode({
      requirements: "用户注册",
      spec,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
      diagramId: "d_test2",
    });

    const edited: FlowSpec = {
      ...spec,
      nodes: spec.nodes.map((node) =>
        node.id === "email" ? { ...node, label: "短信验证" } : node,
      ),
    };
    await store.saveDiagram({ diagramId: "d_test2", spec: edited, mermaid: "flowchart TD\n%% v2\n" });

    const record = await store.loadDiagram("d_test2");
    assert.equal(record?.revision, 2);
    assert.equal(record?.spec.nodes.find((n) => n.id === "email")?.label, "短信验证");
    assert.match(record?.mermaid ?? "", /v2/);
  });
});

test("unknown diagram ids return null instead of throwing", async () => {
  await withStore(async (store) => {
    assert.equal(await store.loadDiagram("d_nope"), null);
  });
});

test("a v1 database is upgraded in place and keeps working", async () => {
  const dir = await mkdtemp(join(tmpdir(), "agent-mem-migrate-"));
  const dbPath = join(dir, "memory.db");
  try {
    const legacy = new DatabaseSync(dbPath);
    legacy.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
    legacy.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', '1')").run();
    legacy.close();

    const store = SqliteMemory.open(dbPath, "s_test");
    try {
      await store.recordEpisode({
        requirements: "迁移测试",
        spec,
        mermaid: "flowchart TD\n",
        sessionId: "s_test",
        diagramId: "d_migrated",
      });
      assert.ok(await store.loadDiagram("d_migrated"));
    } finally {
      store.close();
    }

    const check = new DatabaseSync(dbPath);
    const row = check.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as {
      value: string;
    };
    check.close();
    assert.equal(row.value, String(MEMORY_SCHEMA_VERSION));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("regenerating an identical diagram does not bump the revision", async () => {
  await withStore(async (store) => {
    const first = await store.recordEpisode({
      requirements: "用户注册",
      spec,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
      diagramId: "d_same",
    });
    const second = await store.recordEpisode({
      requirements: "用户注册",
      spec,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
      diagramId: "d_same",
    });

    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(second.diagramId, "d_same");
    assert.equal((await store.loadDiagram("d_same"))?.revision, 1);
    // one episode, not two
    assert.equal(store.list("episodic").length, 1);
  });
});

test("the same mermaid from different requirements gets its own diagram id", async () => {
  await withStore(async (store) => {
    const first = await store.recordEpisode({
      requirements: "需求 A",
      spec,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
      diagramId: "d_shared",
    });
    const second = await store.recordEpisode({
      requirements: "需求 B",
      spec,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
      diagramId: "d_shared",
    });

    assert.notEqual(second.diagramId, first.diagramId);
    assert.equal(second.created, true);
    // the original diagram was not overwritten
    assert.equal((await store.loadDiagram(first.diagramId))?.requirements, "需求 A");
    assert.equal((await store.loadDiagram(second.diagramId))?.requirements, "需求 B");
  });
});

test("saveDiagram is a no-op when the spec is unchanged", async () => {
  await withStore(async (store) => {
    await store.recordEpisode({
      requirements: "用户注册",
      spec,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
      diagramId: "d_noop",
    });

    const result = await store.saveDiagram({
      diagramId: "d_noop",
      spec: { ...spec, nodes: spec.nodes.map((node) => ({ ...node })) },
      mermaid: "flowchart TD\n",
    });

    assert.equal(result.changed, false);
    assert.equal(result.revision, 1);
    assert.equal((await store.loadDiagram("d_noop"))?.revision, 1);
  });
});

test("purgeOlderThan removes only rows older than the cutoff", async () => {
  await withStore(async (store, dir) => {
    await store.write({
      requirements: "支付超时阈值为 3 秒",
      spec,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
    });
    await store.recordEpisode({
      requirements: "用户注册",
      spec,
      mermaid: "flowchart TD\n",
      sessionId: "s_test",
      diagramId: "d_old",
    });

    // Age the diagram, but keep the memory rows new.
    const raw = new DatabaseSync(join(dir, "memory.db"));
    raw
      .prepare("UPDATE diagrams SET created_at = '2000-01-01T00:00:00.000Z', updated_at = '2000-01-01T00:00:00.000Z' WHERE id = 'd_old'")
      .run();
    raw.close();

    const dry = store.purgeOlderThan("2001-01-01T00:00:00.000Z", true);
    assert.equal(dry.diagrams, 1);
    assert.equal(dry.memories, 0);
    assert.ok(await store.loadDiagram("d_old"), "dry run must not delete");

    const result = store.purgeOlderThan("2001-01-01T00:00:00.000Z");
    assert.equal(result.diagrams, 1);
    assert.equal(result.memories, 0);
    assert.equal(await store.loadDiagram("d_old"), null);
    assert.ok(store.list("semantic").length > 0, "new memory rows must survive");
  });
});
