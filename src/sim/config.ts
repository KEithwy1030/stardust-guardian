// DESIGN-V2.md 全部数值，一处定义。要改数值先改 DESIGN-V2.md 再改这里。
import type { CharacterId, DifficultyId, EnemyKind, PassiveId, WeaponId } from './types';

export const ARENA = 1200; // 坐标范围 [-1200,1200]²
export const ENEMY_CAP = 300;
export const ENEMY_CAP_LATE = 420; // 9:00 后
export const GEM_CAP = 600;
export const BOSS_TIME = 480; // 8:00

export const PLAYER = {
  hp: 100, speed: 220, radius: 16,
  invuln: 0.2,
  dashSpeed: 520, dashTime: 0.16, dashCooldown: 2.2, dashInvuln: 0.18,
  magnet: 120, pickup: 28,
  critChance: 0.05, critDamage: 2.4,
  lowHpThreshold: 0.3, lowHpDamageMul: 1.3,
};

export function xpNext(level: number): number {
  const n = level - 1;
  return Math.floor(8 + 5 * n + 0.85 * n * n);
}

// 保底存活量曲线（调优轮：密度下调，压力靠怪速/伤害/坦度而非数量淹没）
export function minAliveAt(t: number): number {
  // 0–180 秒缓坡（QA 复打：60 秒死亡墙），之后接回原曲线
  if (t <= 180) return 16 + Math.floor(t / 4.4);
  if (t <= BOSS_TIME) return Math.min(125, 56 + Math.floor((t - 180) / 4.3));
  return Math.min(180, 140 + Math.floor((t - BOSS_TIME) / 6));
}

// 常规刷怪供给速率锚点：[秒, 只/秒]，锚点间线性插值（调优轮）。
// 供给即击杀上限：一局总供给约 6500 只，击杀目标 4000–7000。
export const SPAWN_ANCHORS: [number, number][] = [
  [0, 4.2], [60, 6.0], [120, 6.6], [180, 7.4], [240, 10.4],
  [300, 12.4], [360, 13.6], [420, 13.8], [480, 15], [540, 16.5],
];
export function spawnRateAt(t: number): number {
  const a = SPAWN_ANCHORS;
  if (t <= a[0][0]) return a[0][1];
  for (let i = 1; i < a.length; i++) {
    if (t <= a[i][0]) {
      const f = (t - a[i - 1][0]) / (a[i][0] - a[i - 1][0]);
      return a[i - 1][1] + (a[i][1] - a[i - 1][1]) * f;
    }
  }
  return a[a.length - 1][1];
}

// 敌人血量时间倍率（§3.3）
export function hpMulAt(tSec: number): number {
  const t = tSec / 60;
  if (t <= 3) return 1 + 0.55 * t;
  if (t <= 8) return 2.65 + 0.42 * (t - 3);
  return 4.75 * Math.pow(1.45, t - 8);
}
// 接触伤害随时间上涨（调优轮）：8:00 时 ×1.4，之后每 30 秒再 +8% 乘算
export function contactMulAt(tSec: number): number {
  // 开局接触伤害缓坡：0 秒 ×0.55 → 90 秒 ×1.0 平滑爬升，不许平坦后陡崖
  const ramp = tSec < 150 ? 0.55 + 0.45 * (tSec / 150) : 1;
  let m = ramp * (1 + 0.03 * Math.min(tSec / 60, 8));
  if (tSec > BOSS_TIME) m *= Math.pow(1.08, Math.floor((tSec - BOSS_TIME) / 30));
  return m;
}

export interface EnemyDef {
  hp: number; speed: number; speedLate?: number; damage: number;
  radius: number; gem: number; knockResist: number; // 击退抗性 0..1
  mixStart: number; mixCap: number; // 混入秒 / 配比上限
}
export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  chaser:   { hp: 13,  speed: 178, speedLate: 200, damage: 14, radius: 14, gem: 1, knockResist: 0,    mixStart: 0,   mixCap: 1 },
  skitter:  { hp: 10,  speed: 232, damage: 11, radius: 11, gem: 1, knockResist: 0,    mixStart: 30,  mixCap: 0.16 },
  brute:    { hp: 420, speed: 96,  damage: 28, radius: 30, gem: 4, knockResist: 0.85, mixStart: 75,  mixCap: 0.09 },
  charger:  { hp: 55,  speed: 104, damage: 17, radius: 15, gem: 2, knockResist: 0,    mixStart: 75,  mixCap: 0.13 },
  splitter: { hp: 70,  speed: 92,  damage: 15, radius: 18, gem: 3, knockResist: 0,    mixStart: 135, mixCap: 0.09 },
  spitter:  { hp: 62,  speed: 110, damage: 13, radius: 15, gem: 3, knockResist: 0,    mixStart: 135, mixCap: 0.09 },
  aegis:    { hp: 150, speed: 106, damage: 18, radius: 17, gem: 3, knockResist: 0.7,  mixStart: 210, mixCap: 0.09 },
  summoner: { hp: 115, speed: 112, damage: 13, radius: 16, gem: 3, knockResist: 0,    mixStart: 255, mixCap: 0.05 },
  small:    { hp: 8,   speed: 208, damage: 8,  radius: 9,  gem: 1, knockResist: 0,    mixStart: Infinity, mixCap: 0 },
  boss:     { hp: 112000, speed: 66, damage: 30, radius: 64, gem: 200, knockResist: 1,  mixStart: Infinity, mixCap: 0 },
};

