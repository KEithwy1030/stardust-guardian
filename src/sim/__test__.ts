// @ts-nocheck
// 模拟层自测：node src/sim/__test__.ts 直接运行。
// 项目内 import 按 Vite/tsc 约定不带扩展名，Node ESM 解析不了，
// 这里注册一个解析钩子给相对路径补 .ts 后缀（只影响本测试进程）。
import { register } from 'node:module';

const loader =
  "export async function resolve(spec, ctx, next) {" +
  "  try { return await next(spec, ctx); }" +
  "  catch (e) {" +
  "    if (spec.startsWith('./') || spec.startsWith('../'))" +
  "      return next(spec + '.ts', ctx);" +
  "    throw e;" +
  "  }" +
  "}";
register('data:text/javascript,' + encodeURIComponent(loader), import.meta.url);

const { createSim } = await import('./sim.ts');
const { xpNextFor } = await import('./config.ts');

const DT = 1 / 60;
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('PASS', name, detail ?? '');
  } else {
    failed++;
    console.log('FAIL', name, detail ?? '');
  }
}

// 机器人跑模拟：policy(state)->input，choose(choices)->id（升级自动选）
function run(sim, seconds, policy, choose, track) {
  const target = sim.state.time + seconds;
  let guard = 0;
  while (sim.state.time < target && sim.state.phase !== 'dead') {
    if (++guard > seconds * 60 + 200000) throw new Error('runaway loop');
    if (sim.state.phase === 'levelup') {
      const evs = sim.chooseUpgrade(choose(sim.state.pendingChoices));
      if (track) track(evs, sim);
      continue;
    }
    const evs = sim.step(DT, policy(sim.state));
    if (track) track(evs, sim);
  }
}

const stationary = () => ({ moveX: 0, moveY: 0, dash: false });
const chooseFirst = (choices) => choices[0].id;
const STRONG = ['chain', 'blades', 'nova', 'projectile', 'damage', 'fireRate',
  'pierce', 'moveSpeed', 'crit', 'armor', 'maxHp', 'regen', 'magnet', 'heal'];
const chooseStrong = (choices) => {
  for (const id of STRONG) if (choices.some((c) => c.id === id)) return id;
  return choices[0].id;
};

// 捡宝石机器人：敌人贴近先逃（太近就冲刺），否则朝最近宝石/宝箱走
function gemBot(state) {
  const p = state.player.pos;
  let nearestEnemy = null;
  let nd = Infinity;
  for (const e of state.enemies) {
    const d = Math.hypot(e.pos.x - p.x, e.pos.y - p.y);
    if (d < nd) { nd = d; nearestEnemy = e; }
  }
  if (nearestEnemy && nd < 210) {
    const dx = p.x - nearestEnemy.pos.x;
    const dy = p.y - nearestEnemy.pos.y;
    const l = Math.hypot(dx, dy) || 1;
    return { moveX: dx / l, moveY: dy / l, dash: nd < 90 && state.dashCooldown <= 0 };
  }
  const targets = state.chests.length ? state.chests : state.gems;
  let nearest = null;
  let gd = Infinity;
  for (const g of targets) {
    const d = Math.hypot(g.pos.x - p.x, g.pos.y - p.y);
    if (d < gd) { gd = d; nearest = g; }
  }
  if (nearest && gd > 4) {
    return { moveX: (nearest.pos.x - p.x) / gd, moveY: (nearest.pos.y - p.y) / gd, dash: false };
  }
  return { moveX: 0, moveY: 0, dash: false };
}

