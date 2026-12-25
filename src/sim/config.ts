// DESIGN-V2.md 全部数值，一处定义。要改数值先改 DESIGN-V2.md 再改这里。
import type { CharacterId, DifficultyId, EnemyKind, PassiveId, WeaponId } from './types';

export const ARENA = 1200; // 坐标范围 [-1200,1200]²
export const ENEMY_CAP = 380; // 密度轮：保底 5 分钟 ~124 只 + 星潮/环形叠加，cap 只防失控不卡密度
export const ENEMY_CAP_LATE = 500; // 9:00 后
export const GEM_CAP = 600;
export const BOSS_TIME = 480; // 8:00

export const PLAYER = {
  hp: 100, speed: 220, radius: 16,
  invuln: 0.2,
  dashSpeed: 520, dashTime: 0.16, dashCooldown: 2.2, dashInvuln: 0.18,
  magnet: 150, pickup: 28, // 构筑平衡轮 120→150：基础磁吸抬高，域系磁吸只赢时序不垄断经验
  critChance: 0.05, critDamage: 2.4,
  lowHpThreshold: 0.3, lowHpDamageMul: 1.3,
};

// 刷怪环（px，距玩家）：常规环推到画面边缘外侧，不在屏内冒出；
// 前期不空屏靠移动前方偏向 + 远怪追赶加速把怪送进战斗，不靠贴脸刷。
export const SPAWN_RING = {
  normal: [315, 400] as [number, number],
  elite: [460, 540] as [number, number],
  tide: [315, 400] as [number, number],
  ring: [395, 475] as [number, number],
};
// 远怪加速追赶：start 外渐进加速，full 处达 maxBonus（离玩家越远加成越高）。
export const CATCHUP = { start: 380, full: 860, maxBonus: 1.15 }; // 本轮 460/960/0.85→380/860/1.15：远怪更快压上、风筝空间压缩（不喂经验的压力）
// 宝石磁吸：边缘 edgeSpeed → 贴身 nearSpeed，越近越快（curve 越大对比越强）；
// 磁吸半径随玩家等级微涨（每级 +1.2%，上限 +35%）。
export const GEM_MAGNET = {
  edgeSpeed: 300, nearSpeed: 1300, curve: 1.7, vacuumSpeed: 1150,
  levelRadiusPerLevel: 0.012, levelRadiusCap: 0.35,
};

export function xpNext(level: number): number {
  const n = level - 1;
  return Math.floor(8 + 5.5 * n + 1.25 * n * n); // 构筑平衡轮：后期升级曲线陡化——旧曲线全员 Lv.55 堆满全部被动，随机选卡与专精无区别（novice 胜率 93.8%）；经验变稀缺后选卡取舍才决定生死
}

// 保底存活量曲线。0–180 秒缓坡不动（QA 复打：60 秒死亡墙；新手中位死于
// ~160 秒，前期不加压）。180 秒后陡升：旧曲线 5–7 分钟保底 83–111 只，
// 但认真打法击杀 18–21 只/秒、供给只有 12–14 只/秒，实际存活只有 28–41 只，
// 保底是空头支票、屏上近身（≤420px）只剩 9–18 只（2026-12-24 三打法实测）。
export function minAliveAt(t: number): number {
  if (t <= 180) return 16 + Math.floor(t / 4.4);
  // 密度轮（2026-12-24 路 B）：3 分钟后保底再抬一档——旧保底 5 分钟 91 只
  // 供给跟不上击杀、实测存活仅 ~44/屏上 ~24，与头部数百差量级。
  // 新保底 5 分钟 124 / 7 分钟 179，靠供给锚点同步上调兑现（见 SPAWN_ANCHORS）。
  // 5 分钟密度平衡轮（2026-12-25 路 B）：前期密度前移后玩家成型更快，
  // 5 分钟屏上 69.2→60.0（存活 99 vs 保底 124，供给兑现不了保底）。
  // 保底再抬：5 分钟 153 / 7 分钟 228 / 上限 260，供给锚点同步上调
  // （含 180 秒锚点补 3 分钟屏上；150 秒前锚点不动，novice 到 150 秒不受影响）。
  // 同轮路 A 构筑变强（serious 胜率 45→80%、7 分钟屏上 46→37），
  // 后期供给涨幅须同时把胜率压回 40–55% 带内，靠低血成群怪数量不靠坦度。
  // 密度量级轮（2026-12-25 路 B）：屏上 5/7 分钟 78/65 仍差量级，根因供给
  // 远低于击杀速率（serious 均杀 ~140 只/秒、供给锚点仅 86–150），存活常年
  // 低于保底、保底是空头支票。保底再抬：5 分钟 189 / 7 分钟 296 / 上限 320，
  // 供给锚点 240 秒后近翻倍兑现，新增全是低血成群怪、单只坦度不涨；
  // 240 秒前锚点/保底不动，novice 到 150 秒与开局安全不受影响。
  if (t <= BOSS_TIME) return Math.min(320, 82 + Math.floor((t - 180) / 1.12));
  return Math.min(340, 320 + Math.floor((t - BOSS_TIME) / 8));
}

