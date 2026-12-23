// V3 QA 验收（独立）：中文真人路径 + 分享复活 mock 成功/取消 + 英文路径。截图 shots/v3-qa/
import { chromium } from '/home/hatch/workspace/tmp-geoseen-share/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const ROOT = new URL('../dist/', import.meta.url).pathname;
const SHOTS = new URL('../shots/v3-qa/', import.meta.url).pathname;
fs.mkdirSync(SHOTS, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    res.end(d);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
console.log('BASE', BASE);
const errors = [];
const R = {};
const log = (...a) => console.log(...a);

async function newPage(browser, locale, profile) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 500 }, locale, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript((p) => {
    if (p) localStorage.setItem('stardust-guardian:profile-v2', JSON.stringify(p));
    window.__shareMode = 'ok'; window.__shareCalls = 0;
    const share = async () => {
      window.__shareCalls++;
      if (window.__shareMode === 'cancel') throw new DOMException('cancelled', 'AbortError');
    };
    try { Object.defineProperty(navigator, 'share', { value: share, configurable: true }); }
    catch { navigator.share = share; }
    window.__storySeen = null;
    setInterval(() => {
      const b = document.getElementById('story-banner');
      if (b && b.classList.contains('show')) {
        window.__storySeen = { title: document.getElementById('story-title')?.textContent,
          text: document.getElementById('story-text')?.textContent };
      }
    }, 80);
  }, profile || null);
  const page = await ctx.newPage(); page.setDefaultTimeout(90000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${locale}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${locale}] pageerror: ${e.message}`));
  return { ctx, page };
}
async function waitFor(page, fn, timeout = 30000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn).catch(() => false)) return true;
    await page.waitForTimeout(250);
  }
  log('WAIT TIMEOUT', label); return false;
}
async function pumpCards(page, condFn, timeout = 45000, label = '', onTick = null) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(condFn).catch(() => false)) return true;
    if (onTick) await onTick().catch(() => {});
    const card = page.locator('#levelup-overlay.on .card').first();
    if (await card.count()) await card.click().catch(() => {});
    await page.waitForTimeout(300);
  }
  log('PUMP TIMEOUT', label); return false;
}
async function realClick(page, sel) {
  let box = null;
  for (let i = 0; i < 40 && !box; i++) {
    box = await page.evaluate((q) => {
    const n = document.querySelector(q); if (!n) return null;
    const r = n.getBoundingClientRect();
    return r.width ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    }, sel);
    if (!box) await page.waitForTimeout(500);
  }
  if (!box || !box.width) throw new Error('no box '+sel);
  await page.mouse.click(box.x + box.width/2, box.y + box.height/2);
}
const killPlayer = (page) => page.evaluate(() => {
  const s = window.__sim.state;
  s.player.hp = 1; s.player.invulnUntil = 0; s.player.shield = false;
  // 把最近敌人拉到身边保证命中（加速，不改判定逻辑）
  for (const e of s.enemies) { e.pos.x = s.player.pos.x + 8; e.pos.y = s.player.pos.y; }
});

const browser = await chromium.launch({ executablePath: '/home/hatch/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome', args: ['--disable-dev-shm-usage','--mute-audio'] });

// ---------- 中文 ----------
{
  const { ctx, page } = await newPage(browser, 'zh-CN');
  await page.goto(`${BASE}/?debug=1&seed=424242`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}zh-01-title.png` });
  R.zhTitle = await page.textContent('#game-title');
  R.zhStart = await page.textContent('#start-btn');
  log('zh title/start:', R.zhTitle, '/', R.zhStart);
  await realClick(page, '#start-btn');
  if (process.env.SG_SKIP_ZH_EARLY) { await page.waitForTimeout(3000); }
  else {
  R.zhStory = await waitFor(page, () => !!window.__storySeen, 180000, 'zh story');
  log('zh story:', R.zhStory, JSON.stringify(await page.evaluate(() => window.__storySeen)),
    'phase:', await page.evaluate(() => window.__sim?.state.phase));
  await page.screenshot({ path: `${SHOTS}zh-02-story.png` });
  // 真键盘移动 + 动画帧变化
  const pos0 = await page.evaluate(() => ({ ...window.__sim.state.player.pos }));
  await page.keyboard.down('KeyD');
  const frames = new Set(); let anim = null; let maxParticles = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 150000) {
    const d = await page.evaluate(() => window.__animDebug || null);
    if (d) { frames.add(d.playerFrame); anim = d; maxParticles = Math.max(maxParticles, d.particles); }
    const card = page.locator('#levelup-overlay.on .card').first();
    if (await card.count()) await card.click().catch(() => {});
    const st = await page.evaluate(() => ({k: window.__sim.state.kills, t: window.__sim.state.time, d: Math.hypot(window.__sim.state.player.pos.x, window.__sim.state.player.pos.y)}));
    if (st.k > 0 && maxParticles > 10 && frames.size >= 3 && st.d > 100) break;
    await page.waitForTimeout(200);
  }
  await page.screenshot({ path: `${SHOTS}zh-03-move-combat.png` });
  await page.keyboard.up('KeyD');
  const pos1 = await page.evaluate(() => ({ ...window.__sim.state.player.pos }));
  R.zhMoveDist = Math.round(Math.hypot(pos1.x - pos0.x, pos1.y - pos0.y));
  R.zhAnim = anim ? `${anim.playerAnim} playing=${anim.playerPlaying} frames=${[...frames].join(',')}` : 'none';
  R.zhKills = await page.evaluate(() => window.__sim.state.kills);
  R.zhParticles = maxParticles;
  log('zh move dist:', R.zhMoveDist, 'anim:', R.zhAnim, 'kills:', R.zhKills, 'maxParticles:', maxParticles);
  // NPC 抉择（跳时点触发真实面板）
  await page.evaluate(() => { window.__sim.state.time = 215; });
  R.zhChoice = await pumpCards(page, () => document.getElementById('choice-overlay').classList.contains('on'), 30000, 'npc');
  log('zh npc choice:', R.zhChoice, await page.textContent('#choice-title'));
  await page.screenshot({ path: `${SHOTS}zh-04-npc-choice.png` });
  if (R.zhChoice) {
    await page.locator('#choice-options .choice-opt').first().click();
    await page.waitForTimeout(600);
    R.zhChoicePhase = await page.evaluate(() => window.__sim.state.phase);
    log('zh after choice phase:', R.zhChoicePhase, 'toast:', await page.textContent('#toast'));
    await page.screenshot({ path: `${SHOTS}zh-05-choice-resolved.png` });
  }
  // 死亡 -> 分享取消不复活 -> 分享成功复活
  }
  await page.evaluate(() => { window.__shareMode = 'cancel'; window.__reviveClicked = false; });
  await killPlayer(page);
  // 复活倒计时只有5秒墙钟，慢环境下在页内一见弹窗立刻点（真DOM click），防超时自动结算
  R.zhReviveOffer = await pumpCards(page, () => window.__reviveClicked, 150000, 'revive offer', async () => {
    await page.evaluate(() => {
      const s = window.__sim.state;
      if (document.getElementById('revive-overlay').classList.contains('on') && !window.__reviveClicked) {
        window.__reviveClicked = true;
        window.__reviveBtnText = document.getElementById('revive-btn').textContent;
        window.__reviveTitle = document.getElementById('revive-title').textContent;
        document.getElementById('revive-btn').click();
      } else if (s.phase === 'playing') {
        s.player.hp = 1; s.player.invulnUntil = 0; s.player.shield = false;
        for (const e of s.enemies) { e.pos.x = s.player.pos.x + 8; e.pos.y = s.player.pos.y; }
      }
    });
  });
  log('zh revive offer:', R.zhReviveOffer, await page.evaluate(() => window.__reviveTitle), '| btn:', await page.evaluate(() => window.__reviveBtnText));
  if (R.zhReviveOffer) {
    await page.waitForTimeout(1200);
    R.shareCancel = await page.evaluate(() => ({
      phase: window.__sim.state.phase, hp: Math.round(window.__sim.state.player.hp),
      overlayOn: document.getElementById('revive-overlay').classList.contains('on'),
      status: document.getElementById('revive-share-status')?.textContent, calls: window.__shareCalls,
    }));
    log('zh share CANCEL result:', JSON.stringify(R.shareCancel));
    await page.screenshot({ path: `${SHOTS}zh-07-share-cancelled.png` });
    await page.evaluate(() => { window.__shareMode = 'ok'; });
    await realClick(page, '#revive-btn');
    await page.waitForTimeout(1500);
    R.shareOk = await page.evaluate(() => ({
      phase: window.__sim.state.phase, hp: Math.round(window.__sim.state.player.hp),
      overlayOn: document.getElementById('revive-overlay').classList.contains('on'), calls: window.__shareCalls,
    }));
    log('zh share OK result:', JSON.stringify(R.shareOk));
    await page.screenshot({ path: `${SHOTS}zh-08-revived.png` });
  }
  // 再死 -> 结算
  await killPlayer(page);
  R.zhSettle = await pumpCards(page, () => document.getElementById('death-overlay').classList.contains('on'), 150000, 'zh settle', () => killPlayer(page));
  await page.waitForTimeout(800);
  log('zh settlement:', R.zhSettle, await page.textContent('#death-head'), '|', await page.textContent('#death-cause'));
  await page.screenshot({ path: `${SHOTS}zh-09-settlement.png` });
  await ctx.close();
}

