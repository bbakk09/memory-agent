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
 *
 * Optional at-rest encryption: when an encryption key is supplied, sensitive
 * text columns are stored as `c:v1:...` AES-256-GCM values. Reads decrypt any
 * prefixed value; a keyless read of an encrypted row fails loudly instead of
 * returning ciphertext.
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
import { decryptField, encryptField, isEncryptedField } from "./field-crypto.ts";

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

interface StoredDiagramRef {
  id: string;
  requirements: string;
  revision: number;
}

function fingerprint(tier: MemoryTier, content: string, scope: string): string {
  return createHash("sha1").update(`${tier}\u0000${scope}\u0000${content}`).digest("hex");
}

/** Key-order-independent JSON, for "did this edit actually change anything?". */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export interface SqliteMemoryOptions {
  encryptionKey?: Buffer;
}

export class SqliteMemory implements MemoryPort {
  private readonly db: DatabaseSync;
  private readonly sessionId: string;
  private readonly key: Buffer | undefined;

  private constructor(db: DatabaseSync, sessionId: string, key?: Buffer) {
    this.db = db;
    this.sessionId = sessionId;
    this.key = key;
  }

  static open(dbPath: string, sessionId: string, options: SqliteMemoryOptions = {}): SqliteMemory {
    mkdirSync(dirname(dbPath), { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA busy_timeout = 5000;");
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
          `记忆库版本 ${existing.value} 比当前 CLI 支持的 ${MEMORY_SCHEMA_VERSION} 更新，请升级 causol`,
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

    return new SqliteMemory(db, sessionId, options.encryptionKey);
  }

  // ---- encryption -------------------------------------------------------

  /** True when this database opted into at-rest encryption. */
  encryptionEnabled(): boolean {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'encryption'").get() as
      | { value: string }
      | undefined;
    return row?.value === "1";
  }

  setEncryptionEnabled(enabled: boolean): void {
    if (enabled) {
      this.db
        .prepare(
          "INSERT INTO meta (key, value) VALUES ('encryption', '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
        )
        .run();
    } else {
      this.db.prepare("DELETE FROM meta WHERE key = 'encryption'").run();
    }
  }

  /**
   * Encrypts every plaintext sensitive field in place. Safe to run repeatedly:
   * values that already carry the `c:v1:` prefix are skipped.
   */
  encryptAll(): { memories: number; diagrams: number } {
    this.requireKey();
    let memories = 0;
    let diagrams = 0;

    const memoryRows = this.db
      .prepare("SELECT id, content, source, meta FROM memories")
      .all() as unknown as { id: string; content: string; source: string | null; meta: string | null }[];
    const updateMemory = this.db.prepare(
      "UPDATE memories SET content = ?, source = ?, meta = ? WHERE id = ?",
    );
    for (const row of memoryRows) {
      const next = {
        content: this.enc(row.content),
        source: this.enc(row.source),
        meta: this.enc(row.meta),
      };
      if (
        next.content !== row.content ||
        next.source !== row.source ||
        next.meta !== row.meta
      ) {
        updateMemory.run(next.content, next.source, next.meta, row.id);
        memories += 1;
      }
    }

    const diagramRows = this.db
      .prepare("SELECT id, spec, mermaid, requirements, source FROM diagrams")
      .all() as unknown as {
      id: string;
      spec: string;
      mermaid: string;
      requirements: string;
      source: string | null;
    }[];
    const updateDiagram = this.db.prepare(
      "UPDATE diagrams SET spec = ?, mermaid = ?, requirements = ?, source = ? WHERE id = ?",
    );
    for (const row of diagramRows) {
      const next = {
        spec: this.enc(row.spec),
        mermaid: this.enc(row.mermaid),
        requirements: this.enc(row.requirements),
        source: this.enc(row.source),
      };
      if (
        next.spec !== row.spec ||
        next.mermaid !== row.mermaid ||
        next.requirements !== row.requirements ||
        next.source !== row.source
      ) {
        updateDiagram.run(next.spec, next.mermaid, next.requirements, next.source, row.id);
        diagrams += 1;
      }
    }

    return { memories, diagrams };
  }

  private requireKey(): Buffer {
    if (this.key === undefined) {
      throw new Error(
        "该记忆库已启用加密，但没有提供密钥。设置了 CAUSOL_ENCRYPT_AT_REST=1 或运行 `causol memory encrypt` 后，" +
          "需要从 master key 解密（master key 在 agent 配置目录）。",
      );
    }
    return this.key;
  }

  private enc(value: string | null): string | null {
    if (value === null || this.key === undefined) return value;
    return isEncryptedField(value) ? value : encryptField(value, this.key);
  }

  private dec(value: string | null): string | null {
    if (value === null) return value;
    if (!isEncryptedField(value)) return value;
    return decryptField(value, this.requireKey());
  }

  private decryptMemoryRow(row: MemoryRow): MemoryRow {
    return {
      ...row,
      content: this.dec(row.content) ?? "",
      source: this.dec(row.source),
      meta: this.dec(row.meta),
    };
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
  }): Promise<{ diagramId: string; episodeId: string; created: boolean; revision: number }> {
    const refById = this.db.prepare(
      "SELECT id, requirements, revision FROM diagrams WHERE id = ?",
    );
    const findRef = (id: string): StoredDiagramRef | undefined =>
      refById.get(id) as StoredDiagramRef | undefined;

    const insertDiagram = (id: string, now: string): void => {
      this.db
        .prepare(
          `INSERT INTO diagrams
             (id, spec, mermaid, requirements, source, session_id, revision, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(
          id,
          this.enc(JSON.stringify(input.spec)),
          this.enc(input.mermaid),
          this.enc(input.requirements),
          this.enc(input.spec.meta?.source ?? null),
          input.sessionId,
          now,
          now,
        );
    };

    const now = new Date().toISOString();
    let diagramId = input.diagramId;
    let created = false;
    let revision = 1;

    const existing = findRef(diagramId);
    if (existing === undefined) {
      insertDiagram(diagramId, now);
      created = true;
    } else if (this.dec(existing.requirements) === input.requirements) {
      // Same artifact regenerated: identical content is not an edit. Keep the
      // revision untouched instead of inflating it on every run.
      revision = Number(existing.revision);
    } else {
      // Same mermaid, different source text: never overwrite the old diagram.
      // Store the newcomer under a requirements-qualified id.
      diagramId = `d_${createHash("sha1")
        .update(input.mermaid)
        .update("\u0000")
        .update(input.requirements)
        .digest("hex")
        .slice(0, 8)}`;
      const existingAlt = findRef(diagramId);
      if (existingAlt === undefined) {
        insertDiagram(diagramId, now);
        created = true;
      } else if (this.dec(existingAlt.requirements) === input.requirements) {
        revision = Number(existingAlt.revision);
      } else {
        diagramId = `${diagramId}_${createHash("sha1")
          .update(input.requirements)
          .digest("hex")
          .slice(0, 4)}`;
        insertDiagram(diagramId, now);
        created = true;
      }
    }

    const content = `生成「${input.spec.title}」：${input.spec.nodes.length} 节点 / ${input.spec.edges.length} 边（${diagramId}）`;
    const episodeId =
      this.insert({
        tier: "episodic",
        content,
        source: input.spec.meta?.source ?? null,
        sessionId: null,
        scope: `episode:${diagramId}`,
        meta: {
          diagramId,
          sessionId: input.sessionId,
          nodes: String(input.spec.nodes.length),
          edges: String(input.spec.edges.length),
        },
      }) ?? `m_${createHash("sha1").update(content).digest("hex").slice(0, 12)}`;

    return { diagramId, episodeId, created, revision };
  }

  async loadDiagram(diagramId: string): Promise<DiagramRecord | null> {
    const row = this.db.prepare("SELECT * FROM diagrams WHERE id = ?").get(diagramId) as
      | DiagramRow
      | undefined;
    if (row === undefined) return null;

    const record: DiagramRecord = {
      id: row.id,
      spec: JSON.parse(this.dec(row.spec) ?? "{}") as FlowSpec,
      mermaid: this.dec(row.mermaid) ?? "",
      requirements: this.dec(row.requirements) ?? "",
      sessionId: row.session_id,
      revision: Number(row.revision),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
    const source = this.dec(row.source);
    if (source !== null) record.source = source;
    return record;
  }

  /**
   * Bumps the revision only when the spec actually changed. Saving an identical
   * spec is a no-op, so "regenerated" can never masquerade as "edited".
   */
  async saveDiagram(input: {
    diagramId: string;
    spec: FlowSpec;
    mermaid: string;
  }): Promise<{ changed: boolean; revision: number }> {
    const row = this.db
      .prepare("SELECT spec, revision FROM diagrams WHERE id = ?")
      .get(input.diagramId) as { spec: string; revision: number } | undefined;
    if (row === undefined) throw new Error(`没有 id 为 ${input.diagramId} 的流程图`);

    const current = JSON.parse(this.dec(row.spec) ?? "{}") as FlowSpec;
    if (stableJson(current) === stableJson(input.spec)) {
      return { changed: false, revision: Number(row.revision) };
    }

    this.db
      .prepare(
        `UPDATE diagrams
            SET spec = ?, mermaid = ?, revision = revision + 1, updated_at = ?
          WHERE id = ?`,
      )
      .run(
        this.enc(JSON.stringify(input.spec)),
        this.enc(input.mermaid),
        new Date().toISOString(),
        input.diagramId,
      );
    return { changed: true, revision: Number(row.revision) + 1 };
  }

  /** Deletes memory rows and diagrams older than the ISO cutoff. */
  purgeOlderThan(cutoffIso: string, dryRun = false): { memories: number; diagrams: number } {
    const memoryCount = this.db
      .prepare("SELECT COUNT(*) AS count FROM memories WHERE created_at < ?")
      .get(cutoffIso) as { count: number };
    const diagramCount = this.db
      .prepare("SELECT COUNT(*) AS count FROM diagrams WHERE updated_at < ?")
      .get(cutoffIso) as { count: number };

    const result = { memories: Number(memoryCount.count), diagrams: Number(diagramCount.count) };
    if (!dryRun && (result.memories > 0 || result.diagrams > 0)) {
      this.db.exec("BEGIN");
      try {
        this.db.prepare("DELETE FROM memories WHERE created_at < ?").run(cutoffIso);
        this.db.prepare("DELETE FROM diagrams WHERE updated_at < ?").run(cutoffIso);
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    }
    return result;
  }

  // ---- queries used by CLI commands -------------------------------------

  list(tier: MemoryTier, limit = 20): MemoryItem[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM memories WHERE tier = ? AND (session_id IS NULL OR session_id = ?) ORDER BY created_at DESC LIMIT ?",
      )
      .all(tier, this.sessionId, limit) as unknown as MemoryRow[];
    return rows.map((row) => this.toItem(this.decryptMemoryRow(row)));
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
    const rows = this.db
      .prepare("SELECT * FROM memories ORDER BY created_at")
      .all() as unknown as MemoryRow[];
    return rows.map((row) => this.decryptMemoryRow(row));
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
    const rows = this.db
      .prepare(
        "SELECT * FROM memories WHERE tier = ? AND (session_id IS NULL OR session_id = ?) ORDER BY created_at DESC LIMIT 200",
      )
      .all(tier, this.sessionId) as unknown as MemoryRow[];
    return rows.map((row) => this.decryptMemoryRow(row));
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
        this.enc(input.content) ?? input.content,
        this.enc(input.source),
        input.sessionId,
        new Date().toISOString(),
        MEMORY_SCHEMA_VERSION,
        this.enc(JSON.stringify(input.meta)),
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
