/**
 * A chat "turn": a fresh generation, a deterministic edit of the diagram already
 * in play, or a natural-language edit instruction that the model turns into an
 * EditOp first (then the edit itself is again deterministic and zero-cost).
 *
 * The session object is plain state; the CLI owns the loop and the rendering.
 */
import { CostMeter } from "../core/cost/meter.ts";
import { parseEditOp, type EditOp } from "../core/diagram/edit.ts";
import type { AgentEvent } from "../core/events.ts";
import type { ChatResult, ModelProvider } from "../core/llm/provider.ts";
import { buildEditMessages } from "../core/orchestrator/prompt.ts";
import { editDiagram } from "./edit-diagram.ts";
import { newSessionId, prepareRun, streamDiagram, type ProviderChoice } from "./generate-diagram.ts";
import { isProviderId, modelFor } from "./providers.ts";
import { openMemory } from "./storage/open-memory.ts";
import { resolvePaths } from "./storage/paths.ts";

export interface ChatSession {
  sessionId: string;
  currentDiagramId: string | null;
  currentTitle: string | null;
  currentMermaid: string | null;
  /** Counts edits applied in this session, shown by `/memory`. */
  edits: number;
}

export function createChatSession(): ChatSession {
  return {
    sessionId: newSessionId(),
    currentDiagramId: null,
    currentTitle: null,
    currentMermaid: null,
    edits: 0,
  };
}

export type ChatTurn =
  | { kind: "generate"; requirements: string }
  | { kind: "edit"; op: EditOp }
  | { kind: "nl-edit"; instruction: string };

export interface ChatOptions {
  provider?: ProviderChoice;
  budgetUsd?: number;
  /** Test seam: use this provider instead of creating one from `provider`. */
  providerInstance?: ModelProvider;
}

const EDIT_VERB =
  /(改成|改为|重命名为|改名为|修改为|删除|删掉|去掉|移除|新增|添加|增加|连接|连线|断开|改一下|调整)/;
const GENERATE_VERB = /(画一|画个|画一个|生成|做一|做一个|重新画|重新生成|新图)/;

/**
 * Heuristic: does this line look like an edit of the current diagram rather
 * than a request for a new one? Only consulted when a diagram is in play; when
 * unsure it is treated as a generation, which is always safe.
 */
export function looksLikeEditInstruction(input: string): boolean {
  const text = input.trim();
  if (text.length === 0) return false;
  return EDIT_VERB.test(text) && !GENERATE_VERB.test(text);
}

export async function* chatTurn(
  session: ChatSession,
  turn: ChatTurn,
  options: ChatOptions = {},
): AsyncGenerator<AgentEvent> {
  if (turn.kind === "generate") {
    for await (const event of streamDiagram({
      requirements: turn.requirements,
      source: "chat",
      sessionId: session.sessionId,
      provider: options.provider ?? "deepseek",
      ...(options.budgetUsd === undefined ? {} : { budgetUsd: options.budgetUsd }),
    })) {
      if (event.type === "final") {
        session.currentDiagramId = event.result.id;
        session.currentTitle = event.result.spec.title;
        session.currentMermaid = event.result.mermaid;
      }
      yield event;
    }
    return;
  }

  if (session.currentDiagramId === null) {
    yield {
      type: "error",
      code: "E_NO_CURRENT_DIAGRAM",
      message: "本会话还没有流程图，先用一句话描述需求生成一张（或 /resume <diagramId>）",
      recoverable: true,
    };
    return;
  }

  if (turn.kind === "nl-edit") {
    yield* nlEditTurn(session, turn.instruction, options);
    return;
  }

  for await (const event of editDiagram({
    diagramId: session.currentDiagramId,
    op: turn.op,
    sessionId: session.sessionId,
  })) {
    if (event.type === "final") {
      session.currentTitle = event.result.spec.title;
      session.currentMermaid = event.result.mermaid;
      session.edits += 1;
    }
    yield event;
  }
}

/**
 * Natural-language edit: one small model call parses the instruction into an
 * EditOp; the edit itself (and its grounding/validation) is deterministic. The
 * cost of the parse is carried into the final cost summary.
 */
async function* nlEditTurn(
  session: ChatSession,
  instruction: string,
  options: ChatOptions,
): AsyncGenerator<AgentEvent> {
  const diagramId = session.currentDiagramId;
  if (diagramId === null) return;

  const paths = resolvePaths();
  const store = openMemory(session.sessionId, paths);
  let record;
  try {
    record = await store.loadDiagram(diagramId);
  } finally {
    store.close();
  }
  if (record === null) {
    yield {
      type: "error",
      code: "E_NO_DIAGRAM",
      message: `记忆里没有 diagram ${diagramId}`,
      recoverable: false,
    };
    return;
  }

  const messages = buildEditMessages(record.spec, instruction);
  let provider: ModelProvider;
  let meter: CostMeter;
  if (options.providerInstance !== undefined) {
    provider = options.providerInstance;
    meter = new CostMeter({ source: provider.live ? "live" : "mock" });
  } else {
    const run = await prepareRun(
      { requirements: instruction, provider: options.provider ?? "deepseek" },
      session.sessionId,
    );
    provider = run.provider;
    meter = run.meter;
  }

  const model = isProviderId(provider.id)
    ? modelFor(provider.id, 1)
    : provider.live
      ? (process.env["CAUSOL_MODEL"] ?? "custom-model")
      : "mock-rule";

  let result: ChatResult;
  try {
    result = await provider.complete({ messages, model, temperature: 0 });
  } catch (error) {
    yield {
      type: "error",
      code: "E_PROVIDER",
      message: error instanceof Error ? error.message : String(error),
      recoverable: true,
    };
    return;
  }

  meter.charge({
    purpose: "generation",
    model,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
  });
  yield {
    type: "cost-tick",
    tokens: result.usage.inputTokens + result.usage.outputTokens,
    cumulativeCost: meter.total(),
  };

  let op: EditOp;
  try {
    op = parseEditOp(result.content);
  } catch (error) {
    yield {
      type: "error",
      code: "E_EDIT_PARSE",
      message: error instanceof Error ? error.message : String(error),
      recoverable: true,
    };
    return;
  }

  for await (const event of editDiagram({
    diagramId: record.id,
    op,
    sessionId: session.sessionId,
    costOverride: meter.summary(),
  })) {
    if (event.type === "final") {
      session.currentTitle = event.result.spec.title;
      session.currentMermaid = event.result.mermaid;
      session.edits += 1;
    }
    yield event;
  }
}
