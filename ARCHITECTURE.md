# 《星尘守卫 Stardust Guardian》架构文档

按 web-game-foundations 的架构规则和 phaser-2d-game 的场景规则写。核心一句：**模拟层拥有全部游戏状态和规则，渲染层只读状态、只收事件，UI 层只读状态、只发输入。** 两个开发者并行开发，边界就是本文档第 5 节的 API 契约——契约之外的东西不许互相假设。

技术栈：Phaser 3 + TypeScript + Vite。战场 canvas，HUD/面板/摇杆 DOM。

## 1. 模拟层与渲染层边界

模拟层（`src/sim/`，纯 TypeScript）：
- 拥有：玩家、敌人、弹道、宝石的全部状态；刷怪、移动、碰撞、伤害、经验、升级、胜负判定全部规则；随机数（种子化）。
- 不许 import Phaser、不许碰 DOM、不许碰 localStorage、不许读真实时钟。时间只来自 `step(dt)` 累加的模拟时间。
- 同一种子 + 同一串输入 = 完全相同的结果（确定性）。渲染层的粒子等纯视觉随机可以用 Math.random，不进模拟。

渲染层（`src/scenes/`，Phaser）：
- 拥有：精灵、相机、粒子、伤害数字、震屏、顿帧、星空背景。全部是可丢弃的视图状态，不是真相来源。
- 每帧把输入喂给模拟、读状态快照同步精灵、消费事件做特效和声音。不许改模拟状态，不许在场景里写游戏规则（伤害、刷怪、升级判定一律不许出现在场景代码里）。

UI 层（`src/ui/`，DOM）：
- 拥有：HUD、开始/升级/结算/暂停面板、虚拟摇杆、键盘监听、合成音效、localStorage 纪录读写。
- 读状态快照刷新显示；把物理输入翻译成动作（第 4 节）；升级选择通过契约函数提交。不许直接改模拟状态。

## 2. 模块划分

```
src/
  main.ts            入口：建 Phaser Game、挂 DOM UI、接线（唯一组装点）
  assets.ts          资产清单：键 → 文件路径（第 6 节），BootScene 和别处只认键
  sim/
    types.ts         契约类型（第 5 节，逐字照抄）
    config.ts        DESIGN.md 全部数值常量，一处定义
    rng.ts           mulberry32 种子随机
    upgrades.ts      强化池定义与抽选
    spatial.ts       空间哈希（格 64px），碰撞与最近敌人查询
    sim.ts           createSim 实现：推进、刷怪、战斗、经验、升级
  scenes/
    BootScene.ts     按 assets.ts 预载 5 张图；图缺失时程序化生成占位纹理（同键同尺寸），保证永远能跑
    GameScene.ts     薄场景：固定步长推进模拟、精灵池同步、相机、粒子、伤害数字、震屏/顿帧
  ui/
    input.ts         键盘+摇杆 → InputState；暂停/静音/确认等离散动作回调
    hud.ts           血条/计时/击杀/经验条刷新（值变了才写 DOM）
    panels.ts        开始/升级三选一/结算/暂停面板
    audio.ts         WebAudio 合成音效，消费事件发声，M 静音
    storage.ts       最佳纪录 localStorage 读写
public/
  assets/            player.png 等 5 张精灵图
index.html           canvas 容器 + DOM 覆盖层骨架 + CSS 变量主题
```

场景保持薄（phaser-2d-game 规则）：只有 Boot 和 Game 两个场景，菜单和面板全在 DOM，不做 MenuScene。场景之间不传可变全局对象；Sim 实例由 main.ts 创建、注入 GameScene，UI 层通过 main.ts 拿到的同一实例读状态。

## 3. 帧循环与时间

- 模拟固定步长 1/60 秒。GameScene 用累加器：每帧把真实 dt（钳制上限 0.1s）加进累加器，够 1/60 就 `step(1/60, input)` 一次，一帧最多步进 5 次，超出的累加量丢弃（防切后台回来补算爆炸）。
- 输入每帧采样一次，同一帧内的多次步进共用同一份 InputState。
- 暂停（Esc/P/切后台）：场景停止步进，模拟无感知；恢复时累加器清零。
- 顿帧（重锤者死亡 70ms）：场景层暂停步进 70ms 真实时间，模拟时间不跳。死亡慢动作由模拟 `dying` 阶段驱动（见第 5 节语义 6）：场景照常以 1/60 步进，模拟内部 0.2 倍速推进世界 0.9 秒后转 `dead` 并抛 `death` 事件，场景不要再自己降速。
- 升级暂停由模拟 phase 控制（见契约），场景照常渲染但 step 不推进。

