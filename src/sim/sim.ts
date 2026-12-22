// 模拟层主体：拥有全部游戏状态和规则（刷怪、移动、碰撞、伤害、经验、升级、
// 武器、事件、胜负判定）。纯 TypeScript：不 import Phaser、不碰 DOM、
// 不碰 localStorage、不读真实时钟，时间只来自 step(dt) 累加。
// 契约见 ARCHITECTURE.md 第 5 节，数值见 DESIGN.md 第 7、8 节（config.ts）。
// 2026-12-22 好玩版大改。
import type {
  ChestState,
  EnemyKind,
  EnemyState,
  GameState,
  GemState,
  InputState,
  MetaOptions,
  PlayerStats,
  ProjectileState,
  Sim,
  SimEvent,
  UpgradeChoice,
  UpgradeId,
  WeaponId,
} from './types';
import {
  ARENA_HALF,
  CHARGER,
  CHASER_SPEED,
  COMBAT,
  COMBO,
  DASH,
  DYING,
  ELITE,
  ENEMIES,
  GEMS,
  MILESTONES,
  PLAYER,
  REVIVE,
  SCALING,
  SPAWN,
  SPLITTER,
  STARDUST_CAP,
  SWARM,
  TIDE,
  UPGRADE_EFFECTS,
  WEAPONS,
  xpNextFor,
} from './config';
import { mulberry32 } from './rng';
import { SpatialHash } from './spatial';
import {
  UPGRADES,
  drawChoices,
  drawRareChoices,
  drawWeaponChoices,
} from './upgrades';

// 内部实体 = 契约快照字段 + 模拟私有字段。state 里的数组就是这些数组本身
//（活对象、原地修改）；渲染层只读契约字段，私有字段不许依赖。
interface EnemyInternal extends EnemyState {
  speed: number;
  damage: number;
  attackCooldown: number;
  attackCd: number;
  xpValue: number;
  knockbackResist: number;
  kbx: number;
  kby: number;
  kbTime: number;
  kbDuration: number;      // 当前击退总时长（衰减分母）
  mode: 'chase' | 'windup' | 'dash'; // charger 状态机，其余敌人恒 chase
  modeTimer: number;
  chargeCd: number;
  dashDirX: number;
  dashDirY: number;
  bladeCds: number[];      // 每把星刃对该敌人的结算冷却（最多 4 把）
  dead: boolean;
}

interface ProjectileInternal extends ProjectileState {
  damage: number;
  pierceLeft: number;
  travelled: number;
  maxDist: number;
  hitIds: Set<number>;
  dead: boolean;
}

interface GemInternal extends GemState {
  attracted: boolean;
  picked: boolean;
}

interface ChestInternal extends ChestState {
  dead: boolean;
}

// 待选队列一项：升级（level = 升到的等级，3/6 给武器）或宝箱稀有三选一
interface PendingEntry {
  level: number;
  chest: boolean;
}

const MAX_ENEMY_RADIUS = ENEMIES.brute.radius * ELITE.radiusMul; // 精英重锤 48

// 追击者移速曲线：kinkTime 前与旧线性一致（开局不动），之后幂曲线陡涨，rampTime 封顶
function chaserSpeedAt(t: number): number {
  const { base, max, rampTime, kinkTime, kinkExponent } = CHASER_SPEED;
  if (t >= rampTime) return max;
  if (t <= kinkTime) return base + (max - base) * (t / rampTime);
  const atKink = base + (max - base) * (kinkTime / rampTime);
  const frac = (t - kinkTime) / (rampTime - kinkTime);
  return atKink + (max - atKink) * Math.pow(frac, kinkExponent);
}

// 刷怪间隔分段：kinkTime 前旧斜率（开局不动），之后斜率加大加速收紧到下限
function spawnIntervalAt(t: number): number {
  const { intervalBase, intervalSlope, intervalKinkTime, intervalSlopeMid, intervalMin } = SPAWN;
  const raw =
    t < intervalKinkTime
      ? intervalBase - t * intervalSlope
      : intervalBase - intervalKinkTime * intervalSlope -
        (t - intervalKinkTime) * intervalSlopeMid;
  return Math.max(intervalMin, raw);
}

