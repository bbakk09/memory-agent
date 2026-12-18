/**
 * Application service: the only door between adapters and core.
 *
 * An adapter (CLI today, web later) calls `streamDiagram` and renders the
 * events; it never touches the orchestrator, provider, or vault directly. That
 * is what keeps a future GUI from being a rewrite.
 */
import { CostMeter } from "../core/cost/meter.ts";
import { priceOf } from "../core/cost/pricing.ts";
import type { RouterConfig } from "../core/cost/router.ts";
import type { AgentEvent } from "../core/events.ts";
import { MockProvider } from "../core/llm/mock.ts";
import { OpenAiCompatibleProvider } from "../core/llm/openai-compat.ts";
import type { ModelProvider } from "../core/llm/provider.ts";
import { generateDiagram } from "../core/orchestrator/generate.ts";
import { PROMPT_VERSION } from "../core/orchestrator/prompt.ts";
import type { DiagramKind, FlowSpec, RoutingTier } from "../core/types.ts";
import { MissingKeyError, resolveApiKey } from "./byok.ts";
import { baseUrlFor, isProviderId, providerRoutes, type ProviderId } from "./providers.ts";
import { openMemory } from "./storage/open-memory.ts";
import { resolvePaths } from "./storage/paths.ts";
import { openSessionLog } from "./storage/session-log.ts";

export type ProviderChoice = "mock" | ProviderId;

export interface DiagramRequest {
  requirements: string;
  source?: string;
  kind?: DiagramKind;
  provider?: ProviderChoice;
  budgetUsd?: number;
  /** Explicit opt-out; memory is enabled by default. */
  noMemory?: boolean;
  maxRounds?: number;
  groundingThreshold?: number;
  /** Fail on a grounding check instead of only reporting it. */
  groundingGate?: boolean;
  /** Reuse a session (REPL) instead of starting a new one. */
  sessionId?: string;
  /** Offline only: replay these FlowSpecs in order instead of running the rules. */
  script?: FlowSpec[];
}

export interface PreparedRun {
  provider: ModelProvider;
  router: RouterConfig;
  meter: CostMeter;
  sessionId: string;
  /** Set when the provider needs a key and one was found via env/vault. */
  keySource?: "vault" | "env";
}

export function buildRouter(provider: ModelProvider): RouterConfig {
  const routes: Record<RoutingTier, { provider: string; model: string }> =
    provider.live && isProviderId(provider.id)
      ? providerRoutes(provider.id)
      : provider.live
        ? {
            1: { provider: provider.id, model: process.env["CAUSOL_MODEL"] ?? "custom-model" },
            2: { provider: provider.id, model: process.env["CAUSOL_MODEL"] ?? "custom-model" },
            3: { provider: provider.id, model: process.env["CAUSOL_MODEL"] ?? "custom-model" },
          }
        : {
            1: { provider: provider.id, model: "mock-rule" },
            2: { provider: provider.id, model: "mock-rule" },
            3: { provider: provider.id, model: "mock-rule" },
          };

  return {
    routes,
    estimate: (route, inputTokens) =>
      (inputTokens / 1_000_000) * priceOf(route.model).inputPerMTok +
      (400 / 1_000_000) * priceOf(route.model).outputPerMTok,
  };
}

export async function prepareRun(request: DiagramRequest, sessionId: string): Promise<PreparedRun> {
  const choice = request.provider ?? "deepseek";
  let provider: ModelProvider;
  let keySource: "vault" | "env" | undefined;

  if (choice === "mock") {
    provider = new MockProvider(request.script === undefined ? {} : { scripted: request.script });
  } else {
    if (!isProviderId(choice)) {
      throw new Error(`未知 provider: ${String(choice)}（可选: mock, deepseek, openai, custom）`);
    }
    const resolved = await resolveApiKey(choice);
    keySource = resolved.source;
    provider = new OpenAiCompatibleProvider({
      id: choice,
      apiKey: resolved.key,
      baseUrl: baseUrlFor(choice),
    });
  }

  return {
    provider,
    router: buildRouter(provider),
    meter: new CostMeter({
      source: provider.live ? "live" : "mock",
      ...(request.budgetUsd === undefined ? {} : { budgetUsd: request.budgetUsd }),
    }),
    sessionId,
    ...(keySource === undefined ? {} : { keySource }),
  };
}

export function newSessionId(): string {
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..+/, "");
  return `s_${stamp}_${Math.random().toString(36).slice(2, 6)}`;
}

export async function* streamDiagram(request: DiagramRequest): AsyncGenerator<AgentEvent> {
  const sessionId = request.sessionId ?? newSessionId();
  const paths = resolvePaths();
  const run = await prepareRun(request, sessionId);
  // Data minimisation: CAUSOL_NO_SESSION_LOG=1 keeps the event stream (which
  // contains requirements text and model output) off disk entirely.
  const log =
    process.env["CAUSOL_NO_SESSION_LOG"] === "1"
      ? undefined
      : await openSessionLog(paths.sessionsDir, sessionId);
  const memory = request.noMemory === true ? undefined : openMemory(sessionId, paths);

  let seq = 0;
  try {
    const events = generateDiagram({
      requirements: request.requirements,
      ...(request.source === undefined ? {} : { source: request.source }),
      ...(request.kind === undefined ? {} : { kind: request.kind }),
      sessionId,
      provider: run.provider,
      router: run.router,
      meter: run.meter,
      promptVersion: PROMPT_VERSION,
      ...(memory === undefined ? {} : { memory }),
      ...(request.maxRounds === undefined ? {} : { maxRounds: request.maxRounds }),
      ...(request.groundingThreshold === undefined
        ? {}
        : { groundingThreshold: request.groundingThreshold }),
      ...(request.groundingGate === undefined ? {} : { groundingGate: request.groundingGate }),
    });

    for await (const event of events) {
      seq += 1;
      if (log !== undefined) await log.append({ seq, at: new Date().toISOString(), event });
      yield event;
    }
  } finally {
    await log?.close();
    memory?.close();
  }
}

export { MissingKeyError };
