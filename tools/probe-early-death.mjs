// 探针：复刻 blind-sim 代理逐秒追踪速死局（hp/位移/近身怪/held 向量/受伤事件）
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('./') && !spec.endsWith('.ts')) {
      try { return await next(spec + '.ts', ctx); } catch {}
    }
    return next(spec, ctx);
  }`), import.meta.url);
const { createSim } = await import('../src/sim/sim.ts');

function rngFactory(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SEED = 424242, CAP = 480;

// 与 blind-sim.mjs 完全一致的代理；trace=true 时逐秒打印
function blindRun(seed, rnd, runCount, trace) {
  const sim = createSim(seed, { runCount });
  const dt = 1 / 30;
  let held = { moveX: 0, moveY: 0, dash: false };
  let nextThink = 0, cardPicks = 0, dashes = 0;
  let lastKillT = 0, lastKills = 0, guard = 0;
  let lastLog = -1, prevHp = sim.state.player.hp, prevPos = { ...sim.state.player.pos };
  let stillTime = 0, hurtEvents = [];
  while (guard++ < CAP * 30 + 20000) {
    const s = sim.state;
    if (s.phase === 'levelup') { sim.chooseOption(Math.floor(rnd() * s.pendingChoices.length)); cardPicks++; continue; }
    if (s.phase === 'choice') { const o = s.pendingEventChoice?.options ?? []; if (o.length) sim.applyChoice(o[Math.floor(rnd() * o.length)].id); continue; }
    if (s.phase === 'dead' || s.phase === 'victory' || s.time >= CAP) {
      if (trace) console.log(`  END t=${s.time.toFixed(1)} phase=${s.phase} hp=${s.player.hp.toFixed(0)} kills=${s.kills} lvl=${s.player.level} 静止累计=${stillTime.toFixed(1)}s 受伤事件=${hurtEvents.length} [${hurtEvents.map(h=>h.toFixed(1)).join(',')}] deathCause=${s.runStats?.deathCause}`);
      return { outcome: s.phase, durationGameSec: Math.round(s.time), kills: s.kills };
    }
    if (s.kills > lastKills) { lastKills = s.kills; lastKillT = s.time; }
    if (s.time > 90 && s.time - lastKillT > 60 && s.player.hp < s.player.maxHp * 0.35)
      return { outcome: 'quit-mid-run', durationGameSec: Math.round(s.time), kills: s.kills };
    if (s.time >= nextThink) {
      nextThink = s.time + 0.4;
      const p = s.player.pos;
      let nearest = null, nd = 1e9;
      for (const e of s.enemies) { const d = Math.hypot(e.pos.x - p.x, e.pos.y - p.y); if (d < nd) { nd = d; nearest = e.pos; } }
      let gem = null, gd = 1e9;
      for (const g of s.gems || []) { const d = Math.hypot(g.pos.x - p.x, g.pos.y - p.y); if (d < gd) { gd = d; gem = g.pos; } }
      let dx = 0, dy = 0, mode = 'idle';
      if (nearest && nd < 190) { dx = p.x - nearest.x; dy = p.y - nearest.y; mode = 'flee'; }
      else if (gem && gd < 300) { dx = gem.x - p.x; dy = gem.y - p.y; mode = 'gem'; }
      else { dx = -p.x * 0.01 + (rnd() - 0.5); dy = -p.y * 0.01 + (rnd() - 0.5); }
      if (rnd() < 0.12) { dx = (rnd() - 0.5) * 2; dy = (rnd() - 0.5) * 2; mode = 'derp'; }
      let mx = dx > 25 ? 1 : dx < -25 ? -1 : 0;
      let my = dy > 25 ? 1 : dy < -25 ? -1 : 0;
      const m = Math.hypot(mx, my) || 1;
      held = { moveX: mx / m, moveY: my / m, dash: false };
      if (nd < 95 && rnd() < 0.5) { held.dash = true; dashes++; }
      if (trace && Math.floor(s.time) !== lastLog) {
        lastLog = Math.floor(s.time);
        const near60 = s.enemies.filter(e => Math.hypot(e.pos.x-p.x, e.pos.y-p.y) < 60).length;
        const moved = Math.hypot(p.x - prevPos.x, p.y - prevPos.y);
        console.log(`  t=${s.time.toFixed(1)} hp=${s.player.hp.toFixed(0)} pos=(${p.x.toFixed(0)},${p.y.toFixed(0)}) 上秒位移=${moved.toFixed(0)} 敌=${s.enemies.length} 最近=${nd.toFixed(0)} <60px=${near60} mode=${mode} raw=(${dx.toFixed(1)},${dy.toFixed(1)}) held=(${held.moveX.toFixed(2)},${held.moveY.toFixed(2)}) kills=${s.kills}`);
        prevPos = { ...p };
      }
    }
    if (held.moveX === 0 && held.moveY === 0) stillTime += dt;
    const evs = sim.step(dt, held) || [];
    for (const ev of evs) if (ev.type === 'hurt') hurtEvents.push(s.time);
    if (s.player.hp < prevHp - 0.01 && !evs.some(e => e.type === 'hurt')) hurtEvents.push(s.time);
    prevHp = s.player.hp;
    held = { ...held, dash: false };
  }
  return { outcome: 'guard', durationGameSec: 0, kills: 0 };
}

// 复演指定会话到目标局（rnd 跨局共享，必须整会话复演）
function replay(sessionIdx, targetRun) {
  const rnd = rngFactory(SEED + sessionIdx * 7919);
  for (let runCount = 0; runCount <= targetRun; runCount++) {
    const trace = runCount === targetRun;
    console.log(`== session ${sessionIdx} runCount=${runCount}${trace ? ' (速死局追踪)' : ''}`);
    const r = blindRun(SEED + sessionIdx * 131 + runCount * 104729, rnd, runCount, trace);
    console.log(`   -> ${r.outcome} ${r.durationGameSec}s kills=${r.kills}`);
    // 复刻 blind-sim 重开判定消耗 rnd
    if (runCount < targetRun) {
      const pRestart = Math.max(0.05, Math.min(0.9, 0.25 + 0.45 * Math.min(1, r.kills / 300)
        + (r.durationGameSec > 150 ? 0.2 : 0) - (r.durationGameSec < 45 ? 0.15 : 0)
        + (r.outcome === 'victory' ? 0.1 : 0)));
      rnd(); // roll
    }
  }
}
replay(2, 1);   // 16s rc=1
replay(4, 1);   // 12s rc=1
replay(10, 3);  // 10s rc=3
replay(0, 3);   // 20s rc=3

// 对照：同种子同 runCount，换 novice 式走位（bot-harness 口径：240 半径势场躲全部怪、
// 0.4 秒反应延迟、随机选卡）——若活过开局，速死是盲测代理缺陷非游戏开局致命。
function noviceRun(seed, runCount) {
  const sim = createSim(seed, { runCount });
  const rnd = rngFactory(seed * 31 + 7);
  const dt = 1 / 30;
  let held = { moveX: 1, moveY: 0, dash: false }, nextThink = 0, guard = 0;
  while (sim.state.time < 200 && guard++ < 200 * 30 + 5000) {
    const s = sim.state;
    if (s.phase === 'levelup') { sim.chooseOption(Math.floor(rnd() * s.pendingChoices.length)); continue; }
    if (s.phase === 'choice') { const o = s.pendingEventChoice?.options ?? []; if (o.length) sim.applyChoice(o[Math.floor(rnd() * o.length)].id); continue; }
    if (s.phase === 'dead' || s.phase === 'victory') break;
    if (s.time >= nextThink) {
      nextThink = s.time + 0.4;
      const p = s.player.pos; let fx = 0, fy = 0, nd = 1e9;
      for (const e of s.enemies) {
        const dx = p.x - e.pos.x, dy = p.y - e.pos.y, d = Math.hypot(dx, dy) || 1;
        if (d < nd) nd = d;
        if (d < 240) { const w = (240 - d) / 240; fx += (dx / d) * w * w * 3.2; fy += (dy / d) * w * w * 3.2; }
      }
      fx += -p.y / 900 + Math.cos(s.time * 0.35) * 0.35 - p.x / 1400;
      fy += p.x / 900 + Math.sin(s.time * 0.35) * 0.35 - p.y / 1400;
      const m = Math.hypot(fx, fy) || 1;
      held = { moveX: fx / m, moveY: fy / m, dash: nd < 70 && s.dashCooldown <= 0 };
    }
    sim.step(dt, held); held = { ...held, dash: false };
  }
  const s = sim.state;
  return `${s.phase} t=${s.time.toFixed(0)} hp=${s.player.hp.toFixed(0)} kills=${s.kills}`;
}
console.log('== 对照 novice 走位同种子（速死局）');
for (const [i, rc, blind] of [[0,3,20],[1,3,11],[2,1,16],[4,1,12],[10,3,10],[11,2,13]]) {
  console.log(`  s${i} rc=${rc} 盲测=${blind}s -> novice: ${noviceRun(SEED + i * 131 + rc * 104729, rc)}`);
}
