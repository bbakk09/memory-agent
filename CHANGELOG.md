# 🧾 Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)：新能力升 minor，修复与优化升 patch。

> 注：`v0.5.0` 之前命令名为 `agent`，以下历史条目中的命令已统一写作 `causol`。

## 🚀 [0.5.0] - 2026-12-13

### 💥 破坏性变更

- 命令由 `agent` 改名为 `causol`，包名同步为 `causol`
- 裸执行 `causol` 显示名称横幅并进入 REPL；管道中改为打印帮助
- 帮助文本、横幅、错误提示全部改为 `causol`

## 🐛 [0.4.1] - 2026-12-13

### 🛠 修复

- 生成时显示心跳行（用时 / 思考字符数 / 输出字符数），非 TTY 静默
- 新增 30 秒空闲看门狗：`E_IDLE_TIMEOUT`
- 空结果改为报错 `E_EMPTY_RESULT`，不再输出 0 节点图并退出 0
- 修复提示补全结构性错误（`errors`）

### 🔄 变更

- `validation` 事件新增 `errors`；`AgentEvent` 新增 `progress`

## 📋 [0.4.0] - 2026-12-13

### ✨ 新增

- 密钥粘贴通道：`--from-clipboard`、`--key`、`--key-stdin`，交互提示支持 Ctrl+V
- 密钥清洗：去括号粘贴转义符、`Bearer ` 前缀、引号、换行
- `--from -`：从 stdin 读需求文本
- `--no-color`：等价 `NO_COLOR=1`

## 🩺 [0.3.0] - 2026-11-28

### ✨ 新增

- `causol doctor`：环境自检，支持 `--json` / `--probe`
- Node 版本前置检查（低于 24 给出升级提示）
- 会话日志脱敏（`sk-...` → `sk-***REDACTED***`）
- 评测集扩到 10 份文档
- `pnpm verify`：typecheck + lint + test + build

### 🛠 修复

- mock provider 修复轮次误解析 system prompt 中的 JSON 示例
- mock 节点 id 对相同数字的标签发生碰撞
- 末轮 lint 不再显示「→ 修复」，改为「已达修复上限」

## 🎨 [0.2.1] - 2026-11-28

- `causol demo` / `causol chat` 改用紧凑渲染，单行从 806 字符降到 84
- 修复紧凑渲染下的多余空行

## 💬 [0.2.0] - 2026-11-28

### ✨ 新增

- `causol chat` 交互式会话（`/show` `/rename` `/shape` `/connect` `/remove` `/resume` `/save` `/memory`）
- `--script <file>` 与 `--script -`：按行回放会话
- episodic 记忆层 + `diagrams` 表
- IR 级编辑：恢复 FlowSpec 后直接修改，**零成本**
- 记忆库 schema v2，旧库自动迁移

### 🔄 变更

- `CostSummary.source` 新增 `local`

## 🌱 [0.1.0] - 2026-11-27

首个可用版本：BYOK 密钥管理、流程图生成（真实 DeepSeek + mock）、三层记忆、成本路由与预算、接地校验、成本 / 接地审计、`demo` / `replay`、评测脚本。
