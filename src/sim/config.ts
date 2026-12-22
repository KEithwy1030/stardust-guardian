// DESIGN.md 第 7、8 节全部数值，一处定义。要改数值先改 DESIGN.md 再改这里。
// 2026-12-22 好玩版大改数值。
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
  baseCritChance: 0.05,     // 基础暴击率 5%
  critDamageMul: 2,         // 暴伤 200%
  invulnTime: 0.15,         // 受伤后无敌秒数
  magnetRadius: 160,
  pickupRadius: 26,
  magnetSpeed: 420,         // px/s，朝玩家直线飞
  lowHpThreshold: 0.3,      // 血量低于 30% 时伤害 +30%
  lowHpDamageMul: 1.3,
};

export const DASH = {
  speed: 520,               // px/s
  duration: 0.16,           // 秒
  cooldown: 2.2,            // 秒
  invulnTime: 0.18,         // 冲刺中无敌秒数（从按下算）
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
  chaser:   { radius: 14, hp: 24,  speed: 122, damage: 10, attackCooldown: 0.7, xp: 1, knockbackResist: 1 },
  brute:    { radius: 30, hp: 160, speed: 75,  damage: 20, attackCooldown: 0.9, xp: 8, knockbackResist: 0.15 },
  charger:  { radius: 15, hp: 30,  speed: 80,  damage: 16, attackCooldown: 0.8, xp: 3, knockbackResist: 0.6 },
  splitter: { radius: 18, hp: 40,  speed: 70,  damage: 10, attackCooldown: 0.8, xp: 4, knockbackResist: 0.7 },
  small:    { radius: 9,  hp: 8,   speed: 160, damage: 6,  attackCooldown: 0.6, xp: 1, knockbackResist: 1 },
};

// charger 冲锋行为
export const CHARGER = {
  triggerRange: 320,        // 距玩家 320px 内开始蓄力
  windupTime: 0.6,          // 蓄力秒数（停顿）
  dashSpeed: 380,           // px/s
  dashDuration: 0.55,       // 秒
  cooldown: 2.2,            // 冲刺后冷却秒数（期间常速追）
};

// splitter 死亡分裂
export const SPLITTER = {
  count: 3,                 // 分裂出 3 只 small
  spreadRadius: 26,         // 小怪出生散布半径
};

// 精英重锤者
export const ELITE = {
  period: 60,               // 60 秒起每 60 秒刷 1 只
  hpMul: 6,
  radiusMul: 1.6,
  damage: 26,
  xp: 24,
  knockbackResist: 0.05,
  chestHeal: 30,            // 开宝箱回血
  chestPickupRadius: 40,    // 玩家碰到宝箱的判定半径（中心距）
};

// 敌人随时间变强（t = 已存活秒数），伤害不变
// 追击者移速单独曲线：前期 122，30 秒内与旧线性曲线一致（开局难度不动），
// 30–120 秒中段陡一点（幂曲线），120 秒封顶 150
//（不吃下面的通用移速倍率）
export const CHASER_SPEED = { base: 122, max: 150, rampTime: 120, kinkTime: 30, kinkExponent: 0.35 };

export const SCALING = {
  hpPerMinute: 0.18,        // 血量倍率 = 1 + (t/60) × 0.18
  speedPerMinute: 0.02,     // 移速倍率 = min(1.30, 1 + (t/60) × 0.02)
  speedMulMax: 1.3,
};

export const SPAWN = {
  openingCount: 8,          // 开局预置 8 只 chaser
  openingRingMin: 380,      // 预置环带 380–500px
  openingRingMax: 500,
  intervalBase: 0.95,       // 间隔分段：t<45 为 0.95 − t × 0.004（开局不动）；
  intervalSlope: 0.004,     // t>=45 斜率加大到 0.008 加速收紧，约 104 秒触底 0.30
  intervalKinkTime: 45,
  intervalSlopeMid: 0.008,
  intervalMin: 0.30,
  batchBase: 2,             // 每批 = min(5, 2 + floor(t/50))，50 秒起 3 只、100 秒起 4 只、150 秒起 5 只
  batchPeriod: 50,
  batchMax: 5,
  aliveCap: 120,            // 常规刷怪存活上限（星潮/怪潮/精英可越过，硬顶 160）
  hardCap: 160,
  bruteStartTime: 60,       // t < 60 重锤者概率 0
  bruteBaseChance: 0.06,    // 之后 = min(14%, 6% + floor((t−60)/60) × 1%)
  bruteChancePerMinute: 0.01,
  bruteChanceMax: 0.14,
  forcedBruteTime: 75,      // 第 75 秒整强制刷 1 只重锤者，只刷这一次
  chargerStartTime: 45,     // 45 秒后 charger 混入
  chargerBaseChance: 0.08,  // = min(18%, 8% + floor((t−45)/60) × 2%)
  chargerChancePerMinute: 0.02,
  chargerChanceMax: 0.18,
  splitterStartTime: 90,    // 90 秒后 splitter 混入
  splitterBaseChance: 0.07, // = min(15%, 7% + floor((t−90)/60) × 2%)
  splitterChancePerMinute: 0.02,
  splitterChanceMax: 0.15,
  ringRadius: 520,          // 以玩家为圆心 520±40 圆环随机角度（距玩家最少 480）
  ringJitter: 40,
  arenaInset: 40,           // 落点距边界 < 40 视为场外，重抽角度
  maxRedraws: 8,            // 最多重抽 8 次，第 8 次结果钳制进场内
};

