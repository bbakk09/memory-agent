import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

import chalk from "chalk";
import { Command } from "commander";

import {
  chatTurn,
  createChatSession,
  looksLikeEditInstruction,
  type ChatSession,
} from "../../../application/chat.ts";
import { openMemory } from "../../../application/storage/open-memory.ts";
import { resolvePaths } from "../../../application/storage/paths.ts";
import type { EditOp } from "../../../core/diagram/edit.ts";
import type { AgentEvent } from "../../../core/events.ts";
import type { NodeShape } from "../../../core/types.ts";
import { CliRenderer } from "../renderers/render.ts";
import type { ProviderChoice } from "../../../application/generate-diagram.ts";

const SHAPES: readonly NodeShape[] = ["rect", "diamond", "stadium", "cylinder"];

type Parsed =
  | { kind: "skip" }
  | { kind: "narration"; text: string }
  | { kind: "quit" }
  | { kind: "help" }
  | { kind: "show" }
  | { kind: "save"; path?: string }
  | { kind: "memory" }
  | { kind: "resume"; id: string }
  | { kind: "edit"; op: EditOp }
  | { kind: "text"; text: string }
  | { kind: "invalid"; message: string };

const HELP = [
  "直接把需求写出来就会生成流程图，例如：帮我画一个用户注册流程，包含邮箱验证",
  "已有当前图时，直接说修改指令（如「把邮箱验证改成短信验证」）会先解析成编辑操作再改图（解析需一次模型调用）；其他文字按新需求生成。",
  "",
  "  /show                 打印当前流程图（Mermaid）",
  "  /rename <id> <标签>    改节点标签（不调用模型，零成本）",
  "  /shape <id> <形状>     rect | diamond | stadium | cylinder",
  "  /connect <from> <to> [标签]",
  "  /remove <id>           删除节点及其连线",
  "  /resume <diagramId>    恢复历史流程图继续改",
  "  /save [路径]           保存 .mmd",
  "  /memory                本会话与全局记忆概览",
  "  /help                  显示本帮助",
  "  /quit                  退出",
  "",
  "脚本模式里以 # 开头的行会作为旁白打印出来（用于演示提示）。",
].join("\n");

