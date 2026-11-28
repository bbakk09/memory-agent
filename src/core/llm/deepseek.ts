/**
 * DeepSeek provider — OpenAI-compatible chat completions.
 *
 * Deliberately hand-rolled over `fetch` instead of pulling in an SDK: it is
 * ~120 lines, has no transitive dependencies, and keeps "zero native deps,
 * works on a clean machine" true when someone installs the tarball.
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

export interface DeepSeekOptions {
  apiKey: string;
  baseUrl?: string;
  /** Per-request timeout in ms. */
  timeoutMs?: number;
  maxRetries?: number;
}

interface ChatCompletionChunk {
  choices?: { delta?: { content?: string } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class DeepSeekProvider implements ModelProvider {
  readonly id = "deepseek";
  readonly live = true;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: DeepSeekOptions) {
    if (options.apiKey.trim().length === 0) {
      throw new LlmError("empty API key", { code: "E_NO_KEY" });
    }
    this.apiKey = options.apiKey.trim();
    this.baseUrl = (options.baseUrl ?? "https://api.deepseek.com").replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 150_000;
    this.maxRetries = options.maxRetries ?? 1;
  }

  /** Cheap auth probe used by `agent auth add` before storing a key. */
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
    let timer: ReturnType<typeof setTimeout> | undefined;

    const watchdog = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new LlmError(`请求超时（${this.timeoutMs}ms 内未完成）`, {
            code: "E_TIMEOUT",
            retryable: true,
          }),
        );
      }, this.timeoutMs);
    });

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
        return await this.consumeStream(response, model, onDelta);
      }
      return await this.consumeJson(response, model);
    })();

    // The watchdog may win the race; keep the loser's rejection from escaping.
    work.catch(() => {});

    try {
      return await Promise.race([work, watchdog]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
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
  ): Promise<ChatResult> {
    if (response.body === null) {
      throw new LlmError("streaming response has no body", { code: "E_EMPTY_STREAM" });
    }

    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let inputTokens = 0;
    let outputTokens = 0;

    for await (const raw of response.body) {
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
        const delta = parsed.choices?.[0]?.delta?.content;
        if (typeof delta === "string" && delta.length > 0) {
          content += delta;
          onDelta(delta);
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
