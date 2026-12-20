import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

import chalk from "chalk";
import { Command } from "commander";

import { MissingKeyError } from "../../../application/byok.ts";
import {
  streamDiagram,
  type DiagramRequest,
  type ProviderChoice,
} from "../../../application/generate-diagram.ts";
import type { AgentEvent } from "../../../core/events.ts";
import type {
  CostSummary,
  DiagramKind,
  DiagramResult,
  GroundingReport,
  ValidationReport,
} from "../../../core/types.ts";
import { renderSvg } from "../render-svg.ts";
import { CliRenderer } from "../renderers/render.ts";

const KINDS: readonly DiagramKind[] = ["flowchart", "sequence", "state"];

interface GenerateCliOptions {
  from: string;
  type: string;
  provider: string;
  budget?: string;
  memory: boolean;
  groundingGate?: boolean;
  groundingThreshold?: string;
  json?: boolean;
  out?: string;
  render: boolean;
}

interface Input {
  text: string;
  source: string;
}

function readInput(from: string): Input {
  // `-` means stdin: paste a whole document or pipe the clipboard in.
  if (from === "-") {
    return { text: readFileSync(0, "utf8"), source: "stdin" };
  }
  const candidate = resolve(from);
  const looksLikePath = /[\\/]/.test(from) || extname(from).length > 0;
  if (looksLikePath && existsSync(candidate)) {
    return { text: readFileSync(candidate, "utf8"), source: from };
  }
  return { text: from, source: "inline" };
}

function slugify(title: string, fallback: string): string {
  const cleaned = title
    .replace(/^[#\s*\-•]+/u, "")
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function registerDiagramCommand(program: Command): void {
  const diagram = program.command("diagram").description("流程图相关命令");

  diagram
    .command("generate")
    .description("从需求文本生成流程图（FlowSpec → Mermaid）")
    .requiredOption("--from <text>", "需求文本，或一个 .md/.txt 文件路径")
    .option("--type <kind>", `图类型: ${KINDS.join(" | ")}`, "flowchart")
    .option("--provider <name>", "mock | deepseek | openai | custom", "deepseek")
    .option("--budget <usd>", "单任务成本上限（美元）")
    .option("--no-memory", "跳过记忆检索（调试用）")
    .option("--grounding-gate", "接地率不达标时失败退出，而不是只报告")
    .option("--grounding-threshold <percent>", "接地阈值（0-100，默认 85）")
    .option("--json", "输出机器可读 JSON（stdout 只含 JSON）")
    .option("--out <dir>", "产物目录，默认 ./out")
    .option("--no-render", "只产出 .mmd，不调用 mmdc 生成 SVG")
    .action(async (options: GenerateCliOptions) => {
      const exitCode = await runGenerate(options);
      if (exitCode !== 0) process.exitCode = exitCode;
    });
}

async function runGenerate(options: GenerateCliOptions): Promise<number> {
  const input = readInput(options.from);
  if (input.text.trim().length === 0) {
    process.stderr.write(`${chalk.red("✖")} --from 是空的\n`);
    return 2;
  }

  const kind = KINDS.includes(options.type as DiagramKind)
    ? (options.type as DiagramKind)
    : "flowchart";

  const budget = options.budget === undefined ? undefined : Number(options.budget);
  if (budget !== undefined && (!Number.isFinite(budget) || budget <= 0)) {
    process.stderr.write(`${chalk.red("✖")} --budget 必须是正数（美元）\n`);
    return 2;
  }

  let groundingThreshold: number | undefined;
  if (options.groundingThreshold !== undefined) {
    const percent = Number(options.groundingThreshold);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      process.stderr.write(`${chalk.red("✖")} --grounding-threshold 需在 0-100 之间\n`);
      return 2;
    }
    groundingThreshold = percent / 100;
  }

  const request: DiagramRequest = {
    requirements: input.text,
    source: input.source,
    kind,
    provider: options.provider as ProviderChoice,
    noMemory: !options.memory,
    ...(budget === undefined ? {} : { budgetUsd: budget }),
    ...(options.groundingGate === true ? { groundingGate: true } : {}),
    ...(groundingThreshold === undefined ? {} : { groundingThreshold }),
  };

  const renderer = new CliRenderer();
  const events: AgentEvent[] = [];
  let result: DiagramResult | undefined;
  let cost: CostSummary | undefined;
  let grounding: GroundingReport | undefined;
  let validation: ValidationReport | undefined;
  let failure: { code: string; message: string } | undefined;

  try {
    for await (const event of streamDiagram(request)) {
      events.push(event);
      if (event.type === "final") {
        result = event.result;
        cost = event.costSummary;
      } else if (event.type === "grounding") {
        grounding = event.report;
      } else if (event.type === "validation") {
        validation = event;
      } else if (event.type === "error") {
        failure = { code: event.code, message: event.message };
      }
      // `final` is rendered once, after artifacts exist — rendering it here
      // would print the cost box before the file paths are known.
      if (options.json !== true && event.type !== "final") renderer.handle(event);
    }
  } catch (error) {
    if (error instanceof MissingKeyError) {
      process.stderr.write(`\n${chalk.red("✖")} ${error.message}\n`);
      return 2;
    }
    process.stderr.write(`\n${chalk.red("✖")} ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  renderer.finish();

  if (failure !== undefined || result === undefined || cost === undefined) {
    if (options.json === true) {
      process.stdout.write(
        `${JSON.stringify({ version: 1, error: failure ?? { code: "E_UNKNOWN", message: "生成失败" } }, null, 2)}\n`,
      );
    }
    return 2;
  }

  const outDir = resolve(options.out ?? join(process.cwd(), "out"));
  await mkdir(outDir, { recursive: true });
  const slug = slugify(result.spec.title, result.id);
  const mmdPath = join(outDir, `${slug}.mmd`);
  await writeFile(mmdPath, result.mermaid, "utf8");

  const artifacts: { mmdPath: string; svgPath?: string } = { mmdPath };
  if (options.render) {
    const svgPath = join(outDir, `${slug}.svg`);
    const outcome = await renderSvg(mmdPath, svgPath);
    if (outcome.ok) {
      artifacts.svgPath = svgPath;
      if (options.json !== true) renderer.handle({ type: "render", mmdPath, svgPath });
    } else if (options.json !== true) {
      process.stderr.write(`${chalk.yellow("!")} SVG 未生成: ${outcome.message}\n`);
    }
  }

  const withArtifacts: DiagramResult = { ...result, artifacts };

  if (options.json === true) {
    const payload = {
      version: 1,
      diagram: {
        id: withArtifacts.id,
        title: withArtifacts.spec.title,
        kind: withArtifacts.spec.kind,
        mermaid: withArtifacts.mermaid,
        files: artifacts,
      },
      grounding: grounding ?? null,
      validation: validation ?? null,
      costSummary: cost,
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    renderer.handle({ type: "final", result: withArtifacts, costSummary: cost });
  }

  return 0;
}
