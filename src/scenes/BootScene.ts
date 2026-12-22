// BootScene：按 assets.ts 预载素材、建循环动画、生成程序化纹理（星空/FX）。
// 图缺失时生成同键占位纹理，保证永远能跑（ARCHITECTURE.md 第 6 节）。
import Phaser from 'phaser';
import { ASSETS, COLORS, type AssetDef } from '../assets';

// 新素材（好玩版美术交付，清单见 public/assets/ASSETS.md）：
// assets.ts 的 ASSETS 仍是旧五键，这五套在场景层补载，键与清单一致。
const EXTRA_ASSETS: AssetDef[] = [
  { key: 'enemy-charger', path: 'assets/enemy-charger.png', frameWidth: 64, frameHeight: 64, frames: 4, display: 110, animKey: 'charger-run', frameRate: 10 },
  { key: 'enemy-splitter', path: 'assets/enemy-splitter.png', frameWidth: 64, frameHeight: 64, frames: 4, display: 96, animKey: 'splitter-run', frameRate: 8 },
  { key: 'enemy-small', path: 'assets/enemy-small.png', frameWidth: 48, frameHeight: 48, frames: 4, display: 48, animKey: 'small-run', frameRate: 12 },
  { key: 'chest', path: 'assets/chest.png', frameWidth: 64, frameHeight: 64, frames: 4, display: 76, animKey: 'chest-glow', frameRate: 6 },
  { key: 'weapon-blade', path: 'assets/weapon-blade.png', frameWidth: 48, frameHeight: 48, frames: 1, display: 48 },
];
const ALL_ASSETS: AssetDef[] = [...ASSETS, ...EXTRA_ASSETS];

export class BootScene extends Phaser.Scene {
  private failed = new Set<string>();

  constructor() {
    super('Boot');
  }

  preload(): void {
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, (file: Phaser.Loader.File) => {
      this.failed.add(file.key);
    });
    for (const def of ALL_ASSETS) {
      if (def.frames > 1) {
        this.load.spritesheet(def.key, def.path, {
          frameWidth: def.frameWidth,
          frameHeight: def.frameHeight,
        });
      } else {
        this.load.image(def.key, def.path);
      }
    }
  }

  create(): void {
    for (const def of ALL_ASSETS) {
      if (this.failed.has(def.key) || !this.textures.exists(def.key)) {
        this.makePlaceholder(def.key, def.frameWidth, def.frameHeight);
      } else if (def.animKey && def.frames > 1 && !this.anims.exists(def.animKey)) {
        this.anims.create({
          key: def.animKey,
          frames: this.anims.generateFrameNumbers(def.key, { start: 0, end: def.frames - 1 }),
          frameRate: def.frameRate ?? 8,
          repeat: -1,
        });
      }
    }
    this.makeFxTextures();
    this.scene.start('Game');
  }

  /** 发光几何形占位：同键、同帧尺寸，单帧。 */
  private makePlaceholder(key: string, w: number, h: number): void {
    if (this.textures.exists(key)) this.textures.remove(key);
    const g = this.add.graphics();
    const cx = w / 2;
    const cy = h / 2;
    const r = Math.min(w, h) * 0.36;
    const color =
      key === 'player' || key === 'weapon-blade' ? COLORS.player
      : key === 'enemy-chaser' ? COLORS.chaser
      : key === 'enemy-brute' ? COLORS.brute
      : key === 'enemy-charger' ? COLORS.charger
      : key === 'enemy-splitter' ? COLORS.splitter
      : key === 'enemy-small' ? 0xffa8c5
      : key === 'chest' ? COLORS.gold
      : key === 'gem' ? COLORS.gem
      : COLORS.bolt;
    g.fillStyle(color, 0.25);
    g.fillCircle(cx, cy, r * 1.35);
    g.fillStyle(color, 1);
    if (key === 'gem') {
      g.fillPoints(
        [
          { x: cx, y: cy - r },
          { x: cx + r * 0.7, y: cy },
          { x: cx, y: cy + r },
          { x: cx - r * 0.7, y: cy },
        ],
        true,
      );
    } else if (key === 'projectile') {
      g.fillEllipse(cx, cy, r * 2, r * 0.9);
    } else {
      g.fillCircle(cx, cy, r);
      // 朝右标记
      g.fillTriangle(cx + r * 0.4, cy - r * 0.45, cx + r * 0.4, cy + r * 0.45, cx + r * 1.25, cy);
    }
    g.generateTexture(key, w, h);
    g.destroy();
  }

  /** 粒子圆点、扩散光环、两层星点、星云——全部代码生成，不做图片资产。 */
  private makeFxTextures(): void {
    // 柔边圆点（粒子/光晕共用，tint 上色）
    if (!this.textures.exists('fx-dot')) {
      const size = 32;
      const tex = this.textures.createCanvas('fx-dot', size, size)!;
      const ctx = tex.getContext();
      const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.4, 'rgba(255,255,255,0.7)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      tex.refresh();
    }
    // 光环（升级/重锤者击杀扩散用）
    if (!this.textures.exists('fx-ring')) {
      const size = 128;
      const tex = this.textures.createCanvas('fx-ring', size, size)!;
      const ctx = tex.getContext();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 7;
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2 - 12, 0, Math.PI * 2);
      ctx.stroke();
      tex.refresh();
    }
    // 星点 tile（远层稀疏小星 / 近层亮星）
    this.makeStarTile('stars-far', 512, 90, 1.4, 0.55);
    this.makeStarTile('stars-near', 512, 42, 2.4, 0.95);
    // 星云柔光斑
    if (!this.textures.exists('nebula')) {
      const size = 256;
      const tex = this.textures.createCanvas('nebula', size, size)!;
      const ctx = tex.getContext();
      const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(255,255,255,0.55)');
      grad.addColorStop(0.55, 'rgba(255,255,255,0.18)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      tex.refresh();
    }
  }

  private makeStarTile(key: string, size: number, count: number, maxR: number, maxAlpha: number): void {
    if (this.textures.exists(key)) return;
    const tex = this.textures.createCanvas(key, size, size)!;
    const ctx = tex.getContext();
    const tints = ['255,255,255', '174,226,255', '255,240,200', '255,200,220'];
    for (let i = 0; i < count; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const r = 0.5 + Math.random() * maxR;
      const a = 0.25 + Math.random() * maxAlpha;
      const tint = tints[Math.floor(Math.random() * tints.length)];
      // 边缘镜像绘制，保证 tile 无缝
      for (const ox of [0, -size, size]) {
        for (const oy of [0, -size, size]) {
          ctx.fillStyle = `rgba(${tint},${a})`;
          ctx.beginPath();
          ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    tex.refresh();
  }
}
