# 🧠 causol

<div align="center">

**把需求文档变成经过校验的 Mermaid 流程图，并说清记忆、路由、依据与成本**

[![Node](https://img.shields.io/badge/node-%3E%3D24-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.11.0-orange)](CHANGELOG.md)
[![CI](https://github.com/bbakk09/memory-agent/actions/workflows/cli.yml/badge.svg)](https://github.com/bbakk09/memory-agent/actions/workflows/cli.yml)

一个 CLI 优先的 BYOK 工具 · 智慧记忆 · 成本路由 · 幻觉门控

</div>

> 本 CLI 项目位于 Causol Monorepo 的 `Causol-Agent-CLI-Development/` 子目录，以下命令请在本目录内执行。仓库总览见 [根 README](../README.md)。

```bash
causol diagram generate --from ./requirements.md --budget 0.05
```

---

## ✨ 特性

- 🧭 **FlowSpec 中间表示** — 需求文本 → `FlowSpec` → Mermaid，支持 `flowchart` / `sequence` / `state`
- ✅ **校验与修复** — 语法错误阻断输出；孤立节点、不可达节点、自环、重复边、决策节点缺分支/缺标签作为 lint，触发有限轮次自动修复
- 🧠 **四层记忆** — `working`（会话内）/ `semantic`（事实）/ `episodic`（发生过什么 + 完整 FlowSpec）/ `procedural`（可复用计划）
- 🔎 **混合检索** — 默认关键词分词；配置 embedding 后按向量余弦 + 关键词混合排序
- 🔁 **记忆折叠** — 恢复已存 `FlowSpec`，`/rename` 等指令直接改 IR，**不调用模型、成本为零**
- 💰 **成本路由** — 依据记忆命中数、条件分支数、文本长度选择模型档位，并给出理由与预估
- 📏 **成本计量** — 每次模型调用都过计量器，按 token 计费；调用前按剩余预算限制 `max_tokens`，预算不足时直接拒绝（`E_BUDGET`）
- 🔍 **幻觉门控** — 把节点标签当声明与原文比对，输出接地率与未支持清单（确定性启发式）
- 🔐 **BYOK** — 密钥 AES-256-GCM 加密落盘，写入前先做远端校验
- 🔌 **多 provider** — DeepSeek、OpenAI，或任何 OpenAI 兼容端点（`--provider deepseek|openai|custom`）
- 🧾 **审计与重放** — 会话 JSONL 可查成本/接地，`replay` 可零 token 重放
- 🟢 **离线模式** — `--provider mock` 与 `causol demo` 无需密钥、不产生费用

---

## 🚀 快速开始

**环境要求**

- Node.js **≥ 24**（使用内置 `node:sqlite` 与 TypeScript 类型擦除，无原生编译依赖）
- pnpm 或 npm
- 可选：SVG 渲染需要 `@mermaid-js/mermaid-cli`（复用本机 Chrome/Edge）

```bash
pnpm install
pnpm dev                 # 进入交互会话，显示名称横幅
pnpm build && npm link   # 装成本机命令：causol
```

```bash
causol                        # 交互会话，直接输入需求
causol doctor                 # 自检：Node / 密钥 / 记忆库 / 渲染器 / 目录权限
causol doctor --probe         # 额外做一次免费的远端密钥校验
```

---

## 📖 使用

### 🔑 密钥

```bash
causol auth add --provider deepseek      # 交互式，Ctrl+V 可粘贴，输入不回显
causol auth add --from-clipboard         # 从系统剪贴板读取
causol auth add --key-stdin < key.txt    # 从 stdin 读（脚本 / CI）
causol auth add --key sk-...             # 直接给出（会留在 shell 历史里）
causol auth list
causol auth remove --provider deepseek
```

密钥写入前会统一清洗：去掉括号粘贴转义符、`Bearer ` 前缀、引号与换行，再校验格式。

| provider | key 环境变量 | 默认端点 | Tier 1/2 · Tier 3 |
|---|---|---|---|
| `deepseek` | `DEEPSEEK_API_KEY` | `https://api.deepseek.com` | `deepseek-flash` · `deepseek-v4-pro` |
| `openai` | `OPENAI_API_KEY` | `https://api.openai.com/v1` | `gpt-4o-mini` · `gpt-4o` |
| `custom` | `CAUSOL_API_KEY` | 由 `CAUSOL_BASE_URL` 指定 | `CAUSOL_MODEL`（或 `CAUSOL_MODEL_SMALL` / `CAUSOL_MODEL_LARGE`） |

- 端点可用 `CAUSOL_DEEPSEEK_BASE_URL` / `CAUSOL_OPENAI_BASE_URL` 覆盖（代理或自建网关）
- 模型可用 `CAUSOL_MODEL_SMALL` / `CAUSOL_MODEL_LARGE` 覆盖
- `custom` 要求设置 `CAUSOL_BASE_URL`（含版本路径，如 `https://host/v1`），key 长度 ≥ 8 即可
- 未知模型没有价目表时按最贵已知档计价，成本只高不低

### 📊 生成

```bash
causol diagram generate --from ./req.md               # 文件
causol diagram generate --from "描述支付失败重试流程"   # 内联文本
causol diagram generate --from -                      # 从 stdin 读（剪贴板 / 管道）
causol diagram generate --from ./req.md --type flowchart
causol diagram generate --from ./req.md --provider deepseek|mock
causol diagram generate --from ./req.md --budget 0.05
causol diagram generate --from ./req.md --no-memory    # 跳过记忆
causol diagram generate --from ./req.md --grounding-gate           # 接地不达标即失败（退出码 2）
causol diagram generate --from ./req.md --grounding-threshold 90   # 阈值 0-100，默认 85
causol diagram generate --from ./req.md --json         # stdout 只含 JSON
causol diagram generate --from ./req.md --out ./out    # 产物目录
causol diagram generate --from ./req.md --no-render    # 只出 .mmd
```

产物：`./out/<title>.mmd`，可选 `<title>.svg`。

生成期间终端显示心跳（用时、思考字符数）；连接空闲超过 30 秒会以 `E_IDLE_TIMEOUT` 断开；模型返回的不是流程图时以 `E_EMPTY_RESULT` 失败。

### 🧠 记忆

```bash
causol memory stats
causol memory list --tier working|semantic|episodic|procedural [--limit 20] [--json]
causol memory query "支付超时阈值"
causol memory forget --tier working
causol memory export [--out memory.json]
causol memory purge --older-than 30d [--dry-run] [--json]   # 清理过期记忆、流程图与会话日志
causol memory encrypt [--json]                              # 启用字段级加密并迁移已有数据
causol memory reindex [--force] [--json]                    # 为已有记忆计算向量（需配置 embedding）
```

**向量检索（可选）**：默认是关键词分词检索。配置一个 OpenAI 兼容的 embeddings 端点即可开启混合检索（向量余弦 + 关键词）：

| 变量 | 说明 |
|---|---|
| `CAUSOL_EMBEDDING_BASE_URL` | 端点（含版本路径），默认 `https://api.openai.com/v1` |
| `CAUSOL_EMBEDDING_API_KEY` | 密钥；缺省回退 `OPENAI_API_KEY` |
| `CAUSOL_EMBEDDING_MODEL` | 模型，默认 `text-embedding-3-small` |

只设置 `OPENAI_API_KEY` 时自动启用 OpenAI embeddings。配置后新写入的记忆自动向量化，旧记忆用 `causol memory reindex` 补齐；embedding 失败会自动回退关键词检索，不会让生成失败。embedding 调用的费用暂未计入 `costSummary`。

> 数据落盘策略见下方「隐私与数据」。

### 🔐 隐私与数据

| 数据 | 位置 |
|---|---|
| 密钥库（AES-256-GCM） | `%APPDATA%\agent\credentials.json` + `master.key` |
| 记忆与流程图 | `%LOCALAPPDATA%\agent\memory.db` |
| 会话日志（含需求原文） | `%LOCALAPPDATA%\agent\sessions\<id>.jsonl` |
| 产物 | `./out/` |

```bash
causol memory encrypt                      # 启用静态加密（字段级 AES-256-GCM，与密钥库共用 master key）
$env:CAUSOL_ENCRYPT_AT_REST = "1"          # 或让新库从一开始就加密
$env:CAUSOL_NO_SESSION_LOG = "1"           # 不把事件流写到磁盘
causol memory purge --older-than 30d --dry-run   # 先看会删多少，再真正清理
```

- 加密是**粘性**的：一旦启用，之后每次打开自动加解密；备份时必须连同 `master.key` 一起备份，否则无法恢复
- 未启用加密时，`memory.db` 与会话日志是明文；需要严格保密请先 `memory encrypt`，再配合 `CAUSOL_NO_SESSION_LOG=1`
- `memory purge` 会同时清理记忆、流程图与旧会话日志

### 💬 会话

```bash
causol chat                          # 交互式，会话级记忆
causol chat --script ./script.txt    # 按行回放；- 表示读 stdin
```

会话内命令：`/show` `/rename <id> <label>` `/shape <id> <shape>` `/connect <from> <to> [label]` `/remove <id>` `/resume <diagramId>` `/save [path]` `/memory` `/help` `/quit`。

已有当前图时，直接说修改指令（例如「把邮箱验证改成短信验证」）会先让模型把这句话解析成一个编辑操作（一次小模型调用），再执行确定性的 IR 编辑与校验；`/rename` 等命令仍然零成本。

`--script` 文件中 `#` 开头的行作为旁白打印。

### 🔍 审计

```bash
causol cost report [--session <id>] [--since 7d] [--json]
causol grounding report [--session <id>] [--json]
causol replay --session <id> [--json] [--fast]
```

### 🧪 离线与评测

```bash
causol demo                              # 离线演示：校验修复、接地拦截、记忆降档
pnpm eval:diagram -- --provider mock     # 确定性基线
pnpm eval:diagram -- --provider deepseek # 真实调用，需密钥
```

---

## 📋 粘贴与复制

```bash
causol auth add --from-clipboard                     # 密钥
Get-Clipboard | causol diagram generate --from -     # 需求文档（PowerShell）
pbpaste | causol diagram generate --from -           # macOS
```

```bash
causol diagram generate --from ./req.md --json       # 机器可读
causol cost report --json
causol --no-color diagram generate --from ./req.md   # 关闭颜色（等价 NO_COLOR=1）
```

> 管道 / 重定向时颜色自动关闭。Windows PowerShell 5.1 的 `>` 会写成 UTF-16LE，请用 `| Out-File -Encoding utf8`。
> 多行内容请走 `--from -` 或 `--script -`——交互提示按行读取，是终端行为。

---

## 📦 JSON 输出

```json
{
  "version": 1,
  "diagram": { "id": "d_xxx", "title": "...", "kind": "flowchart", "mermaid": "...", "files": { "mmdPath": "..." } },
  "grounding": { "claims": [], "supportedCount": 7, "unsupportedCount": 1, "rate": 0.875, "threshold": 0.85, "passed": true, "unsupportedClaims": [] },
  "validation": { "syntaxOk": true, "lintIssues": [], "round": 1 },
  "costSummary": { "retrievalUsd": 0, "generationUsd": 0.0089, "validationUsd": 0, "memoryWriteUsd": 0, "totalUsd": 0.0089, "budgetUsd": 0.05, "tokens": { "input": 508, "output": 3969 }, "source": "live" }
}
```

`costSummary.source`：`live`（真实模型）/ `mock`（离线回放 / 规则）/ `local`（本地编辑，未调用模型）。

---

## 🏗️ 架构

```
src/
├── core/           # UI 无关、零 IO：事件契约、类型、IR（发射/校验/编辑）、记忆策略、成本、接地
├── application/    # 服务接口 + 存储（SQLite 记忆与 diagrams、vault 文件、会话日志）
├── adapters/cli/   # commander 命令与事件渲染，唯一接触 chalk/stdout 的层
└── eval/           # 评测脚本
```

约束（由 `pnpm lint` 强制）：

1. `src/core/**` 不得引用 `adapters/`、`application/`，不得引用 `chalk` / `ora` / `commander` / `node:readline`，不得出现 `console.*` 或 `process.stdout`。
2. adapter 只调用 `application/` 暴露的服务。
3. 所有面向用户的信息先构造为 `AgentEvent`，再由 adapter 渲染。

设计记录见 [`docs/adr/`](docs/adr/)。

---

## 🛠️ 开发

```bash
pnpm dev -- demo     # 直接跑 TS
pnpm verify          # typecheck + lint + test + build
pnpm repro           # 确定性 mock 评测跑两次，对照 eval/expected-mock.json
pnpm typecheck
pnpm test            # node:test
pnpm lint            # 架构边界检查
pnpm build           # 产出 dist/
```

`pnpm repro -- --update` 用于在你**有意**改变评测结果时更新基准文件。

### 退出码

| 退出码 | 含义 |
|---|---|
| `0` | 成功 |
| `1` | 已取消或无可执行操作（例如 `auth remove` 时库里没有密钥） |
| `2` | 参数错误、生成失败、预算不足、接地门控未通过或未捕获异常 |

设置 `CAUSOL_DEBUG=1` 可在未捕获异常时打印堆栈。

---

## ⚠️ 已知限制

- 🌐 接地校验是启发式：同义改写可能误报，长实体可能漏报；不覆盖边上的条件分支
- 💵 成本价格表是人工假设值（`src/core/cost/pricing.ts`），引用前需核对官方价目
- 🔎 默认检索是关键词分词（`Intl.Segmenter`）；配置 embedding 后为混合检索（向量 + 关键词）。未配置时同义词（如「等了很久」 vs 「超时」）仍命中不了；embedding 调用费用未计入成本汇总
- 🔑 密钥保护是文件级（AES-256-GCM + 文件权限），不防已获得系统账户权限的攻击者
- 📝 自然语言改图依赖启发式意图判断（含修改动词且不含生成动词才按改图处理），解析本身需要一次模型调用；确定性命令（`/rename` 等）不走模型

---

## 📄 许可

MIT
