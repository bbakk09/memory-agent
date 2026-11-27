/**
 * Optional SVG rendering via @mermaid-js/mermaid-cli.
 *
 * Kept out of the critical path: `.mmd` is always produced, the SVG is a bonus.
 * The package is an optionalDependency and needs a browser; we point puppeteer
 * at the system Chrome/Edge instead of downloading one, which is what makes
 * "install once, works offline-ish" true on a fresh machine.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const BROWSER_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

export function findBrowser(): string | undefined {
  const fromEnv = process.env["PUPPETEER_EXECUTABLE_PATH"];
  if (fromEnv !== undefined && existsSync(fromEnv)) return fromEnv;
  return BROWSER_CANDIDATES.find((candidate) => existsSync(candidate));
}

/** Resolves the mermaid-cli entry point, or undefined when it is not installed. */
export function findMermaidCli(): string | undefined {
  // Prefer the package's own bin field: its `exports` map hides deep paths, so
  // resolving "./src/cli.js" directly would fail on a modern resolver.
  try {
    const main = require.resolve("@mermaid-js/mermaid-cli");
    const cli = join(dirname(main), "cli.js");
    if (existsSync(cli)) return cli;
  } catch {
    // package not installed
  }

  for (const candidate of ["@mermaid-js/mermaid-cli/src/cli.js", "@mermaid-js/mermaid-cli/dist/cli.js"]) {
    try {
      return require.resolve(candidate);
    } catch {
      // try next shape
    }
  }
  return undefined;
}

export interface RenderOutcome {
  ok: boolean;
  message: string;
}

export async function renderSvg(mmdPath: string, svgPath: string): Promise<RenderOutcome> {
  const cli = findMermaidCli();
  if (cli === undefined) {
    return {
      ok: false,
      message:
        "未安装 @mermaid-js/mermaid-cli（可选依赖）。安装后可生成 SVG:\n" +
        "    pnpm add -D @mermaid-js/mermaid-cli",
    };
  }

  const browser = findBrowser();
  const tempDir = await mkdtemp(join(tmpdir(), "agent-mmdc-"));
  const puppeteerConfig = join(tempDir, "puppeteer.json");
  await writeFile(
    puppeteerConfig,
    JSON.stringify({
      ...(browser === undefined ? {} : { executablePath: browser }),
      args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
    }),
    "utf8",
  );

  try {
    const exitCode = await new Promise<number>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [cli, "-i", mmdPath, "-o", svgPath, "-p", puppeteerConfig, "--quiet"],
        { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: "1" } },
      );
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0 && stderr.trim().length > 0) {
          process.stderr.write(stderr.slice(-800));
        }
        resolve(code ?? 1);
      });
    });

    if (exitCode !== 0) return { ok: false, message: `mmdc 退出码 ${exitCode}` };
    return { ok: true, message: svgPath };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
