// CrazyGames 单文件强制默认英文实测：无参数应英文，?lang=zh 应中文，0 pageerror。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const pw = await import('/home/hatch/workspace/tmp-geoseen-share/node_modules/playwright/index.mjs');
function findChrome() {
  const base = path.join(os.homedir(), '.cache/ms-playwright');
  const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const d of dirs) {
    const p = path.join(base, d, 'chrome-linux64/chrome');
    if (fs.existsSync(p)) return p;
  }
}
const browser = await pw.chromium.launch({ executablePath: findChrome(),
  args: ['--disable-dev-shm-usage', '--mute-audio', '--enable-unsafe-swiftshader'] });
const file = 'file:///home/hatch/workspace/research/ai-game-factory/stardust-guardian/crazygames-single/index.html';
for (const suffix of ['', '?lang=zh']) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 500 }, locale: 'zh-CN' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  await page.goto(file + suffix, { waitUntil: 'load' }).catch((e) => errors.push('goto:' + e.message.slice(0, 120)));
  await page.waitForTimeout(8000);
  const info = await page.evaluate(() => ({
    url: location.href,
    startBtn: document.getElementById('start-btn')?.textContent?.trim().slice(0, 40),
    bodyHasStardust: document.body.innerText.includes('STARDUST'),
    bodyHasZh: document.body.innerText.includes('星尘守卫'),
  })).catch((e) => ({ evalError: e.message.slice(0, 120) }));
  console.log(JSON.stringify({ suffix: suffix || '(none)', ...info, pageErrors: errors }));
  await ctx.close();
}
await browser.close();
