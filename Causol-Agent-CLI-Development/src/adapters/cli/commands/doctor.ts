import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import chalk from "chalk";
import { Command } from "commander";

import { listKeys, resolveApiKey } from "../../../application/byok.ts";
import { resolveEmbeddingClient } from "../../../application/embeddings.ts";
import { baseUrlFor } from "../../../application/providers.ts";
import { MEMORY_SCHEMA_VERSION, SqliteMemory } from "../../../application/storage/memory-store.ts";
import { openMemory } from "../../../application/storage/open-memory.ts";
import { resolvePaths } from "../../../application/storage/paths.ts";
import { OpenAiCompatibleProvider } from "../../../core/llm/openai-compat.ts";
import { findBrowser, findMermaidCli } from "../render-svg.ts";

type Status = "ok" | "warn" | "fail";

interface Check {
  name: string;
  status: Status;
  detail: string;
}

const MARK: Record<Status, string> = {
  ok: chalk.green("✓"),
  warn: chalk.yellow("!"),
  fail: chalk.red("✖"),
};

async function writable(dir: string): Promise<boolean> {
  try {
    await mkdir(dir, { recursive: true });
    const probe = join(dir, `.doctor-${process.pid}.tmp`);
    await writeFile(probe, "ok", "utf8");
    await rm(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

async function checkNode(): Promise<Check> {
  const major = Number(process.versions.node.split(".")[0]);
  return {
    name: "Node.js",
    status: major >= 24 ? "ok" : "fail",
    detail: `v${process.versions.node}${major >= 24 ? "" : "（需要 >= 24）"}`,
  };
}

async function checkKeys(probe: boolean): Promise<Check[]> {
  const checks: Check[] = [];
  let rows;
  try {
    rows = await listKeys();
  } catch (error) {
    return [
      {
        name: "密钥库",
        status: "fail",
        detail: error instanceof Error ? error.message : String(error),
      },
    ];
  }

  for (const row of rows) {
    if (row.source === null) {
      checks.push({
        name: `密钥 ${row.provider}`,
        status: "warn",
        detail: `未配置（causol auth add --provider ${row.provider}）`,
      });
      continue;
    }
    checks.push({ name: `密钥 ${row.provider}`, status: "ok", detail: `来源 ${row.source}` });
  }

  if (probe && rows.some((row) => row.source !== null)) {
    for (const row of rows) {
      if (row.source === null) continue;
      try {
        const { key } = await resolveApiKey(row.provider);
        const verifier = new OpenAiCompatibleProvider({
          id: row.provider,
          apiKey: key,
          baseUrl: baseUrlFor(row.provider),
        });
        const models = await verifier.verify();
        checks.push({
          name: `密钥探针 ${row.provider}`,
          status: "ok",
          detail: `远端可用模型 ${models.join(", ")}`,
        });
      } catch (error) {
        checks.push({
          name: `密钥探针 ${row.provider}`,
          status: "fail",
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    }
  } else if (rows.some((row) => row.source !== null)) {
    checks.push({ name: "密钥探针", status: "ok", detail: "跳过（加 --probe 做一次免费远端校验）" });
  }

  return checks;
}

function checkEmbeddings(): Check {
  try {
    const client = resolveEmbeddingClient();
    if (client === undefined) {
      return {
        name: "向量检索",
        status: "ok",
        detail: "未配置（关键词检索；设置 CAUSOL_EMBEDDING_* 或 OPENAI_API_KEY 启用）",
      };
    }
    return { name: "向量检索", status: "ok", detail: `已配置 ${client.model}` };
  } catch (error) {
    return {
      name: "向量检索",
      status: "warn",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

function checkMemory(paths: ReturnType<typeof resolvePaths>): Check[] {
  const checks: Check[] = [];
  let store: SqliteMemory | undefined;
  try {
    store = openMemory("doctor", paths);
    const stats = store.stats();
    checks.push({
      name: "记忆库",
      status: "ok",
      detail: `${paths.memoryDbFile}（working ${stats.working} / semantic ${stats.semantic} / episodic ${stats.episodic} / procedural ${stats.procedural}）`,
    });
    checks.push({
      name: "静态加密",
      status: "ok",
      detail: store.encryptionEnabled()
        ? "已启用（字段级 AES-256-GCM）"
        : "未启用（可选：causol memory encrypt）",
    });
  } catch (error) {
    checks.push({
      name: "记忆库",
      status: "fail",
      detail: error instanceof Error ? error.message : String(error),
    });
  } finally {
    store?.close();
  }

  try {
    const db = new DatabaseSync(paths.memoryDbFile);
    const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as
      | { value: string }
      | undefined;
    db.close();
    const version = Number(row?.value ?? "0");
    checks.push({
      name: "记忆库 schema",
      status: version === MEMORY_SCHEMA_VERSION ? "ok" : "warn",
      detail: `v${version}（当前 CLI 支持 v${MEMORY_SCHEMA_VERSION}）`,
    });
  } catch (error) {
    checks.push({
      name: "记忆库 schema",
      status: "fail",
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  return checks;
}

async function checkSessions(paths: ReturnType<typeof resolvePaths>): Promise<Check> {
  try {
    const files = await readdir(paths.sessionsDir);
    const count = files.filter((file) => file.endsWith(".jsonl")).length;
    return { name: "会话日志", status: "ok", detail: `${paths.sessionsDir}（${count} 个会话）` };
  } catch {
    return { name: "会话日志", status: "warn", detail: `${paths.sessionsDir}（尚无会话）` };
  }
}

function checkRenderer(): Check[] {
  const cli = findMermaidCli();
  const browser = findBrowser();
  return [
    {
      name: "SVG 渲染器",
      status: cli === undefined ? "warn" : "ok",
      detail:
        cli === undefined
          ? "未安装 @mermaid-js/mermaid-cli（.mmd 仍可产出，SVG 不可用）"
          : "已安装 @mermaid-js/mermaid-cli",
    },
    {
      name: "浏览器",
      status: browser === undefined ? "warn" : "ok",
      detail: browser ?? "未找到 Chrome/Edge（SVG 渲染需要）",
    },
  ];
}

/** CJK characters occupy two terminal columns; `padEnd` only counts code units. */
function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    width += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(
      char,
    )
      ? 2
      : 1;
  }
  return width;
}

function padTo(text: string, width: number): string {
  return `${text}${" ".repeat(Math.max(0, width - displayWidth(text)))}`;
}

export function registerDoctorCommand(program: Command): void {
  program
    .command("doctor")
    .description("自检运行环境（Node、密钥、记忆库、渲染器、目录权限）")
    .option("--probe", "额外做一次免费的远端密钥校验（会产生网络请求）")
    .option("--json", "输出 JSON")
    .action(async (options: { probe?: boolean; json?: boolean }) => {
      process.exitCode = await runDoctor(options.probe === true, options.json === true);
    });
}

async function runDoctor(probe: boolean, json: boolean): Promise<number> {
  const paths = resolvePaths();
  const checks: Check[] = [];

  checks.push(await checkNode());
  checks.push({
    name: "平台",
    status: "ok",
    detail: `${process.platform} ${process.arch}`,
  });
  checks.push({
    name: "配置目录",
    status: (await writable(paths.configDir)) ? "ok" : "fail",
    detail: `${paths.configDir}${(await writable(paths.configDir)) ? "" : "（不可写）"}`,
  });
  checks.push({
    name: "数据目录",
    status: (await writable(paths.dataDir)) ? "ok" : "fail",
    detail: `${paths.dataDir}${(await writable(paths.dataDir)) ? "" : "（不可写）"}`,
  });

  checks.push(...(await checkKeys(probe)));
  checks.push(...checkMemory(paths));
  checks.push(checkEmbeddings());
  checks.push(await checkSessions(paths));
  checks.push(...checkRenderer());

  const failures = checks.filter((check) => check.status === "fail").length;
  const warnings = checks.filter((check) => check.status === "warn").length;

  if (json) {
    process.stdout.write(
      `${JSON.stringify({ version: 1, ok: failures === 0, checks }, null, 2)}\n`,
    );
    return failures === 0 ? 0 : 1;
  }

  process.stdout.write(`${chalk.bgCyan(chalk.black(" causol doctor "))}\n\n`);
  const width = Math.max(...checks.map((check) => displayWidth(check.name))) + 2;
  for (const check of checks) {
    process.stdout.write(`  ${MARK[check.status]} ${padTo(check.name, width)}${chalk.dim(check.detail)}\n`);
  }
  process.stdout.write("\n");
  process.stdout.write(
    failures > 0
      ? chalk.red(`✖ ${failures} 项失败，${warnings} 项警告\n`)
      : warnings > 0
        ? chalk.yellow(`✓ 可用，${warnings} 项警告（不影响核心功能）\n`)
        : chalk.green("✓ 全部正常\n"),
  );
  return failures === 0 ? 0 : 1;
}
