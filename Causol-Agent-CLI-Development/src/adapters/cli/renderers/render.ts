/**
 * Event -> terminal.
 *
 * This is the only place in the codebase that knows about colors, box
 * characters, or `process.stdout`. Swap this file for an HTML renderer and the
 * rest of the program is unchanged — that is the whole point of the split.
 */
import chalk from "chalk";

import type { AgentEvent } from "../../../core/events.ts";
import type { CostSummary, FlowSpec, GroundingReport } from "../../../core/types.ts";

export interface RendererOptions {
  /**
   * When true, stream the raw model output token by token. Generation commands
   * keep it on (it is part of the pitch); narrative commands (`demo`, `chat`)
   * turn it off so the screen stays readable and screenshot-friendly.
   */
  showChunks?: boolean;
}

const TIER_LABEL: Record<string, string> = {
  working: "Working",
  semantic: "Semantic",
  episodic: "Episodic",
  procedural: "Procedural",
};

function money(usd: number): string {
  if (usd === 0) return "$0";
  return usd < 0.01 ? `$${usd.toFixed(6)}` : `$${usd.toFixed(4)}`;
}

function padTier(tier: string): string {
  const label = TIER_LABEL[tier] ?? tier;
  return label.padEnd(10, " ");
}

export class CliRenderer {
  private readonly out: NodeJS.WriteStream;
  private readonly showChunks: boolean;
  private streaming = false;
  private chunkHeaderPrinted = false;
  private queryHeaderPrinted = false;
  private progressVisible = false;
  private readonly startTime = Date.now();

  constructor(out: NodeJS.WriteStream = process.stdout, options: RendererOptions = {}) {
    this.out = out;
    this.showChunks = options.showChunks ?? true;
  }

  private endStream(): void {
    if (this.progressVisible) {
      this.out.write("\n");
      this.progressVisible = false;
    }
    if (this.streaming) {
      this.out.write("\n");
      this.streaming = false;
    }
  }

  private step(text: string, mark = "◆"): void {
    this.endStream();
    this.out.write(`${chalk.cyan(mark)} ${text}\n`);
  }

  private line(text: string): void {
    this.endStream();
    this.out.write(`${text}\n`);
  }

  handle(event: AgentEvent): void {
    switch (event.type) {
      case "plan": {
        this.step(`计划: ${event.steps.map((s) => s.title).join(" → ")}`);
        return;
      }
      case "memory-query": {
        if (event.skipped) {
          this.step(`记忆门控... ${chalk.yellow("跳过")}${event.reason ? ` (${event.reason})` : ""}`);
        } else if (!this.queryHeaderPrinted) {
          // One query event per tier; the header should appear once.
          this.queryHeaderPrinted = true;
          this.step("记忆检索...");
        }
        return;
      }
      case "memory-hit": {
        this.line(`    ${chalk.bold(padTier(event.tier))} ${event.items.length} 条`);
        for (const item of event.items.slice(0, 5)) {
          const score = item.score === undefined ? "" : ` (${item.score.toFixed(2)})`;
          this.line(`      · ${item.content}${chalk.dim(score)}`);
        }
        this.line(`    ${chalk.dim(`检索成本: ${money(0)}`)}`);
        return;
      }
      case "memory-write": {
        const parts = event.written.map((w) => `${padTier(w.tier).trim()} +${w.count}`);
        this.step(`写入记忆... ${parts.join(" · ")}`);
        return;
      }
      case "routing": {
        const d = event.decision;
        this.step(`路由决策... Tier ${d.tier} → ${chalk.bold(d.model)}`);
        this.line(`    ${chalk.dim(`理由: ${d.reason}`)}`);
        this.line(`    ${chalk.dim(`预估: ${money(d.estimatedCostUsd)}`)}`);
        return;
      }
      case "generate-chunk": {
        if (this.progressVisible) {
          this.out.write("\n");
          this.progressVisible = false;
        }
        if (!this.chunkHeaderPrinted) {
          this.step("生成 FlowSpec...");
          this.chunkHeaderPrinted = true;
        }
        if (this.showChunks) {
          this.streaming = true;
          this.out.write(chalk.dim(event.content));
        }
        return;
      }
      case "ir-ready": {
        const spec = event.spec as FlowSpec;
        this.endStream();
        this.step(`IR 就绪：${spec.nodes.length} 节点 / ${spec.edges.length} 边`);
        return;
      }
      case "progress": {
        // Heartbeat: the model may think for a minute without emitting any
        // visible answer, and a frozen screen reads as a crash.
        if (this.out.isTTY !== true) return;
        const parts = [`${(event.elapsedMs / 1000).toFixed(1)}s`];
        if (event.reasoningChars > 0) parts.push(`思考 ${event.reasoningChars} 字`);
        if (event.contentChars > 0) parts.push(`输出 ${event.contentChars} 字`);
        this.out.write(`\r${chalk.dim(`  … 等待模型 ${parts.join(" · ")}`)}\u001b[K`);
        this.progressVisible = true;
        return;
      }
      case "validation": {
        this.chunkHeaderPrinted = false;
        const lint =
          event.lintIssues.length === 0
            ? chalk.green("lint ✓")
            : event.willRepair === false
              ? chalk.yellow(`lint: ${event.lintIssues.length} 个问题（已达修复上限，按当前结果继续）`)
              : chalk.yellow(`lint: ${event.lintIssues.length} 个问题 → 修复`);
        const syntax = event.syntaxOk ? chalk.green("语法 ✓") : chalk.red("语法 ✗");
        this.step(`验证... 第 ${event.round} 轮: ${syntax} | ${lint}`);
        for (const issue of event.errors.slice(0, 4)) {
          this.line(`    ${chalk.red("✖")} ${issue.code}: ${issue.message}`);
        }
        for (const issue of event.lintIssues.slice(0, 4)) {
          this.line(`    ${chalk.yellow("!")} ${issue.code}: ${issue.message}`);
        }
        return;
      }
      case "grounding": {
        this.renderGrounding(event.report);
        return;
      }
      case "cost-tick": {
        return; // folded into the final summary; printing per tick is noise
      }
      case "render": {
        this.step(`已渲染: ${event.svgPath ?? event.mmdPath}`);
        return;
      }
      case "final": {
        this.renderFinal(event.result.id, event.result.artifacts, event.costSummary);
        return;
      }
      case "error": {
        this.endStream();
        this.out.write(`${chalk.red("✖")} [${event.code}] ${event.message}\n`);
        return;
      }
    }
  }

