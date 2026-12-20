/**
 * Reproduction contract.
 *
 * `pnpm repro` runs the deterministic mock evaluation twice and compares the
 * summary against `eval/expected-mock.json`. If a code change moves any metric,
 * the command fails and prints the difference — so "the numbers in the README"
 * can no longer silently drift, and a contributor can verify a fresh clone in
 * under a minute.
 *
 * Update the golden file intentionally: `pnpm repro -- --update`
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

interface RunSummary {
  doc: string;
  firstRoundClean: boolean;
  rounds: number;
  groundingRate: number;
  memoryHits: number;
  tier: number;
}

interface EvalReport {
  version: number;
  provider: string;
  dataset: string;
  samples: number;
  runs: number;
  failedRuns: string[];
  firstRenderSuccessRate: number;
  avgRepairRounds: number;
  groundingRate: number;
  avgCostPerTask: number;
  memoryHitRate: number;
  memoryNetCost: number;
  totalSpentUsd: number;
  runsDetail: { baseline: RunSummary[]; withMemory: RunSummary[] };
}

interface ReproGolden {
  version: 1;
  provider: "mock";
  samples: number;
  runs: number;
  failedRuns: string[];
  firstRenderSuccessRate: number;
  avgRepairRounds: number;
  groundingRate: number;
  avgCostPerTask: number;
  memoryHitRate: number;
  memoryNetCost: number;
  docs: {
    doc: string;
    firstRoundClean: boolean;
    rounds: number;
    groundingRate: number;
    memoryHits: number;
    tier: number;
  }[];
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const goldenPath = join(root, "eval", "expected-mock.json");
const evalScript = join(root, "src", "eval", "run.ts");

function runMockEval(): ReproGolden {
  const result = spawnSync(process.execPath, [evalScript, "--provider", "mock", "--json"], {
    cwd: root,
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, DEEPSEEK_API_KEY: "" },
  });

  if (result.status !== 0) {
    throw new Error(`mock eval exited with ${result.status}\n${result.stderr}`);
  }

  const report = JSON.parse(result.stdout) as EvalReport;
  return {
    version: 1,
    provider: "mock",
    samples: report.samples,
    runs: report.runs,
    failedRuns: report.failedRuns,
    firstRenderSuccessRate: report.firstRenderSuccessRate,
    avgRepairRounds: report.avgRepairRounds,
    groundingRate: report.groundingRate,
    avgCostPerTask: report.avgCostPerTask,
    memoryHitRate: report.memoryHitRate,
    memoryNetCost: report.memoryNetCost,
    docs: report.runsDetail.withMemory.map((run) => ({
      doc: run.doc,
      firstRoundClean: run.firstRoundClean,
      rounds: run.rounds,
      groundingRate: run.groundingRate,
      memoryHits: run.memoryHits,
      tier: run.tier,
    })),
  };
}

function diff(expected: ReproGolden, actual: ReproGolden): string[] {
  const problems: string[] = [];
  const topKeys = new Set([...Object.keys(expected), ...Object.keys(actual)]) as Set<
    keyof ReproGolden
  >;

  for (const key of topKeys) {
    if (key === "docs") continue;
    const a = expected[key];
    const b = actual[key];
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      problems.push(`  ${String(key)}:\n    expected ${JSON.stringify(a)}\n    actual   ${JSON.stringify(b)}`);
    }
  }

  if (JSON.stringify(expected.docs) !== JSON.stringify(actual.docs)) {
    for (let i = 0; i < Math.max(expected.docs.length, actual.docs.length); i += 1) {
      const a = expected.docs[i];
      const b = actual.docs[i];
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        problems.push(`  docs[${i}]:\n    expected ${JSON.stringify(a)}\n    actual   ${JSON.stringify(b)}`);
      }
    }
  }
  return problems;
}

const args = process.argv.slice(2);
const update = args.includes("--update");

const first = runMockEval();
const second = runMockEval();

if (JSON.stringify(first) !== JSON.stringify(second)) {
  process.stderr.write("✖ 两次运行结果不一致：mock 评测不是确定性的\n");
  process.stderr.write(`${JSON.stringify(first, null, 2)}\n${JSON.stringify(second, null, 2)}\n`);
  process.exit(1);
}

if (update || !existsSync(goldenPath)) {
  writeFileSync(goldenPath, `${JSON.stringify(first, null, 2)}\n`, "utf8");
  process.stdout.write(`✓ 已写入基准文件 ${goldenPath}\n`);
  process.exit(0);
}

const expected = JSON.parse(readFileSync(goldenPath, "utf8")) as ReproGolden;
const problems = diff(expected, first);

if (problems.length > 0) {
  process.stderr.write("✖ 复现结果与基准不一致（eval/expected-mock.json）：\n\n");
  process.stderr.write(`${problems.join("\n")}\n\n`);
  process.stderr.write("若这是有意改动，运行 `pnpm repro -- --update` 并提交新的基准文件。\n");
  process.exit(1);
}

process.stdout.write(
  [
    "✓ 复现通过（两次运行一致）",
    `  docs ${first.samples} · runs ${first.runs} · failed ${first.failedRuns.length}`,
    `  firstRender ${first.firstRenderSuccessRate} · grounding ${first.groundingRate} · memoryHitRate ${first.memoryHitRate}`,
    `  repairRounds ${first.avgRepairRounds} · avgCost ${first.avgCostPerTask} · memoryNetCost ${first.memoryNetCost}`,
    "",
  ].join("\n"),
);
