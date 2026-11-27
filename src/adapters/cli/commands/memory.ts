import { writeFile } from "node:fs/promises";

import chalk from "chalk";
import Table from "cli-table3";
import { Command } from "commander";

import { SqliteMemory } from "../../../application/storage/memory-store.ts";
import { resolvePaths } from "../../../application/storage/paths.ts";
import { MEMORY_TIERS, type MemoryTier } from "../../../core/types.ts";

function parseTier(value: string): MemoryTier {
  if (!(MEMORY_TIERS as readonly string[]).includes(value)) {
    throw new Error(`未知记忆层级: ${value}（可选: ${MEMORY_TIERS.join(", ")}）`);
  }
  return value as MemoryTier;
}

function openStore(): SqliteMemory {
  return SqliteMemory.open(resolvePaths().memoryDbFile, "cli");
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
