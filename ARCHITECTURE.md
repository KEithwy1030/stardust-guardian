# 《星尘守卫 Stardust Guardian》架构文档（V2）

核心一句：**模拟层拥有全部游戏状态和规则，渲染层只读状态、只收事件，UI 层只读状态、只发输入。** 两个开发者并行开发，边界就是本文档第 5 节的 API 契约——契约之外的东西不许互相假设。数值以 DESIGN-V2.md 为准，冲突时规格赢。

技术栈：Phaser 3 + TypeScript + Vite。战场 canvas，HUD/面板/摇杆 DOM。

## 1. 模拟层与渲染层边界

模拟层（`src/sim/`，纯 TypeScript）：
- 拥有：玩家、敌人、弹道、宝石、宝箱、引力井、陨星预警、危险区（酸液/Boss 预警圈）的全部状态；刷怪、移动、碰撞、伤害、经验、构筑、进化、胜负、解锁/成就判定全部规则；随机数（种子化）。
- 不许 import Phaser、不许碰 DOM、不许碰 localStorage、不许读真实时钟。时间只来自 `step(dt)` 累加的模拟时间。
- 同一种子 + 同一串输入 = 完全相同的结果（确定性）。

渲染层（`src/scenes/`，Phaser）：精灵、相机、粒子、伤害数字、震屏、顿帧、背景、后处理。全部是可丢弃的视图状态。每帧喂输入、读状态快照同步精灵、消费事件做特效和声音。不许改模拟状态，不许在场景里写游戏规则。

UI 层（`src/ui/`，DOM）：HUD、面板（开始/角色/难度/商店/图鉴/解锁/成就/三选一/结算/暂停）、虚拟摇杆、键盘监听、合成音效、localStorage 存档、埋点队列、广告适配。读状态刷新显示，把物理输入翻译成动作，构筑选择通过契约函数提交。

## 2. 模块划分

```
src/
  main.ts            入口：建 Phaser Game、挂 DOM UI、接线（唯一组装点）
  assets.ts          资产清单：键 → 文件路径，只许用键
  sim/
    types.ts         契约类型（第 5 节）
    config.ts        DESIGN-V2 全部数值常量，一处定义
    rng.ts           mulberry32 种子随机
    upgrades.ts      三选一生成（保底/权重/稀有度/进化角标）与可进化判定
    progress.ts      解锁链 30 + 成就 20 定义与判定（纯函数）
    spatial.ts       空间哈希（格 64px）
    sim.ts           createSim 实现
    __test__.ts      机器人自测：node src/sim/__test__.ts
  scenes/            BootScene（预载）+ GameScene（薄场景）
  ui/                input/hud/panels/audio/storage/contract 等
public/assets/       精灵图（256 帧规格，Boss 512）
```

## 3. 帧循环与时间

- 模拟固定步长 1/60 秒。GameScene 累加器：真实 dt 钳制 0.1s，够 1/60 步进一次，一帧最多 5 次，超出丢弃。
- 输入每帧采样一次，同帧多次步进共用同一份 InputState。
- 暂停（Esc/P/切后台）：场景停止步进，模拟无感知；恢复时累加器清零。
- 死亡慢动作由模拟 `dying` 阶段驱动：场景照常 1/60 步进，模拟内部 0.2 倍速推进世界 0.9 秒后转 `dead` 并抛 `death` + `adReviveOffer`。场景不要再自己降速。
- 三选一暂停由模拟 phase 控制（`levelup`），场景照常渲染但 step 不推进（返回 `[]`）。
- `victory` 后 step 恒返回 `[]`，结算演出挂 `victory` 事件。

## 4. 输入动作表

| 动作 | 物理输入 | 形式 |
|---|---|---|
| move | WASD / 方向键 / 虚拟摇杆 | InputState{moveX, moveY}，模长 ≤ 1 |
| dash | Shift / 空格 / 双击摇杆侧按钮 | InputState.dash 边沿触发 |
| choose-1/2/3 | 数字键 / 点击卡片 | 调 `chooseOption(index)` |
| reroll / banish / skip | 面板按钮 | 调 `reroll()` / `banish(index)` / `skip()` |
| pause / mute | Esc/P、M | 离散回调 |

## 5. 模拟层公开 API 契约（V2，写死）

类型定义在 `src/sim/types.ts`，以该文件为准。入口：

