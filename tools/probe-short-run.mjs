// 探针（2026-12-25 路A后段短局）：复演盲测 12 会话中后段 <40 秒短局
// （s2 rc=1 26s / s4 rc=3 13s / s5 rc=3 33s），逐秒追踪 hp/位置/近身怪/
// 决策模式/受伤事件，并做同种子换走位对照（novice 势场 / 盲测去发呆 /
// 盲测去 8 向量化），区分 bot 缺陷与游戏问题（刷怪贴脸/环绕/减压落差/无敌帧）。
// 用法: node tools/probe-short-run.mjs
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

// 与 blind-sim.mjs 当前代理逐条一致；opts: trace / noDerp / continuous（对照变体）
function blindRun(seed, rnd, runCount, opts = {}) {
  const sim = createSim(seed, { runCount });
  const dt = 1 / 30;
  let held = { moveX: 0, moveY: 0, dash: false }; let prevHeld = { x: 0, y: 0 };
  let nextThink = 0, cardPicks = 0, dashes = 0;
  let lastKillT = 0, lastKills = 0, guard = 0;
  let lastLog = -1, prevPos = { ...sim.state.player.pos };
  let stillTime = 0, derpTicks = 0, thinkTicks = 0, hurt = [];
  let minSpawnD = 1e9; // 新出现敌人距玩家最小距离（查刷怪贴脸）
  let knownIds = new Set(sim.state.enemies.map((e) => e.id));
  { const p = sim.state.player.pos;
    for (const e of sim.state.enemies) minSpawnD = Math.min(minSpawnD, Math.hypot(e.pos.x - p.x, e.pos.y - p.y)); }
  while (guard++ < CAP * 30 + 20000) {
    const s = sim.state;
    if (s.phase === 'levelup') { sim.chooseOption(Math.floor(rnd() * s.pendingChoices.length)); cardPicks++; continue; }
    if (s.phase === 'choice') { const o = s.pendingEventChoice?.options ?? []; if (o.length) sim.applyChoice(o[Math.floor(rnd() * o.length)].id); continue; }
    if (s.phase === 'dead' || s.phase === 'victory' || s.time >= CAP) {
      if (opts.trace) console.log(`  END t=${s.time.toFixed(1)} ${s.phase} hp=${s.player.hp.toFixed(0)} kills=${s.kills} lvl=${s.player.level} 静止=${stillTime.toFixed(1)}s 发呆=${derpTicks}/${thinkTicks} 受伤=${hurt.length}次[${hurt.map(h => `${h.t.toFixed(0)}s:-${h.d.toFixed(0)}${h.c}`).join(' ')}] 刷怪最近=${minSpawnD.toFixed(0)}px deathCause=${s.runStats?.deathCause}`);
      return { outcome: s.phase === 'victory' ? 'victory' : s.phase, durationGameSec: Math.round(s.time), kills: s.kills, level: s.player.level };
    }
    if (s.kills > lastKills) { lastKills = s.kills; lastKillT = s.time; }
    if (s.time > 90 && s.time - lastKillT > 60 && s.player.hp < s.player.maxHp * 0.35)
      return { outcome: 'quit-mid-run', durationGameSec: Math.round(s.time), kills: s.kills, level: s.player.level };
    if (s.time >= nextThink) {
      nextThink = s.time + 0.4; thinkTicks++;
      const p = s.player.pos;
      let nd = 1e9, fleeX = 0, fleeY = 0, nearKind = '';
      for (const e of s.enemies) {
        const ex = p.x - e.pos.x, ey = p.y - e.pos.y;
        const d = Math.hypot(ex, ey) || 1;
        if (d < nd) { nd = d; nearKind = e.kind; }
        const FR = opts.fleeR || 190;
        if (d < FR) { const w0 = (FR - d) / FR; const w = opts.fleeR ? w0 * w0 : w0; fleeX += (ex / d) * w; fleeY += (ey / d) * w; }
      }
      let gem = null, gd = 1e9;
      for (const g of s.gems || []) { const d = Math.hypot(g.pos.x - p.x, g.pos.y - p.y); if (d < gd) { gd = d; gem = g.pos; } }
      let dx = 0, dy = 0, mode = 'idle';
      if (nd < (opts.fleeR || 190)) { dx = fleeX; dy = fleeY; mode = 'flee';
        if (opts.wallFix) { const fm = Math.hypot(dx, dy) || 1; dx /= fm; dy /= fm; } }
      else if (gem && gd < 300) { dx = (gem.x - p.x) / (gd || 1); dy = (gem.y - p.y) / (gd || 1); mode = 'gem'; }
      else { dx = -p.x / 900 + (rnd() - 0.5) * 1.2; dy = -p.y / 900 + (rnd() - 0.5) * 1.2; }
      if (opts.wallFix) {
        // 墙边内偏修法：旧偏置上限 1.2 被逃逸合力（多怪求和可达 ~5）淹没，
        // 贴墙仍向墙内推被钉死。逃逸先归一化（人选方向不按怪数放大），
        // 偏置 720 起爬、贴墙 1.6 压过逃逸；距墙 <100px 向外分量清零沿墙滑，
        // 墙角双清零则向场内斜走。发呆 tick 不吃滑墙（保留失误）。
        if (Math.abs(p.x) > 720) dx += -Math.sign(p.x) * ((Math.abs(p.x) - 720) / 480) * 1.6;
        if (Math.abs(p.y) > 720) dy += -Math.sign(p.y) * ((Math.abs(p.y) - 720) / 480) * 1.6;
      } else {
        if (Math.abs(p.x) > 880) dx += -Math.sign(p.x) * ((Math.abs(p.x) - 880) / 320) * 1.2;
        if (Math.abs(p.y) > 880) dy += -Math.sign(p.y) * ((Math.abs(p.y) - 880) / 320) * 1.2;
      }
      if (opts.tangent && mode === 'flee') { const tx = -dy, ty = dx; dx += tx * 0.4; dy += ty * 0.4; }
      if (opts.persist && mode !== 'idle') { dx = dx * 0.7 + prevHeld.x * 0.6; dy = dy * 0.7 + prevHeld.y * 0.6; }
      if (rnd() < 0.12) { const ddx = (rnd() - 0.5) * 2, ddy = (rnd() - 0.5) * 2; derpTicks++;
        if (!opts.noDerp) { dx = ddx; dy = ddy; mode = 'derp'; } /* noDerp: 随机数照常消耗、方向不采用，只去发呆一个变量 */ }
      if (opts.wallFix && mode !== 'derp') {
        if (Math.abs(p.x) > 1100 && Math.sign(dx) === Math.sign(p.x)) dx = 0;
        if (Math.abs(p.y) > 1100 && Math.sign(dy) === Math.sign(p.y)) dy = 0;
        if (dx === 0 && dy === 0) { dx = -Math.sign(p.x) || 1; dy = -Math.sign(p.y) || 1; }
      }
      const dm = Math.hypot(dx, dy) || 1;
      if (opts.continuous) {
        held = { moveX: dx / dm, moveY: dy / dm, dash: false };
      } else {
        let mx = dx / dm > 0.38 ? 1 : dx / dm < -0.38 ? -1 : 0;
        let my = dy / dm > 0.38 ? 1 : dy / dm < -0.38 ? -1 : 0;
        const m = Math.hypot(mx, my) || 1;
        held = { moveX: mx / m, moveY: my / m, dash: false };
      }
      prevHeld = { x: held.moveX, y: held.moveY };
      if (nd < 95 && rnd() < 0.5) { held.dash = true; dashes++; }
      if (opts.trace && Math.floor(s.time) !== lastLog) {
        lastLog = Math.floor(s.time);
        const near60 = s.enemies.filter(e => Math.hypot(e.pos.x - p.x, e.pos.y - p.y) < 60).length;
        const near190 = s.enemies.filter(e => Math.hypot(e.pos.x - p.x, e.pos.y - p.y) < 190).length;
        const moved = Math.hypot(p.x - prevPos.x, p.y - prevPos.y);
        console.log(`  t=${s.time.toFixed(1)} hp=${s.player.hp.toFixed(0)} pos=(${p.x.toFixed(0)},${p.y.toFixed(0)}) 上秒位移=${moved.toFixed(0)} 敌=${s.enemies.length} 最近=${nd.toFixed(0)}(${nearKind}) <60=${near60} <190=${near190} mode=${mode} held=(${held.moveX.toFixed(2)},${held.moveY.toFixed(2)}) kills=${s.kills} lvl=${s.player.level}`);
        prevPos = { ...p };
      }
    }
    if (held.moveX === 0 && held.moveY === 0) stillTime += dt;
    const evs = sim.step(dt, held) || [];
    for (const ev of evs) if (ev.type === 'hurt') hurt.push({ t: s.time, d: ev.damage, c: ev.cause });
    // 新刷敌人距玩家距离（分裂/召唤在怪尸位置生成属机制内，单独靠数值分辨）
    const p2 = s.player.pos;
    for (const e of s.enemies) if (!knownIds.has(e.id)) {
      knownIds.add(e.id);
      const d = Math.hypot(e.pos.x - p2.x, e.pos.y - p2.y);
      if (d < minSpawnD) minSpawnD = d;
    }
    held = { ...held, dash: false };
  }
  return { outcome: 'guard-exhausted', durationGameSec: Math.round(sim.state.time), kills: sim.state.kills };
}

