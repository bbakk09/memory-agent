/**
 * Pricing table.
 *
 * IMPORTANT: these numbers are *assumptions* typed in by hand, not values
 * fetched from an API — no provider exposes a machine-readable price list.
 * They are only used to turn measured token counts into a dollar figure.
 * Replace them with the official table before quoting costs anywhere official,
 * and keep `PRICING_UPDATED_AT` honest so old cost logs stay interpretable.
 */
export interface ModelPrice {
  /** USD per 1M input tokens. */
  inputPerMTok: number;
  /** USD per 1M output tokens. */
  outputPerMTok: number;
}

export const PRICING_UPDATED_AT = "2026-11-27 (assumed, verify before publishing)";

export const PRICES: Record<string, ModelPrice> = {
  "deepseek-flash": { inputPerMTok: 0.14, outputPerMTok: 0.28 },
  "deepseek-v4-pro": { inputPerMTok: 0.55, outputPerMTok: 2.19 },
  "gpt-4o-mini": { inputPerMTok: 0.15, outputPerMTok: 0.60 },
  "gpt-4o": { inputPerMTok: 2.50, outputPerMTok: 10.0 },
  // Offline fixtures are free: reported costs are 0 and the summary is tagged
  // `source: "mock"`, so nobody mistakes them for real spend.
  "mock-rule": { inputPerMTok: 0, outputPerMTok: 0 },
};

export function priceOf(model: string): ModelPrice {
  const price = PRICES[model];
  if (price === undefined) {
    // Unknown model: fall back to the most expensive known tier so a cost
    // report never under-reports spend.
    const fallback = Object.values(PRICES).reduce<ModelPrice>(
      (max, p) => (p.outputPerMTok > max.outputPerMTok ? p : max),
      { inputPerMTok: 0, outputPerMTok: 0 },
    );
    return fallback.outputPerMTok === 0 ? { inputPerMTok: 0, outputPerMTok: 0 } : fallback;
  }
  return price;
}

export function costOf(
  model: string,
  usage: { inputTokens: number; outputTokens: number },
): number {
  const price = priceOf(model);
  return (
    (usage.inputTokens / 1_000_000) * price.inputPerMTok +
    (usage.outputTokens / 1_000_000) * price.outputPerMTok
  );
}
