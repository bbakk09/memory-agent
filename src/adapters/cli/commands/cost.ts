import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import chalk from "chalk";
import Table from "cli-table3";
import { Command } from "commander";

import { resolvePaths } from "../../../application/storage/paths.ts";
import { readSession } from "../../../application/storage/session-log.ts";
import type { CostSummary } from "../../../core/types.ts";

interface SessionCost {
  sessionId: string;
  at: string;
  cost: CostSummary;
  model: string;
}

function parseSince(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = /^(\d+)([dhm])$/.exec(value.trim());
  if (match === null) {
    const date = Date.parse(value);
    return Number.isNaN(date) ? undefined : date;
  }
  const amount = Number(match[1]);
  const unit = match[2];
  const ms = unit === "d" ? 86_400_000 : unit === "h" ? 3_600_000 : 60_000;
  return Date.now() - amount * ms;
}

async function collect(options: { session?: string; since?: string }): Promise<SessionCost[]> {
  const paths = resolvePaths();
  const since = parseSince(options.since);

  if (options.session !== undefined) {
    const session = await readSession(paths.sessionsDir, options.session);
    return toCosts(session.sessionId, session.envelopes);
  }

  let files: string[];
  try {
    files = await readdir(paths.sessionsDir);
  } catch {
    return [];
  }

  const costs: SessionCost[] = [];
  for (const file of files) {
    if (!file.endsWith(".jsonl")) continue;
    const sessionId = file.replace(/\.jsonl$/, "");
    const raw = await readFile(join(paths.sessionsDir, file), "utf8");
    const envelopes = raw
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { seq: number; at: string; event: unknown });
    const sessionCosts = toCosts(sessionId, envelopes as never);
    for (const cost of sessionCosts) {
      if (since === undefined || Date.parse(cost.at) >= since) costs.push(cost);
    }
  }
  return costs.sort((a, b) => a.at.localeCompare(b.at));
}

function toCosts(
  sessionId: string,
  envelopes: { at: string; event: { type: string; costSummary?: CostSummary; result?: { spec: { meta?: { promptVersion?: string } } } } }[],
): SessionCost[] {
  const finals = envelopes.filter((envelope) => envelope.event.type === "final");
  return finals.map((envelope) => ({
    sessionId,
    at: envelope.at,
    cost: envelope.event.costSummary as CostSummary,
    model: envelope.event.result?.spec.meta?.promptVersion ?? "-",
  }));
}

export function registerCostCommand(program: Command): void {
  const cost = program.command("cost").description("成本审计");

  cost
    .command("report")
    .description("汇总已记录会话的成本")
    .option("--session <id>", "只看某个会话")
    .option("--since <window>", "例如 7d / 24h / 2026-11-01")
    .option("--json", "输出 JSON")
    .action(async (options: { session?: string; since?: string; json?: boolean }) => {
      process.exitCode = await runReport(options);
    });
}

async function runReport(options: {
  session?: string;
  since?: string;
  json?: boolean;
}): Promise<number> {
  const sessions = await collect(options);

  if (options.json === true) {
    const total = sessions.reduce((sum, entry) => sum + entry.cost.totalUsd, 0);
    process.stdout.write(`${JSON.stringify({ version: 1, totalUsd: total, sessions }, null, 2)}\n`);
    return 0;
  }

  if (sessions.length === 0) {
    process.stdout.write(chalk.dim("还没有可统计的会话。先跑一次 causol diagram generate。\n"));
    return 0;
  }

  const table = new Table({
    head: ["会话", "时间", "来源", "tokens in/out", "成本"],
    style: { head: [], border: [] },
  });
  let total = 0;
  for (const entry of sessions) {
    total += entry.cost.totalUsd;
    table.push([
      entry.sessionId,
      entry.at.slice(0, 19).replace("T", " "),
      entry.cost.source,
      `${entry.cost.tokens.input}/${entry.cost.tokens.output}`,
      `$${entry.cost.totalUsd.toFixed(6)}`,
    ]);
  }
  process.stdout.write(`${table.toString()}\n`);
  process.stdout.write(`\n合计 ${chalk.bold(`$${total.toFixed(6)}`)}（${sessions.length} 次生成）\n`);
  return 0;
}
