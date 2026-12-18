/**
 * Editing a stored diagram: restore -> apply op -> validate -> ground -> save.
 *
 * Emits the same AgentEvent stream as generation, so the CLI renderer (and any
 * future GUI) needs no special case. The only visible difference is the cost
 * summary: `source: "local"`, zero tokens, because no model was called.
 */
import { CostMeter } from "../core/cost/meter.ts";
import { applyEdit, describeEdit, EditError, type EditOp } from "../core/diagram/edit.ts";
import { emitMermaid } from "../core/diagram/emitter.ts";
import { validateSpec } from "../core/diagram/validator.ts";
import type { AgentEvent } from "../core/events.ts";
import { checkGrounding } from "../core/grounding/check.ts";
import type { CostSummary, DiagramResult } from "../core/types.ts";
import { openMemory } from "./storage/open-memory.ts";
import { resolvePaths } from "./storage/paths.ts";

export interface EditRequest {
  diagramId: string;
  op: EditOp;
  sessionId: string;
  /** When the op itself cost something (e.g. LLM-parsed instruction), pass it here. */
  costOverride?: CostSummary;
}

export async function* editDiagram(request: EditRequest): AsyncGenerator<AgentEvent> {
  const paths = resolvePaths();
  const memory = openMemory(request.sessionId, paths);

  try {
    const record = await memory.loadDiagram(request.diagramId);
    if (record === null) {
      yield {
        type: "error",
        code: "E_NO_DIAGRAM",
        message: `记忆里没有 diagram ${request.diagramId}`,
        recoverable: false,
      };
      return;
    }

    let spec;
    try {
      spec = applyEdit(record.spec, request.op);
    } catch (error) {
      const code = error instanceof EditError ? error.code : "E_EDIT";
      yield {
        type: "error",
        code,
        message: error instanceof Error ? error.message : String(error),
        recoverable: false,
      };
      return;
    }

    const changed = JSON.stringify(record.spec) !== JSON.stringify(spec);

    yield {
      type: "plan",
      steps: [
        { id: "restore", title: `恢复 ${record.id} (rev ${record.revision})`, kind: "retrieve" },
        { id: "edit", title: describeEdit(request.op), kind: "plan" },
        { id: "validate", title: "重新校验", kind: "validate" },
        { id: "ground", title: "重新接地", kind: "ground" },
        {
          id: "persist",
          title: changed ? `保存为 rev ${record.revision + 1}` : "无实质变化，版本不变",
          kind: "persist",
        },
      ],
    };

    const { mermaid } = emitMermaid(spec);
    yield { type: "ir-ready", spec };

    const report = validateSpec(spec, { round: 1 });
    yield {
      type: "validation",
      syntaxOk: report.syntaxOk,
      errors: report.errors,
      lintIssues: report.lintIssues,
      round: 1,
    };

    const grounding = checkGrounding(spec, record.requirements);
    yield { type: "grounding", report: grounding };

    const saved = await memory.saveDiagram({ diagramId: record.id, spec, mermaid });
    void saved;

    const result: DiagramResult = { id: record.id, spec, mermaid };
    yield {
      type: "final",
      result,
      costSummary: request.costOverride ?? new CostMeter({ source: "local" }).summary(),
    };
  } finally {
    memory.close();
  }
}
