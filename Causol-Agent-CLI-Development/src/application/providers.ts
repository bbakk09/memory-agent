/**
 * Provider profiles: which base URL and which tier models each provider uses.
 *
 * DeepSeek, OpenAI and "custom" all speak the OpenAI-compatible chat API, so
 * one client (`OpenAiCompatibleProvider`) serves all three; only the base URL
 * and model names differ. Custom lets the user point at any compatible endpoint
 * (self-hosted, proxy, another vendor) through `CAUSOL_BASE_URL` + `CAUSOL_MODEL`.
 */
import type { RoutingTier } from "../core/types.ts";

export const PROVIDER_IDS = ["deepseek", "openai", "custom"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

export const ENV_KEY_NAMES: Record<ProviderId, string> = {
  deepseek: "DEEPSEEK_API_KEY",
  openai: "OPENAI_API_KEY",
  custom: "CAUSOL_API_KEY",
};

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  deepseek: "DeepSeek",
  openai: "OpenAI",
  custom: "OpenAI 兼容（自定义 baseUrl）",
};

function env(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim().length === 0 ? undefined : value.trim();
}

/** Base URL including the version prefix (`.../v1`) where the API needs one. */
export function baseUrlFor(provider: ProviderId): string {
  if (provider === "deepseek") return env("CAUSOL_DEEPSEEK_BASE_URL") ?? "https://api.deepseek.com";
  if (provider === "openai") return env("CAUSOL_OPENAI_BASE_URL") ?? "https://api.openai.com/v1";

  const custom = env("CAUSOL_BASE_URL") ?? env("OPENAI_BASE_URL");
  if (custom === undefined) {
    throw new Error(
      "custom provider 需要设置 CAUSOL_BASE_URL（OpenAI 兼容端点，含版本路径，例如 https://host/v1）",
    );
  }
  return custom;
}

/** Model name for a tier. Tier 1/2 use the small model, tier 3 the large one. */
export function modelFor(provider: ProviderId, tier: RoutingTier): string {
  const small = env("CAUSOL_MODEL_SMALL");
  const large = env("CAUSOL_MODEL_LARGE");
  const single = env("CAUSOL_MODEL");

  if (provider === "deepseek") {
    return tier === 3 ? (large ?? "deepseek-v4-pro") : (small ?? "deepseek-flash");
  }
  if (provider === "openai") {
    return tier === 3 ? (large ?? "gpt-4o") : (small ?? "gpt-4o-mini");
  }
  return tier === 3 ? (large ?? single ?? "custom-model") : (small ?? single ?? "custom-model");
}

export function providerRoutes(
  provider: ProviderId,
): Record<RoutingTier, { provider: string; model: string }> {
  return {
    1: { provider, model: modelFor(provider, 1) },
    2: { provider, model: modelFor(provider, 2) },
    3: { provider, model: modelFor(provider, 3) },
  };
}