// ---------- 英文 ----------
{
  const { ctx, page } = await newPage(browser, 'en-US', { shop: { pioneer: 1 }, stardust: 500 });
  await page.goto(`${BASE}/?debug=1&seed=777`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}en-01-title.png` });
  R.enTitle = await page.textContent('#game-title');
  R.enStart = await page.textContent('#start-btn');
  const titleZh = await page.evaluate(() => (document.getElementById('start-overlay').innerText.match(/[\u4e00-\u9fff]+/g) || []).join(','));
  log('en title/start:', R.enTitle, '/', R.enStart, '| chinese in title overlay:', titleZh || 'none');
  R.enTitleZh = titleZh;
  await realClick(page, '#start-btn');
  R.enCard = await waitFor(page, () => document.getElementById('levelup-overlay').classList.contains('on'), 15000, 'en card');
  const cardText = await page.evaluate(() => document.getElementById('levelup-overlay').innerText.replace(/\n+/g, ' / '));
  R.enCardZh = (cardText.match(/[\u4e00-\u9fff]+/g) || []).join(',');
  log('en upgrade card:', R.enCard, cardText.slice(0, 300), '| chinese:', R.enCardZh || 'none');
  await page.screenshot({ path: `${SHOTS}en-02-upgrade-card.png` });
  if (R.enCard) await page.locator('#levelup-overlay.on .card').first().click();
  await page.waitForTimeout(1000);
  await killPlayer(page);
  const reviveOk = await pumpCards(page, () => document.getElementById('revive-overlay').classList.contains('on'), 150000, 'en revive', () => killPlayer(page));
  log('en revive offer:', reviveOk, await page.textContent('#revive-title'), '|', await page.textContent('#revive-btn'));
  if (reviveOk) await realClick(page, '#revive-skip-btn');
  R.enSettle = await waitFor(page, () => document.getElementById('death-overlay').classList.contains('on'), 20000, 'en settle');
  await page.waitForTimeout(800);
  const settleText = await page.evaluate(() => document.getElementById('death-overlay').innerText.replace(/\n+/g, ' / '));
  R.enSettleZh = (settleText.match(/[\u4e00-\u9fff]+/g) || []).join(',');
  log('en settlement:', R.enSettle, settleText.slice(0, 400), '| chinese:', R.enSettleZh || 'none');
  await page.screenshot({ path: `${SHOTS}en-03-settlement.png` });
  await ctx.close();
}

await browser.close();
server.close();
log('RESULT_JSON', JSON.stringify(R));
log('CONSOLE_ERRORS', errors.length);
for (const e of errors) log(' ERR', e);
