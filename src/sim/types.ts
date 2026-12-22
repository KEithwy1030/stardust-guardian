// 契约类型，逐字照抄 ARCHITECTURE.md 第 5 节。两个开发者都以此为准，
// 不许私自加字段或改语义；要改先改架构文档并通知对方。
// 2026-12-22 好玩版大改：冲刺、武器、新敌人、精英宝箱、连杀、里程碑、
// 星尘、局外 meta、dying 慢动作阶段。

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
  stardust: number;            // 本局已赚星尘 = min(140, floor(击杀/2 + 存活秒/2))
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
