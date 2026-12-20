/**
 * Where the agent keeps its state, and how it protects it.
 *
 * Windows:  %APPDATA%\agent\            (roaming config + secrets)
 *           %LOCALAPPDATA%\agent\       (SQLite memory, session logs)
 * POSIX:    $XDG_CONFIG_HOME/agent/  and  $XDG_DATA_HOME/agent/
 *
 * Filesystem concerns live here, never in core.
 */
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";

import type { BlobStore } from "../../core/byok/vault.ts";

export interface AgentPaths {
  configDir: string;
  dataDir: string;
  credentialsFile: string;
  masterKeyFile: string;
  memoryDbFile: string;
  sessionsDir: string;
  outDir: string;
}

function envDir(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim().length === 0 ? undefined : value.trim();
}

export function resolvePaths(options: { outDir?: string } = {}): AgentPaths {
  const isWindows = platform() === "win32";
  const appData = envDir("APPDATA");
  const localAppData = envDir("LOCALAPPDATA");
  const configRoot = envDir("XDG_CONFIG_HOME") ?? join(homedir(), ".config");
  const dataRoot = envDir("XDG_DATA_HOME") ?? join(homedir(), ".local", "share");

  const configDir = isWindows && appData !== undefined ? join(appData, "agent") : join(configRoot, "agent");
  const dataDirOverride = envDir("AGENT_DATA_DIR");
  const dataDir =
    dataDirOverride ??
    (isWindows && localAppData !== undefined ? join(localAppData, "agent") : join(dataRoot, "agent"));

  return {
    configDir,
    dataDir,
    credentialsFile: join(configDir, "credentials.json"),
    masterKeyFile: join(configDir, "master.key"),
    memoryDbFile: join(dataDir, "memory.db"),
    sessionsDir: join(dataDir, "sessions"),
    outDir: options.outDir ?? join(process.cwd(), "out"),
  };
}

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

/** A BlobStore backed by a single file, with restrictive permissions. */
export function fileStore(file: string): BlobStore {
  return {
    async read() {
      try {
        return await readFile(file, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async write(data) {
      await ensureDir(dirname(file));
      await writeFile(file, data, { encoding: "utf8", mode: 0o600 });
      await hardenFile(file);
    },
  };
}

/**
 * Best-effort permission hardening. `chmod` is largely a no-op on Windows, so we
 * rely on ACL inheritance being restrictive by default under %APPDATA%.
 */
export async function hardenFile(file: string): Promise<void> {
  try {
    await chmod(file, 0o600);
  } catch {
    // Windows: not fatal, ACLs from the parent directory still apply.
  }
}

/** Reads the 32-byte master key, creating it on first use. */
export async function loadOrCreateMasterKey(masterKeyFile: string): Promise<Buffer> {
  try {
    const raw = await readFile(masterKeyFile, "utf8");
    const decoded = Buffer.from(raw.trim(), "base64");
    if (decoded.length === 32) return decoded;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const key = randomBytes(32);
  await ensureDir(dirname(masterKeyFile));
  await writeFile(masterKeyFile, `${key.toString("base64")}\n`, { encoding: "utf8", mode: 0o600 });
  await hardenFile(masterKeyFile);
  return key;
}

/** Synchronous twin of `loadOrCreateMasterKey`, for SQLite open paths. */
export function loadOrCreateMasterKeySync(masterKeyFile: string): Buffer {
  const existing = readMasterKeySync(masterKeyFile);
  if (existing !== null) return existing;

  const key = randomBytes(32);
  mkdirSync(dirname(masterKeyFile), { recursive: true });
  writeFileSync(masterKeyFile, `${key.toString("base64")}\n`, { encoding: "utf8", mode: 0o600 });
  return key;
}

/** Reads an existing master key; returns null when absent or malformed. */
export function readMasterKeySync(masterKeyFile: string): Buffer | null {
  try {
    const raw = readFileSync(masterKeyFile, "utf8");
    const decoded = Buffer.from(raw.trim(), "base64");
    return decoded.length === 32 ? decoded : null;
  } catch {
    return null;
  }
}