// 星潮：每 45 秒一次，先预警 1.5 秒，再 12 只从一侧成排压入
export const TIDE = {
  period: 45,
  warningTime: 1.5,
  count: 12,
  distance: 560,            // 排线距玩家距离
  spacing: 56,              // 排内间距
  chargerCount: 2,          // t>=90 时排中含 2 只 charger（其余 chaser）
  chargerFromTime: 90,
};

// 150 秒怪潮：40 只环形刷出
export const SWARM = {
  time: 150,
  count: 40,
  ringMin: 480,
  ringMax: 560,
};

export const COMBAT = {
  knockbackSpeed: 90,       // px/s，0.15s 内衰减到零（按抗性比例）
  knockbackTime: 0.15,
  separationSpeed: 100,     // 敌人分离推力上限 px/s（合成速度不超过自身追击速度）
  flashTime: 0.06,          // 受击白闪 60ms（DESIGN 第 9 节）
  fanAngleDeg: 10,          // 多弹道目标不够时 ±10° 扇形散射
};

export const GEMS = {
  cap: 500,                 // 场上宝石上限；到顶新宝石经验并入随机一颗已有宝石
  bigThreshold: 5,          // value >= 5 时为大宝石显示
};

// 连杀
export const COMBO = {
  window: 5,                // 5 秒内连续击杀不断则累计
  xpBonusAt: 10,            // combo>=10 时捡宝石经验 +50%
  xpBonusMul: 1.5,
  milestones: [10, 25, 50], // combo 到这些值发 comboMilestone 事件
};

// 武器（Lv.3 / Lv.6 三选一）。伤害吃 damageMul、暴击、残血加成。
export const WEAPONS = {
  blades: {
    count: 2,               // 2 把绕身
    radius: 90,             // 环绕半径
    evolvedCount: 4,        // 进化：4 把双圈
    evolvedOuterRadius: 150,
    angularSpeed: 3.2,      // rad/s
    damage: 18,             // 每把接触伤害
    hitCooldown: 0.35,      // 每把对同一敌人结算间隔
    hitRadius: 24,          // 刃的判定半径
  },
  nova: {
    period: 2,              // 每 2 秒爆发
    radius: 170,
    damage: 26,
    knockbackSpeed: 220,    // 普通脉冲击退
    evolvedRadius: 200,     // 进化：半径加大 + 强击退清屏
    evolvedKnockbackSpeed: 560,
    knockbackTime: 0.3,
  },
  chain: {
    period: 1.6,            // 每 1.6 秒释放
    range: 420,             // 首目标射程
    jumpRange: 260,         // 跳跃搜寻半径
    jumps: 3,               // 首目标之外再跳 3 个
    damage: 30,
    decay: 0.7,             // 每跳伤害 ×0.7（衰减 30%）
  },
};

// 复活
export const REVIVE = {
  hpFraction: 0.5,          // 回 50% 血
  knockbackSpeed: 640,      // 清屏击退速度（按抗性比例）
  knockbackTime: 0.35,
  invulnTime: 1.5,          // 复活后无敌秒数
};

// 死亡慢动作：dying 阶段 0.9 秒、世界 0.2 倍速，之后 dead 冻结
export const DYING = {
  duration: 0.9,
  timeScale: 0.2,
};

// 里程碑 id 清单
export const MILESTONES = {
  survive: [60, 120, 180, 240],   // id: survive60 等
  kills: [50, 100, 200],          // id: kills50 等
  level: [5, 8, 10],              // id: level5 等
};

// 强化每层效果（DESIGN 第 8 节）。倍率类相加叠加，armor 乘算。
// 射程（range）与经验亲和（xpGain）已删除。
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
  healAmount: 40,           // 星尘补给立即回复 40
};

// 星尘：单局 = min(140, floor(击杀/2 + 存活秒/2))，长局封顶防局外成长贬值
export const STARDUST_CAP = 140;

// 升到下一级所需经验（level = 当前等级，从 1 开始）
export function xpNextFor(level: number): number {
  const n = level - 1;
  return Math.floor(4 + 3 * n + 0.45 * n * n);
}
