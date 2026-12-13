# -*- coding: utf-8 -*-
"""生成 5 分钟版双人口播讲稿（含提词模式），并用旧版 CSS 保持一致。"""
import re

PUNCT = set("，。！？；：、“”‘’（）《》〈〉…—·,.!?;:\"'()[]{}<>~`@#$%^&*+=|\\/-_ \n\t\r　")
WPM = 220

def count(s):
    return sum(1 for ch in s.replace("**", "") if ch not in PUNCT)

def mmss(s):
    s = int(round(s))
    return f"{int(s // 60)}:{s % 60:02d}"

PAGES = [
    (1, "封面", "A", "**各位老师好。同一件事，你让 AI 做过第二遍吗？** 如果做过，你大概已经为它付过两次钱。我们想做的，是让第二次几乎不花钱。"),
    (2, "痛点① 成本结构", "A", "**先算一笔账。** 同一件事，第一次七十六秒、一分四；第二次三秒四、万分之三。差三十八倍成本、二十二倍耗时。口径是同一业务任务前后对比，单次运行。第二次它把结构取回来了，贵的不是模型，是每次重想一遍。"),
    (3, "痛点② 记错地方", "A", "**更贵的是改。** 客户说把邮箱验证换成短信验证，多数人只能整篇重新生成。存文本碎片，改不动；存结构，才能增量改。可存对了，企业还是不敢用。"),
    (4, "痛点③ 三重门槛", "B", "**企业不买，不全因为贵。** 是不可信、不可计、不可带。编出需求里没有的步骤，账单说不清钱花在哪，密钥交出去合规一票否决。问题从能不能做，变成敢不敢用。"),
    (5, "痛点④ 别人没做成", "B", "**别人不做记忆吗？做。** 但都做成了个性化设置，不是能带走的资产。资产的定义很朴素：能恢复、能审计、能带走。所以我们换一层站。"),
    (6, "架构总览", "A", "**这页是全场地图，请多给我们半分钟。** 从左到右：入口共用一层，换端不改核心；中间五个模块，门控、路由、生成、校验、记账；底下三样资产，记忆库、密钥库、账本；右边模型，密钥客户自带。记忆在前，决定后面花多少钱。"),
    (7, "四层记忆", "A", "**记忆最容易犯的错，是做成只进不出的仓库。** 我们第一道工序是拒绝。四层不是四个仓库，是四个价值档位，计划最值钱。判断不调模型，所以零成本。"),
    (8, "记忆折叠", "A", "**改一个节点，要不要重画整张图？** 我们说不用。结构存下来、取回来、定位那个节点，只改它。这一步不调模型，成本是零。颗粒度是结构，修改才可能是增量。"),
    (9, "成本路由", "B", "**档位不该按习惯选，该按证据选。** 命中三条以上，轻量模型就够；一条没命中，只能上前沿档。十份同类文档，总成本降五成七。预算一到立刻停。"),
    (10, "接地校验", "B", "**企业要的不是百分之百正确，是错了能立刻发现。** 每个节点当成一条声明，回原文比三路，低于阈值就拦下。可追溯率九十三点九，放行线八十五。"),
    (11, "BYOK 密钥主权", "B", "**为什么敢做 BYOK？** 因为它把利益绑在同一侧：客户省钱，我们才留得住。密钥加密落盘，只在本地解密。防不住什么我们也写清楚。"),
    (12, "收入原则", "B", "**最容易被误会的一句：我们不赚 token 差价，这个数字是零。** 钱走客户自己的合同。按席位收，不按调用量收。"),
    (13, "收入结构", "B", "**收入是越走越深的台阶。** 开源做入口，订阅按席位，私有化九万八一年，行业包卖沉淀。十二家客户就是八十五万 ARR，毛利八成五。"),
    (14, "市场空间", "B", "**这页不证明我们会做，证明这件事该做。** 盘子在从两百一十二亿走向三千三百二十亿，企业投入五年翻十几倍，私有化是主流。缺的不是模型，是记忆底座。"),
    (15, "竞争位置", "B", "**我们不在入口竞争。** 助手拼交互、平台拼工作流，这两层都会被平台吃掉。我们站在资产层，客户用得越久，越换不掉。"),
    (16, "落地节奏", "A", "**先做深一个场景，再做宽一层能力。** 现在闭环跑通，六个月三个试点，靠开源社区、设计伙伴和行业渠道获客。"),
    (17, "团队", "A", "**技术不是门槛，交付才是门槛。** 三个人：一个做产品，两个上台。谁讲哪段，写在 PPT 上。"),
    (18, "融资 + 结语", "A", "**最后说钱。** 天使轮三百万，十八个月十二家付费客户、八十五万 ARR。三件可查的事：客户数、行业包、席位续费。这三项我们愿意被考核。让每家企业，都有一个越用越值钱的 AI 记忆。"),
]

