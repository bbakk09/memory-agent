# agent-cli

CLI-first BYOK agent：把一份需求文档变成一个**经过校验的 Mermaid 流程图**，并把三件事做成可测量的能力——智慧记忆、成本路由、幻觉门控。

> 状态：`0.1.0`，骨架已在路上。设计取舍见 `docs/adr/`。

## 为什么是 CLI

GUI 的价值是可视化，而这三个能力的本质是**决策过程**：检索了什么、为什么选这一档模型、哪条声明没有原文支撑、一共花了多少钱。决策过程在终端里以流式日志和 `--json` 结构化输出呈现，比在图形界面里更直接、更可审计。因此本项目从 CLI 开始，`core` 与渲染层严格分离，未来接 GUI 不需要重写任何逻辑。

## 环境要求

- **Node.js ≥ 24**（用到内置 `node:sqlite`；不需要任何本地编译，无需 MSVC / Python）
- pnpm（推荐）或 npm

## 三种使用方式

### 1. 在本仓库里开发

```powershell
pnpm install
pnpm dev -- --version        # 直接把 TS 跑起来，无需构建
pnpm test                    # node 内置测试运行器
pnpm typecheck && pnpm lint
```

### 2. 装成本机命令

```powershell
# npm 的全局 bin 目录通常已经在 PATH 里，最省事
pnpm build
npm link
agent --version
```

### 3. 发给别人 / 换台机器

```powershell
pnpm build
pnpm pack                       # 生成 agent-cli-0.1.0.tgz
npm i -g .\agent-cli-0.1.0.tgz
```

## Windows 终端注意

- **中文乱码**：控制台默认代码页 936，管道/重定向时请先 `chcp 65001`。
- **`pnpm link --global` 后找不到命令**：pnpm 的全局 bin 目录默认不在 PATH，先跑 `pnpm setup` 并重开终端；或改用上面的 `npm link`。
- **交互式 REPL** 请在 Windows Terminal / PowerShell 窗口里跑，不要用 Git Bash（mintty 没有 ConPTY）。

## 许可

MIT