// 认真走位机器人：势场逃怪 + 切向绕圈风筝（避免被环形包围时势场抵消站桩）
// + 安全时捡宝石/宝箱 + 贴墙回避 + 危险冲刺
function seriousBot(state) {
  const p = state.player.pos;
  let fx = 0, fy = 0;
  let nearest = Infinity;
  for (const e of state.enemies) {
    const dx = p.x - e.pos.x;
    const dy = p.y - e.pos.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d < nearest) nearest = d;
    if (d < 380) {
      let w = (380 - d) / 380;
      w = w * w * 3.5;
      if (e.charging) w *= 2.5;
      fx += (dx / d) * w;
      fy += (dy / d) * w;
    }
  }
  // 切向分量：沿逆时针绕圈，把怪群甩成一条尾巴
  const fLen = Math.hypot(fx, fy);
  if (fLen > 0.01) {
    const tx = -fy / fLen;
    const ty = fx / fLen;
    fx += tx * fLen * 0.6;
    fy += ty * fLen * 0.6;
  }
  const targets = state.chests.length ? state.chests : state.gems;
  let nearestT = null;
  let td = Infinity;
  for (const g of targets) {
    const d = Math.hypot(g.pos.x - p.x, g.pos.y - p.y);
    if (d < td) { td = d; nearestT = g; }
  }
  const safeDist = state.chests.length ? 150 : 210;
  if (nearestT && td > 10 && nearest > safeDist) {
    const w = state.chests.length ? 1.2 : 0.6;
    fx += ((nearestT.pos.x - p.x) / td) * w;
    fy += ((nearestT.pos.y - p.y) / td) * w;
  }
  // 贴墙回避（竞技场半宽 1200）
  const wall = 760;
  if (p.x > wall) fx -= ((p.x - wall) / 440) * 3;
  if (p.x < -wall) fx += ((-wall - p.x) / 440) * 3;
  if (p.y > wall) fy -= ((p.y - wall) / 440) * 3;
  if (p.y < -wall) fy += ((-wall - p.y) / 440) * 3;
  const l = Math.hypot(fx, fy);
  if (l < 0.01) return { moveX: 1, moveY: 0, dash: false };
  return {
    moveX: fx / l,
    moveY: fy / l,
    dash: nearest < 95 && state.dashCooldown <= 0,
  };
}

// ---------- 0. 经验曲线数值 ----------
const curve = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(xpNextFor);
check('经验曲线（照公式）4,7,11,17,23,30,38,47,56,67',
  JSON.stringify(curve) === JSON.stringify([4, 7, 11, 17, 23, 30, 38, 47, 56, 67]),
  curve.join(','));

// ---------- 1. 开局预置 10 只 + 追击者移速 135 ----------
{
  const sim = createSim(42);
  const opening = sim.state.enemies.length;
  const dists = sim.state.enemies.map((e) => Math.hypot(e.pos.x, e.pos.y));
  const inRing = dists.every((d) => d >= 335 && d <= 465);
  sim.step(DT, stationary());
  const maxVel = Math.max(...sim.state.enemies.map((e) => Math.hypot(e.vel.x, e.vel.y)));
  check('开局预置10只怪在340-460环带', opening === 10 && inRing,
    `数量=${opening}, 距离 ${Math.min(...dists).toFixed(0)}-${Math.max(...dists).toFixed(0)}`);
  check('追击者移速≈135', maxVel > 125 && maxVel < 150, `最大速度=${maxVel.toFixed(0)}`);
}

// ---------- 2. 冲刺位移、冷却、无敌 ----------
{
  const sim = createSim(42);
  const evs = sim.step(DT, { moveX: 1, moveY: 0, dash: true });
  const dashEvent = evs.some((e) => e.type === 'dash');
  const invuln = sim.state.player.invulnUntil > sim.state.time;
  for (let i = 0; i < 11; i++) sim.step(DT, stationary());
  const xAfter = sim.state.player.pos.x;
  const cdAfter = sim.state.dashCooldown;
  const evs2 = sim.step(DT, { moveX: 1, moveY: 0, dash: true });
  const secondBlocked = !evs2.some((e) => e.type === 'dash');
  run(sim, 2.4, seriousBot, chooseFirst);
  let thirdDash = false;
  for (let i = 0; i < 240 && !thirdDash; i++) { // 机器人等待期可能自己冲过，等冷却走完
    const e3 = sim.step(DT, { moveX: 1, moveY: 0, dash: true });
    thirdDash = e3.some((e) => e.type === 'dash');
    if (sim.state.phase === 'levelup') sim.chooseUpgrade(sim.state.pendingChoices[0].id);
  }
  check('冲刺触发+无敌+位移≈83px', dashEvent && invuln && xAfter > 70 && xAfter < 95,
    `位移=${xAfter.toFixed(0)}px`);
  check('冲刺冷却2.2秒内不能再冲、冷却后能冲', cdAfter > 1.9 && secondBlocked && thirdDash,
    `冲后冷却=${cdAfter.toFixed(2)}s`);
}

