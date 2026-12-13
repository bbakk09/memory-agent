/**
 * BYOK: key resolution order, verification, and storage.
 *
 * Resolution order is fixed and visible in `causol auth list`:
 *   1. encrypted vault (what `causol auth add` writes)
 *   2. environment variable (developer / CI shortcut)
 * Nothing else is consulted — no config file, no CLI flag — so "where did this
 * key come from?" always has exactly one answer.
 */
import { KeyVault, maskKey } from "../core/byok/vault.ts";
import { DeepSeekProvider } from "../core/llm/deepseek.ts";
import { fileStore, loadOrCreateMasterKey, resolvePaths } from "./storage/paths.ts";

export const PROVIDERS = ["deepseek"] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export const ENV_KEY_NAMES: Record<ProviderId, string> = {
  deepseek: "DEEPSEEK_API_KEY",
};

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDERS as readonly string[]).includes(value);
}

export class MissingKeyError extends Error {
  readonly provider: string;
  constructor(provider: ProviderId) {
    super(
      `没有找到 ${provider} 的 API Key。\n` +
        `  causol auth add --provider ${provider}\n` +
        `或临时设置环境变量 ${ENV_KEY_NAMES[provider]}`,
    );
    this.name = "MissingKeyError";
    this.provider = provider;
  }
}

/**
 * Cleans a key that came from a human: clipboard, terminal paste, env file or
 * shell history all add noise. Terminal "bracketed paste" wraps content in
 * ESC[200~ ... ESC[201~, copy buttons add quotes, and heredocs add newlines —
 * none of that belongs in the stored secret.
 */
export function sanitizeKey(raw: string): string {
  return (
    raw
      // bracketed paste markers and any other ANSI escape sequence
      .replace(/\u001b\[[0-9;]*[A-Za-z~]/g, "")
      // a pasted "Bearer sk-..." header is a common copy-paste artefact
      .replace(/^\s*bearer\s+/i, "")
      // surrounding quotes from "copy" buttons
      .replace(/^["'`\s]+|["'`\s]+$/g, "")
      // any inner whitespace/newlines (line-wrapped keys)
      .replace(/\s+/g, "")
  );
}

/** True when the string looks like a provider API key after sanitisation. */
export function looksLikeKey(candidate: string): boolean {
  return /^sk-[A-Za-z0-9_-]{16,}$/.test(candidate);
}

async function openVault(): Promise<KeyVault> {
  const paths = resolvePaths();
  const masterKey = await loadOrCreateMasterKey(paths.masterKeyFile);
  return new KeyVault(fileStore(paths.credentialsFile), masterKey);
}

export interface ResolvedKey {
  key: string;
  source: "vault" | "env";
}

export async function resolveApiKey(provider: ProviderId): Promise<ResolvedKey> {
  const vault = await openVault();
  const stored = await vault.get(provider);
  if (stored !== null) return { key: stored, source: "vault" };

  const envName = ENV_KEY_NAMES[provider];
  const fromEnv = process.env[envName];
  if (fromEnv !== undefined && fromEnv.trim().length > 0) {
    return { key: fromEnv.trim(), source: "env" };
  }
  throw new MissingKeyError(provider);
}

export interface AddKeyResult {
  models: string[];
}

/** Verifies the key against the provider *before* storing it. */
export async function addKey(provider: ProviderId, apiKey: string): Promise<AddKeyResult> {
  const cleaned = sanitizeKey(apiKey);
  if (!looksLikeKey(cleaned)) {
    throw new Error("这不像一个 API Key（应形如 sk-...，长度 20 以上）");
  }
  const probe = new DeepSeekProvider({ apiKey: cleaned });
  const models = await probe.verify();
  const vault = await openVault();
  await vault.set(provider, cleaned);
  return { models };
}

export interface KeyStatus {
  provider: ProviderId;
  source: "vault" | "env" | null;
  masked: string | null;
  createdAt: string | null;
}

export async function listKeys(): Promise<KeyStatus[]> {
  const vault = await openVault();
  const stored = await vault.list();

  return PROVIDERS.map((provider) => {
    const entry = stored.find((candidate) => candidate.provider === provider);
    if (entry !== undefined) {
      return {
        provider,
        source: "vault" as const,
        masked: "stored (encrypted)",
        createdAt: entry.createdAt,
      };
    }
    const envValue = process.env[ENV_KEY_NAMES[provider]];
    if (envValue !== undefined && envValue.trim().length > 0) {
      return {
        provider,
        source: "env" as const,
        masked: maskKey(envValue),
        createdAt: null,
      };
    }
    return { provider, source: null, masked: null, createdAt: null };
  });
}

export async function removeKey(provider: ProviderId): Promise<boolean> {
  const vault = await openVault();
  return vault.remove(provider);
}