```ts
export function createSim(seed: number, meta?: MetaOptions): Sim;

export interface Sim {
  readonly state: GameState;
  step(dt: number, input: InputState): SimEvent[];
  chooseOption(index: number): SimEvent[];
  reroll(): SimEvent[];
  banish(index: number): SimEvent[];
  skip(): SimEvent[];
  adRevive(): SimEvent[];        // 广告复活，dying/dead 阶段有效，每局一次
  chooseUpgrade(id: string): SimEvent[]; // V1 兼容别名
}
```

`MetaOptions`（全可选）：`characterId`（guardian/cometHunter/gravityPriest/berserker）、`difficultyId`（standard/surge/eclipse）、`startWeaponId`、`shop`（伤害/血量/移速/磁吸/经验/冷却/暴击/减伤/回复加成全集）、`reviveCount`、`rerolls`（默认 1）、`banishes`（默认 0）、`freeChoices`（开局免费三选一次数）、`startChest`、`unlockedWeapons`/`unlockedPassives`（默认初始 4+4）、`unlockedIds`、`achievementsDone`、`lifetime`（跨局累计，解锁/成就判定）、`presetWeaponIds`/`presetPassiveIds`（权重 +30%）、`shockwaveUpgraded`、`guardianAwakened`、`endless`。V1 旧字段（damageMul/hpBonus/magnetMul/startXp/revive/damageTakenMul/freeStartUpgrade）仍兼容，与 shop 相乘/相加。

`GameState` 要点：`phase`（playing/levelup/dying/dead/victory）、`time`、`kills`、`player`（含 `shield`、`stats` 动态倍率）、`enemies[]`（kind 8 种 + small + boss，含 `elite`/`charging`/`shieldAngle`/`slowUntil`）、`projectiles[]`（kind: star/pellet/comet/smallComet）、`enemyProjectiles[]`、`gems[]`、`chests[]`、`wells[]`、`meteors[]`（落点预警，`explodeAt` 为模拟时间）、`hazards[]`（acid/bossRing 预警圈）、`pendingChoices` + `choicesContext`（levelup/chest/free）、`rerollsLeft`/`banishesLeft`、`dashCooldown`/`dashCooldownMax`、`combo`/`comboTimer`/`comboShockwaveNext`、`weapons[]`（id/level/evolved/cooldownLeft/cooldownTotal）、`passives[]`（id/level）、`bladeAngle`、`minAlive`、`boss`（enemyId/hp/maxHp/phase/skill 或 null）、`result`、`stardust` + `stardustDetail`（分项）、`runStats`（成就判定用）、`newUnlocks[]`、`newAchievements[]`、`milestones[]`（V1 兼容）。

`ChoiceOption`：`kind`（weapon/passive/filler/evolution）、`id`、`title`、`desc`、`level`→`nextLevel`、`isNew`、`rarity`（common/rare/epic/legendary）、`evoHint`（进化线索角标）。

事件 `SimEvent`（瞬时效果唯一通道）：weaponFired（带武器 id）、fire（V1 兼容）、hit（带 weapon 来源）、kill、gemPickup、levelup、choiceMade、hurt（带 angle 方向与 cause: contact/bullet/acid/charge）、shieldBlock、death、victory、dash、tideWarning（direction/sides）、ringWarning、eliteSpawn、eliteKill（带 killTime）、chest、chestOpen（reward: evolution/rare）、evolution、vacuumStart、comboMilestone、comboShockwave、milestone、bossWarning、bossSpawn、bossPhase、bossSkill、bossKill、meteorWarning、meteorHit、nova、chain（points 路径）、revive、adReviveOffer、unlockProgress（unlockId）、achievement（achievementId/title/reward）。

