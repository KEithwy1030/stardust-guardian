// qa-v5 验收基建（路C）：真人路径 + 全按钮全弹窗真点清单 + 陌生人盲测行为证据（启发式模拟，非真人）
// 用法:
//   node tools/qa-v5.mjs                          # 本地 dist 全量（盲测 3 个会话，单局上限 480 游戏秒）
//   node tools/qa-v5.mjs --url https://…          # 对线上地址跑（版本冻结验收用这个）
//   node tools/qa-v5.mjs --blind-runs 1 --blind-cap 240 --blind-restart-cap 2
//   node tools/qa-v5.mjs --skip-blind             # 只跑真人路径+按钮清单
//   node tools/qa-v5.mjs --only-blind             # 只跑盲测模拟
// 产出: shots/qa-v5/<时间戳>/report.json + report.md + 截图。退出码 1 = 清单有 fail。
// 口径: PLAYBOOK 3.2 七条（全按钮真点/状态矩阵/双语/手机/盲测到翻盘点/版本冻结）+ 3.5 行为证据。
// 盲测是启发式代理模拟（真键盘/真点击驱动，状态读取仅作"看屏幕"代理），不是真人数据，不得当留存结论。
// 渲染口径: 无头 SwiftShader WebGL 流速实测 0.003 游戏秒/墙钟秒（近乎冻结，tools/probe-timescale.mjs），
// 默认改 ?renderer=canvas + deviceScaleFactor 0.5（流速约 0.2-0.25，逻辑/按钮/行为不变，特效与真机不同）。
// 真机视觉验收须另用真 GPU 浏览器；--renderer webgl 可切回默认渲染（本地真 GPU 机器上用）。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : dflt; };
const flag = (name) => args.includes('--' + name);
const URL_ARG = opt('url', null);
const SEED = Number(opt('seed', 424242));
const BLIND_RUNS = Number(opt('blind-runs', 3));
const BLIND_CAP = Number(opt('blind-cap', 480)); // 单局游戏秒上限（8:00 Boss 定胜负）
const BLIND_RESTART_CAP = Number(opt('blind-restart-cap', 3));
// 控时（2026-12-25）：自愿重开后第二局只需证明真开局，跑到该游戏秒即截尾（标 censored，不冒充打完）；0=不截尾。
const BLIND_RESTART_VERIFY_SEC = Number(opt('blind-restart-verify-sec', 0));
const BLIND_WALL_CAP_SEC = Number(opt('blind-wall-cap-sec', 0)); // 单局墙钟上限秒，0=默认公式
const SKIP_BLIND = flag('skip-blind');
const ONLY_BLIND = flag('only-blind');
const RENDERER = opt('renderer', 'canvas');
const RQ = RENDERER === 'canvas' ? '&renderer=canvas' : '';
const DSF = Number(opt('dsf', 0.5));

const ROOT = new URL('../dist/', import.meta.url).pathname;
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = new URL(`../shots/qa-v5/${stamp}/`, import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });

// ---------- playwright / chromium 解析（不新增依赖，复用机器上现成的） ----------
async function loadPlaywright() {
  const candidates = [process.env.PW_PATH, 'playwright',
    '/home/hatch/workspace/tmp-geoseen-share/node_modules/playwright/index.mjs'].filter(Boolean);
  for (const c of candidates) { try { return await import(c); } catch { /* next */ } }
  throw new Error('playwright not found; set PW_PATH');
}
function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = path.join(os.homedir(), '.cache/ms-playwright');
  try {
    const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const d of dirs) {
      const p = path.join(base, d, 'chrome-linux64/chrome');
      if (fs.existsSync(p)) return p;
    }
  } catch { /* fallthrough */ }
  return undefined;
}

