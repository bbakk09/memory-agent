# 路演操作手册

目标：**90 秒内**让观众看到三个能力都真的在跑，并且有数字。

## 上台前 5 分钟检查

```powershell
chcp 65001                       # 中文不乱码
agent --version                  # 0.1.0
agent auth list                  # deepseek 状态应为“生效 / vault”
node src/index.ts demo           # 预热一次，确认没有环境问题
```

- 终端字号 ≥ 16，深色背景（renderer 的 dim 文字在浅色底上偏淡）。
- 关掉其他标签页的通知；窗口宽度 ≥ 100 列，否则表格会折行。
- **断网预案**：`agent replay --session <id>` 用已录制的真实会话重放，零 token；先把可用 session id 记在便签上（`agent cost report` 能看到）。

## 第一幕（约 30 秒）：离线演示三个能力

```powershell
agent demo
```

看点，按出现顺序：

1. `记忆检索...` 与 `路由决策... Tier 3` —— 冷启动时的判断。
2. `验证... 第 1 轮: 语法 ✓ | lint: 2 个问题 → 修复` —— 校验修复闭环。
3. `第 2 轮: 语法 ✓ | lint ✓` —— 修好了。
4. `接地校验... 未支持: "失败后触发短信告警"` —— 幻觉被抓出（需求里没这回事）。
5. 第二幕 `Tier 1 → mock-rule`、`记忆命中 5 条` —— 同样的业务再来一次，档位自己降了。

讲稿一句话：**"它不只是画图，它在解释自己为什么这么画、凭什么这么说。"**

## 第二幕（约 40 秒）：真实模型

```powershell
agent diagram generate --from ./eval/diagrams/payment-retry.md --budget 0.05
```

如果想让观众看清流式输出，就别用 `--json`；如果想强调"这就是数据结构"，用 `--json` 并把结尾的成本块指出来。

看点：`Tier 3 → deepseek-v4-pro`、`tokens ...`、`合计 $0.0xxx / 预算 $0.05`。

## 第二幕替补（约 40 秒）：会话级记忆，改图零成本

网络不稳或想强调"记忆"时，用这个替代真实调用：

```powershell
agent chat --script demo/chat-session.txt
```

看点：

1. 第一段生成后 `写入记忆... Episodic +1`（episodic 层第一次出现在屏幕上）。
2. `/rename start 开始注册` 之后 `计划: 恢复 d_xxx (rev 1) → 重命名 … → 保存为 rev 2`。
3. 结尾 `合计 $0  tokens 0/0  [本地编辑: 未调用模型]` —— **改一个节点不花钱**。

一句话：**"它不是把旧图当图片，而是把旧结构取回来改。"**

真实交互（非脚本）用 `agent chat` 直接进 REPL，键 `/help` 看命令。

## 第三幕（约 20 秒）：审计

```powershell
agent cost report --since 7d
agent memory stats
agent grounding report
```

一句话：**"每一次生成的成本、每一条没依据的声明、每一层记忆的存量，都能事后审计。"**

如果时间只够一条，选 `agent cost report`——"花了多少钱"是观众最直观的指标。

## 被问到时的标准答案

**Q: 为什么不做界面？**
A: 这三个能力是决策过程，决策过程在终端里更直接可审计；`--json` 输出与人类输出同源，接 GUI 只是新增一个 adapter，不动 core。

**Q: 记忆真的省钱吗？**
A: 实测 3 份文档，baseline $0.0392 → 有记忆 $0.0232，净收益 +$0.016（省 41%）。样本小，方向性结论来自 token 数差，价格表变更不影响方向。

**Q: 幻觉怎么判的？**
A: 确定性启发式（字符覆盖率 + 二元组），不用模型自评——可复现、便宜、可解释；局限在 `docs/adr/0004` 里写着。

**Q: 密钥安全吗？**
A: AES-256-GCM 加密落盘、文件权限保护、`auth add` 前先校验、永不回显；防"被翻文件/误提交"，防不了拿到你 Windows 用户令牌的攻击者——README 里也是这么写的。

**Q: 别人能用吗？**
A: 零原生依赖，Node ≥ 24 即可；`pnpm pack` 出一个 tgz 就能装，`agent demo` 不需要 key。