// 常规刷怪供给速率锚点：[秒, 只/秒]，锚点间线性插值。
// 后期供给必须跟上玩家乘法成长后的击杀速率（5–7 分钟实测 18–21 只/秒），
// 否则怪潮一清屏就长时间空屏；新增供给以低血成群怪为主（见 sim 成群刷怪），
// 密度涨、单只坦度不涨，爽感来自成片倒下而不是打不动。
// 前 3 分钟密度轮（2026-12-24 路 A）：旧锚点 60–180 秒只有 6–8 只/秒，
// serious 击杀速率≈供给、存活被压在 ~10 只、3 分钟屏上仅 10.2（实测），
// 保底 56 只是空头支票。供给锚点整体前移（180 秒 8→32 只/秒），新增
// 供给以低血成群怪为主（见 EARLY_DENSITY / pickPackKind），单只坦度不涨；
// 击杀量涨带来的经验膨胀由宝石折扣前移抵消（sim killEnemy），
// 前 3 局新手靠减压加深（FIRST_RUN）+ 小怪接触打折扛住密度。
// 180 秒后供给回落再爬（210 秒 28 / 240 秒 30）：210 秒起小怪坦度渐涨
// （fodderHpLate）本身抬存活，供给不回落 serious 胜率被压到 13–23%
// （实测），回落后 52%、5 分钟屏上仍 ~67。
// 5 分钟密度平衡轮（2026-12-25 路 B）：锚点再上调（180 秒 32→37 补
// 3 分钟屏上，300 秒 68→86、420/480 秒 68→150 兑现新保底
// 并压 serious 胜率回带内）；新增供给仍以低血成群怪为主
// （pickPackKind 不变），单只坦度不涨，宝石折扣不变防经验喂爆。
export const SPAWN_ANCHORS: [number, number][] = [
  [0, 4.2], [45, 5.8], [60, 9.5], [90, 13.5], [120, 18.0], [150, 24.0],
  [180, 37.0], [210, 34.0], [240, 55.0], [270, 120.0],
  [300, 210.0], [360, 330.0], [420, 420.0], [480, 420.0], [540, 420.0],
];

// 前期密度（60 秒起）：常规供给改成群进场（低血怪群成片压上、成片被清），
// 不再均匀细雨单只冒出；小怪接触伤害打折——密度涨 3–4 倍，压力来自
// 包围与走位空间被压缩，单次咬人不跟着涨，否则新手 120–150 秒直接崩。
export const EARLY_DENSITY = {
  packFromSec: 60,
  packSize: 10,
  fodderDmgMul: 0.6, // 45–240 秒小怪（chaser/skitter/small）接触伤害倍率，240 秒后接 LATE_DENSITY.fodderDmgLate
};