// ---------- 3. 战斗闭环 + Lv.3 武器三选一 ----------
{
  const sim = createSim(42);
  let firstKill = -1, firstPickup = -1, firstLevelup = -1, pickups = 0;
  let weaponChoicesSeen = false;
  run(sim, 40, seriousBot, (choices) => {
    if (choices.every((c) => c.kind === 'weapon')) weaponChoicesSeen = true;
    return chooseStrong(choices);
  }, (evs, s) => {
    for (const ev of evs) {
      if (ev.type === 'kill' && firstKill < 0) firstKill = s.state.time;
      if (ev.type === 'gemPickup') { pickups++; if (firstPickup < 0) firstPickup = s.state.time; }
      if (ev.type === 'levelup' && firstLevelup < 0) firstLevelup = s.state.time;
    }
  });
  check('自动攻击击杀+宝石拾取+升级', sim.state.kills > 0 && pickups > 0 && firstLevelup > 0,
    `首杀=${firstKill.toFixed(1)}s 首捡=${firstPickup.toFixed(1)}s 首升=${firstLevelup.toFixed(1)}s 40s等级=${sim.state.player.level} 击杀=${sim.state.kills}`);
  check('Lv.3给武器三选一并已装备', weaponChoicesSeen && sim.state.weapons.length >= 1,
    `武器=${sim.state.weapons.join('/')}`);
}

// ---------- 4. 升级暂停冻结 + 非法选择 + 恢复 ----------
{
  const sim = createSim(7);
  let guard = 0;
  while (sim.state.phase !== 'levelup' && sim.state.phase !== 'dead' && guard++ < 60 * 120) {
    sim.step(DT, gemBot(sim.state));
  }
  const inLevelup = sim.state.phase === 'levelup';
  const frozenTime = sim.state.time;
  const enemyPos = sim.state.enemies[0] ? { ...sim.state.enemies[0].pos } : null;
  let emptyEvents = true;
  for (let i = 0; i < 120; i++) {
    if (sim.step(DT, { moveX: 1, moveY: 0, dash: true }).length !== 0) emptyEvents = false;
  }
  const stillFrozen = sim.state.time === frozenTime &&
    (!enemyPos || (sim.state.enemies[0].pos.x === enemyPos.x && sim.state.enemies[0].pos.y === enemyPos.y));
  const choices = sim.state.pendingChoices;
  const badId = ['damage', 'fireRate', 'moveSpeed', 'maxHp', 'regen', 'magnet',
    'projectile', 'pierce', 'crit', 'armor', 'heal', 'blades', 'nova', 'chain']
    .find((id) => !choices.some((c) => c.id === id));
  const badResult = sim.chooseUpgrade(badId);
  const stillLevelup = sim.state.phase === 'levelup';
  let chain = 0;
  while (sim.state.phase === 'levelup' && chain < 10) {
    sim.chooseUpgrade(sim.state.pendingChoices[0].id);
    chain++;
  }
  check('升级暂停冻结、非法选择无操作、选完恢复',
    inLevelup && stillFrozen && emptyEvents && badResult.length === 0 && stillLevelup &&
    sim.state.phase === 'playing' && sim.state.pendingChoices === null,
    `冻结 t=${frozenTime.toFixed(1)}s 选项=${choices.map((c) => c.id).join('/')}`);
}

// ---------- 5. meta：开局三选一 / startXp / 倍率加成 ----------
{
  const sim = createSim(1, { freeStartUpgrade: true, damageMul: 1.5, hpBonus: 30, magnetMul: 2 });
  const okStart = sim.state.phase === 'levelup' &&
    sim.state.pendingChoices.every((c) => c.kind === 'stat') &&
    Math.abs(sim.state.player.stats.damageMul - 1.5) < 1e-9 &&
    sim.state.player.maxHp === 130 && sim.state.player.hp === 130 &&
    Math.abs(sim.state.player.stats.magnetMul - 2) < 1e-9;
  sim.chooseUpgrade(sim.state.pendingChoices[0].id);
  const sim2 = createSim(1, { startXp: 11 });
  const okXp = sim2.state.player.level === 3 && sim2.state.phase === 'levelup';
  sim2.chooseUpgrade(sim2.state.pendingChoices[0].id); // Lv.2 stat
  const weaponNext = sim2.state.pendingChoices.every((c) => c.kind === 'weapon');
  check('meta开局三选一+倍率/血量加成', okStart && sim.state.phase === 'playing');
  check('meta startXp直达Lv.3且第二选是武器', okXp && weaponNext,
    `等级=${sim2.state.player.level} 选项=${sim2.state.pendingChoices.map((c) => c.id).join('/')}`);
}

