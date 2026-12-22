// 资产清单：键 → 文件路径/帧尺寸/显示尺寸。代码里只认键，路径只在这里出现一次。
// 帧尺寸以 public/assets/ASSETS.md 交付为准；显示尺寸按好玩版取景写死。

export interface AssetDef {
  key: string;
  path: string;
  frameWidth: number;
  frameHeight: number;
  frames: number;
  display: number;
  animKey?: string;
  frameRate?: number;
}

export const ASSETS: AssetDef[] = [
  { key: 'player', path: 'assets/player.png', frameWidth: 64, frameHeight: 64, frames: 4, display: 120, animKey: 'player-run', frameRate: 9 },
  { key: 'enemy-chaser', path: 'assets/enemy-chaser.png', frameWidth: 64, frameHeight: 64, frames: 4, display: 84, animKey: 'chaser-run', frameRate: 11 },
  { key: 'enemy-brute', path: 'assets/enemy-brute.png', frameWidth: 96, frameHeight: 96, frames: 4, display: 168, animKey: 'brute-run', frameRate: 7 },
  { key: 'gem', path: 'assets/gem.png', frameWidth: 32, frameHeight: 32, frames: 4, display: 24, animKey: 'gem-spin', frameRate: 8 },
  { key: 'projectile', path: 'assets/projectile.png', frameWidth: 32, frameHeight: 32, frames: 1, display: 48 },
];

export const GEM_BIG_DISPLAY = 42;

/** 新敌人种类复用现有条图 + 染色 + 显示尺寸（无新资产交付）。 */
export const ENEMY_VISUAL: Record<string, { key: string; display: number; tint: number | null }> = {
  chaser: { key: 'enemy-chaser', display: 84, tint: null },
  brute: { key: 'enemy-brute', display: 168, tint: null },
  charger: { key: 'enemy-chaser', display: 88, tint: 0xffb03a },
  splitter: { key: 'enemy-brute', display: 96, tint: 0xc77dff },
  small: { key: 'enemy-chaser', display: 48, tint: 0xffa8c5 },
};

export function assetDef(key: string): AssetDef {
  const def = ASSETS.find((a) => a.key === key);
  if (!def) throw new Error(`unknown asset key: ${key}`);
  return def;
}

export const COLORS = {
  bg: 0x070b1a,
  player: 0x6ee7ff,
  chaser: 0xff5d8f,
  brute: 0xff7847,
  charger: 0xffb03a,
  splitter: 0xc77dff,
  gem: 0x7dffb2,
  bolt: 0xfff3c4,
  gold: 0xffd76e,
  white: 0xffffff,
};