// 整会话复演到目标局（rnd 跨局共享），目标局开 trace
function replay(sessionIdx, targetRun) {
  const rnd = rngFactory(SEED + sessionIdx * 7919);
  for (let runCount = 0; runCount <= targetRun; runCount++) {
    const trace = runCount === targetRun;
    console.log(`== session ${sessionIdx} runCount=${runCount}${trace ? ' (短局追踪)' : ''}`);
    const r = blindRun(SEED + sessionIdx * 131 + runCount * 104729, rnd, runCount, { trace });
    console.log(`   -> ${r.outcome} ${r.durationGameSec}s kills=${r.kills}`);
    if (runCount < targetRun) { rnd(); } // 重开 roll 消耗
  }
}
if (!process.argv.includes('--variants-only') && !process.argv.includes('--blind12') && !process.argv.includes('--trace-new')) { replay(2, 1); replay(4, 3); replay(5, 3); }

// 对照 1：同种子同 runCount 换 novice 势场走位（bot-harness 口径）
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
if (!process.argv.includes('--variants-only') && !process.argv.includes('--blind12') && !process.argv.includes('--trace-new')) console.log('== 对照 novice 走位同种子（短局）');
for (const [i, rc, blind] of (process.argv.includes('--variants-only') || process.argv.includes('--blind12') || process.argv.includes('--trace-new')) ? [] : [[2, 1, 26], [4, 3, 13], [5, 3, 33]]) {
  console.log(`  s${i} rc=${rc} 盲测=${blind}s -> novice: ${noviceRun(SEED + i * 131 + rc * 104729, rc)}`);
}
// 对照 2：盲测代理单变量变体（整会话复演保 rnd 流；noDerp=去12%发呆，continuous=去8向量化）
function replayVariant(sessionIdx, targetRun, opts, label) {
  const rnd = rngFactory(SEED + sessionIdx * 7919);
  let r;
  for (let runCount = 0; runCount <= targetRun; runCount++) {
    r = blindRun(SEED + sessionIdx * 131 + runCount * 104729, rnd, runCount, runCount === targetRun ? opts : {});
    if (runCount < targetRun) rnd();
  }
  console.log(`  s${sessionIdx} rc=${targetRun} ${label}: ${r.outcome} ${r.durationGameSec}s kills=${r.kills}`);
}
const SKIP_VAR = process.argv.includes('--blind12') || process.argv.includes('--trace-new');
if (!SKIP_VAR) console.log('== 对照 盲测单变量变体（前置局不变、仅目标局变）');
for (const [i, rc] of SKIP_VAR ? [] : [[2, 1], [4, 3], [5, 3]]) {
  if (!process.argv.includes('--wallfix-only')) { replayVariant(i, rc, { noDerp: true }, '去发呆'); replayVariant(i, rc, { continuous: true }, '去8向量化'); }
  replayVariant(i, rc, { wallFix: true, trace: i === 4 }, '墙边修法(保留发呆/量化/节拍)');
}