function parseLine(line: string): Parsed {
  const text = line.trim();
  if (text.length === 0) return { kind: "skip" };
  if (text.startsWith("#")) return { kind: "narration", text: text.replace(/^#+\s*/, "") };
  if (!text.startsWith("/")) return { kind: "text", text };

  const [head, ...rest] = text.slice(1).split(/\s+/);
  const command = (head ?? "").toLowerCase();

  switch (command) {
    case "quit":
    case "exit":
    case "q":
      return { kind: "quit" };
    case "help":
    case "?":
      return { kind: "help" };
    case "show":
      return { kind: "show" };
    case "save": {
      const path = rest.join(" ").trim();
      return path.length === 0 ? { kind: "save" } : { kind: "save", path };
    }
    case "memory":
      return { kind: "memory" };
    case "resume": {
      const id = rest[0];
      return id === undefined
        ? { kind: "invalid", message: "用法: /resume <diagramId>" }
        : { kind: "resume", id };
    }
    case "rename": {
      const id = rest[0];
      const label = rest.slice(1).join(" ").trim();
      if (id === undefined || label.length === 0) {
        return { kind: "invalid", message: "用法: /rename <nodeId> <新标签>" };
      }
      return { kind: "edit", op: { kind: "rename", nodeId: id, label } };
    }
    case "shape": {
      const id = rest[0];
      const shape = rest[1];
      if (id === undefined || shape === undefined || !SHAPES.includes(shape as NodeShape)) {
        return { kind: "invalid", message: `用法: /shape <nodeId> <${SHAPES.join("|")}>` };
      }
      return { kind: "edit", op: { kind: "shape", nodeId: id, shape: shape as NodeShape } };
    }
    case "connect": {
      const [from, to, ...labelParts] = rest;
      if (from === undefined || to === undefined) {
        return { kind: "invalid", message: "用法: /connect <from> <to> [标签]" };
      }
      const label = labelParts.join(" ").trim();
      return {
        kind: "edit",
        op: label.length === 0 ? { kind: "connect", from, to } : { kind: "connect", from, to, label },
      };
    }
    case "remove": {
      const id = rest[0];
      return id === undefined
        ? { kind: "invalid", message: "用法: /remove <nodeId>" }
        : { kind: "edit", op: { kind: "remove", nodeId: id } };
    }
    default:
      return { kind: "invalid", message: `未知命令 /${command}，输入 /help 查看可用命令` };
  }
}

function slugify(title: string | null, fallback: string): string {
  if (title === null) return fallback;
  const cleaned = title
    .replace(/^[#\s*\-•]+/u, "")
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return cleaned.length > 0 ? cleaned : fallback;
}

async function renderTurn(
  session: ChatSession,
  parsed: Extract<Parsed, { kind: "text" } | { kind: "edit" }>,
  provider: ProviderChoice,
): Promise<void> {
  const renderer = new CliRenderer(process.stdout, { showChunks: false });
  let final: Extract<AgentEvent, { type: "final" }> | undefined;

  const turn =
    parsed.kind === "edit"
      ? { kind: "edit" as const, op: parsed.op }
      : session.currentDiagramId !== null && looksLikeEditInstruction(parsed.text)
        ? { kind: "nl-edit" as const, instruction: parsed.text }
        : { kind: "generate" as const, requirements: parsed.text };

  for await (const event of chatTurn(session, turn, { provider })) {
    if (event.type === "final") {
      final = event;
      continue;
    }
    renderer.handle(event);
  }
  renderer.finish();
  if (final !== undefined) renderer.handle(final);
}

async function handleMemory(session: ChatSession): Promise<void> {
  const paths = resolvePaths();
  const store = openMemory(session.sessionId, paths);
  try {
    const stats = store.stats();
    process.stdout.write(
      [
        `会话 ${session.sessionId}`,
        `当前图 ${session.currentDiagramId ?? "(无)"}${session.currentTitle === null ? "" : ` — ${session.currentTitle}`}`,
        `本会话编辑 ${session.edits} 次`,
        `记忆 working ${stats.working} / semantic ${stats.semantic} / episodic ${stats.episodic} / procedural ${stats.procedural}`,
      ].join("\n") + "\n",
    );
  } finally {
    store.close();
  }
}

async function handleResume(session: ChatSession, id: string): Promise<boolean> {
  const paths = resolvePaths();
  const store = openMemory(session.sessionId, paths);
  try {
    const record = await store.loadDiagram(id);
    if (record === null) {
      process.stdout.write(chalk.red(`✖ 没有 diagram ${id}\n`));
      return false;
    }
    session.currentDiagramId = record.id;
    session.currentTitle = record.spec.title;
    session.currentMermaid = record.mermaid;
    process.stdout.write(
      chalk.green(`✓ 已恢复 ${record.id}（rev ${record.revision}，${record.spec.nodes.length} 节点）\n`),
    );
    return true;
  } finally {
    store.close();
  }
}

async function handleSave(session: ChatSession, path: string | undefined): Promise<void> {
  if (session.currentMermaid === null) {
    process.stdout.write(chalk.yellow("! 还没有可保存的图\n"));
    return;
  }
  const target = resolve(path ?? join("out", `${slugify(session.currentTitle, "chat")}.mmd`));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, session.currentMermaid, "utf8");
  process.stdout.write(chalk.green(`✓ 已保存 ${target}\n`));
}

async function dispatch(session: ChatSession, parsed: Parsed, provider: ProviderChoice): Promise<boolean> {
  switch (parsed.kind) {
    case "skip":
      return true;
    case "narration":
      process.stdout.write(chalk.dim(`# ${parsed.text}\n`));
      return true;
    case "quit":
      return false;
    case "help":
      process.stdout.write(`${HELP}\n`);
      return true;
    case "show":
      process.stdout.write(
        session.currentMermaid === null ? chalk.dim("(还没有图)\n") : `${session.currentMermaid}\n`,
      );
      return true;
    case "invalid":
      process.stdout.write(chalk.red(`✖ ${parsed.message}\n`));
      return true;
    case "memory":
      await handleMemory(session);
      return true;
    case "resume":
      await handleResume(session, parsed.id);
      return true;
    case "save":
      await handleSave(session, parsed.path);
      return true;
    case "text":
    case "edit":
      await renderTurn(session, parsed, provider);
      return true;
  }
}

export function registerChatCommand(program: Command): void {
  program
    .command("chat")
    .description("交互式会话：会话级记忆，改图不重画")
    .option(
      "--provider <name>",
      "mock | deepseek | openai | custom（脚本模式默认 mock，交互模式默认 deepseek）",
    )
    .option("--script <file>", "按行执行脚本后退出（演示/测试用）")
    .action(async (options: { provider?: string; script?: string }) => {
      process.exitCode = await startChat(options);
    });
}

export interface StartChatOptions {
  provider?: string;
  script?: string;
  /** Print the session header. Bare `causol` already printed a banner. */
  header?: boolean;
}

export async function startChat(options: StartChatOptions): Promise<number> {
  const provider: ProviderChoice =
    (options.provider as ProviderChoice | undefined) ??
    (options.script === undefined ? "deepseek" : "mock");
  const session = createChatSession();

  if (options.header !== false) {
    process.stdout.write(
      `${chalk.bgCyan(chalk.black(" causol chat "))} 会话 ${chalk.dim(session.sessionId)}  ·  /help 查看命令  ·  /quit 退出\n`,
    );
  }

  if (options.script !== undefined) {
    let script: string;
    if (options.script === "-") {
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      script = Buffer.concat(chunks).toString("utf8");
    } else {
      try {
        script = await readFile(resolve(options.script), "utf8");
      } catch {
        process.stderr.write(`${chalk.red("✖")} 读不到脚本 ${options.script}\n`);
        return 2;
      }
    }
    for (const line of script.split(/\r?\n/)) {
      const parsed = parseLine(line);
      if (parsed.kind === "skip") continue;
      if (parsed.kind !== "narration") process.stdout.write(`${chalk.cyan(">")} ${line.trim()}\n`);
      const keepGoing = await dispatch(session, parsed, provider);
      if (!keepGoing) break;
    }
    return 0;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let running = true;
  rl.on("SIGINT", () => {
    rl.close();
    running = false;
  });

  while (running) {
    let line: string;
    try {
      line = await rl.question(chalk.cyan("> "));
    } catch {
      break;
    }
    const parsed = parseLine(line);
    const keepGoing = await dispatch(session, parsed, provider);
    if (!keepGoing) break;
  }
  rl.close();
  process.stdout.write(chalk.dim(`会话结束（${session.edits} 次编辑）。\n`));
  return 0;
}
