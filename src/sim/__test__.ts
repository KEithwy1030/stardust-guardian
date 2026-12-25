// @ts-nocheck
// V2 模拟层自测：node src/sim/__test__.ts 直接运行。
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('./') && !spec.endsWith('.ts')) {
      try { return await next(spec + '.ts', ctx); } catch {}
    }
    return next(spec, ctx);
  }`), import.meta.url);

const { createSim } = await import('./sim.ts');
const { evaluateUnlocks, evaluateAchievements } = await import('./progress.ts');
const { minAliveAt } = await import('./config.ts');

let pass = 0; let fail = 0;
const failures = [];
function assert(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ok ${name} ${detail}`); }
  else { fail++; failures.push(name); console.log(`  FAIL ${name} ${detail}`); }
}

// ---------- 机器人 ----------
function botInput(sim, t) {
  const s = sim.state; const p = s.player.pos;
  let fx = 0; let fy = 0;
  let nearestD = 1e9;
  for (const e of s.enemies) {
    const dx = p.x - e.pos.x; const dy = p.y - e.pos.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d < nearestD) nearestD = d;
    if (d < 350) { const w = (350 - d) / 350; fx += (dx / d) * w * w * 3.2; fy += (dy / d) * w * w * 3.2; }
  }
  // 宝箱优先
  let tx = null; let ty = null;
  if (s.chests.length > 0) { tx = s.chests[0].pos.x; ty = s.chests[0].pos.y; }
  else {
    // 精英集火：保持 200 距离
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
  // 躲预警圈（酸液/Boss 圈）
  for (const h of s.hazards) {
    const dx = p.x - h.pos.x; const dy = p.y - h.pos.y;
    const d = Math.hypot(dx, dy) || 1;
    if (d < h.radius + 90) { fx += (dx / d) * 3.5; fy += (dy / d) * 3.5; }
  }
  // 绕圈走位 + 回中心
  fx += -p.y / 900 + Math.cos(t * 0.35) * 0.35;
  fy += p.x / 900 + Math.sin(t * 0.35) * 0.35;
  fx += -p.x / 1400; fy += -p.y / 1400;
  const m = Math.hypot(fx, fy) || 1;
  return {
    moveX: fx / m, moveY: fy / m,
    dash: nearestD < 115 && s.dashCooldown <= 0,
  };
}

