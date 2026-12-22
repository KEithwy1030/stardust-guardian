// DESIGN-V2.md 全部数值，一处定义。要改数值先改 DESIGN-V2.md 再改这里。
import type { CharacterId, DifficultyId, EnemyKind, PassiveId, WeaponId } from './types';

export const ARENA = 1200; // 坐标范围 [-1200,1200]²
export const ENEMY_CAP = 300;
export const ENEMY_CAP_LATE = 420; // 9:00 后
export const GEM_CAP = 600;
export const BOSS_TIME = 480; // 8:00

export const PLAYER = {
  hp: 100, speed: 220, radius: 16,
  invuln: 0.15,
  dashSpeed: 520, dashTime: 0.16, dashCooldown: 2.2, dashInvuln: 0.18,
  magnet: 130, pickup: 28,
  critChance: 0.05, critDamage: 2.0,
  lowHpThreshold: 0.3, lowHpDamageMul: 1.3,
};

export function xpNext(level: number): number {
  const n = level - 1;
  return Math.floor(8 + 5 * n + 0.85 * n * n);
}

// 保底存活量曲线（DESIGN-V2 §1.3）
export function minAliveAt(t: number): number {
  if (t <= BOSS_TIME) return Math.min(170, 16 + Math.floor(t / 3.5));
  return Math.min(260, 153 + Math.floor((t - BOSS_TIME) / 4));
}

// 常规刷怪锚点：[秒, 间隔, 每批]，锚点间线性插值
export const SPAWN_ANCHORS: [number, number, number][] = [
  [0, 0.85, 3], [60, 0.70, 5], [120, 0.58, 7], [180, 0.48, 9],
  [240, 0.40, 11], [300, 0.34, 12], [360, 0.29, 13], [420, 0.25, 14],
  [480, 0.22, 15], [540, 0.18, 16],
];
export function spawnRateAt(t: number): { interval: number; batch: number } {
  const a = SPAWN_ANCHORS;
  if (t <= a[0][0]) return { interval: a[0][1], batch: a[0][2] };
  for (let i = 1; i < a.length; i++) {
    if (t <= a[i][0]) {
      const f = (t - a[i - 1][0]) / (a[i][0] - a[i - 1][0]);
      return {
        interval: a[i - 1][1] + (a[i][1] - a[i - 1][1]) * f,
        batch: Math.round(a[i - 1][2] + (a[i][2] - a[i - 1][2]) * f),
      };
    }
  }
  return { interval: 0.18, batch: 16 };
}

// 敌人血量时间倍率（§3.3）
export function hpMulAt(tSec: number): number {
  const t = tSec / 60;
  if (t <= 6) return 1 + 0.22 * t;
  return 2.32 * Math.pow(1.45, t - 6);
}
// 8:00 后接触伤害每 30 秒 +8% 乘算
export function contactMulAt(tSec: number): number {
  if (tSec <= BOSS_TIME) return 1;
  return Math.pow(1.08, Math.floor((tSec - BOSS_TIME) / 30));
}

export interface EnemyDef {
  hp: number; speed: number; speedLate?: number; damage: number;
  radius: number; gem: number; knockResist: number; // 击退抗性 0..1
  mixStart: number; mixCap: number; // 混入秒 / 配比上限
}
export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  chaser:   { hp: 12,  speed: 138, speedLate: 168, damage: 10, radius: 14, gem: 1, knockResist: 0,    mixStart: 0,   mixCap: 1 },
  skitter:  { hp: 8,   speed: 215, damage: 8,  radius: 11, gem: 1, knockResist: 0,    mixStart: 40,  mixCap: 0.22 },
  brute:    { hp: 220, speed: 78,  damage: 22, radius: 30, gem: 6, knockResist: 0.85, mixStart: 60,  mixCap: 0.10 },
  charger:  { hp: 36,  speed: 85,  damage: 16, radius: 15, gem: 2, knockResist: 0,    mixStart: 90,  mixCap: 0.14 },
  splitter: { hp: 48,  speed: 74,  damage: 12, radius: 18, gem: 3, knockResist: 0,    mixStart: 120, mixCap: 0.12 },
  spitter:  { hp: 42,  speed: 92,  damage: 10, radius: 15, gem: 3, knockResist: 0,    mixStart: 165, mixCap: 0.10 },
  aegis:    { hp: 90,  speed: 88,  damage: 14, radius: 17, gem: 4, knockResist: 0.7,  mixStart: 210, mixCap: 0.10 },
  summoner: { hp: 70,  speed: 96,  damage: 10, radius: 16, gem: 5, knockResist: 0,    mixStart: 255, mixCap: 0.07 },
  small:    { hp: 6,   speed: 175, damage: 6,  radius: 9,  gem: 1, knockResist: 0,    mixStart: Infinity, mixCap: 0 },
  boss:     { hp: 62000, speed: 62, damage: 34, radius: 64, gem: 200, knockResist: 1,  mixStart: Infinity, mixCap: 0 },
};

