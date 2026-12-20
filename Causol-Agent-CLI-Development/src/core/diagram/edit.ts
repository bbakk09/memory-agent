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

export class EditOpParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditOpParseError";
  }
}

const SHAPES: readonly NodeShape[] = ["rect", "diamond", "stadium", "cylinder"];

/**
 * Tolerant parser for the model's answer to "turn this instruction into an
 * edit op". Accepts either `{"op": {...}}` or a bare op object, ignores prose
 * around it, and rejects anything that does not match the EditOp union.
 */
export function parseEditOp(text: string): EditOp {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new EditOpParseError("模型没有返回 JSON 编辑指令");
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch (error) {
    throw new EditOpParseError(
      `编辑指令不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (typeof raw !== "object" || raw === null) {
    throw new EditOpParseError("编辑指令必须是 JSON 对象");
  }
  const wrapper = raw as Record<string, unknown>;
  const candidate = "op" in wrapper ? wrapper["op"] : wrapper;
  if (typeof candidate !== "object" || candidate === null) {
    throw new EditOpParseError("编辑指令缺少 op 对象");
  }

  const op = candidate as Record<string, unknown>;
  const str = (key: string): string | undefined => {
    const value = op[key];
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
  };

  switch (op["kind"]) {
    case "rename": {
      const nodeId = str("nodeId");
      const label = str("label");
      if (nodeId === undefined || label === undefined) {
        throw new EditOpParseError("rename 需要 nodeId 与 label");
      }
      return { kind: "rename", nodeId, label };
    }
    case "shape": {
      const nodeId = str("nodeId");
      const shape = op["shape"];
      if (
        nodeId === undefined ||
        typeof shape !== "string" ||
        !SHAPES.includes(shape as NodeShape)
      ) {
        throw new EditOpParseError(`shape 需要 nodeId 与合法形状（${SHAPES.join("|")}）`);
      }
      return { kind: "shape", nodeId, shape: shape as NodeShape };
    }
    case "connect": {
      const from = str("from");
      const to = str("to");
      if (from === undefined || to === undefined) {
        throw new EditOpParseError("connect 需要 from 与 to");
      }
      const label = str("label");
      return label === undefined ? { kind: "connect", from, to } : { kind: "connect", from, to, label };
    }
    case "disconnect": {
      const from = str("from");
      const to = str("to");
      if (from === undefined || to === undefined) {
        throw new EditOpParseError("disconnect 需要 from 与 to");
      }
      return { kind: "disconnect", from, to };
    }
    case "add": {
      const id = str("id");
      const label = str("label");
      if (id === undefined || label === undefined) {
        throw new EditOpParseError("add 需要 id 与 label");
      }
      const shape = op["shape"];
      const after = str("after");
      return {
        kind: "add",
        id,
        label,
        ...(typeof shape === "string" && SHAPES.includes(shape as NodeShape)
          ? { shape: shape as NodeShape }
          : {}),
        ...(after === undefined ? {} : { after }),
      };
    }
    case "remove": {
      const nodeId = str("nodeId");
      if (nodeId === undefined) throw new EditOpParseError("remove 需要 nodeId");
      return { kind: "remove", nodeId };
    }
    default:
      throw new EditOpParseError(`未知的编辑类型：${String(op["kind"])}`);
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
