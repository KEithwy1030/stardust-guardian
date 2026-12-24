// 盲测模拟（sim 直跑版，2026-12-25）：启发式代理，非真人，不得当留存数据。
// 为什么不用浏览器版 qa-v5 盲测：无头流速约 0.22 游戏秒/墙钟秒，901 墙钟秒截尾于 198 游戏秒
// （shots/qa-v5/2026-12-24T17-53-43），死+重开跑不完。本工具逐条复刻 qa-v5 盲测代理逻辑
// （400ms 决策节拍、只躲最近怪<190、捡近宝石<300、12% 发呆走错、冲刺一半忘用、选卡随机、
// 自愿重开同一显式公式），在 sim 层以游戏秒节拍真跑完会话。区别如实标注：无 UI/渲染/真键盘，
// 决策节拍按游戏秒（浏览器版按墙钟，流速慢时反应反而超人）；局间 meta 只递增 runCount
// （前3局减压生效），解锁/商店永久成长不带入，比真人略难。
// 用法: node tools/blind-sim.mjs [会话数] [seed基数] [单局上限游戏秒] [重开上限]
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

const SESSIONS = Number(process.argv[2] ?? 3);
const SEED = Number(process.argv[3] ?? 424242);
const CAP = Number(process.argv[4] ?? 480);
const RESTART_CAP = Number(process.argv[5] ?? 3);

function blindRun(seed, rnd, runCount) {
  const sim = createSim(seed, { runCount });
  const dt = 1 / 30;
  let held = { moveX: 0, moveY: 0, dash: false };
  let nextThink = 0;
  let cardPicks = 0; let dashes = 0;
  let lastKillT = 0; let lastKills = 0;
  let guard = 0;
  while (guard++ < CAP * 30 + 20000) {
    const s = sim.state;
    if (s.phase === 'levelup') {
      sim.chooseOption(Math.floor(rnd() * s.pendingChoices.length));
      cardPicks++;
      continue;
    }
    if (s.phase === 'choice') {
      const opts = s.pendingEventChoice?.options ?? [];
      if (opts.length) sim.applyChoice(opts[Math.floor(rnd() * opts.length)].id);
      continue;
    }
    if (s.phase === 'dead' || s.phase === 'victory') {
      return { outcome: s.phase === 'victory' ? 'victory' : 'dead',
        durationGameSec: Math.round(s.time), kills: s.kills, level: s.player.level, cardPicks, dashes };
    }
    if (s.time >= CAP) {
      return { outcome: 'cap-reached', durationGameSec: Math.round(s.time),
        kills: s.kills, level: s.player.level, cardPicks, dashes };
    }
    if (s.kills > lastKills) { lastKills = s.kills; lastKillT = s.time; }
    if (s.time > 90 && s.time - lastKillT > 60 && s.player.hp < s.player.maxHp * 0.35) {
      return { outcome: 'quit-mid-run', durationGameSec: Math.round(s.time),
        kills: s.kills, level: s.player.level, cardPicks, dashes };
    }
    if (s.time >= nextThink) {
      nextThink = s.time + 0.4;
      const p = s.player.pos;
      let nearest = null; let nd = 1e9;
      for (const e of s.enemies) { const d = Math.hypot(e.pos.x - p.x, e.pos.y - p.y); if (d < nd) { nd = d; nearest = e.pos; } }
      let gem = null; let gd = 1e9;
      for (const g of s.gems || []) { const d = Math.hypot(g.pos.x - p.x, g.pos.y - p.y); if (d < gd) { gd = d; gem = g.pos; } }
      let dx = 0; let dy = 0;
      if (nearest && nd < 190) { dx = p.x - nearest.x; dy = p.y - nearest.y; }
      else if (gem && gd < 300) { dx = gem.x - p.x; dy = gem.y - p.y; }
      else { dx = -p.x * 0.01 + (rnd() - 0.5); dy = -p.y * 0.01 + (rnd() - 0.5); }
      if (rnd() < 0.12) { dx = (rnd() - 0.5) * 2; dy = (rnd() - 0.5) * 2; }
      // qa-v5 用 8 向键盘（阈值 25）：复刻量化
      let mx = dx > 25 ? 1 : dx < -25 ? -1 : 0;
      let my = dy > 25 ? 1 : dy < -25 ? -1 : 0;
      const m = Math.hypot(mx, my) || 1;
      held = { moveX: mx / m, moveY: my / m, dash: false };
      if (nd < 95 && rnd() < 0.5) { held.dash = true; dashes++; }
    }
    sim.step(dt, held);
    held = { ...held, dash: false };
  }
  return { outcome: 'guard-exhausted', durationGameSec: Math.round(sim.state.time),
    kills: sim.state.kills, level: sim.state.player.level, cardPicks, dashes };
}

const sessions = [];
for (let i = 0; i < SESSIONS; i++) {
  const rnd = rngFactory(SEED + i * 7919);
  const session = { session: i, note: '启发式模拟非真人（sim直跑）', runs: [], voluntaryRestarts: 0, endedBy: null };
  let runCount = 0;
  while (true) {
    const run = blindRun(SEED + i * 131 + runCount * 104729, rnd, runCount);
    session.runs.push(run);
    if (run.outcome === 'quit-mid-run' || run.outcome === 'guard-exhausted') { session.endedBy = run.outcome; break; }
    if (session.voluntaryRestarts >= RESTART_CAP) { session.endedBy = 'restart-cap'; break; }
    // 自愿重开启发式：与 qa-v5 同一显式公式（模拟值非真人意愿）
    const pRestart = Math.max(0.05, Math.min(0.9,
      0.25 + 0.45 * Math.min(1, (run.kills || 0) / 300)
      + (run.durationGameSec > 150 ? 0.2 : 0) - (run.durationGameSec < 45 ? 0.15 : 0)
      + (run.outcome === 'victory' ? 0.1 : 0)));
    const roll = rnd();
    run.restartDecision = { pRestart: +pRestart.toFixed(2), roll: +roll.toFixed(2), restarted: roll < pRestart };
    if (!run.restartDecision.restarted) { session.endedBy = 'declined-restart'; break; }
    session.voluntaryRestarts++;
    runCount++;
  }
  sessions.push(session);
  console.log(`[盲测sim s${i}] 首局 ${session.runs[0].outcome} ${session.runs[0].durationGameSec}秒 kills=${session.runs[0].kills} lvl=${session.runs[0].level} 过翻盘=${session.runs[0].durationGameSec > 150} 自愿重开=${session.voluntaryRestarts} 结束=${session.endedBy} 各局=${session.runs.map((r) => r.durationGameSec).join('/')}`);
}
const first = sessions.map((s) => s.runs[0]);
console.log(JSON.stringify({ note: '启发式代理非真人', sessions: SESSIONS,
  firstRunSec: first.map((r) => r.durationGameSec),
  pastFlip150: first.filter((r) => r.durationGameSec > 150).length,
  voluntaryRestartsTotal: sessions.reduce((a, s) => a + s.voluntaryRestarts, 0),
  sessionsRestarted: sessions.filter((s) => s.voluntaryRestarts > 0).length }));