// 星尘结算：公式不变，单局封顶
function stardustFor(kills: number, time: number): number {
  return Math.min(STARDUST_CAP, Math.floor(kills / 2 + time / 2));
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// 原地压缩数组（保持数组引用不变，state 活对象约定）
function compact<T extends { dead: boolean }>(arr: T[]): void {
  let w = 0;
  for (let r = 0; r < arr.length; r++) {
    if (!arr[r].dead) arr[w++] = arr[r];
  }
  arr.length = w;
}

export function createSim(seed: number, meta?: MetaOptions): Sim {
  const rng = mulberry32(seed);
  const metaDamageMul = meta?.damageMul ?? 1;
  const metaMagnetMul = meta?.magnetMul ?? 1;
  const hpBonus = meta?.hpBonus ?? 0;
  const damageTakenMul = meta?.damageTakenMul ?? 1;
  let reviveAvailable = meta?.revive === true;
  let nextId = 1; // 敌人/弹道/宝石/宝箱共用一个计数器，永不复用

  const enemies: EnemyInternal[] = [];
  const projectiles: ProjectileInternal[] = [];
  const gems: GemInternal[] = [];
  const chests: ChestInternal[] = [];

  const stats: PlayerStats = {
    damageMul: metaDamageMul,
    fireRateMul: 1,
    moveSpeedMul: 1,
    magnetMul: metaMagnetMul,
    armorMul: 1,
    projectiles: 1,
    pierce: 0,
    critChance: PLAYER.baseCritChance,
    regen: 0,
    stacks: {
      damage: 0, fireRate: 0, moveSpeed: 0, maxHp: 0, regen: 0, magnet: 0,
      projectile: 0, pierce: 0, crit: 0, armor: 0, heal: 0,
      blades: 0, nova: 0, chain: 0,
    },
  };

  const state: GameState = {
    phase: 'playing',
    time: 0,
    kills: 0,
    player: {
      pos: { x: 0, y: 0 },
      vel: { x: 0, y: 0 },
      hp: PLAYER.maxHp + hpBonus,
      maxHp: PLAYER.maxHp + hpBonus,
      level: 1,
      xp: meta?.startXp ?? 0,
      xpNext: xpNextFor(1),
      radius: PLAYER.radius,
      facing: -Math.PI / 2,
      invulnUntil: 0,
      stats,
    },
    enemies,
    projectiles,
    gems,
    chests,
    pendingChoices: null,
    dashCooldown: 0,
    combo: 0,
    comboTimer: 0,
    weapons: [],
    evolvedWeapons: [],
    bladeAngle: 0,
    stardust: 0,
    milestones: [],
  };
  const player = state.player;

  let spawnTimer = SPAWN.intervalBase;
  let fireTimer = 0;
  let forcedBrutePending = true;
  let dashTimeLeft = 0;
  let dashDirX = 0;
  let dashDirY = -1;
  let novaTimer = 0;
  let chainTimer = 0;
  let nextTideAt = TIDE.period;
  let pendingTide: { at: number; direction: number } | null = null;
  let nextEliteAt = ELITE.period;
  let swarmDone = false;
  let dyingTimer = 0;
  const pendingQueue: PendingEntry[] = [];
  const hash = new SpatialHash<EnemyInternal>(64);
  const nearby: EnemyInternal[] = [];

  // 倍率全部由 stacks + meta 派生，一处重算，不许别处改 stats
  function recomputeStats(): void {
    const s = stats.stacks;
    stats.damageMul = metaDamageMul * (1 + UPGRADE_EFFECTS.damage * s.damage);
    stats.fireRateMul = 1 + UPGRADE_EFFECTS.fireRate * s.fireRate;
    stats.moveSpeedMul = 1 + UPGRADE_EFFECTS.moveSpeed * s.moveSpeed;
    stats.magnetMul = metaMagnetMul * (1 + UPGRADE_EFFECTS.magnet * s.magnet);
    stats.armorMul = Math.max(
      UPGRADE_EFFECTS.armorMulMin,
      Math.pow(UPGRADE_EFFECTS.armorMul, s.armor),
    );
    stats.projectiles = 1 + s.projectile;
    stats.pierce = s.pierce;
    stats.critChance = Math.min(
      1,
      PLAYER.baseCritChance + UPGRADE_EFFECTS.crit * s.crit,
    );
    stats.regen = UPGRADE_EFFECTS.regen * s.regen;
    player.maxHp =
      PLAYER.maxHp + hpBonus + UPGRADE_EFFECTS.maxHp * s.maxHp;
  }

  function spawnEnemyAt(
    kind: EnemyKind,
    x: number,
    y: number,
    elite: boolean,
  ): EnemyInternal {
    const def = ENEMIES[kind];
    const t = state.time;
    let hp = def.hp * (1 + (t / 60) * SCALING.hpPerMinute);
    const speed =
      kind === 'chaser'
        ? chaserSpeedAt(t)
        : def.speed *
          Math.min(SCALING.speedMulMax, 1 + (t / 60) * SCALING.speedPerMinute);
    let radius = def.radius;
    let damage = def.damage;
    let xpValue = def.xp;
    let knockbackResist = def.knockbackResist;
    if (elite) {
      hp *= ELITE.hpMul;
      radius *= ELITE.radiusMul;
      damage = ELITE.damage;
      xpValue = ELITE.xp;
      knockbackResist = ELITE.knockbackResist;
    }
    const e: EnemyInternal = {
      id: nextId++,
      kind,
      pos: { x, y },
      vel: { x: 0, y: 0 },
      hp,
      maxHp: hp,
      radius,
      flashUntil: 0,
      elite,
      charging: false,
      speed,
      damage,
      attackCooldown: def.attackCooldown,
      attackCd: 0,
      xpValue,
      knockbackResist,
      kbx: 0,
      kby: 0,
      kbTime: 0,
      kbDuration: COMBAT.knockbackTime,
      mode: 'chase',
      modeTimer: 0,
      chargeCd: 0,
      dashDirX: 0,
      dashDirY: 0,
      bladeCds: [0, 0, 0, 0],
      dead: false,
    };
    enemies.push(e);
    return e;
  }

  // 圆环刷怪（520±40，落点出界重抽角度）
  function spawnEnemyRing(kind: EnemyKind, elite: boolean): EnemyInternal {
    const ringRadius = SPAWN.ringRadius + (rng() * 2 - 1) * SPAWN.ringJitter;
    const limit = ARENA_HALF - SPAWN.arenaInset;
    let x = 0;
    let y = 0;
    for (let attempt = 0; attempt <= SPAWN.maxRedraws; attempt++) {
      const angle = rng() * Math.PI * 2;
      x = player.pos.x + Math.cos(angle) * ringRadius;
      y = player.pos.y + Math.sin(angle) * ringRadius;
      if (Math.abs(x) <= limit && Math.abs(y) <= limit) break;
      if (attempt === SPAWN.maxRedraws) {
        x = clamp(x, -limit, limit);
        y = clamp(y, -limit, limit);
      }
    }
    return spawnEnemyAt(kind, x, y, elite);
  }

  function rollKind(t: number): EnemyKind {
    const bruteChance =
      t < SPAWN.bruteStartTime
        ? 0
        : Math.min(
            SPAWN.bruteChanceMax,
            SPAWN.bruteBaseChance +
              Math.floor((t - SPAWN.bruteStartTime) / 60) *
                SPAWN.bruteChancePerMinute,
          );
    const chargerChance =
      t < SPAWN.chargerStartTime
        ? 0
        : Math.min(
            SPAWN.chargerChanceMax,
            SPAWN.chargerBaseChance +
              Math.floor((t - SPAWN.chargerStartTime) / 60) *
                SPAWN.chargerChancePerMinute,
          );
    const splitterChance =
      t < SPAWN.splitterStartTime
        ? 0
        : Math.min(
            SPAWN.splitterChanceMax,
            SPAWN.splitterBaseChance +
              Math.floor((t - SPAWN.splitterStartTime) / 60) *
                SPAWN.splitterChancePerMinute,
          );
    const r = rng();
    if (r < bruteChance) return 'brute';
    if (r < bruteChance + chargerChance) return 'charger';
    if (r < bruteChance + chargerChance + splitterChance) return 'splitter';
    return 'chaser';
  }

  function dropGem(x: number, y: number, value: number): void {
    if (gems.length >= GEMS.cap) {
      // 到顶：经验并入随机一颗已有宝石，不丢经验
      const g = gems[Math.floor(rng() * gems.length)];
      g.value += value;
      g.big = g.value >= GEMS.bigThreshold;
      return;
    }
    gems.push({
      id: nextId++,
      pos: { x, y },
      value,
      big: value >= GEMS.bigThreshold,
      attracted: false,
      picked: false,
    });
  }

  // 统一伤害结算：暴击、残血加成、白闪、击退、击杀全走这里。
  // baseDamage 已含 damageMul（弹道开火时算、武器命中时算）。
  function damageEnemy(
    e: EnemyInternal,
    baseDamage: number,
    events: SimEvent[],
    kbDirX: number,
    kbDirY: number,
    kbSpeed: number,
    kbTime: number,
  ): void {
    if (e.dead) return;
    const crit = rng() < stats.critChance;
    let dmg = baseDamage * (crit ? PLAYER.critDamageMul : 1);
    if (player.hp < player.maxHp * PLAYER.lowHpThreshold) {
      dmg *= PLAYER.lowHpDamageMul;
    }
    e.hp -= dmg;
    e.flashUntil = state.time + COMBAT.flashTime;
    const kb = kbSpeed * e.knockbackResist;
    e.kbx = kbDirX * kb;
    e.kby = kbDirY * kb;
    e.kbTime = kbTime;
    e.kbDuration = kbTime;
    events.push({
      type: 'hit',
      enemyId: e.id,
      pos: { x: e.pos.x, y: e.pos.y },
      damage: dmg,
      crit,
    });
    if (e.hp > 0) return;
    e.dead = true;
    state.kills++;
    state.stardust = stardustFor(state.kills, state.time);
    state.combo++;
    state.comboTimer = COMBO.window;
    if (COMBO.milestones.includes(state.combo)) {
      events.push({ type: 'comboMilestone', combo: state.combo });
    }
    events.push({
      type: 'kill',
      enemyId: e.id,
      kind: e.kind,
      pos: { x: e.pos.x, y: e.pos.y },
    });
    dropGem(e.pos.x, e.pos.y, e.xpValue);
    if (e.kind === 'splitter') {
      for (let i = 0; i < SPLITTER.count; i++) {
        const a = rng() * Math.PI * 2;
        const r = rng() * SPLITTER.spreadRadius;
        const limit = ARENA_HALF - ENEMIES.small.radius;
        spawnEnemyAt(
          'small',
          clamp(e.pos.x + Math.cos(a) * r, -limit, limit),
          clamp(e.pos.y + Math.sin(a) * r, -limit, limit),
          false,
        );
      }
    }
    if (e.elite) {
      const chest: ChestInternal = {
        id: nextId++,
        pos: { x: e.pos.x, y: e.pos.y },
        dead: false,
      };
      chests.push(chest);
      events.push({ type: 'chest', id: chest.id, pos: { ...chest.pos } });
    }
  }

  function checkMilestones(events: SimEvent[]): void {
    const add = (id: string) => {
      if (!state.milestones.includes(id)) {
        state.milestones.push(id);
        events.push({ type: 'milestone', id });
      }
    };
    for (const s of MILESTONES.survive) {
      if (state.time >= s) add(`survive${s}`);
    }
    for (const k of MILESTONES.kills) {
      if (state.kills >= k) add(`kills${k}`);
    }
    for (const l of MILESTONES.level) {
      if (player.level >= l) add(`level${l}`);
    }
  }

  function choicesFor(entry: PendingEntry): UpgradeChoice[] {
    if (entry.chest) return drawRareChoices(rng, stats.stacks);
    if (entry.level === 3 || entry.level === 6) {
      return drawWeaponChoices(rng, stats.stacks, state.weapons);
    }
    return drawChoices(rng, stats.stacks);
  }

  // 队列非空且在 playing：进升级暂停，生成队首选项，抛 levelup 事件
  function enterLevelupIfQueued(events: SimEvent[]): void {
    if (state.phase !== 'playing' || pendingQueue.length === 0) return;
    state.phase = 'levelup';
    player.vel.x = 0;
    player.vel.y = 0;
    state.pendingChoices = choicesFor(pendingQueue[0]);
    events.push({
      type: 'levelup',
      level: player.level,
      choices: state.pendingChoices,
    });
  }

  function checkEvolutions(events: SimEvent[]): void {
    const s = stats.stacks;
    if (
      state.weapons.includes('blades') &&
      !state.evolvedWeapons.includes('blades') &&
      s.moveSpeed >= UPGRADES.moveSpeed.maxStacks
    ) {
      state.evolvedWeapons.push('blades');
      events.push({ type: 'evolution', weapon: 'blades' });
    }
    if (
      state.weapons.includes('nova') &&
      !state.evolvedWeapons.includes('nova') &&
      s.pierce >= UPGRADES.pierce.maxStacks
    ) {
      state.evolvedWeapons.push('nova');
      events.push({ type: 'evolution', weapon: 'nova' });
    }
  }

  // ===== 开局：预置 10 只怪 + meta 开局三选一 =====
  for (let i = 0; i < SPAWN.openingCount; i++) {
    const angle = (i / SPAWN.openingCount) * Math.PI * 2 + rng() * 0.5;
    const radius =
      SPAWN.openingRingMin +
      rng() * (SPAWN.openingRingMax - SPAWN.openingRingMin);
    spawnEnemyAt(
      'chaser',
      Math.cos(angle) * radius,
      Math.sin(angle) * radius,
      false,
    );
  }
  if (meta?.freeStartUpgrade === true) {
    pendingQueue.push({ level: player.level, chest: false });
  }
  while (player.xp >= player.xpNext) {
    player.xp -= player.xpNext;
    player.level++;
    player.xpNext = xpNextFor(player.level);
    pendingQueue.push({ level: player.level, chest: false });
  }
  if (pendingQueue.length > 0) {
    state.phase = 'levelup';
    state.pendingChoices = choicesFor(pendingQueue[0]);
  }

  // 世界推进。input=null 表示 dying 慢动作（dt 已乘 0.2、time 冻结、
  // 玩家不动不开火、不刷怪、不吃接触伤害、不捡宝石/宝箱）。
  function update(dt: number, input: InputState | null, events: SimEvent[]): void {
    const dying = input === null;
    if (!dying) state.time += dt;
    const t = state.time;

    if (!dying) {
      // 星尘 = min(140, floor(击杀/2 + 存活秒/2))，随时间连续结算
      state.stardust = stardustFor(state.kills, state.time);
      // 连杀计时；冲刺冷却
      if (state.combo > 0) {
        state.comboTimer -= dt;
        if (state.comboTimer <= 0) {
          state.combo = 0;
          state.comboTimer = 0;
        }
      }
      state.dashCooldown = Math.max(0, state.dashCooldown - dt);

      // 回复
      if (stats.regen > 0 && player.hp > 0) {
        player.hp = Math.min(player.maxHp, player.hp + stats.regen * dt);
      }

      // 玩家移动与冲刺
      let mx = input.moveX;
      let my = input.moveY;
      const mLen = Math.hypot(mx, my);
      if (mLen > 1) {
        mx /= mLen;
        my /= mLen;
      }
      if (input.dash === true && state.dashCooldown <= 0 && dashTimeLeft <= 0) {
        if (mLen > 0.001) {
          dashDirX = mx / Math.hypot(mx, my);
          dashDirY = my / Math.hypot(mx, my);
        } else {
          dashDirX = Math.cos(player.facing);
          dashDirY = Math.sin(player.facing);
        }
        dashTimeLeft = DASH.duration;
        state.dashCooldown = DASH.cooldown;
        player.invulnUntil = Math.max(player.invulnUntil, t + DASH.invulnTime);
        player.facing = Math.atan2(dashDirY, dashDirX);
        events.push({
          type: 'dash',
          pos: { x: player.pos.x, y: player.pos.y },
          angle: player.facing,
        });
      }
      if (dashTimeLeft > 0) {
        dashTimeLeft = Math.max(0, dashTimeLeft - dt);
        player.vel.x = dashDirX * DASH.speed;
        player.vel.y = dashDirY * DASH.speed;
      } else {
        const pSpeed = PLAYER.speed * stats.moveSpeedMul;
        player.vel.x = mx * pSpeed;
        player.vel.y = my * pSpeed;
        if (mLen > 0.001) player.facing = Math.atan2(my, mx);
      }
      const pLimit = ARENA_HALF - player.radius;
      player.pos.x = clamp(player.pos.x + player.vel.x * dt, -pLimit, pLimit);
      player.pos.y = clamp(player.pos.y + player.vel.y * dt, -pLimit, pLimit);

      // ===== 刷怪事件 =====
      // 星潮预警与压入
      if (!pendingTide && t >= nextTideAt) {
        const direction = rng() * Math.PI * 2;
        pendingTide = { at: t + TIDE.warningTime, direction };
        nextTideAt += TIDE.period;
        events.push({ type: 'tideWarning', direction });
      }
      if (pendingTide && t >= pendingTide.at) {
        const dir = pendingTide.direction;
        const cx = player.pos.x + Math.cos(dir) * TIDE.distance;
        const cy = player.pos.y + Math.sin(dir) * TIDE.distance;
        const px = -Math.sin(dir);
        const py = Math.cos(dir);
        const limit = ARENA_HALF - SPAWN.arenaInset;
        for (let i = 0; i < TIDE.count; i++) {
          if (enemies.length >= SPAWN.hardCap) break;
          const offset = (i - (TIDE.count - 1) / 2) * TIDE.spacing;
          const kind: EnemyKind =
            t >= TIDE.chargerFromTime && (i === 3 || i === 8)
              ? 'charger'
              : 'chaser';
          spawnEnemyAt(
            kind,
            clamp(cx + px * offset, -limit, limit),
            clamp(cy + py * offset, -limit, limit),
            false,
          );
        }
        pendingTide = null;
      }
      // 精英重锤者
      if (t >= nextEliteAt) {
        nextEliteAt += ELITE.period;
        const elite = spawnEnemyRing('brute', true);
        events.push({
          type: 'eliteSpawn',
          enemyId: elite.id,
          pos: { x: elite.pos.x, y: elite.pos.y },
        });
      }
      // 150 秒怪潮
      if (!swarmDone && t >= SWARM.time) {
        swarmDone = true;
        const limit = ARENA_HALF - SPAWN.arenaInset;
        for (let i = 0; i < SWARM.count; i++) {
          if (enemies.length >= SPAWN.hardCap) break;
          const angle = rng() * Math.PI * 2;
          const radius = SWARM.ringMin + rng() * (SWARM.ringMax - SWARM.ringMin);
          spawnEnemyAt(
            rollKind(t),
            clamp(player.pos.x + Math.cos(angle) * radius, -limit, limit),
            clamp(player.pos.y + Math.sin(angle) * radius, -limit, limit),
            false,
          );
        }
      }
      // 第 75 秒强制重锤者（场满则等空位，不丢）
      if (forcedBrutePending && t >= SPAWN.forcedBruteTime) {
        if (enemies.length < SPAWN.aliveCap) {
          spawnEnemyRing('brute', false);
          forcedBrutePending = false;
        }
      }
      // 常规刷怪
      spawnTimer -= dt;
      if (spawnTimer <= 1e-9) {
        const batch = Math.min(
          SPAWN.batchMax,
          SPAWN.batchBase + Math.floor(t / SPAWN.batchPeriod),
        );
        const n = Math.min(batch, Math.max(0, SPAWN.aliveCap - enemies.length));
        for (let i = 0; i < n; i++) spawnEnemyRing(rollKind(t), false);
        spawnTimer = spawnIntervalAt(t);
      }
    }

    // 空间哈希（本步敌人位置快照，供弹道碰撞和软分离粗筛）
    hash.clear();
    for (const e of enemies) hash.insert(e);

    // 自动开火：射程内最近的敌人，每发打不同的最近敌人；
    // 敌人不够时多余弹道以主目标方向为中心 ±10° 扇形散射
    if (!dying) {
      fireTimer -= dt;
      if (fireTimer <= 0) {
        const range = PLAYER.range;
        const targets: { e: EnemyInternal; d2: number }[] = [];
        for (const e of enemies) {
          const dx = e.pos.x - player.pos.x;
          const dy = e.pos.y - player.pos.y;
          const d2 = dx * dx + dy * dy;
          if (d2 <= range * range) targets.push({ e, d2 });
        }
        if (targets.length > 0) {
          targets.sort((a, b) => a.d2 - b.d2);
          const mainAngle = Math.atan2(
            targets[0].e.pos.y - player.pos.y,
            targets[0].e.pos.x - player.pos.x,
          );
          let extraIndex = 0;
          for (let i = 0; i < stats.projectiles; i++) {
            let angle: number;
            if (i < targets.length) {
              angle = Math.atan2(
                targets[i].e.pos.y - player.pos.y,
                targets[i].e.pos.x - player.pos.x,
              );
            } else {
              const sign = extraIndex % 2 === 0 ? 1 : -1;
              const stepIdx = Math.floor(extraIndex / 2) + 1;
              angle =
                mainAngle +
                sign * stepIdx * ((COMBAT.fanAngleDeg * Math.PI) / 180);
              extraIndex++;
            }
            projectiles.push({
              id: nextId++,
              pos: { x: player.pos.x, y: player.pos.y },
              vel: {
                x: Math.cos(angle) * PLAYER.projectileSpeed,
                y: Math.sin(angle) * PLAYER.projectileSpeed,
              },
              radius: PLAYER.projectileRadius,
              damage: PLAYER.damage * stats.damageMul,
              pierceLeft: stats.pierce,
              travelled: 0,
              maxDist: range * PLAYER.projectileRangeMul,
              hitIds: new Set<number>(),
              dead: false,
            });
            events.push({
              type: 'fire',
              pos: { x: player.pos.x, y: player.pos.y },
              angle,
            });
          }
          fireTimer += PLAYER.fireInterval / stats.fireRateMul;
          if (fireTimer <= 0) fireTimer = PLAYER.fireInterval / stats.fireRateMul;
        } else {
          fireTimer = 0; // 射程内无敌人不开火，敌人一进射程立刻开火
        }
      }
    }

    // 弹道飞行与命中（穿透：同一发对同一敌人只结算一次）
    for (const p of projectiles) {
      if (p.dead) continue;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.travelled += PLAYER.projectileSpeed * dt;
      nearby.length = 0;
      hash.queryCircle(p.pos.x, p.pos.y, p.radius + MAX_ENEMY_RADIUS, nearby);
      for (const e of nearby) {
        if (e.dead || p.hitIds.has(e.id)) continue;
        const dx = e.pos.x - p.pos.x;
        const dy = e.pos.y - p.pos.y;
        const rr = p.radius + e.radius;
        if (dx * dx + dy * dy > rr * rr) continue;
        p.hitIds.add(e.id);
        damageEnemy(
          e,
          p.damage,
          events,
          p.vel.x / PLAYER.projectileSpeed,
          p.vel.y / PLAYER.projectileSpeed,
          COMBAT.knockbackSpeed,
          COMBAT.knockbackTime,
        );
        if (p.pierceLeft > 0) {
          p.pierceLeft--;
        } else {
          p.dead = true;
          break;
        }
      }
      if (!p.dead && p.travelled >= p.maxDist) p.dead = true;
    }
    compact(projectiles);

    // ===== 武器 =====
    if (state.weapons.includes('blades')) {
      const B = WEAPONS.blades;
      state.bladeAngle =
        (state.bladeAngle + B.angularSpeed * dt) % (Math.PI * 2);
      const evolved = state.evolvedWeapons.includes('blades');
      const count = evolved ? B.evolvedCount : B.count;
      const bladePos: { x: number; y: number }[] = [];
      for (let i = 0; i < count; i++) {
        const radius = evolved && i >= 2 ? B.evolvedOuterRadius : B.radius;
        const angle =
          state.bladeAngle + (i % 2) * Math.PI + (i >= 2 ? Math.PI / 2 : 0);
        bladePos.push({
          x: player.pos.x + Math.cos(angle) * radius,
          y: player.pos.y + Math.sin(angle) * radius,
        });
      }
      for (const e of enemies) {
        if (e.dead) continue;
        for (let b = 0; b < count; b++) {
          e.bladeCds[b] = Math.max(0, e.bladeCds[b] - dt);
          if (e.bladeCds[b] > 0) continue;
          const dx = e.pos.x - bladePos[b].x;
          const dy = e.pos.y - bladePos[b].y;
          const rr = B.hitRadius + e.radius;
          if (dx * dx + dy * dy > rr * rr) continue;
          e.bladeCds[b] = B.hitCooldown;
          const od = Math.hypot(e.pos.x - player.pos.x, e.pos.y - player.pos.y) || 1;
          damageEnemy(
            e,
            B.damage * stats.damageMul,
            events,
            (e.pos.x - player.pos.x) / od,
            (e.pos.y - player.pos.y) / od,
            COMBAT.knockbackSpeed,
            COMBAT.knockbackTime,
          );
          if (e.dead) break;
        }
      }
    }
    if (state.weapons.includes('nova')) {
      const N = WEAPONS.nova;
      novaTimer -= dt;
      if (novaTimer <= 0) {
        novaTimer = N.period;
        const evolved = state.evolvedWeapons.includes('nova');
        const radius = evolved ? N.evolvedRadius : N.radius;
        const kbSpeed = evolved ? N.evolvedKnockbackSpeed : N.knockbackSpeed;
        events.push({
          type: 'nova',
          pos: { x: player.pos.x, y: player.pos.y },
          radius,
        });
        for (const e of enemies) {
          if (e.dead) continue;
          const dx = e.pos.x - player.pos.x;
          const dy = e.pos.y - player.pos.y;
          const rr = radius + e.radius;
          if (dx * dx + dy * dy > rr * rr) continue;
          const d = Math.hypot(dx, dy) || 1;
          damageEnemy(
            e,
            N.damage * stats.damageMul,
            events,
            dx / d,
            dy / d,
            kbSpeed,
            N.knockbackTime,
          );
        }
      }
    }
    if (state.weapons.includes('chain')) {
      const C = WEAPONS.chain;
      chainTimer -= dt;
      if (chainTimer <= 0) {
        let first: EnemyInternal | null = null;
        let bestD2 = C.range * C.range;
        for (const e of enemies) {
          if (e.dead) continue;
          const dx = e.pos.x - player.pos.x;
          const dy = e.pos.y - player.pos.y;
          const d2 = dx * dx + dy * dy;
          if (d2 <= bestD2) {
            bestD2 = d2;
            first = e;
          }
        }
        if (!first) {
          chainTimer = 0; // 射程内无敌人不释放，进射程立刻放
        } else {
          chainTimer = C.period;
          const targets: EnemyInternal[] = [first];
          let current = first;
          for (let jump = 0; jump < C.jumps; jump++) {
            let next: EnemyInternal | null = null;
            let nd2 = C.jumpRange * C.jumpRange;
            for (const e of enemies) {
              if (e.dead || targets.includes(e)) continue;
              const dx = e.pos.x - current.pos.x;
              const dy = e.pos.y - current.pos.y;
              const d2 = dx * dx + dy * dy;
              if (d2 <= nd2) {
                nd2 = d2;
                next = e;
              }
            }
            if (!next) break;
            targets.push(next);
            current = next;
          }
          events.push({
            type: 'chain',
            points: [
              { x: player.pos.x, y: player.pos.y },
              ...targets.map((e) => ({ x: e.pos.x, y: e.pos.y })),
            ],
          });
          targets.forEach((e, i) => {
            const dx = e.pos.x - player.pos.x;
            const dy = e.pos.y - player.pos.y;
            const d = Math.hypot(dx, dy) || 1;
            damageEnemy(
              e,
              C.damage * Math.pow(C.decay, i) * stats.damageMul,
              events,
              dx / d,
              dy / d,
              COMBAT.knockbackSpeed * 0.5,
              COMBAT.knockbackTime,
            );
          });
        }
      }
    }
    compact(enemies);

    // 敌人移动：直线追玩家 + 软分离 + 击退衰减；charger 走蓄力冲锋状态机
    for (const e of enemies) {
      e.attackCd = Math.max(0, e.attackCd - dt);
      const dx = player.pos.x - e.pos.x;
      const dy = player.pos.y - e.pos.y;
      const d = Math.hypot(dx, dy);
      let vx = 0;
      let vy = 0;
      if (e.kind === 'charger') {
        e.chargeCd = Math.max(0, e.chargeCd - dt);
        if (e.mode === 'chase') {
          if (d <= CHARGER.triggerRange && e.chargeCd <= 0 && !dying) {
            e.mode = 'windup';
            e.modeTimer = CHARGER.windupTime;
            e.charging = true;
          } else if (d > 0.001) {
            vx = (dx / d) * e.speed;
            vy = (dy / d) * e.speed;
          }
        } else if (e.mode === 'windup') {
          e.modeTimer -= dt;
          if (e.modeTimer <= 0) {
            e.mode = 'dash';
            e.modeTimer = CHARGER.dashDuration;
            e.charging = false;
            const dd = d || 1;
            e.dashDirX = dx / dd;
            e.dashDirY = dy / dd;
          }
        } else {
          // dash：方向锁定，冲完进冷却
          vx = e.dashDirX * CHARGER.dashSpeed;
          vy = e.dashDirY * CHARGER.dashSpeed;
          e.modeTimer -= dt;
          if (e.modeTimer <= 0) {
            e.mode = 'chase';
            e.chargeCd = CHARGER.cooldown;
          }
        }
      } else if (d > 0.001) {
        vx = (dx / d) * e.speed;
        vy = (dy / d) * e.speed;
      }
      // 分离力（蓄力中站定，不吃分离）：同类半径内互相推开，不叠成一团。
      // 精英/重锤者不被小怪推走（只被同级推，强度打折）；完全重叠时按 id 差定方向。
      let sx = 0;
      let sy = 0;
      if (e.mode !== 'windup') {
        const bigSelf = e.elite || e.kind === 'brute';
        nearby.length = 0;
        hash.queryCircle(e.pos.x, e.pos.y, e.radius + MAX_ENEMY_RADIUS, nearby);
        for (const o of nearby) {
          if (o === e || o.dead) continue;
          const bigOther = o.elite || o.kind === 'brute';
          if (bigSelf && !bigOther) continue;
          const ox = e.pos.x - o.pos.x;
          const oy = e.pos.y - o.pos.y;
          const rr = (e.radius + o.radius) * 1.15;
          const od2 = ox * ox + oy * oy;
          if (od2 >= rr * rr) continue;
          let ux: number;
          let uy: number;
          let od: number;
          if (od2 < 1e-9) {
            const a = ((e.id - o.id) % 8) * (Math.PI / 4);
            ux = Math.cos(a);
            uy = Math.sin(a);
            od = 0;
          } else {
            od = Math.sqrt(od2);
            ux = ox / od;
            uy = oy / od;
          }
          const w =
            COMBAT.separationSpeed *
            Math.min(1, (rr - od) / (rr * 0.5)) *
            (bigSelf ? 0.25 : 1);
          sx += ux * w;
          sy += uy * w;
        }
        const sLen = Math.hypot(sx, sy);
        if (sLen > COMBAT.separationSpeed) {
          sx = (sx / sLen) * COMBAT.separationSpeed;
          sy = (sy / sLen) * COMBAT.separationSpeed;
        }
      }
      let kbx = 0;
      let kby = 0;
      if (e.kbTime > 0) {
        const f = e.kbTime / e.kbDuration;
        kbx = e.kbx * f;
        kby = e.kby * f;
        e.kbTime = Math.max(0, e.kbTime - dt);
      }
      // 分离只改方向不加速：追击+分离的合成速度不超过自身移速（冲锋/击退除外）
      if (e.mode === 'chase') {
        const cLen = Math.hypot(vx + sx, vy + sy);
        if (cLen > e.speed) {
          const f = e.speed / cLen;
          vx = (vx + sx) * f;
          vy = (vy + sy) * f;
          sx = 0;
          sy = 0;
        }
      }
      e.vel.x = vx + sx + kbx;
      e.vel.y = vy + sy + kby;
      const eLimit = ARENA_HALF - e.radius;
      e.pos.x = clamp(e.pos.x + e.vel.x * dt, -eLimit, eLimit);
      e.pos.y = clamp(e.pos.y + e.vel.y * dt, -eLimit, eLimit);
    }

    if (!dying) {
      // 接触伤害：敌人冷却好了且玩家不在无敌期才打（无敌期不消耗敌人冷却）
      for (const e of enemies) {
        if (player.hp <= 0) break;
        if (e.attackCd > 0 || t < player.invulnUntil) continue;
        const dx = player.pos.x - e.pos.x;
        const dy = player.pos.y - e.pos.y;
        const rr = e.radius + player.radius;
        if (dx * dx + dy * dy >= rr * rr) continue;
        e.attackCd = e.attackCooldown;
        const dmg = e.damage * stats.armorMul * damageTakenMul;
        player.hp -= dmg;
        player.invulnUntil = t + PLAYER.invulnTime;
        events.push({ type: 'hurt', damage: dmg, hp: Math.max(0, player.hp) });
      }

      // 宝石磁吸与拾取（连杀>=10 时经验 +50%）
      const magnetRadius = PLAYER.magnetRadius * stats.magnetMul;
      const xpMul = state.combo >= COMBO.xpBonusAt ? COMBO.xpBonusMul : 1;
      for (const g of gems) {
        const dx = player.pos.x - g.pos.x;
        const dy = player.pos.y - g.pos.y;
        const d = Math.hypot(dx, dy);
        if (!g.attracted && d <= magnetRadius) g.attracted = true;
        if (g.attracted && d > 0.001) {
          const move = Math.min(PLAYER.magnetSpeed * dt, d);
          g.pos.x += (dx / d) * move;
          g.pos.y += (dy / d) * move;
        }
        const ndx = player.pos.x - g.pos.x;
        const ndy = player.pos.y - g.pos.y;
        if (ndx * ndx + ndy * ndy <= PLAYER.pickupRadius * PLAYER.pickupRadius) {
          g.picked = true;
          player.xp += g.value * xpMul;
          events.push({
            type: 'gemPickup',
            pos: { x: player.pos.x, y: player.pos.y },
            value: g.value,
          });
        }
      }
      let gw = 0;
      for (let r = 0; r < gems.length; r++) {
        if (!gems[r].picked) gems[gw++] = gems[r];
      }
      gems.length = gw;

      // 宝箱：碰到即开，回 30 血 + 稀有三选一进队列
      for (const c of chests) {
        if (c.dead) continue;
        const dx = player.pos.x - c.pos.x;
        const dy = player.pos.y - c.pos.y;
        if (dx * dx + dy * dy > ELITE.chestPickupRadius * ELITE.chestPickupRadius) {
          continue;
        }
        c.dead = true;
        player.hp = Math.min(player.maxHp, player.hp + ELITE.chestHeal);
        pendingQueue.push({ level: player.level, chest: true });
        events.push({ type: 'chestOpen', pos: { x: c.pos.x, y: c.pos.y } });
      }
      compact(chests);
    }

    checkMilestones(events);
    if (dying) return;

    // 死亡优先于升级（同一步既攒满经验又血空，先死；有复活先复活）
    if (player.hp <= 0) {
      if (reviveAvailable) {
        reviveAvailable = false;
        player.hp = player.maxHp * REVIVE.hpFraction;
        player.invulnUntil = t + REVIVE.invulnTime;
        for (const e of enemies) {
          const dx = e.pos.x - player.pos.x;
          const dy = e.pos.y - player.pos.y;
          const d = Math.hypot(dx, dy) || 1;
          const kb = REVIVE.knockbackSpeed * e.knockbackResist;
          e.kbx = (dx / d) * kb;
          e.kby = (dy / d) * kb;
          e.kbTime = REVIVE.knockbackTime;
          e.kbDuration = REVIVE.knockbackTime;
        }
        events.push({
          type: 'revive',
          pos: { x: player.pos.x, y: player.pos.y },
        });
      } else {
        player.hp = 0;
        state.phase = 'dying';
        dyingTimer = DYING.duration;
        player.vel.x = 0;
        player.vel.y = 0;
        return;
      }
    }

    // 经验满升级：溢出保留，积压逐个三选一（Lv.3/Lv.6 给武器）
    while (player.xp >= player.xpNext) {
      player.xp -= player.xpNext;
      player.level++;
      player.xpNext = xpNextFor(player.level);
      pendingQueue.push({ level: player.level, chest: false });
    }
    checkMilestones(events);
    enterLevelupIfQueued(events);
  }

  function step(dtRaw: number, input: InputState): SimEvent[] {
    if (state.phase === 'levelup' || state.phase === 'dead') return [];
    const dt = Math.min(dtRaw, 1 / 30);
    if (!(dt > 0)) return [];
    const events: SimEvent[] = [];
    if (state.phase === 'dying') {
      // 死亡慢动作：0.9 秒真实步进、世界 0.2 倍速，之后 dead 冻结并抛 death
      dyingTimer -= dt;
      update(dt * DYING.timeScale, null, events);
      if (dyingTimer <= 0) {
        state.phase = 'dead';
        events.push({
          type: 'death',
          survivalTime: state.time,
          kills: state.kills,
          level: player.level,
        });
      }
      return events;
    }
    update(dt, input, events);
    return events;
  }

  function chooseUpgrade(id: UpgradeId): SimEvent[] {
    if (state.phase !== 'levelup' || !state.pendingChoices) return [];
    if (!state.pendingChoices.some((c) => c.id === id)) return [];
    const events: SimEvent[] = [];

    if (id === 'heal') {
      player.hp = Math.min(player.maxHp, player.hp + UPGRADE_EFFECTS.healAmount);
    } else if (id === 'blades' || id === 'nova' || id === 'chain') {
      if (!state.weapons.includes(id)) {
        state.weapons.push(id);
        stats.stacks[id] = 1;
        if (id === 'nova') novaTimer = WEAPONS.nova.period;
        if (id === 'chain') chainTimer = WEAPONS.chain.period;
      }
    } else {
      stats.stacks[id]++;
      recomputeStats();
      if (id === 'maxHp') {
        player.hp = Math.min(
          player.maxHp,
          player.hp + UPGRADE_EFFECTS.maxHp,
        );
      }
    }
    checkEvolutions(events);

    pendingQueue.shift();
    if (pendingQueue.length > 0) {
      state.pendingChoices = choicesFor(pendingQueue[0]);
      events.push({
        type: 'levelup',
        level: player.level,
        choices: state.pendingChoices,
      });
      return events;
    }
    state.phase = 'playing';
    state.pendingChoices = null;
    return events;
  }

  return { state, step, chooseUpgrade };
}
