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
    if (++guard > seconds * 60 + 100000) throw new Error('runaway loop');
    if (sim.state.phase === 'levelup') {
      const evs = sim.chooseUpgrade(choose(sim.state.pendingChoices));
      if (track) track(evs, sim);
      continue;
    }
    const evs = sim.step(DT, policy(sim.state));
    if (track) track(evs, sim);
  }
}

const stationary = () => ({ moveX: 0, moveY: 0 });
const chooseFirst = (choices) => choices[0].id;
const STRONG = ['projectile', 'damage', 'fireRate', 'pierce', 'crit', 'armor', 'maxHp', 'regen', 'magnet', 'moveSpeed', 'range', 'xpGain', 'heal'];
const chooseStrong = (choices) => {
  for (const id of STRONG) if (choices.some((c) => c.id === id)) return id;
  return choices[0].id;
};
// 捡宝石机器人：敌人贴近先逃，否则朝最近宝石走
function gemBot(state) {
  const p = state.player.pos;
  let nearestEnemy = null;
  let nd = Infinity;
  for (const e of state.enemies) {
    const d = Math.hypot(e.pos.x - p.x, e.pos.y - p.y);
    if (d < nd) { nd = d; nearestEnemy = e; }
  }
  if (nearestEnemy && nd < 130) {
    const dx = p.x - nearestEnemy.pos.x;
    const dy = p.y - nearestEnemy.pos.y;
    const l = Math.hypot(dx, dy) || 1;
    return { moveX: dx / l, moveY: dy / l };
  }
  let nearestGem = null;
  let gd = Infinity;
  for (const g of state.gems) {
    const d = Math.hypot(g.pos.x - p.x, g.pos.y - p.y);
    if (d < gd) { gd = d; nearestGem = g; }
  }
  if (nearestGem && gd > 4) {
    return { moveX: (nearestGem.pos.x - p.x) / gd, moveY: (nearestGem.pos.y - p.y) / gd };
  }
  return { moveX: 0, moveY: 0 };
}

// ---------- 0. 经验曲线数值 ----------
// 注意：DESIGN 公式 floor(4+3n+0.45n²) 算出 4,7,11,17,23,30,38,47,56,67，
// 与同段列举的 4,7,11,16,22,29,37,46,56,67 在 4→5 至 8→9 差 1。
// 实现照公式（规则定义），列举值疑似手算误差，已报主脑待设计定夺。
const curve = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(xpNextFor);
check('经验曲线（照公式）4,7,11,17,23,30,38,47,56,67',
  JSON.stringify(curve) === JSON.stringify([4, 7, 11, 17, 23, 30, 38, 47, 56, 67]),
  curve.join(','));

// ---------- 1. 刷怪节奏 + 敌人追玩家 ----------
{
  const sim = createSim(42);
  run(sim, 0.9, stationary, chooseFirst);
  const beforeFirst = sim.state.enemies.length;
  run(sim, 0.3, stationary, chooseFirst); // t≈1.2
  const first = sim.state.enemies[0];
  const d1 = first ? Math.hypot(first.pos.x, first.pos.y) : -1;
  run(sim, 1.0, stationary, chooseFirst); // t≈2.2
  const same = sim.state.enemies.find((e) => e.id === first.id);
  const d2 = same ? Math.hypot(same.pos.x, same.pos.y) : -1;
  check('第1秒前无怪、第1秒刷第一批', beforeFirst === 0 && !!first,
    `t=0.9 敌人=${beforeFirst}, t=1.2 敌人=${sim.state.enemies.length}`);
  // 刷怪环 520±40（距玩家最少 480），t≈1.2 时已追 0.2s，距离应在 440 以上
  check('敌人朝玩家追（1秒距离缩短≈95）', d1 > 440 && d2 > 0 && d1 - d2 > 70,
    `距离 ${d1.toFixed(0)} -> ${d2.toFixed(0)}`);
}

// ---------- 2. 自动攻击击杀、掉宝石、磁吸拾取、第一次升级 ----------
{
  const sim = createSim(42);
  let firstKill = -1, firstPickup = -1, firstLevelup = -1, pickups = 0;
  run(sim, 30, gemBot, chooseFirst, (evs, s) => {
    for (const ev of evs) {
      if (ev.type === 'kill' && firstKill < 0) firstKill = s.state.time;
      if (ev.type === 'gemPickup') { pickups++; if (firstPickup < 0) firstPickup = s.state.time; }
      if (ev.type === 'levelup' && firstLevelup < 0) firstLevelup = s.state.time;
    }
  });
  check('自动攻击能击杀', sim.state.kills > 0 && firstKill > 0,
    `首杀 t=${firstKill.toFixed(1)}s, 30s击杀=${sim.state.kills}`);
  check('宝石磁吸拾取', pickups > 0,
    `首捡 t=${firstPickup.toFixed(1)}s, 30s拾取=${pickups}颗`);
  check('经验满触发升级', firstLevelup > 0 && sim.state.player.level >= 2,
    `首次升级 t=${firstLevelup.toFixed(1)}s, 30s等级=${sim.state.player.level}`);
}

