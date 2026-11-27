# ADR 0002 — 零原生依赖

- 状态：已接受
- 日期：2026-11-27

## 背景

交付要求是"自己能在终端用、能发给别人、别人 fork 仓库也能跑"。Windows 上任何需要编译的依赖都会直接破坏这条要求：better-sqlite3 要 MSVC/VS Build Tools，keytar 要 libsecret/native 绑定，安装失败率极高。

## 决策

- 记忆存储用 **`node:sqlite`**（Node 24 内置），不引 better-sqlite3。
- 密钥加密用 **`node:crypto` AES-256-GCM**，不引 keytar / DPAPI 绑定。
- 模型调用用 **原生 `fetch`** 手写 OpenAI 兼容协议，不引官方 SDK。
- 开发期直接 `node src/index.ts` 跑 TypeScript（Node 24 类型擦除），不引 tsx/ts-node；`tsc` 只用于出包。
- 测试用 **`node:test`**，不引 vitest/jest。
- `@mermaid-js/mermaid-cli` 放 `optionalDependencies`，且 puppeteer 指向系统 Chrome，不下载 Chromium。

## 理由

"装上就能用"是不可协商的交付约束。零原生依赖意味着 `pnpm install` 不需要 Python、不需要编译器、不需要管理员权限，fork 的人第一次就能跑通。

## 后果

- `node:sqlite` 与类型擦除要求 **Node ≥ 24**；这写进 `engines`，并在启动时给出版本提示。
- 类型擦除不允许 enum / 参数属性等"不可擦除"语法，代码里用 `const` 对象 + 联合类型替代。
- 没有 SDK，需要自己处理 SSE 解析、重试、超时（约 120 行，已在真实 API 上验证）。
