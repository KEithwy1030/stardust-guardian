// probe-timescale: 测无头环境各渲染配置的游戏时间流速（游戏秒/墙钟秒），给 qa-v5 选配置。
// 用法: node tools/probe-timescale.mjs   （对本地 dist，每变体战斗 20 墙钟秒）
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';

const ROOT = new URL('../dist/', import.meta.url).pathname;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  fs.readFile(path.join(ROOT, p), (e, d) => {
    if (e) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(d);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

async function loadPlaywright() {
  const candidates = [process.env.PW_PATH, 'playwright',
    '/home/hatch/workspace/tmp-geoseen-share/node_modules/playwright/index.mjs'].filter(Boolean);
  for (const c of candidates) { try { return await import(c); } catch { /* next */ } }
  throw new Error('playwright not found');
}
function findChrome() {
  const base = path.join(os.homedir(), '.cache/ms-playwright');
  const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const d of dirs) {
    const p = path.join(base, d, 'chrome-linux64/chrome');
    if (fs.existsSync(p)) return p;
  }
}
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ executablePath: findChrome(),
  args: ['--disable-dev-shm-usage', '--mute-audio', '--enable-unsafe-swiftshader'] });

const variants = [
  ['canvas 800x500 dsf0.35', { width: 800, height: 500 }, '&renderer=canvas', 0.35],
  ['canvas 800x500 dsf0.5 repeat', { width: 800, height: 500 }, '&renderer=canvas', 0.5],
];
for (const [name, viewport, extra, dsf] of variants) {
  const ctx = await browser.newContext({ viewport, locale: 'zh-CN', deviceScaleFactor: dsf });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  const t0 = Date.now();
  await page.goto(`${BASE}/?debug=1&seed=424242${extra}`, { waitUntil: 'load' }).catch(() => {});
  await page.waitForFunction(() => !!document.querySelector('#start-overlay.on #start-btn'), null, { timeout: 60000 }).catch(() => {});
  const loadMs = Date.now() - t0;
  const box = await page.evaluate(() => { const r = document.getElementById('start-btn').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.click(box.x, box.y);
  await page.waitForFunction(() => window.__sim?.state.phase === 'playing'
    || document.getElementById('levelup-overlay').classList.contains('on'), null, { timeout: 30000 }).catch(() => {});
  if (await page.evaluate(() => document.getElementById('levelup-overlay').classList.contains('on'))) {
    const c = await page.evaluate(() => { const r = document.querySelector('#cards .card').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await page.mouse.click(c.x, c.y);
  }
  await page.keyboard.down('KeyD');
  const a = await page.evaluate(() => window.__sim?.state.time ?? null);
  const w0 = Date.now();
  await page.waitForTimeout(20000);
  const b = await page.evaluate(() => { const s = window.__sim?.state;
    return s ? { t: s.time, kills: s.kills, enemies: s.enemies.length, phase: s.phase } : null; });
  await page.keyboard.up('KeyD');
  const wall = (Date.now() - w0) / 1000;
  console.log(`${name}: loadMs=${loadMs} 游戏秒 ${a?.toFixed(1)}->${b?.t.toFixed(1)} 流速=${a !== null && b ? ((b.t - a) / wall).toFixed(3) : '?'} kills=${b?.kills} enemies=${b?.enemies} phase=${b?.phase}`);
  await ctx.close();
}
await browser.close();
server.close();