HANDOFFS = {3: ("A", "B", "这条我接。"), 5: ("B", "A", "换哪一层？"),
            8: ("A", "B", "改得动，才谈得上省。"), 15: ("B", "A", "时间不站在我们这边。")}

chars = [count(p[3]) for p in PAGES]
total_chars = sum(chars)
secs = [round(c * 60 / WPM) for c in chars]
total_secs = sum(secs)

# ---- 读旧版样式 ----
old = open(r"D:\人工智能智慧记忆\路演口播讲稿_双人版.html", encoding="utf-8").read()
css = re.search(r"<style>(.*?)</style>", old, re.S).group(1)
css += """
#elapsed{font-family:ui-monospace,Consolas,monospace;font-size:12px;color:var(--dim);
  min-width:96px;text-align:right}
#stage .stage-meta .total{margin-left:auto;font-family:ui-monospace,Consolas,monospace;
  font-size:12px;color:var(--dim);letter-spacing:.04em}
"""

BANNED = ["演示", "测试", "评测", "跑分", "复现", "部署", "终端", "代码", "命令行", "实机", "截图"]

def body_html(t):
    t = (t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))
    return re.sub(r"\*\*(.+?)\*\*", r'<strong class="hook">\1</strong>', t)

by = {k: [p for p in PAGES if p[2] == k] for k in "AB"}
idx = {p[0]: i for i, p in enumerate(PAGES)}
stat = {k: (sum(secs[idx[p[0]]] for p in v), sum(chars[idx[p[0]]] for p in v), len(v)) for k, v in by.items()}

L = []
A = L.append
A("<!DOCTYPE html>")
A('<html lang="zh-CN"><head><meta charset="utf-8">')
A('<meta name="viewport" content="width=device-width, initial-scale=1">')
A(f"<title>双人口播讲稿 · {mmss(total_secs)} 定稿版</title>")
A("<style>" + css + "</style></head><body>")
A('<div class="wrap">')
A('<header class="top">')
A('<div class="kicker">ROADSHOW SCRIPT · FINAL TIMING</div>')
A(f"<h1>路演口播讲稿 · {mmss(total_secs)} 定稿版</h1>")
A(f'<div class="sub">18 页 ｜ 正文 {total_chars:,} 字 ｜ 按 220 字/分钟计 {mmss(total_secs)} ｜ 6 分钟硬线内，余量 {mmss(360 - total_secs)}</div>')
A('<div class="chips">')
A(f'<span class="chip"><span class="dot a"></span><b>A · 主讲一</b> {stat["A"][2]} 页 · {mmss(stat["A"][0])} · {stat["A"][1]} 字</span>')
A(f'<span class="chip"><span class="dot b"></span><b>B · 主讲二</b> {stat["B"][2]} 页 · {mmss(stat["B"][0])} · {stat["B"][1]} 字</span>')
A(f'<span class="chip">语速 ≥180 字/分钟即不超时</span>')
A("</div>")
A('<div class="tools"><button class="primary" onclick="enterPresenter()">▶ 提词模式（← → 翻页）</button>')
A('<button onclick="window.print()">打印 / 存 PDF</button></div>')
A("</header>")

A("<h2>为什么这版不超时</h2>")
A("<table><thead><tr><th>语速</th><th class='num'>总时长</th><th>是否安全</th></tr></thead><tbody>")
for w, note in ((220, "标准，留 1 分以上余量"), (200, "偏慢，仍余 40 秒"), (180, "很慢，压线通过")):
    t = total_chars * 60 / w
    A(f"<tr><td>{w} 字/分钟</td><td class='num'>{mmss(t)}</td><td>{note}</td></tr>")
A("</tbody></table>")
A('<div class="tbl-note">就算按 180 字/分钟的慢速讲，也在 6 分钟内。现场停顿、翻页、看评委，都在这 1 分钟余量里。</div>')

