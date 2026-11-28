/**
 * SQLite-backed memory (node:sqlite — built into Node 24, no native build).
 *
 * Storage lives here, in the application layer, while the *policy* (gating,
 * extraction, ranking) stays in core. That split is what lets the CLI be tested
 * with an in-memory fake and keeps `core` IO-free.
 *
 * Every memory row carries `schema_version` and a fingerprint, so a migration can
 * tell old rows apart instead of silently reinterpreting them. Diagrams live in
 * their own table because they are artifacts, not facts: episodic rows point at
 * them by id.
 */
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { estimateTokens } from "../../core/llm/provider.ts";
import { extractFacts } from "../../core/memory/extract.ts";
import { gateMemory } from "../../core/memory/gate.ts";
import type {
  MemoryGateDecision,
  MemoryPort,
  MemoryQueryResult,
  MemoryWriteResult,
} from "../../core/memory/port.ts";
import { rankItems } from "../../core/memory/rank.ts";
import type { DiagramRecord, FlowSpec, MemoryItem, MemoryTier } from "../../core/types.ts";

/** Bumped when the on-disk shape changes. v2 added the `diagrams` table. */
export const MEMORY_SCHEMA_VERSION = 2;

interface MemoryRow {
  id: string;
  tier: string;
  content: string;
  source: string | null;
  session_id: string | null;
  created_at: string;
  schema_version: number;
  meta: string | null;
}

interface DiagramRow {
  id: string;
  spec: string;
  mermaid: string;
  requirements: string;
  source: string | null;
  session_id: string;
  revision: number;
  created_at: string;
  updated_at: string;
}

function fingerprint(tier: MemoryTier, content: string, scope: string): string {
  return createHash("sha1").update(`${tier}\u0000${scope}\u0000${content}`).digest("hex");
}

export class SqliteMemory implements MemoryPort {
  private readonly db: DatabaseSync;
  private readonly sessionId: string;

  private constructor(db: DatabaseSync, sessionId: string) {
    this.db = db;
    this.sessionId = sessionId;
  }

