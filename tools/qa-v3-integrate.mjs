// V3 整合验收：Playwright 真人路径中文一遍 + 英文模式一遍。
// 用法：静态服务指向 dist 后 SG_URL=http://127.0.0.1:4173 node tools/qa-v3-integrate.mjs
import { chromium } from '/home/hatch/workspace/tmp-geoseen-share/node_modules/playwright/index.mjs';
import fs from 'node:fs';

const BASE = process.env.SG_URL || 'http://127.0.0.1:4173';
const SHOTS = new URL('../shots/v3-integrate/', import.meta.url).pathname;
fs.mkdirSync(SHOTS, { recursive: true });
const errors = [];
const log = (...a) => console.log(...a);

async function newPage(browser, locale, initProfile) {
  const ctx = await browser.newContext({
    viewport: { width: 900, height: 600 },
    locale,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  if (initProfile) {
    await ctx.addInitScript((p) => {
      localStorage.setItem('stardust-guardian:profile-v2', JSON.stringify(p));
    }, initProfile);
  }
  await ctx.addInitScript(() => {
    // 无头 Chrome 的 navigator.share 会挂起；禁用后走剪贴板真分享兜底
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${locale}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${locale}] pageerror: ${e.message}`));
  return { ctx, page };
}
const visible = (page, sel) => page.evaluate((s) => {
  const n = document.querySelector(s);
  return !!n && getComputedStyle(n).display !== 'none' && n.classList.contains('on') !== false
    && n.getBoundingClientRect().width > 0;
}, sel);
async function waitFor(page, fn, timeout = 20000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn)) return true;
    await page.waitForTimeout(250);
  }
  log('WAIT TIMEOUT', label);
  return false;
}
// 有升级卡就点第一张，直到条件满足
async function pumpCards(page, condFn, timeout = 30000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(condFn)) return true;
    const card = page.locator('#levelup-overlay.on .card').first();
    if (await card.count()) { await card.click().catch(() => {}); }
    await page.waitForTimeout(350);
  }
  log('PUMP TIMEOUT', label);
  return false;
}


async function forceDeath(page) {
  await page.evaluate(() => {
    const sim = window.__sim;
    sim.state.player.hp = 1; sim.state.player.invulnUntil = 0; sim.state.player.shield = false;
    window.__killTimer = setInterval(() => {
      const e = sim.state.enemies.find((x) => x.kind !== 'boss') || sim.state.enemies[0];
      if (e) { sim.state.player.pos.x = e.pos.x; sim.state.player.pos.y = e.pos.y; }
      sim.state.player.hp = Math.min(sim.state.player.hp, 1);
      sim.state.player.invulnUntil = 0; sim.state.player.shield = false;
      if (sim.state.phase === 'dying' || sim.state.phase === 'dead') clearInterval(window.__killTimer);
    }, 150);
  });
}

const browser = await chromium.launch({ executablePath: process.env.SG_CHROME || '/home/hatch/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome' });

// ---------- 中文真人路径 ----------
{
  const { ctx, page } = await newPage(browser, 'zh-CN', { fxQuality: 'low' });
  await page.goto(`${BASE}/?debug=1&renderer=canvas&seed=424242`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}zh-01-title.png` });
  log('zh title:', await page.textContent('#game-title'), '| start:', await page.textContent('#start-btn'));
  await page.click('#start-btn');
  const storyOn = await waitFor(page,
    () => document.getElementById('story-banner').classList.contains('show'), 30000, 'zh story');
  log('zh story banner shown:', storyOn, await page.textContent('#story-title'));
  await page.screenshot({ path: `${SHOTS}zh-02-story-banner.png` });
  // 移动：按住 D+W 走位 2.5 秒
  const pos0 = await page.evaluate(() => ({ ...window.__sim.state.player.pos }));
  await page.keyboard.down('KeyD'); await page.keyboard.down('KeyW');
  await waitFor(page, () => Math.hypot(window.__sim.state.player.pos.x, window.__sim.state.player.pos.y) > 90, 30000, 'zh move');
  await page.keyboard.up('KeyD'); await page.keyboard.up('KeyW');
  const pos1 = await page.evaluate(() => ({ ...window.__sim.state.player.pos }));
  log('zh moved:', pos0, '->', pos1, 'kills:', await page.evaluate(() => window.__sim.state.kills));
  await page.screenshot({ path: `${SHOTS}zh-03-combat.png` });
  // 跳到商人抉择时点（真实面板点击）
  await page.evaluate(() => { window.__sim.state.time = 215; });
  const choiceOk = await pumpCards(page,
    () => document.getElementById('choice-overlay').classList.contains('on'), 30000, 'npc choice');
  log('zh npc choice panel:', choiceOk, await page.textContent('#choice-title'));
  await page.screenshot({ path: `${SHOTS}zh-04-npc-choice.png` });
  if (choiceOk) {
    await page.locator('#choice-options .choice-opt').first().click();
    await page.waitForTimeout(600);
    log('zh after choice phase:', await page.evaluate(() => window.__sim.state.phase),
      'toast:', await page.textContent('#toast'));
    await page.screenshot({ path: `${SHOTS}zh-05-choice-resolved.png` });
  }
  // 死亡 -> 分享复活
  await forceDeath(page);
  const reviveOk = await pumpCards(page,
    () => document.getElementById('revive-overlay').classList.contains('on'), 45000, 'revive offer');
  log('zh revive offer:', reviveOk, await page.textContent('#revive-title'));
  if (reviveOk) {
    // 5 秒倒计时：先点分享复活，截图放复活后（offer 截图见 en 段同款面板）
    await page.click('#revive-btn', { timeout: 8000, force: true });
    await page.waitForTimeout(1800);
    log('zh after share-revive phase/hp:', await page.evaluate(() => [window.__sim.state.phase, Math.round(window.__sim.state.player.hp)]));
    await page.screenshot({ path: `${SHOTS}zh-07-revived.png` });
  }
  // 再死一次 -> 结算（死因/下一解锁）
  await forceDeath(page);
  const settleOk = await pumpCards(page,
    () => document.getElementById('death-overlay').classList.contains('on'), 60000, 'settlement');
  log('zh settlement:', settleOk, await page.textContent('#death-head'),
    '|', await page.textContent('#death-cause'), '|', await page.textContent('#next-unlock-gap'));
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS}zh-08-settlement.png` });
  await ctx.close();
}

// ---------- 英文模式 ----------
{
  // pioneer 开局三选一验英文升级卡；lang 不写死，靠 en-US locale 自动英文
  const { ctx, page } = await newPage(browser, 'en-US', { shop: { pioneer: 1 }, stardust: 500, fxQuality: 'low' });
  await page.goto(`${BASE}/?debug=1&renderer=canvas&seed=777`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}en-01-title.png` });
  const titleText = await page.evaluate(() => document.body.innerText);
  log('en title:', await page.textContent('#game-title'), '| start:', await page.textContent('#start-btn'),
    '| chinese in title screen:', (titleText.match(/[\u4e00-\u9fff]+/g) || []).join(',') || 'none');
  await page.click('#start-btn');
  const cardOk = await waitFor(page,
    () => document.getElementById('levelup-overlay').classList.contains('on'), 15000, 'en upgrade card');
  log('en upgrade card:', cardOk, await page.textContent('#levelup-head'),
    '| cards:', await page.evaluate(() => [...document.querySelectorAll('#cards .card')].map((c) => c.innerText.replace(/\n/g, ' / '))));
  await page.screenshot({ path: `${SHOTS}en-02-upgrade-card.png` });
  const cardText = await page.evaluate(() => document.getElementById('levelup-overlay').innerText);
  log('en chinese in upgrade:', (cardText.match(/[\u4e00-\u9fff]+/g) || []).join(',') || 'none');
  if (cardOk) await page.locator('#cards .card').first().click();
  await waitFor(page, () => document.getElementById('story-banner').classList.contains('show'), 30000, 'en story');
  log('en story:', await page.textContent('#story-title'), '|', await page.textContent('#story-text'));
  await page.screenshot({ path: `${SHOTS}en-03-story.png` });
  // 语言切换按钮：切中文再切回英文，存档记住
  await forceDeath(page);
  const reviveOk = await pumpCards(page,
    () => document.getElementById('revive-overlay').classList.contains('on'), 60000, 'en revive');
  log('en revive offer:', reviveOk, await page.textContent('#revive-title'), '|', await page.textContent('#revive-btn'));
  if (reviveOk) await page.click('#revive-skip-btn', { timeout: 8000, force: true });
  const settleOk = await waitFor(page,
    () => document.getElementById('death-overlay').classList.contains('on'), 20000, 'en settlement');
  await page.waitForTimeout(800);
  log('en settlement:', settleOk, await page.textContent('#death-head'),
    '|', await page.textContent('#death-cause'), '|', await page.textContent('#next-unlock-gap'));
  const settleText = await page.evaluate(() => document.getElementById('death-overlay').innerText);
  log('en chinese in settlement:', (settleText.match(/[\u4e00-\u9fff]+/g) || []).join(',') || 'none');
  await page.screenshot({ path: `${SHOTS}en-04-settlement.png` });
  await ctx.close();
}

// ---------- 语言切换存档 ----------
{
  const { ctx, page } = await newPage(browser, 'en-US');
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1800);
  log('lang before:', await page.textContent('#start-btn'));
  await page.click('#lang-btn');
  await page.waitForTimeout(400);
  log('lang after toggle:', await page.textContent('#start-btn'), await page.textContent('#game-title'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1800);
  log('lang after reload (saved):', await page.textContent('#start-btn'));
  await page.screenshot({ path: `${SHOTS}lang-toggle-saved.png` });
  await ctx.close();
}

await browser.close();
log('CONSOLE ERRORS:', errors.length);
for (const e of errors) log(' ERR', e);