// 精英血量表（§3.2，分钟→血量，插值；不吃时间倍率）
export const ELITE_HP: [number, number][] = [
  [1, 380], [2, 850], [3, 1700], [4, 3000], [5, 4800], [6, 7200], [7, 10500], [8, 14000],
];
export function eliteHpAt(tSec: number): number {
  const m = tSec / 60;
  const a = ELITE_HP;
  if (m <= a[0][0]) return a[0][1];
  for (let i = 1; i < a.length; i++) {
    if (m <= a[i][0]) {
      const f = (m - a[i - 1][0]) / (a[i][0] - a[i - 1][0]);
      return a[i - 1][1] + (a[i][1] - a[i - 1][1]) * f;
    }
  }
  return a[a.length - 1][1] * Math.pow(1.45, m - 8);
}

export interface WeaponDef {
  title: string; desc: string;
  damage: [number, number];       // Lv.1 → Lv.5
  cooldown: [number, number];     // 秒（cannon 为 1/攻速）
  count: [number, number];        // 弹道/刃数/颗数/弹丸数/跳跃数
  range: [number, number];        // 半径/射程/跳距
  pierce?: [number, number];
  eatsCount: boolean;             // 吃分裂棱镜
  evoPassive?: PassiveId;
  evoTitle?: string;
}
export const WEAPONS: Record<WeaponId, WeaponDef> = {
  cannon:  { title: '星尘炮', desc: '朝最近敌人连射星弹，穿透成串', damage: [14, 46], cooldown: [0.4, 1 / 3.4], count: [1, 3], range: [460, 460], pierce: [1, 3], eatsCount: true, evoPassive: 'split', evoTitle: '超新星炮' },
  blades:  { title: '环绕星刃', desc: '星刃绕身旋转，切割贴身怪群', damage: [18, 52], cooldown: [0.32, 0.32], count: [2, 4], range: [95, 130], eatsCount: true, evoPassive: 'spread', evoTitle: '星环圣域' },
  nova:    { title: '新星脉冲', desc: '周期爆发环，推开并伤害一圈', damage: [26, 88], cooldown: [2.0, 1.3], range: [175, 235], count: [1, 1], eatsCount: false, evoPassive: 'haste', evoTitle: '恒星心跳' },
  chain:   { title: '连锁闪电', desc: '打最近敌人并跳跃传导', damage: [30, 96], cooldown: [1.5, 1.0], count: [3, 7], range: [280, 280], eatsCount: false, evoPassive: 'crit', evoTitle: '天罚雷暴' },
  comets:  { title: '追踪彗星', desc: '发射追踪彗星，命中小范围爆炸', damage: [22, 74], cooldown: [0.9, 0.55], count: [1, 3], range: [70, 105], eatsCount: true, evoPassive: 'amp', evoTitle: '彗星风暴' },
  scatter: { title: '霰射星簇', desc: '扇形喷射，近距离糊脸', damage: [9, 30], cooldown: [0.85, 0.55], count: [5, 11], range: [340, 340], eatsCount: true },
  gravity: { title: '引力井', desc: '在怪最密处生成黑洞，吸怪持续伤害', damage: [16, 52], cooldown: [4.5, 3.0], count: [1, 1], range: [150, 215], eatsCount: false, evoPassive: 'field', evoTitle: '事件视界' },
  meteor:  { title: '陨星雨', desc: '陨星砸向怪群，大范围高伤', damage: [70, 230], cooldown: [2.6, 1.7], count: [1, 3], range: [120, 165], eatsCount: false },
};
// 进化形态数值（§2.4）
export const EVOLVED = {
  cannon:  { damage: 70, cooldown: 1 / 3.6, count: 4, pierce: 2, explodeRadius: 90 },
  blades:  { damage: 78, rings: [110, 175], perRing: 4 },
  nova:    { damage: 120, cooldown: 0.9, radius: 260, healPerKills: 50, heal: 4 },
  chain:   { damage: 130, cooldown: 0.9, jumps: 12 },
  comets:  { damage: 110, count: 4, explodeRadius: 120, splitDamage: 45 },
  gravity: { dps: 85, radius: 240 },
};

