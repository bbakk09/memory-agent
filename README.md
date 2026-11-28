# agent-cli

把一份需求文档变成**经过校验的 Mermaid 流程图**，并在终端里把三件事说清楚：**记忆命中了几条、为什么选这一档模型、哪条声明没有原文依据、花了多少钱**。

> 仓库：Gitee <https://gitee.com/newstarkk23/memory-agent> · GitHub 镜像 <https://github.com/bbakk09/memory-agent>
> 当前版本 `v0.3.0`，变更见 [CHANGELOG.md](CHANGELOG.md)，实测数字见 [docs/EVIDENCE.md](docs/EVIDENCE.md)。

CLI 优先是刻意的选择：这三个能力的本质是**决策过程**，而决策过程在终端里以流式日志和 `--json` 结构化输出呈现，比在图形界面里更直接、更可审计。`core` 与渲染层严格分离，未来接 GUI 只是新增一个 adapter。

## 60 秒上手

```bash
git clone https://gitee.com/newstarkk23/memory-agent.git
cd memory-agent
pnpm install
node src/index.ts demo          # 离线演示三个能力，不需要 API key，不花钱
```

真实模型：

```bash
export DEEPSEEK_API_KEY=sk-...        # 或：agent auth add --provider deepseek
node src/index.ts diagram generate --from ./eval/diagrams/payment-retry.md
```

产物落在 `./out/`：`.mmd` 永远生成，`.svg` 需要可选的 mermaid-cli。

## 环境要求

- **Node.js ≥ 24**（用到内置 `node:sqlite` 与 TS 类型擦除）
- pnpm 或 npm
- 可选：SVG 预览需要额外装 `@mermaid-js/mermaid-cli`（它依赖一个浏览器；CLI 会复用你本机的 Chrome/Edge，不下载 Chromium）：

  ```bash
  pnpm add -D @mermaid-js/mermaid-cli
  ```

**零原生依赖**：不需要 Python、不需要 MSVC/VS Build Tools、不需要管理员权限。这是为了"装上就能用、fork 就能跑"（见 `docs/adr/0002`）。

> 为什么 mermaid-cli 不做成默认依赖：它有 190+ 个传递依赖且会尝试下载 Chromium，在中国大陆网络下会让 `npm i` 卡住十几分钟甚至失败。核心工具本身 3 秒装完，`.mmd` 永远产出，SVG 按需安装。

## 三种用法

| 场景 | 做法 |
|---|---|
| 仓库内开发 | `pnpm dev -- --version`，直接跑 TS，无需构建 |
| 装成本机命令 | `pnpm build && npm link` → `agent ...` |
| 发给别人 | `pnpm pack` → `npm i -g ./agent-cli-0.1.0.tgz` |

## 命令一览

```bash
agent doctor                            # 自检环境：Node / 密钥 / 记忆库 / 渲染器 / 目录权限

agent auth add --provider deepseek      # 交互式输入（不回显），先校验再加密落盘
agent auth add --key-stdin < key.txt   # CI/脚本用，从 stdin 读，不落交互提示
agent auth list
agent auth remove --provider deepseek

agent diagram generate --from ./req.md                  # 文件
agent diagram generate --from "描述支付失败重试流程"      # 内联文本
agent diagram generate --from ./req.md --json           # 机器可读（stdout 只有 JSON）
agent diagram generate --from ./req.md --provider mock  # 离线
agent diagram generate --from ./req.md --budget 0.05    # 单任务成本上限（USD）
agent diagram generate --from ./req.md --no-memory      # 跳过记忆（调试）
agent diagram generate --from ./req.md --no-render      # 只出 .mmd

agent memory stats                      # 各层条数
agent memory list --tier semantic
agent memory query "支付超时阈值"
agent memory forget --tier working
agent memory export --out memory.json

agent cost report --since 7d            # 成本审计
agent grounding report                  # 接地审计（逐会话）
agent replay --session <id>             # 重放真实会话，零 token
agent chat                               # 交互式会话：改图不重画
agent chat --script demo/chat-session.txt # 回放脚本（演示/测试）
agent demo                              # 两幕离线演示
pnpm eval:diagram -- --provider deepseek # 评测三个能力
```

## 三个能力怎么看

**智慧记忆**——五层模型（working / semantic / episodic / procedural），v0.1 实现了 working + semantic + procedural。门控先判断"值不值得检索"，再按关键词+二元组排序取回；写入只存**约束与规则句**，不搬运整段原文。

```
◆ 记忆检索...
    Procedural 1 条
      · 计划「支付失败重试」：提交支付 → 调用支付网关 → ...
    Semantic   4 条
      · 如果失败原因是网络超时，则最多重试 3 次，每次间隔 3 秒 (0.58)
◆ 路由决策... Tier 1 → deepseek-flash
    理由: 记忆命中 5 条，无需前沿模型
```

**成本路由**——按"记忆命中数 / 条件分支数 / 文本长度"预测所需档位，每一次都给出理由与预估；每次调用都过 `CostMeter`，`--budget` 超限直接中止。

**幻觉门控**——把每个节点标签当作一条"声明"，与原文做字符/二元组比对，输出接地率与未支持清单。注意它**不会替你改图**，只报告；是否放行由阈值决定（默认 85%）。

## 会话级记忆：`agent chat`

REPL 里一个进程跑多轮，会话上下文不丢。关键在第二句：它**恢复已存的 FlowSpec**，在 IR 上改一个节点，而不是从头重画。

