/**
 * Offline-evaluable benchmark for the three claimed capabilities.
 *
 *   pnpm eval:diagram -- --provider mock      # free, deterministic, CI-safe
 *   pnpm eval:diagram -- --provider deepseek  # real numbers, real money
 *
 * Every document is run twice: once with memory disabled (baseline) and once
 * with memory enabled, in dataset order so later documents can hit earlier ones.
 * `memoryNetCost = baselineCost - memoryCost - memoryWriteCost`; a positive value
 * means memory saved money, a negative value means it was a net expense — that is
 * the single most important number in this project.
 */
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { streamDiagram, type ProviderChoice } from "../application/generate-diagram.ts";
import type { CostSummary, GroundingReport } from "../core/types.ts";

interface RunResult {
  doc: string;
  failed: boolean;
  rounds: number;
  firstRoundClean: boolean;
  groundingRate: number;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  memoryHits: number;
  tier: number;
}

interface Options {
  dataset: string;
  provider: ProviderChoice;
  limit: number;
  maxCostUsd: number;
  json: boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    dataset: "eval/diagrams",
    provider: "mock",
    limit: 20,
    maxCostUsd: 0.5,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--dataset" && next !== undefined) {
      options.dataset = next;
      i += 1;
    } else if (arg === "--provider" && next !== undefined) {
      options.provider = next === "deepseek" ? "deepseek" : "mock";
      i += 1;
    } else if (arg === "--limit" && next !== undefined) {
      options.limit = Number(next);
      i += 1;
    } else if (arg === "--max-cost" && next !== undefined) {
      options.maxCostUsd = Number(next);
      i += 1;
    } else if (arg === "--json") {
      options.json = true;
    }
  }
  return options;
}

async function loadDataset(datasetDir: string, limit: number): Promise<{ name: string; text: string }[]> {
  const files = (await readdir(datasetDir))
    .filter((file) => file.endsWith(".md") || file.endsWith(".txt"))
    .sort();
  const docs = [];
  for (const file of files.slice(0, limit)) {
    docs.push({ name: file, text: await readFile(join(datasetDir, file), "utf8") });
  }
  return docs;
}

