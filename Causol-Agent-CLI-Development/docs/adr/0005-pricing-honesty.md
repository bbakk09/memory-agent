# 💵 ADR 0005 — 成本口径与价格表的诚实标注

- 状态：✅ 已接受
- 日期：2026-11-27

## 决策

1. 价格表集中在 `src/core/cost/pricing.ts`，带 `PRICING_UPDATED_AT` 常量，标注为人工假设值
2. 成本 = 实测 token 数 × 价格表，**从不**用预估成本充当实际成本
3. 每次调用必须过 `CostMeter.charge()`，不允许绕过计量
4. `CostSummary.source` 区分 `live` / `mock` / `local`
5. `--budget` 超限即中止并报 `E_BUDGET`

## 后果

- 官方调价后，历史成本需连同 `PRICING_UPDATED_AT` 一起解读
- 未知模型走保守回退（按最贵档计价），保证成本报告不低报
- 推理型模型的思维链计入 output tokens，单次成本可能显著高于可见输出长度
