/**
 * DeepSeek provider — a thin preset over the OpenAI-compatible client.
 *
 * Kept as its own module so existing imports (`DeepSeekProvider`, `LlmError`)
 * keep working; DeepSeek endpoints and defaults live here.
 */
import { LlmError, OpenAiCompatibleProvider } from "./openai-compat.ts";

export { LlmError };

export interface DeepSeekOptions {
  apiKey: string;
  baseUrl?: string;
  /** Hard deadline for one HTTP attempt in ms. */
  timeoutMs?: number;
  /** Abort when no bytes arrive for this long — a stalled socket, not slow thinking. */
  idleTimeoutMs?: number;
  maxRetries?: number;
}

export class DeepSeekProvider extends OpenAiCompatibleProvider {
  constructor(options: DeepSeekOptions) {
    super({
      ...options,
      id: "deepseek",
      baseUrl: options.baseUrl ?? "https://api.deepseek.com",
    });
  }
}