## 4. 输入动作表

物理输入只在 `ui/input.ts` 一处翻译成动作，别处不许监听键盘/触摸。

| 动作 | 物理输入 | 形式 |
|---|---|---|
| move | WASD / 方向键 / 虚拟摇杆拖动 | 连续向量 InputState{moveX, moveY}，模长 ≤ 1 |
| dash | Shift / 空格 / 双击摇杆侧按钮（UI 定） | InputState.dash 边沿触发：本帧按下为 true，冷却中按下无效果 |
| confirm | Enter / 空格 / 点击按钮 | 离散回调：开始、重开 |
| choose-1/2/3 | 数字键 1/2/3 / 点击卡片 | 离散回调：提交升级选择 |
| pause | Esc / P | 离散回调：暂停开关 |
| mute | M / 点击静音按钮 | 离散回调：静音开关 |

move 合并规则：键盘向量与摇杆向量取模长较大的那个（不相加）；键盘对角线归一化；摇杆向量 = 拖动偏移 / 56px 半径，模长钳制到 1，死区 8px 内为零。玩家实际速度 = 移速 × 向量模长（摇杆推一半走一半速）。

## 5. 模拟层公开 API 契约（写死，逐字实现）

`src/sim/types.ts` 内容如下，两个开发者都以此为准，不许私自加字段或改语义；要改先改本文档并通知对方。