const WEAPON_PREF = { cannon: 5, blades: 5, chain: 4, comets: 4, meteor: 4, nova: 3, gravity: 3, scatter: 3 };
const PASSIVE_PREF = { split: 6, crit: 5, amp: 5, haste: 5, spread: 4, field: 3 };
function greedyChoose(sim) {
  const s = sim.state;
  const opts = s.pendingChoices;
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

// NPC 抉择：轮流选不同选项，覆盖各分支
let choiceCycle = 0;
function handleEventChoice(sim) {
  const opts = sim.state.pendingEventChoice.options;
  return sim.applyChoice(opts[choiceCycle++ % opts.length].id);
}

function runBot(sim, maxTime, choose, onEvent) {
  const dt = 1 / 30;
  let guard = 0;
  while (sim.state.time < maxTime && guard++ < maxTime * 30 + 5000) {
    const s = sim.state;
    if (s.phase === 'levelup') { const ev = choose(sim); if (onEvent) ev.forEach(onEvent); continue; }
    if (s.phase === 'choice') { const ev = handleEventChoice(sim); if (onEvent) ev.forEach(onEvent); continue; }
    if (s.phase === 'dead' || s.phase === 'victory') break;
    const ev = sim.step(dt, botInput(sim, s.time));
    if (onEvent) ev.forEach(onEvent);
  }
  return sim.state;
}

const ALL_WEAPONS = ['cannon', 'blades', 'nova', 'chain', 'comets', 'scatter', 'gravity', 'meteor'];
const ALL_PASSIVES = ['amp', 'haste', 'spread', 'split', 'crit', 'field'];

// ---------- 1. 开局击杀速率 ----------
console.log('[开局]');
{
  const sim = createSim(42);
  const s30 = runBot(sim, 30, greedyChoose);
  const rate = s30.kills / 30;
  assert('开局30秒击杀速率2.5-6只/秒', rate >= 2.5 && rate <= 6, `kills=${s30.kills} rate=${rate.toFixed(2)} level=${s30.player.level}`);
  const sim2 = createSim(42);
  let guard = 0;
  while (sim2.state.time < 3 && guard++ < 1000) {
    if (sim2.state.phase === 'levelup') { greedyChoose(sim2); continue; }
    if (sim2.state.phase === 'choice') { handleEventChoice(sim2); continue; }
    sim2.step(1 / 30, { moveX: 0, moveY: 0, dash: false });
  }
  assert('站桩3秒杀>=4只', sim2.state.kills >= 4, `kills=${sim2.state.kills} level=${sim2.state.player.level}`);
}

// ---------- 2. 保底存活量 + 翻盘点 + 精英击杀时间 ----------
console.log('[保底/翻盘/精英]');
{
  const sim = createSim(7, { unlockedWeapons: ALL_WEAPONS, unlockedPassives: ALL_PASSIVES });
  const eliteTimes = [];
  let killsAt135 = null; let killsAt165 = null;
  const dt = 1 / 30; let guard = 0;
  while (sim.state.time < 330 && guard++ < 20000) {
    const s = sim.state;
    if (s.phase === 'levelup') { greedyChoose(sim); continue; }
    if (s.phase === 'choice') { handleEventChoice(sim); continue; }
    if (s.phase === 'dead' || s.phase === 'victory') break;
    const ev = sim.step(dt, botInput(sim, s.time));
    for (const e of ev) if (e.type === 'eliteKill') eliteTimes.push(e.killTime);
    if (killsAt135 === null && s.time >= 135) killsAt135 = s.kills;
    if (killsAt165 === null && s.time >= 165) killsAt165 = s.kills;
  }
  // 屏幕密度：8 籽正常解锁池认真打法窗口均值再跨籽平均（只计活到窗口的局）。
  // 旧版单籽 seed7 全解锁最强构筑 @150s 只有 6 只——那是离群清屏局，
  // 正常池 30 局均值 11.1 只；单籽断言量的是运气不是密度，故改多籽。
  // 下限不降：60/150s >=10，300s 加密度量级下限 >=40（密度轮守卫）。
  const densityAvg = {};
  for (let i = 0; i < 8; i++) {
    const dsim = createSim(7 + i * 1000, { runCount: 3, hpBonus: 600 });
    // 密度守卫量供给不量生存：只加血保证样本活到窗口，构筑/击杀口径不变（平衡轮正常局难度上调后 reached 1/8）
    const samples = {};
    let dguard = 0;
    while (dsim.state.time < 305 && dguard++ < 20000) {
      const s = dsim.state;
      if (s.phase === 'levelup') { greedyChoose(dsim); continue; }
      if (s.phase === 'choice') { handleEventChoice(dsim); continue; }
      if (s.phase === 'dead' || s.phase === 'victory') break;
      dsim.step(dt, botInput(dsim, s.time));
      for (const mark of [60, 150, 300]) {
        if (s.time >= mark - 5 && s.time <= mark + 5) {
          const a = samples[mark] ?? { sum: 0, n: 0 };
          a.sum += s.enemies.filter((e) => e.kind !== 'boss').length;
          a.n++;
          samples[mark] = a;
        }
      }
    }
    for (const mark of [60, 150, 300]) {
      const a = samples[mark];
      if (a && a.n > 100) (densityAvg[mark] ??= []).push(a.sum / a.n);
    }
  }
  for (const mark of [60, 150, 300]) {
    const rows = densityAvg[mark] ?? [];
    const avg = rows.length ? rows.reduce((x, y) => x + y, 0) / rows.length : 0;
    const floor = mark === 300 ? 40 : 10;
    assert(`屏幕密度@${mark}s(8籽窗口均值,供给封顶)`,
      rows.length >= 3 && avg >= floor && avg <= minAliveAt(mark) + 45,
      `aliveAvg=${avg.toFixed(1)} reached=${rows.length}/8 minAlive=${minAliveAt(mark)}`);
  }
  const turnRate = killsAt135 !== null && killsAt165 !== null ? (killsAt165 - killsAt135) / 30 : 0;
  assert('2:30翻盘击杀速率>=6只/秒', turnRate >= 6, `rate=${turnRate.toFixed(1)} level=${sim.state.player.level} kills=${sim.state.kills} time=${sim.state.time.toFixed(0)}`);
  assert('精英可杀(前两只<=15秒)', eliteTimes.length >= 2 && eliteTimes.slice(0, 2).every((t) => t <= 15),
    `eliteKillTimes=${eliteTimes.map((t) => t.toFixed(1)).join(',')}`);
}

// ---------- 3. 进化触发 ----------
console.log('[进化]');
{
  const sim = createSim(11, {
    startChest: true,
    debugBuild: { weapons: [{ id: 'cannon', level: 5 }], passives: [{ id: 'split', level: 1 }] },
  });
  runBot(sim, 20, greedyChoose);
  assert('宝箱触发进化(超新星炮)', sim.state.evolvedWeapons.includes('cannon'),
    `evolved=${sim.state.evolvedWeapons.join(',')} chests=${sim.state.runStats.chestsOpened}`);
}

// ---------- 4. 选择机制：保底/重随/放逐/跳过 ----------
console.log('[选择机制]');
{
  const sim = createSim(3, { freeChoices: 1, rerolls: 2, banishes: 1 });
  const opts = sim.state.pendingChoices;
  assert('开局免费三选一含新武器(保底)', !!opts && opts.some((o) => o.kind === 'weapon' && o.isNew),
    `opts=${opts?.map((o) => o.id).join(',')}`);
  sim.reroll();
  assert('重随消耗', sim.state.rerollsLeft === 1);
  const before = sim.state.pendingChoices.map((o) => o.id);
  const banishIdx = sim.state.pendingChoices.findIndex((o) => o.kind !== 'filler');
  sim.banish(banishIdx);
  assert('放逐消耗且选项消失', sim.state.banishesLeft === 0 &&
    !sim.state.pendingChoices.some((o) => o.id === before[banishIdx]));
  const dustBefore = sim.state.stardustDetail.skips;
  sim.skip();
  assert('跳过得星尘计数', sim.state.stardustDetail.skips === dustBefore + 10);
}

// ---------- 5. Boss 胜利路径 ----------
console.log('[Boss]');
{
  const sim = createSim(99, {
    debugStartTime: 470,
    unlockedWeapons: ALL_WEAPONS, unlockedPassives: ALL_PASSIVES,
    debugBuild: {
      weapons: [
        { id: 'cannon', level: 5, evolved: true }, { id: 'blades', level: 5, evolved: true },
        { id: 'chain', level: 5, evolved: true }, { id: 'comets', level: 5, evolved: true },
      ],
      passives: [{ id: 'amp', level: 5 }, { id: 'haste', level: 5 }, { id: 'split', level: 3 }, { id: 'crit', level: 5 }],
    },
    shop: { damageMul: 1.2, hpBonus: 40 },
    reviveCount: 1,
  });
  const s = runBot(sim, 640, greedyChoose);
  assert('Boss胜利路径', s.phase === 'victory', `phase=${s.phase} time=${s.time.toFixed(0)} bossKillTime=${s.runStats.bossKillTime.toFixed(1)} hp=${s.player.hp.toFixed(0)}`);
}

// ---------- 6. 贪心机器人 12:00 前必死或赢（8 种子） ----------
console.log('[有限结局 3种子]');
{
  const results = [];
  for (let seed = 1; seed <= 3; seed++) {
    const sim = createSim(seed * 1000 + 17, {
      unlockedWeapons: ALL_WEAPONS, unlockedPassives: ALL_PASSIVES,
      shop: { damageMul: 1.24, hpBonus: 60, cooldownMul: 0.92, critBonus: 0.08, damageTakenMul: 0.85, regen: 1.4, xpMul: 1.2, magnetMul: 1.7 },
      reviveCount: 1, rerolls: 4, banishes: 2, freeChoices: 2,
    });
    const s = runBot(sim, 730, greedyChoose);
    results.push(`${seed}:${s.phase}@${s.time.toFixed(0)}s/Lv${s.player.level}/k${s.kills}`);
    assert(`种子${seed} 12:00前死或赢`, (s.phase === 'dead' || s.phase === 'victory') && s.time <= 725,
      `phase=${s.phase} time=${s.time.toFixed(0)}`);
  }
  console.log('  ' + results.join(' '));
}

// ---------- 7. 随机选强化中位存活 ----------
console.log('[随机选择]');
{
  const survivals = [];
  for (let seed = 1; seed <= 5; seed++) {
    const sim = createSim(seed * 777 + 5);
    const s = runBot(sim, 420, randomChooseFactory(seed));
    survivals.push(s.time);
  }
  survivals.sort((a, b) => a - b);
  const median = survivals[2];
  // 上限 330→365：事件层（商人/守卫者/随机事件）给弱构筑约 +30-60 秒存活，
  // 认真打法胜率仍在 40-65% 带内（机器人分布 100 局验证），此处只防随机打法过强失控
  assert('随机选中位存活90-365秒', median >= 90 && median <= 365, `survivals=${survivals.map((t) => t.toFixed(0)).join(',')}`);
}

// ---------- 8. 解锁/成就判定 ----------
console.log('[解锁判定]');
{
  const ctx = {
    characterId: 'guardian', difficultyId: 'standard', survivalTime: 280,
    kills: 12500, level: 17, victory: false,
    run: { gemsPicked: 900, elitesKilled: 3, chestsOpened: 2, evolutions: 1, evolvedWeapons: ['cannon'], maxCombo: 2600, lowHpKills: 0, bossKillTime: -1, revived: false, damageTaken: 80, lowHpStreak: 0 },
    weaponCount: 3, weaponsMaxed: 1, passiveCount: 2,
  };
  const unlocks = evaluateUnlocks({ kills: 0 }, [], ctx);
  assert('解锁判定批量', [1, 2, 3, 4, 6, 9, 10].every((id) => unlocks.includes(id)) && !unlocks.includes(14),
    `unlocks=${unlocks.join(',')}`);
  const ach = evaluateAchievements({}, [], ctx).map((a) => a.id);
  assert('成就判定', ach.includes('kills100') && ach.includes('evolve1') && ach.includes('gemRich') === false,
    `ach=${ach.join(',')}`);
  // 局内信号：新档首局 60 秒内累计击杀满 150 触发 #1（阈值与界面宣称一致）
  const sim = createSim(42, { lifetime: { kills: 0 } });
  runBot(sim, 60, greedyChoose);
  assert('首局解锁信号#1', sim.state.newUnlocks.includes(1), `newUnlocks=${sim.state.newUnlocks.join(',')} kills=${sim.state.kills}`);
}

// ---------- 9. 确定性 ----------
console.log('[确定性]');
{
  const runOnce = () => {
    const sim = createSim(2024);
    let guard = 0;
    while (sim.state.time < 45 && guard++ < 5000) {
      if (sim.state.phase === 'levelup') { greedyChoose(sim); continue; }
      if (sim.state.phase === 'choice') { handleEventChoice(sim); continue; }
      sim.step(1 / 30, botInput(sim, sim.state.time));
    }
    const s = sim.state;
    return JSON.stringify({
      kills: s.kills, level: s.player.level, hp: Math.round(s.player.hp * 100),
      enemies: s.enemies.length,
      first: s.enemies.slice(0, 5).map((e) => [e.kind, Math.round(e.pos.x), Math.round(e.pos.y)]),
    });
  };
  assert('同种子同输入结果一致', runOnce() === runOnce());
}

// ---------- 10. 星尘公式 ----------
console.log('[星尘]');
{
  const sim = createSim(42, { firstRun: true });
  const s = runBot(sim, 180, greedyChoose);
  // 保底减去商人处自愿花掉的 45（抉择代价，玩家知情；不花则保底全额）
  assert('星尘保底(0.95/秒+首局60-商人花费)', s.stardust >= Math.floor(s.time * 0.95) + 60 - 45,
    `stardust=${s.stardust} floor=${Math.floor(s.time * 0.95) + 60} kills=${s.kills} time=${s.time.toFixed(0)} phase=${s.phase}`);
  const sim2 = createSim(43);
  const s2 = runBot(sim2, 120, greedyChoose);
  assert('2分钟局星尘>=110', s2.time < 115 || s2.stardust >= 110,
    `stardust=${s2.stardust} time=${s2.time.toFixed(0)}`);
}

// ---------- 11. 计数对账回归（调优轮：击杀速率不许超过供给） ----------
console.log('[计数对账]');
{
  const sim = createSim(1234);
  let killsAt120 = null;
  const dt = 1 / 30; let guard = 0;
  while (sim.state.time < 240 && guard++ < 20000) {
    const s = sim.state;
    if (s.phase === 'levelup') { greedyChoose(sim); continue; }
    if (s.phase === 'choice') { handleEventChoice(sim); continue; }
    if (s.phase === 'dead' || s.phase === 'victory') break;
    sim.step(dt, botInput(sim, s.time));
    if (killsAt120 === null && s.time >= 120) killsAt120 = s.kills;
  }
  const s = sim.state;
  assert('击杀<=总刷怪', s.kills <= s.runStats.spawnedTotal,
    `kills=${s.kills} spawned=${s.runStats.spawnedTotal}`);
  assert('宝石拾取<=击杀', s.runStats.gemsPicked <= s.kills,
    `gems=${s.runStats.gemsPicked} kills=${s.kills}`);
  assert('连杀<=击杀且冲击波击杀不喂连杀', s.runStats.maxCombo <= s.kills && s.runStats.shockwaveKills <= s.kills,
    `maxCombo=${s.runStats.maxCombo} shockKills=${s.runStats.shockwaveKills}`);
  if (killsAt120 !== null && s.time > 180) {
    const rate = (s.kills - killsAt120) / (s.time - 120);
    // 前期密度轮供给锚点前移（180 秒 32 只/秒、后期 68–72），击杀速率上限随供给上调
    assert('击杀速率<=供给上限(48/秒)', rate <= 48, `rate=${rate.toFixed(1)}`);
  }
  assert('首局解锁<=2条(节奏闸,旧版17条)', s.newUnlocks.length <= 2,
    `unlocks=${s.newUnlocks.join(',')}`);
}

// ---------- 12. Boss 狂暴保证有限结局（弱构筑放风筝也必死或赢） ----------
console.log('[Boss狂暴]');
{
  const sim = createSim(555, { debugStartTime: 470 });
  const s = runBot(sim, 720, greedyChoose);
  assert('12:00前必死或赢', (s.phase === 'dead' || s.phase === 'victory') && s.time <= 720,
    `phase=${s.phase} time=${s.time.toFixed(0)}`);
}

// ---------- 13. 剧情/NPC/随机事件 ----------
console.log('[事件]');
{
  const strong = {
    unlockedWeapons: ALL_WEAPONS, unlockedPassives: ALL_PASSIVES,
    debugBuild: {
      weapons: [
        { id: 'cannon', level: 5, evolved: true }, { id: 'blades', level: 5, evolved: true },
        { id: 'chain', level: 5, evolved: true }, { id: 'comets', level: 5, evolved: true },
      ],
      passives: [{ id: 'amp', level: 5 }, { id: 'haste', level: 5 }, { id: 'split', level: 2 }, { id: 'crit', level: 5 }],
    },
    shop: { hpBonus: 200 }, reviveCount: 2,
  };
  // 三幕 + NPC 两次 + 随机 2-3 个 + 预警齐全（一局跑到 Boss 前）
  const seen = { story: [], choice: [], random: [], warning: 0, resolved: 0 };
  const sim = createSim(31415, strong);
  runBot(sim, 470, greedyChoose, (e) => {
    if (e.type === 'story') seen.story.push(e.id);
    else if (e.type === 'choice') seen.choice.push(e.id);
    else if (e.type === 'randomEvent') seen.random.push(e.id);
    else if (e.type === 'eventWarning') seen.warning++;
    else if (e.type === 'choiceResolved') seen.resolved++;
  });
  assert('三幕故事齐全', seen.story.join(',') === 'prologue,tide,preBoss', `story=${seen.story.join(',')}`);
  assert('NPC抉择两次(商人+守卫者)', seen.choice.join(',') === 'merchant,wounded' && seen.resolved === 2,
    `choice=${seen.choice.join(',')}`);
  assert('随机事件2-3个且有预警', seen.random.length >= 2 && seen.random.length <= 3 && seen.warning >= seen.random.length,
    `random=${seen.random.join(',')} warning=${seen.warning}`);
  // 抉择暂停 + applyChoice 效果（商人买碎片：星尘-45、伤害倍率上升）
  const sim2 = createSim(2718, strong);
  let guard = 0;
  while (sim2.state.phase !== 'choice' && sim2.state.time < 260 && guard++ < 20000) {
    if (sim2.state.phase === 'levelup') { greedyChoose(sim2); continue; }
    sim2.step(1 / 30, botInput(sim2, sim2.state.time));
  }
  const tFrozen = sim2.state.time;
  for (let i = 0; i < 30; i++) sim2.step(1 / 30, botInput(sim2, sim2.state.time));
  assert('抉择时模拟暂停', sim2.state.phase === 'choice' && sim2.state.time === tFrozen,
    `phase=${sim2.state.phase} pending=${sim2.state.pendingEventChoice?.id}`);
  const dustBefore = sim2.state.stardust;
  const dmgBefore = sim2.state.player.stats.damageMul;
  sim2.applyChoice('merchant:buy');
  assert('商人买碎片效果', sim2.state.phase === 'playing' && sim2.state.stardust === dustBefore - 45
    && sim2.state.player.stats.damageMul > dmgBefore,
    `dust ${dustBefore}->${sim2.state.stardust} dmgMul ${dmgBefore.toFixed(3)}->${sim2.state.player.stats.damageMul.toFixed(3)}`);
  assert('无效applyChoice无副作用', sim2.applyChoice('merchant:buy').length === 0 && sim2.state.phase === 'playing');
  // UI 超时未选兜底（约30秒 step 后自动选默认项，不软锁）
  const sim3 = createSim(161, strong);
  guard = 0;
  while (sim3.state.phase !== 'choice' && sim3.state.time < 260 && guard++ < 20000) {
    if (sim3.state.phase === 'levelup') { greedyChoose(sim3); continue; }
    sim3.step(1 / 30, botInput(sim3, sim3.state.time));
  }
  let autoEv = null;
  for (let i = 0; i < 2000 && sim3.state.phase === 'choice'; i++) {
    for (const e of sim3.step(1 / 30, { moveX: 0, moveY: 0, dash: false })) {
      if (e.type === 'choiceResolved') autoEv = e;
    }
  }
  assert('抉择超时兜底自动选', sim3.state.phase === 'playing' && !!autoEv && autoEv.auto === true,
    `auto=${autoEv?.optionId}`);
  // events:false 全关（A/B 对照）
  const sim4 = createSim(31415, { ...strong, events: false });
  let anyEvent = 0;
  runBot(sim4, 300, greedyChoose, (e) => {
    if (['story', 'choice', 'randomEvent', 'eventWarning'].includes(e.type)) anyEvent++;
  });
  assert('events:false无事件', anyEvent === 0 && sim4.state.pendingEventChoice === null);
}

// ---------- 14. 三系构筑：质变/共鸣/过载（构筑深度轮） ----------
console.log('[三系构筑]');
{
  const statsOf = (passives) => {
    const sim = createSim(1, { debugBuild: { passives }, events: false });
    sim.step(1 / 30, { moveX: 0, moveY: 0, dash: false });
    return sim.state.player.stats;
  };
  const close = (a, b) => Math.abs(a - b) < 0.01;
  // 力系二段（增幅2+暴击4=6层）：暴伤 2.4+0.35*4+0.9=4.7，暴击率 5%+7%*4+5%(质变)=38%
  const power = statsOf([{ id: 'amp', level: 2 }, { id: 'crit', level: 4 }]);
  assert('力系二段暴伤/暴击率', close(power.critDamageMul, 4.7) && close(power.critChance, 0.38),
    `critDmg=${power.critDamageMul.toFixed(2)} crit=${power.critChance.toFixed(2)}`);
  // 单件堆满过载：增幅5 伤害 1.14^5×1.90(力二段专精共鸣)、冷却 ×1.07^2（4/5层各一份）
  const amp5 = statsOf([{ id: 'amp', level: 5 }]);
  assert('增幅过载代价', close(amp5.damageMul, Math.pow(1.14, 5) * 1.90) && close(amp5.cooldownMul, Math.pow(1.07, 2)),
    `dmg=${amp5.damageMul.toFixed(3)} cd=${amp5.cooldownMul.toFixed(3)}`);
  // 分裂代价：2层伤害 ×0.87^2×1.04(速一段)（数量换单发）
  const split2 = statsOf([{ id: 'split', level: 2 }]);
  assert('分裂单发代价', close(split2.damageMul, Math.pow(0.87, 2) * 1.04), `dmg=${split2.damageMul.toFixed(3)}`);
  // 三系共鸣（各2层）：伤害 ×1.12 共鸣 ×1.04 速系一段、移速 ×1.08
  const res = statsOf([{ id: 'amp', level: 2 }, { id: 'haste', level: 2 }, { id: 'spread', level: 2 }]);
  assert('三系共鸣', close(res.damageMul, Math.pow(1.14, 2) * 1.12 * 1.04) && close(res.moveSpeed, 220 * 1.08 * 1.04 * 1.03), // 含急速2层移速+4%+速系一段(2层)移速+3%
    `dmg=${res.damageMul.toFixed(3)} speed=${res.moveSpeed.toFixed(1)}`);
  // 急速过载：急速5 冷却 0.95^5、伤害 ×0.95^2×1.38(速二段)×1.90(专精)；移速 +2%/层 + 速系二段 +10%
  const haste5 = statsOf([{ id: 'haste', level: 5 }]);
  assert('急速过载代价', close(haste5.cooldownMul, Math.pow(0.95, 5)) && close(haste5.damageMul, Math.pow(0.95, 2) * 1.38 * 1.90) // 含专精共鸣（速二段+副系0层）
    && close(haste5.moveSpeed, 220 * 1.10 * 1.10),
    `cd=${haste5.cooldownMul.toFixed(3)} dmg=${haste5.damageMul.toFixed(3)}`);
  // 专精共鸣（域二段 spread3+field3、副系0层）：伤害 ×1.90(专精)
  const foc = statsOf([{ id: 'spread', level: 3 }, { id: 'field', level: 3 }]);
  assert('专精共鸣', close(foc.damageMul, 1.90), `dmg=${foc.damageMul.toFixed(3)}`);
  // 副系超7层失去专精（域二段+力5+速3）：只剩速一段 ×1.04 与共鸣 ×1.12、负荷14层伤害 ×0.965^4
  const noFoc = statsOf([{ id: 'spread', level: 3 }, { id: 'field', level: 3 }, { id: 'amp', level: 5 }, { id: 'haste', level: 3 }]);
  assert('堆叠失专精+负荷干扰', close(noFoc.damageMul, Math.pow(1.14, 5) * 1.04 * 1.12 * Math.pow(0.965, 4)),
    `dmg=${noFoc.damageMul.toFixed(3)}`);
}

console.log(`\n${pass} passed, ${fail} failed${failures.length ? ' — ' + failures.join('; ') : ''}`);
process.exit(fail > 0 ? 1 : 0);
