# Stardust Guardian 素材清单

风格：深空暗底、发光扁平风。玩家青蓝、敌人品红/橙红、宝石翠绿。
朝向：全部朝右（开发者按移动方向翻转/旋转）。锚点：帧中心。

## 底色（重要）

生图模型出不了透明底：按 skill 要求试透明底，返回的是纯白实底。
改为纯黑底（#000000）生成，再本地抠底（边缘连通域判定 + 发光渐变保留半透明）转成真 alpha。
**交付的 PNG 全部是透明底**，开发者不需要混合模式，直接正常绘制即可。

## 清单键

| 清单键 | 条图文件 | 帧目录 | 帧数 | 帧尺寸 | 条图尺寸 | 底色 |
|---|---|---|---|---|---|---|
| player | `player.png` | `player/01.png`–`04.png` | 4 | 64×64 | 256×64 | 透明（黑底生成后抠底） |
| enemy-chaser | `enemy-chaser.png` | `enemy-chaser/01.png`–`04.png` | 4 | 64×64 | 256×64 | 透明（同上） |
| enemy-charger | `enemy-charger.png` | `enemy-charger/01.png`–`04.png` | 4 | 64×64 | 256×64 | 透明（同上） |
| enemy-splitter | `enemy-splitter.png` | `enemy-splitter/01.png`–`04.png` | 4 | 64×64 | 256×64 | 透明（同上） |
| enemy-small | `enemy-small.png` | `enemy-small/01.png`–`04.png` | 4 | 48×48 | 192×48 | 透明（同上） |
| enemy-brute | `enemy-brute.png` | `enemy-brute/01.png`–`04.png` | 4 | 96×96 | 384×96 | 透明（同上） |
| chest | `chest.png` | `chest/01.png`–`04.png` | 4 | 64×64 | 256×64 | 透明（同上） |
| gem | `gem.png` | `gem/01.png`–`04.png` | 4 | 32×32 | 128×32 | 透明（同上） |
| projectile | `projectile.png` | `projectile/01.png` | 1 | 32×32 | 32×32 | 透明（同上） |
| weapon-blade | `weapon-blade.png` | `weapon-blade/01.png` | 1 | 48×48 | 48×48 | 透明（同上） |

预览表：`preview.png`（深空底 #050814，素材放大 3 倍展示，实际帧尺寸见上表）。

## 动画说明

- player：跑动循环（跨步→腾空斗篷扬起→换步→落下），法杖星光常亮。
  本体在 64 帧内偏小（斗篷+法杖横向占宽），建议显示放大到 96–128px。
- enemy-chaser：窜动循环（前扑拉伸→压扁蓄力→跃起张嘴→落地压扁）。
- enemy-charger：橙红双角带刺冲锋兽（蓄力压低→蹬地前倾→冲刺拉伸→收势压扁）。
  横长体型在 64 帧内高约 28px，建议游戏内显示放大到约 96–128px 宽。
- enemy-splitter：紫红圆胖怪晃动挤压循环，发光裂纹每帧可见。
- enemy-small：紫红小团分裂怪窜动循环（拉伸前扑→压扁蓄力→跃起→落地压扁）。
- enemy-brute：重锤循环（巨拳举起→砸下→起身→拖拳迈步）。
- chest：金色星尘宝箱微光循环（辉光弱→强→最强星芒→回落），箱体位置/比例稳定。
- gem：旋转循环（宽面→窄面→侧面→回宽），循环播放即可。
- projectile：青色星弹，星核在右、拖尾向左，朝飞行方向旋转绘制。
- weapon-blade：青色弯月星刃环绕中心亮星核，星核对齐帧中心，适合绕玩家旋转。

## 流水线记录（按 game-studio sprite-pipeline）

种子帧先行 → `build_sprite_edit_canvas.py` 做编辑画布 → 整条 4 帧一次生成 →
统一缩放+统一锚点归一化 → 预览表检查。原始生成图和种子帧在项目 `assets-raw/`；
新增素材原始图分别在 `assets-raw/new-charger-splitter/`、`assets-raw/new-small-chest/`、
`assets-raw/new-weapon-blade/`。
两处按本游戏情况调整（skill 原脚本面向像素画）：
1. 缩放用 LANCZOS 不用脚本的 NEAREST——本游戏是平滑发光风，NEAREST 会把辉光打碎。
2. 锚点用帧中心不用底边中心——俯视角要旋转/翻转，中心锚点不漂移。
