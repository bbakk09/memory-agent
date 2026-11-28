/**
 * A chat "turn": either a fresh generation or an edit of the diagram already in
 * play. The distinction matters because an edit restores the stored FlowSpec and
 * skips the model entirely — the concrete payoff of episodic memory.
 *
 * The session object is plain state; the CLI owns the loop and the rendering.
 */
import type { EditOp } from "../core/diagram/edit.ts";
import type { AgentEvent } from "../core/events.ts";
import { editDiagram } from "./edit-diagram.ts";
import { newSessionId, streamDiagram, type ProviderChoice } from "./generate-diagram.ts";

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
  | { kind: "edit"; op: EditOp };

export interface ChatOptions {
  provider?: ProviderChoice;
  budgetUsd?: number;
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
