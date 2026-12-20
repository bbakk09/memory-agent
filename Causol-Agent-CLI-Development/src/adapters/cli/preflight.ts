/**
 * Startup preflight: fail with one readable sentence instead of a stack trace.
 *
 * Node < 24 cannot run this project (`node:sqlite`, TS type stripping), and the
 * failure mode without this guard is a wall of syntax errors that tells a new
 * user nothing.
 */
export const REQUIRED_NODE_MAJOR = 24;

/** Returns a human-readable error when the runtime is too old, else null. */
export function checkNodeVersion(version: string): string | null {
  const major = Number(version.split(".")[0]);
  if (Number.isFinite(major) && major >= REQUIRED_NODE_MAJOR) return null;

  return [
    `✖ 需要 Node.js >= ${REQUIRED_NODE_MAJOR}，当前是 ${version}。`,
    "",
    "  原因：本项目使用内置 node:sqlite 与 TypeScript 类型擦除，低版本会直接报语法错误。",
    "  升级：https://nodejs.org/ （或用 nvm / fnm 切到 24+）",
    "",
  ].join("\n");
}