// --trace-new <session> <runCount>: 全程墙边修法代理复演并追踪目标局（查修法后新短局）
if (process.argv.includes('--trace-new')) {
  const i = process.argv.indexOf('--trace-new');
  const sess = Number(process.argv[i + 1]), target = Number(process.argv[i + 2]);
  const rnd = rngFactory(SEED + sess * 7919);
  for (let rc = 0; rc <= target; rc++) {
    const r = blindRun(SEED + sess * 131 + rc * 104729, rnd, rc, { wallFix: true, fleeR: 260, persist: process.argv.includes('--persist'), trace: rc === target });
    console.log(`== newagent s${sess} rc=${rc} -> ${r.outcome} ${r.durationGameSec}s kills=${r.kills}`);
    if (rc < target) rnd();
  }
  console.log(`novice同种子: ${noviceRun(SEED + sess * 131 + target * 104729, target)}`);
}

// --blind12 [--persist] [--flee260] [--tangent]: 墙边修法代理全量 12 会话变体评估
if (process.argv.includes('--blind12')) {
  const opts = { wallFix: true,
    persist: process.argv.includes('--persist'),
    fleeR: process.argv.includes('--flee260') ? 260 : 0,
    tangent: process.argv.includes('--tangent') };
  let shorts = [], all = [], firsts = [];
  for (let i = 0; i < 12; i++) {
    const rnd = rngFactory(SEED + i * 7919);
    let rc = 0, restarts = 0; const runs = [];
    while (true) {
      const r = blindRun(SEED + i * 131 + rc * 104729, rnd, rc, opts);
      runs.push(r.durationGameSec); all.push([i, rc, r.durationGameSec]);
      if (rc > 0 && r.durationGameSec < 40) shorts.push(`s${i}rc${rc}:${r.durationGameSec}s`);
      if (r.outcome === 'quit-mid-run' || restarts >= 3) break;
      const pR = Math.max(0.05, Math.min(0.9, 0.25 + 0.45 * Math.min(1, r.kills / 300)
        + (r.durationGameSec > 150 ? 0.2 : 0) - (r.durationGameSec < 45 ? 0.15 : 0)
        + (r.outcome === 'victory' ? 0.1 : 0)));
      if (!(rnd() < pR)) break;
      restarts++; rc++;
    }
    firsts.push(runs[0]);
    console.log(`s${i} 各局=${runs.join('/')}`);
  }
  console.log(`变体 ${JSON.stringify(opts)} 首局=${firsts.join('/')} 过翻盘=${firsts.filter(x=>x>150).length}/12 后段短局(<40)=${shorts.length} [${shorts.join(' ')}] 全局最短后段=${Math.min(...all.filter(a=>a[1]>0).map(a=>a[2]))}s`);
}
