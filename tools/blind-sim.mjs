// 盲测模拟（sim 直跑版，2026-12-25）：启发式代理，非真人，不得当留存数据。
// 为什么不用浏览器版 qa-v5 盲测：无头流速约 0.22 游戏秒/墙钟秒，901 墙钟秒截尾于 198 游戏秒
// （shots/qa-v5/2026-12-24T17-53-43），死+重开跑不完。本工具逐条复刻 qa-v5 盲测代理逻辑
// （400ms 决策节拍、躲260内怪群合力+墙边内偏/滑墙、捡近宝石<300、12% 发呆走错、冲刺一半忘用、选卡随机、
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
  let held = { moveX: 0, moveY: 0, dash: false }; let prevHeld = { x: 0, y: 0 };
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
      let nd = 1e9; let fleeX = 0; let fleeY = 0;
      for (const e of s.enemies) {
        const ex = p.x - e.pos.x; const ey = p.y - e.pos.y;
        const d = Math.hypot(ex, ey) || 1;
        if (d < nd) nd = d;
        // 躲 260 内全部怪的合力（真人半屏 360px 看得见怪群，平方衰减近怪主导）：
        // 旧版只躲最近一只直线逃进对面怪群（10–20 秒速死，probe-early-death.mjs）；
        // 190 半径反应太晚、质心合力逐 tick 反向穿怪群震荡（后段短局，
        // probe-short-run.mjs），260 提前选向。400ms/12%发呆/忘冲刺等失误保留。
        if (d < 260) { const w0 = (260 - d) / 260; const w = w0 * w0; fleeX += (ex / d) * w; fleeY += (ey / d) * w; }
      }
      let gem = null; let gd = 1e9;
      for (const g of s.gems || []) { const d = Math.hypot(g.pos.x - p.x, g.pos.y - p.y); if (d < gd) { gd = d; gem = g.pos; } }
      let dx = 0; let dy = 0; let derp = false; let mode = 'idle';
      if (nd < 260) { const fm = Math.hypot(fleeX, fleeY) || 1; dx = fleeX / fm; dy = fleeY / fm; mode = 'flee'; }
      else if (gem && gd < 300) { dx = (gem.x - p.x) / (gd || 1); dy = (gem.y - p.y) / (gd || 1); mode = 'gem'; }
      else { dx = -p.x / 900 + (rnd() - 0.5) * 1.2; dy = -p.y / 900 + (rnd() - 0.5) * 1.2; }
      // 墙边向内偏（真人看得见墙会沿墙转）：逃逸合力先归一化——旧版多怪求和
      // 可达 ~5，墙偏置上限 1.2 被淹没，贴墙/墙角仍向墙内推数秒被钉死
      // （后段 13/26/33 秒短局根因，probe-short-run.mjs 逐秒追踪）；
      // 偏置 720 起爬、贴墙 1.6 压过归一化逃逸，距墙 <100px 向外分量清零
      // 沿墙滑，墙角双清零向场内斜走。发呆 tick 不吃滑墙，保留失误。
      if (Math.abs(p.x) > 720) dx += -Math.sign(p.x) * ((Math.abs(p.x) - 720) / 480) * 1.6;
      if (Math.abs(p.y) > 720) dy += -Math.sign(p.y) * ((Math.abs(p.y) - 720) / 480) * 1.6;
      // 航向惯性：真人不会每 0.4 秒 180° 反向；旧版质心合力在包围中逐 tick
      // 反向、反复穿怪群震荡挨咬（后段短局另一根因）。新方向与上一航向混合。
      if (mode !== 'idle') { dx = dx * 0.7 + prevHeld.x * 0.6; dy = dy * 0.7 + prevHeld.y * 0.6; }
      if (rnd() < 0.12) { dx = (rnd() - 0.5) * 2; dy = (rnd() - 0.5) * 2; derp = true; }
      if (!derp) {
        if (Math.abs(p.x) > 1100 && Math.sign(dx) === Math.sign(p.x)) dx = 0;
        if (Math.abs(p.y) > 1100 && Math.sign(dy) === Math.sign(p.y)) dy = 0;
        if (dx === 0 && dy === 0) { dx = -Math.sign(p.x) || 1; dy = -Math.sign(p.y) || 1; }
      }
      // 8 向键盘量化按方向角（单位向量分量阈值 0.38）：旧版按像素阈值 25，
      // 怪贴身 30px 时逃逸向量两分量常双双 <25 量化成原地站立挨打；
      // idle/发呆向量量级 ~1 更是永远量化为零（本意游走从未发生）
      const dm = Math.hypot(dx, dy) || 1;
      let mx = dx / dm > 0.38 ? 1 : dx / dm < -0.38 ? -1 : 0;
      let my = dy / dm > 0.38 ? 1 : dy / dm < -0.38 ? -1 : 0;
      const m = Math.hypot(mx, my) || 1;
      held = { moveX: mx / m, moveY: my / m, dash: false };
      prevHeld = { x: held.moveX, y: held.moveY };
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
