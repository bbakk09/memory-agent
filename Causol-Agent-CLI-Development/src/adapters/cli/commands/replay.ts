import chalk from "chalk";
import { Command } from "commander";

import { resolvePaths } from "../../../application/storage/paths.ts";
import { readSession } from "../../../application/storage/session-log.ts";
import type { AgentEvent } from "../../../core/events.ts";
import { CliRenderer } from "../renderers/render.ts";

type FinalEvent = Extract<AgentEvent, { type: "final" }>;

export function registerReplayCommand(program: Command): void {
  program
    .command("replay")
    .description("重放已记录的会话（零 token，用于演示与排障）")
    .requiredOption("--session <id>", "会话 id")
    .option("--json", "输出原始事件流 JSONL")
    .option("--fast", "不模拟流式间隔，一次打完")
    .action(async (options: { session: string; json?: boolean; fast?: boolean }) => {
      process.exitCode = await runReplay(options);
    });
}

async function runReplay(options: {
  session: string;
  json?: boolean;
  fast?: boolean;
}): Promise<number> {
  const paths = resolvePaths();
  let session;
  try {
    session = await readSession(paths.sessionsDir, options.session);
  } catch {
    process.stderr.write(`${chalk.red("✖")} 找不到会话 ${options.session}\n`);
    return 2;
  }

  if (options.json === true) {
    for (const envelope of session.envelopes) {
      process.stdout.write(`${JSON.stringify(envelope)}\n`);
    }
    return 0;
  }

  const renderer = new CliRenderer();
  let finalEvent: FinalEvent | undefined;

  for (const envelope of session.envelopes) {
    if (envelope.event.type === "final") {
      finalEvent = envelope.event;
      continue;
    }
    renderer.handle(envelope.event);
    if (options.fast !== true && envelope.event.type === "generate-chunk") {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  }
  renderer.finish();

  if (finalEvent !== undefined) renderer.handle(finalEvent);
  process.stdout.write(chalk.dim(`\n重放会话 ${session.sessionId}（${session.envelopes.length} 个事件）\n`));
  return 0;
}