  static open(dbPath: string, sessionId: string): SqliteMemory {
    mkdirSync(dirname(dbPath), { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
    db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL UNIQUE,
        tier TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT,
        session_id TEXT,
        created_at TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        meta TEXT
      );
    `);
    db.exec("CREATE INDEX IF NOT EXISTS idx_memories_tier ON memories(tier);");
    db.exec(`
      CREATE TABLE IF NOT EXISTS diagrams (
        id TEXT PRIMARY KEY,
        spec TEXT NOT NULL,
        mermaid TEXT NOT NULL,
        requirements TEXT NOT NULL,
        source TEXT,
        session_id TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const existing = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
      | { value: string }
      | undefined;
    if (existing === undefined) {
      db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(
        String(MEMORY_SCHEMA_VERSION),
      );
    } else {
      const version = Number(existing.value);
      if (!Number.isFinite(version) || version > MEMORY_SCHEMA_VERSION) {
        throw new Error(
          `记忆库版本 ${existing.value} 比当前 CLI 支持的 ${MEMORY_SCHEMA_VERSION} 更新，请升级 agent-cli`,
        );
      }
      if (version < MEMORY_SCHEMA_VERSION) {
        // v1 -> v2 only added tables; the CREATE IF NOT EXISTS statements above
        // already did the work, so recording the new version is enough.
        db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(
          String(MEMORY_SCHEMA_VERSION),
        );
      }
    }

    return new SqliteMemory(db, sessionId);
  }

  // ---- MemoryPort -------------------------------------------------------

  gate(requirements: string): MemoryGateDecision {
    return gateMemory({ requirements, hasWorking: this.countWorking() > 0 });
  }

  async query(requirements: string, tiers: MemoryTier[]): Promise<MemoryQueryResult[]> {
    const results: MemoryQueryResult[] = [];
    for (const tier of tiers) {
      const rows = this.rowsForTier(tier);
      const ranked = rankItems(
        requirements,
        rows.map((row) => ({ id: row.id, content: row.content, row })),
        5,
      );
      const items: MemoryItem[] = ranked.map(({ item, score }) => ({
        id: item.id,
        tier,
        content: item.content,
        ...(item.row.source === null ? {} : { source: item.row.source }),
        score: Number(score.toFixed(3)),
        createdAt: item.row.created_at,
        schemaVersion: item.row.schema_version,
      }));
      results.push({
        tier,
        items,
        tokenCost: estimateTokens(items.map((item) => item.content).join("\n")),
      });
    }
    return results;
  }

  async write(input: {
    requirements: string;
    spec: FlowSpec;
    mermaid: string;
    sessionId: string;
  }): Promise<MemoryWriteResult[]> {
    const written: MemoryWriteResult[] = [];

    const facts = extractFacts(input.requirements);
    let inserted = 0;
    for (const fact of facts) {
      const id = this.insert({
        tier: "semantic",
        content: fact.content,
        source: input.spec.meta?.source ?? null,
        sessionId: null,
        scope: "global",
        meta: { kind: fact.kind, flowspec: input.spec.title },
      });
      if (id !== null) inserted += 1;
    }
    if (inserted > 0) written.push({ tier: "semantic", count: inserted });

    const planLabels = input.spec.nodes
      .slice(0, 6)
      .map((node) => node.label)
      .join(" → ");
    const planId = this.insert({
      tier: "procedural",
      content: `计划「${input.spec.title}」：${planLabels}`,
      source: input.spec.meta?.source ?? null,
      sessionId: null,
      scope: "global",
      meta: {
        flowspec: input.spec.title,
        nodes: String(input.spec.nodes.length),
        promptVersion: input.spec.meta?.promptVersion ?? "",
      },
    });
    if (planId !== null) written.push({ tier: "procedural", count: 1 });

    const workingId = this.insert({
      tier: "working",
      content: `${input.spec.title}（${input.spec.nodes.length} 节点）`,
      source: input.spec.meta?.source ?? null,
      sessionId: input.sessionId,
      scope: input.sessionId,
      meta: { flowspec: input.spec.title },
    });
    if (workingId !== null) written.push({ tier: "working", count: 1 });

    return written;
  }

  async recordEpisode(input: {
    requirements: string;
    spec: FlowSpec;
    mermaid: string;
    sessionId: string;
    diagramId: string;
  }): Promise<{ diagramId: string; episodeId: string }> {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO diagrams
           (id, spec, mermaid, requirements, source, session_id, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           spec = excluded.spec,
           mermaid = excluded.mermaid,
           revision = diagrams.revision + 1,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.diagramId,
        JSON.stringify(input.spec),
        input.mermaid,
        input.requirements,
        input.spec.meta?.source ?? null,
        input.sessionId,
        now,
        now,
      );

    const content = `生成「${input.spec.title}」：${input.spec.nodes.length} 节点 / ${input.spec.edges.length} 边`;
    const episodeId =
      this.insert({
        tier: "episodic",
        content,
        source: input.spec.meta?.source ?? null,
        sessionId: null,
        scope: "episode",
        meta: {
          diagramId: input.diagramId,
          sessionId: input.sessionId,
          nodes: String(input.spec.nodes.length),
          edges: String(input.spec.edges.length),
        },
      }) ?? `m_${createHash("sha1").update(content).digest("hex").slice(0, 12)}`;

    return { diagramId: input.diagramId, episodeId };
  }

  async loadDiagram(diagramId: string): Promise<DiagramRecord | null> {
    const row = this.db.prepare("SELECT * FROM diagrams WHERE id = ?").get(diagramId) as
      | DiagramRow
      | undefined;
    if (row === undefined) return null;

    const record: DiagramRecord = {
      id: row.id,
      spec: JSON.parse(row.spec) as FlowSpec,
      mermaid: row.mermaid,
      requirements: row.requirements,
      sessionId: row.session_id,
      revision: Number(row.revision),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
    if (row.source !== null) record.source = row.source;
    return record;
  }

  async saveDiagram(input: {
    diagramId: string;
    spec: FlowSpec;
    mermaid: string;
  }): Promise<void> {
    this.db
      .prepare(
        `UPDATE diagrams
            SET spec = ?, mermaid = ?, revision = revision + 1, updated_at = ?
          WHERE id = ?`,
      )
      .run(JSON.stringify(input.spec), input.mermaid, new Date().toISOString(), input.diagramId);
  }

  // ---- queries used by CLI commands -------------------------------------

  list(tier: MemoryTier, limit = 20): MemoryItem[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM memories WHERE tier = ? AND (session_id IS NULL OR session_id = ?) ORDER BY created_at DESC LIMIT ?",
      )
      .all(tier, this.sessionId, limit) as unknown as MemoryRow[];
    return rows.map((row) => this.toItem(row));
  }

  forget(tier: MemoryTier): number {
    const result = this.db.prepare("DELETE FROM memories WHERE tier = ?").run(tier);
    return Number(result.changes);
  }

  stats(): Record<MemoryTier, number> {
    const rows = this.db
      .prepare("SELECT tier, COUNT(*) AS count FROM memories GROUP BY tier")
      .all() as unknown as { tier: string; count: number }[];
    const counts: Record<MemoryTier, number> = {
      working: 0,
      semantic: 0,
      episodic: 0,
      procedural: 0,
    };
    for (const row of rows) {
      if (row.tier in counts) counts[row.tier as MemoryTier] = Number(row.count);
    }
    return counts;
  }

  exportAll(): MemoryRow[] {
    return this.db.prepare("SELECT * FROM memories ORDER BY created_at").all() as unknown as MemoryRow[];
  }

  close(): void {
    this.db.close();
  }

  // ---- internals --------------------------------------------------------

  private countWorking(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM memories WHERE tier = 'working' AND session_id = ?")
      .get(this.sessionId) as { count: number } | undefined;
    return Number(row?.count ?? 0);
  }

  private rowsForTier(tier: MemoryTier): MemoryRow[] {
    return this.db
      .prepare(
        "SELECT * FROM memories WHERE tier = ? AND (session_id IS NULL OR session_id = ?) ORDER BY created_at DESC LIMIT 200",
      )
      .all(tier, this.sessionId) as unknown as MemoryRow[];
  }

  /** Returns the new id, or null when an identical row already existed. */
  private insert(input: {
    tier: MemoryTier;
    content: string;
    source: string | null;
    sessionId: string | null;
    scope: string;
    meta: Record<string, string>;
  }): string | null {
    const id = `m_${createHash("sha1")
      .update(`${input.tier}:${input.content}:${input.scope}`)
      .digest("hex")
      .slice(0, 12)}`;
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO memories
           (id, fingerprint, tier, content, source, session_id, created_at, schema_version, meta)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        fingerprint(input.tier, input.content, input.scope),
        input.tier,
        input.content,
        input.source,
        input.sessionId,
        new Date().toISOString(),
        MEMORY_SCHEMA_VERSION,
        JSON.stringify(input.meta),
      );
    return Number(result.changes) > 0 ? id : null;
  }

  private toItem(row: MemoryRow): MemoryItem {
    const item: MemoryItem = {
      id: row.id,
      tier: row.tier as MemoryTier,
      content: row.content,
      createdAt: row.created_at,
      schemaVersion: row.schema_version,
    };
    if (row.source !== null) item.source = row.source;
    if (row.meta !== null) item.meta = JSON.parse(row.meta) as Record<string, string>;
    return item;
  }
}
