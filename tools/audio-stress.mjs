// 音频压力测试：OfflineAudioContext 离线渲染最坏场景，测峰值 dB / 削波样本 / 并发发声数。
// 场景：Boss BGM 全层（intensity=1）+ 每帧 60fps 满屏击杀/命中/开火/宝石，
// 每秒升级/进化/冲击波/开箱/真空等大音效叠加。虚拟时钟驱动调度与限频，种子随机可复现。
// 用法：node tools/audio-stress.mjs [--seconds 8]   目标：peak ≤ -1.0 dB，clip(≥0.999)=0
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECONDS = Number(process.argv[process.argv.indexOf('--seconds') + 1]) || 8;

let chromium;
try { ({ chromium } = await import('playwright')); }
catch { ({ chromium } = await import('/home/hatch/workspace/tmp-geoseen-share/node_modules/playwright/index.mjs')); }

const bundlePath = path.join(os.tmpdir(), 'sg-audio-bundle.js');
await build({
  entryPoints: [path.join(ROOT, 'src/ui/audio.ts')],
  bundle: true, format: 'iife', globalName: 'AudioBundle',
  outfile: bundlePath, logLevel: 'silent',
});

// 本机 playwright 包版本与已装浏览器可能差一版：自动挑缓存里最新的 headless shell
const cacheDir = path.join(os.homedir(), '.cache/ms-playwright');
let executablePath;
try {
  const shells = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium_headless_shell-')).sort();
  const last = shells[shells.length - 1];
  if (last) executablePath = path.join(cacheDir, last, 'chrome-headless-shell-linux64/chrome-headless-shell');
  if (executablePath && !fs.existsSync(executablePath)) executablePath = undefined;
} catch { /* 走 playwright 默认路径 */ }
const browser = await chromium.launch({ executablePath, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('PAGEERROR', e.message));
await page.goto('about:blank');
await page.addScriptTag({ path: bundlePath });

const r = await page.evaluate(async (SECONDS) => {
  // 种子随机：可复现
  let seed = 123456789;
  Math.random = () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const SR = 48000;
  let vt = 0; // 虚拟时钟（秒）
  performance.now = () => vt * 1000;
  window.setInterval = () => 1; window.clearInterval = () => {};
  class FakeAC extends OfflineAudioContext {
    constructor() { super(2, SR * SECONDS, SR); }
  }
  window.AudioContext = FakeAC;

  const eng = new window.AudioBundle.AudioEngine();
  eng.muted = false;
  eng.unlock();
  const ctx = eng.getOutputTap().ctx;
  Object.defineProperty(ctx, 'currentTime', { get: () => vt });

  // 记录每个声源的起止，统计真实并发（同时模拟旧代码 onended 递减 voices）
  const spans = [];
  for (const m of ['createOscillator', 'createBufferSource']) {
    const orig = ctx[m].bind(ctx);
    ctx[m] = () => {
      const n = orig(); const rec = { start: 1e9, stop: 0 };
      const os = n.start.bind(n), op = n.stop.bind(n);
      n.start = (t = 0, ...a) => { rec.start = t; spans.push(rec); return os(t, ...a); };
      n.stop = (t = 0) => { rec.stop = t; return op(t); };
      return n;
    };
  }
  const activeAt = (t) => spans.reduce((c, s) => c + (s.start <= t && t < s.stop ? 1 : 0), 0);

  eng.setIntensity(1);
  eng.setBossMode(true);
  let maxActive = 0;
  const frames = Math.floor((SECONDS - 1) * 60);
  for (let f = 0; f < frames; f++) {
    vt = 0.1 + f / 60;
    eng.voices = activeAt(vt); // 旧代码靠 onended 维护，离线调度期不触发，这里按真实并发回填
    eng.schedule();
    const ev = [];
    for (let i = 0; i < 3; i++) ev.push({ type: 'weaponFired', weapon: 'cannon' });
    for (let i = 0; i < 6; i++) ev.push({ type: 'hit', crit: i === 0 });
    ev.push({ type: 'kill', kind: f % 10 === 0 ? 'brute' : 'grunt' });
    if (f % 120 === 60) ev.push({ type: 'kill', kind: 'brute', elite: true });
    for (let i = 0; i < 4; i++) ev.push({ type: 'gemPickup' });
    if (f % 6 === 0) ev.push({ type: 'chain' });
    if (f % 9 === 0) ev.push({ type: 'nova' });
    if (f % 30 === 0) ev.push({ type: 'hurt' });
    if (f % 60 === 30) ev.push({ type: 'levelup' });
    if (f % 60 === 45) ev.push({ type: 'comboMilestone', combo: 50 });
    if (f % 90 === 20) ev.push({ type: 'comboShockwave', combo: 100 });
    if (f % 120 === 90) ev.push({ type: 'chestOpen' });
    if (f === 180) ev.push({ type: 'evolution' });
    if (f === 300) ev.push({ type: 'vacuumStart' });
    if (f % 150 === 75) ev.push({ type: 'bossPhase' });
    if (f === 240) { // 爆发瞬间：冲击波同帧清掉 6 只精英 + Boss 击杀 + 进化
      for (let i = 0; i < 6; i++) ev.push({ type: 'kill', kind: 'brute', elite: true });
      ev.push({ type: 'bossKill' }, { type: 'evolution' }, { type: 'levelup' });
    }
    eng.setCombo(120);
    eng.playEvents(ev);
    maxActive = Math.max(maxActive, activeAt(vt));
  }
  const buf = await ctx.startRendering();
  let peak = 0, sumSq = 0, clip = 0, over89 = 0, n = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
      if (a >= 0.999) clip++;
      if (a > 0.891) over89++;
      sumSq += d[i] * d[i]; n++;
    }
  }
  const rms = Math.sqrt(sumSq / n);
  return {
    peak, peakDb: 20 * Math.log10(peak), rmsDb: 20 * Math.log10(rms),
    clip, over89, maxActive, totalSources: spans.length,
  };
}, SECONDS);

await browser.close();
console.log(`seconds=${SECONDS} peak=${r.peak.toFixed(4)} peakDb=${r.peakDb.toFixed(2)} rmsDb=${r.rmsDb.toFixed(2)} clipSamples=${r.clip} over-1dB=${r.over89} maxConcurrentSources=${r.maxActive} totalSources=${r.totalSources}`);
console.log(r.peakDb <= -1.0 && r.clip === 0 ? 'PASS peak ≤ -1dB, no clipping' : 'FAIL peak > -1dB or clipping');
process.exit(r.peakDb <= -1.0 && r.clip === 0 ? 0 : 1);