  private renderGrounding(report: GroundingReport): void {
    this.step("接地校验...");
    this.line(
      `    声明 ${report.claims.length} 条 | 已支持 ${report.supportedCount} 条 | 未支持 ${report.unsupportedCount} 条`,
    );
    const rate = (report.rate * 100).toFixed(1);
    const verdict = report.passed ? chalk.green("PASS") : chalk.red("FAIL");
    this.line(`    接地率: ${rate}% | 门控: ${verdict} (阈值 ${(report.threshold * 100).toFixed(0)}%)`);
    for (const claim of report.unsupportedClaims) {
      this.line(`    ${chalk.yellow("⚠")} 未支持: "${claim.text}" — ${claim.reason ?? "无依据"}`);
    }
  }

  private renderFinal(
    id: string,
    artifacts: { mmdPath: string; svgPath?: string } | undefined,
    cost: CostSummary,
  ): void {
    this.endStream();
    const seconds = ((Date.now() - this.startTime) / 1000).toFixed(1);
    this.out.write(`${chalk.dim("─".repeat(60))}\n`);
    this.out.write(`${chalk.green("✓ 完成")}  diagram ${chalk.dim(id)}  ${chalk.dim(`${seconds}s`)}\n`);
    if (artifacts !== undefined) {
      this.out.write(`         文件:   ${artifacts.mmdPath}\n`);
      if (artifacts.svgPath !== undefined) {
        this.out.write(`         预览:   ${artifacts.svgPath}\n`);
      }
    }
    this.out.write(`${chalk.dim("成本明细")}\n`);
    this.out.write(
      `  检索 ${money(cost.retrievalUsd)} · 生成 ${money(cost.generationUsd)} · ` +
        `校验 ${money(cost.validationUsd)} · 记忆写入 ${money(cost.memoryWriteUsd)}\n`,
    );
    const budget =
      cost.budgetUsd === undefined
        ? ""
        : ` / 预算 ${money(cost.budgetUsd)} (${((cost.totalUsd / cost.budgetUsd) * 100).toFixed(0)}%)`;
    const source =
      cost.source === "mock"
        ? chalk.yellow(" [mock: 未调用真实模型]")
        : cost.source === "local"
          ? chalk.cyan(" [本地编辑: 未调用模型]")
          : "";
    this.out.write(
      `  合计 ${chalk.bold(money(cost.totalUsd))}${budget}  tokens ${cost.tokens.input}/${cost.tokens.output}${source}\n`,
    );
    this.out.write(`${chalk.dim("─".repeat(60))}\n`);
  }

  finish(): void {
    this.endStream();
  }
}
