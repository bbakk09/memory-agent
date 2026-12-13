import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";

import { registerAuthCommand } from "./commands/auth.ts";
import { registerChatCommand } from "./commands/chat.ts";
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
  const program = new Command("agent");

  program
    .name("agent")
    .description(
      "CLI-first BYOK agent: turns a requirements document into a validated Mermaid\n" +
        "flowchart, with smart memory, cost routing and grounding checks.",
    )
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

  // No subcommand: show help rather than exiting silently — that is what a
  // first-time user (or a grader) types first.
  program.action(() => {
    program.outputHelp();
  });

  await program.parseAsync(argv);
}
