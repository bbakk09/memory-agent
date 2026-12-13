# causol

把一份需求文档转换成**经过校验的 Mermaid 流程图**，并在终端里输出这次生成的记忆命中、路由理由、接地结果和成本。

```
causol diagram generate --from ./requirements.md --budget 0.05
```

## 功能

| 能力 | 说明 |
|---|---|
| 流程图生成 | 需求文本 → `FlowSpec`（中间表示）→ Mermaid。支持 `flowchart` / `sequence` / `state` |
| 校验与修复 | 语法错误阻断输出；风格问题（孤立节点、不可达节点、自环、重复边）作为 lint，触发有限轮次的自动修复 |
| 智慧记忆 | 四层记忆：`working`（会话内）、`semantic`（事实）、`episodic`（发生过什么 + 完整 FlowSpec）、`procedural`（可复用计划）。门控决定是否检索，命中后注入提示词 |
| 记忆折叠 | 已生成的图存库，`/rename` 等指令恢复 `FlowSpec` 后直接改 IR，**不调用模型、成本为零** |
| 成本路由 | 依据记忆命中数、条件分支数、文本长度选择模型档位，并给出人类可读的理由与预估 |
| 成本计量 | 每次模型调用都过计量器，按 token 计费；`--budget` 超限中止 |
| 幻觉门控 | 把每个节点标签当作声明，与原文做字符/二元组比对，输出接地率与未支持清单（确定性启发式，非模型自评） |
| BYOK | 密钥 AES-256-GCM 加密落盘，`causol auth add` 先做远端校验再保存；环境变量仅作回退 |
| 审计与重放 | `cost report` / `grounding report` 读会话 JSONL；`replay` 可零 token 重放一次真实会话 |
| 离线模式 | `--provider mock` 与 `causol demo` 不需要任何密钥、不产生费用 |

## 环境要求

- Node.js **≥ 24**（使用内置 `node:sqlite` 与 TypeScript 类型擦除，无原生编译依赖）
- pnpm 或 npm
- 可选：SVG 渲染需要 `@mermaid-js/mermaid-cli`（复用本机 Chrome/Edge，不下载 Chromium）

```bash
pnpm add -D @mermaid-js/mermaid-cli
```

## 安装

```bash
# 1. 仓库内开发：直接跑 TypeScript，无需构建
pnpm install
pnpm dev                 # 进入交互会话（显示名称横幅）
pnpm dev -- --version

# 2. 装成本机命令
pnpm build
npm link                 # 之后直接用 causol

# 3. 打包分发
pnpm pack                       # 生成 causol-<version>.tgz
npm i -g ./causol-0.5.0.tgz
```

首次使用建议先跑自检：

```bash
causol                 # 交互会话：显示横幅，直接输入需求
causol doctor          # Node / 密钥 / 记忆库 / 渲染器 / 目录权限
causol doctor --probe  # 额外做一次免费的远端密钥校验
```

## 命令

### 环境与密钥

```bash
causol doctor [--json] [--probe]
causol auth add --provider deepseek          # 交互式，Ctrl+V 可粘贴，输入不回显
causol auth add --from-clipboard             # 直接从系统剪贴板读取
causol auth add --key-stdin < key.txt        # 从 stdin 读，供脚本/CI
causol auth add --key sk-...                 # 直接给出（会留在 shell 历史里）
causol auth list
causol auth remove --provider deepseek
```

密钥在写入前统一清洗：去掉终端"括号粘贴"转义符、`Bearer ` 前缀、引号与换行，再校验格式。

### 生成

```bash
causol diagram generate --from ./req.md               # 文件
causol diagram generate --from "描述支付失败重试流程"   # 内联文本
causol diagram generate --from -                      # 从 stdin 读（可接剪贴板/管道）
causol diagram generate --from ./req.md --type flowchart
causol diagram generate --from ./req.md --provider deepseek|mock
causol diagram generate --from ./req.md --budget 0.05
causol diagram generate --from ./req.md --no-memory    # 跳过记忆
causol diagram generate --from ./req.md --json         # stdout 只含 JSON
causol diagram generate --from ./req.md --out ./out    # 产物目录
causol diagram generate --from ./req.md --no-render    # 只出 .mmd
```

产物：`./out/<title>.mmd`，可选 `<title>.svg`。

生成期间终端会显示心跳（已用时、已接收的思考字符数）；连接空闲超过 30 秒会自动断开并给出错误码 `E_IDLE_TIMEOUT`。若模型返回的不是流程图（例如输入其实是一句问答），命令会以 `E_EMPTY_RESULT` 失败并提示换一种描述，而不是输出一张空图。

## 粘贴与复制

