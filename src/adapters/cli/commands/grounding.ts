import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import chalk from "chalk";
import Table from "cli-table3";
import { Command } from "commander";

import { resolvePaths } from "../../../application/storage/paths.ts";
import { readSession } from "../../../application/storage/session-log.ts";
import type { EventEnvelope } from "../../../core/events.ts";

interface GroundingRow {
  sessionId: string;
  diagramId: string;
  at: string;
  rate: number;
  unsupported: number;
  passed: boolean;
}

function summarize(sessionId: string, envelopes: EventEnvelope[]): GroundingRow | undefined {
  const grounding = envelopes.find((envelope) => envelope.event.type === "grounding");
  const final = envelopes.find((envelope) => envelope.event.type === "final");
  if (grounding?.event.type !== "grounding") return undefined;

  return {
    sessionId,
    diagramId: final?.event.type === "final" ? final.event.result.id : "-",
    at: grounding.at,
    rate: grounding.event.report.rate,
    unsupported: grounding.event.report.unsupportedCount,
    passed: grounding.event.report.passed,
  };
}

export function registerGroundingCommand(program: Command): void {
  const grounding = program.command("grounding").description("接地（幻觉）审计");

  grounding
    .command("report")
    .description("汇总已记录会话的接地结果")
    .option("--session <id>", "只看某个会话")
    .option("--json", "输出 JSON")
    .action(async (options: { session?: string; json?: boolean }) => {
      process.exitCode = await runReport(options);
    });
}

async function runReport(options: { session?: string; json?: boolean }): Promise<number> {
  const paths = resolvePaths();
  const rows: GroundingRow[] = [];

  if (options.session !== undefined) {
    const session = await readSession(paths.sessionsDir, options.session);
    const row = summarize(session.sessionId, session.envelopes);
    if (row !== undefined) rows.push(row);
  } else {
    let files: string[];
    try {
      files = await readdir(paths.sessionsDir);
    } catch {
      files = [];
    }
    for (const file of files) {
      if (!file.endsWith(".jsonl")) continue;
      const raw = await readFile(join(paths.sessionsDir, file), "utf8");
      const envelopes = raw
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as EventEnvelope);
      const row = summarize(file.replace(/\.jsonl$/, ""), envelopes);
      if (row !== undefined) rows.push(row);
    }
  }

  rows.sort((a, b) => a.at.localeCompare(b.at));

  if (options.json === true) {
    process.stdout.write(`${JSON.stringify({ version: 1, reports: rows }, null, 2)}\n`);
    return 0;
  }

  if (rows.length === 0) {
    process.stdout.write(chalk.dim("还没有接地记录。先跑一次 causol diagram generate。\n"));
    return 0;
  }

  const table = new Table({
    head: ["会话", "diagram", "时间", "接地率", "未支持", "门控"],
    style: { head: [], border: [] },
  });
  for (const row of rows) {
    table.push([
      row.sessionId,
      row.diagramId,
      row.at.slice(0, 19).replace("T", " "),
      `${(row.rate * 100).toFixed(1)}%`,
      String(row.unsupported),
      row.passed ? chalk.green("PASS") : chalk.red("FAIL"),
    ]);
  }
  process.stdout.write(`${table.toString()}\n`);
  return 0;
}
