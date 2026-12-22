// 契约类型，逐字照抄 ARCHITECTURE.md 第 5 节。两个开发者都以此为准，
// 不许私自加字段或改语义；要改先改架构文档并通知对方。

// ===== 基础 =====
export type Vec = { x: number; y: number };
export type Phase = 'playing' | 'levelup' | 'dead';
export type EnemyKind = 'chaser' | 'brute';

// 每帧输入：移动向量，分量 -1..1，模长 ≤ 1，(0,0) 为静止
export interface InputState { moveX: number; moveY: number; }

// ===== 强化 =====
export type UpgradeId =
  | 'damage' | 'fireRate' | 'moveSpeed' | 'maxHp' | 'regen' | 'magnet'
  | 'projectile' | 'pierce' | 'crit' | 'armor' | 'range' | 'xpGain' | 'heal';

export interface UpgradeChoice {
  id: UpgradeId;
  title: string;        // 显示名，如 "星尘火力"
  desc: string;         // 效果说明，如 "攻击力 +20%"
  stacks: number;       // 当前已叠层数（heal 恒为 0）
  maxStacks: number;    // 叠加上限（heal 为 Infinity）
}

// 玩家当前全部倍率/参数，渲染和 HUD 只读
export interface PlayerStats {
  damageMul: number;    // 初始 1
  fireRateMul: number;  // 初始 1
  moveSpeedMul: number; // 初始 1
  magnetMul: number;    // 初始 1
  rangeMul: number;     // 初始 1
  xpMul: number;        // 初始 1
  armorMul: number;     // 初始 1，下限 0.5
  projectiles: number;  // 初始 1
  pierce: number;       // 初始 0
  critChance: number;   // 初始 0，0..1
  regen: number;        // 初始 0，血/秒
  stacks: Record<UpgradeId, number>; // 每种强化已叠层数
}

// ===== 实体状态（快照，渲染层只读） =====
export interface PlayerState {
  pos: Vec; vel: Vec;          // vel 为当前实际速度 px/s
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
}

export interface ProjectileState { id: number; pos: Vec; vel: Vec; radius: number; }

export interface GemState {
  id: number; pos: Vec;
  value: number;               // 经验值（未乘 xpMul）
  big: boolean;                // value >= 5 时为大宝石显示
}

// ===== 全局状态 =====
export interface GameState {
  phase: Phase;
  time: number;                // 已存活模拟秒数，levelup/dead 时冻结
  kills: number;
  player: PlayerState;
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  gems: GemState[];
  pendingChoices: UpgradeChoice[] | null; // phase==='levelup' 时为 3 个选项，否则 null
}

// ===== 事件（瞬时效果的唯一通道） =====
export type SimEvent =
  | { type: 'fire'; pos: Vec; angle: number }
  | { type: 'hit'; enemyId: number; pos: Vec; damage: number; crit: boolean }
  | { type: 'kill'; enemyId: number; kind: EnemyKind; pos: Vec }
  | { type: 'gemPickup'; pos: Vec; value: number }
  | { type: 'levelup'; level: number; choices: UpgradeChoice[] }
  | { type: 'hurt'; damage: number; hp: number }
  | { type: 'death'; survivalTime: number; kills: number; level: number };

// ===== 入口 =====
export interface Sim {
  readonly state: GameState;
  step(dt: number, input: InputState): SimEvent[];
  chooseUpgrade(id: UpgradeId): SimEvent[];
}
