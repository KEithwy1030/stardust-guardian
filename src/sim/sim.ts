// 《星尘守卫》V2 模拟层主体：全部游戏状态和规则。纯 TS，不碰 DOM/Phaser/时钟。
// 数值 DESIGN-V2.md（config.ts），契约 ARCHITECTURE.md 第 5 节。
import {
  ARENA, BIG_EVENTS, BOSS_TIME, CATCHUP, CHARACTERS, DIFFICULTIES, ELITE_HP, ENEMIES,
  ENEMY_CAP, ENEMY_CAP_LATE, EVOLVED, GEM_CAP, GEM_MAGNET, INITIAL_PASSIVES, INITIAL_WEAPONS,
  EARLY_DENSITY, FILLER_EFFECTS, GUARDIAN_SHIELD_AWAKENED_SECONDS, GUARDIAN_SHIELD_SECONDS, LATE_DENSITY,
  FAMILY, PASSIVES, PASSIVE_EFFECTS, PASSIVE_SLOTS, PLAYER, SKIP_STARDUST, SPAWN_RING, WEAPONS, WEAPON_SLOTS,
  contactMulAt, eliteHpAt, familyLayers, familyTier, focusActive, hpMulAt, lerp, minAliveAt, resonanceActive,
  spawnRateAt, weaponDamageAt, weaponStat, xpNext,
  earlyRunContactMulAt, earlyRunFirstEliteAt, earlyRunFirstEliteHpMul,
  earlyRunReliefStrength, earlyRunSpawnMulAt, earlyRunTide45Mul, earlyRunXpMulAt,
} from './config';
import {
  NPCS, NPC_EFFECTS, RANDOM_EVENTS, RANDOM_EFFECTS, STORY, buildEventSchedule,
  type EventSchedule, type RandomEventId,
} from './events';
import { evaluateAchievements, evaluateUnlocks } from './progress';
import { mulberry32 } from './rng';
import { SpatialHash } from './spatial';
import { buildChoices, evolvableWeapons } from './upgrades';
import type {
  CharacterId, ChoiceOption, DifficultyId, EnemyKind, EnemyState, GameState,
  InputState, MetaOptions, PassiveId, PassiveState, ProjectileKind, Sim,
  SimEvent, Vec, WeaponId, WeaponState,
} from './types';

interface IEnemy extends EnemyState {
  damage: number; speed: number; gemValue: number;
  kx: number; ky: number; // 击退速度
  contactCd: number; bladeHitAt: number;
  aiT: number; aiPhase: number; dirX: number; dirY: number; seedPhase: number;
  eliteSpawnAt: number; dead: boolean;
}
interface IProjectile {
  id: number; kind: ProjectileKind; pos: Vec; vel: Vec; radius: number; angle: number;
  damage: number; pierceLeft: number; life: number; hitIds: Set<number>;
  targetId: number; explodeRadius: number; weapon: WeaponId; canSplit: boolean; dead: boolean;
}
interface IGem { id: number; pos: Vec; value: number; big: boolean; vx: number; vy: number; vacuum: boolean; dead: boolean; bornAt: number; drifted: boolean; }
interface IWell { id: number; pos: Vec; radius: number; evolved: boolean; dps: number; until: number; tickT: number; }
interface IMeteor { id: number; pos: Vec; radius: number; explodeAt: number; damage: number; }
interface IHazard { id: number; kind: 'acid' | 'bossRing'; pos: Vec; radius: number; explodeAt: number; damage: number; }
interface IEProj { id: number; pos: Vec; vel: Vec; radius: number; damage: number; life: number; dead: boolean; }
interface QueueItem { context: 'levelup' | 'chest' | 'free'; rare: boolean; evolutionWeapon: WeaponId | null; }

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const dist2 = (ax: number, ay: number, bx: number, by: number) => {
  const dx = ax - bx; const dy = ay - by; return dx * dx + dy * dy;
};

