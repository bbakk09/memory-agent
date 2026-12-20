import { writeFile } from "node:fs/promises";

import chalk from "chalk";
import Table from "cli-table3";
import { Command } from "commander";

import { SqliteMemory } from "../../../application/storage/memory-store.ts";
import { openMemory } from "../../../application/storage/open-memory.ts";
import { loadOrCreateMasterKeySync, resolvePaths } from "../../../application/storage/paths.ts";
import { purgeSessions } from "../../../application/storage/session-log.ts";
import { MEMORY_TIERS, type MemoryTier } from "../../../core/types.ts";

function parseTier(value: string): MemoryTier {
  if (!(MEMORY_TIERS as readonly string[]).includes(value)) {
    throw new Error(`未知记忆层级: ${value}（可选: ${MEMORY_TIERS.join(", ")}）`);
  }
  return value as MemoryTier;
}

function openStore(): SqliteMemory {
  return openMemory("cli");
}

export function registerMemoryCommand(program: Command): void {
  const memory = program.command("memory").description("智慧记忆的查看与清理");

  memory
    .command("list")
    .description("列出某一层记忆")
    .option("--tier <tier>", `记忆层级: ${MEMORY_TIERS.join(" | ")}`, "semantic")
    .option("--limit <n>", "条数上限", "20")
    .option("--json", "输出 JSON")
    .action(async (options: { tier: string; limit: string; json?: boolean }) => {
      process.exitCode = await runList(options);
    });

  memory
    .command("stats")
    .description("各层记忆条数")
    .action(async () => {
      process.exitCode = await runStats();
    });

  memory
    .command("query")
    .description("按关键词检索记忆（与生成时同一套排序）")
    .argument("<text>", "查询文本")
    .option("--json", "输出 JSON")
    .action(async (text: string, options: { json?: boolean }) => {
      process.exitCode = await runQuery(text, options.json === true);
    });

  memory
    .command("forget")
    .description("清空某一层记忆")
    .requiredOption("--tier <tier>", `记忆层级: ${MEMORY_TIERS.join(" | ")}`)
    .action(async (options: { tier: string }) => {
      process.exitCode = await runForget(options.tier);
    });

  memory
    .command("export")
    .description("导出全部记忆为 JSON")
    .option("--out <file>", "输出文件（默认 stdout）")
    .action(async (options: { out?: string }) => {
      process.exitCode = await runExport(options.out);
    });

  memory
    .command("purge")
    .description("删除早于指定时间的记忆、流程图与会话日志")
    .requiredOption("--older-than <window>", "时间窗口，例如 30d / 24h / 2026-01-01")
    .option("--dry-run", "只统计，不删除")
    .option("--json", "输出 JSON")
    .action(async (options: { olderThan: string; dryRun?: boolean; json?: boolean }) => {
      process.exitCode = await runPurge(options);
    });

  memory
    .command("encrypt")
    .description("启用静态加密并加密已有记忆库（master key 与密钥库共用）")
    .option("--json", "输出 JSON")
    .action(async (options: { json?: boolean }) => {
      process.exitCode = await runEncrypt(options.json === true);
    });

  memory
    .command("reindex")
    .description("为全部记忆计算向量（需要配置 embedding）")
    .option("--force", "重新计算已有向量")
    .option("--json", "输出 JSON")
    .action(async (options: { force?: boolean; json?: boolean }) => {
      process.exitCode = await runReindex(options.force === true, options.json === true);
    });
}