```ts
// ===== 基础 =====
export type Vec = { x: number; y: number };
export type Phase = 'playing' | 'levelup' | 'dying' | 'dead';
export type EnemyKind = 'chaser' | 'brute' | 'charger' | 'splitter' | 'small';
export type WeaponId = 'blades' | 'nova' | 'chain';

// 每帧输入：移动向量分量 -1..1、模长 ≤ 1，(0,0) 为静止；
// dash 为本帧是否按下冲刺（边沿触发，冷却中按下无效果）
export interface InputState { moveX: number; moveY: number; dash: boolean; }

// 局外积累（meta 进度）传入的开局加成，全可选，缺省为无加成
export interface MetaOptions {
  damageMul?: number;        // 初始伤害倍率，默认 1（与强化倍率相乘）
  hpBonus?: number;          // 血量上限加成，默认 0
  magnetMul?: number;        // 初始磁吸倍率，默认 1（与强化倍率相乘）
  startXp?: number;          // 开局经验，默认 0（够升级则开局直接进三选一）
  revive?: boolean;          // 本局可复活一次，默认 false
  damageTakenMul?: number;   // 受到伤害倍率，默认 1（与护甲倍率相乘）
  freeStartUpgrade?: boolean;// 开局立刻进升级暂停给一次 stat 三选一，默认 false
}

// ===== 强化与武器 =====
export type UpgradeId =
  | 'damage' | 'fireRate' | 'moveSpeed' | 'maxHp' | 'regen' | 'magnet'
  | 'projectile' | 'pierce' | 'crit' | 'armor' | 'heal'
  | WeaponId;

export interface UpgradeChoice {
  id: UpgradeId;
  kind: 'stat' | 'weapon';  // Lv.3/Lv.6 的三选一是 weapon，其余是 stat
  title: string;        // 显示名，如 "星尘火力"
  desc: string;         // 效果说明，如 "攻击力 +20%"
  stacks: number;       // 当前已叠层数（heal 恒为 0，武器恒为 0）
  maxStacks: number;    // 叠加上限（heal 为 Infinity，武器为 1）
}

// 玩家当前全部倍率/参数，渲染和 HUD 只读
export interface PlayerStats {
  damageMul: number;    // 初始 = meta.damageMul（默认 1）
  fireRateMul: number;  // 初始 1
  moveSpeedMul: number; // 初始 1
  magnetMul: number;    // 初始 = meta.magnetMul（默认 1）
  armorMul: number;     // 初始 1，下限 0.5（不含 meta.damageTakenMul）
  projectiles: number;  // 初始 1
  pierce: number;       // 初始 0
  critChance: number;   // 初始 0.05，0..1
  regen: number;        // 初始 0，血/秒
  stacks: Record<UpgradeId, number>; // 每种强化已叠层数（武器 0/1）
}

// ===== 实体状态（快照，渲染层只读） =====
export interface PlayerState {
  pos: Vec; vel: Vec;          // vel 为当前实际速度 px/s（冲刺中为冲刺速度）
  hp: number; maxHp: number;
  level: number; xp: number; xpNext: number; // xp 为当前等级内已攒经验
  radius: number;              // 碰撞半径 16
  facing: number;              // 朝向角（弧度，atan2(dy,dx)）；静止时保持上次
  invulnUntil: number;         // 无敌截止的模拟时间；state.time < 此值即无敌中
  stats: PlayerStats;
}

export interface EnemyState {
  id: number; kind: EnemyKind;
  pos: Vec; vel: Vec;
  hp: number; maxHp: number;
  radius: number;
  flashUntil: number;          // 受击白闪截止的模拟时间
  elite: boolean;              // 精英（体型×1.6、血×6，死亡掉宝箱）
  charging: boolean;           // charger 蓄力中（渲染画预警）
}

export interface ProjectileState { id: number; pos: Vec; vel: Vec; radius: number; }
export interface GemState {
  id: number; pos: Vec;
  value: number;               // 经验值（未乘连杀加成）
  big: boolean;                // value >= 5 时为大宝石显示
}
export interface ChestState { id: number; pos: Vec; }

// ===== 全局状态 =====
export interface GameState {
  phase: Phase;
  time: number;                // 已存活模拟秒数，levelup/dying/dead 时冻结
  kills: number;
  player: PlayerState;
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  gems: GemState[];
  chests: ChestState[];        // 场上未开的宝箱
  pendingChoices: UpgradeChoice[] | null; // phase==='levelup' 时为 3 个选项，否则 null
  dashCooldown: number;        // 冲刺冷却剩余秒，0 = 可冲刺
  combo: number;               // 当前连杀数
  comboTimer: number;          // 连杀剩余秒，归零 combo 清零
  weapons: WeaponId[];         // 已拥有的武器 id
  evolvedWeapons: WeaponId[];  // 已进化的武器 id
  bladeAngle: number;          // 环绕星刃当前角度（弧度），渲染照此画刃
  stardust: number;            // 本局已赚星尘（击杀+1、存活每 2 秒+1）
  milestones: string[];        // 已达成里程碑 id（见 ARCHITECTURE 第 5 节清单）
}

// ===== 事件（瞬时效果的唯一通道） =====
export type SimEvent =
  | { type: 'fire'; pos: Vec; angle: number }
  | { type: 'hit'; enemyId: number; pos: Vec; damage: number; crit: boolean }
  | { type: 'kill'; enemyId: number; kind: EnemyKind; pos: Vec }
  | { type: 'gemPickup'; pos: Vec; value: number }
  | { type: 'levelup'; level: number; choices: UpgradeChoice[] }
  | { type: 'hurt'; damage: number; hp: number }
  | { type: 'death'; survivalTime: number; kills: number; level: number }
  | { type: 'dash'; pos: Vec; angle: number }
  | { type: 'tideWarning'; direction: number }       // 星潮来袭方向角（弧度）
  | { type: 'eliteSpawn'; enemyId: number; pos: Vec }
  | { type: 'chest'; id: number; pos: Vec }          // 精英死亡掉宝箱
  | { type: 'chestOpen'; pos: Vec }                  // 碰到宝箱：回 30 血 + 稀有三选一
  | { type: 'milestone'; id: string }
  | { type: 'comboMilestone'; combo: number }        // combo 到 10/25/50
  | { type: 'evolution'; weapon: WeaponId }
  | { type: 'revive'; pos: Vec }
  | { type: 'nova'; pos: Vec; radius: number }       // 新星脉冲爆发
  | { type: 'chain'; points: Vec[] };                // 连锁闪电路径点（玩家→各目标）

// ===== 入口（createSim 在 sim.ts 实现） =====
export interface Sim {
  readonly state: GameState;
  step(dt: number, input: InputState): SimEvent[];
  chooseUpgrade(id: UpgradeId): SimEvent[];
}
export function createSim(seed: number, meta?: MetaOptions): Sim;
```

契约语义（逐条写死，消除歧义）：

