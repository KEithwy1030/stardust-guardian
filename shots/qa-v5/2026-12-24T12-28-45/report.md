# qa-v5 验收报告

- 时间: 2026-12-24T12:28:50.805Z  目标: http://127.0.0.1:46477  buildHash: 5be9b1a01cf14ee1  seed: 424242
- 按钮/路径清单: pass 37 / fail 1 / skip 1 / uncovered 0，通过率 97.4%（uncovered>0 时总分标未验证）
- 控制台报错 170，失败请求 170

## 清单逐项

- [pass] title 标题屏出现且开始按钮可见 — title=星尘守卫 start=开始守卫 loadMs=2142
- [pass] mute-btn 静音按钮真点后图标变化 — 🔊 -> 🔇
- [pass] lang-btn 语言切换真点后开始按钮文案变化 — 开始守卫 -> START
- [pass] nav-character 抽屉「守卫与难度」打开 — sheetTitle=选择守卫与难度 内部可点=7 [守 守卫 Guardian 星尘护盾：每 15 秒获得一层护盾，抵挡一次任意伤害 | ? ？？？ Comet Hunter 🔒 单局击杀 900 | ? ？？？ Gravity Priest 🔒 单局拾取宝石 1500 | ? ？？？ Ember Berserker 🔒 血量 <20% 状态下累计击杀 | 标准 刷怪 ×1 · 星尘 ×1 | 狂潮 �]
- [pass] nav-character-items 抽屉「守卫与难度」内部按钮逐个真点 — 可点总数=7 启用=2 已真点=2 点不到=0 破坏性跳过=0
- [pass] nav-character-close 抽屉「守卫与难度」以 esc 关闭
- [pass] nav-shop 抽屉「星尘商店」打开 — sheetTitle=星尘商店 · 余额 ✦ 99999 内部可点=11 [✦ 星尘火力 全部伤害 +4%（乘算） ✦ 60 | ♥ 星壳体魄 血量上限 +12 ✦ 50 | ➤ 疾风轨迹 移速 +3% ✦ 70 | ◎ 引力亲和 磁吸半径 +18% ✦ 45 | ◆ 悟性 宝石经验 +4% ✦ 80 | ◐ 急速星核·外 全部冷却 ×0.98 ✦ 110 | ✧ 致命星辉·外 暴击率 +2% ✦ 90 | ⬢ 暗物质镀层 受伤 ×]
- [pass] nav-shop-items 抽屉「星尘商店」内部按钮逐个真点 — 可点总数=11 启用=11 已真点=11 点不到=0 破坏性跳过=0
- [pass] nav-shop-close 抽屉「星尘商店」以 backdrop 关闭
- [pass] nav-codex 抽屉「图鉴」打开 — sheetTitle=图鉴 内部可点=0 []
- [pass] nav-codex-items 抽屉「图鉴」内部按钮逐个真点 — 可点总数=0 启用=0 已真点=0 点不到=0 破坏性跳过=0
- [pass] nav-codex-close 抽屉「图鉴」以 close 关闭
- [pass] nav-unlocks 抽屉「解锁与成就」打开 — sheetTitle=解锁链 0/30 · 成就 0/20 内部可点=0 []
- [pass] nav-unlocks-items 抽屉「解锁与成就」内部按钮逐个真点 — 可点总数=0 启用=0 已真点=0 点不到=0 破坏性跳过=0
- [pass] nav-unlocks-close 抽屉「解锁与成就」以 close 关闭
- [pass] opening-draft 开局免费三选一真点选卡进战斗
- [pass] start-btn 开始按钮真点进入战斗 — {"t":0.2,"phase":"playing","kills":3,"level":1,"hp":112,"maxHp":112,"stardust":60,"enemies":12,"near":12,"pos":[0,0],"dashCd":0,"overlays":[]}
- [pass] timescale 无头环境时间流速（基线环境数，非游戏判定） — scale=0.332
- [pass] keyboard-move 真键盘 WASD 移动位移 — dist=1674 [0,0]->[1184,-1184]
- [fail] dash 空格冲刺真按键（冷却或位移证据） — dashCd=0 dashWindowDist=0
- [pass] pause-esc Esc 打开暂停弹窗
- [pass] resume-btn 继续战斗按钮真点恢复
- [pass] pause-esc-close 暂停弹窗 Esc 关闭
- [pass] reroll-btn 重随真点后卡面或次数变化 — ⚄ 重随 （1） -> ⚄ 重随 （0）
- [pass] card-key-2 键盘 2 选卡关弹窗 — level 5 -> 5
- [pass] skip-btn 跳过真点关弹窗且跳过明细+10 — skipsDetail 0 -> 10 total 90 -> 91 closed=true
- [skip] banish-btn 放逐按钮（次数为 0 时禁用态） — {"text":"✕ 放逐 （0）","disabled":true}
- [pass] card-click 升级卡真点选卡关弹窗 — level 8 -> 8
- [pass] kills 真人路径击杀数增长 — kills=156
- [pass] choice-opt NPC 抉择选项真点关弹窗 — options=3 ["星核碎片 ✦-45⚔+9% 1","护符 ❤-18🛡受伤-15% 2","👋 离开 — 3"]
- [pass] revive-skip-btn 复活弹窗「放弃」真点 — title=星尘未熄？
- [pass] settlement 结算弹窗出现且数字与状态对账 — head=星尘熄灭 d-kills=170 stateKills=170 d-time=03:37
- [pass] share-btn 分享战绩真点触发 share 或反馈 — shareCalls=1 toast=分享成功！
- [pass] double-btn 星尘×2 真点后有状态变化（数值/文案/禁用） — 分享战绩，星尘 ×2 -> 分享战绩，星尘 ×2 disabled=false detail: 击杀+7存活+36跳过选择+10保底/首局加成+168本局星尘✦ 221
       余额✦ 98650 -> 击杀+7存活+36跳过选择+10保底/首局加成+168本局星尘✦ 442
       余额✦ 98871
