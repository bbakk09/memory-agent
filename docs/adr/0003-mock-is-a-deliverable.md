# ADR 0003 — 离线 provider 是一等交付物

- 状态：已接受
- 日期：2026-11-27

## 背景

演示与评审场景的现实约束：使用者手里可能没有 DeepSeek 的 key，现场网络也可能不可用。如果"没有 key 就跑不起来"，工具在最需要展示的场合就是空的。

## 决策

`--provider mock` 与真实 provider 走**完全相同的 core 路径**（门控 → 检索 → 路由 → 生成 → 校验 → 接地 → 写记忆），只在 `ModelProvider` 这一层替换为规则拼装或固定脚本回放。

- `MockProvider`（规则）：把需求文本切成子句铺成流程图，覆盖任意输入。
- `MockProvider({ scripted })`：按调用次序回放预置 FlowSpec，用于演示"校验修复"与"接地拦截"。
- `causol demo`：两幕脚本化演示，写入临时数据目录，不污染用户记忆库。
- `causol replay --session <id>`：重放真实会话的 JSONL 事件流，零 token、真数据。

## 理由

- 评估者零配置即可看到全部三个能力。
- mock 是评测的确定性基线：真实模型输出会抖动，回归测试需要不抖的对照。
- 如果 mock 换不进去，说明 `ModelProvider` 边界画错了——它同时是一个架构测试。

## 后果

- 必须防止"假数字混入结论"：`CostSummary.source` 标记 `mock`/`live`，mock 价格为 0，CLI 明确打印 `[mock: 未调用真实模型]`，评测脚本在 mock 下提示成本指标无意义。
