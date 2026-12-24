// 3 打法机器人分布 harness：node tools/bot-harness.mjs [每种局数] [分片号] [总分片] [打法] [runCount]
// 认真=贪心选+全速走位；新手=0.4秒反应延迟+随机选；随机=全速走位+随机选。均为新档 meta。
// runCount=开局前已打局数（默认 0=首局全额减压，旧行为；1/2=渐进减压，>=3=正常局）。
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('./') && !spec.endsWith('.ts')) {
      try { return await next(spec + '.ts', ctx); } catch {}
    }
    return next(spec, ctx);
  }`), import.meta.url);
const { createSim } = await import('../src/sim/sim.ts');

function botInput(sim, t, fleeR = 350, dashAt = 115) {
  const s = sim.state; const p = s.player.pos;
  let fx = 0; let fy = 0; let nearestD = 1e9;
  for (const e of s.enemies) {
    const dx = p.x - e.pos.x; const dy = p.y - e.pos.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d < nearestD) nearestD = d;
    if (d < fleeR) { const w = (fleeR - d) / fleeR; fx += (dx / d) * w * w * 3.2; fy += (dy / d) * w * w * 3.2; }
  }
  let tx = null; let ty = null;
  if (s.chests.length > 0) { tx = s.chests[0].pos.x; ty = s.chests[0].pos.y; }
  else {
    const elite = s.enemies.find((e) => e.elite);
    const boss = s.enemies.find((e) => e.kind === 'boss');
    const focus = boss ?? elite;
    if (focus) {
      const dx = focus.pos.x - p.x; const dy = focus.pos.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      const want = boss ? 245 : 140;
      fx += (dx / d) * (d > want ? 1.1 : -0.7);
      fy += (dy / d) * (d > want ? 1.1 : -0.7);
    } else if (nearestD > 145 && s.gems.length > 0) {
      let best = null; let bd = 1e18;
      for (const g of s.gems) {
        const d = (g.pos.x - p.x) ** 2 + (g.pos.y - p.y) ** 2;
        if (d < bd) { bd = d; best = g; }
      }
      if (best && bd < 420 * 420) { tx = best.pos.x; ty = best.pos.y; }
    }
  }
  if (tx !== null) { fx += (tx - p.x) / 160; fy += (ty - p.y) / 160; }
  for (const h of s.hazards) {
    const dx = p.x - h.pos.x; const dy = p.y - h.pos.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d < h.radius + 90) { fx += (dx / d) * 3.5; fy += (dy / d) * 3.5; }
  }
  fx += -p.y / 900 + Math.cos(t * 0.35) * 0.35;
  fy += p.x / 900 + Math.sin(t * 0.35) * 0.35;
  fx += -p.x / 1400; fy += -p.y / 1400;
  const m = Math.hypot(fx, fy) || 1;
  return { moveX: fx / m, moveY: fy / m, dash: nearestD < dashAt && s.dashCooldown <= 0 };
}

const WEAPON_PREF = { cannon: 5, blades: 5, chain: 4, comets: 4, meteor: 4, nova: 3, gravity: 3, scatter: 3 };
const PASSIVE_PREF = { split: 6, crit: 5, amp: 5, haste: 5, spread: 4, field: 3 };
function greedyChoose(sim) {
  const s = sim.state; const opts = s.pendingChoices;
  let best = 0; let bestScore = -1e9;
  opts.forEach((o, i) => {
    let score = 0;
    if (o.kind === 'evolution') score = 1000;
    else if (o.kind === 'weapon') score = (o.isNew ? (s.weapons.length < 3 ? 66 : 44) : 56) + (WEAPON_PREF[o.id] ?? 0) * 4 + (o.evoHint ? 30 : 0);
    else if (o.kind === 'passive') score = (o.isNew ? 48 : 46) + (PASSIVE_PREF[o.id] ?? 0) * 4 + (o.evoHint ? 30 : 0);
    else if (o.id === 'heal') score = s.player.hp < s.player.maxHp * 0.32 ? 88 : s.player.hp < s.player.maxHp * 0.5 ? 40 : 1;
    else score = 2;
    if (score > bestScore) { bestScore = score; best = i; }
  });
  return sim.chooseOption(best);
}
function randomChooseFactory(seed) {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return (sim) => sim.chooseOption(Math.floor(rnd() * sim.state.pendingChoices.length));
}

function runOne(kind, seed, runCount = 0) {
  const sim = createSim(seed, { runCount });
  let choiceSeed = (seed * 2654435761) >>> 0;
  const choiceRnd = () => { choiceSeed = (choiceSeed + 0x6d2b79f5) >>> 0; let t = Math.imul(choiceSeed ^ (choiceSeed >>> 15), 1 | choiceSeed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const choose = kind === 'serious' ? greedyChoose : randomChooseFactory(seed * 31 + 7);
  const dt = 1 / 30;
  let held = { moveX: 1, moveY: 0, dash: false };
  let nextThink = 0;
  let hpAt46 = null; let hpAt60 = null; let hpAt75 = null;
  let eliteKillTimes = [];
  let guard = 0;
  while (sim.state.time < 660 && guard++ < 660 * 30 + 5000) {
    const s = sim.state;
    if (s.phase === 'levelup') { choose(sim); continue; }
    if (s.phase === 'choice') {
      const opts = s.pendingEventChoice?.options ?? [];
      if (opts.length) sim.applyChoice(opts[Math.floor(choiceRnd() * opts.length)].id);
      continue;
    }
    if (s.phase === 'dead' || s.phase === 'victory') break;
    let input;
    if (kind === 'novice') {
      if (s.time >= nextThink) { held = botInput(sim, s.time, 240, 70); nextThink = s.time + 0.4; }
      input = held;
    } else input = botInput(sim, s.time);
    const ev = sim.step(dt, input);
    for (const e of ev) if (e.type === 'eliteKill') eliteKillTimes.push(+e.killTime.toFixed(1));
    if (hpAt46 === null && s.time >= 46) hpAt46 = Math.round(s.player.hp);
    if (hpAt60 === null && s.time >= 60) hpAt60 = Math.round(s.player.hp);
    if (hpAt75 === null && s.time >= 75) hpAt75 = Math.round(s.player.hp);
  }
  const s = sim.state;
  return {
    kind, seed, phase: s.phase, time: Math.round(s.time), kills: s.kills,
    level: s.player.level, stardust: s.stardust, unlocks: s.newUnlocks.length,
    achievements: s.newAchievements.length, hp46: hpAt46, hp60: hpAt60, hp75: hpAt75,
    eliteTTK: eliteKillTimes.slice(0, 3),
  };
}

const N = Number(process.argv[2] ?? 100);
const shard = Number(process.argv[3] ?? 0);
const shards = Number(process.argv[4] ?? 1);
const results = [];
const onlyKind = process.argv[5];
const runCount = Number(process.argv[6] ?? 0);
for (const kind of ['serious', 'novice', 'random'].filter((k) => !onlyKind || k === onlyKind)) {
  for (let i = 0; i < N; i++) {
    if (i % shards !== shard) continue;
    results.push(runOne(kind, 100000 + i * 137 + kind.length * 7919, runCount));
  }
}
if (shards > 1) { console.log(JSON.stringify(results)); process.exit(0); }

for (const kind of ['serious', 'novice', 'random'].filter((k) => !onlyKind || k === onlyKind)) {
  const rs = results.filter((r) => r.kind === kind);
  const times = rs.map((r) => r.time).sort((a, b) => a - b);
  const med = times[Math.floor(times.length / 2)];
  const wins = rs.filter((r) => r.phase === 'victory').length;
  const dust = rs.map((r) => r.stardust).sort((a, b) => a - b);
  console.log(`${kind}: n=${rs.length} 存活中位=${med}s p25=${times[Math.floor(times.length / 4)]} p75=${times[Math.floor(times.length * 3 / 4)]} 胜率=${(wins / rs.length * 100).toFixed(0)}% 星尘中位=${dust[Math.floor(dust.length / 2)]} 解锁均值=${(rs.reduce((a, r) => a + r.unlocks, 0) / rs.length).toFixed(2)}`);
  console.log(`  times=${times.join(',')}`);
}