// 后期密度（240 秒后生效，前期手感与首局墙不动）：
// - deficitSurge：存活远低于保底时供给最高再 ×(1+此值)，清屏后 3–4 秒回填，
//   不让冲击波/大招清完屏留一段空跑。
// - packSize：常规刷怪成群同方向刷出（怪群成片进场、成片被 AoE 删除），
//   代替均匀细雨式单只冒出。
// - fodderHpLate：240 秒后小怪（chaser/skitter/small）血量渐涨至 480 秒 ×2.6。
//   实测（2026-12-24 三打法）只涨供给不够：击杀 30–41 只/秒、怪在射程边缘
//   一碰就碎，存活均值只有保底的 1/3、近身怪个位数，屏上还是空的。
//   小怪站得住 1–2 秒，怪群才成形、清屏爆发才有东西可清；坦克/精英/Boss 不吃此项。
// - 小怪后期速度（ENEMIES.speedLate）：chaser 238 / skitter 262 / small 242，
//   逼近或超过玩家基础移速 220——旧版 200 追不上风筝走位，后期受压为零。
// - bossAddRateMul / bossMinAlive：Boss 战不再是空竞技场单挑，
//   小怪持续进场给清屏爆发与走位压力，但保底压低防淹没 Boss 本体。
export const LATE_DENSITY = {
  fromSec: 210,
  deficitSurge: 2.6, // 5 分钟密度平衡轮 1.6→2.6：清屏后回填更快，保底兑现率优先
  packSize: 36, // 密度量级轮 26→36：群更大、屏上成片感更强，单只坦度不动
  bossAddRateMul: 0.7, // Boss 小怪速率倍率：本轮构筑变强、胜率压不回带内，0.35→0.55 补 Boss 段压力
  bossMinAlive: 140, // Boss 战保底：旧实测 130 成主死因（旧构筑）；本轮 70→120，低血成群怪为主
  fodderHpLate: 5.0,
  fodderDmgLate: 0.30, // 整合验收小回调 0.24→0.30：密度轮砍太狠，novice 随机选卡胜率 77.5%（serious 40%），贴身吃怪群不疼；只回调此项，供给/保底/密度不动 // 密度量级轮 0.45→0.24：数量近翻倍、单只咬人再变轻，压力来自包围不来自秒杀
};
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

// 敌人血量时间倍率（§3.3）。3 分钟后斜率 0.42→0.48：前期错峰/磁吸/前方刷怪
// 把认真机器人胜率抬过 65% 上限，压力补在中后期、不回填 60–90 秒墙。
export function hpMulAt(tSec: number): number {
  const t = tSec / 60;
  if (t <= 3) return 1 + 0.55 * t;
  if (t <= 8) return 2.65 + 0.48 * (t - 3);
  return 5.05 * Math.pow(1.45, t - 8);
}
// 接触伤害随时间上涨（调优轮）：8:00 时 ×1.4，之后每 30 秒再 +8% 乘算
export function contactMulAt(tSec: number): number {
  // 开局接触伤害缓坡：0 秒 ×0.55 → 90 秒 ×1.0 平滑爬升，不许平坦后陡崖
  const ramp = tSec < 150 ? 0.55 + 0.45 * (tSec / 150) : 1;
  // 中后期斜率 0.03→0.09/min：补前期错峰让出的压力（认真机器人胜率回 40–65%）
  // 构筑平衡轮（2026-12-25）：240 秒后接触伤害缓涨（8:00 ×1.20）——随机选卡
  // 胜率 87.5% 说明中后期压力不足以惩罚无构筑打法；150 秒前不动，首局留存不打崩，
  // 专精构筑靠质变清群/机动对冲，乱选靠血量硬扛不过去。
  let m = ramp * (tSec > 240 ? 1 + 0.08 * ((tSec - 240) / 60) : 1);
  if (tSec > BOSS_TIME) m *= Math.pow(1.08, Math.floor((tSec - BOSS_TIME) / 30));
  return m;
}

