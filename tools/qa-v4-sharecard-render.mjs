// V4 分享卡绘制验收（构造结算数据）：esbuild 打包 sharecard.ts，在浏览器里
// 以真实素材/字体渲染中英两档卡面，导出 PNG 存 shots/。真打路径 fps 过低走不完死亡动画，
// 故用同代码构造数据验收；下载按钮接线由 build + 代码核对覆盖。
import { chromium } from '/home/hatch/workspace/tmp-geoseen-share/node_modules/playwright/index.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
fs.writeFileSync(`${ROOT}shots/.sharecard-entry.ts`,
  `export * from '../src/ui/sharecard';\nexport { setLang } from '../src/ui/i18n';\n`);
execFileSync(`${ROOT}node_modules/.bin/esbuild`, [
  `${ROOT}shots/.sharecard-entry.ts`, '--bundle', '--format=iife', '--global-name=ShareCard',
  `--outfile=${ROOT}shots/.sharecard-bundle.js`,
], { stdio: 'inherit' });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  const file = p === '/' ? null
    : p.startsWith('/assets/') || p.startsWith('/fonts/') ? path.join(ROOT, 'public', p)
    : path.join(ROOT, p);
  if (!file) {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><meta charset=utf-8><style>
      @font-face{font-family:"Noto Sans SC";src:url("fonts/noto-sans-sc-bold.woff2") format("woff2");font-weight:700 900}
      @font-face{font-family:"HuangYou";src:url("fonts/huangyou.woff2") format("woff2")}
      body{background:#111}</style><script src="shots/.sharecard-bundle.js"></script>`);
    return;
  }
  fs.readFile(file, (e, d) => {
    if (e) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(d);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const errors = [];
const browser = await chromium.launch({
  executablePath: '/home/hatch/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome',
  args: ['--disable-dev-shm-usage', '--mute-audio'],
});

async function render(lang, data, out) {
  const ctx = await browser.newContext({ locale: lang === 'zh' ? 'zh-CN' : 'en-US' });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${lang}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${lang}] pageerror: ${e.message}`));
  await page.goto(`${BASE}/?lang=${lang}`, { waitUntil: 'networkidle' });
  const dataUrl = await page.evaluate(async (d) => {
    window.ShareCard.setLang(d.__lang); const c = await window.ShareCard.renderShareCard(d, 'https://keithwy1030.github.io/stardust-guardian/');
    return c.toDataURL('image/png');
  }, { ...data, __lang: lang });
  fs.writeFileSync(`${ROOT}shots/${out}`, Buffer.from(dataUrl.split(',')[1], 'base64'));
  console.log(lang, '->', out);
  await ctx.close();
}

await render('zh', {
  victory: false, timeText: '07:52', kills: 1286, level: 27,
  buildText: '星尘炮 Lv.5 / 连锁闪电 Lv.4 / 轨道星刃 Lv.3 / 磁吸核心 / 暴击棱镜 / 疾风步',
  difficultyName: '标准', characterName: '守卫', characterSprite: 'player-guardian',
}, 'v4-sharecard.png');
await render('en', {
  victory: true, timeText: '08:00', kills: 742, level: 21,
  buildText: 'Comet Cannon Lv.5 / Chain Lightning Lv.4 / Gravity Well Lv.3 / Crit Prism',
  difficultyName: 'Surge', characterName: 'Comet Hunter', characterSprite: 'player-hunter',
}, 'v4-sharecard-en.png');
await browser.close();
server.close();
console.log('console errors:', errors.length, JSON.stringify(errors.slice(0, 5)));