export function createSim(seed: number, meta: MetaOptions = {}): Sim {
  const rng = mulberry32(seed);
  const characterId: CharacterId = meta.characterId ?? 'guardian';
  const difficultyId: DifficultyId = meta.difficultyId ?? 'standard';
  const char = CHARACTERS[characterId];
  const diff = DIFFICULTIES[difficultyId];
  const shop = meta.shop ?? {};
  const shopDamage = (shop.damageMul ?? 1) * (meta.damageMul ?? 1);
  const shopMagnet = (shop.magnetMul ?? 1) * (meta.magnetMul ?? 1);
  const shopTaken = (shop.damageTakenMul ?? 1) * (meta.damageTakenMul ?? 1);
  const unlockedWeapons = meta.unlockedWeapons ?? [...INITIAL_WEAPONS];
  const unlockedPassives = meta.unlockedPassives ?? [...INITIAL_PASSIVES];
  const startWeapon = meta.startWeaponId ?? char.startWeapon;
  // 前 3 局前期减压（config FIRST_RUN/EARLY_RUN_RELIEF）：强度按 runCount
  // 渐进 1/0.5/0.25、第 4 局起 0；只在 150 秒前生效，之后所有倍率恒为 1、
  // 排期与正常局逐项对齐，不稀释中后期难度。runCount 缺失回退 firstRun。
  const relief = earlyRunReliefStrength(meta.runCount, meta.firstRun);
  const firstRun = typeof meta.runCount === 'number' && Number.isFinite(meta.runCount)
    ? Math.floor(Math.max(0, meta.runCount)) === 0
    : !!meta.firstRun;
  const firstEliteAt = earlyRunFirstEliteAt(relief);
  const frSpawnMul = () => earlyRunSpawnMulAt(state.time, relief);
  const frContactMul = () => earlyRunContactMulAt(state.time, relief);
  const frXpMul = () => earlyRunXpMulAt(state.time, relief);

  let nextId = 1;
  const enemies: IEnemy[] = [];
  const projectiles: IProjectile[] = [];
  const eprojs: IEProj[] = [];
  const gems: IGem[] = [];
  const wells: IWell[] = [];
  const meteors: IMeteor[] = [];
  const hazards: IHazard[] = [];
  const hash = new SpatialHash<IEnemy>(80);
  const queryBuf: IEnemy[] = [];

  const maxHp = char.hp + (shop.hpBonus ?? 0) + (meta.hpBonus ?? 0);
  const state: GameState = {
    phase: 'playing', time: meta.debugStartTime ?? 0, kills: 0,
    player: {
      pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 },
      hp: maxHp, maxHp, level: 1, xp: 0, xpNext: xpNext(1),
      radius: PLAYER.radius, facing: 0, invulnUntil: 0, shield: characterId === 'guardian',
      stats: { damageMul: 1, cooldownMul: 1, rangeMul: 1, critChance: PLAYER.critChance, critDamageMul: PLAYER.critDamage, moveSpeed: char.speed, magnetRadius: PLAYER.magnet },
    },
    enemies, projectiles: [], enemyProjectiles: [], gems, chests: [],
    wells: [], meteors: [], hazards: [],
    pendingChoices: null, choicesContext: null,
    pendingEventChoice: null, eventPickup: null, doubleXpUntil: 0,
    rerollsLeft: meta.rerolls ?? 1, banishesLeft: meta.banishes ?? 0,
    dashCooldown: 0, dashCooldownMax: characterId === 'cometHunter' ? 1.1 : PLAYER.dashCooldown,
    combo: 0, comboTimer: 0, comboShockwaveNext: 100,
    weapons: [], passives: [], evolvedWeapons: [], bladeAngle: 0,
    minAlive: Math.round(minAliveAt(state0Time()) * earlyRunSpawnMulAt(state0Time(), relief)),
    boss: null, result: null,
    stardust: 0,
    stardustDetail: { kills: 0, survival: 0, elites: 0, boss: 0, skips: 0, bonus: 0, total: 0 },
    milestones: [],
    runStats: {
      damageTaken: 0, gemsPicked: 0, evolutions: 0, evolvedWeapons: [],
      elitesKilled: 0, chestsOpened: 0, maxCombo: 0, lowHpKills: 0,
      lowHpTime: 0, lowHpStreak: 0, bossKillTime: -1, revived: false,
      weaponsUsed: [], passivesTaken: 0, deathCause: '', spawnedTotal: 0, shockwaveKills: 0,
    },
    newUnlocks: [], newAchievements: [],
  };
  function state0Time(): number { return meta.debugStartTime ?? 0; }
  // state 实体数组与内部数组同引用（projectiles 等需投影，见 syncViews）
  state.wells = wells; state.meteors = meteors; state.hazards = hazards;

  // ---- 内部计时器 ----
  let spawnBudget = 6;
  let packQueue = 0; // 后期成群刷怪攒批计数（攒满一群或超时整群放出）
  let packQueueSince = 0;
  let eliteNextAt = firstEliteAt; // 前 3 局首只精英按强度推迟（初始化段按 debugStartTime 复核）
  let eliteWarnedAt = -1;
  let bigEventIdx = 0;
  let bigWarnedIdx = -1;
  let bruteForced = false;
  let bossWarned = false;
  let bossSpawned = false;
  let bossNextAt = BOSS_TIME;
  let bossHpMulCycle = 1;
  let bossSpawnTime = 0;
  let bossSkillT = 5;
  let bossSkillIdx = 0;
  let bossChargeT = 0; // >0 蓄力/冲刺中
  let bossStunUntil = 0;
  let barrageWaves = 0;
  let barrageT = 0;
  let collapseUntil = 0;
  let dashT = 0; let dashBufferT = 0; let dashDirX = 1; let dashDirY = 0; // dashBufferT=冲刺150ms输入缓冲
  let shieldT = 0;
  let stillT = 0;
  let dyingT = 0;
  let adReviveUsed = false;
  let revivesLeft = (meta.reviveCount ?? 0) + (meta.revive ? 1 : 0);
  let skips = 0;
  let bonusStardust = 0;
  let bossKills = 0;
  let heartbeatKills = 0;
  let tempoKills = 0; // 速系质变计数：攒满 kills 杀退全部武器冷却
  let tempoHealAt = -9; let heartbeatHealAt = -9; // 击杀回血限流时刻（机制差分轮）
  let choicesSinceNewPassive = 0;
  let progressT = 0;
  let milestoneT = 0;
  let inShockwave = false;
  let sepParity = 0;
  let stepCount = 0;
  const banished = new Set<string>();
  const choiceQueue: QueueItem[] = [];
  // ---- 剧情/NPC/随机事件（events.ts 定义；meta.events=false 全关，rng 也不抽，A/B 同种子可比） ----
  const eventsOn = meta.events !== false;
  const schedule: EventSchedule | null = eventsOn ? buildEventSchedule(rng) : null;
  const storyFired = new Set<string>();
  let merchantDone = false;
  let woundedDone = false;
  const randomState = (schedule?.random ?? []).map((r) => ({ ...r, warned: false, fired: false }));
  let choiceWaitSteps = 0; // phase='choice' 期间 step 调用计数，超时兜底防 UI 未接线软锁
  let eventDamageMul = 1;  // 商人星核碎片
  let eventTakenMul = 1;   // 商人护符
  let companionSpeedMul = 1;  // 救下守卫者
  let companionMagnetMul = 1;
  let curseUntil = 0;      // 不救守卫者：下一波更强截止
  let hunterId = -1;       // 精英猎手 enemyId
  let meteorShowerUntil = 0;
  let meteorShowerNextAt = 0;
  let currentQueueItem: QueueItem | null = null;
  const milestoneDefs: [string, () => boolean][] = [
    ['survive60', () => state.time >= 60], ['survive120', () => state.time >= 120],
    ['survive180', () => state.time >= 180], ['survive240', () => state.time >= 240],
    ['kills50', () => state.kills >= 50], ['kills100', () => state.kills >= 100],
    ['kills200', () => state.kills >= 200],
    ['level5', () => state.player.level >= 5], ['level8', () => state.player.level >= 8],
    ['level10', () => state.player.level >= 10],
  ];

  // ---- 倍率 ----
  const passiveLevel = (id: PassiveId) => state.passives.find((p) => p.id === id)?.level ?? 0;
  // 被动倍率缓存（applyOption 时刷新；hurtEnemy 每击调用，不能每次 pow）
  // 三系质变/共鸣/过载（config FAMILY）：层数配比决定打法，单件堆满付过载代价。
  const mulCache = {
    amp: 1, haste: 1, range: 1, crit: PLAYER.critChance, critDmg: PLAYER.critDamage,
    magnet: PLAYER.magnet, moveMul: 1, nonCritMul: 1,
    powerTier: 0, tempoTier: 0, domainTier: 0, resonance: false, focus: false,
  };
  function refreshMulCache(): void {
    const ov = FAMILY.overload;
    const over = (id: PassiveId) => Math.max(0, passiveLevel(id) - (ov.fromLayer - 1));
    mulCache.powerTier = familyTier('power', familyLayers(state.passives, 'power'));
    mulCache.tempoTier = familyTier('tempo', familyLayers(state.passives, 'tempo'));
    mulCache.domainTier = familyTier('domain', familyLayers(state.passives, 'domain'));
    mulCache.resonance = resonanceActive(state.passives);
    mulCache.focus = focusActive(state.passives);
    // 伤害：增幅基础 × 急速/扩散过载 × 分裂单发代价 × 三系共鸣
    // 构筑负荷干扰：总层数超 freeLayers 每层伤害 ×dmgMulPerLayer（见 config FAMILY.load）
    const totalLayers = state.passives.reduce((acc, x) => acc + x.level, 0);
    mulCache.amp = Math.pow(PASSIVE_EFFECTS.ampMul, passiveLevel('amp')) * shopDamage
      * Math.pow(ov.hasteDmgMul, over('haste'))
      * Math.pow(ov.spreadDmgMul, over('spread'))
      * Math.pow(ov.splitDmgMulPerLayer, passiveLevel('split'))
      * Math.pow(FAMILY.load.dmgMulPerLayer, Math.max(0, totalLayers - FAMILY.load.freeLayers))
      * (mulCache.tempoTier >= 2 ? FAMILY.tempo.dmgMul2 : mulCache.tempoTier >= 1 ? FAMILY.tempo.dmgMul1 : 1)
      * (mulCache.domainTier >= 2 ? FAMILY.domain.dmgMul2 : mulCache.domainTier >= 1 ? FAMILY.domain.dmgMul1 : 1)
      * (mulCache.resonance ? FAMILY.resonance.damageMul : 1)
      * (mulCache.focus ? FAMILY.focus.damageMul : 1);
    mulCache.haste = Math.pow(PASSIVE_EFFECTS.hasteMul, passiveLevel('haste'))
      * (shop.cooldownMul ?? 1) * Math.pow(ov.ampCdMul, over('amp'));
    mulCache.range = Math.pow(PASSIVE_EFFECTS.spreadMul, passiveLevel('spread'));
    mulCache.crit = clamp(PLAYER.critChance + PASSIVE_EFFECTS.critChance * passiveLevel('crit') + (shop.critBonus ?? 0)
      + (mulCache.powerTier >= 2 ? FAMILY.power.critBonus2 : mulCache.powerTier >= 1 ? FAMILY.power.critBonus1 : 0), 0, 1); // 力系质变自带暴击率
    mulCache.critDmg = PLAYER.critDamage + PASSIVE_EFFECTS.critDamage * passiveLevel('crit')
      + (mulCache.powerTier >= 2 ? FAMILY.power.critDmgBonus2 : 0);
    mulCache.nonCritMul = Math.pow(ov.critNonCritMul, over('crit'));
    mulCache.moveMul = Math.pow(ov.fieldMoveMul, over('field'))
      * (1 + PASSIVE_EFFECTS.hasteMovePerLayer * passiveLevel('haste'))
      * (mulCache.tempoTier >= 2 ? 1 + FAMILY.tempo.moveBonus2
        : mulCache.tempoTier >= 1 ? 1 + FAMILY.tempo.moveBonus1 : 1)
      * (mulCache.resonance ? FAMILY.resonance.moveMul : 1);
    let r = PLAYER.magnet * Math.pow(PASSIVE_EFFECTS.fieldMagnetMul, passiveLevel('field')) * shopMagnet * companionMagnetMul;
    if (characterId === 'gravityPriest') r *= 1.6;
    mulCache.magnet = r;
  }
  function damageMul(): number {
    let m = mulCache.amp * eventDamageMul;
    if (state.player.hp < state.player.maxHp * PLAYER.lowHpThreshold) m *= PLAYER.lowHpDamageMul;
    if (characterId === 'berserker') {
      const missing = 1 - state.player.hp / state.player.maxHp;
      m *= 1 + Math.min(0.81, Math.floor(missing / 0.1) * 0.09);
    }
    return m;
  }
  function cooldownMul(): number { return mulCache.haste; }
  function rangeMul(): number { return mulCache.range; }
  function critChance(): number { return mulCache.crit; }
  function critDamageMul(): number { return mulCache.critDmg; }
  function moveSpeed(): number {
    let s = char.speed * (shop.moveSpeedMul ?? 1) * companionSpeedMul * mulCache.moveMul;
    if (characterId === 'berserker' && state.player.hp < state.player.maxHp * 0.3) s *= 1.15;
    return s;
  }
  function magnetRadius(): number {
    // 基础磁吸随玩家等级微涨（每级 +1.2%，上限 +35%），后期宝石不越落越远
    const lvBonus = 1 + Math.min(
      GEM_MAGNET.levelRadiusCap,
      Math.max(0, state.player.level - 1) * GEM_MAGNET.levelRadiusPerLevel,
    );
    return mulCache.magnet * lvBonus;
  }
  function weaponCooldown(w: WeaponState): number {
    const def = WEAPONS[w.id];
    let base = weaponStat(def.cooldown, w.level);
    if (w.evolved) {
      if (w.id === 'cannon') base = EVOLVED.cannon.cooldown;
      else if (w.id === 'nova') base = EVOLVED.nova.cooldown;
      else if (w.id === 'chain') base = EVOLVED.chain.cooldown;
      else if (w.id === 'gravity') base = 0;
    }
    return Math.max(base * 0.4, base * cooldownMul());
  }
  function weaponDamage(w: WeaponState): number {
    if (w.evolved) {
      if (w.id === 'cannon') return EVOLVED.cannon.damage;
      if (w.id === 'blades') return EVOLVED.blades.damage;
      if (w.id === 'nova') return EVOLVED.nova.damage;
      if (w.id === 'chain') return EVOLVED.chain.damage;
      if (w.id === 'comets') return EVOLVED.comets.damage;
      if (w.id === 'gravity') return EVOLVED.gravity.dps;
    }
    return weaponDamageAt(WEAPONS[w.id], w.level);
  }
  function weaponCount(w: WeaponState): number {
    let n: number;
    if (w.evolved && w.id === 'cannon') n = EVOLVED.cannon.count;
    else if (w.evolved && w.id === 'comets') n = EVOLVED.comets.count;
    else if (w.evolved && w.id === 'chain') n = EVOLVED.chain.jumps;
    else n = Math.round(weaponStat(WEAPONS[w.id].count, w.level));
    if (WEAPONS[w.id].eatsCount) n += passiveLevel('split');
    return n;
  }
  function weaponRange(w: WeaponState): number {
    let r: number;
    if (w.evolved && w.id === 'nova') r = EVOLVED.nova.radius;
    else if (w.evolved && w.id === 'comets') r = EVOLVED.comets.explodeRadius;
    else if (w.evolved && w.id === 'gravity') r = EVOLVED.gravity.radius;
    else r = weaponStat(WEAPONS[w.id].range, w.level);
    // 射程类（cannon/scatter/chain 跳距）不吃扩散，半径类吃
    if (w.id === 'blades' || w.id === 'nova' || w.id === 'comets' || w.id === 'gravity' || w.id === 'meteor') {
      r *= rangeMul();
    }
    return r;
  }

  // ---- 刷怪 ----
  function enemyCap(): number { return state.time >= 540 ? ENEMY_CAP_LATE : ENEMY_CAP; }
  function spawnPos(minR: number, maxR: number, angle?: number): Vec {
    // 常规刷怪偏玩家移动前方（治前期空屏/背后空等）：移动中 65% 落在移动方向
    // ±60° 内，静止时 35% 偏朝向；显式角度（星潮/环形/开局）不偏。
    // 墙边 clamp 后若离玩家太近（刷脸/屏内冒出）换角度重试，保证实际距离
    // ≥ minR*0.97，实在无解（墙角）取离玩家最远的候选。
    const p = state.player.pos;
    const vel = state.player.vel;
    const speed = Math.hypot(vel.x, vel.y);
    const moveAngle = speed > 40 ? Math.atan2(vel.y, vel.x) : state.player.facing;
    const frontProb = speed > 40 ? 0.65 : 0.35;
    let best: Vec | null = null;
    let bestD = -1;
    for (let i = 0; i < 12; i++) {
      let a: number;
      if (angle !== undefined) a = angle + (i === 0 ? 0 : (rng() - 0.5) * 1.2);
      else if (rng() < frontProb) a = moveAngle + (rng() + rng() - 1) * 1.05;
      else a = rng() * Math.PI * 2;
      const r = minR + rng() * (maxR - minR);
      const cand = {
        x: clamp(p.x + Math.cos(a) * r, -ARENA + 30, ARENA - 30),
        y: clamp(p.y + Math.sin(a) * r, -ARENA + 30, ARENA - 30),
      };
      const d = Math.hypot(cand.x - p.x, cand.y - p.y);
      if (d > bestD) { bestD = d; best = cand; }
      if (d >= minR * 0.97) return cand;
    }
    // 墙角兜底：移动前方正对墙时随机候选全被 clamp 贴脸，系统扫 16 个方向
    // 取第一个够远的（沿墙/朝场内），保证不刷脸。
    const baseAngle = angle !== undefined ? angle : moveAngle;
    const rMid = (minR + maxR) / 2;
    for (let k = 0; k < 16; k++) {
      const a = baseAngle + (k * Math.PI) / 8;
      const cand = {
        x: clamp(p.x + Math.cos(a) * rMid, -ARENA + 30, ARENA - 30),
        y: clamp(p.y + Math.sin(a) * rMid, -ARENA + 30, ARENA - 30),
      };
      const d = Math.hypot(cand.x - p.x, cand.y - p.y);
      if (d > bestD) { bestD = d; best = cand; }
      if (d >= minR * 0.97) return cand;
    }
    return best!;
  }
  function spawnEnemy(kind: EnemyKind, pos: Vec, elite = false, hpMul = 1): IEnemy {
    const def = ENEMIES[kind];
    let hp: number;
    if (kind === 'boss') {
      // 星蚀适应（机制差分轮）：Boss 血量随最高单系层数成长——单系堆叠过深
      // （随机堆域系约 6 层）被针对性加压，均衡/克制构筑（最高系 ≤5 层）不吃；
      // 专精构筑靠专精共鸣的输出对冲。等级碾压同样不白送通关。
      const maxFamily = Math.max(
        familyLayers(state.passives, 'power'),
        familyLayers(state.passives, 'tempo'),
        familyLayers(state.passives, 'domain'),
      );
      hp = def.hp * diff.bossHpMul * bossHpMulCycle
        * (1 + 0.04 * Math.max(0, state.player.level - 22))
        * (1 + 0.20 * Math.max(0, maxFamily - 5));
    }
    else if (elite) hp = eliteHpAt(state.time) * diff.hpMul * hpMul; // hpMul 仅首局首只精英打折用
    else {
      hp = def.hp * hpMulAt(state.time) * diff.hpMul;
      // 星蚀适应（构筑平衡轮）：240 秒后敌人血量随玩家等级成长——经验雪球
      // 堆满全部被动的打法（随机选卡 Lv.44）被针对性加压，专精构筑等级低
      // 但质变效率高不受罚；选卡对错重新决定生死，而不是等级碾压。
      if (state.time > 240) hp *= 1 + 0.045 * Math.max(0, state.player.level - 22);
      // 后期小怪坦度（见 config LATE_DENSITY.fodderHpLate）：让怪群站得住成形
      if (state.time > LATE_DENSITY.fromSec
        && (kind === 'chaser' || kind === 'skitter' || kind === 'small')) {
        hp *= 1 + LATE_DENSITY.fodderHpLate
          * clamp((state.time - LATE_DENSITY.fromSec) / (BOSS_TIME - LATE_DENSITY.fromSec), 0, 1);
      }
    }
    let speed = def.speed;
    if (def.speedLate) speed = lerp(def.speed, def.speedLate, clamp(state.time / BOSS_TIME, 0, 1));
    if (elite) speed *= 0.86;
    const e: IEnemy = {
      id: nextId++, kind, pos: { x: pos.x, y: pos.y }, vel: { x: 0, y: 0 },
      hp, maxHp: hp, radius: def.radius * (elite ? 1.7 : 1),
      flashUntil: 0, elite, charging: false, shieldAngle: 0, facing: 0, slowUntil: 0,
      damage: (def.damage + (elite ? 4 : 0)) * (!elite
        && (kind === 'chaser' || kind === 'skitter' || kind === 'small')
        ? (state.time > 240 ? LATE_DENSITY.fodderDmgLate
          : state.time >= 45 ? EARLY_DENSITY.fodderDmgMul : 1)
        : 1), speed,
      gemValue: elite ? 15 : def.gem,
      kx: 0, ky: 0, contactCd: 0, bladeHitAt: -9,
      aiT: 0, aiPhase: 0, dirX: 0, dirY: 0, seedPhase: rng() * Math.PI * 2,
      eliteSpawnAt: elite ? state.time : 0, dead: false,
    };
    enemies.push(e);
    state.runStats.spawnedTotal++;
    return e;
  }
  function pickKind(): EnemyKind {
    const kinds: EnemyKind[] = ['skitter', 'brute', 'charger', 'splitter', 'spitter', 'aegis', 'summoner'];
    let total = 0;
    const weights: [EnemyKind, number][] = [];
    for (const k of kinds) {
      const def = ENEMIES[k];
      if (state.time < def.mixStart) continue;
      const ramp = clamp((state.time - def.mixStart) / 90, 0, 1);
      const w = def.mixCap * ramp;
      weights.push([k, w]); total += w;
    }
    const chaserW = Math.max(0.1, 1 - total);
    let r = rng() * (chaserW + total);
    if ((r -= chaserW) < 0) return 'chaser';
    for (const [k, w] of weights) { if ((r -= w) < 0) return k; }
    return 'chaser';
  }
  // 后期怪群构成：以低血成群怪为主（成片倒下给爽感），特殊怪仍按 pickKind 混入
  // 给走位压力；坦克类不进怪群，避免后期变成打不动的血墙。
  function pickPackKind(): EnemyKind {
    const r = rng();
    // 前期密度轮：供给涨 3–4 倍时特殊怪绝对量不能跟着涨（坦克/冲锋混编
    // 是 180–300 秒死亡墙来源），240 秒前怪群 96% 低血小怪、特殊怪只占 4%；
    // 后期恢复 10%（密度轮口径）。
    const specialFrom = state.time < 240 ? 0.96 : 0.94; // 密度量级轮：240 秒后怪群特殊怪 10%→6%，新增密度全是低血成群怪，坦克/冲锋绝对量不随供给翻倍
    // 240 秒前怪群以慢速 chaser 为主体：small/skitter 移速 208/232 占比太高
    // 会成片贴身包围（实测 260–390 秒死亡簇），密度靠数量不靠速度。
    const chaserTo = state.time < 240 ? 0.62 : 0.42;
    const smallTo = state.time < 240 ? 0.82 : 0.68;
    if (r < chaserTo) return 'chaser';
    if (r < smallTo) return 'small';
    if (r < specialFrom) return 'skitter';
    return pickKind();
  }
  function spawnPack(n: number): void {
    const center = spawnPos(SPAWN_RING.normal[0], SPAWN_RING.normal[1]);
    const kind = pickPackKind();
    const p = state.player.pos;
    for (let i = 0; i < n; i++) {
      if (enemies.length >= enemyCap()) return;
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * 48;
      let x = clamp(center.x + Math.cos(a) * r, -ARENA + 30, ARENA - 30);
      let y = clamp(center.y + Math.sin(a) * r, -ARENA + 30, ARENA - 30);
      // 群成员不许比刷怪环内圈更贴脸：离玩家太近就沿径向推出去
      const dx = x - p.x; const dy = y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < 298 && d > 0.01) { x = p.x + (dx / d) * 298; y = p.y + (dy / d) * 298; }
      spawnEnemy(i === 0 ? kind : (rng() < 0.75 ? kind : pickPackKind()), { x, y });
    }
  }
  function spawnBatch(n: number, minR = SPAWN_RING.normal[0], maxR = SPAWN_RING.normal[1], angle?: number, kind?: EnemyKind): void {
    for (let i = 0; i < n; i++) {
      if (enemies.length >= enemyCap()) return;
      spawnEnemy(kind ?? pickKind(), spawnPos(minR, maxR, angle));
    }
  }

  function nearestEnemies(x: number, y: number, n: number, maxDist: number): IEnemy[] {
    const out: IEnemy[] = [];
    const scores: number[] = [];
    const maxD2 = maxDist * maxDist;
    for (const e of enemies) {
      if (e.dead) continue;
      const d2 = dist2(e.pos.x, e.pos.y, x, y);
      if (d2 > maxD2) continue;
      // 集火优先：精英/Boss 按折算距离排序，缩短 TTK 方差
      const sc = d2 * (e.kind === 'boss' ? 0.08 : e.elite ? 0.18 : 1);
      let i = out.length;
      while (i > 0 && scores[i - 1] > sc) i--;
      if (i < n) { out.splice(i, 0, e); scores.splice(i, 0, sc); if (out.length > n) { out.pop(); scores.pop(); } }
    }
    return out;
  }
  function densestPoint(radius: number): Vec {
    if (enemies.length === 0) return { ...state.player.pos };
    let best = enemies[0].pos; let bestCount = -1;
    const step = Math.max(1, Math.floor(enemies.length / 24));
    for (let i = 0; i < enemies.length; i += step) {
      const c = enemies[i].pos;
      queryBuf.length = 0;
      hash.queryCircle(c.x, c.y, radius, queryBuf);
      let count = 0;
      for (const e of queryBuf) if (dist2(e.pos.x, e.pos.y, c.x, c.y) <= radius * radius) count++;
      if (count > bestCount) { bestCount = count; best = c; }
    }
    return { x: best.x, y: best.y };
  }

  // ---- 伤害与击杀 ----
  const PROJECTILE_SOURCES = new Set(['cannon', 'scatter', 'comets']);
  function hurtEnemy(
    e: IEnemy, base: number, source: string, events: SimEvent[],
    knockX = 0, knockY = 0, knockForce = 0, canCrit = true, fromPos?: Vec,
  ): void {
    if (e.dead) return;
    // 护盾者正面 130° 弧盾免疫弹道类
    if (e.kind === 'aegis' && PROJECTILE_SOURCES.has(source)) {
      const fp = fromPos ?? state.player.pos;
      const ang = Math.atan2(fp.y - e.pos.y, fp.x - e.pos.x);
      let d = Math.abs(ang - e.shieldAngle) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (d < (65 * Math.PI) / 180) return;
    }
    let dmg = base * damageMul();
    if (e.kind === 'boss' && state.time < bossStunUntil) dmg *= 1.5;
    // 域系领域易伤（一段 8%/二段 16%，精英/Boss 减半）——控场流把怪留在圈里打，
    // 一段就有输出身份，不必等 6 层才有伤害
    if (mulCache.domainTier >= 1) {
      const pp = state.player.pos;
      const rad = mulCache.domainTier >= 2 ? FAMILY.domain.radius2 : FAMILY.domain.radius1;
      const vuln = mulCache.domainTier >= 2 ? FAMILY.domain.vuln2 : FAMILY.domain.vuln1;
      if (dist2(e.pos.x, e.pos.y, pp.x, pp.y) <= rad ** 2) {
        // 域系二段易伤对精英/Boss 不减半（机制差分轮）：域专精无增幅/急速，Boss 战靠易伤兑现输出，否则到 Boss 必死（域系胜率 0% 实测）
        dmg *= (e.elite || e.kind === 'boss') && mulCache.domainTier < 2 ? 1 + (vuln - 1) / 2 : vuln;
      }
    }
    let crit = false;
    if (canCrit && rng() < critChance()) { crit = true; dmg *= critDamageMul(); }
    else if (canCrit) dmg *= mulCache.nonCritMul; // 暴击过载：非暴击打折
    const hpBefore = e.hp;
    e.hp -= dmg;
    e.flashUntil = state.time + 0.08;
    if (knockForce > 0) {
      const f = knockForce * (1 - ENEMIES[e.kind].knockResist) * (e.elite ? 0.3 : 1);
      e.kx += knockX * f; e.ky += knockY * f;
    }
    events.push({ type: 'hit', enemyId: e.id, pos: { x: e.pos.x, y: e.pos.y }, damage: dmg, crit, weapon: source });
    if (e.hp <= 0) killEnemy(e, events);
    // 力系质变·溢伤传导（构筑平衡轮）：击杀溢出伤害传给近身敌人，单点爆发
    // 不浪费在小怪血量上——力系清群身份，不靠范围/磁吸。传导不连锁。
    if (e.dead && mulCache.powerTier >= 1 && source !== 'powerSplash' && source !== 'overkill'
      && dmg > hpBefore && hpBefore > 0) {
      const frac = mulCache.powerTier >= 2 ? FAMILY.power.overkillFrac2 : FAMILY.power.overkillFrac1;
      let carry = (dmg - hpBefore) * frac;
      const r2 = FAMILY.power.overkillRadius ** 2;
      for (const o of enemies) {
        if (carry <= 0) break;
        if (o.dead || o === e || o.elite || o.kind === 'boss') continue;
        if (dist2(o.pos.x, o.pos.y, e.pos.x, e.pos.y) > r2) continue;
        const dealt = Math.min(carry, o.hp);
        o.hp -= dealt; carry -= dealt;
        o.flashUntil = state.time + 0.08;
        events.push({ type: 'hit', enemyId: o.id, pos: { x: o.pos.x, y: o.pos.y }, damage: dealt, crit: false, weapon: 'overkill' });
        if (o.hp <= 0) killEnemy(o, events);
      }
    }
    // 力系质变：暴击溅射——暴击把单点爆发变成清群（不连锁暴击/溅射，防自爆）
    if (crit && mulCache.powerTier >= 1 && source !== 'powerSplash') {
      const t2 = mulCache.powerTier >= 2;
      const radius = t2 ? FAMILY.power.splashRadius2 : FAMILY.power.splashRadius1;
      const splash = dmg * (t2 ? FAMILY.power.splashFrac2 : FAMILY.power.splashFrac1);
      for (const o of enemies) {
        if (o.dead || o === e) continue;
        if (dist2(o.pos.x, o.pos.y, e.pos.x, e.pos.y) > radius * radius) continue;
        o.hp -= splash;
        o.flashUntil = state.time + 0.08;
        events.push({ type: 'hit', enemyId: o.id, pos: { x: o.pos.x, y: o.pos.y }, damage: splash, crit: false, weapon: 'powerSplash' });
        if (o.hp <= 0) killEnemy(o, events);
      }
    }
  }

  function dropGem(pos: Vec, value: number): void {
    if (gems.length >= GEM_CAP) {
      const g = gems[Math.floor(rng() * gems.length)];
      g.value += value; g.big = g.value >= 5;
      return;
    }
    const a = rng() * Math.PI * 2;
    gems.push({
      id: nextId++, pos: { x: pos.x, y: pos.y }, value, big: value >= 5,
      vx: Math.cos(a) * 60, vy: Math.sin(a) * 60, vacuum: false, dead: false, bornAt: state.time, drifted: false,
    });
  }

  function killEnemy(e: IEnemy, events: SimEvent[], fromShockwave = false): void {
    if (e.dead) return;
    e.dead = true;
    // 死亡/胜利后冻结计数：结算数字与局内显示一致，不再被残余弹道改写
    if (state.phase === 'dying' || state.phase === 'dead' || state.phase === 'victory') return;
    state.kills++;
    if (fromShockwave) {
      // 冲击波击杀不喂连杀：否则冲击波杀得越多、下一发来得越快，击杀速率自爆
      state.runStats.shockwaveKills++;
    } else {
      state.combo++;
      state.comboTimer = 2;
    }
    // 速系质变：击杀加速循环（冲击波击杀不计，防清屏自喂）
    if (!fromShockwave && mulCache.tempoTier >= 1) {
      tempoKills++;
      const need = mulCache.tempoTier >= 2 ? FAMILY.tempo.kills2 : FAMILY.tempo.kills1;
      if (tempoKills >= need) {
        tempoKills = 0;
        const refund = mulCache.tempoTier >= 2 ? FAMILY.tempo.refund2 : FAMILY.tempo.refund1;
        for (const w of state.weapons) w.cooldownLeft = Math.max(0, w.cooldownLeft - refund);
        // 速系二段续航限流（机制差分轮）：后期击杀 200+/秒时每 16 杀回 1 血
        // 等于 12+ 血/秒站桩不死，贴身刷杀的随机打法靠回血硬扛过构筑差距；
        // 回血封顶约 3.3 血/秒（试过 1.2 秒间隔速系崩到 5%、0.12 秒随机堆叠靠回血反弹，取 0.3 秒；速系生存另由专精共鸣补），续航是节奏奖励不是无敌。冷却返还不限流。
        if (mulCache.tempoTier >= 2 && state.time - tempoHealAt >= 0.08) { tempoHealAt = state.time; heal(1); }
      }
    }
    state.runStats.maxCombo = Math.max(state.runStats.maxCombo, state.combo);
    if (state.player.hp < state.player.maxHp * 0.2) state.runStats.lowHpKills++;
    if (state.combo === 10 || state.combo === 25 || state.combo === 50) {
      events.push({ type: 'comboMilestone', combo: state.combo });
    }
    events.push({ type: 'kill', enemyId: e.id, kind: e.kind, pos: { x: e.pos.x, y: e.pos.y }, elite: e.elite });
    // 后期小怪宝石打折：密度涨了击杀量翻倍，经验不能跟着翻倍喂满构筑
    const fodder = e.kind === 'chaser' || e.kind === 'skitter' || e.kind === 'small';
    // 密度轮：击杀量约翻倍，宝石折扣同步加深（240 秒后跳过 72%、360 秒后 85%），
    // 经验曲线不被密度喂爆；宝石仍满地（供给翻倍抵折扣），密度感不丢。
    // 前期密度轮：60–180 秒供给涨 1.5–4 倍，宝石折扣同步前移渐进
    // （45 秒 18% → 180 秒 55%，240 秒后 55%/360 秒后 72% 同步放宽），经验速率略高于旧口径补密度压力、
    // 又不喂爆构筑；前 3 局新手由 FIRST_RUN.xpMul 上调补回。
    // 构筑平衡轮再加深：击杀量级下经验总量过剩，全员堆满被动使选卡失效
    const gemSkip = state.time > 360 ? 0.95 : state.time > 240 ? 0.86 // 密度量级轮：供给近翻倍，折扣同步加深保经验速率不变
      : state.time > 45 ? Math.min(0.65, 0.22 + (state.time - 45) / 135 * 0.43) : 0;
    if (!(fodder && !e.elite && rng() < gemSkip)) dropGem(e.pos, e.gemValue);
    if (e.kind === 'splitter' && !e.elite) {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + rng();
        spawnEnemy('small', { x: e.pos.x + Math.cos(a) * 20, y: e.pos.y + Math.sin(a) * 20 });
      }
    }
    if (e.elite) {
      state.runStats.elitesKilled++;
      const killTime = state.time - e.eliteSpawnAt;
      events.push({ type: 'eliteKill', enemyId: e.id, kind: e.kind, pos: { x: e.pos.x, y: e.pos.y }, killTime });
      const chest = { id: nextId++, pos: { x: e.pos.x, y: e.pos.y } };
      state.chests.push(chest);
      events.push({ type: 'chest', id: chest.id, pos: { ...chest.pos } });
      if (e.id === hunterId) { // 精英猎手额外赏金（宝箱走上面精英通用路径）
        hunterId = -1;
        bonusStardust += RANDOM_EFFECTS.hunterDust;
      }
    }
    // 恒星心跳回血
    const nova = state.weapons.find((w) => w.id === 'nova' && w.evolved);
    if (nova) {
      heartbeatKills++;
      if (heartbeatKills >= EVOLVED.nova.healPerKills) {
        heartbeatKills = 0;
        if (state.time - heartbeatHealAt >= 0.6) { heartbeatHealAt = state.time; heal(EVOLVED.nova.heal); } // 同速系回血限流
      }
    }
    if (e.kind === 'boss') onBossKilled(events);
    // 连杀冲击波
    if (!inShockwave && state.combo >= state.comboShockwaveNext && state.phase === 'playing') {
      triggerShockwave(events);
    }
  }

  function triggerShockwave(events: SimEvent[]): void {
    const radius = meta.shockwaveUpgraded ? 520 : 420;
    events.push({ type: 'comboShockwave', pos: { ...state.player.pos }, radius, combo: state.combo });
    const n = state.comboShockwaveNext;
    // 阈值几何增长：旧版 +250 线性，后期击杀 40+/秒时冲击波每 ~4 秒清一次屏，
    // 怪群永远成不了形、受压归零。改后后期间隔 10–25 秒，冲击波是翻盘事件不是常态。
    state.comboShockwaveNext = n === 100 ? 250 : n === 250 ? 500
      : n + Math.min(1100, 350 + Math.round(n * 0.08));
    inShockwave = true;
    const p = state.player.pos;
    for (const e of [...enemies]) {
      if (!e.dead && !e.elite && e.kind !== 'boss' &&
        dist2(e.pos.x, e.pos.y, p.x, p.y) <= radius * radius) {
        killEnemy(e, events, true);
      }
    }
    inShockwave = false;
  }

  function heal(amount: number): void {
    const mul = characterId === 'berserker' ? 0.5 : 1;
    state.player.hp = Math.min(state.player.maxHp, state.player.hp + amount * mul);
  }

  function hurtPlayer(dmg: number, angle: number, cause: string, events: SimEvent[]): void {
    const p = state.player;
    if (state.phase !== 'playing' || state.time < p.invulnUntil) return;
    if (p.shield) {
      p.shield = false;
      shieldT = 0;
      p.invulnUntil = state.time + 0.5;
      events.push({ type: 'shieldBlock', pos: { ...p.pos } });
      return;
    }
    // 构筑负荷（机制差分轮重构，参数见 config FAMILY.load）：总层数上限 12
    // 制造稀缺，超 10 层每层受伤 +5% 并同步伤害打折——堆满付价、专精少付，
    // 不靠接触伤害硬压（单只咬人数值不动，代价只挂在构筑选择上）。
    const totalLayers = state.passives.reduce((acc, x) => acc + x.level, 0);
    const real = dmg * shopTaken * eventTakenMul
      * (mulCache.focus ? FAMILY.focus.takenMul : 1)
      * (1 + FAMILY.load.takenPerLayer * Math.max(0, totalLayers - FAMILY.load.freeLayers));
    p.hp -= real;
    state.runStats.damageTaken += real;
    p.invulnUntil = state.time + PLAYER.invuln;
    events.push({ type: 'hurt', damage: real, hp: Math.max(0, p.hp), angle, cause });
    if (p.hp <= 0) onPlayerDeath(cause, events);
  }

  function onPlayerDeath(cause: string, events: SimEvent[]): void {
    const p = state.player;
    state.runStats.deathCause = cause;
    if (revivesLeft > 0) {
      revivesLeft--;
      p.hp = p.maxHp * 0.5;
      p.invulnUntil = state.time + 2;
      state.runStats.revived = true;
      for (const e of enemies) {
        const dx = e.pos.x - p.pos.x; const dy = e.pos.y - p.pos.y;
        const d = Math.max(1, Math.hypot(dx, dy));
        const f = 420 * (1 - ENEMIES[e.kind].knockResist);
        e.kx += (dx / d) * f; e.ky += (dy / d) * f;
      }
      events.push({ type: 'revive', pos: { ...p.pos } });
      return;
    }
    p.hp = 0;
    state.phase = 'dying';
    state.result = 'defeat';
    dyingT = 0.9;
  }

  function onBossKilled(events: SimEvent[]): void {
    bossKills++;
    const killTime = state.time - bossSpawnTime;
    state.runStats.bossKillTime = killTime;
    events.push({ type: 'bossKill', killTime });
    state.boss = null;
    if (meta.endless) {
      bossSpawned = false;
      bossWarned = false;
      bossNextAt = state.time + 120;
      bossHpMulCycle *= 1.8;
      return;
    }
    state.result = 'victory';
    state.phase = 'victory';
    finalizeProgress(events);
    events.push({ type: 'victory', survivalTime: state.time, kills: state.kills, level: state.player.level });
  }

  // ---- 经验与选择 ----
  function gainXp(amount: number): void {
    const p = state.player;
    p.xp += amount;
    while (p.xp >= p.xpNext) {
      p.xp -= p.xpNext;
      p.level++;
      p.xpNext = xpNext(p.level);
      choiceQueue.push({ context: 'levelup', rare: false, evolutionWeapon: null });
    }
  }

  function openNextChoice(events: SimEvent[]): void {
    const item = choiceQueue.shift();
    if (!item) {
      state.phase = 'playing';
      state.pendingChoices = null;
      state.choicesContext = null;
      currentQueueItem = null;
      return;
    }
    currentQueueItem = item;
    state.phase = 'levelup';
    state.choicesContext = item.context;
    if (item.evolutionWeapon) {
      const w = item.evolutionWeapon;
      state.pendingChoices = [{
        kind: 'evolution', id: w, title: WEAPONS[w].evoTitle ?? WEAPONS[w].title,
        desc: `${WEAPONS[w].title} 进化为 ${WEAPONS[w].evoTitle}`,
        level: 5, nextLevel: 5, isNew: false, rarity: 'legendary', evoHint: false,
      }];
    } else {
      state.pendingChoices = buildChoices({
        weapons: state.weapons, passives: state.passives,
        unlockedWeapons, unlockedPassives, banished,
        playerLevel: state.player.level,
        choicesSinceNewPassive,
        presetWeaponIds: meta.presetWeaponIds ?? [],
        presetPassiveIds: meta.presetPassiveIds ?? [],
        rare: item.rare, rng,
      });
      const hasNewPassive = state.pendingChoices.some((o) => o.kind === 'passive' && o.isNew);
      choicesSinceNewPassive = hasNewPassive ? 0 : choicesSinceNewPassive + 1;
    }
    if (item.context === 'levelup') {
      events.push({ type: 'levelup', level: state.player.level, choices: state.pendingChoices });
    }
  }

  function applyOption(opt: ChoiceOption, events: SimEvent[]): void {
    if (opt.kind === 'weapon') {
      const id = opt.id as WeaponId;
      const owned = state.weapons.find((w) => w.id === id);
      if (owned) owned.level = Math.min(5, owned.level + 1);
      else {
        state.weapons.push({ id, level: 1, evolved: false, cooldownLeft: 0.15, cooldownTotal: 0 });
        if (!state.runStats.weaponsUsed.includes(id)) state.runStats.weaponsUsed.push(id);
      }
    } else if (opt.kind === 'passive') {
      const id = opt.id as PassiveId;
      const owned = state.passives.find((p) => p.id === id);
      if (owned) owned.level = Math.min(PASSIVES[id].max, owned.level + 1);
      else {
        state.passives.push({ id, level: 1 });
        state.runStats.passivesTaken++;
      }
      refreshMulCache();
    } else if (opt.kind === 'evolution') {
      const id = opt.id as WeaponId;
      const w = state.weapons.find((x) => x.id === id);
      if (w && !w.evolved) {
        w.evolved = true;
        state.evolvedWeapons.push(id);
        state.runStats.evolutions++;
        state.runStats.evolvedWeapons.push(id);
        events.push({ type: 'evolution', weapon: id });
      }
    } else if (opt.id === 'heal') heal(FILLER_EFFECTS.heal);
    else if (opt.id === 'stardust') bonusStardust += FILLER_EFFECTS.stardust;
    else if (opt.id === 'xpBoost') gainXp(state.player.xpNext * FILLER_EFFECTS.xpFrac);
    events.push({ type: 'choiceMade', option: opt });
  }

  function closeChoice(events: SimEvent[]): void {
    if (choiceQueue.length > 0) openNextChoice(events);
    else {
      state.phase = 'playing';
      state.pendingChoices = null;
      state.choicesContext = null;
      currentQueueItem = null;
    }
  }

  function openChest(chestPos: Vec, events: SimEvent[]): void {
    state.runStats.chestsOpened++;
    const evos = evolvableWeapons(state.weapons, state.passives);
    if (evos.length > 0) {
      const w = evos[Math.floor(rng() * evos.length)];
      events.push({ type: 'chestOpen', pos: { ...chestPos }, reward: 'evolution', weapon: w });
      choiceQueue.unshift({ context: 'chest', rare: false, evolutionWeapon: w });
    } else {
      heal(24);
      events.push({ type: 'chestOpen', pos: { ...chestPos }, reward: 'rare', weapon: '' });
      choiceQueue.unshift({ context: 'chest', rare: true, evolutionWeapon: null });
    }
    if (state.phase === 'playing') openNextChoice(events);
  }

  // ---- 剧情/NPC/随机事件（定义见 events.ts） ----
  function openNpcChoice(id: 'merchant' | 'wounded', events: SimEvent[]): void {
    const def = NPCS[id];
    state.pendingEventChoice = {
      id: def.id, title: def.title, text: def.text,
      options: def.options.map((o) => ({ ...o })),
    };
    state.phase = 'choice'; // 与 levelup 同暂停机制：step 不再推进
    choiceWaitSteps = 0;
    events.push({
      type: 'choice', id: def.id, title: def.title, text: def.text,
      options: state.pendingEventChoice.options,
    });
  }
  function payHp(amount: number): void {
    // NPC 代价不致死：血量至少留 1，抉择的代价是变弱不是暴毙
    state.player.hp = Math.max(1, state.player.hp - amount);
  }
  function applyChoiceInternal(optionId: string, auto: boolean, events: SimEvent[]): void {
    const pending = state.pendingEventChoice;
    if (!pending) return;
    let text = '';
    if (optionId === 'merchant:buy') {
      bonusStardust += NPC_EFFECTS.merchantBuyDust;
      eventDamageMul *= NPC_EFFECTS.merchantBuyDamageMul;
      text = '星核碎片融入武器，火力更盛了。';
    } else if (optionId === 'merchant:blood') {
      payHp(NPC_EFFECTS.merchantBloodHp);
      eventTakenMul *= NPC_EFFECTS.merchantBloodTakenMul;
      text = '护符贴上胸口，潮声似乎远了一点。';
    } else if (optionId === 'merchant:decline') {
      text = '商人耸耸肩，消失在星潮里。';
    } else if (optionId === 'wounded:rescue') {
      payHp(NPC_EFFECTS.woundedRescueHp);
      companionSpeedMul = NPC_EFFECTS.woundedSpeedMul;
      companionMagnetMul = NPC_EFFECTS.woundedMagnetMul;
      refreshMulCache();
      text = '他撑着站起来，为你指了一条更亮的路。';
    } else if (optionId === 'wounded:leave') {
      bonusStardust += NPC_EFFECTS.woundedLeaveDust;
      curseUntil = state.time + NPC_EFFECTS.curseSeconds;
      text = '星尘入手，身后的潮声却更凶了。';
    } else return; // 未知 id 不动状态
    state.pendingEventChoice = null;
    state.phase = 'playing';
    events.push({ type: 'choiceResolved', id: pending.id, optionId, text, auto });
    if (choiceQueue.length > 0) openNextChoice(events);
    syncViews();
  }
  function triggerRandomEvent(id: RandomEventId, events: SimEvent[]): void {
    const def = RANDOM_EVENTS[id];
    const p = state.player.pos;
    if (id === 'meteorShower') {
      meteorShowerUntil = state.time + RANDOM_EFFECTS.meteorSeconds;
      meteorShowerNextAt = state.time;
      events.push({ type: 'randomEvent', id, title: def.title, text: def.text, pos: { ...p } });
    } else if (id === 'fountain') {
      const pos = spawnPos(260, 340);
      state.eventPickup = {
        kind: 'fountain', pos, radius: RANDOM_EFFECTS.fountainRadius,
        expiresAt: state.time + RANDOM_EFFECTS.fountainSeconds,
      };
      events.push({ type: 'randomEvent', id, title: def.title, text: def.text, pos: { ...pos } });
    } else if (id === 'hunter') {
      const kind: EnemyKind = rng() < 0.5 ? 'charger' : 'brute';
      const e = spawnEnemy(kind, spawnPos(SPAWN_RING.elite[0], SPAWN_RING.elite[1]), true);
      e.hp *= RANDOM_EFFECTS.hunterHpMul;
      e.maxHp = e.hp;
      e.speed *= RANDOM_EFFECTS.hunterSpeedMul;
      e.gemValue = RANDOM_EFFECTS.hunterGem;
      e.damage += 4;
      hunterId = e.id;
      events.push({ type: 'eliteSpawn', enemyId: e.id, pos: { x: e.pos.x, y: e.pos.y }, kind });
      events.push({ type: 'randomEvent', id, title: def.title, text: def.text, pos: { x: e.pos.x, y: e.pos.y } });
    } else { // doubleXp
      state.doubleXpUntil = state.time + RANDOM_EFFECTS.doubleXpSeconds;
      events.push({ type: 'randomEvent', id, title: def.title, text: def.text, pos: { ...p } });
    }
  }
  function updateEvents(events: SimEvent[]): void {
    if (!eventsOn || !schedule || state.phase !== 'playing') return;
    const t = state.time;
    const bossAlive = enemies.some((e) => e.kind === 'boss' && !e.dead);
    // 三幕故事（横幅，不暂停；Boss 已刷出则终幕不再补发）
    for (const s of STORY) {
      if (!storyFired.has(s.id) && t >= s.at) {
        storyFired.add(s.id);
        if (!(s.id === 'preBoss' && bossAlive)) {
          events.push({ type: 'story', id: s.id, title: s.title, text: s.text });
        }
      }
    }
    // 随机事件：预警 → 触发（Boss 战中顺延，避开 Boss；顺延超 75 秒放弃）
    for (const r of randomState) {
      if (r.fired) continue;
      if (!r.warned && t >= r.at - RANDOM_EFFECTS.warningLead && !bossAlive) {
        r.warned = true;
        const def = RANDOM_EVENTS[r.id];
        events.push({ type: 'eventWarning', id: r.id, title: def.title, text: def.warning });
      }
      if (t >= r.at && !bossAlive) {
        r.fired = true;
        triggerRandomEvent(r.id, events);
      } else if (t >= r.at + 75) r.fired = true;
    }
    // 陨星雨持续落点（复用陨星预警圈/爆炸，只伤敌人，击杀照常掉宝石）
    if (t < meteorShowerUntil && t >= meteorShowerNextAt) {
      meteorShowerNextAt = t + RANDOM_EFFECTS.meteorInterval;
      const p = state.player.pos;
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * 520;
      const pos = {
        x: clamp(p.x + Math.cos(a) * r, -ARENA + 30, ARENA - 30),
        y: clamp(p.y + Math.sin(a) * r, -ARENA + 30, ARENA - 30),
      };
      meteors.push({
        id: nextId++, pos, radius: RANDOM_EFFECTS.meteorRadius,
        explodeAt: t + 0.7,
        damage: RANDOM_EFFECTS.meteorDamageBase + RANDOM_EFFECTS.meteorDamagePerSec * t,
      });
      events.push({ type: 'meteorWarning', pos: { ...pos }, radius: RANDOM_EFFECTS.meteorRadius });
    }
    // 星尘喷泉拾取/过期
    const pickup = state.eventPickup;
    if (pickup) {
      const p = state.player.pos;
      if (dist2(pickup.pos.x, pickup.pos.y, p.x, p.y) <= pickup.radius * pickup.radius) {
        state.eventPickup = null;
        gainXp(state.player.xpNext * RANDOM_EFFECTS.fountainXpFrac);
        heal(RANDOM_EFFECTS.fountainHeal);
        bonusStardust += RANDOM_EFFECTS.fountainDust;
        events.push({ type: 'eventPickup', kind: 'fountain', pos: { ...pickup.pos } });
      } else if (t >= pickup.expiresAt) {
        state.eventPickup = null;
      }
    }
    // NPC 抉择：到点且无积压升级选择、非 Boss 战才弹；拖过 455 秒放弃（不挡 Boss）
    if (choiceQueue.length === 0 && !bossAlive && t < 455) {
      if (!merchantDone && t >= schedule.merchantAt) {
        merchantDone = true;
        openNpcChoice('merchant', events);
      } else if (!woundedDone && t >= schedule.woundedAt) {
        woundedDone = true;
        openNpcChoice('wounded', events);
      }
    }
  }

  // ---- 武器开火 ----
  function fireProjectile(
    kind: ProjectileKind, angle: number, speed: number, damage: number,
    pierce: number, life: number, explodeRadius: number, weapon: WeaponId,
    targetId = -1, canSplit = false,
  ): void {
    const p = state.player.pos;
    projectiles.push({
      id: nextId++, kind,
      pos: { x: p.x, y: p.y },
      vel: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
      radius: kind === 'comet' ? 14 : 10, angle,
      damage, pierceLeft: pierce, life, hitIds: new Set(),
      targetId, explodeRadius, weapon, canSplit, dead: false,
    });
  }

  function explodeAt(pos: Vec, radius: number, baseDamage: number, source: string, events: SimEvent[]): void {
    queryBuf.length = 0;
    hash.queryCircle(pos.x, pos.y, radius + 40, queryBuf);
    for (const e of [...queryBuf]) {
      if (e.dead) continue;
      const d = Math.hypot(e.pos.x - pos.x, e.pos.y - pos.y);
      if (d <= radius + e.radius) {
        const a = Math.atan2(e.pos.y - pos.y, e.pos.x - pos.x);
        hurtEnemy(e, baseDamage, source, events, Math.cos(a), Math.sin(a), 80, true, pos);
      }
    }
  }

  function fireWeapon(w: WeaponState, events: SimEvent[]): boolean {
    const p = state.player.pos;
    const dmg = weaponDamage(w);
    const count = weaponCount(w);
    switch (w.id) {
      case 'cannon': {
        const range = WEAPONS.cannon.range[0];
        const targets = nearestEnemies(p.x, p.y, count, range);
        if (targets.length === 0) return false;
        const pierce = w.evolved ? EVOLVED.cannon.pierce : Math.round(weaponStat(WEAPONS.cannon.pierce!, w.level));
        for (let i = 0; i < count; i++) {
          const t = targets[Math.min(i, targets.length - 1)];
          const lead = 0.12;
          const a = Math.atan2(t.pos.y + t.vel.y * lead - p.y, t.pos.x + t.vel.x * lead - p.x)
            + (targets.length === 1 && count > 1 ? (i - (count - 1) / 2) * 0.07 : 0);
          fireProjectile('star', a, 720, dmg, pierce, range / 720 + 0.15,
            w.evolved ? EVOLVED.cannon.explodeRadius * rangeMul() : 0, 'cannon');
        }
        events.push({ type: 'fire', pos: { ...p }, angle: state.player.facing });
        break;
      }
      case 'scatter': {
        const targets = nearestEnemies(p.x, p.y, 1, WEAPONS.scatter.range[0] + 60);
        if (targets.length === 0) return false;
        const baseA = Math.atan2(targets[0].pos.y - p.y, targets[0].pos.x - p.x);
        const fan = (lerp(55, 70, (w.level - 1) / 4) * Math.PI) / 180;
        for (let i = 0; i < count; i++) {
          const a = baseA + (count === 1 ? 0 : -fan / 2 + (fan * i) / (count - 1)) + (rng() - 0.5) * 0.03;
          fireProjectile('pellet', a, 820, dmg, 0, WEAPONS.scatter.range[0] / 820, 0, 'scatter');
        }
        break;
      }
      case 'comets': {
        const targets = nearestEnemies(p.x, p.y, Math.max(count, 3), 470);
        if (targets.length === 0) return false;
        for (let i = 0; i < count; i++) {
          const t = targets[i % targets.length];
          const a = Math.atan2(t.pos.y - p.y, t.pos.x - p.x) + (rng() - 0.5) * 0.5;
          fireProjectile('comet', a, 430, dmg, 0, 2.2, weaponRange(w), 'comets', t.id, w.evolved);
        }
        break;
      }
      case 'nova': {
        const radius = weaponRange(w);
        events.push({ type: 'nova', pos: { ...p }, radius });
        queryBuf.length = 0;
        hash.queryCircle(p.x, p.y, radius + 40, queryBuf);
        for (const e of [...queryBuf]) {
          if (e.dead) continue;
          const d = Math.hypot(e.pos.x - p.x, e.pos.y - p.y);
          if (d <= radius + e.radius) {
            const a = Math.atan2(e.pos.y - p.y, e.pos.x - p.x);
            hurtEnemy(e, dmg, 'nova', events, Math.cos(a), Math.sin(a), 175);
          }
        }
        break;
      }
      case 'chain': {
        const first = nearestEnemies(p.x, p.y, 1, 370)[0];
        if (!first) return false;
        const jumps = count;
        const jumpRange = WEAPONS.chain.range[0];
        const decay = w.evolved ? 0 : lerp(0.12, 0.06, (w.level - 1) / 4);
        const hitSet = new Set<number>();
        const points: Vec[] = [{ ...p }];
        let cur: IEnemy | undefined = first;
        let curDmg = dmg;
        let forked = false;
        while (cur && hitSet.size < jumps) {
          hitSet.add(cur.id);
          points.push({ x: cur.pos.x, y: cur.pos.y });
          const before = cur.hp;
          hurtEnemy(cur, curDmg, 'chain', events);
          if (w.evolved && !forked && before - cur.hp > curDmg * damageMul() * 1.5) {
            forked = true;
            const branches = nearestEnemies(cur.pos.x, cur.pos.y, 4, jumpRange)
              .filter((e) => !hitSet.has(e.id)).slice(0, 2);
            for (const b of branches) {
              hitSet.add(b.id);
              points.push({ x: b.pos.x, y: b.pos.y });
              hurtEnemy(b, curDmg, 'chain', events);
            }
          }
          curDmg *= 1 - decay;
          const nexts: IEnemy[] = nearestEnemies(cur.pos.x, cur.pos.y, 6, jumpRange)
            .filter((e) => !hitSet.has(e.id) && !e.dead);
          cur = nexts[0];
        }
        events.push({ type: 'chain', points });
        break;
      }
      case 'gravity': {
        if (w.evolved) return true; // 常驻井在 updateWells 处理
        const c = densestPoint(200);
        wells.push({
          id: nextId++, pos: c, radius: weaponRange(w), evolved: false,
          dps: dmg, until: state.time + lerp(2.2, 3.2, (w.level - 1) / 4), tickT: 0,
        });
        break;
      }
      case 'meteor': {
        for (let i = 0; i < count; i++) {
          let pos: Vec;
          if (rng() < 0.7 && enemies.length > 0) {
            const c = densestPoint(300);
            pos = { x: c.x + (rng() - 0.5) * 160, y: c.y + (rng() - 0.5) * 160 };
          } else {
            pos = spawnPos(120, 420);
          }
          pos.x = clamp(pos.x, -ARENA + 40, ARENA - 40);
          pos.y = clamp(pos.y, -ARENA + 40, ARENA - 40);
          const m: IMeteor = {
            id: nextId++, pos, radius: weaponRange(w),
            explodeAt: state.time + 0.45, damage: dmg,
          };
          meteors.push(m);
          events.push({ type: 'meteorWarning', pos: { ...pos }, radius: m.radius });
        }
        break;
      }
      case 'blades':
        return true; // 持续型，updateBlades 处理
    }
    events.push({ type: 'weaponFired', weapon: w.id, pos: { ...p }, angle: state.player.facing });
    return true;
  }

  function updateBlades(dt: number, events: SimEvent[]): void {
    const w = state.weapons.find((x) => x.id === 'blades');
    if (!w) return;
    const angVel = lerp(3.4, 4.6, (w.level - 1) / 4);
    state.bladeAngle += angVel * dt;
    const p = state.player.pos;
    const dmg = weaponDamage(w);
    const bladePositions: Vec[] = [];
    if (w.evolved) {
      for (const r of EVOLVED.blades.rings) {
        const rr = r * rangeMul();
        for (let i = 0; i < EVOLVED.blades.perRing; i++) {
          const a = state.bladeAngle + (i / EVOLVED.blades.perRing) * Math.PI * 2 + (r === EVOLVED.blades.rings[1] ? 0.4 : 0);
          bladePositions.push({ x: p.x + Math.cos(a) * rr, y: p.y + Math.sin(a) * rr });
        }
      }
      // 星环圣域：圈内减速 25%
      const outer = EVOLVED.blades.rings[1] * rangeMul();
      queryBuf.length = 0;
      hash.queryCircle(p.x, p.y, outer + 40, queryBuf);
      for (const e of queryBuf) {
        if (dist2(e.pos.x, e.pos.y, p.x, p.y) <= outer * outer) e.slowUntil = state.time + 0.2;
      }
    } else {
      const n = weaponCount(w);
      const r = weaponRange(w);
      for (let i = 0; i < n; i++) {
        const a = state.bladeAngle + (i / n) * Math.PI * 2;
        bladePositions.push({ x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r });
      }
    }
    const knock = w.evolved ? 300 : 170;
    for (const bp of bladePositions) {
      queryBuf.length = 0;
      hash.queryCircle(bp.x, bp.y, 60, queryBuf);
      for (const e of [...queryBuf]) {
        if (e.dead || state.time - e.bladeHitAt < 0.32) continue;
        if (dist2(e.pos.x, e.pos.y, bp.x, bp.y) <= (34 + e.radius) * (34 + e.radius)) {
          e.bladeHitAt = state.time;
          const a = Math.atan2(e.pos.y - p.y, e.pos.x - p.x);
          hurtEnemy(e, dmg, 'blades', events, Math.cos(a), Math.sin(a), knock);
        }
      }
    }
  }

  function updateWells(dt: number, events: SimEvent[]): void {
    const gw = state.weapons.find((x) => x.id === 'gravity');
    if (gw && gw.evolved) {
      let well = wells.find((x) => x.evolved);
      if (!well) {
        well = {
          id: nextId++, pos: { ...state.player.pos }, radius: weaponRange(gw),
          evolved: true, dps: EVOLVED.gravity.dps, until: Infinity, tickT: 0,
        };
        wells.push(well);
      }
      well.radius = weaponRange(gw);
      const lag = 1 - Math.exp(-dt / 0.8);
      well.pos.x += (state.player.pos.x - well.pos.x) * lag;
      well.pos.y += (state.player.pos.y - well.pos.y) * lag;
    }
    for (let i = wells.length - 1; i >= 0; i--) {
      const well = wells[i];
      if (state.time >= well.until) { wells.splice(i, 1); continue; }
      well.tickT -= dt;
      const doTick = well.tickT <= 0;
      if (doTick) well.tickT = 0.25;
      queryBuf.length = 0;
      hash.queryCircle(well.pos.x, well.pos.y, well.radius + 40, queryBuf);
      for (const e of [...queryBuf]) {
        if (e.dead) continue;
        const dx = well.pos.x - e.pos.x; const dy = well.pos.y - e.pos.y;
        const d = Math.hypot(dx, dy);
        if (d > well.radius + e.radius) continue;
        const pull = 240 * (e.elite || e.kind === 'boss' ? 0.15 : 1) * (1 - ENEMIES[e.kind].knockResist * 0.5);
        if (d > 10) { e.kx += (dx / d) * pull * dt * 3; e.ky += (dy / d) * pull * dt * 3; }
        if (well.evolved && !e.elite && e.kind !== 'boss' && e.hp < e.maxHp * 0.15) {
          killEnemy(e, events);
        } else if (doTick) {
          hurtEnemy(e, well.dps * 0.25, 'gravity', events, 0, 0, 0, false);
        }
      }
    }
  }

  // ---- 敌人 AI ----
  function updateEnemies(dt: number, events: SimEvent[], dying: boolean): void {
    const p = state.player.pos;
    // 分离力（成对只算一次、只算玩家附近、隔步执行：性能与观感平衡）
    sepParity ^= 1;
    if (sepParity === 0) {
      const sepDt = dt * 2;
      for (const e of enemies) {
        if (e.dead || e.kind === 'boss') continue;
        if (dist2(e.pos.x, e.pos.y, p.x, p.y) > 750 * 750) continue;
        queryBuf.length = 0;
        hash.queryCircle(e.pos.x, e.pos.y, 60, queryBuf);
        for (const o of queryBuf) {
          if (o.id <= e.id || o.dead) continue;
          const dx = e.pos.x - o.pos.x; const dy = e.pos.y - o.pos.y;
          const rr = (e.radius + o.radius) * 1.15;
          const d2 = dx * dx + dy * dy;
          if (d2 > rr * rr || d2 === 0) continue;
          const d = Math.sqrt(d2);
          const eHeavy = e.elite || e.kind === 'brute';
          const oHeavy = o.elite || o.kind === 'brute' || o.kind === 'boss';
          const fe = (oHeavy && !eHeavy ? 1 : eHeavy && !oHeavy ? 0.25 : 0.6) * 55 * sepDt * 3;
          const fo = (eHeavy && !oHeavy ? 1 : oHeavy && !eHeavy ? 0.25 : 0.6) * 55 * sepDt * 3;
          e.kx += (dx / d) * fe; e.ky += (dy / d) * fe;
          o.kx -= (dx / d) * fo; o.ky -= (dy / d) * fo;
        }
      }
    }

    for (const e of enemies) {
      if (e.dead) continue;
      const dx = p.x - e.pos.x; const dy = p.y - e.pos.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / d; const uy = dy / d;
      if (((stepCount + e.id) & 3) === 0 || e.kind === 'aegis') e.facing = Math.atan2(dy, dx);
      if (e.kind === 'aegis') e.shieldAngle = e.facing;
      // 域系质变：领域内敌人减速（精英/Boss 减半）——扩散+引力场站桩控场
      let domainSlow = 1;
      if (mulCache.domainTier >= 1) {
        const t2 = mulCache.domainTier >= 2;
        const radius = t2 ? FAMILY.domain.radius2 : FAMILY.domain.radius1;
        if (d <= radius) {
          const base = t2 ? FAMILY.domain.slow2 : FAMILY.domain.slow1;
          domainSlow = (e.elite || e.kind === 'boss') ? 1 - (1 - base) / 2 : base;
        }
      }
      const slow = (state.time < e.slowUntil ? 0.75 : 1) * domainSlow
        * (0.84 + 0.16 * Math.min(state.time / 150, 1));
      let vx = 0; let vy = 0;
      e.contactCd -= dt;

      if (e.elite && e.kind !== 'charger') {
        vx = ux * e.speed * slow; vy = uy * e.speed * slow;
      } else switch (e.kind) {
        case 'skitter': {
          const s = Math.sin(state.time * (Math.PI * 2 / 0.9) + e.seedPhase);
          vx = (ux + -uy * s * 0.85) * e.speed * slow;
          vy = (uy + ux * s * 0.85) * e.speed * slow;
          break;
        }
        case 'charger': {
          e.aiT -= dt;
          if (e.aiPhase === 0) { // 追击
            vx = ux * e.speed * slow; vy = uy * e.speed * slow;
            if (d < 330 && e.aiT <= 0) { e.aiPhase = 1; e.aiT = 0.6; e.charging = true; e.dirX = ux; e.dirY = uy; }
          } else if (e.aiPhase === 1) { // 蓄力
            e.dirX = ux; e.dirY = uy;
            if (e.aiT <= 0) { e.aiPhase = 2; e.aiT = 0.55; e.charging = false; }
          } else { // 冲刺
            vx = e.dirX * 430; vy = e.dirY * 430;
            if (e.aiT <= 0) { e.aiPhase = 0; e.aiT = 2.2; }
          }
          break;
        }
        case 'spitter': {
          if (d < 160) { vx = -ux * e.speed; vy = -uy * e.speed; }
          else if (d > 320) { vx = ux * e.speed * slow; vy = uy * e.speed * slow; }
          e.aiT -= dt;
          if (!dying && e.aiT <= 0 && d < 560) {
            // 密度轮：喷吐者存活量随密度涨，酸液须限流——同屏预警圈 ≤6、
            // 240 秒后间隔 2.6→3.4 秒/伤害 22→14，否则死因被酸液包圆（实测 11/29）。
            const acidOut = hazards.reduce((n, h) => n + (h.kind === 'acid' ? 1 : 0), 0);
            if (acidOut >= 6) { e.aiT = 0.4; }
            else {
              e.aiT = state.time > 240 ? 3.4 : 2.6;
              hazards.push({
                id: nextId++, kind: 'acid',
                pos: { x: clamp(p.x, -ARENA, ARENA), y: clamp(p.y, -ARENA, ARENA) },
                radius: 72, explodeAt: state.time + 0.8,
                damage: state.time > 240 ? 14 : 22,
              });
            }
          }
          break;
        }
        case 'summoner': {
          if (d < 340) { vx = -ux * e.speed; vy = -uy * e.speed; }
          else if (d > 430) { vx = ux * e.speed * slow; vy = uy * e.speed * slow; }
          e.aiT -= dt;
          if (!dying && e.aiT <= 0) {
            e.aiT = 5;
            const summoners = enemies.reduce((n, x) => n + (x.kind === 'summoner' && !x.dead ? 1 : 0), 0);
            for (let i = 0; i < 3 && summoners <= 3 && enemies.length < enemyCap(); i++) {
              const a = rng() * Math.PI * 2;
              spawnEnemy('small', { x: e.pos.x + Math.cos(a) * 36, y: e.pos.y + Math.sin(a) * 36 });
            }
          }
          break;
        }
        case 'boss': {
          const enrage = (e.hp < e.maxHp * 0.25 ? 1.3 : 1) * Math.pow(1.14, bossEnrageStacks());
          if (state.time < bossStunUntil) { vx = 0; vy = 0; }
          else if (bossChargeT > 0) {
            bossChargeT -= dt;
            if (bossChargeT > 0.7) { vx = 0; vy = 0; e.charging = true; } // 蓄力 0.8
            else {
              e.charging = false;
              vx = e.dirX * 460; vy = e.dirY * 460;
              if (Math.abs(e.pos.x) >= ARENA - e.radius - 2 || Math.abs(e.pos.y) >= ARENA - e.radius - 2) {
                bossStunUntil = state.time + 1.2;
                bossChargeT = 0;
              }
            }
          } else {
            vx = ux * e.speed * enrage * domainSlow; vy = uy * e.speed * enrage * domainSlow;
          }
          break;
        }
        default:
          vx = ux * e.speed * slow; vy = uy * e.speed * slow;
      }

      // 远怪加速追赶：CATCHUP.start 外渐进加速、full 处达上限（离玩家越远
      // 加成越高），治怪堆屏外/前期空屏；只加速朝玩家方向的移动，
      // Boss/冲锋冲刺/后退型（spitter/summoner 拉开距离时）不吃。
      if (e.kind !== 'boss' && d > CATCHUP.start && vx * ux + vy * uy > 0) {
        const f = Math.min(1, (d - CATCHUP.start) / (CATCHUP.full - CATCHUP.start));
        const catchMul = 1 + CATCHUP.maxBonus * f;
        vx *= catchMul; vy *= catchMul;
      }
      // 击退衰减合成（合成速度封顶自身移速的 2.2 倍，冲锋/Boss 冲刺不封）
      e.kx *= Math.exp(-dt * 7); e.ky *= Math.exp(-dt * 7);
      let tx = vx + e.kx; let ty = vy + e.ky;
      const chargingFast = (e.kind === 'charger' && e.aiPhase === 2) || (e.kind === 'boss' && bossChargeT > 0 && bossChargeT <= 0.7);
      if (!chargingFast) {
        const sp = Math.hypot(tx, ty);
        const cap = Math.max(e.speed * (d > CATCHUP.start ? 3.4 : 2.2), 260);
        if (sp > cap) { tx = (tx / sp) * cap; ty = (ty / sp) * cap; }
      }
      e.vel.x = tx; e.vel.y = ty;
      e.pos.x = clamp(e.pos.x + tx * dt, -ARENA + e.radius, ARENA - e.radius);
      e.pos.y = clamp(e.pos.y + ty * dt, -ARENA + e.radius, ARENA - e.radius);
      // 实体阻挡：敌人不能叠进玩家身体，只有贴身一圈能造成接触伤害
      {
        const dx2 = e.pos.x - p.x; const dy2 = e.pos.y - p.y;
        const minD = e.radius + state.player.radius;
        const d2sq = dx2 * dx2 + dy2 * dy2;
        if (d2sq < minD * minD && d2sq > 0.01) {
          const d2 = Math.sqrt(d2sq);
          e.pos.x = p.x + (dx2 / d2) * minD;
          e.pos.y = p.y + (dy2 / d2) * minD;
        }
      }

      // 接触伤害
      if (!dying && e.contactCd <= 0 &&
        dist2(e.pos.x, e.pos.y, p.x, p.y) <= (e.radius + state.player.radius) ** 2) {
        const cause = (e.kind === 'charger' && e.aiPhase === 2) || e.kind === 'boss' ? 'charge' : 'contact';
        // 首局接触伤害前期 ×0.6 渐进恢复（frContactMul，150 秒后 =1）：
        // 新手走位失误先扣小半管血给学习机会，不许贴身两下直接进死亡簇。
        hurtPlayer(e.damage * contactMulAt(state.time) * frContactMul() * (e.kind === 'boss' ? Math.pow(1.22, bossEnrageStacks()) : 1), Math.atan2(-dy, -dx), cause, events);
        e.contactCd = 0.35;
      }
    }
    // 清理死亡
    for (let i = enemies.length - 1; i >= 0; i--) {
      if (enemies[i].dead) enemies.splice(i, 1);
    }
  }

  // Boss 狂暴计时（调优轮）：降临 50 秒后每 10 秒一层，移速/伤害/技能频率全面上涨，
  // 放风筝磨不死、贴脸站桩必死，约 11:00 前数学上必分胜负。
  function bossEnrageStacks(): number {
    if (!bossSpawned) return 0;
    return Math.max(0, Math.floor((state.time - bossSpawnTime - 50) / 10));
  }

  // ---- Boss 技能 ----
  function updateBoss(dt: number, events: SimEvent[]): void {
    const boss = enemies.find((e) => e.kind === 'boss' && !e.dead);
    if (!boss) { state.boss = null; return; }
    const frac = boss.hp / boss.maxHp;
    const phase = frac < 0.25 ? 3 : frac < 0.5 ? 2 : 1;
    if (state.boss && state.boss.phase !== phase) {
      state.boss.phase = phase;
      events.push({ type: 'bossPhase', phase });
    }
    if (state.boss) { state.boss.hp = boss.hp; state.boss.maxHp = boss.maxHp; }

    if (barrageWaves > 0) {
      barrageT -= dt;
      if (barrageT <= 0) {
        barrageT = 0.45;
        barrageWaves--;
        const offset = rng() * Math.PI * 2;
        for (let i = 0; i < 18; i++) {
          const a = offset + (i / 18) * Math.PI * 2;
          eprojs.push({
            id: nextId++, pos: { x: boss.pos.x, y: boss.pos.y },
            vel: { x: Math.cos(a) * 190, y: Math.sin(a) * 190 },
            radius: 11, damage: 16 * Math.pow(1.15, bossEnrageStacks()), life: 4, dead: false,
          });
        }
      }
    }
    if (state.time < collapseUntil) {
      const p = state.player;
      const dx = boss.pos.x - p.pos.x; const dy = boss.pos.y - p.pos.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      p.pos.x = clamp(p.pos.x + (dx / d) * 130 * dt, -ARENA + p.radius, ARENA - p.radius);
      p.pos.y = clamp(p.pos.y + (dy / d) * 130 * dt, -ARENA + p.radius, ARENA - p.radius);
    }

    bossSkillT -= dt;
    if (bossSkillT > 0 || bossChargeT > 0) return;
    bossSkillT = Math.max(2.2, (phase === 3 ? 4 : 6) - 0.35 * bossEnrageStacks());
    const skills = phase >= 2
      ? ['summon', 'charge', 'barrage', 'collapse']
      : ['summon', 'charge', 'barrage'];
    const skill = skills[bossSkillIdx % skills.length];
    bossSkillIdx++;
    if (state.boss) state.boss.skill = skill;
    events.push({ type: 'bossSkill', skill, pos: { x: boss.pos.x, y: boss.pos.y } });
    const p = state.player.pos;
    if (skill === 'summon') {
      for (let i = 0; i < 16 && enemies.length < enemyCap(); i++) {
        const a = (i / 16) * Math.PI * 2;
        spawnEnemy(i % 2 === 0 ? 'skitter' : 'charger',
          { x: boss.pos.x + Math.cos(a) * 120, y: boss.pos.y + Math.sin(a) * 120 });
      }
    } else if (skill === 'charge') {
      const dx = p.x - boss.pos.x; const dy = p.y - boss.pos.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      boss.dirX = dx / d; boss.dirY = dy / d;
      bossChargeT = 1.5; // 0.8 蓄力 + 0.7 冲刺
    } else if (skill === 'barrage') {
      barrageWaves = 3; barrageT = 0;
    } else if (skill === 'collapse') {
      collapseUntil = state.time + 2;
      for (let i = 0; i < 5; i++) {
        hazards.push({
          id: nextId++, kind: 'bossRing',
          pos: { x: clamp(p.x + (rng() - 0.5) * 360, -ARENA, ARENA), y: clamp(p.y + (rng() - 0.5) * 360, -ARENA, ARENA) },
          radius: 72, explodeAt: state.time + 0.9, damage: 20,
        });
      }
    }
  }

  // ---- 排期：刷怪/精英/大场面/Boss ----
  function updateSchedule(dt: number, events: SimEvent[]): void {
    const t = state.time;
    const bossAlive = enemies.some((e) => e.kind === 'boss' && !e.dead);
    const spawnPaused = t >= bossNextAt - 3 && t < bossNextAt && !bossSpawned;

    if (!spawnPaused) {
      // 供给预算制：刷怪速率即击杀速率上限。预算按速率累积，只补到保底存活量，
      // 预算封顶防囤积爆发；旧版补刷限速公式写错导致供给 3 倍。
      // 后期（240 秒后）加缺口加速：存活被清到保底以下越多、回填越快，
      // 清屏爆发后 3–4 秒怪群重新压上来，而不是空跑十几秒等细雨补满。
      const cursed = t < curseUntil; // 不救守卫者的怨念：下一波更强
      // 首局供给与保底存活量同乘 frSpawnMul（前期 ×0.72→150 秒 =1）：
      // 只压供给不压保底，预算一攒满仍会补到原保底量，减压是假的；
      // 诅咒加量是玩家选择代价，不吃首局折扣。
      state.minAlive = Math.round(minAliveAt(t) * frSpawnMul()) + (cursed ? NPC_EFFECTS.curseMinAlive : 0);
      if (bossAlive) state.minAlive = Math.min(state.minAlive, LATE_DENSITY.bossMinAlive);
      const alive = enemies.length - (bossAlive ? 1 : 0);
      const deficit = state.minAlive - alive;
      let rate = spawnRateAt(t) * diff.spawnMul * frSpawnMul()
        * (bossAlive ? LATE_DENSITY.bossAddRateMul : 1)
        * (cursed ? NPC_EFFECTS.curseSpawnMul : 1);
      if (t >= LATE_DENSITY.fromSec && deficit > 0) {
        rate *= 1 + LATE_DENSITY.deficitSurge * clamp(deficit / Math.max(1, state.minAlive), 0, 1);
      }
      spawnBudget = Math.min(spawnBudget + rate * dt, rate * 2.5 + 10);
      if (deficit > 0 && spawnBudget >= 1) {
        const n = Math.min(Math.floor(spawnBudget), deficit, enemyCap() - enemies.length);
        if (n > 0) {
          spawnBudget -= n;
          if (t >= EARLY_DENSITY.packFromSec) {
            // 成群进场（60 秒起，210 秒后群更大）：攒满一群（或攒批超时）整群同方向刷出
            const packSize = t >= LATE_DENSITY.fromSec ? LATE_DENSITY.packSize : EARLY_DENSITY.packSize;
            if (packQueue === 0) packQueueSince = t;
            packQueue += n;
            if (packQueue >= packSize || t - packQueueSince > 0.35) {
              spawnPack(packQueue);
              packQueue = 0;
            }
          } else {
            spawnBatch(n);
          }
        }
      } else if (packQueue > 0 && t - packQueueSince > 0.35) {
        spawnPack(packQueue); // 已达保底也把攒的半群放完，不囤怪
        packQueue = 0;
      }
    }

    if (!bruteForced && t >= 115) { // 重锤展示错开 90 秒星潮
      bruteForced = true;
      spawnEnemy('brute', spawnPos(SPAWN_RING.ring[0], SPAWN_RING.ring[1]));
    }

    // 精英（Boss 战停刷）：提前 2.5 秒预警，刷在 SPAWN_RING.elite 外给走位空间；
    // 首只精英（60 秒，首局推迟到 75 秒）只出追击/疾行，不许重锤精英当头一棒。
    if (!bossAlive && eliteWarnedAt !== eliteNextAt && t >= eliteNextAt - 2.5 && t < eliteNextAt) {
      eliteWarnedAt = eliteNextAt;
      events.push({ type: 'eliteWarning' });
    }
    if (!bossAlive && t >= eliteNextAt && t < BOSS_TIME + (meta.endless ? Infinity : 0)) {
      const firstElite = eliteNextAt <= firstEliteAt;
      // 第二只精英恒定 150 秒：减压只挪第一只，150 秒后排期与正常局一致
      // （旧公式 60+max(间隔,90)=150，此处写死同值，免首局 75+90 把优惠拖过 150 秒）。
      eliteNextAt = firstElite ? 150 : eliteNextAt + diff.eliteInterval;
      const pool: EnemyKind[] = firstElite
        ? ['chaser', 'skitter']
        : ['chaser', 'skitter', 'brute', 'charger', 'splitter'];
      const kinds = pool.filter((k) => t >= ENEMIES[k].mixStart);
      const kind = kinds[Math.floor(rng() * kinds.length)] ?? 'chaser';
      // 前 3 局首只精英血量按强度打折（全额 ×0.7）：玩家多半只有 2 把武器，
      // 教学战要打得动、拿得到宝箱
      const e = spawnEnemy(kind, spawnPos(SPAWN_RING.elite[0], SPAWN_RING.elite[1]), true,
        firstElite ? earlyRunFirstEliteHpMul(relief) : 1);
      events.push({ type: 'eliteSpawn', enemyId: e.id, pos: { x: e.pos.x, y: e.pos.y }, kind });
    }

    // 大场面
    while (bigEventIdx < BIG_EVENTS.length) {
      const [at, kind, param] = BIG_EVENTS[bigEventIdx];
      if (t >= at - 1.5 && bigWarnedIdx < bigEventIdx && t < at) {
        bigWarnedIdx = bigEventIdx;
        if (kind === 'ring') events.push({ type: 'ringWarning', count: param });
        else events.push({ type: 'tideWarning', direction: tideDirection(), sides: param });
      }
      if (t < at) break;
      bigEventIdx++;
      if (bossAlive) continue; // Boss 战星潮改 Boss 技能
      if (kind === 'ring') {
        // 环形包围：以低血怪群为主体（包围压迫→成片清掉的翻盘节拍），
        // 每 6 只混 1 冲锋者逼走位、后期每 12 只混 1 坦克当锚点；
        // 旧版全 pickKind 随机坦克混编，环形只剩打不动、清不掉。
        for (let i = 0; i < param && enemies.length < enemyCap(); i++) {
          const a = (i / param) * Math.PI * 2;
          const k: EnemyKind = t >= 300 && i % 12 === 6 ? (rng() < 0.5 ? 'brute' : 'aegis')
            : i % 6 === 3 ? 'charger'
            : t >= 90 ? pickPackKind() : pickKind();
          spawnEnemy(k, spawnPos(SPAWN_RING.ring[0], SPAWN_RING.ring[1], a));
        }
      } else if (kind === 'vacuumOrTide' && gems.length > 120) {
        for (const g of gems) g.vacuum = true;
        events.push({ type: 'vacuumStart', gemCount: gems.length });
      } else {
        // 星潮：param 侧成排压上。5:00 后每侧 28 只（7:00 后 34 只）低血怪群
        // + 2 只坦克前排先到（半径更近）当盾墙：先被压住几秒，盾墙破了
        // 后面怪群成片倒下——压迫→爆发的翻盘形状，而不是均匀细雨。
        // 前 3 局 45 秒星潮按强度减量（全额约半 14→7 只 + 侧翼 2→1）：
        // 42–64 秒死亡簇正是这波星潮撞上单武器期；只减这一波，90 秒起照常。
        const tideMul = at === 45 ? earlyRunTide45Mul(relief) : 1;
        const perSide = Math.round((t >= 420 ? 34 : t >= 300 ? 28 : 14) * tideMul);
        const flankers = Math.max(1, Math.round(2 * tideMul));
        const baseDir = tideDirection();
        for (let s = 0; s < param; s++) {
          const dir = baseDir + (s * Math.PI * 2) / param;
          if (t >= 300) {
            for (let i = 0; i < 2 && enemies.length < enemyCap(); i++) {
              spawnEnemy(rng() < 0.5 ? 'brute' : 'aegis',
                spawnPos(400, 445, dir + (i === 0 ? -0.18 : 0.18)));
            }
          }
          for (let i = 0; i < perSide && enemies.length < enemyCap(); i++) {
            const spread = (i / perSide - 0.5) * 1.1;
            spawnEnemy(t >= 90 ? pickPackKind() : pickKind(),
              spawnPos(SPAWN_RING.tide[0], SPAWN_RING.tide[1], dir + spread));
          }
          for (let i = 0; i < flankers && enemies.length < enemyCap(); i++) {
            spawnEnemy(t >= ENEMIES.charger.mixStart ? 'charger' : 'skitter', spawnPos(SPAWN_RING.tide[0], SPAWN_RING.tide[1], dir + (rng() - 0.5) * 0.6));
          }
          if (t >= 240 && enemies.length < enemyCap()) { // 召唤者星潮预览错开 debut 270 前一档
            spawnEnemy('summoner', spawnPos(SPAWN_RING.tide[0], SPAWN_RING.tide[1], dir));
          }
        }
      }
    }

    // Boss
    if (!bossSpawned && !bossWarned && t >= bossNextAt - 3) {
      bossWarned = true;
      events.push({ type: 'bossWarning' });
    }
    if (!bossSpawned && t >= bossNextAt) {
      bossSpawned = true;
      // 精英猎手未杀则在 Boss 登场时退走，不叠 Boss 战
      if (hunterId >= 0) {
        const hi = enemies.findIndex((e) => e.id === hunterId);
        if (hi >= 0) enemies.splice(hi, 1);
        hunterId = -1;
      }
      bossSpawnTime = t;
      bossSkillT = 5;
      const pos = spawnPos(520, 520);
      const boss = spawnEnemy('boss', pos);
      state.boss = { enemyId: boss.id, hp: boss.hp, maxHp: boss.maxHp, phase: 1, skill: '' };
      events.push({ type: 'bossSpawn', enemyId: boss.id, pos: { x: boss.pos.x, y: boss.pos.y } });
    }
  }
  let cachedTideDir = 0;
  function tideDirection(): number {
    // 预警与实际来袭同方向：按大场面序号确定性生成
    cachedTideDir = (bigEventIdx * 2.39996) % (Math.PI * 2);
    return cachedTideDir;
  }

  // ---- 弹道/宝石/陨星/危险区 ----
  function updateProjectiles(dt: number, events: SimEvent[]): void {
    for (const pr of projectiles) {
      if (pr.dead) continue;
      pr.life -= dt;
      if (pr.life <= 0) { pr.dead = true; continue; }
      if (pr.kind === 'comet' || pr.kind === 'smallComet') {
        let target = enemies.find((e) => e.id === pr.targetId && !e.dead);
        if (!target) {
          target = nearestEnemies(pr.pos.x, pr.pos.y, 1, 700)[0];
          if (target) pr.targetId = target.id;
        }
        if (target) {
          const want = Math.atan2(target.pos.y - pr.pos.y, target.pos.x - pr.pos.x);
          let d = want - pr.angle;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          pr.angle += clamp(d, -5.5 * dt, 5.5 * dt);
          const speed = Math.hypot(pr.vel.x, pr.vel.y);
          pr.vel.x = Math.cos(pr.angle) * speed;
          pr.vel.y = Math.sin(pr.angle) * speed;
        }
      }
      pr.pos.x += pr.vel.x * dt;
      pr.pos.y += pr.vel.y * dt;
      if (Math.abs(pr.pos.x) > ARENA + 60 || Math.abs(pr.pos.y) > ARENA + 60) { pr.dead = true; continue; }
      queryBuf.length = 0;
      hash.queryCircle(pr.pos.x, pr.pos.y, pr.radius + 70, queryBuf);
      for (const e of [...queryBuf]) {
        if (e.dead || pr.hitIds.has(e.id)) continue;
        if (dist2(e.pos.x, e.pos.y, pr.pos.x, pr.pos.y) > (e.radius + pr.radius) ** 2) continue;
        pr.hitIds.add(e.id);
        const a = Math.atan2(pr.vel.y, pr.vel.x);
        if (pr.explodeRadius > 0) {
          explodeAt(pr.pos, pr.explodeRadius, pr.damage, pr.weapon, events);
          if (pr.canSplit) {
            const targets = nearestEnemies(pr.pos.x, pr.pos.y, 2, 520);
            for (const t of targets) {
              const sa = Math.atan2(t.pos.y - pr.pos.y, t.pos.x - pr.pos.x);
              projectiles.push({
                id: nextId++, kind: 'smallComet',
                pos: { x: pr.pos.x, y: pr.pos.y },
                vel: { x: Math.cos(sa) * 460, y: Math.sin(sa) * 460 },
                radius: 10, angle: sa, damage: EVOLVED.comets.splitDamage,
                pierceLeft: 0, life: 1.6, hitIds: new Set(), targetId: t.id,
                explodeRadius: 60, weapon: 'comets', canSplit: false, dead: false,
              });
            }
          }
          pr.dead = true;
          break;
        }
        hurtEnemy(e, pr.damage, pr.weapon, events, Math.cos(a), Math.sin(a), 55, true, pr.pos);
        if (pr.pierceLeft > 0) pr.pierceLeft--;
        else { pr.dead = true; break; }
      }
    }
    for (let i = projectiles.length - 1; i >= 0; i--) {
      if (projectiles[i].dead) projectiles.splice(i, 1);
    }
    // 敌方弹幕
    const p = state.player;
    for (const ep of eprojs) {
      if (ep.dead) continue;
      ep.life -= dt;
      ep.pos.x += ep.vel.x * dt;
      ep.pos.y += ep.vel.y * dt;
      if (ep.life <= 0 || Math.abs(ep.pos.x) > ARENA + 40 || Math.abs(ep.pos.y) > ARENA + 40) { ep.dead = true; continue; }
      if (dist2(ep.pos.x, ep.pos.y, p.pos.x, p.pos.y) <= (ep.radius + p.radius) ** 2) {
        ep.dead = true;
        hurtPlayer(ep.damage, Math.atan2(ep.vel.y, ep.vel.x), 'bullet', events);
      }
    }
    for (let i = eprojs.length - 1; i >= 0; i--) if (eprojs[i].dead) eprojs.splice(i, 1);
    // 陨星
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      if (state.time >= m.explodeAt) {
        meteors.splice(i, 1);
        events.push({ type: 'meteorHit', pos: { ...m.pos }, radius: m.radius });
        explodeAt(m.pos, m.radius, m.damage, 'meteor', events);
      }
    }
    // 危险区（酸液/Boss 预警圈）
    for (let i = hazards.length - 1; i >= 0; i--) {
      const h = hazards[i];
      if (state.time >= h.explodeAt) {
        hazards.splice(i, 1);
        if (dist2(h.pos.x, h.pos.y, p.pos.x, p.pos.y) <= (h.radius + p.radius * 0.5) ** 2) {
          hurtPlayer(h.damage, Math.atan2(p.pos.y - h.pos.y, p.pos.x - h.pos.x), 'acid', events);
        }
      }
    }
  }

  function updateGems(dt: number, events: SimEvent[]): void {
    const p = state.player;
    const magnet = magnetRadius();
    const magnet2 = magnet * magnet;
    const pickupR = PLAYER.pickup + 14;
    for (const g of gems) {
      if (g.dead) continue;
      const dx = p.pos.x - g.pos.x; const dy = p.pos.y - g.pos.y;
      const d2 = dx * dx + dy * dy;
      // 宝石超时回流（构筑平衡轮）：落下 12 秒未捡的宝石开始向玩家漂移、越漂越快。
      // 磁吸（域系）只赢升级时序，不再垄断经验总量——力/速系风筝漏捡的宝石
      // 迟到但不消失，经验雪球从「域系专属」变成「全系保底」。
      const age = state.time - g.bornAt;
      const drift = !g.vacuum && age > 12;
      if (drift) g.drifted = true; // 回流宝石经验减半：磁吸赢时序+全额，回流只保底不喂满
      if (!g.vacuum && !drift && d2 > 1000 * 1000) continue;
      if (g.vacuum || drift || d2 < magnet2) {
        const d = Math.sqrt(d2) || 1;
        // 磁吸加速曲线：边缘慢启动、越近越快（GEM_MAGNET.edgeSpeed→nearSpeed），
        // 速度平滑逼近不瞬移；回流漂移速度封顶低于磁吸近身速度
        const speed = g.vacuum
          ? GEM_MAGNET.vacuumSpeed
          : drift && d2 >= magnet2
            ? Math.min(540, 200 + (age - 12) * 45)
            : GEM_MAGNET.edgeSpeed + (GEM_MAGNET.nearSpeed - GEM_MAGNET.edgeSpeed)
              * Math.pow(1 - Math.min(1, d / magnet), GEM_MAGNET.curve);
        const k = 1 - Math.exp(-dt * 9);
        g.vx += ((dx / d) * speed - g.vx) * k;
        g.vy += ((dy / d) * speed - g.vy) * k;
      } else {
        g.vx *= Math.exp(-dt * 6); g.vy *= Math.exp(-dt * 6);
      }
      g.pos.x += g.vx * dt;
      g.pos.y += g.vy * dt;
      if (d2 < pickupR * pickupR) {
        g.dead = true;
        state.runStats.gemsPicked++;
        const comboBonus = state.combo >= 150 ? 1.2 : state.combo >= 50 ? 1.1 : 1;
        // 首局宝石经验 ×1.6（120 秒前全额、150 秒回落到 1，frXpMul）：
        // 供给减量会连带少掉宝石，×1.35 时净经验 ≈0.72×1.35≈1、构筑
        // 没比原来强，优惠一结束就倒在 150 秒精英；×1.6 才真正提前成形。
        const xpGain = g.value * (g.drifted ? 0.85 : 1) * comboBonus * (1 + PASSIVE_EFFECTS.fieldXp * passiveLevel('field')) * (shop.xpMul ?? 1)
          * frXpMul()
          * (state.time < state.doubleXpUntil ? 2 : 1); // 星辉共鸣双倍经验
        gainXp(xpGain);
        events.push({ type: 'gemPickup', pos: { x: g.pos.x, y: g.pos.y }, value: g.value });
        if (characterId === 'gravityPriest') {
          queryBuf.length = 0;
          hash.queryCircle(p.pos.x, p.pos.y, 130, queryBuf);
          for (const e of [...queryBuf]) {
            if (!e.dead && dist2(e.pos.x, e.pos.y, p.pos.x, p.pos.y) <= 130 * 130) {
              hurtEnemy(e, 10, 'field', events);
            }
          }
        }
      }
    }
    for (let i = gems.length - 1; i >= 0; i--) if (gems[i].dead) gems.splice(i, 1);
    // 宝箱拾取
    for (let i = state.chests.length - 1; i >= 0; i--) {
      const c = state.chests[i];
      if (dist2(c.pos.x, c.pos.y, p.pos.x, p.pos.y) <= 44 * 44) {
        state.chests.splice(i, 1);
        openChest(c.pos, events);
        break;
      }
    }
  }

  // ---- 进度判定 ----
  function progressContext() {
    return {
      characterId, difficultyId,
      survivalTime: state.time, kills: state.kills,
      level: state.player.level,
      victory: state.result === 'victory',
      run: state.runStats,
      weaponCount: state.weapons.length,
      weaponsMaxed: state.weapons.filter((w) => w.level >= 5).length,
      passiveCount: state.passives.length,
    };
  }
  function checkProgress(events: SimEvent[], final = false): void {
    const ctx = progressContext();
    const alreadyU = [...(meta.unlockedIds ?? []), ...state.newUnlocks];
    // 解锁节奏闸（调优轮）：每局最多新解锁 2 条（按链序），其余条件保留到后续局
    // 重新判定——首局 2–3 条、前 10 局每局至少一条，不再一局解锁半条链。
    for (const id of evaluateUnlocks(meta.lifetime ?? {}, alreadyU, ctx)) {
      if (state.newUnlocks.length >= 2) break;
      state.newUnlocks.push(id);
      events.push({ type: 'unlockProgress', unlockId: id });
    }
    const alreadyA = [...(meta.achievementsDone ?? []), ...state.newAchievements];
    for (const a of evaluateAchievements(meta.lifetime ?? {}, alreadyA, ctx)) {
      state.newAchievements.push(a.id);
      events.push({ type: 'achievement', achievementId: a.id, title: a.title, reward: a.reward });
    }
    void final;
  }
  function finalizeProgress(events: SimEvent[]): void { checkProgress(events, true); }

  function updateStardust(): void {
    const d = state.stardustDetail;
    d.kills = state.kills / 24;
    d.survival = state.time / 6;
    d.elites = state.runStats.elitesKilled * 6;
    d.boss = bossKills * 80;
    d.skips = skips * SKIP_STARDUST;
    // 保底（QA 复打 P1）：按存活时间下限 0.95 星尘/秒，2 分钟局至少约 114；
    // 首局加成 +60。保底差额计入 bonus 明细，结算面板可见。
    const floorDust = state.time * 0.95;
    const firstRunBonus = firstRun ? 60 : 0;
    const raw = (d.kills + d.survival + d.elites + d.boss + d.skips) * diff.stardustMul;
    d.total = Math.max(Math.floor(raw), Math.floor(floorDust)) + bonusStardust + firstRunBonus;
    d.bonus = d.total - Math.floor(raw);
    state.stardust = d.total;
  }

  function syncViews(): void {
    const pv = state.projectiles;
    pv.length = projectiles.length;
    for (let i = 0; i < projectiles.length; i++) {
      const pr = projectiles[i];
      if (pv[i]) { pv[i].id = pr.id; pv[i].kind = pr.kind; pv[i].pos = pr.pos; pv[i].vel = pr.vel; pv[i].radius = pr.radius; pv[i].angle = pr.angle; }
      else pv[i] = { id: pr.id, kind: pr.kind, pos: pr.pos, vel: pr.vel, radius: pr.radius, angle: pr.angle };
    }
    const ev = state.enemyProjectiles;
    ev.length = eprojs.length;
    for (let i = 0; i < eprojs.length; i++) {
      const ep = eprojs[i];
      if (ev[i]) { ev[i].id = ep.id; ev[i].pos = ep.pos; ev[i].vel = ep.vel; ev[i].radius = ep.radius; ev[i].damage = ep.damage; }
      else ev[i] = { id: ep.id, pos: ep.pos, vel: ep.vel, radius: ep.radius, damage: ep.damage };
    }
    const s = state.player.stats;
    s.damageMul = damageMul();
    s.cooldownMul = cooldownMul();
    s.rangeMul = rangeMul();
    s.critChance = critChance();
    s.critDamageMul = critDamageMul();
    s.moveSpeed = moveSpeed();
    s.magnetRadius = magnetRadius();
    for (const w of state.weapons) w.cooldownTotal = weaponCooldown(w);
    updateStardust();
  }

  // ---- 初始化 ----
  state.weapons.push({ id: startWeapon, level: 1, evolved: false, cooldownLeft: 0.2, cooldownTotal: 0 });
  state.runStats.weaponsUsed.push(startWeapon);
  if (meta.debugBuild) {
    for (const bw of meta.debugBuild.weapons ?? []) {
      const owned = state.weapons.find((w) => w.id === bw.id);
      if (owned) { owned.level = bw.level; owned.evolved = !!bw.evolved; }
      else {
        state.weapons.push({ id: bw.id, level: bw.level, evolved: !!bw.evolved, cooldownLeft: 0.2, cooldownTotal: 0 });
        if (!state.runStats.weaponsUsed.includes(bw.id)) state.runStats.weaponsUsed.push(bw.id);
      }
      if (bw.evolved && !state.evolvedWeapons.includes(bw.id)) state.evolvedWeapons.push(bw.id);
    }
    for (const bp of meta.debugBuild.passives ?? []) {
      state.passives.push({ id: bp.id, level: bp.level });
    }
  }
  refreshMulCache();
  if (state.time === 0) {
    // 开局环绕怪群也吃供给折扣（全额 14→10 只）：不减的话保底量压了、
    // 第一屏仍是满编包围，减压从第一秒就漏气。
    const opening = Math.round(14 * earlyRunSpawnMulAt(0, relief));
    for (let i = 0; i < opening; i++) {
      const a = (i / opening) * Math.PI * 2 + rng() * 0.3;
      spawnEnemy('chaser', spawnPos(320, 440, a));
    }
  }
  if (meta.startChest) {
    state.chests.push({ id: nextId++, pos: { x: 70, y: 0 } });
  }
  // 排期指针按 debugStartTime 快进
  while (bigEventIdx < BIG_EVENTS.length && BIG_EVENTS[bigEventIdx][0] <= state.time) bigEventIdx++;
  bigWarnedIdx = bigEventIdx - 1;
  // 事件排期同样按 debugStartTime 快进（已过的不补发）
  if (schedule) {
    for (const s of STORY) if (s.at <= state.time) storyFired.add(s.id);
    if (schedule.merchantAt <= state.time) merchantDone = true;
    if (schedule.woundedAt <= state.time) woundedDone = true;
    for (const r of randomState) if (r.at <= state.time) { r.warned = true; r.fired = true; }
  }
  if (state.time >= 115) bruteForced = true;
  // 减压局且还没到推迟后的首精英时刻：定在该时刻；debug 跳时已过则按常规排期，不补刷
  eliteNextAt = relief > 0 && state.time < firstEliteAt
    ? firstEliteAt
    : Math.max(60, Math.ceil(state.time / diff.eliteInterval) * diff.eliteInterval);
  if (state.time >= BOSS_TIME) { bossNextAt = state.time + 3; }
  const freeN = (meta.freeChoices ?? 0) + (meta.freeStartUpgrade ? 1 : 0);
  for (let i = 0; i < freeN; i++) choiceQueue.push({ context: 'free', rare: false, evolutionWeapon: null });
  if (meta.startXp) gainXp(meta.startXp);
  if (choiceQueue.length > 0) {
    const ev: SimEvent[] = [];
    openNextChoice(ev);
  }
  syncViews();

  // ---- 主步进 ----
  function step(dtRaw: number, input: InputState): SimEvent[] {
    const events: SimEvent[] = [];
    if (state.phase === 'choice') {
      // NPC 抉择暂停（同 levelup）；UI 约 30 秒不选则兜底选默认项，防未接线软锁
      if (++choiceWaitSteps > 1800 && state.pendingEventChoice) {
        const pending = state.pendingEventChoice;
        let defId = NPCS[pending.id as 'merchant' | 'wounded'].defaultOptionId;
        if (pending.id === 'wounded' && state.player.hp < state.player.maxHp * 0.35) {
          defId = 'wounded:leave'; // 残血不硬救
        }
        applyChoiceInternal(defId, true, events);
      }
      return events;
    }
    if (state.phase === 'levelup' || state.phase === 'dead' || state.phase === 'victory') return events;
    const dt = clamp(dtRaw, 0, 1 / 30);
    if (dt <= 0) return events;

    if (state.phase === 'dying') {
      dyingT -= dt;
      const wdt = dt * 0.2;
      hash.clear();
      for (const e of enemies) hash.insert(e);
      updateEnemies(wdt, events, true);
      updateProjectiles(wdt, events);
      syncViews();
      if (dyingT <= 0) {
        state.phase = 'dead';
        finalizeProgress(events);
        events.push({ type: 'death', survivalTime: state.time, kills: state.kills, level: state.player.level });
        if (!adReviveUsed) events.push({ type: 'adReviveOffer' });
      }
      return events;
    }

    state.time += dt;
    stepCount++;
    const p = state.player;

    // 玩家移动与冲刺
    const mag = Math.hypot(input.moveX, input.moveY);
    const mx = mag > 1 ? input.moveX / mag : input.moveX;
    const my = mag > 1 ? input.moveY / mag : input.moveY;
    const moving = mag > 0.05;
    stillT = moving ? 0 : stillT + dt;
    state.dashCooldown = Math.max(0, state.dashCooldown - dt);
    if (input.dash) dashBufferT = 0.15;
    else dashBufferT = Math.max(0, dashBufferT - dt);
    if ((input.dash || dashBufferT > 0) && state.dashCooldown <= 0 && dashT <= 0) {
      dashBufferT = 0;
      dashT = PLAYER.dashTime;
      // 三系共鸣：冲刺冷却 ×0.75（混搭流的机动身份）
      state.dashCooldown = state.dashCooldownMax * (mulCache.resonance ? FAMILY.resonance.dashCdMul : 1)
        * (mulCache.tempoTier >= 2 ? FAMILY.tempo.dashCdMul2
          : mulCache.tempoTier >= 1 ? FAMILY.tempo.dashCdMul1 : 1);
      if (moving) { dashDirX = mx / Math.max(mag, 0.001) * Math.min(mag, 1); dashDirY = my / Math.max(mag, 0.001) * Math.min(mag, 1); }
      else { dashDirX = Math.cos(p.facing); dashDirY = Math.sin(p.facing); }
      const dl = Math.max(0.001, Math.hypot(dashDirX, dashDirY));
      dashDirX /= dl; dashDirY /= dl;
      p.invulnUntil = Math.max(p.invulnUntil, state.time + PLAYER.dashInvuln);
      events.push({ type: 'dash', pos: { ...p.pos }, angle: Math.atan2(dashDirY, dashDirX) });
    }
    if (dashT > 0) {
      dashT -= dt;
      p.vel.x = dashDirX * PLAYER.dashSpeed;
      p.vel.y = dashDirY * PLAYER.dashSpeed;
    } else {
      p.vel.x = mx * moveSpeed();
      p.vel.y = my * moveSpeed();
    }
    p.pos.x = clamp(p.pos.x + p.vel.x * dt, -ARENA + p.radius, ARENA - p.radius);
    p.pos.y = clamp(p.pos.y + p.vel.y * dt, -ARENA + p.radius, ARENA - p.radius);
    if (moving) p.facing = Math.atan2(my, mx);

    // 守卫护盾 / 回复
    if (characterId === 'guardian' && !p.shield) {
      shieldT += dt;
      if (shieldT >= (meta.guardianAwakened ? GUARDIAN_SHIELD_AWAKENED_SECONDS : GUARDIAN_SHIELD_SECONDS)) { p.shield = true; shieldT = 0; }
    }
    if ((shop.regen ?? 0) > 0) heal((shop.regen ?? 0) * dt);
    if (p.hp < p.maxHp * 0.1) {
      state.runStats.lowHpTime += dt;
      state.runStats.lowHpStreak += dt;
    } else state.runStats.lowHpStreak = 0;

    // 连杀计时
    if (state.combo > 0) {
      state.comboTimer -= dt;
      if (state.comboTimer <= 0) { state.combo = 0; state.comboShockwaveNext = 100; }
    }

    updateSchedule(dt, events);
    hash.clear();
    for (const e of enemies) hash.insert(e);

    // 武器
    const cdRate = characterId === 'cometHunter' && moving ? 1 / 0.75 : 1;
    for (const w of state.weapons) {
      if (w.id === 'blades') continue;
      w.cooldownLeft -= dt * cdRate;
      if (w.cooldownLeft <= 0) {
        if (fireWeapon(w, events)) w.cooldownLeft = weaponCooldown(w);
        else w.cooldownLeft = 0.1;
      }
    }
    updateBlades(dt, events);
    updateWells(dt, events);
    updateProjectiles(dt, events);
    updateEnemies(dt, events, false);
    updateBoss(dt, events);
    updateGems(dt, events);
    updateEvents(events);

    // 里程碑与进度（每秒）
    milestoneT -= dt;
    if (milestoneT <= 0) {
      milestoneT = 0.5;
      for (const [id, test] of milestoneDefs) {
        if (!state.milestones.includes(id) && test()) {
          state.milestones.push(id);
          events.push({ type: 'milestone', id });
        }
      }
    }
    progressT -= dt;
    if (progressT <= 0) { progressT = 1; checkProgress(events); }

    syncViews();
    if (state.phase === 'playing' && choiceQueue.length > 0) openNextChoice(events);
    return events;
  }

  // ---- 选择 API ----
  function chooseOption(index: number): SimEvent[] {
    const events: SimEvent[] = [];
    if (state.phase !== 'levelup' || !state.pendingChoices) return events;
    const opt = state.pendingChoices[index];
    if (!opt) return events;
    applyOption(opt, events);
    closeChoice(events);
    syncViews();
    return events;
  }
  function reroll(): SimEvent[] {
    if (state.phase !== 'levelup' || !currentQueueItem || currentQueueItem.evolutionWeapon) return [];
    if (state.rerollsLeft <= 0) return [];
    state.rerollsLeft--;
    state.pendingChoices = buildChoices({
      weapons: state.weapons, passives: state.passives,
      unlockedWeapons, unlockedPassives, banished,
      playerLevel: state.player.level, choicesSinceNewPassive,
      presetWeaponIds: meta.presetWeaponIds ?? [],
      presetPassiveIds: meta.presetPassiveIds ?? [],
      rare: currentQueueItem.rare, rng,
    });
    return [];
  }
  function banish(index: number): SimEvent[] {
    if (state.phase !== 'levelup' || !state.pendingChoices || !currentQueueItem) return [];
    if (currentQueueItem.evolutionWeapon || state.banishesLeft <= 0) return [];
    const opt = state.pendingChoices[index];
    if (!opt || opt.kind === 'filler') return [];
    banished.add(opt.id);
    state.banishesLeft--;
    state.pendingChoices = buildChoices({
      weapons: state.weapons, passives: state.passives,
      unlockedWeapons, unlockedPassives, banished,
      playerLevel: state.player.level, choicesSinceNewPassive,
      presetWeaponIds: meta.presetWeaponIds ?? [],
      presetPassiveIds: meta.presetPassiveIds ?? [],
      rare: currentQueueItem.rare, rng,
    });
    return [];
  }
  function skip(): SimEvent[] {
    const events: SimEvent[] = [];
    if (state.phase !== 'levelup' || !currentQueueItem || currentQueueItem.context === 'chest') return events;
    skips++;
    closeChoice(events);
    syncViews();
    return events;
  }
  function adRevive(): SimEvent[] {
    const events: SimEvent[] = [];
    if (adReviveUsed || (state.phase !== 'dying' && state.phase !== 'dead')) return events;
    adReviveUsed = true;
    state.phase = 'playing';
    state.result = null;
    state.player.hp = state.player.maxHp * 0.6;
    state.player.invulnUntil = state.time + 2;
    state.runStats.revived = true;
    inShockwave = true;
    const p = state.player.pos;
    for (const e of [...enemies]) {
      if (!e.dead && !e.elite && e.kind !== 'boss' &&
        dist2(e.pos.x, e.pos.y, p.x, p.y) <= 460 * 460) killEnemy(e, events, true);
    }
    inShockwave = false;
    events.push({ type: 'revive', pos: { ...p } });
    syncViews();
    return events;
  }
  function chooseUpgrade(id: string): SimEvent[] {
    if (!state.pendingChoices) return [];
    const idx = state.pendingChoices.findIndex((o) => o.id === id);
    return idx >= 0 ? chooseOption(idx) : [];
  }
  function applyChoice(id: string): SimEvent[] {
    const events: SimEvent[] = [];
    if (state.phase !== 'choice' || !state.pendingEventChoice) return events;
    if (!state.pendingEventChoice.options.some((o) => o.id === id)) return events;
    applyChoiceInternal(id, false, events);
    return events;
  }

  return { state, step, chooseOption, reroll, banish, skip, adRevive, chooseUpgrade, applyChoice };
}
