/**
 * IR-level edits: change a stored diagram without calling a model.
 *
 * This is the cheap half of "memory folding": once a FlowSpec exists, renaming a
 * node or rewiring an edge is string surgery, not reasoning. Cost is zero and
 * latency is microseconds — which is exactly the point the design doc makes
 * about restoring a plan instead of re-deriving it.
 *
 * A natural-language instruction ("把邮箱验证改成短信验证") still needs one model
 * call to be parsed into one of these ops; the op itself is free.
 */
import type { FlowSpec, NodeShape } from "../types.ts";

export type EditOp =
  | { kind: "rename"; nodeId: string; label: string }
  | { kind: "shape"; nodeId: string; shape: NodeShape }
  | { kind: "connect"; from: string; to: string; label?: string }
  | { kind: "disconnect"; from: string; to: string }
  | { kind: "add"; id: string; label: string; shape?: NodeShape; after?: string }
  | { kind: "remove"; nodeId: string };

export class EditError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EditError";
    this.code = code;
  }
}

export function describeEdit(op: EditOp): string {
  switch (op.kind) {
    case "rename":
      return `重命名节点 ${op.nodeId} → "${op.label}"`;
    case "shape":
      return `节点 ${op.nodeId} 形状 → ${op.shape}`;
    case "connect":
      return `连线 ${op.from} → ${op.to}${op.label === undefined ? "" : ` (${op.label})`}`;
    case "disconnect":
      return `断开 ${op.from} → ${op.to}`;
    case "add":
      return `新增节点 ${op.id}`;
    case "remove":
      return `删除节点 ${op.nodeId}`;
  }
}

export function applyEdit(spec: FlowSpec, op: EditOp): FlowSpec {
  const next: FlowSpec = {
    ...spec,
    nodes: spec.nodes.map((node) => ({ ...node })),
    edges: spec.edges.map((edge) => ({ ...edge })),
  };

  const findNode = (id: string) => next.nodes.find((node) => node.id === id);

  switch (op.kind) {
    case "rename": {
      const node = findNode(op.nodeId);
      if (node === undefined) {
        throw new EditError("E_NODE_NOT_FOUND", `没有 id 为 "${op.nodeId}" 的节点`);
      }
      if (op.label.trim().length === 0) {
        throw new EditError("E_EMPTY_LABEL", "标签不能为空");
      }
      node.label = op.label.trim();
      return next;
    }

    case "shape": {
      const node = findNode(op.nodeId);
      if (node === undefined) {
        throw new EditError("E_NODE_NOT_FOUND", `没有 id 为 "${op.nodeId}" 的节点`);
      }
      node.shape = op.shape;
      return next;
    }

    case "connect": {
      if (findNode(op.from) === undefined || findNode(op.to) === undefined) {
        throw new EditError("E_NODE_NOT_FOUND", `连线端点不存在：${op.from} → ${op.to}`);
      }
      const existing = next.edges.find((edge) => edge.from === op.from && edge.to === op.to);
      if (existing !== undefined) {
        if (op.label !== undefined) existing.label = op.label;
        return next;
      }
      next.edges.push(
        op.label === undefined
          ? { from: op.from, to: op.to }
          : { from: op.from, to: op.to, label: op.label },
      );
      return next;
    }

    case "disconnect": {
      const before = next.edges.length;
      next.edges = next.edges.filter((edge) => !(edge.from === op.from && edge.to === op.to));
      if (next.edges.length === before) {
        throw new EditError("E_EDGE_NOT_FOUND", `没有 ${op.from} → ${op.to} 这条边`);
      }
      return next;
    }

    case "add": {
      if (findNode(op.id) !== undefined) {
        throw new EditError("E_DUPLICATE_ID", `节点 id "${op.id}" 已存在`);
      }
      const node = {
        id: op.id,
        label: op.label.trim(),
        ...(op.shape === undefined ? {} : { shape: op.shape }),
      };
      if (op.after === undefined) {
        next.nodes.push(node);
        return next;
      }
      const index = next.nodes.findIndex((candidate) => candidate.id === op.after);
      if (index === -1) {
        throw new EditError("E_NODE_NOT_FOUND", `after 指向的节点 "${op.after}" 不存在`);
      }
      next.nodes.splice(index + 1, 0, node);
      return next;
    }

    case "remove": {
      if (findNode(op.nodeId) === undefined) {
        throw new EditError("E_NODE_NOT_FOUND", `没有 id 为 "${op.nodeId}" 的节点`);
      }
      next.nodes = next.nodes.filter((node) => node.id !== op.nodeId);
      next.edges = next.edges.filter((edge) => edge.from !== op.nodeId && edge.to !== op.nodeId);
      return next;
    }
  }
}
