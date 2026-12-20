/**
 * OpenAI-compatible chat client, hand-rolled over `fetch`.
 *
 * No SDK: ~250 lines, no transitive dependencies, and "zero native deps, works
 * on a clean machine" stays true when someone installs the tarball. DeepSeek,
 * OpenAI and any self-hosted endpoint speaking the same API share this class;
 * only the base URL, key and model names differ.
 */
import type {
  ChatRequest,
  ChatResult,
  CompleteOptions,
  ModelProvider,
} from "./provider.ts";

export class LlmError extends Error {
  readonly code: string;
  readonly status: number | undefined;
  readonly retryable: boolean;

  constructor(message: string, options: { code: string; status?: number; retryable?: boolean }) {
    super(message);
    this.name = "LlmError";
    this.code = options.code;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
  }
}

export interface OpenAiCompatibleOptions {
  /** Provider id reported by `ModelProvider.id` (e.g. "deepseek", "openai", "custom"). */
  id: string;
  apiKey: string;
  baseUrl: string;
  /** Hard deadline for one HTTP attempt in ms. */
  timeoutMs?: number;
  /** Abort when no bytes arrive for this long — a stalled socket, not slow thinking. */
  idleTimeoutMs?: number;
  maxRetries?: number;
}

interface ChatCompletionChunk {
  choices?: { delta?: { content?: string; reasoning_content?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class OpenAiCompatibleProvider implements ModelProvider {
  readonly id: string;
  readonly live = true;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly idleTimeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: OpenAiCompatibleOptions) {
    if (options.apiKey.trim().length === 0) {
      throw new LlmError("empty API key", { code: "E_NO_KEY" });
    }
    if (options.baseUrl.trim().length === 0) {
      throw new LlmError("empty base URL", { code: "E_NO_BASE_URL" });
    }
    this.id = options.id;
    this.apiKey = options.apiKey.trim();
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 150_000;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 1;
  }

  /** Cheap auth probe used by `causol auth add` before storing a key. */
  async verify(): Promise<string[]> {
    const response = await fetch(`${this.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      throw new LlmError(`key rejected (HTTP ${response.status})`, {
        code: "E_BAD_KEY",
        status: response.status,
      });
    }
    const body = (await response.json()) as { data?: { id?: string }[] };
    return (body.data ?? []).map((m) => m.id ?? "").filter((id) => id.length > 0);
  }

  async complete(request: ChatRequest, options: CompleteOptions = {}): Promise<ChatResult> {
    const streaming = options.onDelta !== undefined;
    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages,
      stream: streaming,
      ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
      ...(request.maxTokens === undefined ? {} : { max_tokens: request.maxTokens }),
      ...(streaming ? { stream_options: { include_usage: true } } : {}),
    };

    let attempt = 0;
    for (;;) {
      try {
        return await this.attempt(body, request.model, options);
      } catch (error) {
        const isRetryable =
          error instanceof LlmError
            ? error.retryable
            : error instanceof Error && /network|fetch failed|timeout|aborted/i.test(error.message);

        if (!isRetryable || attempt >= this.maxRetries) {
          if (error instanceof LlmError) throw error;
          throw new LlmError(error instanceof Error ? error.message : String(error), {
            code: "E_NETWORK",
            retryable: isRetryable,
          });
        }
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
      }
    }
  }

  /**
   * One HTTP attempt, guarded by a hard watchdog.
   *
   * `AbortSignal.timeout` alone proved insufficient: we observed a real server
   * send headers, then go silent while the socket stayed open. The abort never
   * surfaced through the body iterator and the CLI hung for 40 minutes. Racing
   * against a rejecting timer guarantees the call settles; aborting the
   * controller then closes the socket so the retry does not leave debris.
   */
  private async attempt(
    body: Record<string, unknown>,
    model: string,
    options: CompleteOptions,
  ): Promise<ChatResult> {
    const controller = new AbortController();
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let rejectIdle: ((error: Error) => void) | undefined;

    const abortWith = (message: string, code: string): LlmError => {
      controller.abort();
      return new LlmError(message, { code, retryable: true });
    };

    // Total deadline for one attempt.
    const watchdog = new Promise<never>((_resolve, reject) => {
      timeoutTimer = setTimeout(() => {
        reject(abortWith(`请求超时（${this.timeoutMs}ms 内未完成）`, "E_TIMEOUT"));
      }, this.timeoutMs);
    });

    // A silent socket is a different failure from a model that thinks for a
    // long time, so it gets its own timer, re-armed every time data arrives.
    const idle = new Promise<never>((_resolve, reject) => {
      rejectIdle = reject;
    });
    const touch = (): void => {
      if (idleTimer !== undefined) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        rejectIdle?.(abortWith(`连接空闲超过 ${this.idleTimeoutMs}ms（未收到任何数据）`, "E_IDLE_TIMEOUT"));
      }, this.idleTimeoutMs);
    };
    touch();

    const onDelta = options.onDelta;
    const work = (async (): Promise<ChatResult> => {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      touch();

      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        const retryable = response.status === 429 || response.status >= 500;
        throw new LlmError(`HTTP ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`, {
          code: `E_HTTP_${response.status}`,
          status: response.status,
          retryable,
        });
      }

      if (onDelta !== undefined) {
        return await this.consumeStream(response, model, onDelta, touch, options.onProgress);
      }
      return await this.consumeJson(response, model);
    })();

    // The watchdogs may win the race; keep the loser's rejection from escaping.
    work.catch(() => {});

    try {
      return await Promise.race([work, watchdog, idle]);
    } finally {
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
      if (idleTimer !== undefined) clearTimeout(idleTimer);
    }
  }

  private async consumeJson(response: Response, model: string): Promise<ChatResult> {
    const body = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    return {
      content: body.choices?.[0]?.message?.content ?? "",
      model,
      usage: {
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0,
      },
    };
  }

  private async consumeStream(
    response: Response,
    model: string,
    onDelta: (delta: string) => void,
    touch: () => void,
    onProgress: ((info: { reasoningChars: number; contentChars: number }) => void) | undefined,
  ): Promise<ChatResult> {
    if (response.body === null) {
      throw new LlmError("streaming response has no body", { code: "E_EMPTY_STREAM" });
    }

    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let reasoningChars = 0;
    let inputTokens = 0;
    let outputTokens = 0;

    for await (const raw of response.body) {
      touch();
      buffer += decoder.decode(raw, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");

        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;

        let parsed: ChatCompletionChunk;
        try {
          parsed = JSON.parse(payload) as ChatCompletionChunk;
        } catch {
          continue; // a malformed keep-alive line must not kill the stream
        }

        // Keep-alive and role-only chunks carry `content: null`; a truthy check
        // on `!== undefined` would then crash on `.length`.
        const reasoning = parsed.choices?.[0]?.delta?.reasoning_content;
        if (typeof reasoning === "string" && reasoning.length > 0) {
          reasoningChars += reasoning.length;
          onProgress?.({ reasoningChars, contentChars: content.length });
        }

        const delta = parsed.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          content += delta;
          onDelta(delta);
          onProgress?.({ reasoningChars, contentChars: content.length });
        }
        const usage = parsed.usage;
        if (usage !== undefined && usage !== null) {
          inputTokens = usage.prompt_tokens ?? inputTokens;
          outputTokens = usage.completion_tokens ?? outputTokens;
        }
      }
    }

    return { content, model, usage: { inputTokens, outputTokens } };
  }
}