A("<h2>双人分工</h2>")
A("<table><thead><tr><th>讲者</th><th>负责页</th><th class='num'>时长</th><th class='num'>字数</th></tr></thead><tbody>")
A(f'<tr><td><span class="speaker-pill a">A</span></td><td>P1–P3 开场与成本 ／ P6–P8 方案 ／ P16–P18 节奏、团队、融资</td><td class="num">{mmss(stat["A"][0])}</td><td class="num">{stat["A"][1]}</td></tr>')
A(f'<tr><td><span class="speaker-pill b">B</span></td><td>P4–P5 门槛与空白 ／ P9–P15 信任、计价、商业</td><td class="num">{mmss(stat["B"][0])}</td><td class="num">{stat["B"][1]}</td></tr>')
A("</tbody></table>")

A("<h2>节奏总表</h2>")
A("<table><thead><tr><th>页</th><th>板块</th><th>讲者</th><th class='num'>时长</th><th class='num'>字数</th><th class='num'>累计</th></tr></thead><tbody>")
cum = 0
for (no, sec, spk, txt), c, s in zip(PAGES, chars, secs):
    cum += s
    A(f'<tr><td class="num">P{no}</td><td>{sec}</td><td><span class="speaker-pill {spk.lower()}">{spk}</span></td>'
      f'<td class="num">{s}s</td><td class="num">{c}</td><td class="num">{mmss(cum)}</td></tr>')
A(f'<tr class="total"><td class="num">—</td><td>合计</td><td>A+B</td><td class="num">{total_secs}s</td><td class="num">{total_chars}</td><td class="num">{mmss(total_secs)}</td></tr>')
A("</tbody></table>")
A(f'<div class="tbl-note">余量 {mmss(360 - total_secs)}。四条交接话术若全念，约 +4 秒。</div>')

A("<h2>逐页讲稿</h2>")
for (no, sec, spk, txt), c, s in zip(PAGES, chars, secs):
    A(f'<article class="card" data-speaker="{spk}" data-page="{no}" data-secs="{s}">')
    A(f'<div class="rail"><span class="pno">P{no}</span><span class="tagno">{s}s / {c}字</span></div>')
    A('<div class="content"><div class="meta">')
    A(f'<span class="speaker-pill {spk.lower()}">{spk}</span><span class="sec">{sec}</span><span class="sep"></span>')
    A(f"<span>{s} 秒</span><span class=\"sep\"></span><span>{c} 字</span></div>")
    A(f'<p class="line">{body_html(txt)}</p>')
    A('<div class="tail">↳ 末句即过桥，念完就翻</div></div></article>')
    if no in HANDOFFS:
        f_, t_, say = HANDOFFS[no]
        A(f'<div class="handoff"><span class="who {f_.lower()}">{f_}</span><span class="arrow">──▶</span>'
          f'<span class="who {t_.lower()}">{t_}</span><span>交接（可选，+1 秒）：</span><code>“{say}”</code></div>')

A("<h2>配速检查点</h2>")
A("<table><thead><tr><th>时间</th><th>应该讲到</th><th>落后了怎么办</th></tr></thead><tbody>")
A('<tr><td class="num">1:30</td><td>P6 架构图讲完</td><td>P7、P8 各压到 10 秒</td></tr>')
A('<tr><td class="num">3:00</td><td>P10 接地校验</td><td>P12 只说“零差价”一句，跳过解释</td></tr>')
A('<tr><td class="num">4:10</td><td>P14 市场空间</td><td>P15 压成一句“我们不在入口竞争”</td></tr>')
A(f'<tr><td class="num">{mmss(total_secs)}</td><td>P18 说完最后一句</td><td>说完就停，不补话</td></tr>')
A("</tbody></table>")

A("<h2>现场纪律</h2>")
A('<div class="tbl-note" style="line-height:2">1. 每页第一句不要想，直接念加粗那句。<br>'
  '2. 落后只砍展开，不砍加粗句——加粗句对应评分表 11 项内容。<br>'
  '3. 两个人只背 4 句交接词，其余自由发挥。<br>'
  '4. 到 5 分钟还没讲到 P16，直接从 P16 讲，跳过 P13–P15。</div>')

A(f'<footer><span>BYOK 智慧记忆 Agent · 创业实务路演</span><span>{total_chars} 字 · {mmss(total_secs)} · 硬线 6:00</span></footer>')
A("</div>")