- [pass] title-btn 回标题真点
- [pass] revive-btn 复活按钮真点后复活（hp>0 且复活弹窗关） — after={"t":2.7,"phase":"levelup","kills":24,"level":3,"hp":67,"maxHp":112,"stardust":2,"enemies":0,"near":0,"pos":[0,0],"dashCd":0,"overlays":["levelup-overlay"]} reviveOverlayOn=false btn=分享中…
- [pass] restart-btn 再来一局真点重开（计时重置） — {"t":0,"phase":"levelup","kills":0,"level":1,"hp":112,"maxHp":112,"stardust":0,"enemies":14,"near":14,"pos":[0,0],"dashCd":0,"overlays":["levelup-overlay"]}
- [pass] mobile-start 手机尺寸触摸点开始进入战斗 — startBtnH=64px
- [pass] mobile-joystick 手机摇杆拖动真触摸移动位移 — dist=347 [0,0]->[329,-110]

## 盲测行为证据（启发式模拟，非真人）

- 会话0: 自愿重开 2 次，结束原因 restart-cap
  - 局: dead 时长 163 游戏秒（墙钟 413s，流速 0.395）击杀 869 等级 16 选卡 16 冲刺 23；分钟采样 1min:k242/怪8 2min:k571/怪8
  - 局: dead 时长 142 游戏秒（墙钟 444s，流速 0.32）击杀 884 等级 13 选卡 13 冲刺 19；分钟采样 1min:k332/怪11 2min:k730/怪10
  - 局: dead 时长 16 游戏秒（墙钟 44s，流速 0.364）击杀 50 等级 4 选卡 3 冲刺 27
- 会话1: 自愿重开 0 次，结束原因 crash: keyboard.up: Target page, context or browser has been closed
- 会话2: 自愿重开 0 次，结束原因 crash: browserContext.newPage: Target page, context or browser has been closed
Browser logs:

<launching> /home/hatch/.cache/ms