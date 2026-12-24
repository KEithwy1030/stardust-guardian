# qa-v5 验收报告

- 时间: 2026-12-24T11:11:20.258Z  目标: http://127.0.0.1:42411  buildHash: b16d6e7d0f5eb865  seed: 424242
- 按钮/路径清单: pass 31 / fail 3 / skip 1 / uncovered 4，通过率 91.2%（uncovered>0 时总分标未验证）
- 控制台报错 56，失败请求 56

## 清单逐项

- [pass] title 标题屏出现且开始按钮可见 — title=星尘守卫 start=开始守卫 loadMs=5304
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
- [pass] opening-draft 开局免费三选一真点选卡进战斗
- [pass] start-btn 开始按钮真点进入战斗 — {"t":0.1,"phase":"playing","kills":0,"level":1,"hp":112,"maxHp":112,"stardust":60,"enemies":16,"near":16,"pos":[0,0],"dashCd":0,"overlays":[]}
- [pass] timescale 无头环境时间流速（基线环境数，非游戏判定） — scale=0.226
- [pass] keyboard-move 真键盘 WASD 移动位移 — dist=827 [0,0]->[591,-579]
- [pass] dash 空格冲刺真按键（冷却或位移证据） — dashCd=0 dashWindowDist=548
- [pass] pause-esc Esc 打开暂停弹窗
- [pass] resume-btn 继续战斗按钮真点恢复
- [pass] pause-esc-close 暂停弹窗 Esc 关闭
- [pass] reroll-btn 重随真点后卡面或次数变化 — ⚄ 重随 （1） -> ⚄ 重随 （0）
- [pass] card-key-2 键盘 2 选卡关弹窗 — level 3 -> 3
- [pass] skip-btn 跳过真点关弹窗且跳过明细+10 — skipsDetail 0 -> 10 total 74 -> 74 closed=true
- [skip] banish-btn 放逐按钮（次数为 0 时禁用态） — {"text":"✕ 放逐 （0）","disabled":true}
- [uncovered] levelup-cardClick 升级弹窗 cardClick 未覆盖（等待预算内没等到足够升级） — state={"t":22.6,"phase":"dead","kills":92,"level":5,"hp":0,"maxHp":112,"stardust":81,"enemies":21,"near":21,"pos":[1037,-715],"dashCd":0,"overlays":[]}
- [pass] kills 真人路径击杀数增长 — kills=92
- [uncovered] choice-opt NPC 抉择弹窗未触发（跳时点后仍未出现） — {"t":22.6,"phase":"dead","kills":92,"level":5,"hp":0,"maxHp":112,"stardust":81,"enemies":21,"near":21,"pos":[1037,-715],"dashCd":0,"overlays":["death-overlay"]}
- [uncovered] revive-skip-btn 死亡后未见复活弹窗直达结算
- [pass] settlement 结算弹窗出现且数字与状态对账 — head=星尘熄灭 d-kills=92 stateKills=92 d-time=00:22
- [pass] share-btn 分享战绩真点触发 share 或反馈 — shareCalls=1 toast=分享成功！
- [pass] double-btn 星尘×2 真点后有状态变化（数值/文案/禁用） — 分享战绩，星尘 ×2 -> 分享战绩，星尘 ×2 disabled=false detail: 击杀+3存活+3跳过选择+10保底/首局加成+64本局星尘✦ 81
       余额✦ 98400 -> 击杀+3存活+3跳过选择+10保底/首局加成+64本局星尘✦ 162
       余额✦ 98481
- [pass] title-btn 回标题真点
- [fail] revive-btn 复活按钮真点后复活（playing 且 hp>0） — after={"t":2.1,"phase":"levelup","kills":24,"level":3,"hp":67,"maxHp":112,"stardust":1,"enemies":0,"near":0,"pos":[0,0],"dashCd":0,"overlays":["levelup-overlay"]} reviveOverlayOn=false btn=分享中…
- [uncovered] restart-btn 第二局结算未出现，无法验再来一局
- [pass] mobile-start 手机尺寸触摸点开始进入战斗 — startBtnH=64px
- [pass] mobile-joystick 手机摇杆拖动真触摸移动位移 — dist=165 [0,0]->[157,-52]

## 盲测行为证据（启发式模拟，非真人）

- 未跑（--skip-blind）