1. **坐标**：世界像素，原点竞技场中心，x 右 y 下，竞技场范围 [-1200, 1200]²。角度弧度，`atan2(dy, dx)`，0 = 朝右。精灵图一律朝右绘制，渲染旋转角 = 角度。
2. **state 是活对象**：`sim.state` 引用终身不变，内部原地修改。渲染/UI 每帧直接读，不拷贝、不许写。实体数组每帧内容可变，靠 `id` 对应精灵池；id 全局递增、永不复用（敌人/弹道/宝石共用一个计数器）。
3. **step**：`playing` 正常推进；`dying` 以 0.2 倍速推进世界（见语义 6）；`levelup`/`dead` 时原样返回 `[]`，时间冻结。`dt` 内部钳制到 ≤ 1/30。返回本步发生的全部事件，按发生顺序排列；一帧多次步进时场景把各步事件拼接后统一消费。
4. **升级流程**：经验攒满时模拟立刻切 `phase='levelup'`、生成 `pendingChoices`（3 个）、抛 `levelup` 事件。UI 调 `chooseUpgrade(id)` 提交：id 必须在 pendingChoices 内，否则无操作返回 `[]`。提交后应用强化；若还有积压的待升等级，重新生成 choices、保持 levelup、再抛一个 `levelup` 事件；否则 `phase='playing'`、`pendingChoices=null`。chooseUpgrade 的返回值同样是事件数组，场景/UI 照常消费（升级特效和声音挂在 levelup 事件上，选完的确认音由 UI 自己播）。
5. **事件是瞬时效果的唯一通道**：开火、命中、击杀、捡宝石、受伤、死亡的特效和声音只许挂事件，不许靠对比前后两帧状态猜。持续状态（位置、血量、经验条）只读 state。
6. **死亡与复活**：hp ≤ 0 且 meta.revive 未用过时先复活（回 50% 血、清屏击退、抛 `revive` 事件，只一次）。否则进 `phase='dying'`：0.9 秒真实步进内世界以 0.2 倍速继续（敌人/弹道/武器动，玩家不动不开火、不刷怪、不吃伤害，`state.time` 冻结在死亡时刻），之后转 `phase='dead'` 并抛 `death` 事件（只抛一次，结算面板挂这个事件），此后 step 恒返回 `[]`。重开 = 丢弃旧 Sim、`createSim(新种子, meta)` 建新的，不做 reset 函数。
7. **种子与 meta**：`createSim(seed, meta?)` 决定全部随机（刷怪、暴击、升级抽选、宝石合并、星潮方向）。meta 是局外积累加成（damageMul/hpBonus/magnetMul/startXp/revive/damageTakenMul/freeStartUpgrade，全可选）；freeStartUpgrade 或 startXp 够升级时，开局即 `phase='levelup'` 且 `pendingChoices` 就绪（无事件，UI 读 state 显示）。本局星尘读 `state.stardust`，由 UI 层在结算时存入局外进度，模拟层不持久化。main.ts 默认种子 `Date.now()`，URL 带 `?seed=N` 时用 N。
8. **数值来源**：全部数值从 `sim/config.ts` 读，值与 DESIGN.md 第 7、8 节逐字一致。渲染层需要的显示尺寸在第 6 节资产表，不进 config。
9. **冲刺**：`input.dash=true` 且 `state.dashCooldown===0` 时触发（方向 = 移动方向，静止时朝 facing），520px/s 持续 0.16 秒、冷却 2.2 秒、冲刺起 0.18 秒无敌，抛 `dash` 事件。HUD 读 `state.dashCooldown` 显示冷却。
10. **武器与进化**：升到 Lv.3、Lv.6 的三选一是武器（`choice.kind==='weapon'`，blades/nova/chain，未拥有的全列出，不足 3 个用 stat 补位，全拥有则退化 stat 三选一），其余等级是 stat。已拥有武器读 `state.weapons`，已进化读 `state.evolvedWeapons`（blades+移速叠满→双圈 4 刃，nova+穿透叠满→强击退清屏，进化抛 `evolution` 事件）。星刃位置由 `state.bladeAngle` 算：未进化 2 刃半径 90、角度 θ 与 θ+π；进化 4 刃，内圈 90（θ、θ+π）、外圈 150（θ+π/2、θ+3π/2）。nova/chain 的爆发特效挂 `nova`/`chain` 事件（chain 带路径点）。
11. **新敌人与事件刷怪**：kind 增加 charger（蓄力时 `enemy.charging=true`，渲染画预警）、splitter（死后分裂 3 只 small）、small；`enemy.elite=true` 是精英重锤者（60 秒起每 60 秒 1 只，抛 `eliteSpawn`，死亡掉宝箱抛 `chest`，宝箱实体在 `state.chests`）。每 45 秒星潮：先抛 `tideWarning`（direction 为来袭方向角），1.5 秒后 12 只成排压入。150 秒 40 只环形怪潮。玩家碰到宝箱抛 `chestOpen`、回 30 血、进升级暂停给稀有三选一（构筑核心项），流程同升级队列。
12. **连杀/星尘/里程碑**：`state.combo`/`comboTimer`（5 秒窗口，combo≥10 捡宝石经验 +50%，到 10/25/50 抛 `comboMilestone`）；`state.stardust` 本局星尘（击杀+1、存活每 2 秒+1）；`state.milestones` 已达成 id，达成抛 `milestone` 事件。里程碑 id 清单：survive60/120/180/240、kills50/100/200、level5/8/10。
13. **强化池变更**：射程（range）与经验亲和（xpGain）已删除，`PlayerStats` 无 rangeMul/xpMul；基础暴击率 5%（`stats.critChance` 初始 0.05）；血量低于 30% 时玩家全部伤害 +30%（模拟内部结算，渲染不用管）。


