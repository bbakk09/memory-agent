# 🧪 ADR 0003 — 离线 provider 是一等公民

- 状态：✅ 已接受
- 日期：2026-11-27

## 背景

使用者手里可能没有模型 API Key，网络也可能不可用。没有 key 就跑不起来的工具，在最需要验证的场合是空的。

## 决策

`--provider mock` 与真实 provider 走**完全相同的 core 路径**，只在 `ModelProvider` 这一层替换：

- `MockProvider`（规则）：把需求文本切成子句铺成流程图，覆盖任意输入
- `MockProvider({ scripted })`：按调用次序回放预置 FlowSpec，用于验证修复与接地
- `causol demo`：两幕脚本化演示，写入临时目录，不污染用户记忆库
- `causol replay --session <id>`：零 token 重放真实会话

## 理由

- 零配置即可看到全部能力。
- 评测的确定性基线：真实模型输出会抖动，回归测试需要不抖的对照。
- mock 换不进去，说明 `ModelProvider` 边界画错了——它同时是一个架构测试。

## 后果

- 防止假数字混入结论：`CostSummary.source` 区分 `mock` / `live`，mock 价格为 0，CLI 会打印 `[mock: 未调用真实模型]`。