async function runOne(
  doc: { name: string; text: string },
  options: Options,
  dataDir: string,
  noMemory: boolean,
): Promise<RunResult> {
  process.env["AGENT_DATA_DIR"] = dataDir;

  let rounds = 0;
  let firstRoundClean = false;
  let groundingRate = 0;
  let memoryHits = 0;
  let tier = 0;
  let cost: CostSummary | undefined;

  for await (const event of streamDiagram({
    requirements: doc.text,
    source: doc.name,
    provider: options.provider,
    noMemory,
  })) {
    if (event.type === "validation") {
      rounds += 1;
      if (event.round === 1) firstRoundClean = event.syntaxOk && event.lintIssues.length === 0;
    } else if (event.type === "grounding") {
      const report: GroundingReport = event.report;
      groundingRate = report.rate;
    } else if (event.type === "memory-hit") {
      memoryHits += event.items.length;
    } else if (event.type === "routing") {
      tier = event.decision.tier;
    } else if (event.type === "final") {
      cost = event.costSummary;
    }
  }

  return {
    doc: doc.name,
    failed: cost === undefined,
    rounds,
    firstRoundClean,
    groundingRate,
    costUsd: cost?.totalUsd ?? 0,
    tokensIn: cost?.tokens.input ?? 0,
    tokensOut: cost?.tokens.output ?? 0,
    memoryHits,
    tier,
  };
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const datasetDir = resolve(options.dataset);
  const docs = await loadDataset(datasetDir, options.limit);

  if (docs.length === 0) {
    process.stderr.write(`数据集为空: ${datasetDir}\n`);
    process.exitCode = 1;
    return;
  }

  const baselineDir = await mkdtemp(join(tmpdir(), "agent-eval-baseline-"));
  const memoryDir = await mkdtemp(join(tmpdir(), "agent-eval-memory-"));

  try {
    const baseline: RunResult[] = [];
    const withMemory: RunResult[] = [];
    let spent = 0;

    const progress = (label: string, index: number, total: number, doc: string): void => {
      process.stderr.write(`[${label} ${index + 1}/${total}] ${doc} ...\n`);
    };
    const reportRun = (result: RunResult): void => {
      process.stderr.write(
        `    clean=${result.firstRoundClean} rounds=${result.rounds} ` +
          `ground=${(result.groundingRate * 100).toFixed(0)}% hits=${result.memoryHits} ` +
          `tier=${result.tier} $${result.costUsd.toFixed(6)}\n`,
      );
    };

    for (const [index, doc] of docs.entries()) {
      progress("baseline", index, docs.length, doc.name);
      const result = await runOne(doc, options, baselineDir, true);
      baseline.push(result);
      reportRun(result);
      spent += result.costUsd;
      if (spent > options.maxCostUsd) {
        throw new Error(`评测成本 $${spent.toFixed(4)} 超过上限 $${options.maxCostUsd}，已中止`);
      }
    }
    for (const [index, doc] of docs.entries()) {
      progress("memory", index, docs.length, doc.name);
      const result = await runOne(doc, options, memoryDir, false);
      withMemory.push(result);
      reportRun(result);
      spent += result.costUsd;
      if (spent > options.maxCostUsd) {
        throw new Error(`评测成本 $${spent.toFixed(4)} 超过上限 $${options.maxCostUsd}，已中止`);
      }
    }

    const all = [...baseline, ...withMemory];
    const completed = all.filter((run) => !run.failed);
    const failed = all.filter((run) => run.failed);
    const baselineCost = baseline.reduce((sum, run) => sum + run.costUsd, 0);
    const memoryCost = withMemory.reduce((sum, run) => sum + run.costUsd, 0);

    const report = {
      version: 1,
      provider: options.provider,
      dataset: options.dataset,
      samples: docs.length,
      runs: all.length,
      failedRuns: failed.map((run) => run.doc),
      firstRenderSuccessRate: round(mean(completed.map((run) => (run.firstRoundClean ? 1 : 0)))),
      avgRepairRounds: round(mean(completed.map((run) => Math.max(0, run.rounds - 1)))),
      groundingRate: round(mean(completed.map((run) => run.groundingRate))),
      avgCostPerTask: round(mean(all.map((run) => run.costUsd)), 6),
      memoryHitRate: round(
        mean(withMemory.filter((run) => !run.failed).map((run) => (run.memoryHits > 0 ? 1 : 0))),
      ),
      memoryNetCost: round(baselineCost - memoryCost, 6),
      baselineCostUsd: round(baselineCost, 6),
      memoryCostUsd: round(memoryCost, 6),
      totalSpentUsd: round(spent, 6),
      runsDetail: { baseline, withMemory },
    };

    if (options.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      return;
    }

    process.stdout.write(`数据集 ${options.dataset}（${docs.length} 份文档，provider=${options.provider}）\n\n`);
    process.stdout.write(`  首次渲染成功率   ${(report.firstRenderSuccessRate * 100).toFixed(0)}%\n`);
    process.stdout.write(`  平均修复轮次     ${report.avgRepairRounds}\n`);
    process.stdout.write(`  接地率           ${(report.groundingRate * 100).toFixed(1)}%\n`);
    process.stdout.write(`  单任务平均成本   $${report.avgCostPerTask.toFixed(6)}\n`);
    process.stdout.write(`  记忆命中率       ${(report.memoryHitRate * 100).toFixed(0)}%\n`);
    process.stdout.write(`  记忆净收益       $${report.memoryNetCost.toFixed(6)}`);
    process.stdout.write(
      report.memoryNetCost >= 0
        ? `  (baseline $${report.baselineCostUsd.toFixed(6)} - memory $${report.memoryCostUsd.toFixed(6)})\n`
        : `  ⚠ 记忆是净负担（baseline $${report.baselineCostUsd.toFixed(6)} - memory $${report.memoryCostUsd.toFixed(6)}）\n`,
    );
    if (report.failedRuns.length > 0) {
      process.stdout.write(
        `\n⚠ 失败 ${report.failedRuns.length} 次（超时/网络）：${report.failedRuns.join(", ")}\n`,
      );
    }
    if (options.provider === "mock") {
      process.stdout.write("\n注意：mock provider 成本恒为 0，以上成本类指标无意义；真实数字请加 --provider deepseek\n");
    }
  } finally {
    await rm(baselineDir, { recursive: true, force: true });
    await rm(memoryDir, { recursive: true, force: true });
    delete process.env["AGENT_DATA_DIR"];
  }
}

await main();