// 精英血量表（§3.2，分钟→血量，插值；不吃时间倍率）
export const ELITE_HP: [number, number][] = [
  [1, 380], [2, 760], [3, 1450], [4, 2900], [5, 4500], [6, 6600], [7, 9000], [8, 11800],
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
  cannon:  { title: '星尘炮', desc: '朝最近敌人连射星弹，穿透成串', damage: [18, 88], cooldown: [0.5, 1 / 2.6], count: [1, 2], range: [350, 350], pierce: [1, 3], eatsCount: true, evoPassive: 'split', evoTitle: '超新星炮' },
  blades:  { title: '环绕星刃', desc: '星刃绕身旋转，切割贴身怪群', damage: [22, 98], cooldown: [0.32, 0.32], count: [2, 3], range: [95, 130], eatsCount: true, evoPassive: 'spread', evoTitle: '星环圣域' },
  nova:    { title: '新星脉冲', desc: '周期爆发环，推开并伤害一圈', damage: [28, 165], cooldown: [2.4, 1.6], range: [175, 235], count: [1, 1], eatsCount: false, evoPassive: 'haste', evoTitle: '恒星心跳' },
  chain:   { title: '连锁闪电', desc: '打最近敌人并跳跃传导', damage: [32, 180], cooldown: [1.9, 1.3], count: [3, 6], range: [280, 280], eatsCount: false, evoPassive: 'crit', evoTitle: '天罚雷暴' },
  comets:  { title: '追踪彗星', desc: '发射追踪彗星，命中小范围爆炸', damage: [24, 140], cooldown: [1.2, 0.75], count: [1, 2], range: [70, 105], eatsCount: true, evoPassive: 'amp', evoTitle: '彗星风暴' },
  scatter: { title: '霰射星簇', desc: '扇形喷射，近距离糊脸', damage: [10, 50], cooldown: [1.1, 0.75], count: [5, 9], range: [340, 340], eatsCount: true },
  gravity: { title: '引力井', desc: '在怪最密处生成黑洞，吸怪持续伤害', damage: [18, 95], cooldown: [5.2, 3.6], count: [1, 1], range: [150, 215], eatsCount: false, evoPassive: 'field', evoTitle: '事件视界' },
  meteor:  { title: '陨星雨', desc: '陨星砸向怪群，大范围高伤', damage: [80, 440], cooldown: [3.6, 2.4], count: [1, 2], range: [120, 165], eatsCount: false },
};
// 进化形态数值（§2.4）
export const EVOLVED = {
  cannon:  { damage: 150, cooldown: 1 / 2.9, count: 3, pierce: 2, explodeRadius: 85 },
  blades:  { damage: 150, rings: [110, 175], perRing: 3 },
  nova:    { damage: 230, cooldown: 1.15, radius: 255, healPerKills: 80, heal: 3 },
  chain:   { damage: 250, cooldown: 1.15, jumps: 9 },
  comets:  { damage: 210, count: 3, explodeRadius: 115, splitDamage: 70 },
  gravity: { dps: 160, radius: 235 },
};

export interface PassiveDef { title: string; desc: string; max: number; weightMul: number; }
export const PASSIVES: Record<PassiveId, PassiveDef> = {
  amp:    { title: '增幅镜片', desc: '全部伤害 ×1.14', max: 5, weightMul: 1 },
  haste:  { title: '急速星核', desc: '全部冷却 ×0.93', max: 5, weightMul: 1 },
  spread: { title: '扩散透镜', desc: '全部范围 ×1.12', max: 5, weightMul: 1 },
  split:  { title: '分裂棱镜', desc: '吃数量武器 +1 弹道/个数', max: 2, weightMul: 0.45 },
  crit:   { title: '致命星辉', desc: '暴击率 +7%，暴伤 +35%', max: 5, weightMul: 0.7 },
  field:  { title: '引力场', desc: '磁吸半径 ×1.30，宝石经验 +4%', max: 5, weightMul: 1 },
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
  [45, 'tide', 1], [90, 'vacuumOrTide', 1], [135, 'ring', 16],
  [195, 'tide', 2], [270, 'tide', 2], [315, 'ring', 38],
  [375, 'tide', 4], [435, 'ring', 50],
];

export function lerp(a: number, b: number, f: number): number { return a + (b - a) * f; }
// 武器数值按等级插值（Lv.1..5）
export function weaponStat(pair: [number, number], level: number): number {
  return lerp(pair[0], pair[1], (Math.min(5, Math.max(1, level)) - 1) / 4);
}
