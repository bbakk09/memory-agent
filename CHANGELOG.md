# Changelog

本项目遵循语义化版本：新增能力升第二位（minor），修复与优化升第三位（patch）。

## [0.5.0] - 2026-12-13

### Changed（破坏性）

- **命令由 `agent` 改名为 `causol`**，包名同步为 `causol`；`npm link` 后请用 `causol`。旧的 `agent` 命令不再提供。
- **裸执行进入交互会话**：直接输入 `causol` 会显示名称横幅（`C A U S O L  v0.5.0`）并进入 REPL，风格与 `claude` / `codex` / `mimo` 一致；在管道中使用时改为打印帮助，不会静默等待终端输入。
- 帮助文本、会话/演示横幅、错误提示全部改用 `causol`。

## [0.4.1] - 2026-12-13

### Fixed

- **生成时屏幕长时间静默**：推理模型会先输出数千字"思考"而没有任何可见内容，界面看起来像卡死。现在 TTY 下显示心跳行 `… 等待模型 12.3s · 思考 900 字 · 输出 40 字`；非 TTY 不输出，避免污染管道。
- **连接静默不再等到总超时**：新增 30 秒空闲看门狗，socket 长时间无数据即以 `E_IDLE_TIMEOUT` 中止（与"模型思考慢"区分开）。
- **空结果不再被当作成功**：模型返回空节点或非法结构时，之前会输出一张 0 节点的图并退出 0；现在报 `E_EMPTY_RESULT`，提示"这句输入可能不是流程图需求"。
- **修复提示补全**：结构性错误（`errors`）现在会进入修复消息，之前只列出 lint，导致修复轮次拿不到关键信息。

### Changed

- `validation` 事件新增 `errors` 字段；`AgentEvent` 新增 `progress` 心跳事件。

## [0.4.0] - 2026-12-13

### Added

- **粘贴密钥的三种原生通道**：`agent auth add --from-clipboard`（调用系统自带 `Get-Clipboard` / `pbpaste` / `wl-paste`，无新依赖）、`--key <value>`、以及原有的 `--key-stdin`；交互式提示也支持直接 Ctrl+V。
- **密钥清洗**：写入前去掉终端括号粘贴转义符、`Bearer ` 前缀、引号与换行，避免"粘贴进来却校验不过"。
- **`--from -`**：`agent diagram generate` 可从 stdin 读需求文本，便于 `Get-Clipboard | agent ...` 或管道输入。
- **`--no-color`**：全局开关，等价于 `NO_COLOR=1`（颜色判定仍走 chalk 的原生能力）。

### Changed

- `addKey` 现在对任何来源的密钥都先清洗再校验，环境变量与 vault 写入路径行为一致。

## [0.3.0] - 2026-11-28

### Added

- **`agent doctor`**：一条命令自检 Node 版本、密钥来源、记忆库与 schema、会话目录、SVG 渲染器与浏览器、目录可写性；`--json` 供脚本消费，`--probe` 做一次免费的远端密钥校验。
- **Node 版本前置检查**（`src/adapters/cli/preflight.ts`）：低于 24 时给出可执行的升级提示，而不是一串语法错误栈。
- **会话日志脱敏**：写入 JSONL 前把形如 `sk-...` 的串替换为 `sk-***REDACTED***`，防的是"模型回显或报错信息意外带出密钥"。
- **评测集扩到 10 份**（`eval/diagrams/`）：订单、支付、退款、风控、库存、发票、物流、对账、优惠券、登录。真实跑完的结果：首次渲染 90%、接地率 93.95%、记忆净收益 +$0.075（baseline $0.132 → $0.057），共计 20 次调用花费 $0.189。原始结果与解读保存在本地 `showcase/`（不入库）。
- `pnpm verify`：typecheck + lint + test + build 一条命令。

### Changed

- `validation` 事件新增 `willRepair`：最后一轮仍有 lint 时不再谎称"→ 修复"，而是显示"已达修复上限，按当前结果继续"。

### Fixed

- mock provider 的修复轮次会从 system prompt 里的 JSON 示例开始解析，导致修复永远失败；现在只从"原始 JSON"标记之后取。
- mock provider 生成节点 id 时，含相同数字的两条子句（如"< 200 元"与">= 200 元"）会撞成同一个 id，进而产生自环与重复边。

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
