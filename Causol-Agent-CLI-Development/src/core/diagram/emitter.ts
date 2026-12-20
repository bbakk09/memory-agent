/**
 * FlowSpec -> Mermaid. One direction only.
 *
 * Mermaid text is a *view* of the IR; we never parse it back. That keeps
 * validation cheap (validate the IR, not a grammar) and makes repair rounds
 * deterministic: the model repairs the IR, we re-emit.
 */
import type { FlowSpec, NodeShape } from "../types.ts";

const SHAPES: Record<NodeShape, { open: string; close: string }> = {
  rect: { open: "[", close: "]" },
  diamond: { open: "{", close: "}" },
  stadium: { open: "([", close: "])" },
  cylinder: { open: "[(", close: ")]" },
};

/**
 * Mermaid reserves these words; a node id equal to one breaks the diagram in
 * ways that are painful to debug, so we suffix them at emit time.
 */
const RESERVED = new Set([
  "end",
  "graph",
  "subgraph",
  "flowchart",
  "style",
  "class",
  "classdef",
  "click",
  "linkstyle",
  "direction",
  "sequencediagram",
  "participant",
  "actor",
  "note",
  "loop",
  "alt",
  "opt",
  "par",
  "state",
  "statediagram",
  "statediagram-v2",
]);

/** Escape a label so it survives inside a quoted Mermaid label. */
export function escapeLabel(raw: string): string {
  return raw
    .trim()
    .replace(/#/g, "#35;")
    .replace(/"/g, "#quot;")
    .replace(/\r?\n/g, "<br/>");
}

/** Turn an arbitrary id into something Mermaid accepts, deterministically. */
export function sanitizeId(raw: string): string {
  const base = raw.trim().replace(/[^A-Za-z0-9_]/g, "_");
  const nonEmpty = base.length === 0 ? "node" : base;
  const prefixed = /^[0-9]/.test(nonEmpty) ? `n${nonEmpty}` : nonEmpty;
  return RESERVED.has(prefixed.toLowerCase()) ? `${prefixed}_` : prefixed;
}

export interface EmitResult {
  mermaid: string;
  /** original id -> emitted id, so callers can map validation issues back */
  idMap: Map<string, string>;
}

export function emitMermaid(spec: FlowSpec): EmitResult {
  const idMap = new Map<string, string>();
  const used = new Set<string>();

  for (const node of spec.nodes) {
    let id = sanitizeId(node.id);
    let suffix = 2;
    while (used.has(id)) {
      id = `${sanitizeId(node.id)}_${suffix}`;
      suffix += 1;
    }
    used.add(id);
    idMap.set(node.id, id);
  }

  const lines: string[] = [];

  if (spec.kind === "sequence") {
    lines.push("sequenceDiagram");
    if (spec.note) lines.push(`  %% ${escapeLabel(spec.note)}`);
    for (const node of spec.nodes) {
      lines.push(`  participant ${idMap.get(node.id)} as ${escapeLabel(node.label)}`);
    }
    for (const edge of spec.edges) {
      const from = idMap.get(edge.from);
      const to = idMap.get(edge.to);
      if (!from || !to) continue;
      const label = edge.label ? `: ${escapeLabel(edge.label)}` : "";
      lines.push(`  ${from}->>${to}${label}`);
    }
    return { mermaid: `${lines.join("\n")}\n`, idMap };
  }

  if (spec.kind === "state") {
    lines.push("stateDiagram-v2");
    if (spec.note) lines.push(`  %% ${escapeLabel(spec.note)}`);
    for (const node of spec.nodes) {
      lines.push(`  state "${escapeLabel(node.label)}" as ${idMap.get(node.id)}`);
    }
    for (const edge of spec.edges) {
      const from = idMap.get(edge.from);
      const to = idMap.get(edge.to);
      if (!from || !to) continue;
      const label = edge.label ? `: ${escapeLabel(edge.label)}` : "";
      lines.push(`  ${from} --> ${to}${label}`);
    }
    return { mermaid: `${lines.join("\n")}\n`, idMap };
  }

  lines.push("flowchart TD");
  if (spec.note) lines.push(`  %% ${escapeLabel(spec.note)}`);
  for (const node of spec.nodes) {
    const shape = SHAPES[node.shape ?? "rect"];
    lines.push(`  ${idMap.get(node.id)}${shape.open}"${escapeLabel(node.label)}"${shape.close}`);
  }
  for (const edge of spec.edges) {
    const from = idMap.get(edge.from);
    const to = idMap.get(edge.to);
    if (!from || !to) continue;
    const label = edge.label ? `|${escapeLabel(edge.label).replace(/\|/g, "#124;")}|` : "";
    lines.push(`  ${from} -->${label} ${to}`);
  }

  return { mermaid: `${lines.join("\n")}\n`, idMap };
}
