import assert from "node:assert/strict";
import { test } from "node:test";

import type { AgentEvent } from "../src/core/events.ts";
import { CliRenderer } from "../src/adapters/cli/renderers/render.ts";

class FakeTty {
  readonly isTTY = true;
  readonly chunks: string[] = [];
  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return true;
  }
  text(): string {
    return this.chunks.join("");
  }
}

function renderer(tty: FakeTty): CliRenderer {
  return new CliRenderer(tty as unknown as NodeJS.WriteStream);
}

test("progress events repaint a heartbeat line on a TTY", () => {
  const tty = new FakeTty();
  const r = renderer(tty);

  r.handle({ type: "progress", elapsedMs: 12_300, reasoningChars: 900, contentChars: 0 });

  const out = tty.text();
  assert.match(out, /^\r/, "the heartbeat must rewrite the current line");
  assert.match(out, /12\.3s/);
  assert.match(out, /思考 900 字/);
  assert.match(out, /\u001b\[K/, "the line must be cleared before the next repaint");
});

test("progress events are ignored when stdout is not a TTY", () => {
  const tty = new FakeTty();
  Object.defineProperty(tty, "isTTY", { value: false });
  const r = renderer(tty);

  r.handle({ type: "progress", elapsedMs: 1_000, reasoningChars: 10, contentChars: 0 });
  assert.equal(tty.text(), "", "piped output must not be polluted with control characters");
});

test("the heartbeat is closed before the next step is printed", () => {
  const tty = new FakeTty();
  const r = renderer(tty);

  r.handle({ type: "progress", elapsedMs: 2_000, reasoningChars: 50, contentChars: 0 });
  r.handle({ type: "ir-ready", spec: { nodes: [{}, {}], edges: [{}] } });

  const out = tty.text();
  const progressIndex = out.indexOf("等待模型");
  const newlineAfterProgress = out.indexOf("\n", progressIndex);
  const stepIndex = out.indexOf("IR 就绪");
  assert.ok(progressIndex !== -1 && stepIndex !== -1);
  assert.ok(newlineAfterProgress !== -1 && newlineAfterProgress < stepIndex, out);
});

test("validation errors are printed in the human output", () => {
  const tty = new FakeTty();
  const r = renderer(tty);
  const event: AgentEvent = {
    type: "validation",
    syntaxOk: false,
    errors: [{ code: "E_EMPTY_SPEC", message: "the diagram has no nodes", severity: "error" }],
    lintIssues: [],
    round: 1,
    willRepair: false,
  };

  r.handle(event);
  const out = tty.text();
  assert.match(out, /语法 ✗/);
  assert.match(out, /E_EMPTY_SPEC/);
  assert.match(out, /the diagram has no nodes/);
});
