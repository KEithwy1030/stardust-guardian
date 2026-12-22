# 星尘守卫 V2 素材清单（画面层对接以此为准）

风格：深空霓虹手绘，统一深蓝描边、左上光源、右下边缘光；纯黑底生成+本地抠底，真透明 PNG。
锚点：全部帧中心。朝向：朝右（画面层按移动方向翻转/旋转）。
动画方案：移动循环 4 帧（种子帧锚定的形变动画：呼吸挤压+上下浮动+微倾，帧间零漂移）；
受击 `<key>-hurt.png` 单帧（白闪+squash，显示 70–90ms）；死亡 `<key>-death.png` 4 帧条（膨胀→收缩消散，配合粒子碎片）。
每套同时有条图 `<key>.png` 和单帧目录 `<key>/01.png`–`04.png`。

## 角色（256×256 帧，4 帧条 1024×256，显示 104px）
player-guardian 守卫（青）/ player-hunter 彗星猎手 / player-priest 引力祭司 / player-berserker 残星狂徒

## 敌人（256×256 帧，4 帧条；含 -hurt / -death）
enemy-chaser 72 / enemy-skitter 60 / enemy-brute 150 / enemy-charger 80 / enemy-splitter 88 /
enemy-small 44 / enemy-spitter 76 / enemy-aegis 84（弧盾在左，画面层按朝向翻转使盾面朝玩家外侧）/
enemy-summoner 80 / boss-eclipse 320（帧 512×512，条 2048×512，含 -hurt/-death）
精英：复用对应敌人素材 ×1.7 + 金边（画面层实现）。

## 物件
chest 256 帧 4 帧微光循环；gem 128 帧 4 帧旋转闪烁，显示 26（大宝石 44）。

## 武器图标（256×256 单帧）
icon-weapon-cannon / -blades / -nova / -chain / -comets / -scatter / -gravity / -meteor

## 被动图标（256×256 单帧）
icon-passive-amplify / -haste / -diffuse / -split / -crit / -magnet / icon-evolution / icon-stardust

## 弹道与特效（256×256 单帧，朝右）
fx-star-bullet / fx-blade / fx-nova-ring / fx-lightning / fx-comet / fx-pellet /
fx-gravity-well / fx-meteor / fx-acid / fx-dark-bullet / fx-shield-ring / fx-warning-ring

## 粒子三贴图（加色混合）
particle-dot 64×64 / particle-spark 64×16 / particle-shard 48×48

## 背景
bg-nebula 1024×1024 星云层（视差 0.08）；rock-01…rock-16 碎石 256×256（视差 0.35）；rock-hero 大碎石。

## 备注
- 原始素材表在 ../../assets-raw-v2/，重切可复现。V1 旧素材保留未删，V2 只用本清单键。
- player-berserker 轮廓偏熔岩团块、辨识度弱于其他角色，如需可单独重出。
