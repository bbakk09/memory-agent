/**
 * Embedding configuration.
 *
 * Vector retrieval is opt-in: either set `CAUSOL_EMBEDDING_*` explicitly, or
 * have `OPENAI_API_KEY` set (OpenAI embeddings are then used by default). With
 * neither, the memory store falls back to lexical matching and nothing breaks.
 */
import { OpenAiEmbeddingClient, type EmbeddingClient } from "../core/llm/embeddings.ts";

function env(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim().length === 0 ? undefined : value.trim();
}

export const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";
export const DEFAULT_EMBEDDING_BASE_URL = "https://api.openai.com/v1";

export function resolveEmbeddingClient(): EmbeddingClient | undefined {
  const explicitBase = env("CAUSOL_EMBEDDING_BASE_URL");
  const explicitModel = env("CAUSOL_EMBEDDING_MODEL");
  const explicitKey = env("CAUSOL_EMBEDDING_API_KEY");

  if (explicitBase !== undefined || explicitModel !== undefined || explicitKey !== undefined) {
    const apiKey = explicitKey ?? env("OPENAI_API_KEY");
    if (apiKey === undefined) {
      throw new Error(
        "已设置 CAUSOL_EMBEDDING_*，但缺少 CAUSOL_EMBEDDING_API_KEY 或 OPENAI_API_KEY",
      );
    }
    return new OpenAiEmbeddingClient({
      baseUrl: explicitBase ?? DEFAULT_EMBEDDING_BASE_URL,
      apiKey,
      model: explicitModel ?? DEFAULT_EMBEDDING_MODEL,
    });
  }

  const openaiKey = env("OPENAI_API_KEY");
  if (openaiKey !== undefined) {
    return new OpenAiEmbeddingClient({
      baseUrl: env("CAUSOL_OPENAI_BASE_URL") ?? DEFAULT_EMBEDDING_BASE_URL,
      apiKey: openaiKey,
      model: DEFAULT_EMBEDDING_MODEL,
    });
  }

  return undefined;
}

/** Like `resolveEmbeddingClient`, but a misconfiguration means "no vectors". */
export function tryResolveEmbeddingClient(): EmbeddingClient | undefined {
  try {
    return resolveEmbeddingClient();
  } catch {
    return undefined;
  }
}