export interface PassiveDef { title: string; desc: string; max: number; weightMul: number; }
export const PASSIVES: Record<PassiveId, PassiveDef> = {
  amp:    { title: '增幅镜片', desc: '全部伤害 ×1.10', max: 5, weightMul: 1 },
  haste:  { title: '急速星核', desc: '全部冷却 ×0.94', max: 5, weightMul: 1 },
  spread: { title: '扩散透镜', desc: '全部范围 ×1.12', max: 5, weightMul: 1 },
  split:  { title: '分裂棱镜', desc: '吃数量武器 +1 弹道/个数', max: 3, weightMul: 0.45 },
  crit:   { title: '致命星辉', desc: '暴击率 +6%，暴伤 +20%', max: 5, weightMul: 0.7 },
  field:  { title: '引力场', desc: '磁吸半径 ×1.35，宝石经验 +5%', max: 5, weightMul: 1 },
};

export const INITIAL_WEAPONS: WeaponId[] = ['cannon', 'blades', 'nova', 'chain'];
export const INITIAL_PASSIVES: PassiveId[] = ['amp', 'haste', 'spread', 'field'];
export const WEAPON_SLOTS = 4;
export const PASSIVE_SLOTS = 4;

export interface CharacterDef {
  title: string; startWeapon: WeaponId; hp: number; speed: number;
}
export const CHARACTERS: Record<CharacterId, CharacterDef> = {
  guardian:      { title: '守卫', startWeapon: 'cannon', hp: 100, speed: 220 },
  cometHunter:   { title: '彗星猎手', startWeapon: 'comets', hp: 82, speed: 248 },
  gravityPriest: { title: '引力祭司', startWeapon: 'gravity', hp: 92, speed: 212 },
  berserker:     { title: '残星狂徒', startWeapon: 'scatter', hp: 135, speed: 205 },
};

export interface DifficultyDef {
  spawnMul: number; hpMul: number; eliteInterval: number;
  bossHpMul: number; stardustMul: number;
}
export const DIFFICULTIES: Record<DifficultyId, DifficultyDef> = {
  standard: { spawnMul: 1.0, hpMul: 1.0, eliteInterval: 60, bossHpMul: 1.0, stardustMul: 1.0 },
  surge:    { spawnMul: 1.35, hpMul: 1.25, eliteInterval: 50, bossHpMul: 1.35, stardustMul: 1.6 },
  eclipse:  { spawnMul: 1.7, hpMul: 1.6, eliteInterval: 45, bossHpMul: 1.8, stardustMul: 2.5 },
};

// 大场面排期（§1.4）：[秒, 类型, 参数]
export type BigEventKind = 'tide' | 'vacuumOrTide' | 'ring';
export const BIG_EVENTS: [number, BigEventKind, number][] = [
  [45, 'tide', 1], [90, 'vacuumOrTide', 1], [135, 'ring', 40],
  [195, 'tide', 2], [270, 'tide', 2], [315, 'ring', 60],
  [375, 'tide', 4], [435, 'ring', 80],
];

export function lerp(a: number, b: number, f: number): number { return a + (b - a) * f; }
// 武器数值按等级插值（Lv.1..5）
export function weaponStat(pair: [number, number], level: number): number {
  return lerp(pair[0], pair[1], (Math.min(5, Math.max(1, level)) - 1) / 4);
}
