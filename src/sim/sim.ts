// 模拟层主体：拥有全部游戏状态和规则（刷怪、移动、碰撞、伤害、经验、升级、
// 胜负判定）。纯 TypeScript：不 import Phaser、不碰 DOM、不碰 localStorage、
// 不读真实时钟，时间只来自 step(dt) 累加。契约见 ARCHITECTURE.md 第 5 节，
// 数值见 DESIGN.md 第 7、8 节（config.ts）。
import type {
  EnemyKind,
  EnemyState,
  GameState,
  GemState,
  InputState,
  PlayerStats,
  ProjectileState,
  Sim,
  SimEvent,
  UpgradeId,
} from './types';
import {
  ARENA_HALF,
  COMBAT,
  ENEMIES,
  GEMS,
  PLAYER,
  SCALING,
  SPAWN,
  UPGRADE_EFFECTS,
  xpNextFor,
} from './config';
import { mulberry32 } from './rng';
import { SpatialHash } from './spatial';
import { drawChoices } from './upgrades';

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

const MAX_ENEMY_RADIUS = Math.max(ENEMIES.chaser.radius, ENEMIES.brute.radius);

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

export function createSim(seed: number): Sim {
  const rng = mulberry32(seed);
  let nextId = 1; // 敌人/弹道/宝石共用一个计数器，永不复用

  const enemies: EnemyInternal[] = [];
  const projectiles: ProjectileInternal[] = [];
  const gems: GemInternal[] = [];

  const stats: PlayerStats = {
    damageMul: 1,
    fireRateMul: 1,
    moveSpeedMul: 1,
    magnetMul: 1,
    rangeMul: 1,
    xpMul: 1,
    armorMul: 1,
    projectiles: 1,
    pierce: 0,
    critChance: 0,
    regen: 0,
    stacks: {
      damage: 0, fireRate: 0, moveSpeed: 0, maxHp: 0, regen: 0, magnet: 0,
      projectile: 0, pierce: 0, crit: 0, armor: 0, range: 0, xpGain: 0, heal: 0,
    },
  };

  const state: GameState = {
    phase: 'playing',
    time: 0,
    kills: 0,
    player: {
      pos: { x: 0, y: 0 },
      vel: { x: 0, y: 0 },
      hp: PLAYER.maxHp,
      maxHp: PLAYER.maxHp,
      level: 1,
      xp: 0,
      xpNext: xpNextFor(1),
      radius: PLAYER.radius,
      facing: -Math.PI / 2,
      invulnUntil: 0,
      stats,
    },
    enemies,
    projectiles,
    gems,
    pendingChoices: null,
  };
  const player = state.player;

  let spawnTimer = SPAWN.firstDelay;
  let fireTimer = 0;
  let pendingLevels = 0;
  let forcedBrutePending = true;
  const hash = new SpatialHash<EnemyInternal>(64);
  const nearby: EnemyInternal[] = [];

  // 倍率全部由 stacks 派生，一处重算，不许别处改 stats
  function recomputeStats(): void {
    const s = stats.stacks;
    stats.damageMul = 1 + UPGRADE_EFFECTS.damage * s.damage;
    stats.fireRateMul = 1 + UPGRADE_EFFECTS.fireRate * s.fireRate;
    stats.moveSpeedMul = 1 + UPGRADE_EFFECTS.moveSpeed * s.moveSpeed;
    stats.magnetMul = 1 + UPGRADE_EFFECTS.magnet * s.magnet;
    stats.rangeMul = 1 + UPGRADE_EFFECTS.range * s.range;
    stats.xpMul = 1 + UPGRADE_EFFECTS.xpGain * s.xpGain;
    stats.armorMul = Math.max(
      UPGRADE_EFFECTS.armorMulMin,
      Math.pow(UPGRADE_EFFECTS.armorMul, s.armor),
    );
    stats.projectiles = 1 + s.projectile;
    stats.pierce = s.pierce;
    stats.critChance = UPGRADE_EFFECTS.crit * s.crit;
    stats.regen = UPGRADE_EFFECTS.regen * s.regen;
    player.maxHp = PLAYER.maxHp + UPGRADE_EFFECTS.maxHp * s.maxHp;
  }

  function spawnEnemy(kind: EnemyKind): void {
    const def = ENEMIES[kind];
    const t = state.time;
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
    const hp = def.hp * (1 + (t / 60) * SCALING.hpPerMinute);
    const speed =
      def.speed *
      Math.min(SCALING.speedMulMax, 1 + (t / 60) * SCALING.speedPerMinute);
    enemies.push({
      id: nextId++,
      kind,
      pos: { x, y },
      vel: { x: 0, y: 0 },
      hp,
      maxHp: hp,
      radius: def.radius,
      flashUntil: 0,
      speed,
      damage: def.damage,
      attackCooldown: def.attackCooldown,
      attackCd: 0,
      xpValue: def.xp,
      knockbackResist: def.knockbackResist,
      kbx: 0,
      kby: 0,
      kbTime: 0,
      dead: false,
    });
  }

  function rollKind(t: number): EnemyKind {
    if (t < SPAWN.bruteStartTime) return 'chaser';
    const chance = Math.min(
      SPAWN.bruteChanceMax,
      SPAWN.bruteBaseChance +
        Math.floor((t - SPAWN.bruteStartTime) / 60) * SPAWN.bruteChancePerMinute,
    );
    return rng() < chance ? 'brute' : 'chaser';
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

  function step(dtRaw: number, input: InputState): SimEvent[] {
    if (state.phase !== 'playing') return [];
    const dt = Math.min(dtRaw, 1 / 30);
    if (!(dt > 0)) return [];
    const events: SimEvent[] = [];
    state.time += dt;
    const t = state.time;

    // 回复
    if (stats.regen > 0 && player.hp > 0) {
      player.hp = Math.min(player.maxHp, player.hp + stats.regen * dt);
    }

    // 玩家移动（输入模长钳制到 1，速度 = 移速 × 模长）
    let mx = input.moveX;
    let my = input.moveY;
    const mLen = Math.hypot(mx, my);
    if (mLen > 1) {
      mx /= mLen;
      my /= mLen;
    }
    const pSpeed = PLAYER.speed * stats.moveSpeedMul;
    player.vel.x = mx * pSpeed;
    player.vel.y = my * pSpeed;
    const pLimit = ARENA_HALF - player.radius;
    player.pos.x = clamp(player.pos.x + player.vel.x * dt, -pLimit, pLimit);
    player.pos.y = clamp(player.pos.y + player.vel.y * dt, -pLimit, pLimit);
    if (mLen > 0.001) player.facing = Math.atan2(my, mx);

    // 刷怪：第 75 秒强制重锤者（场满则等空位，不丢）
    if (forcedBrutePending && t >= SPAWN.forcedBruteTime) {
      if (enemies.length < SPAWN.aliveCap) {
        spawnEnemy('brute');
        forcedBrutePending = false;
      }
    }
    spawnTimer -= dt;
    if (spawnTimer <= 1e-9) {
      const batch = Math.min(
        SPAWN.batchMax,
        1 + Math.floor(t / SPAWN.batchPeriod),
      );
      const n = Math.min(batch, Math.max(0, SPAWN.aliveCap - enemies.length));
      for (let i = 0; i < n; i++) spawnEnemy(rollKind(t));
      spawnTimer = Math.max(
        SPAWN.intervalMin,
        SPAWN.intervalBase - t * SPAWN.intervalSlope,
      );
    }

    // 空间哈希（本步敌人位置快照，供弹道碰撞和软分离粗筛）
    hash.clear();
    for (const e of enemies) hash.insert(e);

    // 自动开火：射程内最近的敌人，每发打不同的最近敌人；
    // 敌人不够时多余弹道以主目标方向为中心 ±10° 扇形散射
    fireTimer -= dt;
    if (fireTimer <= 0) {
      const range = PLAYER.range * stats.rangeMul;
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
              mainAngle + sign * stepIdx * ((COMBAT.fanAngleDeg * Math.PI) / 180);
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
        const crit = rng() < stats.critChance;
        const dmg = p.damage * (crit ? PLAYER.critDamageMul : 1);
        e.hp -= dmg;
        e.flashUntil = t + COMBAT.flashTime;
        const kbSpeed = COMBAT.knockbackSpeed * e.knockbackResist;
        e.kbx = (p.vel.x / PLAYER.projectileSpeed) * kbSpeed;
        e.kby = (p.vel.y / PLAYER.projectileSpeed) * kbSpeed;
        e.kbTime = COMBAT.knockbackTime;
        events.push({
          type: 'hit',
          enemyId: e.id,
          pos: { x: e.pos.x, y: e.pos.y },
          damage: dmg,
          crit,
        });
        if (e.hp <= 0) {
          e.dead = true;
          state.kills++;
          events.push({
            type: 'kill',
            enemyId: e.id,
            kind: e.kind,
            pos: { x: e.pos.x, y: e.pos.y },
          });
          dropGem(e.pos.x, e.pos.y, e.xpValue);
        }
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
    compact(enemies);

    // 敌人移动：直线追玩家 + 软分离 + 击退衰减
    for (const e of enemies) {
      e.attackCd = Math.max(0, e.attackCd - dt);
      const dx = player.pos.x - e.pos.x;
      const dy = player.pos.y - e.pos.y;
      const d = Math.hypot(dx, dy);
      let vx = 0;
      let vy = 0;
      if (d > 0.001) {
        vx = (dx / d) * e.speed;
        vy = (dy / d) * e.speed;
      }
      nearby.length = 0;
      hash.queryCircle(e.pos.x, e.pos.y, e.radius + MAX_ENEMY_RADIUS, nearby);
      let sx = 0;
      let sy = 0;
      for (const o of nearby) {
        if (o === e || o.dead) continue;
        const ox = e.pos.x - o.pos.x;
        const oy = e.pos.y - o.pos.y;
        const rr = e.radius + o.radius;
        const od2 = ox * ox + oy * oy;
        if (od2 >= rr * rr || od2 < 1e-9) continue;
        const od = Math.sqrt(od2);
        const w =
          COMBAT.separationSpeed * Math.min(1, (rr - od) / rr);
        sx += (ox / od) * w;
        sy += (oy / od) * w;
      }
      const sLen = Math.hypot(sx, sy);
      if (sLen > COMBAT.separationSpeed) {
        sx = (sx / sLen) * COMBAT.separationSpeed;
        sy = (sy / sLen) * COMBAT.separationSpeed;
      }
      let kbx = 0;
      let kby = 0;
      if (e.kbTime > 0) {
        const f = e.kbTime / COMBAT.knockbackTime;
        kbx = e.kbx * f;
        kby = e.kby * f;
        e.kbTime = Math.max(0, e.kbTime - dt);
      }
      e.vel.x = vx + sx + kbx;
      e.vel.y = vy + sy + kby;
      const eLimit = ARENA_HALF - e.radius;
      e.pos.x = clamp(e.pos.x + e.vel.x * dt, -eLimit, eLimit);
      e.pos.y = clamp(e.pos.y + e.vel.y * dt, -eLimit, eLimit);
    }

    // 接触伤害：敌人冷却好了且玩家不在无敌期才打（无敌期不消耗敌人冷却）
    for (const e of enemies) {
      if (player.hp <= 0) break;
      if (e.attackCd > 0 || t < player.invulnUntil) continue;
      const dx = player.pos.x - e.pos.x;
      const dy = player.pos.y - e.pos.y;
      const rr = e.radius + player.radius;
      if (dx * dx + dy * dy >= rr * rr) continue;
      e.attackCd = e.attackCooldown;
      const dmg = e.damage * stats.armorMul;
      player.hp -= dmg;
      player.invulnUntil = t + PLAYER.invulnTime;
      events.push({ type: 'hurt', damage: dmg, hp: Math.max(0, player.hp) });
    }

    // 宝石磁吸与拾取（进入磁吸半径后锁定朝玩家飞，飞到拾取半径内算捡到）
    const magnetRadius = PLAYER.magnetRadius * stats.magnetMul;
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
        player.xp += g.value * stats.xpMul;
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

    // 死亡优先于升级（同一步既攒满经验又血空，先死）
    if (player.hp <= 0) {
      player.hp = 0;
      state.phase = 'dead';
      player.vel.x = 0;
      player.vel.y = 0;
      events.push({
        type: 'death',
        survivalTime: t,
        kills: state.kills,
        level: player.level,
      });
      return events;
    }

    // 经验满升级：溢出保留，积压等级逐个三选一，期间保持暂停
    if (player.xp >= player.xpNext) {
      while (player.xp >= player.xpNext) {
        player.xp -= player.xpNext;
        player.level++;
        player.xpNext = xpNextFor(player.level);
        pendingLevels++;
      }
      state.phase = 'levelup';
      player.vel.x = 0;
      player.vel.y = 0;
      state.pendingChoices = drawChoices(rng, stats.stacks);
      events.push({
        type: 'levelup',
        level: player.level,
        choices: state.pendingChoices,
      });
    }

    return events;
  }

  function chooseUpgrade(id: UpgradeId): SimEvent[] {
    if (state.phase !== 'levelup' || !state.pendingChoices) return [];
    if (!state.pendingChoices.some((c) => c.id === id)) return [];

    if (id === 'heal') {
      player.hp = Math.min(player.maxHp, player.hp + UPGRADE_EFFECTS.healAmount);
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

    pendingLevels--;
    if (pendingLevels > 0) {
      state.pendingChoices = drawChoices(rng, stats.stacks);
      return [
        { type: 'levelup', level: player.level, choices: state.pendingChoices },
      ];
    }
    state.phase = 'playing';
    state.pendingChoices = null;
    return [];
  }

  return { state, step, chooseUpgrade };
}
