# 🧾 Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)：新能力升 minor，修复与优化升 patch。

> 注：`v0.5.0` 之前命令名为 `agent`，以下历史条目中的命令已统一写作 `causol`。

## 🔎 [0.11.0] - 2026-12-18

### ✨ 新增

- **向量检索**：OpenAI 兼容 `/embeddings` 客户端（`src/core/llm/embeddings.ts`，零依赖），记忆库新增 `embeddings` 表（schema v3，自动创建）
- 查询时按「向量余弦 0.7 + 关键词 0.3」与关键词取较大值做混合排序；未配置 embedding 或调用失败时自动回退关键词检索
- 新写入的记忆自动向量化；`causol memory reindex [--force]` 为历史记忆补算向量
- `causol doctor` 增加「向量检索」状态检查
- 配置：`CAUSOL_EMBEDDING_BASE_URL` / `CAUSOL_EMBEDDING_API_KEY` / `CAUSOL_EMBEDDING_MODEL`，或仅设置 `OPENAI_API_KEY` 自动启用

### 🔄 变更

- 记忆库 schema 升到 v3（新增 `embeddings` 表），旧库打开时自动创建

## 💬 [0.10.0] - 2026-12-18

### ✨ 新增

- **自然语言改图**：`causol chat` 中已有当前图时，说「把邮箱验证改成短信验证」这类指令会先由一次小模型调用解析为 `EditOp`，再走确定性的 IR 编辑（校验、接地、revision 语义不变）；解析成本计入最终 costSummary
- `parseEditOp`（容错解析、校验六种 op 字段）与 `buildEditMessages` 编辑提示词
- mock provider 支持编辑提示词（离线可演示自然语言改图）
- 会话脚本新增自然语言改图一步

### 🔄 变更

- `causol chat` 的非 `/` 输入先做意图判断：已有图且含修改动词且不含生成动词时按改图处理，否则按新需求生成
- `editDiagram` 支持 `costOverride`，用于把解析指令的调用成本带到最终成本汇总

## 🔌 [0.9.0] - 2026-12-18

### ✨ 新增

- **多 provider 支持**：`deepseek`、`openai`、`custom`（任意 OpenAI 兼容端点）；共享 `OpenAiCompatibleProvider`，由 `src/application/providers.ts` 定义 base URL 与分层模型
- 环境变量：`OPENAI_API_KEY`、`CAUSOL_API_KEY`+`CAUSOL_BASE_URL`、`CAUSOL_MODEL` / `CAUSOL_MODEL_SMALL` / `CAUSOL_MODEL_LARGE`、`CAUSOL_DEEPSEEK_BASE_URL` / `CAUSOL_OPENAI_BASE_URL`
- **丢弃计数上报**：解析模型输出时被丢弃的非法节点/边以 `L_DROPPED_ENTRIES` lint 上报并触发修复轮次
- 价目表补充 `gpt-4o-mini` / `gpt-4o`（假设值）

### 🔄 变更

- `DeepSeekProvider` 成为 `OpenAiCompatibleProvider` 的薄预设；`causol doctor` 的 `--probe` 逐个校验已配置的 provider
- `custom` provider 的 key 可以是任意 ≥ 8 字符的串；DeepSeek / OpenAI 仍要求 `sk-` 格式

## 🛡️ [0.8.0] - 2026-12-18

### ✨ 新增

- **接地门控 `--grounding-gate`**：接地率低于阈值时以 `E_GROUNDING` 失败（退出码 2），不写出流程图；`--grounding-threshold <0-100>` 可调阈值（默认 85）
- **决策节点规则**：`L_DECISION_BRANCHES`（菱形节点出边少于 2 条）与 `L_BRANCH_LABEL`（出边缺少分支标签）作为 lint 进入修复轮次
- **顶层错误处理**：未捕获异常统一输出 `✖ 消息` 并退出 2，`CAUSOL_DEBUG=1` 时附带堆栈
- SQLite 增加 `busy_timeout = 5000`，减少并发写入时的锁冲突

### 🔄 变更

- mock provider 不再把最后一个子句画成菱形（它没有第二条分支可用）
- README 增加退出码说明（0 / 1 / 2）

## 🧪 [0.7.0] - 2026-12-18

### ✨ 新增

- **检索分词**：`Intl.Segmenter` 中文分词（词典词直接使用，连续单字合并为二元组），零依赖；mock 评测记忆命中率 0.8 → 0.9
- **`pnpm repro`**：用 mock provider 连续跑两次评测，结果必须彼此一致且与 `eval/expected-mock.json` 一致；不一致时列出差异
- **CI**：`.github/workflows/ci.yml` 在 Node 24 上运行 `pnpm verify` 与 `pnpm repro`
- 评测基准文件 `eval/expected-mock.json`（10 份文档、20 次运行）

### 🔄 变更

- `rank.ts` 打分改为词级重合度（coverage/recall 各半），保留字符二元组回退

## 🔒 [0.6.0] - 2026-12-18

### ✨ 新增

- **数据清理**：`causol memory purge --older-than 30d [--dry-run] [--json]`，删除过期的记忆、流程图与会话日志
- **可选静态加密**：`causol memory encrypt` 启用字段级 AES-256-GCM 加密并迁移已有数据；`CAUSOL_ENCRYPT_AT_REST=1` 让新库从一开始就加密
- **会话日志开关**：`CAUSOL_NO_SESSION_LOG=1` 不把事件流（含需求原文）写到磁盘
- `causol doctor` 增加静态加密状态检查

### 🛠 修复

- **预算预检**：每次调用前按剩余预算计算 `max_tokens` 上限；预算不足以覆盖最低输出时在**调用前**报 `E_BUDGET`，不再先花再拦
- **revision 语义**：相同流程图重复生成不再把 `revision` 当编辑递增；相同 mermaid 来自不同需求时使用独立 id，不覆盖旧图；`saveDiagram` 对无变化的 spec 不做任何改动
- 记忆库加密库在缺少 master key 时明确报错，而不是把密文当明文显示

### 🔄 变更

- `MemoryPort.recordEpisode` 返回 `{ diagramId, episodeId, created, revision }`；`saveDiagram` 返回 `{ changed, revision }`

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
