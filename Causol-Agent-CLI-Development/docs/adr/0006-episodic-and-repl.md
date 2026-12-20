# 🗂 ADR 0006 — REPL 与 episodic 记忆：把「恢复」变成一等操作

- 状态：✅ 已接受
- 日期：2026-11-28
- 版本：v0.2.0

## 背景

v0.1 只能从文本重新生成一张图，把旧图当黑箱；episodic 层恒为 0。设计文档里的「恢复 FlowSpec → 定位节点 → 修改」无法实现。

## 决策

1. 新增 `diagrams` 表（记忆库 schema v2），保存 `spec`、`mermaid`、需求原文、revision
2. `causol chat` 做成 REPL：一个 sessionId 贯穿多轮
3. 编辑走 IR 不走模型：`/rename` `/shape` `/connect` `/remove` 直接改 FlowSpec，重新校验、接地，`revision + 1`；成本汇总标记 `source: "local"`
4. 自然语言改图未实现——把一句话解析成 op 仍需一次模型调用（当前版本不做）

## 理由

- 恢复旧图再改，是「记忆存的是结构而非文本碎片」的直接证据
- 确定性编辑让「零成本修改」可被验证（`tokens 0/0`）
- `--script` 让 REPL 可自动化测试

## 后果

- 旧库打开时自动迁移（`CREATE IF NOT EXISTS` + 版本号更新）
- 编辑只 bump revision，不写 semantic/procedural，避免记忆膨胀
- JSON 输出新增 `costSummary.source = "local"`
