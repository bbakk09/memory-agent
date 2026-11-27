/**
 * The model-facing contract. Everything above this interface (orchestrator,
 * router, memory) is provider-agnostic; `mock` and `deepseek` differ only here.
 */
export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  messages: LlmMessage[];
  model: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ChatResult {
  content: string;
  usage: ChatUsage;
  model: string;
}

export interface CompleteOptions {
  /** Called with each incremental delta when the provider can stream. */
  onDelta?: (delta: string) => void;
}

export interface ModelProvider {
  readonly id: string;
  /** False for fixtures/rules: token counts are estimated, not billed. */
  readonly live: boolean;
  complete(request: ChatRequest, options?: CompleteOptions): Promise<ChatResult>;
}

/** Rough token estimate used for mock accounting and for pre-flight budgets. */
export function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(char)) cjk += 1;
    else other += 1;
  }
  return Math.max(1, Math.ceil(cjk * 0.75 + other / 4));
}

export function estimateMessages(messages: LlmMessage[]): number {
  return messages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);
}
