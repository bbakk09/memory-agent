/**
 * Product identity: one place for the name, so the banner, help text and
 * error messages cannot drift apart.
 */
export const APP_NAME = "causol";
export const APP_TAGLINE = "需求 → 流程图 · 智慧记忆 · 成本路由 · 幻觉门控";

/** Spaced-out wordmark: `C A U S O L`. */
export function wordmark(): string {
  return APP_NAME.toUpperCase().split("").join(" ");
}

/**
 * Shown when the CLI is started with no subcommand, the way `claude`, `codex`
 * or `mimo` greet you before entering their session.
 */
export function renderBanner(version: string): string {
  const rule = "─".repeat(46);
  return [
    "",
    `  ${wordmark()}   v${version}`,
    `  ${rule}`,
    `  ${APP_TAGLINE}`,
    "  直接输入需求即可生成流程图 · /help 查看命令 · /quit 退出",
    "",
  ].join("\n");
}