输入侧全部走标准流，不依赖终端专有协议：

```bash
causol auth add --from-clipboard                     # 密钥粘贴
Get-Clipboard | causol diagram generate --from -     # 需求文档粘贴（PowerShell）
pbpaste | causol diagram generate --from -           # macOS
```

输出侧：

```bash
causol diagram generate --from ./req.md --json       # 机器可读，便于复制/入库
causol cost report --json
causol --no-color diagram generate --from ./req.md   # 关闭颜色（等价 NO_COLOR=1）
```

管道/重定向时颜色本就自动关闭。Windows PowerShell 5.1 的 `>` 会写成 UTF-16LE，要让文件可被 `JSON.parse` 读取，请用 `| Out-File -Encoding utf8`。

整段多行内容（需求文档、一整段会话脚本）请走 `--from -` 或 `--script -`，不要贴进交互提示——readline 会按行拆分，那是终端的行缓冲行为，不是本工具能改的。

### 记忆

```bash
causol memory stats
causol memory list --tier working|semantic|episodic|procedural [--limit 20] [--json]
causol memory query "支付超时阈值"
causol memory forget --tier working
causol memory export [--out memory.json]
```

### 会话

```bash
causol chat                                   # 交互式，会话级记忆
causol chat --script ./script.txt             # 按行回放；- 表示读 stdin
```

会话内命令：`/show`、`/rename <id> <label>`、`/shape <id> <shape>`、`/connect <from> <to> [label]`、`/remove <id>`、`/resume <diagramId>`、`/save [path]`、`/memory`、`/help`、`/quit`。

`--script` 文件中以 `#` 开头的行作为旁白打印，其余按会话输入处理。

### 审计

```bash
causol cost report [--session <id>] [--since 7d] [--json]
causol grounding report [--session <id>] [--json]
causol replay --session <id> [--json] [--fast]
```

### 离线演示与评测

```bash
causol demo                                   # 两幕离线演示：校验修复、接地拦截、记忆降档
pnpm eval:diagram -- --provider mock         # 确定性基线
pnpm eval:diagram -- --provider deepseek     # 真实调用，需密钥
```

## JSON 输出

`--json` 时 stdout 只有 JSON，供脚本或其他前端复用：

```json
{
  "version": 1,
  "diagram": { "id": "d_xxx", "title": "...", "kind": "flowchart", "mermaid": "...", "files": { "mmdPath": "..." } },
  "grounding": { "claims": [], "supportedCount": 7, "unsupportedCount": 1, "rate": 0.875, "threshold": 0.85, "passed": true, "unsupportedClaims": [] },
  "validation": { "syntaxOk": true, "lintIssues": [], "round": 1 },
  "costSummary": { "retrievalUsd": 0, "generationUsd": 0.0089, "validationUsd": 0, "memoryWriteUsd": 0, "totalUsd": 0.0089, "budgetUsd": 0.05, "tokens": { "input": 508, "output": 3969 }, "source": "live" }
}
```

`costSummary.source` 取值：`live`（真实模型）、`mock`（离线回放/规则）、`local`（本地编辑，未调用模型）。

## 架构

```
src/
├── core/           # UI 无关、零 IO：事件契约、类型、IR（发射/校验/编辑）、记忆策略、成本、接地
├── application/    # 服务接口 + 存储（SQLite 记忆与 diagrams、vault 文件、会话日志）
├── adapters/cli/   # commander 命令与事件渲染，唯一接触 chalk/stdout 的层
└── eval/           # 评测脚本
```

约束（由 `pnpm lint` 强制）：

1. `src/core/**` 不得引用 `adapters/`、`application/`，不得引用 `chalk`/`ora`/`commander`/`node:readline`，不得出现 `console.*` 或 `process.stdout`。
2. adapter 只调用 `application/` 暴露的服务。
3. 所有面向用户的信息先构造为 `AgentEvent`，再由 adapter 渲染。

设计记录见 `docs/adr/`。

## 开发

```bash
pnpm dev -- demo     # 直接跑 TS
pnpm verify          # typecheck + lint + test + build
pnpm typecheck
pnpm test            # node:test
pnpm lint            # 架构边界检查
pnpm build           # 产出 dist/
```

## 已知限制

- 接地校验是启发式：同义改写可能误报，长实体可能漏报；不覆盖边上的条件分支。
- 成本价格表是人工假设值（`src/core/cost/pricing.ts`），引用前需核对官方价目。
- 记忆检索是关键词/二元组匹配，不是向量检索。
- 密钥保护是文件级（AES-256-GCM + 文件权限），不防已获得系统账户权限的攻击者。
- 自然语言改图未实现；会话中的编辑是确定性指令。

## 许可

MIT
