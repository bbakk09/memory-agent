/**
 * Parsing model output into a FlowSpec.
 *
 * Models wrap JSON in prose and fences, add fields we never asked for, and
 * occasionally emit a slightly different shape. We normalize tolerantly and let
 * the validator decide what is actually wrong, so a repair round can fix it.
 */
import type { DiagramKind, FlowEdge, FlowNode, FlowSpec, NodeShape } from "../types.ts";

export class FlowSpecParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlowSpecParseError";
  }
}

const KINDS: readonly DiagramKind[] = ["flowchart", "sequence", "state"];
const SHAPES: readonly NodeShape[] = ["rect", "diamond", "stadium", "cylinder"];

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function extractJsonBlock(text: string): string {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/i.exec(text);
  if (fenced?.[1]) return fenced[1].trim();

  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first === -1 || last === -1 || last < first) {
    throw new FlowSpecParseError("no JSON object found in model output");
  }
  return text.slice(first, last + 1);
}

function normalizeNode(raw: unknown): FlowNode | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const id = asString(record["id"])?.trim();
  const label = asString(record["label"])?.trim();
  if (id === undefined || id.length === 0 || label === undefined) return undefined;

  const shapeRaw = asString(record["shape"]);
  const shape = shapeRaw !== undefined && SHAPES.includes(shapeRaw as NodeShape)
    ? (shapeRaw as NodeShape)
    : undefined;

  return shape === undefined ? { id, label } : { id, label, shape };
}

function normalizeEdge(raw: unknown): FlowEdge | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const from = asString(record["from"])?.trim();
  const to = asString(record["to"])?.trim();
  if (from === undefined || to === undefined || from.length === 0 || to.length === 0) return undefined;
  const label = asString(record["label"])?.trim();
  return label === undefined || label.length === 0 ? { from, to } : { from, to, label };
}

export interface NormalizeOptions {
  source?: string;
  promptVersion?: string;
  /** Called when malformed nodes/edges were dropped during normalisation. */
  onDropped?: (dropped: { nodes: number; edges: number }) => void;
}

/** Coerce whatever the model produced into a valid FlowSpec, without judging it. */
export function normalizeSpec(raw: unknown, options: NormalizeOptions = {}): FlowSpec {
  if (typeof raw !== "object" || raw === null) {
    throw new FlowSpecParseError("FlowSpec must be a JSON object");
  }
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record["nodes"])) {
    throw new FlowSpecParseError('FlowSpec is missing the "nodes" array');
  }
  if (!Array.isArray(record["edges"])) {
    throw new FlowSpecParseError('FlowSpec is missing the "edges" array');
  }

  const rawNodes = record["nodes"];
  const rawEdges = record["edges"];
  const nodes = rawNodes.map(normalizeNode).filter((n): n is FlowNode => n !== undefined);
  const edges = rawEdges.map(normalizeEdge).filter((e): e is FlowEdge => e !== undefined);

  // Dropping malformed entries silently would hide model mistakes; report them
  // so the caller can turn them into a lint and trigger a repair round.
  const droppedNodes = rawNodes.length - nodes.length;
  const droppedEdges = rawEdges.length - edges.length;
  if (droppedNodes > 0 || droppedEdges > 0) {
    options.onDropped?.({ nodes: droppedNodes, edges: droppedEdges });
  }

  const kindRaw = asString(record["kind"]);
  const kind = kindRaw !== undefined && KINDS.includes(kindRaw as DiagramKind)
    ? (kindRaw as DiagramKind)
    : "flowchart";

  const title = asString(record["title"])?.trim() ?? "未命名流程图";
  const note = asString(record["note"])?.trim();

  const spec: FlowSpec = {
    version: 1,
    kind,
    title: title.length > 0 ? title : "未命名流程图",
    nodes,
    edges,
    meta: {
      ...(options.source === undefined ? {} : { source: options.source }),
      ...(options.promptVersion === undefined ? {} : { promptVersion: options.promptVersion }),
    },
  };
  if (note !== undefined && note.length > 0) spec.note = note;
  return spec;
}

export function parseFlowSpec(text: string, options: NormalizeOptions = {}): FlowSpec {
  const json = extractJsonBlock(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new FlowSpecParseError(`model output is not valid JSON: ${detail}`);
  }
  return normalizeSpec(parsed, options);
}
