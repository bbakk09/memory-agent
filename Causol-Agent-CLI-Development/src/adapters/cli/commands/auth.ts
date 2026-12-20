import { cancel, confirm, intro, isCancel, log, outro, password, spinner } from "@clack/prompts";
import chalk from "chalk";
import Table from "cli-table3";
import { Command } from "commander";

import {
  ENV_KEY_NAMES,
  PROVIDERS,
  addKey,
  keyFormatOk,
  listKeys,
  removeKey,
  sanitizeKey,
  type ProviderId,
} from "../../../application/byok.ts";
import { readClipboard } from "../clipboard.ts";

function resolveProvider(value: string | undefined): ProviderId {
  const provider = (value ?? "deepseek").trim();
  if (!(PROVIDERS as readonly string[]).includes(provider)) {
    throw new Error(`未知 provider: ${provider}（可选: ${PROVIDERS.join(", ")}）`);
  }
  return provider as ProviderId;
}

/** Plain-text reporter for non-TTY use (pipes, CI), matching the clack path 1:1. */
const plainLog = {
  info: (message: string) => process.stdout.write(`${message}\n`),
  warn: (message: string) => process.stdout.write(`${chalk.yellow("!")} ${message}\n`),
  success: (message: string) => process.stdout.write(`${chalk.green("✓")} ${message}\n`),
  error: (message: string) => process.stderr.write(`${chalk.red("✖")} ${message}\n`),
};

export function registerAuthCommand(program: Command): void {
  const auth = program.command("auth").description("BYOK 密钥管理");

  auth
    .command("add")
    .description("添加并校验 API Key（三种粘贴方式：交互、剪贴板、stdin）")
    .option("--provider <name>", "provider 名称", "deepseek")
    .option("--key <value>", "直接给出 key（会留在 shell 历史里，优先用 --from-clipboard）")
    .option("--from-clipboard", "从系统剪贴板读取 key")
    .option("--key-stdin", "从标准输入读取 key（CI/脚本用）")
    .action(
      async (options: {
        provider?: string;
        key?: string;
        fromClipboard?: boolean;
        keyStdin?: boolean;
      }) => {
        process.exitCode = await runAdd(options.provider, {
          ...(options.key === undefined ? {} : { key: options.key }),
          fromClipboard: options.fromClipboard === true,
          keyStdin: options.keyStdin === true,
        });
      },
    );

  auth
    .command("list")
    .description("列出已配置的密钥及来源")
    .action(async () => {
      process.exitCode = await runList();
    });

  auth
    .command("remove")
    .description("删除本地保存的密钥")
    .option("--provider <name>", "provider 名称", "deepseek")
    .action(async (options: { provider?: string }) => {
      process.exitCode = await runRemove(options.provider);
    });
}

async function readKeyFromStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

interface KeyInput {
  key?: string;
  fromClipboard: boolean;
  keyStdin: boolean;
}

async function runAdd(providerArg: string | undefined, input: KeyInput): Promise<number> {
  const interactive =
    input.key === undefined && !input.keyStdin && !input.fromClipboard && process.stdout.isTTY === true;
  const say = interactive
    ? { info: log.info, warn: log.warn, success: log.success, error: log.error }
    : plainLog;

  if (interactive) intro(chalk.bgCyan(chalk.black(" causol auth add ")));

  let provider: ProviderId;
  try {
    provider = resolveProvider(providerArg);
  } catch (error) {
    say.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  const existing = (await listKeys()).find((key) => key.provider === provider);
  if (existing?.source === "vault") {
    say.warn(`${provider} 已存在一份加密密钥（${existing.createdAt ?? "未知时间"}），继续将覆盖它。`);
  }
  if (existing?.source === "env") {
    say.warn(`检测到环境变量 ${ENV_KEY_NAMES[provider]}，它会被 vault 里的密钥覆盖（vault 优先）。`);
  }

  let raw: string | symbol | undefined;
  if (input.key !== undefined) {
    say.warn("--key 会把密钥写进 shell 历史；更安全的是 --from-clipboard 或交互输入。");
    raw = input.key;
  } else if (input.fromClipboard) {
    const clip = readClipboard();
    if (clip === undefined) {
      say.error("读不到剪贴板内容（系统剪贴板为空，或缺少 Get-Clipboard/pbpaste/wl-paste）");
      return 2;
    }
    raw = clip;
  } else if (input.keyStdin) {
    raw = await readKeyFromStdin();
  } else {
    raw = await password({
      message: `粘贴 ${provider} API Key（输入不回显，可直接 Ctrl+V）:`,
      validate: (value) => {
        const cleaned = sanitizeKey(value ?? "");
        if (!keyFormatOk(provider, cleaned)) {
          return provider === "custom"
            ? "自定义端点的 key 至少需要 8 个字符"
            : "DeepSeek/OpenAI 的 key 形如 sk-...（粘贴内容已自动清理引号与换行）";
        }
        return undefined;
      },
    });
  }

  if (isCancel(raw)) {
    cancel("已取消");
    return 1;
  }
  if (typeof raw !== "string") {
    say.error("没有读到 key");
    return 2;
  }

  const value = sanitizeKey(raw);
  if (!keyFormatOk(provider, value)) {
    say.error(
      provider === "custom"
        ? "自定义端点的 key 至少需要 8 个字符"
        : "这不像一个 API Key（应形如 sk-...，长度 20 以上）",
    );
    return 2;
  }

  const spinnerHandle = interactive ? spinner() : undefined;
  spinnerHandle?.start("向 provider 校验 key...");

  try {
    const result = await addKey(provider, value);
    spinnerHandle?.stop(chalk.green("校验通过，已加密保存"));
    say.success(
      `${provider} 密钥已写入 vault。可用模型: ${result.models.length > 0 ? result.models.join(", ") : "(未返回模型列表)"}`,
    );
    say.info(chalk.dim("来源提示: 之后所有命令优先使用 vault 中的密钥，环境变量仅作回退。"));
    if (interactive) outro("完成");
    return 0;
  } catch (error) {
    spinnerHandle?.stop(chalk.red("校验失败，未保存"));
    say.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

async function runList(): Promise<number> {
  let rows;
  try {
    rows = await listKeys();
  } catch (error) {
    process.stderr.write(
      `${chalk.red("✖")} 无法读取 vault: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }

  const table = new Table({
    head: ["provider", "状态", "来源", "写入时间"],
    style: { head: [], border: [] },
  });

  for (const row of rows) {
    table.push([
      row.provider,
      row.source === null ? chalk.dim("未配置") : chalk.green("生效"),
      row.source ?? "-",
      row.createdAt ?? "-",
    ]);
  }

  process.stdout.write(`${table.toString()}\n`);
  if (rows.every((row) => row.source === null)) {
    process.stdout.write(chalk.dim(`提示: 运行 causol auth add --provider ${PROVIDERS[0]} 添加密钥\n`));
  }
  return 0;
}

async function runRemove(providerArg: string | undefined): Promise<number> {
  let provider: ProviderId;
  try {
    provider = resolveProvider(providerArg);
  } catch (error) {
    plainLog.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  if (process.stdout.isTTY === true) {
    const answer = await confirm({
      message: `确认删除 vault 中的 ${provider} 密钥？`,
      initialValue: false,
    });
    if (isCancel(answer) || answer !== true) {
      cancel("已取消");
      return 1;
    }
  }

  const removed = await removeKey(provider);
  if (!removed) {
    plainLog.warn(`vault 中没有 ${provider} 的密钥`);
    return 1;
  }
  plainLog.success(`已删除 ${provider} 的密钥`);
  return 0;
}
