// 资产清单：键 → 文件路径/帧尺寸/显示尺寸。代码里只认键，路径只在这里出现一次。
// 帧尺寸以 public/assets/ASSETS.md 交付为准（条图 spritesheet）。

export interface AssetDef {
  key: string;
  path: string;
  frameWidth: number;
  frameHeight: number;
  frames: number; // 1 = 单帧静态图
  display: number; // 显示边长 px（正方形）
  animKey?: string;
  frameRate?: number;
}

export const ASSETS: AssetDef[] = [
  // player 本体在 64 帧内偏小（斗篷+法杖占宽），按 ASSETS.md 建议放大到约 96px
  { key: 'player', path: 'assets/player.png', frameWidth: 64, frameHeight: 64, frames: 4, display: 96, animKey: 'player-run', frameRate: 9 },
  { key: 'enemy-chaser', path: 'assets/enemy-chaser.png', frameWidth: 64, frameHeight: 64, frames: 4, display: 66, animKey: 'chaser-run', frameRate: 11 },
  { key: 'enemy-brute', path: 'assets/enemy-brute.png', frameWidth: 96, frameHeight: 96, frames: 4, display: 132, animKey: 'brute-run', frameRate: 7 },
  { key: 'gem', path: 'assets/gem.png', frameWidth: 32, frameHeight: 32, frames: 4, display: 30, animKey: 'gem-spin', frameRate: 8 },
  { key: 'projectile', path: 'assets/projectile.png', frameWidth: 32, frameHeight: 32, frames: 1, display: 30 },
];

export const GEM_BIG_DISPLAY = 46;

export function assetDef(key: string): AssetDef {
  const def = ASSETS.find((a) => a.key === key);
  if (!def) throw new Error(`unknown asset key: ${key}`);
  return def;
}

// DESIGN.md 视觉方向配色（渲染层共用）
export const COLORS = {
  bg: 0x070b1a,
  player: 0x6ee7ff,
  chaser: 0xff5d8f,
  brute: 0xff7847,
  gem: 0x7dffb2,
  bolt: 0xfff3c4,
  gold: 0xffd76e,
  white: 0xffffff,
};