```text
> 帮我画一个用户注册流程，包含邮箱验证
◆ 路由决策... Tier 3 → deepseek-v4-pro
◆ 写入记忆... Semantic +4 · Procedural +1 · Working +1 · Episodic +1
✓ 完成  diagram d_074d626a

> /rename email 短信验证
◆ 计划: 恢复 d_074d626a (rev 1) → 重命名节点 email → "短信验证" → 重新校验 → 重新接地 → 保存为 rev 2
◆ 验证... 第 1 轮: 语法 ✓ | lint ✓
  合计 $0  tokens 0/0  [本地编辑: 未调用模型]        ← 改一个节点，零成本
```

命令：`/show` `/rename` `/shape` `/connect` `/remove` `/resume <id>` `/save` `/memory` `/help` `/quit`。

诚实说明：`/rename` 这类是**确定性命令**，真的不花钱；如果你用自然语言说「把邮箱验证改成短信验证」，把这句解析成一个编辑操作仍需一次模型调用（输入只有 spec + 一句话，比整篇重生成便宜一个数量级），当前版本**没有**实现自然语言改图。

`--script` 按行回放，`-` 从 stdin 读，`#` 开头的行作为旁白打印——路演排练与自动化测试都靠它。

## 评测

```bash
pnpm eval:diagram -- --provider mock      # 免费、确定性，适合 CI
pnpm eval:diagram -- --provider deepseek  # 真实数字，真实花费
```

数据集是 `eval/diagrams/` 下的 10 份需求文档（订单、支付、退款、风控、库存、发票、物流、对账、优惠券、登录）。

每份文档跑两遍：关记忆（baseline）与开记忆（顺跑，后一份能命中前一份），因此：

```
memoryNetCost = baselineCost − memoryCost − memoryWriteCost
```

**这是本项目最关键的单指标**：为正说明记忆省下的生成成本超过了它的写入/检索成本，为负说明记忆是净负担。数字见 `docs/EVIDENCE.md`。

## JSON 契约

`--json` 的 stdout 只有 JSON，供脚本与未来的 GUI/HTTP adapter 复用：

```json
{
  "version": 1,
  "diagram": { "id": "d_xxx", "title": "...", "kind": "flowchart", "mermaid": "...", "files": { "mmdPath": "...", "svgPath": "..." } },
  "grounding": { "claims": [], "supportedCount": 7, "unsupportedCount": 1, "rate": 0.875, "threshold": 0.85, "passed": true, "unsupportedClaims": [{ "text": "失败后触发短信告警", "reason": "需求文档中无对应描述（字符覆盖 38%）" }] },
  "validation": { "syntaxOk": true, "lintIssues": [], "round": 1 },
  "costSummary": { "retrievalUsd": 0, "generationUsd": 0.0089, "totalUsd": 0.0089, "budgetUsd": 0.05, "tokens": { "input": 508, "output": 3969 }, "source": "live" }
}
```

## 架构

```
src/
├── core/           # UI 无关、零 IO：事件、类型、IR（发射/校验/编辑）、记忆策略、成本、接地
├── application/    # 稳定服务接口 + 存储（SQLite 记忆与 diagrams、vault 文件、会话日志）
├── adapters/cli/   # commander 命令 + 事件渲染（唯一碰 chalk/stdout 的地方）
└── eval/           # 评测脚本
```

三条纪律，由 `pnpm lint`（`scripts/check-boundaries.mjs`）强制：

1. `src/core/**` 不得 import `adapters/`、`application/`，不得引用 `chalk`/`ora`/`commander`/`node:readline`，不得出现 `console.*` 或 `process.stdout`。
2. adapter 只调 `application/`，不直接碰 core 内部。
3. 所有用户可见信息先成为 `AgentEvent`，再渲染。

## Windows 注意

- **中文乱码**：默认代码页 936，管道/重定向前先 `chcp 65001`。
- **`pnpm link --global` 后找不到命令**：pnpm 全局 bin 不在 PATH，先 `pnpm setup` 并重开终端；或改用 `npm link`。
- **交互式输入**请在 Windows Terminal / PowerShell 里跑，Git Bash（mintty）没有 ConPTY，会错乱。

## 已知限制（请当作事实，不要当作待办）

- **接地是启发式**：同义改写会误报，长实体可能漏报；不覆盖边上的条件分支。详见 `docs/adr/0004`。
- **价格表是人工假设值**，见 `src/core/cost/pricing.ts` 顶部与 `docs/adr/0005`；引用成本前请核对官方价目。
- **密钥保护是文件级**：AES-256-GCM + 文件权限，防"被翻文件/误提交 git"，防不了拿到你 Windows 用户令牌的攻击者。
- **episodic 记忆存的是"发生过什么"**：episodic 行只记摘要并指向 `diagrams` 表；删掉某张图不会连带删掉历史事实，反之亦然。
- **自然语言改图未实现**：`agent chat` 目前只支持确定性编辑命令（`/rename` 等），见 `docs/adr/0006`。
- **检索是关键词/二元组**，不是向量检索；本机没有可达的 embedding 模型，硬做只会得到"看起来像向量"的假东西。

## 开发

```bash
pnpm dev -- demo     # 直接跑 TS
pnpm verify          # typecheck + lint + test + build，一条命令
pnpm typecheck       # tsc --noEmit
pnpm test            # node:test
pnpm lint            # 架构边界检查
pnpm build           # 产出 dist/（打包用）
```

两个远端（Gitee 为 origin，GitHub 为镜像）：`git pushall` 一次推两边的分支与标签（本地别名，等价于 `git push origin main && git push github main && git push origin --tags && git push github --tags`）。

## 许可

MIT