// ---------- 3. 升级暂停冻结 + chooseUpgrade 恢复 + 非法选择无操作 ----------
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
    if (sim.step(DT, { moveX: 1, moveY: 0 }).length !== 0) emptyEvents = false;
  }
  const stillFrozen = sim.state.time === frozenTime &&
    (!enemyPos || (sim.state.enemies[0].pos.x === enemyPos.x && sim.state.enemies[0].pos.y === enemyPos.y));
  const choices = sim.state.pendingChoices;
  const badId = ['damage', 'fireRate', 'moveSpeed', 'maxHp', 'regen', 'magnet',
    'projectile', 'pierce', 'crit', 'armor', 'range', 'xpGain', 'heal']
    .find((id) => !choices.some((c) => c.id === id));
  const badResult = sim.chooseUpgrade(badId);
  const stillLevelup = sim.state.phase === 'levelup';
  // 逐个选完积压等级
  let chain = 0;
  while (sim.state.phase === 'levelup' && chain < 10) {
    sim.chooseUpgrade(sim.state.pendingChoices[0].id);
    chain++;
  }
  check('升级暂停：时间与敌人冻结、step 返回空', inLevelup && stillFrozen && emptyEvents,
    `冻结于 t=${frozenTime.toFixed(1)}s, 选项=${choices.map((c) => c.id).join('/')}`);
  check('非法 chooseUpgrade 无操作', badResult.length === 0 && stillLevelup, `试了 ${badId}`);
  check('chooseUpgrade 后恢复 playing（积压逐个弹）',
    sim.state.phase === 'playing' && sim.state.pendingChoices === null,
    `连选 ${chain} 次后恢复, 等级=${sim.state.player.level}`);
}

// ---------- 4. 强化生效（damage +20%） ----------
{
  const sim = createSim(99);
  let applied = false;
  let guard = 0;
  while (!applied && sim.state.phase !== 'dead' && guard++ < 60 * 180) {
    if (sim.state.phase === 'levelup') {
      const dmg = sim.state.pendingChoices.find((c) => c.id === 'damage');
      if (dmg) {
        const before = sim.state.player.stats.damageMul;
        sim.chooseUpgrade('damage');
        applied = true;
        check('选星尘火力后 damageMul 1->1.2、stacks=1',
          Math.abs(sim.state.player.stats.damageMul - (before + 0.2)) < 1e-9 &&
          sim.state.player.stats.stacks.damage === 1,
          `damageMul=${sim.state.player.stats.damageMul}`);
      } else {
        sim.chooseUpgrade(sim.state.pendingChoices[0].id);
      }
      continue;
    }
    sim.step(DT, gemBot(sim.state));
  }
  if (!applied) check('选星尘火力后 damageMul 1->1.2、stacks=1', false, '180s 内没抽到 damage');
}

// ---------- 5. 重锤者第75秒强制刷出 ----------
{
  const sim = createSim(42);
  let bruteSeenAt = -1;
  run(sim, 85, gemBot, chooseStrong, (evs, s) => {
    if (bruteSeenAt < 0 && s.state.enemies.some((e) => e.kind === 'brute')) {
      bruteSeenAt = s.state.time;
    }
  });
  check('重锤者出现（60s后概率刷+75s强制刷）', bruteSeenAt > 0,
    `首见 t=${bruteSeenAt.toFixed(1)}s, 85s时 hp=${sim.state.player.hp.toFixed(0)} 等级=${sim.state.player.level} 击杀=${sim.state.kills}`);
}

// ---------- 6. 受伤掉血 + 站着不动240秒内必死（强构筑自动选） ----------
{
  const sim = createSim(42);
  let hurts = 0, deaths = 0, deathTime = -1, maxEnemies = 0;
  run(sim, 300, stationary, chooseStrong, (evs, s) => {
    maxEnemies = Math.max(maxEnemies, s.state.enemies.length);
    for (const ev of evs) {
      if (ev.type === 'hurt') hurts++;
      if (ev.type === 'death') { deaths++; deathTime = ev.survivalTime; }
    }
  });
  const afterDeath = sim.step(DT, stationary());
  check('玩家受伤掉血', hurts > 0, `受伤 ${hurts} 次`);
  check('站着不动240秒内被淹死', sim.state.phase === 'dead' && deathTime > 0 && deathTime < 240,
    `死亡 t=${deathTime.toFixed(1)}s, 击杀=${sim.state.kills}, 等级=${sim.state.player.level}, 场上峰值=${maxEnemies}只`);
  check('death 事件只抛一次、死后 step 返回空', deaths === 1 && afterDeath.length === 0);
}

// ---------- 7. 同 seed 确定性 ----------
{
  function snapshot(seed) {
    const sim = createSim(seed);
    run(sim, 60, gemBot, chooseStrong);
    const s = sim.state;
    return JSON.stringify({
      time: s.time, kills: s.kills, phase: s.phase,
      player: s.player, enemies: s.enemies,
      projectiles: s.projectiles, gems: s.gems,
    });
  }
  const a = snapshot(1234);
  const b = snapshot(1234);
  const c = snapshot(5678);
  check('同 seed 两次运行结果一致', a === b, `快照长度 ${a.length}`);
  check('不同 seed 结果不同', a !== c);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