// ---------- 本地静态服务（--url 时不用） ----------
let server = null; let BASE = URL_ARG;
let buildHash = 'online-url';
if (!BASE) {
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.webp': 'image/webp' };
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/') p = '/index.html';
    fs.readFile(path.join(ROOT, p), (e, d) => {
      if (e) { res.writeHead(404); res.end('nf'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
      res.end(d);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(path.join(ROOT, 'index.html')));
  for (const f of fs.readdirSync(path.join(ROOT, 'assets')).filter((f) => f.endsWith('.js')).sort())
    h.update(fs.readFileSync(path.join(ROOT, 'assets', f)));
  buildHash = h.digest('hex').slice(0, 16);
}
console.log('BASE', BASE, 'buildHash', buildHash, 'OUT', OUT);

// ---------- 清单记录 ----------
const checklist = [];
function record(id, label, status, detail = '') {
  checklist.push({ id, label, status, detail: String(detail).slice(0, 300) });
  console.log(`[${status.toUpperCase()}] ${id} ${label}${detail ? ' — ' + String(detail).slice(0, 160) : ''}`);
}
const consoleErrors = [];
const failedRequests = [];

// ---------- 页面工具 ----------
async function newPage(browser, { locale = 'zh-CN', viewport = { width: 800, height: 500 }, profile = null, touch = false } = {}) {
  const ctx = await browser.newContext({ viewport, locale, hasTouch: touch, isMobile: touch, deviceScaleFactor: DSF,
    permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript((p) => {
    if (p) localStorage.setItem('stardust-guardian:profile-v2', JSON.stringify(p));
    window.__shareCalls = 0;
    const share = async () => { window.__shareCalls++; };
    try { Object.defineProperty(navigator, 'share', { value: share, configurable: true }); }
    catch { navigator.share = share; }
  }, profile);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message.slice(0, 200)));
  page.on('requestfailed', (r) => failedRequests.push(r.url().slice(0, 160)));
  return { ctx, page };
}
const state = (page) => page.evaluate(() => {
  const s = window.__sim?.state; if (!s) return null;
  const p = s.player.pos;
  return { t: +s.time.toFixed(1), phase: s.phase, kills: s.kills, level: s.player.level,
    hp: Math.round(s.player.hp), maxHp: Math.round(s.player.maxHp), stardust: s.stardust,
    enemies: s.enemies.length, near: s.enemies.filter((e) => Math.hypot(e.pos.x - p.x, e.pos.y - p.y) < 600).length,
    pos: [Math.round(p.x), Math.round(p.y)], dashCd: +s.dashCooldown.toFixed(2),
    overlays: [...document.querySelectorAll('.overlay.on')].map((e) => e.id) };
}).catch(() => null);

async function waitFor(page, fn, timeoutMs, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await page.evaluate(fn).catch(() => false)) return true;
    await page.waitForTimeout(300);
  }
  console.log('WAIT TIMEOUT', label);
  return false;
}
// 真鼠标点元素中心（先滚进视口）；返回是否点到
async function realClick(page, sel) {
  const box = await page.evaluate((q) => {
    const n = document.querySelector(q); if (!n) return null;
    n.scrollIntoView({ block: 'center' });
    const r = n.getBoundingClientRect();
    return r.width && r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) } : null;
  }, sel).catch(() => null);
  if (!box) return null;
  await page.waitForTimeout(120);
  await page.mouse.click(box.x, box.y);
  await page.waitForTimeout(350);
  return box;
}
const textOf = (page, sel) => page.evaluate((q) => document.querySelector(q)?.textContent?.trim() ?? null, sel).catch(() => null);
const visibleClickables = (page, scopeSel) => page.evaluate((scope) => {
  const root = scope ? document.querySelector(scope) : document;
  if (!root) return [];
  return [...root.querySelectorAll('button, a[href], .card, .choice-opt, [role="button"]')]
    .filter((n) => { const r = n.getBoundingClientRect(); const st = getComputedStyle(n);
      return r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden'; })
    .map((n) => ({ id: n.id || '', cls: n.className?.toString().slice(0, 40) || '',
      text: (n.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40), disabled: !!n.disabled }));
}, scopeSel || null).catch(() => []);

// 测时间流速：游戏秒/墙钟秒。无头+高负载时可能远小于 1，后续等待按此放大并如实记录。
async function measureTimeScale(page) {
  const a = await state(page); if (!a) return null;
  const t0 = Date.now();
  await page.waitForTimeout(6000);
  const b = await state(page); if (!b) return null;
  const scale = (b.t - a.t) / ((Date.now() - t0) / 1000);
  return +scale.toFixed(3);
}
const wallFor = (gameSec, scale) => Math.min(600, Math.max(20, gameSec / Math.max(scale ?? 1, 0.02) * 1.6)) * 1000;

// 清排队弹窗：升级选卡 / NPC 抉择逐个真点，直到无弹窗或超时
async function clearOverlays(page, timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const on = await page.evaluate(() => [...document.querySelectorAll('.overlay.on')].map((e) => e.id)).catch(() => []);
    if (on.includes('levelup-overlay')) { await realClick(page, '#cards .card'); continue; }
    if (on.includes('choice-overlay')) { await realClick(page, '#choice-options .choice-opt'); continue; }
    return on;
  }
  return await page.evaluate(() => [...document.querySelectorAll('.overlay.on')].map((e) => e.id)).catch(() => []);
}
// 调试击杀（仅按钮清单的状态搭建，非盲测；盲测绝不碰状态）
const debugKill = (page) => page.evaluate(() => {
  const s = window.__sim.state;
  s.player.hp = 1; s.player.invulnUntil = 0; s.player.shield = false;
  for (const e of s.enemies) { e.pos.x = s.player.pos.x + 8; e.pos.y = s.player.pos.y; }
}).catch(() => {});

// =====================================================================
// ①+② 真人路径 + 全按钮全弹窗清单
// =====================================================================
async function humanPathAndButtons(browser) {
  // 播种星尘仅为覆盖商店后期态（3.2 状态矩阵：改存档只补后期覆盖），真人路径本身从标题真点开始
  const { ctx, page } = await newPage(browser, { profile: { stardust: 99999 } });
  const loadT0 = Date.now();
  await page.goto(`${BASE}/?debug=1&seed=${SEED}${RQ}`, { waitUntil: 'load' }).catch(() => {});
  const titleOk = await waitFor(page, () => !!document.querySelector('#start-overlay.on #start-btn'), 60000, 'title');
  const loadMs = Date.now() - loadT0;
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}01-title.png` });
  record('title', '标题屏出现且开始按钮可见', titleOk ? 'pass' : 'fail',
    `title=${await textOf(page, '#game-title')} start=${await textOf(page, '#start-btn')} loadMs=${loadMs}`);
  const inv0 = await visibleClickables(page, '#start-overlay');
  console.log('标题屏可点清单:', JSON.stringify(inv0));

  // 静音 / 语言（标题屏全局按钮）
  const mute0 = await textOf(page, '#mute-btn');
  await realClick(page, '#mute-btn');
  const mute1 = await textOf(page, '#mute-btn');
  record('mute-btn', '静音按钮真点后图标变化', mute0 !== mute1 ? 'pass' : 'fail', `${mute0} -> ${mute1}`);
  await realClick(page, '#mute-btn'); // 还原
  const lang0 = await textOf(page, '#start-btn');
  await realClick(page, '#lang-btn');
  await page.waitForTimeout(600);
  const lang1 = await textOf(page, '#start-btn');
  record('lang-btn', '语言切换真点后开始按钮文案变化', lang0 !== lang1 ? 'pass' : 'fail', `${lang0} -> ${lang1}`);
  await realClick(page, '#lang-btn'); // 切回中文
  await page.waitForTimeout(600);

  // 四个抽屉：逐个打开、枚举内部可点、逐个真点（破坏性按钮只登记不点）、Esc/遮罩/关闭钮各验一种关法
  const sheets = [
    ['nav-character', '守卫与难度', 'esc'],
    ['nav-shop', '星尘商店', 'backdrop'],
    ['nav-codex', '图鉴', 'close'],
    ['nav-unlocks', '解锁与成就', 'close'],
  ];
  for (const [navId, label, closeHow] of sheets) {
    await realClick(page, '#' + navId);
    const open = await waitFor(page, () => document.getElementById('sheet-overlay').classList.contains('on'), 8000, navId);
    const sheetTitle = await textOf(page, '#sheet-title');
    const items = await visibleClickables(page, '#sheet-body');
    await page.screenshot({ path: `${OUT}sheet-${navId}.png` });
    record(navId, `抽屉「${label}」打开`, open && sheetTitle ? 'pass' : 'fail',
      `sheetTitle=${sheetTitle} 内部可点=${items.length} [${items.map((i) => i.text).join(' | ').slice(0, 180)}]`);
    // 逐个真点内部按钮（去重键剥数字：商店买完价格/等级变、文本变，不能当新按钮重点）
    const keyOf = (t) => t.replace(/[0-9０-９.,%+×✦]/g, '').replace(/\s+/g, ' ').trim();
    const clicked = new Set(); let clickFails = 0; let skippedDestructive = 0;
    for (let guard = 0; guard < items.length + 5; guard++) {
      const cur = await visibleClickables(page, '#sheet-body');
      const next = cur.find((i) => !i.disabled && !clicked.has(keyOf(i.text)));
      if (!next) break;
      if (/重置|清空|删除|reset|delete/i.test(next.text)) { clicked.add(keyOf(next.text)); skippedDestructive++; continue; }
      clicked.add(keyOf(next.text));
      // 合并往返（低 CPU 环境每往返数秒）：定位+滚动+坐标+点击前状态一次取回，真鼠标点，再一次取回点击后状态
      const pre = await page.evaluate((txt) => {
        const els = [...document.querySelectorAll('#sheet-body button, #sheet-body [role="button"]')];
        const el = els.find((n) => (n.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40) === txt && !n.disabled);
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        const sig = document.getElementById('sheet-body').innerText.length
          + '|' + (document.getElementById('title-selection')?.textContent || '')
          + '|' + (document.getElementById('start-balance')?.textContent || '');
        return r.width && r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2, sig } : null;
      }, next.text).catch(() => null);
      if (!pre) { clickFails++; continue; }
      await page.mouse.click(pre.x, pre.y);
      await page.waitForTimeout(300);
      const post = await page.evaluate(() => ({
        sig: document.getElementById('sheet-body').innerText.length
          + '|' + (document.getElementById('title-selection')?.textContent || '')
          + '|' + (document.getElementById('start-balance')?.textContent || ''),
        open: document.getElementById('sheet-overlay').classList.contains('on'),
      })).catch(() => ({ sig: '', open: false }));
      console.log(`  真点 [${label}] ${next.text.slice(0, 24)}${pre.sig === post.sig ? '（无可见状态变化，可能只是选中态）' : ''}`);
      if (!post.open) { console.log(`  点击「${next.text}」后抽屉关闭，停止逐点`); break; }
    }
    const enabledTotal = items.filter((i) => !i.disabled).length;
    record(navId + '-items', `抽屉「${label}」内部按钮逐个真点`,
      clickFails === 0 ? 'pass' : 'fail',
      `可点总数=${items.length} 启用=${enabledTotal} 已真点=${clicked.size - skippedDestructive} 点不到=${clickFails} 破坏性跳过=${skippedDestructive}`);
    // 关闭方式
    const stillOpen = await page.evaluate(() => document.getElementById('sheet-overlay').classList.contains('on'));
    if (stillOpen) {
      if (closeHow === 'esc') await page.keyboard.press('Escape');
      else if (closeHow === 'backdrop') await page.mouse.click(30, 30);
      else await realClick(page, '#sheet-close');
      await page.waitForTimeout(600);
      const closed = await page.evaluate(() => !document.getElementById('sheet-overlay').classList.contains('on'));
      record(navId + '-close', `抽屉「${label}」以 ${closeHow} 关闭`, closed ? 'pass' : 'fail');
      if (!closed) await realClick(page, '#sheet-close');
    }
  }

  // 开始 -> 真键盘移动 + 冲刺（商店买了「先行者」时开局先弹免费三选一，真点选掉再进战斗）
  await realClick(page, '#start-btn');
  await waitFor(page, () => window.__sim?.state.phase === 'playing'
    || document.getElementById('levelup-overlay').classList.contains('on'), 30000, 'playing-or-draft');
  if (await page.evaluate(() => document.getElementById('levelup-overlay').classList.contains('on'))) {
    await page.screenshot({ path: `${OUT}01b-opening-draft.png` });
    await realClick(page, '#cards .card');
    record('opening-draft', '开局免费三选一真点选卡进战斗', 'pass');
  }
  const started = await waitFor(page, () => window.__sim?.state.phase === 'playing', 30000, 'playing');
  record('start-btn', '开始按钮真点进入战斗', started ? 'pass' : 'fail', JSON.stringify(await state(page)));
  const scale = await measureTimeScale(page);
  console.log('timeScale(游戏秒/墙钟秒)=', scale);
  record('timescale', '无头环境时间流速（基线环境数，非游戏判定）', scale !== null && scale > 0.05 ? 'pass' : 'fail', `scale=${scale}`);

  // 先清升级/抉择弹窗再测移动：弹窗期模拟暂停、位置冻结是设计，不是移动失效
  // （2026-12-24 实测：流速快时测速段内升级，W+D 全程在弹窗期，dist=0 误挂）
  await clearOverlays(page, 20000);
  await waitFor(page, () => window.__sim?.state.phase === 'playing'
    && !document.getElementById('levelup-overlay').classList.contains('on'), 20000, 'pre-move');
  const s0 = await state(page);
  await page.keyboard.down('KeyD'); await page.keyboard.down('KeyW');
  await page.waitForTimeout(Math.min(30000, wallFor(2, scale)));
  if (await page.evaluate(() => document.getElementById('levelup-overlay').classList.contains('on'))) {
    await realClick(page, '#cards .card'); // 途中升级：选掉后按键仍按住，再给一段移动时间
    await page.waitForTimeout(Math.min(30000, wallFor(2, scale)));
  }
  await page.keyboard.up('KeyW');
  const s1 = await state(page);
  const moveDist = s0 && s1 ? Math.round(Math.hypot(s1.pos[0] - s0.pos[0], s1.pos[1] - s0.pos[1])) : 0;
  record('keyboard-move', '真键盘 WASD 移动位移', moveDist > 40 ? 'pass' : 'fail', `dist=${moveDist} ${JSON.stringify(s0?.pos)}->${JSON.stringify(s1?.pos)}`);
  // 冲刺：空格，真按键，验冷却或位移突增（先清掉途中升级弹窗）
  if (await page.evaluate(() => document.getElementById('levelup-overlay').classList.contains('on')))
    await realClick(page, '#cards .card');
  await waitFor(page, () => window.__sim?.state.phase === 'playing'
    && !document.getElementById('levelup-overlay').classList.contains('on'), 15000, 'pre-dash');
  const preDash = await state(page);
  await page.keyboard.press('Space');
  await page.waitForTimeout(Math.min(15000, wallFor(0.6, scale)));
  const postDash = await state(page);
  await page.keyboard.up('KeyD');
  const dashDist = preDash && postDash ? Math.round(Math.hypot(postDash.pos[0] - preDash.pos[0], postDash.pos[1] - preDash.pos[1])) : 0;
  record('dash', '空格冲刺真按键（冷却或位移证据）',
    (postDash && postDash.dashCd > 0) || dashDist > 60 ? 'pass' : 'fail',
    `dashCd=${postDash?.dashCd} dashWindowDist=${dashDist}`);
  await page.screenshot({ path: `${OUT}02-combat.png` });

  // 暂停/继续：Esc 开，resume-btn 真点关；再 Esc 开，Esc 关（先清升级弹窗）
  if (await page.evaluate(() => document.getElementById('levelup-overlay').classList.contains('on')))
    await realClick(page, '#cards .card');
  await waitFor(page, () => window.__sim?.state.phase === 'playing'
    && !document.getElementById('levelup-overlay').classList.contains('on'), 15000, 'pre-pause');
  await page.keyboard.press('Escape');
  const paused = await waitFor(page, () => document.getElementById('pause-overlay').classList.contains('on'), 8000, 'pause');
  record('pause-esc', 'Esc 打开暂停弹窗', paused ? 'pass' : 'fail');
  if (paused) {
    await page.screenshot({ path: `${OUT}03-pause.png` });
    await realClick(page, '#resume-btn');
    const resumed = await waitFor(page, () => !document.getElementById('pause-overlay').classList.contains('on')
      && window.__sim?.state.phase === 'playing', 8000, 'resume');
    record('resume-btn', '继续战斗按钮真点恢复', resumed ? 'pass' : 'fail');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    const escClosed = await page.evaluate(() => !document.getElementById('pause-overlay').classList.contains('on'));
    record('pause-esc-close', '暂停弹窗 Esc 关闭', escClosed ? 'pass' : 'fail');
    if (!escClosed) await realClick(page, '#resume-btn');
  }

  // 升级弹窗：真打到升级，依次覆盖 重随->选卡(键盘2) / 跳过 / 放逐(若可用) / 选卡(真点)
  const need = { reroll: true, cardKey: true, skip: true, banish: true, cardClick: true };
  const lvlT0 = Date.now();
  // 绕圈走位捡宝石（直走一条线捡不到经验，升级等不到）
  const dirKeys = ['KeyA', 'KeyW', 'KeyD', 'KeyS'];
  let dirIdx = 0; let heldDir = null; let dirT0 = Date.now(); let logT0 = Date.now();
  const setDir = async (k) => {
    if (heldDir && heldDir !== k) await page.keyboard.up(heldDir);
    if (k && heldDir !== k) await page.keyboard.down(k);
    heldDir = k;
  };
  await setDir(dirKeys[dirIdx % 4]);
  while (Object.values(need).some(Boolean) && Date.now() - lvlT0 < wallFor(150, scale)) {
    const st = await state(page);
    if (!st || st.phase === 'dead') break;
    if (st.overlays.includes('levelup-overlay')) {
      await setDir(null);
      await page.screenshot({ path: `${OUT}04-levelup.png` });
      const cards = await visibleClickables(page, '#levelup-overlay');
      console.log('升级弹窗可点:', JSON.stringify(cards));
      if (need.reroll) {
        need.reroll = false;
        const beforeCards = await page.evaluate(() => document.getElementById('cards').innerText);
        const rerollText0 = await textOf(page, '#reroll-btn');
        await realClick(page, '#reroll-btn');
        await page.waitForTimeout(600);
        const afterCards = await page.evaluate(() => document.getElementById('cards').innerText);
        const rerollText1 = await textOf(page, '#reroll-btn');
        record('reroll-btn', '重随真点后卡面或次数变化',
          beforeCards !== afterCards || rerollText0 !== rerollText1 ? 'pass' : 'fail',
          `${rerollText0} -> ${rerollText1}`);
      }
      if (need.cardKey) {
        need.cardKey = false;
        const lvlBefore = (await state(page))?.level;
        await page.keyboard.press('Digit2');
        const closed = await waitFor(page, () => !document.getElementById('levelup-overlay').classList.contains('on'), 8000, 'card-key');
        record('card-key-2', '键盘 2 选卡关弹窗', closed ? 'pass' : 'fail', `level ${lvlBefore} -> ${(await state(page))?.level}`);
      } else if (need.skip) {
        need.skip = false;
        const dust0 = await page.evaluate(() => window.__sim.state.stardustDetail?.skips ?? null);
        const total0 = (await state(page))?.stardust;
        await realClick(page, '#skip-btn');
        const closed = await waitFor(page, () => !document.getElementById('levelup-overlay').classList.contains('on'), 8000, 'skip');
        const dust1 = await page.evaluate(() => window.__sim.state.stardustDetail?.skips ?? null);
        const total1 = (await state(page))?.stardust;
        record('skip-btn', '跳过真点关弹窗且跳过明细+10', closed && dust1 >= dust0 + 10 ? 'pass' : 'fail',
          `skipsDetail ${dust0} -> ${dust1} total ${total0} -> ${total1} closed=${closed}`);
      } else if (need.banish) {
        const banish = await page.evaluate(() => { const b = document.getElementById('banish-btn');
          return { text: b.textContent.trim(), disabled: b.disabled }; });
        if (banish.disabled) {
          need.banish = false;
          record('banish-btn', '放逐按钮（次数为 0 时禁用态）', 'skip', JSON.stringify(banish));
          await realClick(page, '#cards .card');
        } else {
          need.banish = false;
          const beforeCards = await page.evaluate(() => document.getElementById('cards').innerText);
          await realClick(page, '#banish-btn');
          await page.waitForTimeout(600);
          const afterCards = await page.evaluate(() => document.getElementById('cards').innerText);
          record('banish-btn', '放逐真点后卡面变化', beforeCards !== afterCards ? 'pass' : 'fail', banish.text);
          await realClick(page, '#cards .card');
        }
        await waitFor(page, () => !document.getElementById('levelup-overlay').classList.contains('on'), 8000, 'banish-card');
      } else if (need.cardClick) {
        need.cardClick = false;
        const lvlBefore = (await state(page))?.level;
        await realClick(page, '#cards .card');
        const closed = await waitFor(page, () => !document.getElementById('levelup-overlay').classList.contains('on'), 8000, 'card-click');
        record('card-click', '升级卡真点选卡关弹窗', closed ? 'pass' : 'fail', `level ${lvlBefore} -> ${(await state(page))?.level}`);
      }
      await setDir(dirKeys[dirIdx % 4]);
    }
    if (st.overlays.includes('choice-overlay')) { // 途中撞上 NPC 抉择就真点掉
      await setDir(null);
      await realClick(page, '#choice-options .choice-opt');
      await setDir(dirKeys[dirIdx % 4]);
    }
    if (Date.now() - dirT0 > 4000 && heldDir) { dirIdx++; dirT0 = Date.now(); await setDir(dirKeys[dirIdx % 4]); await page.keyboard.press('Space'); }
    if (Date.now() - logT0 > 30000) { logT0 = Date.now(); console.log('升级等待中', JSON.stringify(st)); }
    await page.waitForTimeout(500);
  }
  await setDir(null);
  for (const [k, v] of Object.entries(need)) if (v)
    record('levelup-' + k, `升级弹窗 ${k} 未覆盖（等待预算内没等到足够升级）`, 'uncovered',
      `state=${JSON.stringify(await state(page))}`);
  const killsNow = (await state(page))?.kills;
  record('kills', '真人路径击杀数增长', killsNow > 0 ? 'pass' : 'fail', `kills=${killsNow}`);

  // NPC 抉择弹窗：跳时点搭建状态（清单项，非盲测），真点选项
  await page.evaluate(() => { if (window.__sim.state.phase === 'playing') window.__sim.state.time = Math.max(window.__sim.state.time, 215); }).catch(() => {});
  const choiceSeen = await waitFor(page, () => document.getElementById('choice-overlay').classList.contains('on')
    || document.getElementById('levelup-overlay').classList.contains('on'), wallFor(30, scale), 'choice');
  if (choiceSeen && await page.evaluate(() => document.getElementById('levelup-overlay').classList.contains('on'))) {
    await realClick(page, '#cards .card');
    await waitFor(page, () => document.getElementById('choice-overlay').classList.contains('on'), wallFor(30, scale), 'choice2');
  }
  const choiceOn = await page.evaluate(() => document.getElementById('choice-overlay').classList.contains('on'));
  if (choiceOn) {
    await page.screenshot({ path: `${OUT}05-choice.png` });
    const opts = await visibleClickables(page, '#choice-overlay');
    await realClick(page, '#choice-options .choice-opt');
    const closed = await waitFor(page, () => !document.getElementById('choice-overlay').classList.contains('on'), 8000, 'choice-close');
    record('choice-opt', 'NPC 抉择选项真点关弹窗', closed ? 'pass' : 'fail', `options=${opts.length} ${JSON.stringify(opts.map((o) => o.text))}`);
  } else {
    record('choice-opt', 'NPC 抉择弹窗未触发（跳时点后仍未出现）', 'uncovered', JSON.stringify(await state(page)));
  }

  // 死亡 -> 复活弹窗：先真点「放弃」到结算，验结算按钮组
  await clearOverlays(page);
  await debugKill(page);
  let reviveOn = false;
  for (let i = 0; i < 12 && !reviveOn; i++) {
    reviveOn = await waitFor(page, () => document.getElementById('revive-overlay').classList.contains('on')
      || document.getElementById('death-overlay').classList.contains('on'), 8000, 'revive');
    if (!reviveOn) { await clearOverlays(page, 8000); await debugKill(page); }
  }
  // 复活倒计时是墙钟 5 秒，出现即点放弃（真鼠标）
  if (await page.evaluate(() => document.getElementById('revive-overlay').classList.contains('on'))) {
    await page.screenshot({ path: `${OUT}06-revive.png` });
    await realClick(page, '#revive-skip-btn');
    record('revive-skip-btn', '复活弹窗「放弃」真点', 'pass', `title=${await textOf(page, '#revive-title')}`);
  } else if (reviveOn) {
    record('revive-skip-btn', '死亡后未见复活弹窗直达结算', 'uncovered');
  } else {
    record('revive-skip-btn', '死亡后复活/结算弹窗均未出现', 'fail', JSON.stringify(await state(page)));
  }
  const settleOn = await waitFor(page, () => document.getElementById('death-overlay').classList.contains('on'), 20000, 'settle');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}07-settlement.png` });
  const settleState = await state(page);
  record('settlement', '结算弹窗出现且数字与状态对账', settleOn ? 'pass' : 'fail',
    `head=${await textOf(page, '#death-head')} d-kills=${await textOf(page, '#d-kills')} stateKills=${settleState?.kills} d-time=${await textOf(page, '#d-time')}`);
  const deathBtns = await visibleClickables(page, '#death-overlay');
  console.log('结算可点清单:', JSON.stringify(deathBtns));

  if (settleOn) {
    // 分享（navigator.share 已 mock，验调用发生）
    await realClick(page, '#share-btn');
    await page.waitForTimeout(1000);
    const shareCalls = await page.evaluate(() => window.__shareCalls);
    const toast = await textOf(page, '#toast');
    record('share-btn', '分享战绩真点触发 share 或反馈', shareCalls > 0 || !!toast ? 'pass' : 'fail',
      `shareCalls=${shareCalls} toast=${toast}`);
    // 双倍星尘（广告位）：真点后观察星尘/文案/弹窗变化，如实记录
    const dustBefore = await textOf(page, '#stardust-detail');
    const doubleText0 = await textOf(page, '#double-btn');
    await realClick(page, '#double-btn');
    await page.waitForTimeout(3000);
    const dustAfter = await textOf(page, '#stardust-detail');
    const doubleText1 = await textOf(page, '#double-btn');
    const doubleDisabled = await page.evaluate(() => document.getElementById('double-btn').disabled);
    record('double-btn', '星尘×2 真点后有状态变化（数值/文案/禁用）',
      dustBefore !== dustAfter || doubleText0 !== doubleText1 || doubleDisabled ? 'pass' : 'fail',
      `${doubleText0} -> ${doubleText1} disabled=${doubleDisabled} detail: ${dustBefore} -> ${dustAfter}`);
    // 回标题 -> 再开始 -> 再死 -> 复活按钮真点 -> 再来一局
    await realClick(page, '#title-btn');
    const backTitle = await waitFor(page, () => document.getElementById('start-overlay').classList.contains('on'), 8000, 'title-back');
    record('title-btn', '回标题真点', backTitle ? 'pass' : 'fail');
    if (backTitle) {
      await realClick(page, '#start-btn');
      await waitFor(page, () => window.__sim?.state.phase === 'playing'
        || document.getElementById('levelup-overlay').classList.contains('on'), 20000, 'restart-playing');
      await clearOverlays(page);
      await debugKill(page);
      let revive2 = false;
      for (let i = 0; i < 12 && !revive2; i++) {
        revive2 = await waitFor(page, () => document.getElementById('revive-overlay').classList.contains('on')
          || document.getElementById('death-overlay').classList.contains('on'), 8000, 'revive2');
        if (!revive2) { await clearOverlays(page, 8000); await debugKill(page); }
      }
      if (await page.evaluate(() => document.getElementById('revive-overlay').classList.contains('on'))) {
        await realClick(page, '#revive-btn');
        await page.waitForTimeout(4000);
        const after = await state(page);
        const reviveStillOn = await page.evaluate(() => document.getElementById('revive-overlay').classList.contains('on'));
        record('revive-btn', '复活按钮真点后复活（hp>0 且复活弹窗关）',
          after && after.hp > 0 && !reviveStillOn && after.phase !== 'dead' ? 'pass' : 'fail',
          `after=${JSON.stringify(after)} reviveOverlayOn=${reviveStillOn} btn=${await textOf(page, '#revive-btn')}`);
        if (after && after.hp > 0) {
          await clearOverlays(page, 15000);
          for (let i = 0; i < 12; i++) {
            await debugKill(page);
            if (await waitFor(page, () => document.getElementById('revive-overlay').classList.contains('on')
              || document.getElementById('death-overlay').classList.contains('on'), 8000, 'revive-again')) break;
            await clearOverlays(page, 8000);
          }
        }
      } else {
        record('revive-btn', '第二局死亡未见复活弹窗', revive2 ? 'uncovered' : 'fail');
      }
      // 等结算（复活倒计时可能先走完）
      if (await page.evaluate(() => document.getElementById('revive-overlay').classList.contains('on')))
        await realClick(page, '#revive-skip-btn');
      const settle2 = await waitFor(page, () => document.getElementById('death-overlay').classList.contains('on'), 30000, 'settle2');
      if (settle2) {
        await realClick(page, '#restart-btn');
        const restarted = await waitFor(page, () => (window.__sim?.state.phase === 'playing'
          || document.getElementById('levelup-overlay').classList.contains('on'))
          && !document.getElementById('death-overlay').classList.contains('on'), 60000, 'restart'); // 低 CPU 轮询往返慢，20s 曾误挂（状态已重开）
        const rs = await state(page);
        record('restart-btn', '再来一局真点重开（计时重置）', restarted && rs.t < 30 ? 'pass' : 'fail', JSON.stringify(rs));
      } else {
        record('restart-btn', '第二局结算未出现，无法验再来一局', 'uncovered');
      }
    }
  }
  if (!settleOn) for (const id of ['share-btn', 'double-btn', 'title-btn', 'revive-btn', 'restart-btn'])
    record(id, '结算未出现，未覆盖', 'uncovered');
  await ctx.close();
  return { scale };
}

