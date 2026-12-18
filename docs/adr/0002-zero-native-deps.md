# 📦 ADR 0002 — 零原生依赖

- 状态：✅ 已接受
- 日期：2026-11-27

## 背景

交付要求：自己能用、能发给别人、别人 fork 也能跑。Windows 上任何需要编译的依赖都会破坏这条要求——better-sqlite3 要 MSVC，keytar 要原生绑定。

## 决策

| 用途 | 选型 |
|---|---|
| 记忆存储 | `node:sqlite`（Node 24 内置） |
| 密钥加密 | `node:crypto` AES-256-GCM |
| 模型调用 | 原生 `fetch` 手写 OpenAI 兼容协议 |
| 开发运行 | Node 24 类型擦除，`tsc` 只用于出包 |
| 测试 | `node:test` |
| SVG 渲染 | `@mermaid-js/mermaid-cli` 为可选 devDependency，指向系统 Chrome |

## 后果

- 要求 **Node ≥ 24**；写进 `engines`，启动时检查并给出提示。
- 不使用 enum、参数属性等不可擦除语法。
- 自行处理 SSE 解析、重试、超时（约 150 行，已对真实 API 验证）。
