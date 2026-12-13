# ADR 0006 — REPL 与 episodic 记忆：把"恢复"变成一等操作

- 状态：已接受
- 日期：2026-11-28
- 版本：v0.2.0

## 背景

v0.1 能生成、能检索、能计费，但缺少设计文档 4.1 里最关键的一条：**"恢复 FlowSpec → 定位节点 → 修改 → 无需重新规划整体流程"**。当时的 code 只能"从文本重新生成一张图"，把旧图当黑箱。

episodic 层在 `memory stats` 里恒为 0，等于文档里五层模型只兑现了四层。

## 决策

1. **新增 `diagrams` 表**（记忆库 schema → v2），保存 `spec`、`mermaid`、原始需求文本、revision。episodic 行只存"发生过什么"，指向 diagram id；产物本体不塞进记忆行。
2. **`causol chat` 做成 REPL**：一个进程、一个 sessionId，多轮共享 working memory 与"当前图"。
3. **编辑走 IR，不走模型**：`/rename`、`/shape`、`/connect`、`/remove` 直接改 FlowSpec，重新发射 Mermaid、重新校验、重新接地，然后 `revision + 1`。成本汇总标记为 `source: "local"`，CLI 会明说"未调用模型"。
4. **不假装自然语言改图是免费的**：目前只有确定性命令；把「把邮箱验证改成短信验证」解析成 op 仍需一次模型调用（输入只有 spec + 一句话，比整篇重生成便宜一个数量级）。这条写进 README 的已知限制。

## 理由

- 恢复旧图再改，是这个工具区别于"文本转图"的核心差异：它证明记忆存的是**结构**，不是文本碎片。
- 确定性编辑让"零成本修改"可以被真实验证（成本页显示 `tokens 0/0`、`[本地编辑]`），而不是营销话术。
- 脚本模式（`--script`）让 REPL 可被自动化测试与排练，弥补交互式 TTY 难以在 CI 中验证的问题。

## 后果

- 记忆库多一张表；旧库打开时自动迁移（`CREATE IF NOT EXISTS` + 版本号更新），不丢历史数据。
- 编辑不写 semantic/procedural（那些是"学到的事实"，改图并未产生新事实），只 bump revision；episodic 也不重复记流水，避免记忆膨胀。
- JSON 输出新增 `costSummary.source = "local"`，消费方需要能识别第三种取值。