// =====================================================================
// 手机 390×844 真触摸：标题点开始 + 摇杆拖动移动
// =====================================================================
async function mobileTouch(browser) {
  const { ctx, page } = await newPage(browser, { viewport: { width: 390, height: 844 }, touch: true });
  await page.goto(`${BASE}/?debug=1&seed=${SEED}${RQ}`, { waitUntil: 'load' }).catch(() => {});
  await waitFor(page, () => !!document.querySelector('#start-overlay.on #start-btn'), 60000, 'mobile-title');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}mobile-01-title.png` });
  const btnBox = await page.evaluate(() => { const r = document.getElementById('start-btn').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: Math.round(r.height) }; });
  await page.touchscreen.tap(btnBox.x, btnBox.y);
  const started = await waitFor(page, () => window.__sim?.state.phase === 'playing', 30000, 'mobile-playing');
  record('mobile-start', '手机尺寸触摸点开始进入战斗', started ? 'pass' : 'fail', `startBtnH=${btnBox.h}px`);
  if (started) {
    const before = await state(page);
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    // 左半屏落点按住向右拖（摇杆落点生成口径：按住不动、拖动定方向）
    await touch('touchStart', 110, 560);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', 110 + i * 9, 560 - i * 3); await page.waitForTimeout(150); }
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `${OUT}mobile-02-joystick.png` });
    await touch('touchEnd', 0, 0);
    const after = await state(page);
    const dist = before && after ? Math.round(Math.hypot(after.pos[0] - before.pos[0], after.pos[1] - before.pos[1])) : 0;
    record('mobile-joystick', '手机摇杆拖动真触摸移动位移', dist > 30 ? 'pass' : 'fail',
      `dist=${dist} ${JSON.stringify(before?.pos)}->${JSON.stringify(after?.pos)}`);
  }
  await ctx.close();
}

// =====================================================================
// ③ 陌生人盲测模拟（启发式代理，非真人）
// 只给一句话说明；代理以真键盘/真点击游玩，状态读取仅作看屏幕代理。
// 陌生人特征: 400ms 反应节拍、12% 发呆/走错、选卡随机且读卡 1-2.5s、冲刺一半概率忘用、
// 只躲最近怪+捡近处宝石、不懂构筑。死亡后是否自愿重开由显式启发式概率决定（种子 RNG，可复跑）。
// =====================================================================
function rngFactory(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
async function blindSession(browser, sessionIdx) {
  const rnd = rngFactory(SEED + sessionIdx * 7919);
  const { ctx, page } = await newPage(browser, { viewport: { width: 800, height: 500 } });
  const session = { session: sessionIdx, instruction: '移动躲怪，活下去，升级选一张卡。',
    note: '启发式模拟非真人', runs: [], voluntaryRestarts: 0, endedBy: null };
  await page.goto(`${BASE}/?debug=1&seed=${SEED + sessionIdx * 131}${RQ}`, { waitUntil: 'load' }).catch(() => {});
  await waitFor(page, () => !!document.querySelector('#start-overlay.on #start-btn'), 60000, 'blind-title');
  await page.waitForTimeout(1200);
  const held = new Set();
  const setKeys = async (want) => {
    for (const k of [...held]) if (!want.includes(k)) { await page.keyboard.up(k); held.delete(k); }
    for (const k of want) if (!held.has(k)) { await page.keyboard.down(k); held.add(k); }
  };
  let firstRun = true;
  while (true) {
    if (firstRun) { await realClick(page, '#start-btn'); firstRun = false; }
    await waitFor(page, () => window.__sim?.state.phase === 'playing', 30000, 'blind-playing');
    const run = { startedAtGameT: 0, samples: [], cardPicks: 0, dashes: 0, outcome: null,
      durationGameSec: null, kills: null, level: null, deathAtGameSec: null, quitAtGameSec: null };
    let lastSampleMin = 0; let lastKillT = 0; let lastKills = 0; let prevHeld = { x: 0, y: 0 };
    const wallT0 = Date.now();
    const wallCapMs = (BLIND_WALL_CAP_SEC > 0 ? BLIND_WALL_CAP_SEC : Math.max(180, BLIND_CAP * 4)) * 1000; // 流速极慢时封顶并标 censored，不冒充关掉
    while (true) {
      const view = await page.evaluate(() => {
        const s = window.__sim?.state; if (!s) return null;
        const p = s.player.pos;
        let nearest = null; let nd = 1e9; let fleeX = 0; let fleeY = 0;
        for (const e of s.enemies) {
          const ex = p.x - e.pos.x; const ey = p.y - e.pos.y;
          const d = Math.hypot(ex, ey) || 1;
          if (d < nd) { nd = d; nearest = e.pos; }
          if (d < 260) { const w0 = (260 - d) / 260; const w = w0 * w0; fleeX += (ex / d) * w; fleeY += (ey / d) * w; }
        }
        let gem = null; let gd = 1e9;
        for (const g of s.gems || []) { const d = Math.hypot(g.pos.x - p.x, g.pos.y - p.y); if (d < gd) { gd = d; gem = g.pos; } }
        return { t: s.time, phase: s.phase, kills: s.kills, level: s.player.level, hp: s.player.hp,
          maxHp: s.player.maxHp, enemies: s.enemies.length,
          near: s.enemies.filter((e) => Math.hypot(e.pos.x - p.x, e.pos.y - p.y) < 600).length,
          px: p.x, py: p.y, nearest, nd: Math.round(nd), fleeX, fleeY, gem, gd: Math.round(gd),
          overlays: [...document.querySelectorAll('.overlay.on')].map((e) => e.id) };
      }).catch(() => null);
      if (!view) { run.outcome = 'page-lost'; break; }
      // 每游戏分钟采样
      const min = Math.floor(view.t / 60);
      if (min > lastSampleMin) {
        lastSampleMin = min;
        run.samples.push({ minute: min, t: Math.round(view.t), kills: view.kills,
          enemiesTotal: view.enemies, enemiesNear600: view.near, hp: Math.round(view.hp), level: view.level });
        console.log(`[盲测模拟 s${sessionIdx}] ${min}分钟 t=${Math.round(view.t)} kills=${view.kills} 怪=${view.enemies}(近${view.near}) hp=${Math.round(view.hp)} lvl=${view.level}`);
      }
      if (view.kills > lastKills) { lastKills = view.kills; lastKillT = view.t; }
      if (view.overlays.includes('levelup-overlay')) {
        await setKeys([]);
        await page.waitForTimeout(1000 + rnd() * 1500); // 读卡
        const n = await page.evaluate(() => document.querySelectorAll('#levelup-overlay.on .card').length);
        if (n > 0) {
          const idx = Math.floor(rnd() * n);
          const box = await page.evaluate((i) => { const r = document.querySelectorAll('#levelup-overlay.on .card')[i].getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, idx).catch(() => null);
          if (box) { await page.mouse.click(box.x, box.y); run.cardPicks++; }
        }
        await page.waitForTimeout(400);
        continue;
      }
      if (view.overlays.includes('choice-overlay')) {
        await setKeys([]);
        await page.waitForTimeout(1500);
        const n = await page.evaluate(() => document.querySelectorAll('#choice-options .choice-opt').length);
        if (n > 0) {
          const idx = Math.floor(rnd() * n);
          const box = await page.evaluate((i) => { const r = document.querySelectorAll('#choice-options .choice-opt')[i].getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, idx).catch(() => null);
          if (box) await page.mouse.click(box.x, box.y);
        }
        continue;
      }
      if (view.overlays.includes('revive-overlay')) { // 陌生人不分享，点放弃
        await setKeys([]);
        await realClick(page, '#revive-skip-btn');
        continue;
      }
      if (view.overlays.includes('death-overlay') || view.phase === 'dead' || view.phase === 'victory') {
        run.outcome = view.phase === 'victory' ? 'victory' : 'dead';
        run.deathAtGameSec = Math.round(view.t);
        run.durationGameSec = Math.round(view.t);
        run.kills = view.kills; run.level = view.level;
        break;
      }
      if (BLIND_RESTART_VERIFY_SEC > 0 && session.voluntaryRestarts >= 1 && view.t >= BLIND_RESTART_VERIFY_SEC) {
        run.outcome = 'restart-verified-censored'; run.durationGameSec = Math.round(view.t);
        run.kills = view.kills; run.level = view.level;
        break;
      }
      if (view.t >= BLIND_CAP) {
        run.outcome = 'cap-reached'; run.durationGameSec = Math.round(view.t);
        run.kills = view.kills; run.level = view.level;
        break;
      }
      if (Date.now() - wallT0 > wallCapMs) {
        run.outcome = 'censored-wall-cap'; run.durationGameSec = Math.round(view.t);
        run.kills = view.kills; run.level = view.level;
        break;
      }
      // 中途关掉启发式: 90 秒后连续 60 游戏秒无击杀且血量低 = 没劲关掉
      if (view.t > 90 && view.t - lastKillT > 60 && view.hp < view.maxHp * 0.35) {
        run.outcome = 'quit-mid-run'; run.quitAtGameSec = Math.round(view.t);
        run.durationGameSec = Math.round(view.t); run.kills = view.kills; run.level = view.level;
        break;
      }
      // 走位决策（400ms 节拍，12% 发呆/走错；与 blind-sim.mjs 同一逻辑）
      // 躲 260 内怪群合力（平方衰减）+墙边内偏/滑墙，8 向量化按方向角：
      // 旧版只躲最近一只、像素阈值 25 量化为原地站立（probe-early-death.mjs）；
      // 190 半径反应太晚且墙偏置上限 1.2 被逃逸合力（~5）淹没，贴墙/墙角
      // 向墙内推被钉死（后段 13/26/33 秒短局，probe-short-run.mjs）。
      let dx = 0; let dy = 0; let derp = false; let mode = 'idle';
      if (view.nd < 260) { const fm = Math.hypot(view.fleeX, view.fleeY) || 1; dx = view.fleeX / fm; dy = view.fleeY / fm; mode = 'flee'; }
      else if (view.gem && view.gd < 300) { dx = (view.gem.x - view.px) / (view.gd || 1); dy = (view.gem.y - view.py) / (view.gd || 1); mode = 'gem'; }
      else { dx = -view.px / 900 + (rnd() - 0.5) * 1.2; dy = -view.py / 900 + (rnd() - 0.5) * 1.2; }
      if (Math.abs(view.px) > 720) dx += -Math.sign(view.px) * ((Math.abs(view.px) - 720) / 480) * 1.6;
      if (Math.abs(view.py) > 720) dy += -Math.sign(view.py) * ((Math.abs(view.py) - 720) / 480) * 1.6;
      // 航向惯性（与 blind-sim 同）：不每 0.4 秒 180° 反向穿怪群震荡
      if (mode !== 'idle') { dx = dx * 0.7 + prevHeld.x * 0.6; dy = dy * 0.7 + prevHeld.y * 0.6; }
      if (rnd() < 0.12) { dx = (rnd() - 0.5) * 2; dy = (rnd() - 0.5) * 2; derp = true; }
      if (!derp) {
        if (Math.abs(view.px) > 1100 && Math.sign(dx) === Math.sign(view.px)) dx = 0;
        if (Math.abs(view.py) > 1100 && Math.sign(dy) === Math.sign(view.py)) dy = 0;
        if (dx === 0 && dy === 0) { dx = -Math.sign(view.px) || 1; dy = -Math.sign(view.py) || 1; }
      }
      const dm = Math.hypot(dx, dy) || 1;
      const want = [];
      if (dx / dm > 0.38) want.push('KeyD'); else if (dx / dm < -0.38) want.push('KeyA');
      if (dy / dm > 0.38) want.push('KeyS'); else if (dy / dm < -0.38) want.push('KeyW');
      prevHeld = { x: (want.includes('KeyD') ? 1 : want.includes('KeyA') ? -1 : 0),
        y: (want.includes('KeyS') ? 1 : want.includes('KeyW') ? -1 : 0) };
      { const pm = Math.hypot(prevHeld.x, prevHeld.y) || 1; prevHeld.x /= pm; prevHeld.y /= pm; }
      await setKeys(want);
      if (view.nd < 95 && rnd() < 0.5) { await page.keyboard.press('Space'); run.dashes++; }
      await page.waitForTimeout(400);
    }
    await setKeys([]);
    run.wallSec = Math.round((Date.now() - wallT0) / 1000);
    run.timeScale = run.wallSec ? +(run.durationGameSec / run.wallSec).toFixed(3) : null;
    session.runs.push(run);
    console.log(`[盲测模拟 s${sessionIdx}] 局终 outcome=${run.outcome} 时长=${run.durationGameSec}游戏秒/${run.wallSec}墙钟秒 kills=${run.kills} lvl=${run.level} 选卡=${run.cardPicks} 冲刺=${run.dashes}`);
    await page.screenshot({ path: `${OUT}blind-s${sessionIdx}-run${session.runs.length}.png` }).catch(() => {});
    if (run.outcome === 'quit-mid-run' || run.outcome === 'censored-wall-cap' || run.outcome === 'page-lost' || run.outcome === 'restart-verified-censored') {
      session.endedBy = run.outcome; break;
    }
    // 自愿重开启发式（显式公式+种子 RNG，模拟值非真人意愿）
    if (session.voluntaryRestarts >= BLIND_RESTART_CAP) { session.endedBy = 'restart-cap'; break; }
    const pRestart = Math.max(0.05, Math.min(0.9,
      0.25 + 0.45 * Math.min(1, (run.kills || 0) / 300)
      + (run.durationGameSec > 150 ? 0.2 : 0) - (run.durationGameSec < 45 ? 0.15 : 0)
      + (run.outcome === 'victory' ? 0.1 : 0)));
    const roll = rnd();
    run.restartDecision = { pRestart: +pRestart.toFixed(2), roll: +roll.toFixed(2), restarted: roll < pRestart };
    if (!run.restartDecision.restarted) { session.endedBy = 'declined-restart'; break; }
    const settleOn = await waitFor(page, () => document.getElementById('death-overlay').classList.contains('on'), 30000, 'blind-settle');
    if (!settleOn) { session.endedBy = 'no-settlement'; break; }
    await page.waitForTimeout(1000 + rnd() * 2000); // 看结算
    await realClick(page, '#restart-btn');
    session.voluntaryRestarts++;
  }
  await ctx.close();
  return session;
}

// ---------- 主流程 ----------
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ executablePath: findChrome(),
  args: ['--disable-dev-shm-usage', '--mute-audio', '--enable-unsafe-swiftshader'] });
const report = { when: new Date().toISOString(), base: BASE, buildHash, seed: SEED, renderer: RENDERER, dsf: DSF,
  checklist, blind: null, consoleErrors, failedRequests };
try {
  if (!ONLY_BLIND) {
    // 单阶段崩溃（浏览器被杀/页面关闭）只记 fail 并继续，报告必须落盘
    try { await humanPathAndButtons(browser); }
    catch (e) { record('human-path-crash', '真人路径阶段异常中断', 'fail', e.message); }
    try { await mobileTouch(browser); }
    catch (e) { record('mobile-crash', '手机触摸阶段异常中断', 'fail', e.message); }
  }
  if (!SKIP_BLIND) {
    report.blind = { note: '启发式代理模拟，非真人；重开/关掉为显式启发式公式，不得当留存数据', sessions: [] };
    for (let i = 0; i < BLIND_RUNS; i++) {
      try { report.blind.sessions.push(await blindSession(browser, i)); }
      catch (e) {
        console.log(`[盲测模拟 s${i}] 异常中断: ${e.message}`);
        report.blind.sessions.push({ session: i, note: '启发式模拟非真人', runs: [],
          voluntaryRestarts: 0, endedBy: 'crash: ' + e.message.slice(0, 120) });
      }
    }
  }
} finally {
  await browser.close().catch(() => {});
  if (server) server.close();
}
const pass = checklist.filter((c) => c.status === 'pass').length;
const fail = checklist.filter((c) => c.status === 'fail').length;
const skip = checklist.filter((c) => c.status === 'skip').length;
const uncovered = checklist.filter((c) => c.status === 'uncovered');
report.summary = { pass, fail, skip, uncovered: uncovered.map((c) => c.id),
  passRate: pass + fail ? +(pass / (pass + fail) * 100).toFixed(1) : null,
  consoleErrorCount: consoleErrors.length, failedRequestCount: failedRequests.length,
  // 本地沙箱够不到外部埋点域名时单独计数，不与游戏资源失败混报（线上验收仍按全失败口径看总数）
  failedExternalCount: failedRequests.filter((u) => !u.startsWith(BASE)).length,
  failedLocalCount: failedRequests.filter((u) => u.startsWith(BASE)).length };
fs.writeFileSync(`${OUT}report.json`, JSON.stringify(report, null, 2));
const md = ['# qa-v5 验收报告', '',
  `- 时间: ${report.when}  目标: ${BASE}  buildHash: ${buildHash}  seed: ${SEED}`,
  `- 按钮/路径清单: pass ${pass} / fail ${fail} / skip ${skip} / uncovered ${uncovered.length}，通过率 ${report.summary.passRate}%（uncovered>0 时总分标未验证）`,
  `- 控制台报错 ${consoleErrors.length}，失败请求 ${failedRequests.length}`, '',
  '## 清单逐项', '',
  ...checklist.map((c) => `- [${c.status}] ${c.id} ${c.label}${c.detail ? ' — ' + c.detail : ''}`), '',
  '## 盲测行为证据（启发式模拟，非真人）', '',
  ...(report.blind ? report.blind.sessions.flatMap((s) => [
    `- 会话${s.session}: 自愿重开 ${s.voluntaryRestarts} 次，结束原因 ${s.endedBy}`,
    ...s.runs.map((r) => `  - 局: ${r.outcome} 时长 ${r.durationGameSec} 游戏秒（墙钟 ${r.wallSec}s，流速 ${r.timeScale}）击杀 ${r.kills} 等级 ${r.level} 选卡 ${r.cardPicks} 冲刺 ${r.dashes}`
      + (r.samples.length ? `；分钟采样 ${r.samples.map((x) => `${x.minute}min:k${x.kills}/怪${x.enemiesTotal}`).join(' ')}` : '')),
  ]) : ['- 未跑（--skip-blind）']),
].join('\n');
fs.writeFileSync(`${OUT}report.md`, md);
console.log('SUMMARY', JSON.stringify(report.summary));
console.log('REPORT', `${OUT}report.md`);
process.exit(fail > 0 ? 1 : 0);