export interface EnemyDef {
  hp: number; speed: number; speedLate?: number; damage: number;
  radius: number; gem: number; knockResist: number; // 击退抗性 0..1
  mixStart: number; mixCap: number; // 混入秒 / 配比上限
}
export const ENEMIES: Record<EnemyKind, EnemyDef> = {
  chaser:   { hp: 13,  speed: 178, speedLate: 214, damage: 14, radius: 14, gem: 1, knockResist: 0,    mixStart: 0,   mixCap: 1 },
  skitter:  { hp: 10,  speed: 232, speedLate: 238, damage: 11, radius: 11, gem: 1, knockResist: 0,    mixStart: 30,  mixCap: 0.16 },
  // 新怪种错峰（治 60–90 秒血崩墙）：精英 60 → 冲锋 85 → 重锤 100（强制展示 115）
  // → 环形 135 → 精英二 150 → 分裂 155 → 喷吐 170，不许同秒叠 debut。
  brute:    { hp: 420, speed: 96,  damage: 28, radius: 30, gem: 4, knockResist: 0.85, mixStart: 100, mixCap: 0.09 },
  charger:  { hp: 55,  speed: 104, damage: 17, radius: 15, gem: 2, knockResist: 0,    mixStart: 85,  mixCap: 0.13 },
  splitter: { hp: 70,  speed: 92,  damage: 15, radius: 18, gem: 3, knockResist: 0,    mixStart: 155, mixCap: 0.09 },
  spitter:  { hp: 62,  speed: 110, damage: 13, radius: 15, gem: 3, knockResist: 0,    mixStart: 170, mixCap: 0.09 },
  aegis:    { hp: 150, speed: 106, damage: 18, radius: 17, gem: 3, knockResist: 0.7,  mixStart: 225, mixCap: 0.09 },
  summoner: { hp: 115, speed: 112, damage: 13, radius: 16, gem: 3, knockResist: 0,    mixStart: 270, mixCap: 0.05 },
  small:    { hp: 8,   speed: 208, speedLate: 218, damage: 8,  radius: 9,  gem: 1, knockResist: 0,    mixStart: Infinity, mixCap: 0 },
  boss:     { hp: 152000, speed: 72, damage: 30, radius: 64, gem: 200, knockResist: 1,  mixStart: Infinity, mixCap: 0 },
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
// 机制差分轮（2026-12-25 路A）：进化是「选对路线」的兑现点——武器满级+配对
// 被动是随机选卡最难凑齐的一步，进化数值整体上调，让凑齐配方与乱堆拉开差距。
export const EVOLVED = {
  cannon:  { damage: 168, cooldown: 1 / 2.9, count: 3, pierce: 2, explodeRadius: 85 },
  blades:  { damage: 172, rings: [110, 175], perRing: 3 },
  nova:    { damage: 258, cooldown: 1.08, radius: 255, healPerKills: 80, heal: 3 },
  chain:   { damage: 278, cooldown: 1.15, jumps: 9 },
  comets:  { damage: 232, count: 3, explodeRadius: 115, splitDamage: 70 },
  gravity: { dps: 182, radius: 235 },
};

// 被动/填充/跳过/护盾数值单数据源：sim 消费、catalog 与 i18n 文案同引此处，禁止各写一份。
// 构筑深度轮（2026-12-25 路A）：基础百分比下调，价值移到三系质变/共鸣/过载取舍——
// 盲堆单件百分比不再是最优解，怎么配比才是决策。
export const PASSIVE_EFFECTS = {
  // 构筑平衡轮：域系磁吸 ×1.30^5=3.71+经验+20% 是经验雪球垄断源，磁吸降到
  // ×1.18/层且取消经验加成（宝石超时回流见 sim updateGems，磁吸只赢时序不赢总量）；
  // 扩散 ×1.10→1.07；速系急速 ×0.955→0.94 并附带移速（sim refreshMulCache）。
  ampMul: 1.14, hasteMul: 0.95, spreadMul: 1.10, // 机制差分轮扩散 1.09→1.10、磁吸 1.24→1.28：贴身走位不吃范围/磁吸，风筝与域专精靠这两项（试削弱 serious/域/混全崩、novice 不受影响）
  critChance: 0.07, critDamage: 0.35, fieldMagnetMul: 1.28, fieldXp: 0,
  hasteMovePerLayer: 0.02, // 速系首局补强轮 1.5%→2%/层：速系生存靠风筝，移速是它的防御属性
};

// 三系流派：力系=增幅+暴击（暴击溅射清群）、速系=急速+分裂（击杀加速循环）、
// 域系=扩散+引力场（近身领域减速+易伤，站桩控场）。同系层数合计达门槛触发质变，
// 三系各 ≥2 层触发混搭共鸣；单件堆到 4 层起过载付代价（强卡带价），
// 于是专精一系（3+3 冲二段）/双系各一段/三系混搭三条路互斥竞争，无单一最优。
export type PassiveFamily = 'power' | 'tempo' | 'domain';
export const PASSIVE_FAMILY: Record<PassiveId, PassiveFamily> = {
  amp: 'power', crit: 'power',
  haste: 'tempo', split: 'tempo',
  spread: 'domain', field: 'domain',
};
export const FAMILY = {
  // 速系首局补强轮：一段门槛按系分开——速系首局只有急速一件（分裂未解锁），
  // 且一段效果最弱（只有冷却返还，无力系溅射清群、域系减速易伤），3 层才开
  // 质变等于首局前半程无流派身份（首局胜率 22.5% 低于 30–45% 可比带）。
  // 速系一段降到 2 层前置质变，力/域维持 3 层。
  tier1Layers: { power: 3, tempo: 2, domain: 3 } as Record<PassiveFamily, number>,
  // 速系上限 7 层（急速5+分裂2）且分裂稀有，二段门槛 5；力/域上限 10 层，门槛 6
  // 构筑平衡轮：力/速各只有一件初始被动（暴击/分裂未解锁时上限 5 层），
  // 二段门槛降到单件可达（力 5/速 4）；域系两件初始全开、上限 10 层，
  // 二段门槛抬到 7 层——域系不再是唯一能满质变的系。
  tier2Layers: { power: 5, tempo: 4, domain: 6 } as Record<PassiveFamily, number>, // 试速二段门槛 3 随机堆叠同样够得着（novice 67.5%），维持 4
  resonanceLayers: 2, // 三系各达此层数 → 共鸣
  power: { // 暴击溅射 + 溢伤传导：击杀溢出的伤害按 overkillFrac 传给近身敌人，
    // 力系单点爆发不再浪费在小怪血量上，清群靠溢伤链（不连锁暴击/传导）
    // 机制差分轮：首局力系只有增幅一件、基础暴击率 5% 时溅射几乎不触发，
    // 力系专精首局胜率仅 12.5%（死因多为清不掉喷吐者被酸液包圆）。
    // 质变自带暴击率，溅射/溢伤同步上调——专精力系的清群身份真正成立。
    splashFrac1: 0.65, splashRadius1: 130,
    splashFrac2: 0.60, splashRadius2: 185, critDmgBonus2: 0.9,
    critBonus1: 0.07, critBonus2: 0.05, // v1 实测 +8%/+16% 力系冲到 57.5% 过强，减半
    overkillFrac1: 0.45, overkillFrac2: 0.5, overkillRadius: 150,
  },
  tempo: { // 击杀加速：每 kills 杀（冲击波击杀不计）全部武器冷却 -refund 秒；
    // 速系首局补强轮：机动生存前置到一段（移速 +3%、冲刺冷却 ×0.9），
    // 不再等二段才有逃生手段；击杀加速频率不动（实测 20 杀触发与混搭共鸣+
    // 首局经验减压叠出雪球、混搭首局 70%），补强只给机动生存。二段再加回血。
    kills1: 20, refund1: 0.4, dashCdMul1: 0.9, moveBonus1: 0.03, // 机制差分轮：回血限流后速系续航被砍，击杀加速频率补回身份
    kills2: 13, refund2: 0.55, dashCdMul2: 0.55, moveBonus2: 0.10, // 速二段机动拉满：速专精生存靠走位不靠站桩
    dmgMul1: 1.04, dmgMul2: 1.38, // 机制差分轮：速系无增幅层，质变自带伤害（节奏即火力），否则专精速系清群/Boss 输出双缺
  },
  domain: { // 领域：radius 内敌人移速 ×slow；二段再加受伤 ×vuln2（精英/Boss 易伤减半、减速减半）
    // 构筑平衡轮削弱：旧 340px 减速30%+易伤20% 叠磁吸雪球近乎必选（胜率 82.5%）
    radius1: 250, slow1: 0.80, vuln1: 1.12, // 机制差分轮一段补强：负荷上限后域系难堆到二段，一段须站得住
    radius2: 315, slow2: 0.80, vuln2: 1.10,
    dmgMul1: 1.04, dmgMul2: 1.0, // 机制差分轮：域二段本身不带伤害（随机堆叠最容易蹭到域二段），输出走专精共鸣
  },
  resonance: { damageMul: 1.12, moveMul: 1.08, dashCdMul: 0.75 }, // 机制差分轮 1.10→1.12（试 1.15/1.18 随机堆叠同样吃满、novice 反弹，回调）
  // 专精共鸣（机制差分轮）：主系达二段质变、主系 ≥mainMin 层且副系合计 ≤otherMax 层时触发——
  // 与三系共鸣互斥的两条路线：混搭吃共鸣、专精吃专精，随机堆叠两头不靠
  // （副系堆过线即失去专精，选卡时必须克制）。专精构筑无副系补强，
  // 靠此项补清群与生存，否则速/域专精胜率 0–20%（实测）。
  focus: { mainMin: 0, otherMax: 5, damageMul: 1.90, takenMul: 0.72 }, // 副系上限 5：试主系≥5+副系≤7 全员蹭到专精（novice/力 75%），回退克制版
  // 构筑负荷（机制差分轮重构）：被动总层数上限 cap——经验总量足够堆满全部
  // 20 层时选卡对错不决定生死（随机选卡 75% > 认真选卡 40% 实测），稀缺
  // 才是决策的前提：12 层预算内选哪几层、冲哪系质变/进化配方决定生死，
  // 乱堆把预算耗在低价值层上。超 freeLayers 后每层再付干扰价（伤害打折+
  // 受伤上涨），专精构筑（≤11 层）少付、堆满构筑付满。
  load: { cap: 12, freeLayers: 10, dmgMulPerLayer: 0.965, takenPerLayer: 0.05 }, // 试 free9/0.96/0.06 serious 崩到 27.5%，回退
  overload: { // 单件 ≥fromLayer 层起，每多一层付一份代价；分裂从第 1 层起按层付（数量换单发）
    fromLayer: 4,
    ampCdMul: 1.07,       // 增幅过载：全部冷却 ×1.07/层
    hasteDmgMul: 0.95,    // 急速过载：全部伤害 ×0.95/层（补强轮 0.92→0.95：速系二段 4 层必吃 1 层过载，代价过重等于质变自带惩罚）
    spreadDmgMul: 0.96,   // 扩散过载：全部伤害 ×0.94/层（平衡轮加深，域系堆满付价）
    critNonCritMul: 0.93, // 暴击过载：非暴击伤害 ×0.93/层
    fieldMoveMul: 0.97,   // 引力场过载：移速 ×0.95/层（平衡轮加深）
    splitDmgMulPerLayer: 0.87, // 分裂：全部伤害 ×0.87/层（弹道越多单发越轻）
  },
};
export function familyLayers(
  passives: readonly { id: PassiveId; level: number }[], fam: PassiveFamily,
): number {
  let n = 0;
  for (const p of passives) if (PASSIVE_FAMILY[p.id] === fam) n += p.level;
  return n;
}
export function familyTier(fam: PassiveFamily, layers: number): 0 | 1 | 2 {
  if (layers >= FAMILY.tier2Layers[fam]) return 2;
  if (layers >= FAMILY.tier1Layers[fam]) return 1;
  return 0;
}
export function resonanceActive(
  passives: readonly { id: PassiveId; level: number }[],
): boolean {
  return (['power', 'tempo', 'domain'] as PassiveFamily[])
    .every((f) => familyLayers(passives, f) >= FAMILY.resonanceLayers);
}
/** 专精共鸣：某系达二段质变、该系 ≥mainMin 层且其余两系合计 ≤otherMax 层。 */
export function focusActive(
  passives: readonly { id: PassiveId; level: number }[],
): boolean {
  const layers = (['power', 'tempo', 'domain'] as PassiveFamily[])
    .map((f) => ({ f, n: familyLayers(passives, f) }));
  const total = layers.reduce((acc, x) => acc + x.n, 0);
  return layers.some((x) => familyTier(x.f, x.n) >= 2 && x.n >= FAMILY.focus.mainMin
    && total - x.n <= FAMILY.focus.otherMax);
}
export const FILLER_EFFECTS = { heal: 32, stardust: 12, xpFrac: 0.3 };
export const SKIP_STARDUST = 10;
export const GUARDIAN_SHIELD_SECONDS = 15;
export const GUARDIAN_SHIELD_AWAKENED_SECONDS = 10;

export interface PassiveDef { title: string; desc: string; max: number; weightMul: number; }
export const PASSIVES: Record<PassiveId, PassiveDef> = {
  amp:    { title: '增幅镜片', desc: `【力系】全部伤害 ×${PASSIVE_EFFECTS.ampMul}；4 层起过载：冷却 ×${FAMILY.overload.ampCdMul}/层`, max: 5, weightMul: 1 },
  haste:  { title: '急速星核', desc: `【速系】全部冷却 ×${PASSIVE_EFFECTS.hasteMul}，移速 +${Math.round(PASSIVE_EFFECTS.hasteMovePerLayer*1000)/10}%/层；4 层起过载：伤害 ×${FAMILY.overload.hasteDmgMul}/层`, max: 5, weightMul: 1 },
  spread: { title: '扩散透镜', desc: `【域系】全部范围 ×${PASSIVE_EFFECTS.spreadMul}；4 层起过载：伤害 ×${FAMILY.overload.spreadDmgMul}/层`, max: 5, weightMul: 1 },
  split:  { title: '分裂棱镜', desc: `【速系】吃数量武器 +1 弹道/个数；代价：全部伤害 ×${FAMILY.overload.splitDmgMulPerLayer}/层`, max: 2, weightMul: 0.45 },
  crit:   { title: '致命星辉', desc: `【力系】暴击率 +${Math.round(PASSIVE_EFFECTS.critChance*100)}%，暴伤 +${Math.round(PASSIVE_EFFECTS.critDamage*100)}%；4 层起过载：非暴击 ×${FAMILY.overload.critNonCritMul}/层`, max: 5, weightMul: 0.7 },
  field:  { title: '引力场', desc: `【域系】磁吸半径 ×${PASSIVE_EFFECTS.fieldMagnetMul}，宝石更快到手；4 层起过载：移速 ×${FAMILY.overload.fieldMoveMul}/层`, max: 5, weightMul: 1 },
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
// 5–8 分钟重排（2026-12-24）：旧排期 315/375/435 间隔 60 秒、435 后到 Boss
// 前 45 秒无事发生，且与精英（330/390/450）错位后仍有大段平淡期。
// 新排期与精英交错成 20–35 秒一个节拍：305 星潮→330 精英→355 环形→
// 390 精英→410 四面星潮→438 环形→450 精英→462 Boss 前压迫星潮→480 Boss。
// 每场都是「压迫进场（坦克前排+怪群）→ 玩家构筑成片清掉」的翻盘节拍，
// 不是把怪均匀摊平。
// 前 3 局前期减压（meta.runCount=开局前已打局数，0=首局）：新手死亡簇
// 在 42–64 秒与 120–150 秒，中位只活 160 秒、约四成活不到 2:30 翻盘点。
// 只压 150 秒前、150 秒后与正常局完全一致——减压是把人送到翻盘点，
// 不是把整局难度稀释掉，中后期压力与认真打法胜率不许被优惠带偏。
// 强度按局数渐进：第 1 局全额、第 2 局一半、第 3 局四分之一、第 4 局起
// 正常（盲测第二/三局无减压死于 142/16 秒，只给首局落差太陡）。
// 下表为全额（强度 1）数值；强度 s 时各倍率向 1 线性收拢 s 份，
// 首精英时刻 60→60+15s。数值可按机器人分布微调。
export const FIRST_RUN = {
  untilSec: 150,       // 全部优惠在此秒归零（倍率回到 1）
  spawnMul: 0.55,      // 刷怪供给与保底存活量前期倍率，平方渐进恢复到 150 秒 =1（密度轮供给前移后由 0.72 加深，抵新增密度）
  contactMul: 0.5,     // 接触伤害前期倍率，平方渐进恢复到 150 秒 =1（密度轮由 0.6 加深）
  xpMul: 1.65, // 构筑平衡轮 2.0→1.65：首局经验雪球过强（novice 胜率 87.5%），供给/接触减压不动保到 150 秒         // 宝石经验倍率：120 秒前全额，之后渐进回落（须盖过供给折扣+宝石折扣的经验损失，密度轮由 1.6 上调）
  xpFullUntilSec: 120, // 更早拿到第 2/3 把武器，构筑成形赶在 120–150 秒死亡簇前
  firstEliteAt: 75,    // 首只精英 60→75 秒，避开 45 秒星潮与开局武器未成形期叠压
  firstEliteHpMul: 0.7, // 且血量打折：首只精英是教学战（掉宝箱），不是处刑
  tide45Mul: 0.5,      // 45 秒星潮减量约半：死亡簇 42–64 秒的直接来源
};
// 恢复曲线用平方（慢-快）不用线性：实测线性恢复下新手死亡仍挤在
// 122–148 秒——那时线性已恢复到九成、构筑却还没成形，等于在最脆的
// 窗口先撤掉保护。平方曲线前期恢复慢、武器成形后加速追回，150 秒
// 仍精确归 1 且数值连续（无陡崖），保护恰好覆盖两个死亡簇。
function firstRunRecoverFrac(t: number): number {
  const f = Math.min(1, Math.max(0, t / FIRST_RUN.untilSec));
  return f * f;
}
// 减压强度按局数：下标=runCount（0=首局），第 4 局起 0=正常。
export const EARLY_RUN_RELIEF: readonly number[] = [1, 0.5, 0.25];
/** runCount 缺失时回退旧 firstRun 布尔（旧调用方/存档兼容）；非法值按正常局。 */
export function earlyRunReliefStrength(runCount?: number, firstRun?: boolean): number {
  if (typeof runCount === 'number' && Number.isFinite(runCount)) {
    const idx = Math.floor(Math.max(0, runCount));
    return idx < EARLY_RUN_RELIEF.length ? EARLY_RUN_RELIEF[idx] : 0;
  }
  return firstRun ? 1 : 0;
}
// 强度 s 下全额倍率 m 收拢为 1+(m-1)*s（s=1 全额、s=0 恒 1）。
const scaledMul = (m: number, s: number): number => 1 + (m - 1) * s;
export function earlyRunSpawnMulAt(t: number, strength: number): number {
  if (strength <= 0 || t >= FIRST_RUN.untilSec) return 1;
  const base = scaledMul(FIRST_RUN.spawnMul, strength);
  return base + (1 - base) * firstRunRecoverFrac(t);
}
export function earlyRunContactMulAt(t: number, strength: number): number {
  if (strength <= 0 || t >= FIRST_RUN.untilSec) return 1;
  const base = scaledMul(FIRST_RUN.contactMul, strength);
  return base + (1 - base) * firstRunRecoverFrac(t);
}
export function earlyRunXpMulAt(t: number, strength: number): number {
  if (strength <= 0 || t >= FIRST_RUN.untilSec) return 1;
  const full = scaledMul(FIRST_RUN.xpMul, strength);
  if (t <= FIRST_RUN.xpFullUntilSec) return full;
  const f = (t - FIRST_RUN.xpFullUntilSec) / (FIRST_RUN.untilSec - FIRST_RUN.xpFullUntilSec);
  return full + (1 - full) * f;
}
export function earlyRunFirstEliteAt(strength: number): number {
  return 60 + (FIRST_RUN.firstEliteAt - 60) * strength;
}
export function earlyRunFirstEliteHpMul(strength: number): number {
  return scaledMul(FIRST_RUN.firstEliteHpMul, strength);
}
export function earlyRunTide45Mul(strength: number): number {
  return scaledMul(FIRST_RUN.tide45Mul, strength);
}
// 旧名保留（强度 1 全额），外部引用不破。
export function firstRunSpawnMulAt(t: number): number { return earlyRunSpawnMulAt(t, 1); }
export function firstRunContactMulAt(t: number): number { return earlyRunContactMulAt(t, 1); }
export function firstRunXpMulAt(t: number): number { return earlyRunXpMulAt(t, 1); }

export type BigEventKind = 'tide' | 'vacuumOrTide' | 'ring';
export const BIG_EVENTS: [number, BigEventKind, number][] = [
  [45, 'tide', 1], [90, 'vacuumOrTide', 1], [135, 'ring', 16],
  [195, 'tide', 2], [270, 'tide', 2],
  [305, 'tide', 3], [355, 'ring', 52], [395, 'ring', 56], [410, 'tide', 4],
  [438, 'ring', 76], [462, 'tide', 4], // 本轮加 395 环形、438/462 加量：后期节拍加密压胜率
];

export function lerp(a: number, b: number, f: number): number { return a + (b - a) * f; }
// 武器数值按等级插值（Lv.1..5）
export function weaponStat(pair: [number, number], level: number): number {
  return lerp(pair[0], pair[1], (Math.min(5, Math.max(1, level)) - 1) / 4);
}
// 武器伤害实际曲线（sim 结算与升级卡显示共用一处，禁止 UI 用 weaponStat 线性估）：
// 后段陡峭，Lv.2 只有全程增量的约 18%。
export function weaponDamageAt(def: WeaponDef, level: number): number {
  const f = (Math.min(5, Math.max(1, level)) - 1) / 4;
  return lerp(def.damage[0], def.damage[1], Math.pow(f, 1.25));
}