## 6. 资产清单

键固定五个，代码里只许用键，不许出现文件路径（路径只在 `assets.ts` 出现一次）：

| 键 | 文件 | 源图尺寸 | 显示尺寸（px） | 朝向 |
|---|---|---|---|---|
| `player` | public/assets/player.png | 128×128 | 44×44 | 朝右 |
| `enemy-chaser` | public/assets/enemy-chaser.png | 112×112 | 40×40 | 朝右 |
| `enemy-brute` | public/assets/enemy-brute.png | 192×192 | 84×84 | 朝右 |
| `gem` | public/assets/gem.png | 64×64 | 小 22×22 / 大 34×34 | 对称，无朝向 |
| `projectile` | public/assets/projectile.png | 48×48 | 18×18 | 朝右（长轴水平） |

锚点一律中心。显示尺寸略大于碰撞直径（玩家碰撞直径 32、显示 44），手感上"擦边不算中"。弹道和宝石用 ADD 混合模式发光。图缺失时 BootScene 按同键同显示尺寸生成程序化占位纹理（发光几何形），游戏必须能无图跑通——资产和代码并行开发，互不阻塞。

## 7. 存档边界

只存最佳纪录一条，localStorage 键 `stardust-guardian:best`，值 JSON：`{ "time": 秒, "kills": 数, "level": 数 }`。UI 层在收到 `death` 事件时比较并写入；开始界面和 HUD 读取显示。模拟层永不碰 localStorage。不存局中进度，刷新即重开。静音偏好存 `stardust-guardian:muted`（"1"/"0"）。

## 8. 相机与渲染约定

- 相机跟随玩家，lerp 0.12，钳制在竞技场内（视口比竞技场大时居中）。缩放固定 1，不随设备变；canvas 按窗口尺寸自适应（Phaser Scale.RESIZE），移动端竖屏也能玩（视野窄但规则不变）。
- 星空背景：两层 tileSprite 星点，视差系数 0.3 / 0.6；竞技场边界画一圈发光边框线，玩家能看见墙。
- 精灵池：敌人/弹道/宝石各一个 Map<id, Sprite>，state 里没有的 id 立刻回收。伤害数字用文本池，上限 40 个同屏，超了丢弃最旧的。
- 敌人白闪：`state.time < enemy.flashUntil` 时精灵 tint 纯白，否则原色。玩家无敌闪烁同理读 `invulnUntil`。动画状态全部由 state 派生，不许在精灵上存游戏状态标记。

## 9. 调试与性能边界

- URL `?debug=1`：DOM 左下角显示 FPS、敌人/弹道/宝石数、单帧模拟步数。默认关。
- 开发模式下 `window.__sim` 暴露当前 Sim 实例，试玩和自动化检查可读 state（只读约定不变）。
- 性能红线：敌人上限 120、宝石上限 500（DESIGN.md 已定），碰撞走空间哈希，不许 O(n²) 全配对。目标中端手机 60fps；掉帧时先砍粒子数量，不许改模拟步长。

## 10. 反模式（出现即打回）

- 规则写进场景 update 回调；渲染对象当状态真相；HUD 文字画进 canvas；资产路径散落在代码里；场景间传可变全局对象；模拟层 import Phaser 或读真实时钟；靠对比帧间状态猜事件；为加新敌人种类重构整个架构（新敌人 = config 加一行 + kind 加一个值）。
