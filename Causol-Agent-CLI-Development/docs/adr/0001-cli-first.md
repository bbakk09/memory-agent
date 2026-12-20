# 🧭 ADR 0001 — CLI 先行，core 与 adapter 分离

- 状态：✅ 已接受
- 日期：2026-11-27

## 背景

项目要验证三件事：智慧记忆、成本路由、幻觉门控。它们的本质都是一连串**决策**：检索了什么、为什么选这档模型、哪条声明没有原文支撑、花了多少钱。

## 决策

1. 第一版只做 CLI，不做 GUI、不做本地 Web。
2. 代码分三层：`core`（UI 无关的纯逻辑）/ `application`（稳定服务接口）/ `adapters`（CLI）。
3. core 与用户之间的唯一通道是 `AgentEvent` 事件流（`src/core/events.ts`）。
4. core 不得 import adapter、不得 `console.log`、不得碰 `process.stdout`——由 `scripts/check-boundaries.mjs` 强制。

## 理由

- 决策过程在终端以流式日志 + `--json` 呈现，更直接、更可审计、迭代更快。
- 事件流让「人看到的」和「脚本解析到的」是同一份数据，`--json` 不会与人类输出漂移。
- 未来加 GUI 只是新增一个 adapter；core 不需要改写。

## 后果

- 多了一层 `application`，每个能力要写一份薄封装。
- 新增一条输出要改两处（事件 + 渲染），换来可替换性。
- 用 40 行边界脚本替代 ESLint（typescript-eslint 暂不支持 TypeScript 7），更容易解释。
