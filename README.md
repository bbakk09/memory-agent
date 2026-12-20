# Causol

Causol 是一个以长期自主认知能力研究为方向的 AI Agent 项目。当前可运行的产品是本仓库内的命令行工具 **causol**：把需求文档转换成经过校验的 Mermaid 流程图，并解释过程中的记忆命中、模型路由、原文依据与成本。

> 当前已实现的是 CLI 及其 Application Services / Core。Plastic Memory Engine（PME）、STCR、Generalization Engine、Autonomous Learning、模型训练与 Desktop App 等属于长期规划，尚未实现。

## 仓库结构

本仓库是一个 Monorepo：两个子项目共享同一个 Git 仓库与历史，但各自保留独立的依赖、lockfile、构建、测试与运行方式。

```text
memory-agent/
├── .github/workflows/          # GitHub Actions（当前：cli.yml）
├── README.md                   # 本文件：项目总入口
├── Causol-Agent-CLI-Development/    # 当前可用的 causol CLI
└── Causol-Agent-WebUI-Development/  # Web UI 预留目录（尚未实现）
```

- **Causol-Agent-CLI-Development**：TypeScript + Node.js + SQLite 的命令行工具。功能包括 FlowSpec 中间表示、Mermaid 输出、校验与有限修复、接地检查、四层记忆、成本路由与预算、BYOK 多 Provider、审计与 Replay、离线 Mock。
- **Causol-Agent-WebUI-Development**：规划中的本地单用户 Web UI。目前只预留目录，尚无代码或可运行版本；后续将复用 CLI 已有的 Application Services / Core，不重复实现核心能力。

## 快速开始（CLI）

环境要求：Node.js **≥ 24**、pnpm。详细命令、密钥配置与全部能力说明见 [CLI README](Causol-Agent-CLI-Development/README.md)。

```bash
cd Causol-Agent-CLI-Development
pnpm install --frozen-lockfile
pnpm dev                       # 进入交互会话
```

常用校验与评测：

```bash
pnpm verify                    # typecheck + lint + test + build
pnpm repro                     # 确定性 mock 评测对拍（零 token）
```

Web UI 尚未提供可运行版本，因此当前没有它的安装或启动命令。

## 整体架构

```text
Web UI（规划中） → Application API（规划中） → Application Services → Core → SQLite / 文件存储 / Model Providers
CLI（当前入口） ────────────────────────────────────────────↗
```

- **Core**：UI 无关的领域逻辑——FlowSpec、校验、Mermaid 生成、编排、记忆策略、成本与接地。
- **Application Services**：对话、生成、自然语言改图、BYOK、Provider 配置、记忆存储、会话日志等应用能力。
- **Adapters**：当前为 `src/adapters/cli`；未来的 Web UI 将放在 `Causol-Agent-WebUI-Development/` 中。
- CLI 与未来 Web UI 共享同一套 Application Services / Core；当前尚未抽取独立共享包。

## 版本关系

- CLI 包名 `causol`，当前版本 **0.11.0**；历史版本 tags 为 `v0.1.0` … `v0.11.0`。
- Web UI 尚无版本（未开始实现）。
- 两个子项目在同一条 Git 历史中演进；Web UI 引入后，其版本与所依赖的 CLI 版本关系将在该子项目文档中说明。

## 数据与隐私

运行数据不在仓库中。在 Windows 上默认位于 `%APPDATA%\agent`（配置/密钥库）与 `%LOCALAPPDATA%\agent`（SQLite 记忆库、会话日志）。记忆加密、日志与数据清理的现有选项见 [CLI README](Causol-Agent-CLI-Development/README.md)。不要把真实密钥、记忆库或会话日志提交到仓库。

## 长期研究方向

Causol 的长期目标是探索更高效、更可靠、更具泛化能力和自主学习能力的认知系统。关注指标包括 Learning Velocity、Cross-domain Generalization、Knowledge Transfer、Autonomous Learning、Metacognition、Cognitive Evolution、Reliability 与 Energy Efficiency。模型参数量不是衡量智能进步的主要标准。

这些是研究方向，不代表当前已具备相应能力。未来可能探索的方向包括：

- Plastic Memory Engine（可塑性记忆）
- STCR（休眠期认知重组，隔离实验与受控晋升）
- Generalization Engine、Autonomous Learning、Evidence Engine
- Cognitive Architecture Evolution、Meta-learning
- Desktop App（复用同一套 Application Services / Core）

## 许可

MIT。见 [Causol-Agent-CLI-Development/LICENSE](Causol-Agent-CLI-Development/LICENSE)。
