import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import chalk from "chalk";
import { Command } from "commander";

import { streamDiagram } from "../../../application/generate-diagram.ts";
import type { FlowSpec } from "../../../core/types.ts";
import { CliRenderer } from "../renderers/render.ts";

/**
 * A deterministic two-act demo that needs no API key.
 *
 * Act 1 exercises routing-from-scratch, one repair round (an isolated node), and
 * a fabricated "短信告警" step that grounding rejects.
 * Act 2 runs the same business again: memory hits push routing down a tier.
 */
const TEXT_ONE = [
  "用户在收银台提交支付后，系统调用支付网关。",
  "如果网关返回成功，则展示支付成功页面并发送订单确认邮件。",
  "如果失败原因是网络超时，则最多重试 3 次，每次间隔 3 秒。",
  "如果重试 3 次仍然失败，则提示用户稍后再试，并记录失败日志。",
  "如果失败原因不是超时（例如余额不足），则直接提示用户更换支付方式，不重试。",
].join("\n");

const TEXT_TWO = [
  "支付失败重试：用户在收银台提交支付后调用支付网关。",
  "如果网关返回成功，则展示支付成功页面。",
  "如果网络超时，则最多重试 3 次，每次间隔 3 秒。",
  "如果重试 3 次仍然失败，则提示用户稍后再试。",
].join("\n");

const BROKEN: FlowSpec = {
  version: 1,
  kind: "flowchart",
  title: "支付失败重试（初稿）",
  nodes: [
    { id: "start", label: "提交支付", shape: "stadium" },
    { id: "call", label: "调用支付网关" },
    { id: "ok", label: "网关返回成功？", shape: "diamond" },
    { id: "success", label: "展示支付成功页面" },
    { id: "timeout", label: "网络超时？", shape: "diamond" },
    { id: "retry", label: "重试 3 次，间隔 3 秒" },
    { id: "fail", label: "提示用户稍后再试" },
    { id: "sms", label: "失败后触发短信告警" },
    { id: "end", label: "结束", shape: "stadium" },
  ],
  edges: [
    { from: "start", to: "call" },
    { from: "call", to: "ok" },
    { from: "ok", to: "success", label: "是" },
    { from: "ok", to: "timeout", label: "否" },
    { from: "timeout", to: "retry", label: "是" },
    { from: "timeout", to: "fail", label: "否" },
    { from: "retry", to: "call" },
    { from: "fail", to: "end" },
  ],
  meta: { promptVersion: "mock-scripted" },
};

/** Lint defects fixed, but the fabricated step kept: this is what grounding is for. */
const REPAIRED: FlowSpec = {
  ...BROKEN,
  title: "支付失败重试",
  edges: [
    ...BROKEN.edges,
    { from: "fail", to: "sms" },
    { from: "sms", to: "end" },
  ],
  meta: { promptVersion: "mock-scripted" },
};

/** What a clean, memory-assisted second run looks like. */
const CLEAN: FlowSpec = {
  ...BROKEN,
  title: "支付失败重试",
  nodes: BROKEN.nodes.filter((node) => node.id !== "sms"),
  meta: { promptVersion: "mock-scripted" },
};

interface Scenario {
  title: string;
  requirements: string;
  script: FlowSpec[];
  note: string;
}

const SCENARIOS: Scenario[] = [
  {
    title: "场景 1 · 从零生成（校验修复 + 接地拦截幻觉）",
    requirements: TEXT_ONE,
    script: [BROKEN, REPAIRED],
    note: "第 1 轮有孤立节点，修复后被连通；但“短信告警”在需求里并不存在，由接地门控拦下。",
  },
  {
    title: "场景 2 · 同一业务再来一次（记忆命中 → 路由降档）",
    requirements: TEXT_TWO,
    script: [CLEAN],
    note: "相似需求命中上一轮的事实与计划，于是不再需要前沿模型。",
  },
];

export function registerDemoCommand(program: Command): void {
  program
    .command("demo")
    .description("离线演示三个能力（不需要 API key，不花钱）")
    .option("--keep", "保留演示用的临时记忆库，便于检查")
    .action(async (options: { keep?: boolean }) => {
      process.exitCode = await runDemo(options.keep === true);
    });
}

async function runDemo(keep: boolean): Promise<number> {
  const tempRoot = await mkdtemp(join(tmpdir(), "agent-demo-"));
  const previous = process.env["AGENT_DATA_DIR"];
  process.env["AGENT_DATA_DIR"] = tempRoot;

  process.stdout.write(
    `${chalk.bgCyan(chalk.black(" causol demo "))} 离线演示：智慧记忆 / 成本路由 / 幻觉门控\n`,
  );
  process.stdout.write(chalk.dim("数据写在临时目录，不污染你自己的记忆库。\n\n"));

  try {
    for (const [index, scenario] of SCENARIOS.entries()) {
      process.stdout.write(`${chalk.bold(`── ${index + 1}/${SCENARIOS.length} ${scenario.title}`)}\n`);
      process.stdout.write(chalk.dim(`   ${scenario.note}\n\n`));

      // Compact rendering: the demo is a narrative, not a token stream.
      const renderer = new CliRenderer(process.stdout, { showChunks: false });
      let final;

      for await (const event of streamDiagram({
        requirements: scenario.requirements,
        source: "demo",
        provider: "mock",
        script: scenario.script,
      })) {
        if (event.type === "final") {
          final = event;
          continue;
        }
        renderer.handle(event);
      }
      renderer.finish();
      if (final !== undefined) {
        renderer.handle(final);
      }
      process.stdout.write("\n");
    }

    process.stdout.write(
      `${chalk.green("✓ 演示结束")} ${chalk.dim("同一套 core 路径，换成 --provider deepseek 就是真实模型。")}\n`,
    );
    return 0;
  } finally {
    if (keep) {
      process.stdout.write(chalk.dim(`临时数据保留在 ${tempRoot}\n`));
    } else {
      await rm(tempRoot, { recursive: true, force: true });
    }
    if (previous === undefined) delete process.env["AGENT_DATA_DIR"];
    else process.env["AGENT_DATA_DIR"] = previous;
  }
}