A('<div id="stage" data-speaker="A">')
A('<div class="stage-meta"><span class="pill a" id="stage-pill">A</span><span id="stage-who">主讲一</span>'
  '<span>·</span><span id="stage-sec">封面</span><span>·</span><span id="stage-secs">14 秒</span>'
  '<span>·</span><span id="stage-idx">1 / 18</span><span class="total" id="stage-total"></span></div>')
A('<p class="stage-line" id="stage-line"></p>')
A('<div class="stage-foot"><span class="bar" id="bar"><i id="bar-fill"></i></span>'
  '<span id="elapsed"></span><span id="countdown">00:14</span></div></div>')
A('<div class="hint">← → 翻页 ｜ 空格 下一页 ｜ Esc 退出 ｜ R 重置本页计时</div>')

JS = """
const TOTAL = %d;
const cards = [...document.querySelectorAll('.card[data-secs]')];
const stage = document.getElementById('stage');
const stageLine = document.getElementById('stage-line');
const stageSec = document.getElementById('stage-sec');
const stageWho = document.getElementById('stage-who');
const stageSecs = document.getElementById('stage-secs');
const stageIdx = document.getElementById('stage-idx');
const stageTotal = document.getElementById('stage-total');
const bar = document.getElementById('bar');
const barFill = document.getElementById('bar-fill');
const cd = document.getElementById('countdown');
const el = document.getElementById('elapsed');
let idx = 0, left = 0, total = 0, timer = null, base = 0;

const fmt = s => { s = Math.max(0, s); return String(Math.floor(s/60)).padStart(2,'0') + ':' + String(Math.floor(s%%60)).padStart(2,'0'); };

function paint(){
  const c = cards[idx];
  total = Number(c.dataset.secs); left = total;
  base = 0;
  for (let i = 0; i < idx; i++) base += Number(cards[i].dataset.secs);
  stage.dataset.speaker = c.dataset.speaker;
  stageLine.innerHTML = c.querySelector('.line').innerHTML;
  stageSec.textContent = c.querySelector('.sec').textContent;
  stageWho.textContent = '主讲' + (c.dataset.speaker === 'A' ? '一' : '二');
  stageSecs.textContent = total + ' 秒';
  stageIdx.textContent = (idx+1) + ' / ' + cards.length;
  stageTotal.textContent = '总进度 ' + fmt(base) + ' / ' + fmt(TOTAL);
  cd.textContent = fmt(left); cd.classList.remove('over');
  bar.classList.remove('over'); barFill.style.width = '100%%';
  el.textContent = '已用 ' + fmt(base);
}

function tick(){
  left -= 0.1;
  cd.textContent = left >= 0 ? fmt(left) : '超时 ' + fmt(-left);
  barFill.style.width = (Math.max(0, Math.min(1, left/total)) * 100) + '%%';
  el.textContent = '已用 ' + fmt(base + (total - left));
  if (left < 0){ cd.classList.add('over'); bar.classList.add('over'); }
}

function go(n){ idx = (n + cards.length) %% cards.length; paint(); }

function enterPresenter(){
  document.body.classList.add('presenter'); paint();
  clearInterval(timer); timer = setInterval(tick, 100);
}
function exitPresenter(){ document.body.classList.remove('presenter'); clearInterval(timer); timer = null; }

document.addEventListener('keydown', e => {
  if (!document.body.classList.contains('presenter')){
    if (e.key === 'p' || e.key === 'P') enterPresenter();
    return;
  }
  if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); go(idx+1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); go(idx-1); }
  else if (e.key === 'Escape') exitPresenter();
  else if (e.key === 'r' || e.key === 'R') paint();
});
document.addEventListener('click', e => {
  if (!document.body.classList.contains('presenter')) return;
  if (e.target.closest('.stage-foot')) return;
  go(idx+1);
});
""" % (total_secs,)

A("<script>" + JS + "</script></body></html>")

html = "\n".join(L)
open(r"D:\人工智能智慧记忆\路演口播讲稿_不超时版.html", "w", encoding="utf-8").write(html)

print(f"chars={total_chars} secs={total_secs} ({mmss(total_secs)}) margin={mmss(360-total_secs)}")
print("A:", stat["A"], "B:", stat["B"])
for w in (220, 200, 180):
    print(f"  {w}wpm -> {mmss(total_chars*60/w)}")
hits = [(p[0], b) for p in PAGES for b in BANNED if b in p[3]]
print("banned:", hits or "none")
