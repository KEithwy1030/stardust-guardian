// BootScene：按 V2 素材清单（public/assets/ASSETS.md）预载、建动画、
// 生成程序化纹理（星点/光晕/光环/光柱）。缺图生成同键占位，永不崩。
import Phaser from 'phaser';

export interface AssetDef {
  key: string;
  frameWidth: number;
  frameHeight: number;
  frames: number;
  animKey?: string;
  frameRate?: number;
  tint: number; // 占位纹理颜色
}

const CHARACTERS = ['player-guardian', 'player-hunter', 'player-priest', 'player-berserker'];
const ENEMIES: [string, number][] = [
  ['enemy-chaser', 0xff5d8f],
  ['enemy-skitter', 0xff3d71],
  ['enemy-brute', 0xff7847],
  ['enemy-charger', 0xc792ff],
  ['enemy-splitter', 0x5dff8f],
  ['enemy-small', 0x5dff8f],
  ['enemy-spitter', 0xd8ff5d],
  ['enemy-aegis', 0x7d9bff],
  ['enemy-summoner', 0x9d5dff],
];

export const SHEETS: AssetDef[] = [
  ...CHARACTERS.map((key) => ({
    key, frameWidth: 256, frameHeight: 256, frames: 4,
    animKey: `${key}-run`, frameRate: 11, tint: 0x6ee7ff,
  })),
  ...CHARACTERS.map((key) => ({
    key: `${key}-death`, frameWidth: 256, frameHeight: 256, frames: 4,
    animKey: `${key}-death-anim`, frameRate: 10, tint: 0x6ee7ff,
  })),
  ...ENEMIES.map(([key, tint]) => ({
    key, frameWidth: 256, frameHeight: 256, frames: 4,
    animKey: `${key}-run`, frameRate: 12, tint,
  })),
  ...ENEMIES.map(([key, tint]) => ({
    key: `${key}-death`, frameWidth: 256, frameHeight: 256, frames: 4,
    animKey: `${key}-death-anim`, frameRate: 11, tint,
  })),
  { key: 'boss-eclipse', frameWidth: 512, frameHeight: 512, frames: 4, animKey: 'boss-eclipse-run', frameRate: 8, tint: 0xff4040 },
  { key: 'boss-eclipse-death', frameWidth: 512, frameHeight: 512, frames: 4, animKey: 'boss-eclipse-death-anim', frameRate: 7, tint: 0xff4040 },
  { key: 'chest', frameWidth: 256, frameHeight: 256, frames: 4, animKey: 'chest-glow', frameRate: 6, tint: 0xffd75d },
  { key: 'gem', frameWidth: 128, frameHeight: 128, frames: 4, animKey: 'gem-spin', frameRate: 9, tint: 0x7dffb2 },
];

export const SINGLES: { key: string; tint: number }[] = [
  ...CHARACTERS.map((key) => ({ key: `${key}-hurt`, tint: 0xffffff })),
  ...ENEMIES.map(([key]) => ({ key: `${key}-hurt`, tint: 0xffffff })),
  { key: 'boss-eclipse-hurt', tint: 0xffffff },
  { key: 'fx-star-bullet', tint: 0xfff3c4 },
  { key: 'fx-blade', tint: 0x6ee7ff },
  { key: 'fx-nova-ring', tint: 0xffd75d },
  { key: 'fx-lightning', tint: 0xb45dff },
  { key: 'fx-comet', tint: 0x7dffb2 },
  { key: 'fx-pellet', tint: 0xff9d5c },
  { key: 'fx-gravity-well', tint: 0x9d5dff },
  { key: 'fx-meteor', tint: 0xff7847 },
  { key: 'fx-acid', tint: 0xd8ff5d },
  { key: 'fx-dark-bullet', tint: 0xff4040 },
  { key: 'fx-shield-ring', tint: 0x6ee7ff },
  { key: 'fx-warning-ring', tint: 0xff4040 },
  { key: 'particle-dot', tint: 0xffffff },
  { key: 'particle-spark', tint: 0xffffff },
  { key: 'particle-shard', tint: 0xffffff },
  { key: 'bg-nebula', tint: 0x2a1e5c },
  { key: 'rock-hero', tint: 0x3a4470 },
  ...Array.from({ length: 16 }, (_, i) => ({
    key: `rock-${String(i + 1).padStart(2, '0')}`,
    tint: 0x3a4470,
  })),
];

