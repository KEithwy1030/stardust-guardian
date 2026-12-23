// 战绩分享卡（v4 重设计）：竖版 1080×1350 游戏风格卡面，Canvas 绘制导出 PNG。
// 星云底图 + 角色立绘（现有素材首帧）+ 稀有度分档边框/配色 + 大数字战绩。
// 图片/字体加载失败时降级为纯绘制版，绝不抛错影响发奖判定。
import { getLang } from './i18n';

export interface ShareCardData {
  victory: boolean;
  timeText: string;
  kills: number;
  level: number;
  buildText: string;
  difficultyName: string;
  characterName: string;
  /** 角色素材键（player-guardian 等），缺省守卫。 */
  characterSprite?: string;
}

type TierKey = 'common' | 'rare' | 'epic' | 'legendary';

interface Tier {
  key: TierKey;
  color: string;
  deep: string;
  badge: [string, string];
  headline: [string, string];
}

// 配色与 catalog.RARITY_COLOR 对齐：普通银 / 稀有蓝 / 史诗紫 / 传奇金。
const TIERS: Record<TierKey, Tier> = {
  common: {
    key: 'common', color: '#cfd6e4', deep: '#7d8aa5',
    badge: ['普通战绩', 'COMMON'], headline: ['星尘新兵', 'STARDUST ROOKIE'],
  },
  rare: {
    key: 'rare', color: '#4da3ff', deep: '#1d5fb8',
    badge: ['稀有战绩', 'RARE'], headline: ['锋芒初露', 'RISING STAR'],
  },
  epic: {
    key: 'epic', color: '#b45dff', deep: '#6d28b8',
    badge: ['史诗战绩', 'EPIC'], headline: ['孤星鏖战', 'LONE STAR, LONG WAR'],
  },
  legendary: {
    key: 'legendary', color: '#ffd75d', deep: '#b8860b',
    badge: ['传奇战绩', 'LEGENDARY'], headline: ['星尘传说', 'STARDUST LEGEND'],
  },
};

/** 按成绩分档：通关或击杀/存活/等级任一达线即升档。 */
export function shareCardTier(data: ShareCardData): Tier {
  const m = /^(\d+):(\d{2})$/.exec(data.timeText.trim());
  const sec = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  if (data.victory || data.kills >= 1200 || sec >= 480) return TIERS.legendary;
  if (data.kills >= 700 || sec >= 360 || data.level >= 25) return TIERS.epic;
  if (data.kills >= 350 || sec >= 240 || data.level >= 16) return TIERS.rare;
  return TIERS.common;
}

const W = 1080;
const H = 1350;
const DISPLAY = '"HuangYou","Noto Sans SC",sans-serif';
const BODY = '"Noto Sans SC",sans-serif';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = new URL(src, document.baseURI).href;
  });
}

/** 确定性伪随机星点：同一张卡每次导出长一样。 */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** 四角星闪光。 */
function sparkle(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number): void {
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x, y - r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.quadraticCurveTo(x, y, x, y + r);
  g.quadraticCurveTo(x, y, x - r, y);
  g.quadraticCurveTo(x, y, x, y - r);
  g.fill();
  g.restore();
}

function diamond(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  g.save();
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(x, y - r);
  g.lineTo(x + r * 0.7, y);
  g.lineTo(x, y + r);
  g.lineTo(x - r * 0.7, y);
  g.closePath();
  g.fill();
  g.restore();
}

/** 按最大宽度自动缩字号，防英文长文案溢出。 */
function fitFont(
  g: CanvasRenderingContext2D, text: string, weight: string, size: number, family: string, maxWidth: number,
): number {
  let s = size;
  g.font = `${weight} ${s}px ${family}`;
  while (g.measureText(text).width > maxWidth && s > 16) {
    s -= 2;
    g.font = `${weight} ${s}px ${family}`;
  }
  return s;
}

