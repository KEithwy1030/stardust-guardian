// 复测 harness：serious 密度/胜率、novice 到150、四构筑打法胜率。走位/选卡口径同 tools/bot-harness.mjs，
// 构筑打法=被动强偏一系（power/tempo/domain）或三系均衡（mixed）。用法: node tools/retest.mjs <mode> [n] [seedBase] [runCount]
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
const FAMILY = { amp: 'power', crit: 'power', haste: 'tempo', split: 'tempo', spread: 'domain', field: 'domain' };

function makeChoose(mode) {
  return (sim) => {
    const s = sim.state; const opts = s.pendingChoices;
    const layers = { power: 0, tempo: 0, domain: 0 };
    for (const p of s.passives) layers[FAMILY[p.id]] += p.level;
    let best = 0; let bestScore = -1e9;
    opts.forEach((o, i) => {
      let score = 0;
      if (o.kind === 'evolution') score = 1000;
      else if (o.kind === 'weapon') score = (o.isNew ? (s.weapons.length < 3 ? 66 : 44) : 56) + (WEAPON_PREF[o.id] ?? 0) * 4 + (o.evoHint ? 30 : 0)
        + (mode !== 'serious' && mode !== 'novice' && s.weapons.length < 3 ? 80 : 0); // 构筑打法先拿满3把武器再堆被动（真人口径，防被动饿死武器）
      else if (o.kind === 'passive') {
        score = (o.isNew ? 48 : 46) + (PASSIVE_PREF[o.id] ?? 0) * 4 + (o.evoHint ? 30 : 0);
        if (mode === 'power' || mode === 'tempo' || mode === 'domain') {
          // 单系口径修正（同混搭饿死武器问题）：本系质变二段达成后不再无脑堆层，
          // 转武器/他系补强——真人专精是先成形再补强，不是 10 层堆满付过载。
          const tier2 = { power: 5, tempo: 4, domain: 6 }[mode];
          score += FAMILY[o.id] === mode ? (layers[mode] < tier2 ? 10 : -20) : -50; // 本系偏好只压他系被动，不压武器升级
        }
        // 混搭口径（2026-12-25 修）：旧 (6-层)*25 最高 +150，被动恒压武器、
        // 武器被饿死（中位 128 秒不代表真人混搭）。新口径均衡奖励封顶 +30，
        // 且武器未满 3 把时武器卡 +25——先成形武器再补三系均衡。
        else if (mode === 'mixed') score += Math.max(-10, Math.min(12, (2 - layers[FAMILY[o.id]]) * 6));
      }
      else if (o.id === 'heal') score = s.player.hp < s.player.maxHp * 0.32 ? 88 : s.player.hp < s.player.maxHp * 0.5 ? 40 : 1;
      else score = 2;
      if (score > bestScore) { bestScore = score; best = i; }
    });
    return sim.chooseOption(best);
  };
}
function randomChooseFactory(seed) {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return (sim) => sim.chooseOption(Math.floor(rnd() * sim.state.pendingChoices.length));
}

const SAMPLE_T = [60, 120, 180, 300, 420];
function runOne(mode, seed, runCount) {
  const sim = createSim(seed, { runCount });
  let choiceSeed = (seed * 2654435761) >>> 0;
  const choiceRnd = () => { choiceSeed = (choiceSeed + 0x6d2b79f5) >>> 0; let t = Math.imul(choiceSeed ^ (choiceSeed >>> 15), 1 | choiceSeed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const choose = mode === 'novice' ? randomChooseFactory(seed * 31 + 7) : makeChoose(mode);
  const dt = 1 / 30;
  let held = { moveX: 1, moveY: 0, dash: false };
  let nextThink = 0;
  const samples = {};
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
    for (const T of SAMPLE_T) {
      if (samples[T] === undefined && s.time >= T) {
        const p = s.player.pos;
        samples[T] = s.enemies.filter((e) => Math.abs(e.pos.x - p.x) < 640 && Math.abs(e.pos.y - p.y) < 360).length;
      }
    }
    let input;
    if (mode === 'novice') {
      if (s.time >= nextThink) { held = botInput(sim, s.time, 240, 70); nextThink = s.time + 0.4; }
      input = held;
    } else input = botInput(sim, s.time);
    sim.step(dt, input);
  }
  const s = sim.state;
  const layers = { power: 0, tempo: 0, domain: 0 };
  for (const p of s.passives) layers[FAMILY[p.id]] += p.level;
  return { phase: s.phase, time: Math.round(s.time), kills: s.kills, samples, layers,
    level: s.player.level, weapons: s.weapons.map((w) => w.id + w.level + (w.evolved ? 'E' : '')).join(','),
    passives: s.passives.map((p) => p.id + p.level).join(',') };
}

const mode = process.argv[2];
const N = Number(process.argv[3] ?? 40);
const seedBase = Number(process.argv[4] ?? 100000);
const runCount = Number(process.argv[5] ?? 0);
const rs = [];
for (let i = 0; i < N; i++) rs.push(runOne(mode, seedBase + i * 137 + mode.length * 7919, runCount));
const wins = rs.filter((r) => r.phase === 'victory').length;
const times = rs.map((r) => r.time).sort((a, b) => a - b);
const out = { mode, n: N, runCount, wins, winRate: +(wins / N * 100).toFixed(1),
  medianTime: times[Math.floor(N / 2)], to150: rs.filter((r) => r.time >= 150).length };
for (const T of SAMPLE_T) {
  const vals = rs.map((r) => r.samples[T]).filter((v) => v !== undefined);
  out['screen' + T] = vals.length ? +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : null;
  out['screenN' + T] = vals.length;
}
out.avgLayers = ['power', 'tempo', 'domain'].map((f) =>
  +(rs.reduce((a, r) => a + r.layers[f], 0) / N).toFixed(1)).join('/');
out.avgLevel = +(rs.reduce((a, r) => a + r.level, 0) / N).toFixed(1);
out.avgKills = Math.round(rs.reduce((a, r) => a + r.kills, 0) / N);
console.log(JSON.stringify(out));