// ---------- 6. 武器伤害（blades/nova/chain 各一局） ----------
function weaponRun(weaponId, seconds) {
  const sim = createSim(42, { startXp: 11 });
  sim.chooseUpgrade(sim.state.pendingChoices[0].id); // Lv.2 stat
  sim.chooseUpgrade(weaponId); // Lv.3 武器
  const seen = { events: new Set(), damages: [] };
  run(sim, seconds, gemBot, chooseStrong, (evs) => {
    for (const ev of evs) {
      seen.events.add(ev.type);
      if (ev.type === 'hit') seen.damages.push(ev.damage);
    }
  });
  return { sim, seen };
}
{
  const b = weaponRun('blades', 25);
  const bladeHit = b.seen.damages.some((d) => Math.abs(d - 18) < 0.01 || Math.abs(d - 36) < 0.01);
  check('环绕星刃造成18伤害', b.sim.state.weapons.includes('blades') && bladeHit,
    `击杀=${b.sim.state.kills}`);
  const n = weaponRun('nova', 25);
  const novaHit = n.seen.damages.some((d) => Math.abs(d - 26) < 0.01 || Math.abs(d - 52) < 0.01);
  check('新星脉冲事件+26伤害', n.seen.events.has('nova') && novaHit,
    `击杀=${n.sim.state.kills}`);
  const c = weaponRun('chain', 25);
  const chainHit = c.seen.damages.some((d) =>
    [30, 21, 14.7, 10.29, 60, 42].some((v) => Math.abs(d - v) < 0.05));
  check('连锁闪电事件+衰减伤害', c.seen.events.has('chain') && chainHit,
    `击杀=${c.sim.state.kills}`);
}

// ---------- 7. 进化（blades+移速叠满 / nova+穿透叠满，扫种子） ----------
{
  let bladesEvo = false;
  let novaEvo = false;
  for (let seed = 1; seed <= 40 && !(bladesEvo && novaEvo); seed++) {
    for (const [weapon, keyStat] of [['blades', 'moveSpeed'], ['nova', 'pierce']]) {
      if (weapon === 'blades' && bladesEvo) continue;
      if (weapon === 'nova' && novaEvo) continue;
      const sim = createSim(seed, { startXp: 600 });
      let guard = 0;
      while (sim.state.phase === 'levelup' && guard++ < 40) {
        const choices = sim.state.pendingChoices;
        const pick = choices.find((c) => c.id === weapon) ||
          choices.find((c) => c.id === keyStat) || choices[0];
        const evs = sim.chooseUpgrade(pick.id);
        for (const ev of evs) {
          if (ev.type === 'evolution' && ev.weapon === 'blades') bladesEvo = true;
          if (ev.type === 'evolution' && ev.weapon === 'nova') novaEvo = true;
        }
      }
    }
  }
  check('进化触发（星刃双圈/脉冲清屏）', bladesEvo && novaEvo,
    `blades=${bladesEvo} nova=${novaEvo}`);
}

// ---------- 8. 星潮/精英按时刷 + charger蓄力冲锋 + splitter分裂（扫种子） ----------
{
  let tideAt = -1, eliteAt = -1, chargerCharging = false, chargerDash = false;
  let smallSeen = false, bruteSeen = false;
  for (let seed = 1; seed <= 4; seed++) {
    const sim = createSim(seed * 111);
    run(sim, 140, seriousBot, chooseStrong, (evs, s) => {
      for (const ev of evs) {
        if (ev.type === 'tideWarning' && tideAt < 0) tideAt = s.state.time;
        if (ev.type === 'eliteSpawn' && eliteAt < 0) eliteAt = s.state.time;
        if (ev.type === 'kill' && ev.kind === 'small') smallSeen = true;
      }
      for (const e of s.state.enemies) {
        if (e.kind === 'brute') bruteSeen = true;
        if (e.kind === 'small') smallSeen = true;
        if (e.kind === 'charger' && e.charging) chargerCharging = true;
        if (e.kind === 'charger' && Math.hypot(e.vel.x, e.vel.y) > 300) chargerDash = true;
      }
    });
    if (tideAt > 0 && eliteAt > 0 && chargerCharging && chargerDash && smallSeen) break;
  }
  check('星潮45秒预警、精英60秒刷出',
    tideAt > 44.9 && tideAt < 45.2 && eliteAt > 59.9 && eliteAt < 60.2,
    `星潮 t=${tideAt.toFixed(1)} 精英 t=${eliteAt.toFixed(1)}`);
  check('charger蓄力+冲锋、splitter分裂出small、brute出现',
    chargerCharging && chargerDash && smallSeen && bruteSeen,
    `蓄力=${chargerCharging} 冲锋=${chargerDash} small=${smallSeen} brute=${bruteSeen}`);
}

