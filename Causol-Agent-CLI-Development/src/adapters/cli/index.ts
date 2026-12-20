import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";

import { APP_NAME, renderBanner } from "./brand.ts";
import { registerAuthCommand } from "./commands/auth.ts";
import { registerChatCommand, startChat } from "./commands/chat.ts";
import { registerCostCommand } from "./commands/cost.ts";
import { registerDemoCommand } from "./commands/demo.ts";
import { registerDiagramCommand } from "./commands/diagram.ts";
import { registerDoctorCommand } from "./commands/doctor.ts";
import { registerGroundingCommand } from "./commands/grounding.ts";
import { registerMemoryCommand } from "./commands/memory.ts";
import { registerReplayCommand } from "./commands/replay.ts";

/**
 * Walks up from the current module until it finds package.json, so the same
 * code works from `src/` (dev, via node type stripping) and `dist/` (packed).
 */
function packageVersion(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(dir, "package.json");
    if (existsSync(candidate)) {
      const parsed = JSON.parse(readFileSync(candidate, "utf8")) as { version?: string };
      return parsed.version ?? "0.0.0";
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "0.0.0";
}

export async function runCli(argv: string[]): Promise<void> {
  const program = new Command(APP_NAME);

  program
    .name(APP_NAME)
    .description("把需求文档转换成经过校验的 Mermaid 流程图")
    .version(packageVersion(), "-v, --version", "print the version and exit")
    .option("--no-color", "关闭颜色输出（等价于设置 NO_COLOR=1）");

  registerAuthCommand(program);
  registerDiagramCommand(program);
  registerMemoryCommand(program);
  registerCostCommand(program);
  registerGroundingCommand(program);
  registerReplayCommand(program);
  registerDemoCommand(program);
  registerChatCommand(program);
  registerDoctorCommand(program);

  // Bare invocation behaves like `claude` / `codex` / `mimo`: show the name and
  // drop into the interactive session. Piped input gets help instead of a REPL
  // that would silently wait for a terminal that is not there.
  program.action(async () => {
    process.stdout.write(renderBanner(packageVersion()));
    if (process.stdout.isTTY === true) {
      process.exitCode = await startChat({ header: false });
      return;
    }
    program.outputHelp();
  });

  await program.parseAsync(argv);
}
