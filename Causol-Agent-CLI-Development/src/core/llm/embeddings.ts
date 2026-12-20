/**
 * OpenAI-compatible embeddings client.
 *
 * Thin, dependency-free: POST /embeddings with a batch of texts. Used by the
 * memory store for semantic retrieval; if no client is configured (or the call
 * fails) recollection silently falls back to lexical matching.
 */
import { LlmError } from "./openai-compat.ts";

export interface EmbeddingClient {
  readonly id: string;
  readonly model: string;
  embed(texts: string[]): Promise<number[][]>;
}

export interface OpenAiEmbeddingOptions {
  baseUrl: string;
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

interface EmbeddingResponse {
  data?: { embedding?: number[]; index?: number }[];
}

export class OpenAiEmbeddingClient implements EmbeddingClient {
  readonly id = "openai-embeddings";
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: OpenAiEmbeddingOptions) {
    if (options.apiKey.trim().length === 0) {
      throw new LlmError("empty embedding API key", { code: "E_NO_KEY" });
    }
    if (options.baseUrl.trim().length === 0) {
      throw new LlmError("empty embedding base URL", { code: "E_NO_BASE_URL" });
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey.trim();
    this.model = options.model ?? "text-embedding-3-small";
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 1;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    let attempt = 0;
    for (;;) {
      try {
        return await this.request(texts);
      } catch (error) {
        const retryable = error instanceof LlmError && error.retryable;
        if (!retryable || attempt >= this.maxRetries) {
          if (error instanceof LlmError) throw error;
          throw new LlmError(error instanceof Error ? error.message : String(error), {
            code: "E_EMBEDDINGS",
            retryable: false,
          });
        }
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
      }
    }
  }

  private async request(texts: string[]): Promise<number[][]> {
    const response = await fetch(`${this.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: this.model, input: texts }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new LlmError(`HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`, {
        code: `E_HTTP_${response.status}`,
        status: response.status,
        retryable: response.status === 429 || response.status >= 500,
      });
    }

    const body = (await response.json()) as EmbeddingResponse;
    const data = body.data ?? [];
    if (data.length !== texts.length) {
      throw new LlmError(
        `embedding 数量不匹配：期望 ${texts.length}，得到 ${data.length}`,
        { code: "E_EMBEDDINGS_SHAPE" },
      );
    }

    // The API promises an `index` field; sort by it so a reordered response can
    // never attach the wrong vector to the wrong text.
    return [...data]
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((item) => item.embedding ?? []);
  }
}