// ---------- 9. 宝箱：精英掉箱、开箱回血+稀有三选一 ----------
{
  const sim = createSim(42, { damageMul: 50 });
  let chestSeen = false, chestOpenSeen = false, rareOk = false;
  run(sim, 90, gemBot, chooseStrong, (evs, s) => {
    for (const ev of evs) {
      if (ev.type === 'chest') chestSeen = true;
      if (ev.type === 'chestOpen') {
        chestOpenSeen = true;
        const rare = ['projectile', 'pierce', 'crit', 'damage', 'fireRate', 'armor', 'heal'];
        // 开箱后紧接着的 levelup 事件选项应全是稀有池
        const lv = evs.find((e) => e.type === 'levelup');
        if (lv) rareOk = lv.choices.every((c) => rare.includes(c.id));
      }
    }
  });
  check('精英掉宝箱、开箱进稀有三选一', chestSeen && chestOpenSeen && rareOk,
    `掉箱=${chestSeen} 开箱=${chestOpenSeen} 稀有=${rareOk} 击杀=${sim.state.kills}`);
}

// ---------- 10. 连杀/星尘/里程碑 ----------
{
  const sim = createSim(42, { damageMul: 3 });
  let maxCombo = 0, comboMs = false, milestoneEv = false;
  run(sim, 70, seriousBot, chooseStrong, (evs, s) => {
    maxCombo = Math.max(maxCombo, s.state.combo);
    for (const ev of evs) {
      if (ev.type === 'comboMilestone' && ev.combo === 10) comboMs = true;
      if (ev.type === 'milestone') milestoneEv = true;
    }
  });
  check('连杀累计+10连里程碑事件', maxCombo >= 10 && comboMs, `最高连杀=${maxCombo}`);
  check('星尘=击杀+存活、里程碑达成',
    sim.state.stardust >= sim.state.kills + 20 && milestoneEv &&
    sim.state.milestones.includes('survive60'),
    `星尘=${sim.state.stardust} 击杀=${sim.state.kills} 里程碑=${sim.state.milestones.join('/')}`);
}

// ---------- 11. 复活一次 + dying慢动作 + 站着不动240秒内死 ----------
{
  const sim = createSim(42, { revive: true });
  let revives = 0, deaths = 0, deathTime = -1, dyingSeen = false;
  run(sim, 300, stationary, chooseStrong, (evs, s) => {
    if (s.state.phase === 'dying') dyingSeen = true;
    for (const ev of evs) {
      if (ev.type === 'revive') revives++;
      if (ev.type === 'death') { deaths++; deathTime = ev.survivalTime; }
    }
  });
  const afterDeath = sim.step(DT, stationary());
  check('复活只一次、dying后dead、death只抛一次',
    revives === 1 && dyingSeen && deaths === 1 && sim.state.phase === 'dead' &&
    afterDeath.length === 0,
    `复活=${revives} 死亡 t=${deathTime.toFixed(1)}s`);
  check('站着不动240秒内被淹死', deathTime > 0 && deathTime < 240,
    `死亡 t=${deathTime.toFixed(1)}s 击杀=${sim.state.kills} 等级=${sim.state.player.level}`);
}

// ---------- 12. 认真走位机器人活过120秒 ----------
{
  const results = [];
  for (const seed of [42, 7, 1234]) {
    const sim = createSim(seed);
    run(sim, 120, seriousBot, chooseStrong);
    const alive = sim.state.phase === 'playing' || sim.state.phase === 'levelup';
    results.push({ seed, alive, hp: sim.state.player.hp, level: sim.state.player.level, kills: sim.state.kills, time: sim.state.time });
  }
  const aliveCount = results.filter((r) => r.alive).length;
  check('认真走位活过120秒（3种子至少2个）', aliveCount >= 2,
    results.map((r) => `#${r.seed} ${r.alive ? '活' : '死'} hp=${r.hp.toFixed(0)} Lv${r.level} 杀${r.kills}`).join(' | '));
}

// ---------- 13. 同 seed 确定性 ----------
{
  function snapshot(seed) {
    const sim = createSim(seed);
    run(sim, 60, gemBot, chooseStrong);
    return JSON.stringify(sim.state);
  }
  const a = snapshot(1234);
  const b = snapshot(1234);
  const c = snapshot(5678);
  check('同 seed 两次运行结果一致', a === b, `快照长度 ${a.length}`);
  check('不同 seed 结果不同', a !== c);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
