# Changelog

本项目遵循语义化版本：新增能力升第二位（minor），修复与优化升第三位（patch）。

## [0.2.1] - 2026-11-28

### Changed

- `agent demo` 与 `agent chat` 改用**紧凑渲染**：不再把模型原始 JSON 逐 token 刷屏，改为一行进度 + `IR 就绪：N 节点 / M 边`。单行长度从 806 字符降到 84，截图与讲述都干净；`diagram generate` 仍保留流式输出。

### Fixed

- 紧凑渲染下 `生成 FlowSpec...` 后多出的空行。

## [0.2.0] - 2026-11-28

### Added

- **`agent chat` 交互式会话**：一个进程内连续对话，会话级记忆贯穿多轮；支持 `/show`、`/rename`、`/shape`、`/connect`、`/remove`、`/resume`、`/save`、`/memory`、`/help`、`/quit`。
- **`--script <file>` 与 `--script -`**：按行回放会话脚本（`-` 读 stdin），用于演示、排练与自动化测试；`#` 开头的行作为旁白打印。
- **episodic 记忆层**：每次成功生成写入一条情景记忆，并把完整 FlowSpec 存进 `diagrams` 表，支持后续按 `diagramId` 恢复（`/resume`）。
- **IR 级编辑**（`src/core/diagram/edit.ts`）：重命名、改形状、增删连线、增删节点；恢复 FlowSpec 后做字符串级修改，**不调用模型、成本为零**。
- `docs/adr/0006-episodic-and-repl.md` 记录设计取舍。

### Changed

- 记忆库 schema 升到 v2（新增 `diagrams` 表），打开旧库时**自动原地迁移**，不丢数据。
- `CostSummary.source` 增加 `"local"`：表示本地编辑，未发生任何模型调用；CLI 会显式标注 `[本地编辑: 未调用模型]`。
- mock provider 更会切分步骤：条件句保持完整，并列步骤按「、」「，」拆开，并剥离"帮我画一个…"这类指令前缀。

### Fixed

- `node --test` 下 chat 脚本模式的 stdin 读取路径。

## [0.1.0] - 2026-11-27

首个可用版本：BYOK 密钥管理、`diagram generate`（真实 DeepSeek + mock）、三层记忆、成本路由与预算、接地校验、成本/接地审计、`demo`/`replay`、评测脚本与实测证据。
