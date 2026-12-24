# qa-v5 验收报告

- 时间: 2026-12-24T14:26:28.215Z  目标: http://127.0.0.1:46001  buildHash: f0fa236dda2d3800  seed: 424242
- 按钮/路径清单: pass 38 / fail 0 / skip 1 / uncovered 0，通过率 100%（uncovered>0 时总分标未验证）
- 控制台报错 290，失败请求 290

## 清单逐项

- [pass] title 标题屏出现且开始按钮可见 — title=星尘守卫 start=开始守卫 loadMs=1562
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
- [pass] start-btn 开始按钮真点进入战斗 — {"t":0.3,"phase":"playing","kills":3,"level":1,"hp":112,"maxHp":112,"stardust":60,"enemies":12,"near":12,"pos":[0,0],"dashCd":0,"overlays":[]}
- [pass] timescale 无头环境时间流速（基线环境数，非游戏判定） — scale=0.296
- [pass] keyboard-move 真键盘 WASD 移动位移 — dist=1194 [0,0]->[850,-839]
- [pass] dash 空格冲刺真按键（冷却或位移证据） — dashCd=0 dashWindowDist=266
- [pass] pause-esc Esc 打开暂停弹窗
- [pass] resume-btn 继续战斗按钮真点恢复
- [pass] pause-esc-close 暂停弹窗 Esc 关闭
- [pass] reroll-btn 重随真点后卡面或次数变化 — ⚄ 重随 （1） -> ⚄ 重随 （0）
- [pass] card-key-2 键盘 2 选卡关弹窗 — level 6 -> 6
- [pass] skip-btn 跳过真点关弹窗且跳过明细+10 — skipsDetail 0 -> 10 total 84 -> 84 closed=true
- [skip] banish-btn 放逐按钮（次数为 0 时禁用态） — {"text":"✕ 放逐 （0）","disabled":true}
- [pass] card-click 升级卡真点选卡关弹窗 — level 9 -> 9
- [pass] kills 真人路径击杀数增长 — kills=180
- [pass] choice-opt NPC 抉择选项真点关弹窗 — options=3 ["星核碎片 ✦-45⚔+9% 1","护符 ❤-18🛡受伤-15% 2","👋 离开 — 3"]
- [pass] revive-skip-btn 复活弹窗「放弃」真点 — title=星尘未熄？
- [pass] settlement 结算弹窗出现且数字与状态对账 — head=星尘熄灭 d-kills=274 stateKills=274 d-time=03:36
- [pass] share-btn 分享战绩真点触发 share 或反馈 — shareCalls=1 toast=分享成功！
- [pass] double-btn 星尘×2 真点后有状态变化（数值/文案/禁用） — 分享战绩，星尘 ×2 -> 分享战绩，星尘 ×2 disabled=false detail: 击杀+11存活+36跳过选择+10保底/首局加成+163本局星尘✦ 220
       余额✦ 98649 -> 击杀+11存活+36跳过选择+10保底/首局加成+163本局星尘✦ 440
       余额✦ 98869
- [pass] title-btn 回标题真点
- [pass] revive-btn 复活按钮真点后复活（hp>0 且复活弹窗关） — after={"t":2,"phase":"levelup","kills":23,"level":3,"hp":67,"maxHp":112,"stardust":1,"enemies":0,"near":0,"pos":[0,0],"dashCd":0,"overlays":["levelup-overlay"]} reviveOverlayOn=false btn=分享中…
- [pass] restart-btn 再来一局真点重开（计时重置） — {"t":0,"phase":"levelup","kills":0,"level":1,"hp":112,"maxHp":112,"stardust":0,"enemies":13,"near":13,"pos":[0,0],"dashCd":0,"overlays":["levelup-overlay"]}
- [pass] mobile-start 手机尺寸触摸点开始进入战斗 — startBtnH=64px
- [pass] mobile-joystick 手机摇杆拖动真触摸移动位移 — dist=422 [0,0]->[400,-133]

## 盲测行为证据（启发式模拟，非真人）

- 会话0: 自愿重开 2 次，结束原因 declined-restart
  - 局: dead 时长 178 游戏秒（墙钟 333s，流速 0.535）击杀 987 等级 15 选卡 15 冲刺 16；分钟采样 1min:k247/怪2 2min:k560/怪5
  - 局: dead 时长 194 游戏秒（墙钟 502s，流速 0.386）击杀 1251 等级 17 选卡 18 冲刺 21；分钟采样 1min:k294/怪4 2min:k655/怪5 3min:k1106/怪11
  - 局: dead 时长 7 游戏秒（墙钟 28s，流速 0.25）击杀 32 等级 3 选卡 2 冲刺 17
- 会话1: 自愿重开 1 次，结束原因 declined-restart
  - 局: dead 时长 145 游戏秒（墙钟 494s，流速 0.294）击杀 743 等级 15 选卡 15 冲刺 39；分钟采样 1min:k246/怪3 2min:k569/怪12
  - 局: dead 时长 148 游戏秒（墙钟 461s，流速 0.321）击杀 852 等级 14 选卡 14 冲刺 39；分钟采样 1min:k294/怪3 2min:k650/怪9
- 会话2: 自愿重开 0 次，结束原因 declined-restart
  - 局: dead 时长 152 游戏秒（墙钟 402s，流速 0.378）击杀 800 等级 15 选卡 15 冲刺 34；分钟采样 1min:k245/怪4 2min:k570/怪10