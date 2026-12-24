# qa-v5 验收报告

- 时间: 2026-12-24T10:21:42.706Z  目标: http://127.0.0.1:46243  buildHash: b16d6e7d0f5eb865  seed: 424242
- 按钮/路径清单: pass 18 / fail 8 / skip 0 / uncovered 3，通过率 69.2%（uncovered>0 时总分标未验证）
- 控制台报错 94，失败请求 94

## 清单逐项

- [pass] title 标题屏出现且开始按钮可见 — title=星尘守卫 start=开始守卫 loadMs=6937
- [pass] mute-btn 静音按钮真点后图标变化 — 🔊 -> 🔇
- [pass] lang-btn 语言切换真点后开始按钮文案变化 — 开始守卫 -> START
- [pass] nav-character 抽屉「守卫与难度」打开 — sheetTitle=选择守卫与难度 内部可点=7 [守 守卫 Guardian 星尘护盾：每 15 秒获得一层护盾，抵挡一次任意伤害 | ? ？？？ Comet Hunter 🔒 单局击杀 900 | ? ？？？ Gravity Priest 🔒 单局拾取宝石 1500 | ? ？？？ Ember Berserker 🔒 血量 <20% 状态下累计击杀 | 标准 刷怪 ×1 · 星尘 ×1 | 狂潮 �]
- [pass] nav-character-items 抽屉「守卫与难度」内部按钮逐个真点 — 可点总数=7 启用=2 已真点=2 点不到=0 破坏性跳过=0
- [fail] nav-character-close 抽屉「守卫与难度」以 esc 关闭
- [pass] nav-shop 抽屉「星尘商店」打开 — sheetTitle=星尘商店 · 余额 ✦ 99999 内部可点=11 [✦ 星尘火力 全部伤害 +4%（乘算） ✦ 60 | ♥ 星壳体魄 血量上限 +12 ✦ 50 | ➤ 疾风轨迹 移速 +3% ✦ 70 | ◎ 引力亲和 磁吸半径 +18% ✦ 45 | ◆ 悟性 宝石经验 +4% ✦ 80 | ◐ 急速星核·外 全部冷却 ×0.98 ✦ 110 | ✧ 致命星辉·外 暴击率 +2% ✦ 90 | ⬢ 暗物质镀层 受伤 ×]
- [pass] nav-shop-items 抽屉「星尘商店」内部按钮逐个真点 — 可点总数=11 启用=11 已真点=11 点不到=0 破坏性跳过=0
- [fail] nav-shop-close 抽屉「星尘商店」以 backdrop 关闭
- [pass] nav-codex 抽屉「图鉴」打开 — sheetTitle=图鉴 内部可点=0 []
- [pass] nav-codex-items 抽屉「图鉴」内部按钮逐个真点 — 可点总数=0 启用=0 已真点=0 点不到=0 破坏性跳过=0
- [pass] nav-codex-close 抽屉「图鉴」以 close 关闭
- [pass] nav-unlocks 抽屉「解锁与成就」打开 — sheetTitle=解锁链 0/30 · 成就 0/20 内部可点=0 []
- [pass] nav-unlocks-items 抽屉「解锁与成就」内部按钮逐个真点 — 可点总数=0 启用=0 已真点=0 点不到=0 破坏性跳过=0
- [pass] nav-unlocks-close 抽屉「解锁与成就」以 close 关闭
- [fail] start-btn 开始按钮真点进入战斗 — {"t":0,"phase":"levelup","kills":0,"level":1,"hp":112,"maxHp":112,"stardust":60,"enemies":14,"near":14,"pos":[0,0],"dashCd":0,"overlays":["levelup-overlay"]}
- [pass] timescale 无头环境时间流速（基线环境数，非游戏判定） — scale=0
- [fail] keyboard-move 真键盘 WASD 移动位移 — dist=0 [0,0]->[0,0]
- [fail] dash 空格冲刺真按键（冷却或位移证据） — dashCd=0 dashWindowDist=0
- [fail] pause-esc Esc 打开暂停弹窗
- [pass] reroll-btn 重随真点后卡面或次数变化 — ⚄ 重随 （1） -> ⚄ 重随 （0）
- [pass] card-key-2 键盘 2 选卡关弹窗 — level 1 -> 1
- [uncovered] levelup-skip 升级弹窗 skip 未覆盖（等待预算内没等到足够升级） — state={"t":3.4,"phase":"playing","kills":10,"level":1,"hp":97,"maxHp":112,"stardust":63,"enemies":16,"near":16,"pos":[-767,0],"dashCd":0,"overlays":[]}
- [uncovered] levelup-banish 升级弹窗 banish 未覆盖（等待预算内没等到足够升级） — state={"t":3.4,"phase":"playing","kills":10,"level":1,"hp":97,"maxHp":112,"stardust":63,"enemies":16,"near":16,"pos":[-767,0],"dashCd":0,"overlays":[]}
- [uncovered] levelup-cardClick 升级弹窗 cardClick 未覆盖（等待预算内没等到足够升级） — state={"t":3.4,"phase":"playing","kills":10,"level":1,"hp":97,"maxHp":112,"stardust":63,"enemies":16,"near":16,"pos":[-767,0],"dashCd":0,"overlays":[]}
- [pass] kills 真人路径击杀数增长 — kills=10
- [pass] choice-opt NPC 抉择选项真点关弹窗 — options=3 ["星核碎片 ✦-45⚔+9% 1","护符 ❤-18🛡受伤-15% 2","👋 离开 — 3"]
- [fail] human-path-crash 真人路径阶段异常中断 — page.waitForTimeout: Target page, context or browser has been closed
- [fail] mobile-crash 手机触摸阶段异常中断 — browserContext.newPage: Target page, context or browser has been closed
Browser logs:

<launching> /home/hatch/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome --disable-field-trial-config --disable-background-networking --disable-background-timer-throttling --disable-backgrounding-occluded-

## 盲测行为证据（启发式模拟，非真人）

- 会话0: 自愿重开 0 次，结束原因 crash: browser.newContext: Target page, context or browser has been closed
- 会话1: 自愿重开 0 次，结束原因 crash: browser.newContext: Target page, context or browser has been closed