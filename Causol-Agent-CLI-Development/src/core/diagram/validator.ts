/**
 * IR validation: structural errors vs style lints.
 *
 * The distinction matters for the repair loop — an `error` blocks output, a
 * lint does not, but both are reported so the user (and the model) can see what
 * was wrong on each round.
 */
import type { FlowSpec, ValidationIssue, ValidationReport } from "../types.ts";

export interface ValidationOptions {
  /** 1-based generate→validate→repair round, echoed into the report. */
  round?: number;
}

function push(
  issues: ValidationIssue[],
  severity: "error" | "warn",
  code: string,
  message: string,
  target?: string,
): void {
  issues.push(target === undefined ? { code, message, severity } : { code, message, severity, target });
}

/** Nodes with no incoming edge are the plausible entry points. */
function entryNodes(spec: FlowSpec): string[] {
  const targets = new Set(spec.edges.map((e) => e.to));
  return spec.nodes.filter((n) => !targets.has(n.id)).map((n) => n.id);
}

function reachableFrom(starts: string[], spec: FlowSpec): Set<string> {
  const adjacency = new Map<string, string[]>();
  for (const node of spec.nodes) adjacency.set(node.id, []);
  for (const edge of spec.edges) {
    adjacency.get(edge.from)?.push(edge.to);
  }

  const seen = new Set<string>();
  const queue = [...starts];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);
    for (const next of adjacency.get(current) ?? []) {
      if (!seen.has(next)) queue.push(next);
    }
  }
  return seen;
}

export function validateSpec(spec: FlowSpec, options: ValidationOptions = {}): ValidationReport {
  const round = options.round ?? 1;
  const issues: ValidationIssue[] = [];

  if (spec.nodes.length === 0) {
    push(issues, "error", "E_EMPTY_SPEC", "the diagram has no nodes");
  }

  const seenIds = new Set<string>();
  for (const node of spec.nodes) {
    if (node.id.trim().length === 0) {
      push(issues, "error", "E_EMPTY_NODE_ID", "a node has an empty id");
    }
    if (seenIds.has(node.id)) {
      push(issues, "error", "E_DUPLICATE_NODE_ID", `duplicate node id "${node.id}"`, node.id);
    }
    seenIds.add(node.id);
    if (node.label.trim().length === 0) {
      push(issues, "error", "E_EMPTY_LABEL", `node "${node.id}" has an empty label`, node.id);
    }
  }

  const edgeKeys = new Set<string>();
  const incident = new Set<string>();
  for (const edge of spec.edges) {
    if (!seenIds.has(edge.from)) {
      push(issues, "error", "E_DANGLING_EDGE", `edge starts at unknown node "${edge.from}"`, edge.from);
    }
    if (!seenIds.has(edge.to)) {
      push(issues, "error", "E_DANGLING_EDGE", `edge ends at unknown node "${edge.to}"`, edge.to);
    }
    incident.add(edge.from);
    incident.add(edge.to);

    const key = `${edge.from}->${edge.to}`;
    if (edgeKeys.has(key)) {
      push(issues, "warn", "L_DUPLICATE_EDGE", `duplicate edge ${edge.from} -> ${edge.to}`, edge.from);
    }
    edgeKeys.add(key);

    if (edge.from === edge.to) {
      push(issues, "warn", "L_SELF_LOOP", `node "${edge.from}" loops to itself`, edge.from);
    }
  }

  for (const node of spec.nodes) {
    if (spec.edges.length > 0 && !incident.has(node.id)) {
      push(issues, "warn", "L_ISOLATED_NODE", `node "${node.id}" is not connected to anything`, node.id);
    }
  }

  // Decision nodes are only valid as a branch: at least two outgoing edges, each
  // carrying a label (e.g. 是/否). A diamond with one exit is a mistake the model
  // makes often, and it silently changes the meaning of the flow.
  for (const node of spec.nodes) {
    if (node.shape !== "diamond") continue;
    const outgoing = spec.edges.filter((edge) => edge.from === node.id);
    if (outgoing.length < 2) {
      push(
        issues,
        "warn",
        "L_DECISION_BRANCHES",
        `decision node "${node.id}" has ${outgoing.length} outgoing edge(s); expected at least 2`,
        node.id,
      );
    }
    if (outgoing.some((edge) => edge.label === undefined || edge.label.trim().length === 0)) {
      push(
        issues,
        "warn",
        "L_BRANCH_LABEL",
        `decision edges from "${node.id}" should carry a branch label (e.g. 是/否)`,
        node.id,
      );
    }
  }

  const entries = entryNodes(spec);
  if (entries.length > 1) {
    push(
      issues,
      "warn",
      "L_MULTI_START",
      `${entries.length} possible entry points: ${entries.join(", ")}`,
    );
  }

  if (spec.nodes.length > 1 && spec.edges.length > 0) {
    const reachable = reachableFrom(entries.length > 0 ? entries : [spec.nodes[0]!.id], spec);
    for (const node of spec.nodes) {
      if (!reachable.has(node.id)) {
        push(
          issues,
          "warn",
          "L_UNREACHABLE",
          `node "${node.id}" cannot be reached from any entry point`,
          node.id,
        );
      }
    }
  }

  const sink = spec.nodes.some((n) => !spec.edges.some((e) => e.from === n.id));
  if (spec.nodes.length > 1 && !sink) {
    push(issues, "warn", "L_NO_END", "the diagram has no terminal node (every node has an outgoing edge)");
  }

  return {
    syntaxOk: issues.every((i) => i.severity !== "error"),
    errors: issues.filter((i) => i.severity === "error"),
    lintIssues: issues.filter((i) => i.severity === "warn"),
    round,
  };
}