/** 按词换行：英文单词不断词；无空格的长串（中文）才逐字断。超行数末行加省略号。 */
function wrapText(g: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  // 切词：拉丁词（含 Lv.5 这类内部标点）为一个词，CJK 逐字，其余符号单独成词
  const tokens = text.match(/[A-Za-z0-9]+(?:[.'’\-][A-Za-z0-9]+)*|\s+|./gs) ?? [];
  const lines: string[] = [];
  let line = '';
  let truncated = false;
  const pushLine = () => { lines.push(line.trimEnd()); line = ''; };
  for (const tok of tokens) {
    if (lines.length === maxLines) { truncated = true; break; }
    if (/^\s+$/.test(tok)) {
      if (line && g.measureText(line + tok).width <= maxWidth) line += tok;
      continue;
    }
    if (g.measureText(line + tok).width <= maxWidth) { line += tok; continue; }
    if (line.trim()) {
      pushLine();
      if (lines.length === maxLines) { truncated = true; break; }
    }
    if (g.measureText(tok).width <= maxWidth) { line = tok; continue; }
    // 单个词仍超宽（无空格长串）：逐字断
    for (const ch of tok) {
      if (g.measureText(line + ch).width > maxWidth && line) {
        pushLine();
        if (lines.length === maxLines) { truncated = true; break; }
      }
      line += ch;
    }
    if (truncated) break;
  }
  if (!truncated && line.trim() && lines.length < maxLines) pushLine();
  else if (line.trim() && lines.length === maxLines) truncated = true;
  if (truncated && lines.length === maxLines) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && g.measureText(`${last}…`).width > maxWidth) {
      last = last.replace(/\s*\S+$/, ''); // 整词回退，不切词
      if (!last) { last = lines[maxLines - 1].slice(0, -1); break; }
    }
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}

export async function renderShareCard(data: ShareCardData, gameUrl: string): Promise<HTMLCanvasElement> {
  const zh = getLang() === 'zh';
  const tier = shareCardTier(data);
  const sprite = data.characterSprite || 'player-guardian';
  const [bg, hero] = await Promise.all([
    loadImage('assets/bg-nebula.png'),
    loadImage(`assets/${sprite}.png`),
  ]);
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load(`90px HuangYou`),
        document.fonts.load(`700 40px "Noto Sans SC"`),
      ]),
      new Promise((r) => setTimeout(r, 1200)),
    ]);
  } catch { /* 字体未就绪走系统字体 */ }

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const rand = rng(20261224);

  // ---- 背景：星云底图压暗 + 深蓝罩 + 星点 + 暗角 ----
  g.fillStyle = '#070d24';
  g.fillRect(0, 0, W, H);
  if (bg) {
    const scale = Math.max(W / bg.width, H / bg.height);
    const dw = bg.width * scale;
    const dh = bg.height * scale;
    g.globalAlpha = 0.85;
    g.drawImage(bg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    g.globalAlpha = 1;
  }
  const shade = g.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, 'rgba(5,10,32,0.55)');
  shade.addColorStop(0.45, 'rgba(5,10,32,0.18)');
  shade.addColorStop(1, 'rgba(4,8,26,0.82)');
  g.fillStyle = shade;
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 260; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = rand() * 1.9 + 0.4;
    g.fillStyle = `rgba(255,255,255,${0.25 + rand() * 0.7})`;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 14; i++) {
    sparkle(g, 70 + rand() * (W - 140), 70 + rand() * (H - 140), 7 + rand() * 11, '#cfe9ff', 0.35 + rand() * 0.5);
  }

  // ---- 稀有度边框：双层描边 + 四角折角 + 菱形饰 ----
  g.save();
  g.shadowColor = tier.color;
  g.shadowBlur = 26;
  g.strokeStyle = tier.color;
  g.lineWidth = 5;
  roundRect(g, 30, 30, W - 60, H - 60, 36);
  g.stroke();
  g.restore();
  g.strokeStyle = 'rgba(255,255,255,0.28)';
  g.lineWidth = 1.5;
  roundRect(g, 48, 48, W - 96, H - 96, 28);
  g.stroke();
  const corner = (x: number, y: number, sx: number, sy: number) => {
    g.strokeStyle = tier.color;
    g.lineWidth = 7;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x + sx * 64, y);
    g.lineTo(x, y);
    g.lineTo(x, y + sy * 64);
    g.stroke();
    diamond(g, x + sx * 6, y + sy * 6, 11, tier.color);
  };
  corner(30, 30, 1, 1);
  corner(W - 30, 30, -1, 1);
  corner(30, H - 30, 1, -1);
  corner(W - 30, H - 30, -1, -1);
  diamond(g, W / 2, 30, 13, tier.color);
  diamond(g, W / 2, H - 30, 13, tier.color);

  g.textAlign = 'center';
  g.textBaseline = 'middle';

  // ---- 游戏名 ----
  const title = zh ? '星尘守卫' : 'STARDUST GUARDIAN';
  fitFont(g, title, '400', zh ? 104 : 76, DISPLAY, W - 240);
  g.save();
  g.shadowColor = 'rgba(110,231,255,0.75)';
  g.shadowBlur = 30;
  const titleGrad = g.createLinearGradient(0, 80, 0, 180);
  titleGrad.addColorStop(0, '#ffffff');
  titleGrad.addColorStop(0.55, '#aee9ff');
  titleGrad.addColorStop(1, '#4db8e8');
  g.fillStyle = titleGrad;
  g.fillText(title, W / 2, 132);
  g.restore();
  g.fillStyle = 'rgba(190,216,245,0.85)';
  g.font = `700 27px ${BODY}`;
  g.fillText(zh ? 'S T A R D U S T   G U A R D I A N' : 'R E S U L T   C A R D', W / 2, 200);

  // ---- 稀有度徽章 ----
  const badge = `★ ${zh ? tier.badge[0] : tier.badge[1]} ★`;
  g.font = `900 34px ${BODY}`;
  const bw = g.measureText(badge).width + 64;
  const bx = (W - bw) / 2;
  const by = 232;
  g.save();
  g.shadowColor = tier.color;
  g.shadowBlur = 18;
  const badgeGrad = g.createLinearGradient(bx, by, bx + bw, by);
  badgeGrad.addColorStop(0, tier.deep);
  badgeGrad.addColorStop(0.5, tier.color);
  badgeGrad.addColorStop(1, tier.deep);
  g.fillStyle = badgeGrad;
  roundRect(g, bx, by, bw, 56, 28);
  g.fill();
  g.restore();
  g.fillStyle = tier.key === 'legendary' || tier.key === 'common' ? '#241a02' : '#ffffff';
  g.fillText(badge, W / 2, by + 30);

  // ---- 头条：通关 / 分档称号 ----
  const headline = data.victory
    ? (zh ? '★ 星尘未熄 ★' : '★ THE STARDUST ENDURES ★')
    : (zh ? tier.headline[0] : tier.headline[1]);
  fitFont(g, headline, '400', zh ? 66 : 54, DISPLAY, W - 220);
  g.save();
  g.shadowColor = tier.color;
  g.shadowBlur = 22;
  g.fillStyle = data.victory ? '#ffd75d' : '#f4faff';
  g.fillText(headline, W / 2, 348);
  g.restore();

  // ---- 角色立绘：光晕 + 法阵环 + 地面影 ----
  const cx = W / 2;
  const cy = 618;
  const glow = g.createRadialGradient(cx, cy, 30, cx, cy, 330);
  glow.addColorStop(0, `${tier.color}55`);
  glow.addColorStop(0.6, `${tier.color}1f`);
  glow.addColorStop(1, `${tier.color}00`);
  g.fillStyle = glow;
  g.beginPath();
  g.arc(cx, cy, 330, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.strokeStyle = `${tier.color}99`;
  g.lineWidth = 3;
  g.setLineDash([26, 16]);
  g.beginPath();
  g.arc(cx, cy, 252, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = 'rgba(255,255,255,0.22)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(cx, cy, 272, 0, Math.PI * 2);
  g.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    diamond(g, cx + Math.cos(a) * 252, cy + Math.sin(a) * 252, 8, tier.color);
  }
  g.restore();
  g.save();
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.beginPath();
  g.ellipse(cx, cy + 238, 180, 30, 0, 0, Math.PI * 2);
  g.fill();
  g.restore();
  if (hero) {
    // 素材是 4 帧横条（每帧 256×256），取首帧作立绘；放大走平滑插值不糊边。
    const size = 500;
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.55)';
    g.shadowBlur = 34;
    g.shadowOffsetY = 14;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(hero, 0, 0, 256, 256, cx - size / 2, cy - size / 2, size, size);
    g.restore();
  } else {
    sparkle(g, cx, cy, 120, tier.color, 0.9);
  }
  sparkle(g, cx - 268, cy - 150, 20, '#ffffff', 0.9);
  sparkle(g, cx + 282, cy - 96, 15, tier.color, 0.95);
  sparkle(g, cx + 238, cy + 168, 12, '#ffffff', 0.8);

  // ---- 角色 · 难度 ----
  const who = [data.characterName, data.difficultyName && (zh ? `${data.difficultyName}难度` : data.difficultyName)]
    .filter(Boolean)
    .join(' · ');
  if (who) {
    fitFont(g, who, '900', 38, BODY, W - 300);
    g.fillStyle = '#eaf6ff';
    g.fillText(who, cx, 902);
  }

  // ---- 三大数字 ----
  const stats: [string, string][] = [
    [zh ? '击杀' : 'KILLS', data.kills.toLocaleString('en-US')],
    [zh ? '存活' : 'SURVIVED', data.timeText],
    [zh ? '等级' : 'LEVEL', `Lv.${data.level}`],
  ];
  const boxW = 284;
  const gap = 24;
  const startX = (W - boxW * 3 - gap * 2) / 2;
  const boxY = 938;
  const boxH = 158;
  stats.forEach(([label, value], i) => {
    const x = startX + i * (boxW + gap);
    g.fillStyle = 'rgba(10,18,44,0.72)';
    roundRect(g, x, boxY, boxW, boxH, 22);
    g.fill();
    g.strokeStyle = `${tier.color}88`;
    g.lineWidth = 2;
    roundRect(g, x, boxY, boxW, boxH, 22);
    g.stroke();
    g.fillStyle = tier.color;
    roundRect(g, x + 26, boxY, boxW - 52, 6, 3);
    g.fill();
    g.fillStyle = 'rgba(180,205,235,0.92)';
    g.font = `700 27px ${BODY}`;
    g.fillText(label, x + boxW / 2, boxY + 44);
    fitFont(g, value, '400', 76, DISPLAY, boxW - 36);
    g.save();
    g.shadowColor = `${tier.color}aa`;
    g.shadowBlur = 16;
    g.fillStyle = '#ffffff';
    g.fillText(value, x + boxW / 2, boxY + 108);
    g.restore();
  });

  // ---- 构筑 ----
  if (data.buildText) {
    g.font = `700 29px ${BODY}`;
    const build = zh ? `构筑：${data.buildText}` : `BUILD: ${data.buildText}`;
    const lines = wrapText(g, build, W - 220, 2);
    g.fillStyle = 'rgba(196,218,242,0.92)';
    lines.forEach((line, i) => g.fillText(line, cx, 1148 + i * 40));
  }

  // ---- 挑战语 + 链接 ----
  const challenge = zh
    ? '你能撑到 8:00，击杀星蚀巨像吗？'
    : 'Can you survive to 8:00 and slay the Eclipse Colossus?';
  fitFont(g, challenge, '900', 34, BODY, W - 220);
  g.fillStyle = '#ffd75d';
  g.fillText(challenge, cx, 1252);
  g.font = `700 25px ${BODY}`;
  g.fillStyle = 'rgba(160,188,220,0.9)';
  g.fillText(gameUrl.replace(/^https?:\/\//, ''), cx, 1300);

  return c;
}

/** 下载战绩卡 PNG。不发奖、不算分享；失败静默。 */
export async function downloadShareCard(data: ShareCardData, gameUrl: string): Promise<void> {
  const c = await renderShareCard(data, gameUrl);
  const a = document.createElement('a');
  a.href = c.toDataURL('image/png');
  a.download = 'stardust-guardian-result.png';
  a.click();
}