/** 敌人/角色显示尺寸（§6.1 写死）。 */
export const DISPLAY: Record<string, number> = {
  // 密度轮：小怪显示尺寸缩 ~17% 换数量（屏上 60+ 不糊屏），玩家/Boss 不动保主体
  player: 104,
  chaser: 60,
  skitter: 50,
  brute: 132,
  charger: 68,
  splitter: 74,
  small: 38,
  spitter: 64,
  aegis: 72,
  summoner: 68,
  boss: 320,
  chest: 84,
  gem: 26,
  gemBig: 44,
};

export const ENEMY_COLOR: Record<string, number> = {
  chaser: 0xff5d8f,
  skitter: 0xff3d71,
  brute: 0xff7847,
  charger: 0xc792ff,
  splitter: 0x5dff8f,
  small: 0x5dff8f,
  spitter: 0xd8ff5d,
  aegis: 0x7d9bff,
  summoner: 0x9d5dff,
  boss: 0xff4040,
};

export class BootScene extends Phaser.Scene {
  private failed = new Set<string>();

  constructor() {
    super('Boot');
  }

  preload(): void {
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, (file: Phaser.Loader.File) => {
      this.failed.add(file.key);
    });
    for (const def of SHEETS) {
      this.load.spritesheet(def.key, `assets/${def.key}.png`, {
        frameWidth: def.frameWidth,
        frameHeight: def.frameHeight,
      });
    }
    for (const def of SINGLES) {
      this.load.image(def.key, `assets/${def.key}.png`);
    }
    // 标题装饰用图标（DOM 也直接引用同一批文件）
    for (const key of [
      'icon-weapon-cannon', 'icon-weapon-blades', 'icon-weapon-nova', 'icon-weapon-chain',
      'icon-weapon-comets', 'icon-weapon-scatter', 'icon-weapon-gravity', 'icon-weapon-meteor',
    ]) {
      this.load.image(key, `assets/${key}.png`);
    }
  }

  create(): void {
    for (const def of SHEETS) {
      if (this.failed.has(def.key) || !this.textures.exists(def.key)) {
        this.makePlaceholderSheet(def);
      }
      if (def.animKey && !this.anims.exists(def.animKey)) {
        this.anims.create({
          key: def.animKey,
          frames: this.anims.generateFrameNumbers(def.key, { start: 0, end: def.frames - 1 }),
          frameRate: def.frameRate ?? 9,
          repeat: def.key.includes('death') ? 0 : -1,
        });
      }
      // 待机呼吸：同 4 帧 yoyo 慢放，停下时不僵住（角色/敌人/Boss）
      if (def.animKey?.endsWith('-run') && !this.anims.exists(`${def.key}-idle`)) {
        this.anims.create({
          key: `${def.key}-idle`,
          frames: this.anims.generateFrameNumbers(def.key, { start: 0, end: def.frames - 1 }),
          frameRate: 4.5,
          yoyo: true,
          repeat: -1,
        });
      }
    }
    for (const def of SINGLES) {
      if (this.failed.has(def.key) || !this.textures.exists(def.key)) {
        this.makePlaceholderSingle(def.key, def.tint);
      }
    }
    this.makeProceduralTextures();
    this.scene.start('Game');
  }

  private makePlaceholderSheet(def: AssetDef): void {
    if (this.textures.exists(def.key)) this.textures.remove(def.key);
    const g = this.make.graphics({ x: 0, y: 0 }, false);
    for (let i = 0; i < def.frames; i++) {
      const cx = i * def.frameWidth + def.frameWidth / 2;
      const cy = def.frameHeight / 2;
      const r = def.frameWidth * (0.3 + i * 0.02);
      g.fillStyle(def.tint, 0.9);
      g.fillCircle(cx, cy, r);
      g.lineStyle(7, 0x0a0e24, 1);
      g.strokeCircle(cx, cy, r);
      g.fillStyle(0xffffff, 0.85);
      g.fillCircle(cx - r * 0.3, cy - r * 0.3, r * 0.22);
    }
    g.generateTexture(def.key, def.frameWidth * def.frames, def.frameHeight);
    g.destroy();
    const tex = this.textures.get(def.key);
    for (let i = 0; i < def.frames; i++) {
      tex.add(i, 0, i * def.frameWidth, 0, def.frameWidth, def.frameHeight);
    }
  }

  private makePlaceholderSingle(key: string, tint: number): void {
    if (this.textures.exists(key)) this.textures.remove(key);
    const g = this.make.graphics({ x: 0, y: 0 }, false);
    g.fillStyle(tint, 0.9);
    g.fillCircle(64, 64, 44);
    g.lineStyle(6, 0x0a0e24, 1);
    g.strokeCircle(64, 64, 44);
    g.generateTexture(key, 128, 128);
    g.destroy();
  }

  private makeProceduralTextures(): void {
    const canvasTex = (
      key: string,
      w: number,
      h: number,
      draw: (g: CanvasRenderingContext2D) => void,
    ) => {
      if (this.textures.exists(key)) return;
      const tex = this.textures.createCanvas(key, w, h);
      if (!tex) return;
      draw(tex.getContext());
      tex.refresh();
    };

    // 柔光圆点（光晕/假光源）
    canvasTex('fx-glow', 256, 256, (g) => {
      const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      grad.addColorStop(0, 'rgba(255,255,255,0.9)');
      grad.addColorStop(0.4, 'rgba(255,255,255,0.35)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
    });
    // 脚下柔光影（椭圆径向）
    canvasTex('fx-shadow', 192, 96, (g) => {
      const grad = g.createRadialGradient(96, 48, 0, 96, 48, 96);
      grad.addColorStop(0, 'rgba(0,0,0,0.55)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.save();
      g.translate(96, 48);
      g.scale(1, 0.5);
      g.beginPath();
      g.arc(0, 0, 96, 0, Math.PI * 2);
      g.fill();
      g.restore();
    });
    // 扩散环
    canvasTex('fx-ring', 256, 256, (g) => {
      g.strokeStyle = 'rgba(255,255,255,0.95)';
      g.lineWidth = 5;
      g.beginPath();
      g.arc(128, 128, 120, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.22)';
      g.lineWidth = 13;
      g.beginPath();
      g.arc(128, 128, 112, 0, Math.PI * 2);
      g.stroke();
    });
    // 宝箱光柱
    canvasTex('fx-pillar', 128, 512, (g) => {
      const grad = g.createLinearGradient(0, 0, 128, 0);
      grad.addColorStop(0, 'rgba(255,215,93,0)');
      grad.addColorStop(0.5, 'rgba(255,215,93,0.85)');
      grad.addColorStop(1, 'rgba(255,215,93,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 512);
      const fade = g.createLinearGradient(0, 0, 0, 512);
      fade.addColorStop(0, 'rgba(0,0,0,1)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = fade;
      g.fillRect(0, 0, 128, 512);
    });
    // 星点层（两档星 + 十字光芒）：青/金/粉/白四色星温，九宫格补绘消平铺接缝
    const starLayer = (key: string, count: number, maxR: number, alpha: number) =>
      canvasTex(key, 1024, 1024, (g) => {
        const palette = ['230,242,255', '110,231,255', '255,215,93', '255,170,205'];
        for (let i = 0; i < count; i++) {
          const x = Math.random() * 1024;
          const y = Math.random() * 1024;
          const r = 0.6 + Math.random() * maxR;
          const rgb = palette[Math.random() < 0.62 ? 0 : 1 + Math.floor(Math.random() * 3)];
          const a = alpha * (0.4 + Math.random() * 0.6);
          for (const ox of [-1024, 0, 1024]) for (const oy of [-1024, 0, 1024]) {
            g.fillStyle = `rgba(${rgb},${a})`;
            g.beginPath();
            g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
            g.fill();
            if (r > maxR * 0.75) {
              g.strokeStyle = `rgba(${rgb},${alpha * 0.5})`;
              g.lineWidth = 1;
              const L = r * 5;
              g.beginPath();
              g.moveTo(x + ox - L, y + oy);
              g.lineTo(x + ox + L, y + oy);
              g.moveTo(x + ox, y + oy - L);
              g.lineTo(x + ox, y + oy + L);
              g.stroke();
            }
          }
        }
      });
    starLayer('bg-stars-far', 620, 1.1, 0.55); // 密度轮：背景星点加密
    starLayer('bg-stars-near', 300, 1.9, 0.95);
    // 星云辉光层：大团柔光色云（紫/青/品红），加色叠在暗星云上补层次；预渲染贴图零逐帧成本
    canvasTex('bg-nebula-glow', 1024, 1024, (g) => {
      const clouds: [string, number][] = [
        ['138,92,255', 0.20], ['110,231,255', 0.13], ['255,93,143', 0.12],
        ['80,120,255', 0.16], ['157,93,255', 0.18],
      ];
      for (let i = 0; i < 30; i++) {
        const x = Math.random() * 1024;
        const y = Math.random() * 1024;
        const r = 130 + Math.random() * 260;
        const [rgb, a] = clouds[i % clouds.length];
        for (const ox of [-1024, 0, 1024]) for (const oy of [-1024, 0, 1024]) {
          const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          grad.addColorStop(0, `rgba(${rgb},${a})`);
          grad.addColorStop(0.55, `rgba(${rgb},${a * 0.45})`);
          grad.addColorStop(1, `rgba(${rgb},0)`);
          g.fillStyle = grad;
          g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
        }
      }
    });
    // 地面纹理层（世界锁定平铺）：128px 淡网格线 + 交点光点 + 星尘斑，给移动参照、去空地感
    canvasTex('bg-ground', 512, 512, (g) => {
      for (let i = 0; i < 260; i++) { // 星尘斑（九宫格补绘无缝）
        const x = Math.random() * 512;
        const y = Math.random() * 512;
        const r = 0.7 + Math.random() * 1.8;
        g.fillStyle = `rgba(170,220,255,${0.05 + Math.random() * 0.1})`;
        for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) {
          g.beginPath();
          g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.strokeStyle = 'rgba(110,231,255,0.045)';
      g.lineWidth = 2;
      for (let i = 0; i <= 512; i += 128) {
        g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.stroke();
        g.beginPath(); g.moveTo(0, i); g.lineTo(512, i); g.stroke();
      }
      g.strokeStyle = 'rgba(157,93,255,0.05)';
      g.lineWidth = 1;
      for (let i = 64; i <= 512; i += 128) {
        g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.stroke();
        g.beginPath(); g.moveTo(0, i); g.lineTo(512, i); g.stroke();
      }
      for (let x = 0; x <= 512; x += 128) for (let y = 0; y <= 512; y += 128) {
        const grad = g.createRadialGradient(x, y, 0, x, y, 14);
        grad.addColorStop(0, 'rgba(165,243,255,0.17)');
        grad.addColorStop(1, 'rgba(165,243,255,0)');
        g.fillStyle = grad;
        g.fillRect(x - 14, y - 14, 28, 28);
        g.fillStyle = 'rgba(216,247,255,0.34)';
        g.beginPath(); g.arc(x, y, 2.2, 0, Math.PI * 2); g.fill();
      }
    });
    // 火焰舌（连杀火焰，加色混合，底部宽顶部尖）
    canvasTex('fx-flame', 128, 192, (g) => {
      const grad = g.createRadialGradient(64, 150, 4, 64, 110, 105);
      grad.addColorStop(0, 'rgba(255,255,255,0.95)');
      grad.addColorStop(0.35, 'rgba(255,220,150,0.75)');
      grad.addColorStop(0.7, 'rgba(255,140,60,0.35)');
      grad.addColorStop(1, 'rgba(255,80,20,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(64, 2);
      g.bezierCurveTo(96, 70, 112, 118, 104, 152);
      g.bezierCurveTo(96, 182, 32, 182, 24, 152);
      g.bezierCurveTo(16, 118, 32, 70, 64, 2);
      g.fill();
    });
    // 四角星粒子（爆裂/吸附拖尾，加色）
    canvasTex('particle-star', 64, 64, (g) => {
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.3, 'rgba(255,255,255,0.55)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(32, 0); g.quadraticCurveTo(36, 28, 64, 32);
      g.quadraticCurveTo(36, 36, 32, 64); g.quadraticCurveTo(28, 36, 0, 32);
      g.quadraticCurveTo(28, 28, 32, 0);
      g.fill();
    });
    // 预警箭头
    canvasTex('fx-arrow', 96, 96, (g) => {
      g.fillStyle = 'rgba(255,64,64,0.95)';
      g.beginPath();
      g.moveTo(88, 48);
      g.lineTo(30, 14);
      g.lineTo(42, 48);
      g.lineTo(30, 82);
      g.closePath();
      g.fill();
    });
  }
}
