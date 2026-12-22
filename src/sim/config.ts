// DESIGN.md 第 7、8 节全部数值，一处定义。要改数值先改 DESIGN.md 再改这里。
import type { EnemyKind } from './types';

// 竞技场 2400×2400，原点在中心，坐标范围 [-1200, 1200]²
export const ARENA_HALF = 1200;

export const PLAYER = {
  radius: 16,
  speed: 220,               // px/s
  maxHp: 100,
  damage: 12,               // 每发
  fireInterval: 0.5,        // 秒（2 发/秒）
  range: 420,               // 只打射程内最近敌人，射程内无敌人不开火
  projectileSpeed: 560,     // px/s
  projectileRadius: 5,
  projectileRangeMul: 1.15, // 弹道最大飞行距离 = 射程 × 1.15
  critDamageMul: 2,         // 暴伤 200%
  invulnTime: 0.25,         // 受伤后无敌秒数
  magnetRadius: 160,
  pickupRadius: 26,
  magnetSpeed: 420,         // px/s，朝玩家直线飞
};

export interface EnemyDef {
  radius: number;
  hp: number;
  speed: number;            // px/s
  damage: number;           // 接触伤害/次
  attackCooldown: number;   // 秒，每个敌人独立计时
  xp: number;               // 掉落宝石经验值
  knockbackResist: number;  // 击退生效比例
}

export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  chaser: { radius: 14, hp: 24, speed: 95, damage: 8, attackCooldown: 0.7, xp: 1, knockbackResist: 1 },
  brute: { radius: 30, hp: 160, speed: 55, damage: 20, attackCooldown: 0.9, xp: 8, knockbackResist: 0.15 },
};

// 敌人随时间变强（t = 已存活秒数），伤害不变
export const SCALING = {
  hpPerMinute: 0.18,        // 血量倍率 = 1 + (t/60) × 0.18
  speedPerMinute: 0.02,     // 移速倍率 = min(1.30, 1 + (t/60) × 0.02)
  speedMulMax: 1.3,
};

export const SPAWN = {
  firstDelay: 1,            // 开局第 1 秒刷第一批
  intervalBase: 1.4,        // 间隔 = max(0.35, 1.4 − t × 0.0055)
  intervalSlope: 0.0055,
  intervalMin: 0.35,
  batchPeriod: 75,          // 每批 = min(5, 1 + floor(t/75))
  batchMax: 5,
  aliveCap: 120,            // 场上存活上限，到顶暂停刷怪、不攒批
  bruteStartTime: 60,       // t < 60 重锤者概率 0
  bruteBaseChance: 0.06,    // 之后 = min(14%, 6% + floor((t−60)/60) × 1%)
  bruteChancePerMinute: 0.01,
  bruteChanceMax: 0.14,
  forcedBruteTime: 75,      // 第 75 秒整强制刷 1 只重锤者，只刷这一次
  ringRadius: 520,          // 以玩家为圆心 520±40 圆环随机角度（距玩家最少 480）
  ringJitter: 40,
  arenaInset: 40,           // 落点距边界 < 40 视为场外，重抽角度
  maxRedraws: 8,            // 最多重抽 8 次，第 8 次结果钳制进场内
};

export const COMBAT = {
  knockbackSpeed: 90,       // px/s，0.15s 内衰减到零（重锤者按 15% 算）
  knockbackTime: 0.15,
  separationSpeed: 60,      // 敌人软分离推力速度 px/s
  flashTime: 0.06,          // 受击白闪 60ms（DESIGN 第 9 节）
  fanAngleDeg: 10,          // 多弹道目标不够时 ±10° 扇形散射
};

export const GEMS = {
  cap: 500,                 // 场上宝石上限；到顶新宝石经验并入随机一颗已有宝石
  bigThreshold: 5,          // value >= 5 为大宝石显示
};

// 强化每层效果（DESIGN 第 8 节）。倍率类相加叠加，armor 乘算。
export const UPGRADE_EFFECTS = {
  damage: 0.2,              // 攻击力 +20%
  fireRate: 0.15,           // 攻速 +15%
  moveSpeed: 0.08,          // 移速 +8%
  maxHp: 25,                // 血量上限 +25 并立即回复 25
  regen: 0.6,               // 每秒回复 +0.6
  magnet: 0.45,             // 磁吸半径 +45%
  crit: 0.1,                // 暴击率 +10%
  armorMul: 0.88,           // 受到伤害 ×0.88 乘算叠加
  armorMulMin: 0.5,         // 总减伤上限 50%
  range: 0.15,              // 射程 +15%
  xpGain: 0.2,              // 经验获取 +20%
  healAmount: 40,           // 星尘补给立即回复 40
};

// 升到下一级所需经验（level = 当前等级，从 1 开始）
export function xpNextFor(level: number): number {
  const n = level - 1;
  return Math.floor(4 + 3 * n + 0.45 * n * n);
}
