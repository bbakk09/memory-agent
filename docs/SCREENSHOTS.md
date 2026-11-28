# 截图清单（路演 PPT 用）

目标：每张图只讲一件事，且**事后能原样复现**。照着拍，不用再想"当时那行是怎么出来的"。

## 拍之前的终端设置（30 秒，省掉返工）

```powershell
chcp 65001                                  # 中文不乱码
$env:NO_COLOR = ""                          # 保留颜色（默认就带颜色）
$Host.UI.RawUI.WindowSize = New-Object Management.Automation.Host.Size(110, 32)
```

- 窗口**宽度 ≥ 100 列**：成本表、记忆表不会折行；窄于 80 列时 Mermaid 会被硬折。
- 字号 ≥ 16，深色背景。渲染器里大量用 `dim`（灰色）表示"次要信息"，浅色底上会看不清。
- 建议用 **Windows Terminal**，不要用 Git Bash（mintty 下 spinner 会有残影）。
- 想要纯净黑白截图：`$env:NO_COLOR="1"`，chalk 会自动关闭颜色（但 `ora`/`@clack/prompts` 的部分符号仍在）。

## 六张图

实测输出规模（v0.2.1）：

| 命令 | 行数 | 最长行 | 建议窗口 |
|---|---|---|---|
| `agent demo` | 61（两幕各约 30 行） | 84 字符 | 100 列 × 40 行，或每幕各截一张 |
| `agent chat --script ...` | 73 | 76 字符 | 100 列 × 40 行，分 2～3 张 |
| `diagram generate`（默认） | 视输出而定 | 含流式 JSON | 拍结尾成本块即可 |

`demo` 和 `chat` 默认使用**紧凑渲染**（不刷 JSON 流），专为截图/讲述设计；`diagram generate` 仍保留逐 token 流式输出，因为那正是"结构化生成过程"的卖点。

| # | 命令 | 拍什么 | 建议放在 PPT 哪页 |
|---|---|---|---|
| 1 | `agent demo` | 三能力总览：`路由决策 Tier 3` → `验证 第1轮 lint 2 个问题 → 修复` → `第2轮 lint ✓` → `接地校验 未支持: "失败后触发短信告警"` → 第二幕 `Tier 1` | "三个能力怎么在一个终端里同时发生" |
| 2 | `agent demo`（第二幕局部） | `记忆检索... Procedural 1 条 / Semantic 4 条` + `路由决策 Tier 1 → deepseek-flash` | "智慧记忆：命中之后模型档位自动降级" |
| 3 | `agent chat --script demo/chat-session.txt` | `写入记忆... Episodic +1` + `/rename start 开始注册` + `合计 $0 tokens 0/0 [本地编辑: 未调用模型]` | "记忆折叠：恢复旧结构改一个节点，零成本" |
| 4 | `agent diagram generate --from ./eval/diagrams/payment-retry.md --budget 0.05` | 结尾成本块：`合计 $0.0xxx / 预算 $0.05 (x%)  tokens ...` | "真实调用与预算控制" |
| 5 | `agent cost report --since 7d` + `agent memory stats` | 成本表 + 四层记忆条数 | "可审计性" |
| 6 | `agent grounding report` | 逐会话接地率与 PASS/FAIL | "幻觉门控的审计视图"（可选，时间紧可省） |

## 复现性（重要）

- **`agent demo` 和 `agent chat --script` 是确定性的**：同样的输入永远得到同样的输出，重拍一遍完全一致 → 放心当 PPT 素材。
- **真实生成（第 4 张）不确定**：模型每次输出的节点名、耗时、token 数都会变。重拍会得到不同数字，所以：
  - 拍完把那次会话记下来：`agent cost report` 里能看到 session id；
  - 想精确重放：`agent replay --session <id>`，**零 token 复现同一段输出**，适合补拍。
- 数字要对得上：当天拍的 `totalUsd`、`tokens`、`接地率` 一旦出现在 PPT 里，就别再用另一天跑出来的数字混着讲。

## 三个容易翻车的细节

1. **路径会暴露用户名**：截图里会出现 `C:\Users\86137\...` 或 `D:\人工智能智慧记忆\...`。
   - 课业场景无所谓；
   - 如果要公开发布，建议在 `C:\demo\` 这类中性目录里 clone 一份再拍，或者拍完裁掉路径行。
2. **`--json` 输出太长**，一张截图装不下。要拍 JSON，先落盘再打开：
   ```powershell
   agent diagram generate --from ./eval/diagrams/user-login.md --json | Out-File -Encoding utf8 out\result.json
   code .\out\result.json      # 或 notepad
   ```
   拍编辑器里的格式化 JSON，比拍终端里的滚动输出清晰得多。
   ⚠ 别用 `>` 重定向：PowerShell 5.1 会写成 UTF-16LE，得到的 JSON 带 BOM、宽字符，`JSON.parse` 直接报错。
3. **动画/进度残影**：`ora` 的 spinner 在截图软件抓帧时可能留下半行。拍之前等命令跑完、提示符回到 `>`，再按截图键。

## 一页纸的拍摄流程

```powershell
cd C:\demo\memory-agent          # 中性目录，避免路径暴露
agent demo                       # 拍 1、2
agent chat --script demo/chat-session.txt   # 拍 3
agent diagram generate --from ./eval/diagrams/payment-retry.md --budget 0.05   # 拍 4
agent cost report --since 7d     # 拍 5
agent memory stats               # 拍 5（第二张，或拼在一张）
```

四分钟能拍完。拍完把"第 4 张对应的 session id"记在便签上，万一路演被追问数字来源，`agent replay --session <id>` 当场回放。