async function runList(options: {
  tier: string;
  limit: string;
  json?: boolean;
}): Promise<number> {
  let tier: MemoryTier;
  try {
    tier = parseTier(options.tier);
  } catch (error) {
    process.stderr.write(`${chalk.red("✖")} ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }

  const store = openStore();
  try {
    const items = store.list(tier, Number(options.limit) || 20);
    if (options.json === true) {
      process.stdout.write(`${JSON.stringify(items, null, 2)}\n`);
      return 0;
    }
    if (items.length === 0) {
      process.stdout.write(chalk.dim(`${tier} 层暂无记忆\n`));
      return 0;
    }
    const table = new Table({ head: ["id", "内容", "来源", "写入时间"], style: { head: [], border: [] } });
    for (const item of items) {
      table.push([item.id, item.content, item.source ?? "-", item.createdAt]);
    }
    process.stdout.write(`${table.toString()}\n`);
    return 0;
  } finally {
    store.close();
  }
}

async function runStats(): Promise<number> {
  const store = openStore();
  try {
    const stats = store.stats();
    const table = new Table({ head: ["层级", "条数"], style: { head: [], border: [] } });
    for (const tier of MEMORY_TIERS) table.push([tier, String(stats[tier])]);
    process.stdout.write(`${table.toString()}\n`);
    return 0;
  } finally {
    store.close();
  }
}

async function runQuery(text: string, json: boolean): Promise<number> {
  const store = openStore();
  try {
    const results = await store.query(text, ["semantic", "procedural"]);
    if (json) {
      process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
      return 0;
    }
    let any = false;
    for (const result of results) {
      if (result.items.length === 0) continue;
      any = true;
      process.stdout.write(`${chalk.cyan("◆")} ${result.tier}\n`);
      for (const item of result.items) {
        process.stdout.write(`    ${item.content} ${chalk.dim(`(${item.score?.toFixed(2) ?? "-"})`)}\n`);
      }
    }
    if (!any) process.stdout.write(chalk.dim("没有命中任何记忆\n"));
    return 0;
  } finally {
    store.close();
  }
}

async function runForget(tierArg: string): Promise<number> {
  let tier: MemoryTier;
  try {
    tier = parseTier(tierArg);
  } catch (error) {
    process.stderr.write(`${chalk.red("✖")} ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const store = openStore();
  try {
    const removed = store.forget(tier);
    process.stdout.write(`${chalk.green("✓")} 已清空 ${tier} 层：${removed} 条\n`);
    return 0;
  } finally {
    store.close();
  }
}

async function runExport(out: string | undefined): Promise<number> {
  const store = openStore();
  try {
    const payload = { version: 1, exportedAt: new Date().toISOString(), items: store.exportAll() };
    const json = `${JSON.stringify(payload, null, 2)}\n`;
    if (out === undefined) {
      process.stdout.write(json);
    } else {
      await writeFile(out, json, "utf8");
      process.stdout.write(`${chalk.green("✓")} 已导出到 ${out}\n`);
    }
    return 0;
  } finally {
    store.close();
  }
}

function parseWindow(value: string): number | null {
  const match = /^(\d+)([dhm])$/.exec(value.trim());
  if (match !== null) {
    const amount = Number(match[1]);
    const unit = match[2];
    const ms = unit === "d" ? 86_400_000 : unit === "h" ? 3_600_000 : 60_000;
    return Date.now() - amount * ms;
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : date;
}

async function runPurge(options: {
  olderThan: string;
  dryRun?: boolean;
  json?: boolean;
}): Promise<number> {
  const cutoffMs = parseWindow(options.olderThan);
  if (cutoffMs === null) {
    process.stderr.write(
      `${chalk.red("✖")} 无法解析 --older-than "${options.olderThan}"（示例：30d / 24h / 2026-01-01）\n`,
    );
    return 2;
  }
  const cutoffIso = new Date(cutoffMs).toISOString();
  const dryRun = options.dryRun === true;
  const paths = resolvePaths();
  const store = openStore();
  try {
    const result = store.purgeOlderThan(cutoffIso, dryRun);
    const sessions = await purgeSessions(paths.sessionsDir, cutoffMs, dryRun);
    const report = {
      version: 1,
      dryRun,
      olderThan: options.olderThan,
      cutoff: cutoffIso,
      memories: result.memories,
      diagrams: result.diagrams,
      sessions,
    };
    if (options.json === true) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      const verb = dryRun ? "将删除" : "已删除";
      process.stdout.write(
        `${chalk.green("✓")} ${verb}：记忆 ${result.memories} 条 · 流程图 ${result.diagrams} 张 · 会话日志 ${sessions} 个（早于 ${cutoffIso}）\n`,
      );
      if (dryRun) process.stdout.write(chalk.dim("（--dry-run：未真正删除）\n"));
    }
    return 0;
  } finally {
    store.close();
  }
}

async function runEncrypt(json: boolean): Promise<number> {
  const paths = resolvePaths();
  const key = loadOrCreateMasterKeySync(paths.masterKeyFile);
  const store = SqliteMemory.open(paths.memoryDbFile, "cli", { encryptionKey: key });
  try {
    const result = store.encryptAll();
    store.setEncryptionEnabled(true);
    if (json) {
      process.stdout.write(`${JSON.stringify({ version: 1, encrypted: result }, null, 2)}\n`);
    } else {
      process.stdout.write(
        `${chalk.green("✓")} 已启用静态加密并加密：记忆 ${result.memories} 条 · 流程图 ${result.diagrams} 张\n`,
      );
      process.stdout.write(
        chalk.dim("之后读写自动加解密；master key 与密钥库共用，备份时务必包含它。\n"),
      );
    }
    return 0;
  } finally {
    store.close();
  }
}

async function runReindex(force: boolean, json: boolean): Promise<number> {
  const store = openStore();
  try {
    if (!store.hasEmbedder()) {
      const message =
        "未配置 embedding 客户端：设置 CAUSOL_EMBEDDING_BASE_URL / CAUSOL_EMBEDDING_MODEL / CAUSOL_EMBEDDING_API_KEY，或 OPENAI_API_KEY";
      if (json) process.stdout.write(`${JSON.stringify({ version: 1, error: message }, null, 2)}\n`);
      else process.stderr.write(`${chalk.red("✖")} ${message}\n`);
      return 2;
    }
    const result = await store.reindexEmbeddings(force);
    if (json) {
      process.stdout.write(`${JSON.stringify({ version: 1, ...result }, null, 2)}\n`);
    } else {
      process.stdout.write(
        `${chalk.green("✓")} 向量化完成：共 ${result.total} 条，新算 ${result.embedded} 条，跳过 ${result.skipped} 条，失败 ${result.failed} 条\n`,
      );
    }
    return 0;
  } finally {
    store.close();
  }
}