契约语义：
1. **坐标**：世界像素，原点竞技场中心，x 右 y 下，范围 [-1200,1200]²。角度弧度 atan2(dy,dx)，精灵朝右绘制。
2. **state 是活对象**：引用终身不变，内部原地修改；实体靠 `id` 对应精灵池，id 全局递增永不复用。`projectiles`/`enemyProjectiles` 每步投影为新数组（元素 pos/vel 为活引用），其余数组原地增删。
3. **step**：playing 正常推进；dying 0.2 倍速推进世界；levelup/dead/victory 返回 `[]` 时间冻结。dt 钳制 ≤1/30。事件按发生顺序返回。
4. **三选一流程**：经验攒满/开局免费/开宝箱时进 `levelup` 暂停，`pendingChoices` 就绪。`chooseOption(index)` 提交；积压的升级逐个弹（队列）。`reroll()` 整组重抽（进化单选不可重随）；`banish(index)` 把选项移出本局池并重抽；`skip()` 不选得 15 星尘（宝箱选择不可跳过）。宝箱：有可进化项必给进化单选（kind=evolution），否则稀有三选一 + 回 30 血。
5. **死亡与复活**：致命伤害先消耗商店复活（回 50% 血 + 清屏击退）；无复活进 dying（0.9 秒 0.2 倍速）→ dead 抛 `death` + `adReviveOffer`。画面层看完广告调 `adRevive()`（回 60% 血 + 460 半径清屏），每局一次，dying/dead 阶段均可调。重开 = 新建 Sim。
6. **胜利**：击杀 Boss（8:00 降临）→ phase=victory、抛 `bossKill` + `victory`。无尽模式（meta.endless）Boss 击杀不结算，120 秒后下一只（血 ×1.8 递增）。
7. **解锁/成就**：模拟每秒用 lifetime+本局数据判定，新达成抛 `unlockProgress`/`achievement` 并记入 `state.newUnlocks`/`newAchievements`；结算时最终判定一次。持久化归画面层，模拟不存档。
8. **星尘**：`state.stardust` 实时总计，`stardustDetail` 分项（击杀/存活/精英/Boss/跳过/填充奖励），公式见 DESIGN-V2 §3.4，难度倍率已含。
9. **数值来源**：全部数值从 `sim/config.ts` 读，与 DESIGN-V2 逐字一致。渲染显示尺寸在资产清单，不进 config。
10. **保底存活量**：`state.minAlive` 当前保底线；补刷限速（每 0.5 秒最多补 0.75 秒常规刷怪量）向保底线收敛，避免击杀速率被补刷无限喂高。

## 6. 资产清单

键固定，代码只许用键：4 角色（player-guardian/comet-hunter/gravity-priest/berserker）、8 敌人 + small + boss（enemy-chaser/skitter/brute/charger/splitter/spitter/aegis/summoner/small/boss）、8 武器图标（icon-cannon/blades/nova/chain/comets/scatter/gravity/meteor）、6 被动图标（icon-amp/haste/spread/split/crit/field）、chest、gem、3 粒子贴图（particle-dot/spark/shard）、星云/碎石背景（bg-nebula/bg-rocks）、字体。帧规格与色板见 DESIGN-V2 §6，ASSETS.md 同步。图缺失时 BootScene 程序化占位，游戏必须能无图跑通。

## 7. 存档边界

存档 schema v2 归 UI 层：星尘余额、商店层数、解锁集合、成就集合、角色/难度纪录、图鉴发现、预设方案、设备 ID、埋点离线队列；含 V1 迁移（星尘与最佳纪录保留）。模拟层永不碰 localStorage。开局时 UI 把存档翻译成 MetaOptions 传入。

## 8. 相机与渲染约定

相机跟随玩家 lerp 0.12 + 70px 方向预判，钳制竞技场内；桌面 zoom 1.45、手机 1.2（V1 已验）。postFX：bloom → vignette → 色彩分级，帧率 <45 自动降级。粒子预算 1500、三贴图、加色混合。伤害数字上限 40、同敌人 0.25 秒合并。精灵池 Map<id, Sprite>，state 没有的 id 立刻回收。白闪读 `flashUntil`，无敌闪烁读 `invulnUntil`，护盾光环读 `player.shield`，预警读 `enemy.charging`/`meteors`/`hazards`。

## 9. 调试与性能边界

`?debug=1` 显示 FPS/实体数/步数；开发模式 `window.__sim` 暴露 Sim（只读约定）。性能红线：敌人上限 300（9:00 后 420）、宝石 600，碰撞走空间哈希。掉帧先砍粒子，不改模拟步长。

## 10. 反模式（出现即打回）

规则写进场景 update；渲染对象当状态真相；HUD 文字画进 canvas；资产路径散落；场景间传可变全局对象；模拟层 import Phaser 或读真实时钟；靠对比帧间状态猜事件；为加新敌人/武器重构架构（新敌人 = config 加一行 + kind 加一个值 + AI 一个分支）。
