import { cancel, confirm, intro, isCancel, log, outro, password, spinner } from "@clack/prompts";
import chalk from "chalk";
import Table from "cli-table3";
import { Command } from "commander";

import {
  ENV_KEY_NAMES,
  PROVIDERS,
  addKey,
  listKeys,
  removeKey,
  type ProviderId,
} from "../../../application/byok.ts";

function resolveProvider(value: string | undefined): ProviderId {
  const provider = (value ?? "deepseek").trim();
  if (!(PROVIDERS as readonly string[]).includes(provider)) {
    throw new Error(`未知 provider: ${provider}（可选: ${PROVIDERS.join(", ")}）`);
  }
  return provider as ProviderId;
}

export function registerAuthCommand(program: Command): void {
  const auth = program.command("auth").description("BYOK 密钥管理");

  auth
    .command("add")
    .description("添加并校验 API Key（输入不回显，加密落盘）")
    .option("--provider <name>", "provider 名称", "deepseek")
    .action(async (options: { provider?: string }) => {
      process.exitCode = await runAdd(options.provider);
    });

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

async function runAdd(providerArg: string | undefined): Promise<number> {
  intro(chalk.bgCyan(chalk.black(" agent auth add ")));

  let provider: ProviderId;
  try {
    provider = resolveProvider(providerArg);
  } catch (error) {
    log.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  const existing = (await listKeys()).find((k) => k.provider === provider);
  if (existing?.source === "vault") {
    log.warn(`${provider} 已存在一份加密密钥（${existing.createdAt ?? "未知时间"}），继续将覆盖它。`);
  }
  if (existing?.source === "env") {
    log.warn(`检测到环境变量 ${ENV_KEY_NAMES[provider]}，它会被 vault 里的密钥覆盖（vault 优先）。`);
  }

  const value = await password({
    message: `粘贴 ${provider} API Key（输入不回显）:`,
    validate: (input) => {
      const trimmed = input?.trim() ?? "";
      if (trimmed.length < 20) return "这个长度不像一个 API Key";
      if (!trimmed.startsWith("sk-")) return "DeepSeek 的 key 以 sk- 开头";
      return undefined;
    },
  });

  if (isCancel(value)) {
    cancel("已取消");
    return 1;
  }

  const spinnerHandle = spinner();
  spinnerHandle.start("向 provider 校验 key...");
  try {
    const { models } = await addKey(provider, String(value));
    spinnerHandle.stop(chalk.green("校验通过，已加密保存"));
    log.success(
      `${provider} 密钥已写入 vault。可用模型: ${models.length > 0 ? models.join(", ") : "(未返回模型列表)"}`,
    );
    log.info(chalk.dim("来源提示: 之后所有命令优先使用 vault 中的密钥，环境变量仅作回退。"));
    outro("完成");
    return 0;
  } catch (error) {
    spinnerHandle.stop(chalk.red("校验失败，未保存"));
    log.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

async function runList(): Promise<number> {
  let rows;
  try {
    rows = await listKeys();
  } catch (error) {
    log.error(`无法读取 vault: ${error instanceof Error ? error.message : String(error)}`);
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
    process.stdout.write(
      chalk.dim(`提示: 运行 agent auth add --provider ${PROVIDERS[0]} 添加密钥\n`),
    );
  }
  return 0;
}

async function runRemove(providerArg: string | undefined): Promise<number> {
  let provider: ProviderId;
  try {
    provider = resolveProvider(providerArg);
  } catch (error) {
    log.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  const answer = await confirm({
    message: `确认删除 vault 中的 ${provider} 密钥？`,
    initialValue: false,
  });
  if (isCancel(answer) || answer !== true) {
    cancel("已取消");
    return 1;
  }

  const removed = await removeKey(provider);
  if (!removed) {
    log.warn(`vault 中没有 ${provider} 的密钥`);
    return 1;
  }
  log.success(`已删除 ${provider} 的密钥`);
  return 0;
}
