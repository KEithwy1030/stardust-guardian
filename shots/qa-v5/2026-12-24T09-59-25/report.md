# qa-v5 验收报告

- 时间: 2026-12-24T09:59:40.889Z  目标: http://127.0.0.1:37069  buildHash: fd0a85cbb5457d94  seed: 424242
- 按钮/路径清单: pass 7 / fail 3 / skip 0 / uncovered 0，通过率 70%（uncovered>0 时总分标未验证）
- 控制台报错 42，失败请求 42

## 清单逐项

- [pass] title 标题屏出现且开始按钮可见 — title=星尘守卫 start=开始守卫 loadMs=16849
- [pass] mute-btn 静音按钮真点后图标变化 — 🔊 -> 🔇
- [pass] lang-btn 语言切换真点后开始按钮文案变化 — 开始守卫 -> START
- [pass] nav-character 抽屉「守卫与难度」打开 — sheetTitle=选择守卫与难度 内部可点=7 [守 守卫 Guardian 星尘护盾：每 15 秒获得一层护盾，抵挡一次任意伤害 | ? ？？？ Comet Hunter 🔒 单局击杀 900 | ? ？？？ Gravity Priest 🔒 单局拾取宝石 1500 | ? ？？？ Ember Berserker 🔒 血量 <20% 状态下累计击杀 | 标准 刷怪 ×1 · 星尘 ×1 | 狂潮 �]
- [pass] nav-character-items 抽屉「守卫与难度」内部按钮逐个真点 — 可点总数=7 启用=2 已真点=2 点不到=0 破坏性跳过=0
- [fail] nav-character-close 抽屉「守卫与难度」以 esc 关闭
- [pass] nav-shop 抽屉「星尘商店」打开 — sheetTitle=星尘商店 · 余额 ✦ 99999 内部可点=11 [✦ 星尘火力 全部伤害 +4%（乘算） ✦ 60 | ♥ 星壳体魄 血量上限 +12 ✦ 50 | ➤ 疾风轨迹 移速 +3% ✦ 70 | ◎ 引力亲和 磁吸半径 +18% ✦ 45 | ◆ 悟性 宝石经验 +4% ✦ 80 | ◐ 急速星核·外 全部冷却 ×0.98 ✦ 110 | ✧ 致命星辉·外 暴击率 +2% ✦ 90 | ⬢ 暗物质镀层 受伤 ×]
- [pass] nav-shop-items 抽屉「星尘商店」内部按钮逐个真点 — 可点总数=11 启用=11 已真点=11 点不到=0 破坏性跳过=0
- [fail] human-path-crash 真人路径阶段异常中断 — page.evaluate: Target page, context or browser has been closed
- [fail] mobile-crash 手机触摸阶段异常中断 — browserContext.newPage: Target page, context or browser has been closed
Browser logs:

<launching> /home/hatch/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome --disable-field-trial-config --disable-background-networking --disable-background-timer-throttling --disable-backgrounding-occluded-

## 盲测行为证据（启发式模拟，非真人）

- 未跑（--skip-blind）