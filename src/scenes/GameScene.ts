// GameScene：薄场景。固定步长推进模拟、精灵池同步状态快照、事件驱动特效。
// V2 画面圣经（DESIGN-V2 §6）：后处理 bloom+vignette+色彩分级（HUD 是 DOM 不吃）、
// 三层视差星云/碎石/星点删网格、粒子预算 1500 三贴图加色、伤害数字随构筑膨胀、
// 尸体飞散+地面残留光斑、宝箱三段演出、宝石真空吸附、清屏冲击波。
import Phaser from 'phaser';
import type { Session } from '../session';
import type {
  EnemyState,
  GameState,
  GemState,
  ProjectileState,
  SimEvent,
} from '../sim/types';
import { readEventEx, readStateEx } from '../ui/contract';
import { DISPLAY, ENEMY_COLOR } from './BootScene';

const STEP = 1 / 60;
const ARENA = 1200;
const PARTICLE_BUDGET = 1500;
const DAMAGE_CAP = 40;
const GEM_RENDER_CAP = 150; // 合并后同屏宝石簇上限
const GEM_CELL = 96; // 宝石聚类网格（世界 px）

interface Particle {
  sprite: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  drag: number;
  grow: number;
  spin: number;
  active: boolean;
  prio: number; // 0 尾迹/尘土 / 1 击杀命中 / 2 精英进化 Boss 宝箱，池满先回收低优先
}

interface DamageSlot {
  text: Phaser.GameObjects.Text;
  enemyId: number;
  total: number;
  lastAt: number;
  crit: boolean;
  bornAt: number;
  baseScale: number;
}

interface Residue {
  sprite: Phaser.GameObjects.Image;
  until: number;
  maxAlpha: number;
}

/** 动画基准速度（与 sim 敌人速度对齐）：timeScale/起伏频率以此为 1 倍。 */
const ENEMY_BASE_SPEED: Record<string, number> = {
  chaser: 178, skitter: 232, brute: 96, charger: 104, splitter: 92,
  spitter: 110, aegis: 106, summoner: 112, small: 208, boss: 66,
};

const PROJECTILE_TEX: Record<string, { key: string; size: number }> = {
  star: { key: 'fx-star-bullet', size: 40 },
  pellet: { key: 'fx-pellet', size: 30 },
  comet: { key: 'fx-comet', size: 52 },
  smallComet: { key: 'fx-comet', size: 34 },
};

export class GameScene extends Phaser.Scene {
  private session!: Session;

  // 背景三层
  private nebula!: Phaser.GameObjects.TileSprite;
  private rocks!: Phaser.GameObjects.TileSprite;
  private starsFar!: Phaser.GameObjects.TileSprite;
  private starsNear!: Phaser.GameObjects.TileSprite;
  private wallGfx!: Phaser.GameObjects.Graphics;

  // 实体
  private playerSprite!: Phaser.GameObjects.Sprite;
  private playerShadow!: Phaser.GameObjects.Image;
  private playerGlow!: Phaser.GameObjects.Image;
  private shieldRing!: Phaser.GameObjects.Image;
  private overlay!: Phaser.GameObjects.Graphics;
  private chainGfx!: Phaser.GameObjects.Graphics;
  private enemySprites = new Map<number, Phaser.GameObjects.Sprite>();
  private enemyShadows = new Map<number, Phaser.GameObjects.Image>();
  private flashGate = new Map<number, { until: number; nextAt: number }>(); // 受击闪烁节流，防高频命中常年白糊
  // 程序动画状态（走路起伏相位按移动距离推进，停下切待机呼吸）
  private enemyAnim = new Map<number, { phase: number; bornAt: number; flip: boolean; hurtTex: boolean }>();
  private playerBob = 0;
  private playerFlip = false;
  private playerHurtUntil = 0;
  private flameAcc = 0;
  private lastBossPos = { x: 0, y: 0 };
  private edgeGfx!: Phaser.GameObjects.Graphics;
  private projectileSprites = new Map<number, Phaser.GameObjects.Image>();
  private enemyProjSprites = new Map<number, Phaser.GameObjects.Image>();
  private gemSprites = new Map<string, Phaser.GameObjects.Sprite>(); // 按网格聚类合并显示
  private gemBadges: Phaser.GameObjects.Text[] = [];
  private vacuumFromCluster = new Map<string, { x: number; y: number }>();
  private chestSprites = new Map<number, Phaser.GameObjects.Sprite>();
  private wellSprites = new Map<number, Phaser.GameObjects.Image>();
  private bladeSprites: Phaser.GameObjects.Image[] = [];
  private chainLines: { points: { x: number; y: number }[]; until: number }[] = [];
  private deathFx: { sprite: Phaser.GameObjects.Sprite; until: number; vx: number; vy: number; spin: number; grow: number }[] = [];

  // 粒子池（1500，三贴图，加色，超限回收最旧）
  private particles: Particle[] = [];
  private particleCursor = 0;
  private activeParticles = 0;
  private residues: Residue[] = [];
  private residueCursor = 0;
  private ringPool: Phaser.GameObjects.Image[] = [];
  private damagePool: DamageSlot[] = [];

  // 标题装饰
  private titleOrbiters: {
    sprite: Phaser.GameObjects.Sprite | Phaser.GameObjects.Image;
    radius: number;
    speed: number;
    phase: number;
    bob: number;
  }[] = [];
  private titleMode = true;

  // 演出状态
  private accumulator = 0;
  private hitStopUntil = 0;
  private heartbeatAcc = 0;
  private vacuumUntil = 0;
  private chestCeremonyUntil = 0;
  private dimRect!: Phaser.GameObjects.Rectangle;
  private pillar!: Phaser.GameObjects.Image;
  private sweepRect!: Phaser.GameObjects.Rectangle;
  private lastPhase = '';
  private lastSteps = 0;
  private debugEl: HTMLElement | null = null;
  private debugAcc = 0;

  // 玩家视觉平滑 + 相机
  private visualPos = { x: 0, y: 0 };
  private visualVel = { x: 0, y: 0 };
  private camCenter = { x: 0, y: 0 };
  private lookAhead = { x: 0, y: 0 };
  private dustAcc = 0;
  private afterimageAt = 0;
  private afterimages: Phaser.GameObjects.Sprite[] = [];
  private deathFxDone = false;
  private victoryFxDone = false;

  // 后处理
  private bloomFx: Phaser.FX.Bloom | null = null;
  private vignetteFx: Phaser.FX.Vignette | null = null;
  private colorFx: Phaser.FX.ColorMatrix | null = null;
  private fxLevel = 0; // 0 全开 / 1 关 bloom / 2 只剩 vignette
  private fpsAcc = 0;
  private fpsFrames = 0;
  private fpsTimer = 0;
  private lastRealAt = 0;

  constructor() {
    super('Game');
  }

  create(): void {
    this.session = this.registry.get('session') as Session;
    this.cameras.main.setBackgroundColor('#070b1a');
    this.buildBackground();
    this.buildPools();
    this.setupPostFx();

    this.playerShadow = this.add.image(0, 34, 'fx-shadow')
      .setDisplaySize(112, 56).setAlpha(0.42).setDepth(16);
    // 光晕压在怪层之上、玩家之下：怪堆里靠这圈青光找到自己（不用调试圈）
    this.playerGlow = this.add.image(0, 0, 'fx-glow')
      .setDisplaySize(420, 420).setTint(0x6ee7ff).setAlpha(0.17)
      .setBlendMode(Phaser.BlendModes.ADD).setDepth(29);
    this.playerSprite = this.add.sprite(0, 0, this.session.characterSprite)
      .setDisplaySize(230, 230).setDepth(30);
    this.playAnim(this.playerSprite, this.session.characterSprite);
    this.shieldRing = this.add.image(0, 0, 'fx-shield-ring')
      .setDisplaySize(132, 132).setAlpha(0).setDepth(32)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.overlay = this.add.graphics().setDepth(46);
    this.chainGfx = this.add.graphics().setDepth(48);
    this.edgeGfx = this.add.graphics().setDepth(47).setScrollFactor(0);
    this.dimRect = this.add.rectangle(0, 0, 4000, 4000, 0x02040f, 0)
      .setDepth(60).setScrollFactor(0).setOrigin(0.5);
    this.pillar = this.add.image(0, 0, 'fx-pillar')
      .setDisplaySize(190, 760).setAlpha(0).setDepth(55)
      .setBlendMode(Phaser.BlendModes.ADD).setOrigin(0.5, 1);
    this.sweepRect = this.add.rectangle(-2000, 0, 700, 4000, 0xffd75d, 0)
      .setDepth(61).setScrollFactor(0).setAngle(18);

    this.buildTitleOrbiters();
    this.applyZoom();
    this.cameras.main.centerOn(0, 0);
    this.scale.on(Phaser.Scale.Events.RESIZE, () => this.onResize());

    if (new URLSearchParams(location.search).get('debug') === '1') {
      this.debugEl = document.getElementById('debug');
      if (this.debugEl) this.debugEl.style.display = 'block';
    }

    this.session.fxHandler = (events) => this.handleFx(events);
    this.session.runStartHandler = () => this.resetRun();
    this.session.titleHandler = () => this.enterTitle();
    // DOM 开始按钮在素材加载完之前就能点：若玩家已开局（sim 已建、HUD 已显），
    // runStartHandler 当时还是 null，resetRun 没被调过。这里补上，否则
    // titleMode 默认 true 会把模拟永远挡在标题分支（计时冻结 00:00、操作无反应）。
    if (this.session.sim) this.resetRun();
  }

  private isMobile(): boolean {
    return this.scale.width <= 700;
  }

  private applyZoom(): void {
    // 桌面半宽约 490px：刷怪环进画面边缘，密度指标和画面对得上（QA：中心空、怪堆屏外）
    const zoom = this.isMobile()
      ? Math.max(0.74, this.scale.width / 500)
      : Math.min(1.35, Math.max(1.0, this.scale.width / 980));
    this.cameras.main.setZoom(zoom);
    this.resizeBackground();
  }

  private onResize(): void {
    this.applyZoom();
  }

  // ---------- 后处理链（§6.3） ----------
  private setupPostFx(): void {
    const cam = this.cameras.main;
    if (!this.game.renderer || this.game.config.renderType === Phaser.CANVAS) return;
    try {
      this.bloomFx = cam.postFX.addBloom(
        0xffffff, 1, 1, 1.1, this.isMobile() ? 0.4 : 0.55, 4,
      );
      this.vignetteFx = cam.postFX.addVignette(0.5, 0.5, 0.72, 0.38);
      this.colorFx = cam.postFX.addColorMatrix();
      this.colorFx.contrast(0.08).saturate(0.1);
    } catch {
      this.bloomFx = null;
      this.vignetteFx = null;
      this.colorFx = null;
    }
    if (this.session.fxQuality === 'low') this.setFxLevel(2);
  }

  private setFxLevel(level: number): void {
    this.fxLevel = level;
    if (this.bloomFx) this.bloomFx.active = level < 1;
    if (this.colorFx) this.colorFx.active = level < 2;
    // vignette 永远保留
  }

  private updateFxDegrade(_deltaMs: number): void {
    if (this.session.fxQuality !== 'auto') return;
    const now = performance.now();
    const realMs = this.lastRealAt ? Math.min(1000, now - this.lastRealAt) : 16;
    this.lastRealAt = now;
    this.fpsAcc += realMs;
    this.fpsFrames++;
    this.fpsTimer += realMs;
    if (this.fpsTimer < 2500) return;
    const avgFps = (this.fpsFrames * 1000) / Math.max(1, this.fpsAcc);
    this.fpsAcc = 0;
    this.fpsFrames = 0;
    this.fpsTimer = 0;
    if (avgFps < 45 && this.fxLevel < 2) this.setFxLevel(this.fxLevel + 1);
    else if (avgFps > 57 && this.fxLevel > 0) this.setFxLevel(this.fxLevel - 1); // 帧率回来逐级恢复
  }

  /** 粒子数量系数：降级档位 + 池占用双重收紧，预算 1500 硬顶不变。 */
  private fxScale(prio = 1): number {
    let scale = this.fxLevel === 0 ? 1 : this.fxLevel === 1 ? 0.65 : 0.4;
    if (prio < 2 && this.activeParticles > 1050) scale *= 0.45;
    else if (prio < 2 && this.activeParticles > 750) scale *= 0.7;
    return scale;
  }

  // ---------- 背景三层（§6.2，删网格） ----------
  private buildBackground(): void {
    const mk = (key: string, depth: number, alpha: number) =>
      this.add.tileSprite(0, 0, 100, 100, key)
        .setScrollFactor(0).setDepth(depth).setAlpha(alpha).setOrigin(0.5);
    this.nebula = mk('bg-nebula', 0, 0.95);
    this.starsFar = mk('bg-stars-far', 1, 0.8);
    // 碎石压暗偏蓝：只当背景剪影，不许抢主体（QA 截图里棕色大块糊满屏）
    this.rocks = mk(this.makeRockTile(), 2, 0.38).setTint(0x7e93c4);
    this.starsNear = mk('bg-stars-near', 3, 1);
    this.wallGfx = this.add.graphics().setDepth(6);
    this.drawArenaWall(0);
    this.resizeBackground();
  }

  /** 把碎石素材拼成一张可平铺的视差层纹理。 */
  private makeRockTile(): string {
    const key = 'bg-rocks-tile';
    if (this.textures.exists(key)) return key;
    const tex = this.textures.createCanvas(key, 1024, 1024);
    if (!tex) return 'rock-01';
    const g = tex.getContext();
    g.clearRect(0, 0, 1024, 1024);
    for (let i = 0; i < 18; i++) {
      const rockKey = `rock-${String(1 + Math.floor(Math.random() * 16)).padStart(2, '0')}`;
      const src = this.textures.get(rockKey).getSourceImage() as HTMLImageElement;
      if (!src || !src.width) continue;
      const size = 30 + Math.random() * 80;
      const x = Math.random() * 1024;
      const y = Math.random() * 1024;
      g.save();
      g.globalAlpha = 0.35 + Math.random() * 0.4;
      g.translate(x, y);
      g.rotate(Math.random() * Math.PI * 2);
      g.drawImage(src, -size / 2, -size / 2, size, size);
      g.restore();
      // 平铺接缝补绘
      g.save();
      g.globalAlpha = 0.7;
      g.translate(x > 512 ? x - 1024 : x + 1024, y);
      g.drawImage(src, -size / 2, -size / 2, size, size);
      g.restore();
    }
    tex.refresh();
    return key;
  }

  private resizeBackground(): void {
    const w = this.scale.width + 80;
    const h = this.scale.height + 80;
    for (const layer of [this.nebula, this.starsFar, this.rocks, this.starsNear]) {
      if (!layer) continue;
      layer.setSize(w, h);
      layer.setPosition(this.scale.width / 2, this.scale.height / 2);
    }
  }

  private drawArenaWall(time: number): void {
    const g = this.wallGfx;
    g.clear();
    // 能量墙：青色半透明带 + 流动光点，不再是硬线框
    g.lineStyle(26, 0x6ee7ff, 0.07);
    g.strokeRect(-ARENA, -ARENA, ARENA * 2, ARENA * 2);
    g.lineStyle(5, 0x6ee7ff, 0.5);
    g.strokeRect(-ARENA, -ARENA, ARENA * 2, ARENA * 2);
    g.lineStyle(2, 0xd8f7ff, 0.85);
    g.strokeRect(-ARENA, -ARENA, ARENA * 2, ARENA * 2);
    const perimeter = ARENA * 8;
    for (let i = 0; i < 40; i++) {
      const d = ((i / 40) * perimeter + time * 90) % perimeter;
      const side = Math.floor(d / (ARENA * 2));
      const t = (d % (ARENA * 2)) - ARENA;
      const x = side === 0 ? t : side === 1 ? ARENA : side === 2 ? -t : -ARENA;
      const y = side === 0 ? -ARENA : side === 1 ? t : side === 2 ? ARENA : -t;
      g.fillStyle(0xa5f3ff, 0.75);
      g.fillCircle(x, y, 4);
    }
  }

  private updateParallax(time: number): void {
    const cam = this.cameras.main;
    const sx = cam.scrollX + cam.width / 2;
    const sy = cam.scrollY + cam.height / 2;
    this.nebula.tilePositionX = sx * 0.08 + time * 2.2;
    this.nebula.tilePositionY = sy * 0.08 + time * 1.1;
    this.rocks.tilePositionX = sx * 0.35;
    this.rocks.tilePositionY = sy * 0.35;
    this.starsFar.tilePositionX = sx * 0.45;
    this.starsFar.tilePositionY = sy * 0.45;
    this.starsNear.tilePositionX = sx * 0.6;
    this.starsNear.tilePositionY = sy * 0.6;
    this.starsNear.setAlpha(0.82 + Math.sin(time * 2.1) * 0.18);
    this.drawArenaWall(time);
  }

  // ---------- 池 ----------
  private buildPools(): void {
    const texKeys = ['particle-dot', 'particle-spark', 'particle-shard', 'particle-star'];
    for (let i = 0; i < PARTICLE_BUDGET; i++) {
      const sprite = this.add.image(-9999, -9999, texKeys[i % 4])
        .setDepth(40).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
      this.particles.push({
        sprite, vx: 0, vy: 0, life: 0, maxLife: 1, drag: 0, grow: 0, spin: 0, active: false, prio: 0,
      });
    }
    for (let i = 0; i < 90; i++) {
      const sprite = this.add.image(-9999, -9999, 'fx-glow')
        .setDepth(12).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
      this.residues.push({ sprite, until: 0, maxAlpha: 0.3 });
    }
    for (let i = 0; i < 36; i++) {
      const ring = this.add.image(-9999, -9999, 'fx-ring')
        .setDepth(44).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
      this.ringPool.push(ring);
    }
    for (let i = 0; i < DAMAGE_CAP; i++) {
      const text = this.add.text(-9999, -9999, '', {
        fontFamily: '"Noto Sans SC",sans-serif',
        fontSize: '24px',
        fontStyle: '900',
        color: '#ffffff',
        stroke: '#0a0e24',
        strokeThickness: 5,
      }).setOrigin(0.5).setDepth(52).setVisible(false);
      this.damagePool.push({
        text, enemyId: -1, total: 0, lastAt: 0, crit: false, bornAt: 0, baseScale: 1,
      });
    }
    for (let i = 0; i < 64; i++) {
      const badge = this.add.text(-9999, -9999, '', {
        fontFamily: '"Noto Sans SC",sans-serif',
        fontSize: '17px',
        fontStyle: '900',
        color: '#d8ffe6',
        stroke: '#0a0e24',
        strokeThickness: 4,
      }).setOrigin(0.5).setDepth(21).setVisible(false);
      this.gemBadges.push(badge);
    }
  }

  private spawnParticle(
    x: number, y: number, vx: number, vy: number,
    life: number, size: number, tint: number,
    opts: { drag?: number; grow?: number; spin?: number; alpha?: number; depth?: number; prio?: number } = {},
  ): void {
    // 预算 1500 硬顶：优先占空位，其次回收低优先；低优先粒子挤不掉高优先就直接丢弃
    const prio = opts.prio ?? 1;
    if (prio === 0 && this.activeParticles > 1150) return; // 池压高先砍尾迹尘土
    let p: Particle | null = null;
    let pIdx = -1;
    for (let i = 0; i < 64; i++) {
      const idx = (this.particleCursor + i) % PARTICLE_BUDGET;
      const cand = this.particles[idx];
      if (!cand.active || cand.prio < prio) { p = cand; pIdx = idx; break; }
      if (!p && cand.prio === prio) { p = cand; pIdx = idx; } // 同级可回收最旧，但继续找空位/低优先
    }
    if (!p) return;
    this.particleCursor = (pIdx + 1) % PARTICLE_BUDGET;
    if (!p.active) this.activeParticles++;
    p.active = true;
    p.prio = prio;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.maxLife = life;
    p.drag = opts.drag ?? 2.2;
    p.grow = opts.grow ?? 0;
    p.spin = opts.spin ?? 0;
    p.sprite
      .setPosition(x, y)
      .setDisplaySize(size, size)
      .setTint(tint)
      .setAlpha(opts.alpha ?? 1)
      .setDepth(opts.depth ?? 40)
      .setRotation(Math.atan2(vy, vx))
      .setVisible(true);
  }

  private burst(
    x: number, y: number, count: number, tint: number,
    speed: number, life: number, size: number, depth = 40, prio = 1, drag = 2.2,
  ): void {
    const scaled = Math.max(prio >= 2 ? Math.ceil(count * 0.45) : 1, Math.round(count * this.fxScale(prio)));
    for (let i = 0; i < scaled; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.25 + Math.random() * 0.95);
      this.spawnParticle(
        x, y, Math.cos(a) * v, Math.sin(a) * v,
        life * (0.6 + Math.random() * 0.7),
        size * 0.72 * (0.6 + Math.random() * 0.9), tint,
        { spin: (Math.random() - 0.5) * 9, depth, prio, drag, alpha: 0.88 },
      );
    }
  }

  private spawnRing(x: number, y: number, radius: number, tint: number, dur = 0.42, alpha = 0.55): void {
    const ring = this.ringPool.find((r) => !r.visible) ?? this.ringPool[0];
    ring.setPosition(x, y).setTint(tint).setAlpha(alpha).setVisible(true)
      .setDisplaySize(30, 30);
    this.tweens.add({
      targets: ring,
      displayWidth: radius * 2,
      displayHeight: radius * 2,
      alpha: 0,
      duration: dur * 1000,
      ease: 'Cubic.easeOut',
      onComplete: () => ring.setVisible(false),
    });
  }

  private spawnResidue(x: number, y: number, size: number, tint: number): void {
    const r = this.residues[this.residueCursor];
    this.residueCursor = (this.residueCursor + 1) % this.residues.length;
    r.until = this.time.now + 2600;
    r.maxAlpha = 0.32;
    r.sprite.setPosition(x, y).setDisplaySize(size, size * 0.72)
      .setTint(tint).setAlpha(r.maxAlpha).setVisible(true);
  }

  private updateParticles(dt: number): void {
    for (const p of this.particles) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.activeParticles = Math.max(0, this.activeParticles - 1);
        p.sprite.setVisible(false);
        continue;
      }
      const dragF = Math.max(0, 1 - p.drag * dt);
      p.vx *= dragF;
      p.vy *= dragF;
      p.sprite.x += p.vx * dt;
      p.sprite.y += p.vy * dt;
      if (p.spin) p.sprite.rotation += p.spin * dt;
      if (p.grow) {
        const w0 = p.sprite.displayWidth;
        const ratio = w0 > 0 ? p.sprite.displayHeight / w0 : 1;
        const s = Math.max(1, w0 + p.grow * dt);
        p.sprite.setDisplaySize(s, s * ratio);
      }
      p.sprite.setAlpha(Math.min(1, (p.life / p.maxLife) * 1.6));
    }
    const now = this.time.now;
    for (const r of this.residues) {
      if (!r.sprite.visible) continue;
      const left = r.until - now;
      if (left <= 0) r.sprite.setVisible(false);
      else r.sprite.setAlpha(r.maxAlpha * Math.min(1, left / 1400));
    }
  }

  // ---------- 标题装饰层 ----------
  private buildTitleOrbiters(): void {
    const kinds = ['enemy-chaser', 'enemy-brute', 'enemy-charger', 'enemy-splitter', 'enemy-skitter', 'enemy-spitter', 'enemy-aegis', 'enemy-summoner'];
    kinds.forEach((key, i) => {
      const sprite = this.add.sprite(0, 0, key).setDisplaySize(88, 88).setDepth(24).setAlpha(0.92);
      this.playAnim(sprite, key);
      this.titleOrbiters.push({
        sprite, radius: 235 + (i % 3) * 46, speed: 0.16 + (i % 4) * 0.035,
        phase: (i / kinds.length) * Math.PI * 2, bob: Math.random() * Math.PI * 2,
      });
    });
    for (let i = 0; i < 14; i++) {
      const gem = this.add.sprite(0, 0, 'gem').setDisplaySize(30, 30).setDepth(25);
      this.playAnim(gem, 'gem');
      this.titleOrbiters.push({
        sprite: gem, radius: 165 + (i % 4) * 38, speed: -0.24 - (i % 3) * 0.05,
        phase: (i / 14) * Math.PI * 2, bob: Math.random() * Math.PI * 2,
      });
    }
    const chest = this.add.sprite(0, 0, 'chest').setDisplaySize(96, 96).setDepth(24);
    this.playAnim(chest, 'chest');
    this.titleOrbiters.push({ sprite: chest, radius: 300, speed: 0.1, phase: 2.4, bob: 0 });
  }

  private playAnim(sprite: Phaser.GameObjects.Sprite, key: string): void {
    const animKey = `${key}-run`;
    if (this.anims.exists(animKey)) sprite.play(animKey, true);
    else if (key === 'gem' && this.anims.exists('gem-spin')) sprite.play('gem-spin', true);
    else if (key === 'chest' && this.anims.exists('chest-glow')) sprite.play('chest-glow', true);
  }

  /**
   * 帧动画真驱动：速度>阈值播 run，timeScale 随速度缩放；停下切 idle 呼吸。
   * 只在动画键变化时 play，避免每帧 play 重置帧。受击暂停期间不打扰。
   */
  private driveAnim(
    sprite: Phaser.GameObjects.Sprite, key: string, speed: number, baseSpeed: number,
  ): void {
    if (sprite.anims.isPaused) return;
    const moving = speed > 16;
    const want = moving ? `${key}-run` : `${key}-idle`;
    if (!this.anims.exists(want)) return;
    if (sprite.anims.currentAnim?.key !== want || !sprite.anims.isPlaying) {
      sprite.play(want, true);
    }
    sprite.anims.timeScale = moving
      ? Phaser.Math.Clamp(speed / baseSpeed, 0.55, 2.3)
      : 1;
  }

  enterTitle(): void {
    this.titleMode = true;
    this.clearEntities();
    this.playerSprite.setTexture(this.session.characterSprite).setDisplaySize(230, 230);
    this.driveAnim(this.playerSprite, this.session.characterSprite, 0, 220);
    this.playerSprite.setPosition(0, 0).setVisible(true).setAlpha(1).setFlipX(false);
    this.playerGlow.setPosition(0, 0).setDisplaySize(520, 520).setAlpha(0.2);
    this.playerShadow.setPosition(0, 92).setDisplaySize(150, 75).setAlpha(0.3);
    this.shieldRing.setAlpha(0);
    for (const o of this.titleOrbiters) o.sprite.setVisible(true);
    this.camCenter = { x: 0, y: this.isMobile() ? 150 : 105 };
    this.cameras.main.centerOn(0, this.camCenter.y);
    this.audioStopBoss();
  }

  private audioStopBoss(): void {
    this.session.audio.stopBossMusic();
  }

  resetRun(): void {
    this.titleMode = false;
    this.clearEntities();
    for (const o of this.titleOrbiters) o.sprite.setVisible(false);
    this.accumulator = 0;
    this.hitStopUntil = 0;
    this.deathFxDone = false;
    this.victoryFxDone = false;
    this.lastPhase = '';
    this.visualPos = { x: 0, y: 0 };
    this.visualVel = { x: 0, y: 0 };
    this.playerBob = 0;
    this.playerFlip = false;
    this.playerHurtUntil = 0;
    this.flameAcc = 0;
    this.camCenter = { x: 0, y: 0 };
    this.playerSprite.setTexture(this.session.characterSprite)
      .setDisplaySize(DISPLAY.player, DISPLAY.player).setVisible(true).setAlpha(1);
    this.playAnim(this.playerSprite, this.session.characterSprite);
    this.playerGlow.setDisplaySize(420, 420).setAlpha(0.17);
    this.playerShadow.setDisplaySize(112, 56).setAlpha(0.42);
    this.cameras.main.centerOn(0, 0);
    this.burst(0, 0, 60, 0x6ee7ff, 320, 0.7, 26);
    this.spawnRing(0, 0, 190, 0x6ee7ff, 0.5);
  }

  private clearEntities(): void {
    for (const map of [
      this.enemySprites, this.enemyShadows, this.projectileSprites,
      this.enemyProjSprites, this.gemSprites, this.chestSprites, this.wellSprites,
    ]) {
      for (const sprite of map.values()) sprite.destroy();
      map.clear();
    }
    for (const b of this.bladeSprites) b.destroy();
    this.bladeSprites = [];
    for (const d of this.deathFx) d.sprite.destroy();
    this.deathFx = [];
    for (const a of this.afterimages) a.destroy();
    this.afterimages = [];
    for (const p of this.particles) {
      p.active = false;
      p.sprite.setVisible(false);
    }
    this.activeParticles = 0;
    this.enemyAnim.clear();
    for (const r of this.residues) r.sprite.setVisible(false);
    for (const d of this.damagePool) {
      d.enemyId = -1;
      d.text.setVisible(false);
    }
    for (const b of this.gemBadges) b.setVisible(false);
    this.vacuumFromCluster.clear();
    this.chainLines = [];
    this.flashGate.clear();
    this.edgeGfx?.clear();
  }

  // ---------- 主循环 ----------
  update(time: number, deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000);
    this.updateFxDegrade(deltaMs);
    this.updateParallax(time / 1000);
    this.updateParticles(dt);
    this.updateDamageNumbers();

    if (this.titleMode && this.session.sim) {
      // 自愈兜底：有 sim 就不许停在标题模式（开局早于场景就绪等任何路径）
      this.resetRun();
    }
    if (this.titleMode || !this.session.sim) {
      this.updateTitle(time / 1000, dt);
      return;
    }

    const sim = this.session.sim;
    const state = sim.state;
    const ex = readStateEx(state);

    if (!this.session.paused && ex.phase !== 'levelup') {
      const hitStopped = time < this.hitStopUntil;
      if (!hitStopped) {
        this.accumulator += dt;
        if (this.accumulator >= STEP) {
          // 只在真要 step 的帧采样：hitstop/抉择/零步帧采样会吃掉 150ms 冲刺缓冲。
          // 抉择期喂中性输入保住 sim 的 30 秒兜底计数，不消费缓冲。
          const input = ex.phase === 'playing'
            ? this.session.input.sample()
            : { moveX: 0, moveY: 0, dash: false };
          const events: SimEvent[] = [];
          let steps = 0;
          while (this.accumulator >= STEP && steps < 5) {
            events.push(...sim.step(STEP, input));
            this.accumulator -= STEP;
            steps++;
          }
          if (steps === 5) this.accumulator = 0;
          this.lastSteps = steps;
          if (events.length > 0) this.session.dispatchEvents(events);
        }
      }
    }

    this.syncEntities(state, dt, time);
    this.updateCamera(state, dt);
    this.session.hud.update(state);

    // 残血心跳 + vignette 泛红涨幅（§6.3）
    const hpFrac = state.player.hp / Math.max(1, state.player.maxHp);
    if (this.vignetteFx) {
      this.vignetteFx.strength = hpFrac < 0.3 && ex.phase === 'playing' ? 0.6 : 0.38;
    }
    if (hpFrac < 0.3 && ex.phase === 'playing') {
      this.heartbeatAcc += dt;
      const interval = 0.7 + (hpFrac / 0.3) * 0.4;
      if (this.heartbeatAcc >= interval) {
        this.heartbeatAcc = 0;
        this.session.audio.heartbeat();
      }
    }

    if (this.debugEl) {
      this.debugAcc += dt;
      if (this.debugAcc > 0.25) {
        this.debugAcc = 0;
        const aliveParticles = this.particles.filter((p) => p.active).length;
        this.debugEl.textContent =
          `fps ${Math.round(this.game.loop.actualFps)} steps ${this.lastSteps} fx ${this.fxLevel}\n` +
          `enemies ${state.enemies.length} gems ${state.gems.length} particles ${aliveParticles}/${PARTICLE_BUDGET}\n` +
          `phase ${ex.phase} combo ${ex.combo} minAlive ${ex.minAlive}`;
        const w = window as unknown as { __animDebug?: unknown };
        w.__animDebug = {
          playerAnim: this.playerSprite.anims.currentAnim?.key ?? null,
          playerFrame: String(this.playerSprite.frame.name),
          playerPlaying: this.playerSprite.anims.isPlaying,
          playerTimeScale: this.playerSprite.anims.timeScale,
          playerFlip: this.playerSprite.flipX,
          enemyAnims: [...this.enemySprites.values()].slice(0, 12).map((sp) => ({
            tex: sp.texture.key,
            anim: sp.anims.currentAnim?.key ?? null,
            frame: String(sp.frame.name),
            playing: sp.anims.isPlaying,
            timeScale: Math.round(sp.anims.timeScale * 100) / 100,
            flip: sp.flipX,
            rot: Math.round(sp.rotation * 1000) / 1000,
            w: Math.round(sp.displayWidth),
            h: Math.round(sp.displayHeight),
          })),
          particles: aliveParticles,
          particleBudget: PARTICLE_BUDGET,
          fxLevel: this.fxLevel,
          fps: Math.round(this.game.loop.actualFps),
          combo: ex.combo,
        };
      }
    }
  }

  private updateTitle(t: number, dt: number): void {
    const breathe = Math.sin(t * 1.7);
    this.playerSprite.setDisplaySize(230 * (1 - breathe * 0.02), 230 * (1 + breathe * 0.035));
    this.playerSprite.y = Math.sin(t * 1.3) * 9;
    this.playerSprite.setRotation(Math.sin(t * 0.9) * 0.03);
    this.playerGlow.setAlpha(0.16 + Math.sin(t * 1.7) * 0.05);
    const orbitScale = Math.min(1, this.scale.width / 980);
    for (const o of this.titleOrbiters) {
      const a = o.phase + t * o.speed;
      o.sprite.x = Math.cos(a) * o.radius * orbitScale;
      o.sprite.y = Math.sin(a) * o.radius * 0.62 * orbitScale + Math.sin(t * 2 + o.bob) * 8;
      if ('setFlipX' in o.sprite) {
        (o.sprite as Phaser.GameObjects.Sprite).setFlipX(Math.cos(a + Math.PI / 2) * o.speed < 0);
      }
      const sq = Math.sin(t * 3.4 + o.bob * 3);
      const base = o.sprite.texture.key === 'gem' ? 30 : o.sprite.texture.key === 'chest' ? 96 : 88;
      o.sprite.setDisplaySize(base * (1 - sq * 0.045), base * (1 + sq * 0.06));
      o.sprite.setRotation(Math.sin(t * 2.2 + o.bob) * 0.05);
    }
    if (Math.random() < dt * 6) {
      const a = Math.random() * Math.PI * 2;
      const r = 150 + Math.random() * 260;
      this.spawnParticle(
        Math.cos(a) * r, Math.sin(a) * r * 0.62, 0, -26 - Math.random() * 30,
        1.6, 12 + Math.random() * 14, Math.random() < 0.6 ? 0x6ee7ff : 0xffd75d,
        { drag: 0, alpha: 0.8, prio: 0 },
      );
    }
  }

  private updateCamera(state: GameState, dt: number): void {
    const p = state.player;
    const input = this.session.input.peekMove();
    const targetLook = { x: input.moveX * 70, y: input.moveY * 70 };
    const lookK = Math.min(1, dt * 4);
    this.lookAhead.x += (targetLook.x - this.lookAhead.x) * lookK;
    this.lookAhead.y += (targetLook.y - this.lookAhead.y) * lookK;
    const tx = p.pos.x + this.lookAhead.x;
    const ty = p.pos.y + this.lookAhead.y;
    const k = Math.min(1, dt * 7);
    this.camCenter.x += (tx - this.camCenter.x) * k;
    this.camCenter.y += (ty - this.camCenter.y) * k;
    this.cameras.main.centerOn(this.camCenter.x, this.camCenter.y);
  }

  // ---------- 实体同步 ----------
  private syncEntities(state: GameState, dt: number, time: number): void {
    const ex = readStateEx(state);
    const p = state.player;

    // 玩家视觉平滑（加速 1800 / 减速 2200，只影响表现）
    const dx = p.pos.x - this.visualPos.x;
    const dy = p.pos.y - this.visualPos.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 240) {
      this.visualPos = { x: p.pos.x, y: p.pos.y };
    } else {
      // 视觉位置贴判定：目标速度 = 玩家真实速度（前馈）+ 偏差*8，
      // 加速 6000/减速 14000 不对称：冲刺滞后 ≤5px、结束反超 ≤6px
      // （旧 dx*14 冲刺 520px/s 稳态落后约 37px）；<2px 且近静止吸附不漂。
      if (dist < 2 && Math.hypot(p.vel.x, p.vel.y) < 30) {
        this.visualPos = { x: p.pos.x, y: p.pos.y };
        this.visualVel = { x: 0, y: 0 };
      } else {
        const desX = p.vel.x + dx * 8;
        const desY = p.vel.y + dy * 8;
        const accel = Math.hypot(desX, desY) > Math.hypot(this.visualVel.x, this.visualVel.y)
          ? 6000 : 14000;
        this.visualVel.x += Phaser.Math.Clamp(desX - this.visualVel.x, -accel * dt, accel * dt);
        this.visualVel.y += Phaser.Math.Clamp(desY - this.visualVel.y, -accel * dt, accel * dt);
      }
      this.visualPos.x += this.visualVel.x * dt;
      this.visualPos.y += this.visualVel.y * dt;
    }
    const speed = Math.hypot(p.vel.x, p.vel.y);
    const dying = ex.phase === 'dying' || ex.phase === 'dead';
    const moving = speed > 16 && ex.phase === 'playing';
    // 走路相位按移动距离推进：跑多快起伏多快；停下相位冻结、切呼吸
    if (moving) this.playerBob += speed * dt * 0.052;
    const bobSin = Math.sin(this.playerBob);
    const idleSin = Math.sin(time * 0.0026);
    const bobY = moving ? -Math.abs(Math.cos(this.playerBob)) * 7 : idleSin * 2.5;
    const squashY = moving ? 1 + bobSin * 0.055 : 1 + idleSin * 0.028;
    const squashX = moving ? 1 - bobSin * 0.04 : 1 - idleSin * 0.02;
    // 朝向翻转带死区：纯上下移动不乱翻
    if (Math.abs(p.vel.x) > 26) this.playerFlip = p.vel.x < 0;
    const tilt = Phaser.Math.Clamp(p.vel.x / 220, -1, 1) * 0.13
      + (moving ? bobSin * 0.035 : idleSin * 0.012);
    const hurtNow = time < this.playerHurtUntil;
    const jitterX = hurtNow ? (Math.random() - 0.5) * 7 : 0;
    const jitterY = hurtNow ? (Math.random() - 0.5) * 7 : 0;
    if (!dying) {
      this.driveAnim(this.playerSprite, this.session.characterSprite, moving ? speed : 0, p.stats?.moveSpeed || 220);
    }
    this.playerSprite
      .setPosition(this.visualPos.x + jitterX, this.visualPos.y + bobY + jitterY)
      .setDisplaySize(DISPLAY.player * (dying ? 1.25 : squashX), DISPLAY.player * (dying ? 1.25 : squashY))
      .setRotation(tilt)
      .setFlipX(this.playerFlip)
      .setDepth(30 + this.visualPos.y * 0.001);
    if (hurtNow) this.playerSprite.setTintFill(0xffffff);
    else this.playerSprite.clearTint();
    const invuln = state.time < p.invulnUntil;
    this.playerSprite.setAlpha(invuln && ex.phase === 'playing' && !hurtNow ? 0.55 + Math.sin(time * 0.05) * 0.25 : 1);
    // 影子随起伏缩放：跳起影子变小变淡
    const lift = moving ? Math.abs(Math.cos(this.playerBob)) : 0;
    this.playerShadow.setPosition(this.visualPos.x, this.visualPos.y + 40)
      .setDisplaySize(112 * (1 - lift * 0.18), 56 * (1 - lift * 0.18))
      .setAlpha(0.42 - lift * 0.13);
    const breathe = 1 + Math.sin(time * 0.0028) * 0.06;
    // 连杀火焰：连杀越高火越旺、光晕越偏橙金
    const combo = ex.combo;
    const flameTier = combo >= 200 ? 4 : combo >= 100 ? 3 : combo >= 50 ? 2 : combo >= 25 ? 1 : combo >= 10 ? 0.5 : 0;
    this.playerGlow
      .setPosition(this.visualPos.x, this.visualPos.y)
      .setDisplaySize(420 * breathe * (1 + flameTier * 0.07), 420 * breathe * (1 + flameTier * 0.07))
      .setTint(flameTier >= 3 ? 0xffb03a : flameTier >= 1 ? 0xffd75d : 0x6ee7ff)
      .setAlpha(0.17 + flameTier * 0.035);
    if (flameTier > 0 && ex.phase === 'playing') {
      this.flameAcc += dt * (16 + flameTier * 22) * this.fxScale(1);
      while (this.flameAcc >= 1) {
        this.flameAcc -= 1;
        const fx = this.visualPos.x + (Math.random() - 0.5) * 52;
        const fy = this.visualPos.y + 34 + Math.random() * 10;
        this.spawnParticle(fx, fy, -p.vel.x * 0.22 + (Math.random() - 0.5) * 36,
          -95 - Math.random() * 90 - flameTier * 26,
          0.42 + Math.random() * 0.25, 30 + flameTier * 11 + Math.random() * 16,
          flameTier >= 3 ? 0xffd75d : 0xff9d5c,
          { drag: 0.6, grow: -46, alpha: 0.85, depth: 29, prio: 1 });
        // 火焰舌贴图单独一层（池里贴图轮换，火焰靠 spawn 后换贴图）
        const last = this.particles[(this.particleCursor + PARTICLE_BUDGET - 1) % PARTICLE_BUDGET];
        if (last.active && this.textures.exists('fx-flame')) {
          last.sprite.setTexture('fx-flame')
            .setDisplaySize(34 + flameTier * 12, 52 + flameTier * 18)
            .setRotation((Math.random() - 0.5) * 0.5);
        }
      }
    }
    // 护盾光环（守卫）
    const shieldTarget = ex.shieldUp ? 0.42 : 0;
    this.shieldRing
      .setPosition(this.visualPos.x, this.visualPos.y)
      .setRotation(time * 0.0012)
      .setAlpha(Phaser.Math.Linear(this.shieldRing.alpha, shieldTarget, Math.min(1, dt * 8)));

    // 移动尘土 + 冲刺残影
    if (speed > 60 && ex.phase === 'playing') {
      this.dustAcc += dt * 8;
      while (this.dustAcc >= 1) {
        this.dustAcc -= 1;
        this.spawnParticle(
          this.visualPos.x + (Math.random() - 0.5) * 30,
          this.visualPos.y + 38,
          -p.vel.x * 0.12 + (Math.random() - 0.5) * 40,
          26 + Math.random() * 30,
          0.5, 15, 0x8fb8e8, { alpha: 0.4, depth: 18, prio: 0 },
        );
      }
    }
    if (speed > 400 && time - this.afterimageAt > 32) {
      this.afterimageAt = time;
      const ghost = this.add.sprite(this.visualPos.x, this.visualPos.y, this.session.characterSprite)
        .setDisplaySize(DISPLAY.player, DISPLAY.player)
        .setFrame(this.playerSprite.frame)
        .setFlipX(this.playerSprite.flipX)
        .setTint(0x6ee7ff).setAlpha(0.45).setDepth(28);
      this.afterimages.push(ghost);
      this.tweens.add({
        targets: ghost, alpha: 0, duration: 260,
        onComplete: () => {
          ghost.destroy();
          this.afterimages = this.afterimages.filter((a) => a !== ghost);
        },
      });
    }

    this.syncEnemies(state, time, dt);
    this.syncProjectiles(state);
    this.syncGems(state, time);
    this.syncChestsAndWells(state, time);
    this.syncBlades(state, ex, time);
    this.drawOverlay(state, ex, time);
    this.drawChains(time);

    // 死亡演出帧
    const now = this.time.now;
    this.deathFx = this.deathFx.filter((d) => {
      if (now > d.until) {
        d.sprite.destroy();
        return false;
      }
      d.sprite.x += d.vx * dt;
      d.sprite.y += d.vy * dt;
      d.vx *= Math.max(0, 1 - 3.2 * dt);
      d.vy *= Math.max(0, 1 - 3.2 * dt);
      d.sprite.rotation += d.spin * dt;
      const ds = d.sprite.displayWidth + d.grow * dt;
      d.sprite.setDisplaySize(ds, ds);
      return true;
    });

    if (ex.phase === 'dying' && !this.deathFxDone) {
      this.deathFxDone = true;
      const deathKey = `${this.session.characterSprite}-death`;
      if (this.textures.exists(deathKey) && this.anims.exists(`${deathKey}-anim`)) {
        this.playerSprite.anims.pause();
        this.playerSprite.setTexture(deathKey);
        this.playerSprite.play(`${deathKey}-anim`);
      }
      this.burst(p.pos.x, p.pos.y, 140, 0x6ee7ff, 420, 1.1, 30, 50, 2);
      this.burst(p.pos.x, p.pos.y, 60, 0xffd75d, 300, 1.3, 24, 50, 2);
      this.spawnRing(p.pos.x, p.pos.y, 320, 0x6ee7ff, 0.8);
      this.cameras.main.shake(350, 0.012);
    }
    if (ex.phase === 'victory' && !this.victoryFxDone) {
      this.victoryFxDone = true;
      this.victoryRain(p.pos.x, p.pos.y);
    }
    this.lastPhase = ex.phase;
  }

  private victoryRain(x: number, y: number): void {
    for (let i = 0; i < 5; i++) {
      this.time.delayedCall(i * 260, () => {
        const ox = x + (Math.random() - 0.5) * 700;
        const oy = y - 260 - Math.random() * 160;
        const colors = [0x6ee7ff, 0xffd75d, 0x7dffb2, 0xff5d8f, 0xb45dff];
        this.burst(ox, oy, 90, colors[i % colors.length], 380, 1.4, 26, 52, 2);
        this.spawnRing(ox, oy, 240, colors[i % colors.length], 0.7);
      });
    }
    for (let i = 0; i < 220; i++) {
      this.spawnParticle(
        x + (Math.random() - 0.5) * 1100, y - 420 - Math.random() * 300,
        (Math.random() - 0.5) * 60, 130 + Math.random() * 160,
        2.6, 13 + Math.random() * 12, Math.random() < 0.5 ? 0xffd75d : 0x6ee7ff,
        { drag: 0, alpha: 0.95, depth: 52 },
      );
    }
  }

  private enemyKey(kind: string): string {
    return kind === 'boss' ? 'boss-eclipse' : `enemy-${kind}`;
  }

  private syncEnemies(state: GameState, time: number, dt: number): void {
    const seen = new Set<number>();
    const view = this.cameras.main.worldView;
    const margin = 190;
    for (const e of state.enemies) {
      seen.add(e.id);
      let sprite = this.enemySprites.get(e.id);
      if (!sprite) {
        sprite = this.add.sprite(e.pos.x, e.pos.y, this.enemyKey(e.kind)).setDepth(26);
        this.playAnim(sprite, this.enemyKey(e.kind));
        this.enemySprites.set(e.id, sprite);
        const shadow = this.add.image(e.pos.x, e.pos.y + 26, 'fx-shadow')
          .setAlpha(0.3).setDepth(14);
        this.enemyShadows.set(e.id, shadow);
        this.enemyAnim.set(e.id, {
          phase: (e.id * 2.39996) % (Math.PI * 2), // 黄金角错相位
          bornAt: time, flip: false, hurtTex: false,
        });
        if (e.kind === 'boss') this.lastBossPos = { x: e.pos.x, y: e.pos.y };
      }
      const anim = this.enemyAnim.get(e.id)!;
      if (e.kind === 'boss') this.lastBossPos = { x: e.pos.x, y: e.pos.y };
      const base = DISPLAY[e.kind] ?? 72;
      const size = e.elite ? base * 1.7 : base;
      // 屏外剔除：300 只怪只画看得见的，省渲染也防动画池空转
      const onScreen = e.pos.x > view.x - margin && e.pos.x < view.x + view.width + margin
        && e.pos.y > view.y - margin && e.pos.y < view.y + view.height + margin;
      const shadow = this.enemyShadows.get(e.id);
      if (!onScreen) {
        sprite.setVisible(false);
        shadow?.setVisible(false);
        continue;
      }
      sprite.setVisible(true);
      shadow?.setVisible(true);
      // 受击闪烁节流：每只怪最多 70ms 白闪 / 260ms 一次。
      // 后期命中率极高，不节流 Boss 和精英会常年顶着白色受击图 = 红白糊块。
      const rawFlash = state.time < e.flashUntil;
      let gate = this.flashGate.get(e.id);
      if (!gate) { gate = { until: 0, nextAt: 0 }; this.flashGate.set(e.id, gate); }
      if (rawFlash && time >= gate.nextAt) {
        gate.until = time + 70;
        gate.nextAt = time + 260;
      }
      const flash = time < gate.until;
      const hurtKey = `${this.enemyKey(e.kind)}-hurt`;
      const sheetKey = this.enemyKey(e.kind);
      // 受击帧：先暂停帧动画再换 hurt 图，否则下一动画帧立刻把图换回去（旧 bug：白闪几乎看不见）
      const useHurtTex = flash && e.kind !== 'boss' && this.textures.exists(hurtKey);
      if (useHurtTex && !anim.hurtTex) {
        anim.hurtTex = true;
        sprite.anims.pause();
        sprite.setTexture(hurtKey);
      } else if (!useHurtTex && anim.hurtTex) {
        anim.hurtTex = false;
        sprite.setTexture(sheetKey);
        const cur = sprite.anims.currentFrame;
        if (cur) sprite.setFrame(cur.frame);
        sprite.anims.resume();
      }
      // --- 程序动画：相位按移动距离推进，速度挂钩帧率/起伏/挤压 ---
      const eSpeed = Math.hypot(e.vel.x, e.vel.y);
      const baseSpeed = ENEMY_BASE_SPEED[e.kind] ?? 120;
      const speedFrac = Phaser.Math.Clamp(eSpeed / baseSpeed, 0, 1.6);
      if (eSpeed > 16) anim.phase += eSpeed * dt * (e.kind === 'boss' || e.kind === 'brute' ? 0.03 : 0.055);
      const ph = anim.phase;
      const idleSin = Math.sin(time * 0.0024 + ph);
      const amp = e.kind === 'boss' ? 0.02 : e.kind === 'brute' ? 0.032 : 0.05;
      let bobY = eSpeed > 16 ? -Math.abs(Math.cos(ph)) * size * amp * Math.min(1, speedFrac + 0.3)
        : idleSin * size * 0.016;
      let squashY = eSpeed > 16 ? 1 + Math.sin(ph) * (e.kind === 'boss' ? 0.03 : 0.06) * Math.min(1, speedFrac + 0.25)
        : 1 + idleSin * 0.026;
      let squashX = 1 - (squashY - 1) * 0.75;
      // 蓄力冲锋：下蹲蓄势 + 抖动预警；冲刺中拉伸
      if (e.charging) {
        squashY *= 0.86; squashX *= 1.13; bobY += size * 0.05;
      } else if (eSpeed > baseSpeed * 1.7) {
        squashY *= 0.94; squashX *= 1.1;
      }
      if (flash) { squashX *= 1.16; squashY *= 0.84; } // 受击压扁
      // 出生弹跳：0.3→1.08→1（easeOutBack），精英/Boss 更慢更重
      const bornAge = (time - anim.bornAt) / (e.kind === 'boss' ? 520 : e.elite ? 320 : 190);
      let pop = 1;
      if (bornAge < 1) {
        const t = Math.max(0, bornAge);
        pop = 0.3 + 0.7 * (1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2));
      }
      // 朝向翻转死区
      if (Math.abs(e.vel.x) > 22) anim.flip = e.vel.x < 0;
      const tilt = Phaser.Math.Clamp(e.vel.x / baseSpeed, -1, 1) * (e.kind === 'boss' ? 0.05 : 0.11)
        + (eSpeed > 16 ? Math.sin(ph) * 0.04 : idleSin * 0.014)
        + (e.charging ? (Math.random() - 0.5) * 0.05 : 0);
      const jitter = flash ? size * 0.045 : e.charging ? size * 0.02 : 0;
      this.driveAnim(sprite, sheetKey, eSpeed, baseSpeed);
      // Boss/精英压在小怪之上，玩家（30）永远最上
      const depth = e.kind === 'boss' ? 28.4 + e.pos.y * 0.0004
        : e.elite ? 27.6 + e.pos.y * 0.0006
        : 26 + e.pos.y * 0.001;
      sprite
        .setPosition(e.pos.x + (jitter ? (Math.random() - 0.5) * jitter * 2 : 0),
          e.pos.y + bobY + (jitter ? (Math.random() - 0.5) * jitter : 0))
        .setDisplaySize(size * squashX * pop, size * squashY * pop)
        .setRotation(tilt)
        .setFlipX(anim.flip)
        .setDepth(depth);
      if (flash && e.kind === 'boss') sprite.setTintFill(0xff8f8f); // Boss 受击泛红闪
      else if (flash && !useHurtTex) sprite.setTintFill(0xffffff);
      else if (e.elite) sprite.setTint(0xffe9a8);
      else if (e.kind === 'aegis') sprite.setTint(0xa9c2ff); // 护盾者偏钢蓝，和玩家骑士拉开
      else sprite.clearTint();
      const lift = eSpeed > 16 ? Math.abs(Math.cos(ph)) : 0;
      shadow?.setPosition(e.pos.x, e.pos.y + size * 0.36)
        .setDisplaySize(size * 0.82 * (1 - lift * 0.16) * pop, size * 0.4 * (1 - lift * 0.16) * pop)
        .setAlpha(0.3 - lift * 0.09);
      // 减速 tint 提示
      if (!flash && state.time < e.slowUntil) sprite.setTint(0x9fd8ff);
    }
    for (const [id, sprite] of this.enemySprites) {
      if (!seen.has(id)) {
        sprite.destroy();
        this.enemySprites.delete(id);
        this.enemyShadows.get(id)?.destroy();
        this.enemyShadows.delete(id);
        this.flashGate.delete(id);
        this.enemyAnim.delete(id);
      }
    }
    this.drawEdgeIndicators(state);
  }

  /** 屏外怪方向指示：屏边小三角，精英/Boss/蓄力冲锋者优先，普通怪按近远取舍。 */
  private drawEdgeIndicators(state: GameState): void {
    const g = this.edgeGfx;
    g.clear();
    if (this.titleMode) return;
    const cam = this.cameras.main;
    const view = cam.worldView;
    const p = state.player;
    const off: { e: EnemyState; d: number; prio: number }[] = [];
    for (const e of state.enemies) {
      if (e.pos.x >= view.x && e.pos.x <= view.x + view.width
        && e.pos.y >= view.y && e.pos.y <= view.y + view.height) continue;
      const prio = e.kind === 'boss' ? 3 : e.elite ? 2 : e.charging ? 1 : 0;
      off.push({ e, d: Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y), prio });
    }
    const targets: { x: number; y: number; color: number; label: string }[] = [
      ...state.chests.map((c) => ({ x: c.pos.x, y: c.pos.y, color: 0xffd75d, label: 'chest' })),
      ...(state.eventPickup
        ? [{ x: state.eventPickup.pos.x, y: state.eventPickup.pos.y, color: 0x7dffb2, label: 'fountain' }]
        : []),
    ].filter((tg) => tg.x < view.x || tg.x > view.x + view.width || tg.y < view.y || tg.y > view.y + view.height);
    if (off.length === 0 && targets.length === 0) return;
    off.sort((a, b) => b.prio - a.prio || a.d - b.d);
    const w = this.scale.width;
    const h = this.scale.height;
    const cx = w / 2;
    const cy = h / 2;
    const inset = 26;
    for (const { e, d, prio } of off.slice(0, 42)) {
      const sx = (e.pos.x - view.x) * cam.zoom;
      const sy = (e.pos.y - view.y) * cam.zoom;
      const dx = sx - cx;
      const dy = sy - cy;
      const t = Math.min(
        dx !== 0 ? (cx - inset) / Math.abs(dx) : Infinity,
        dy !== 0 ? (cy - inset) / Math.abs(dy) : Infinity,
      );
      const ex = cx + dx * t;
      const ey = cy + dy * t;
      const a = Math.atan2(dy, dx);
      const s = prio >= 2 ? 13 : 9;
      const alpha = Phaser.Math.Clamp(1.15 - d / 1400, 0.3, 0.92);
      g.fillStyle(ENEMY_COLOR[e.kind] ?? 0xff5d8f, alpha);
      g.fillTriangle(
        ex + Math.cos(a) * s, ey + Math.sin(a) * s,
        ex + Math.cos(a + 2.5) * s * 0.75, ey + Math.sin(a + 2.5) * s * 0.75,
        ex + Math.cos(a - 2.5) * s * 0.75, ey + Math.sin(a - 2.5) * s * 0.75,
      );
      if (prio >= 2) {
        g.lineStyle(2, 0xffd75d, alpha);
        g.strokeCircle(ex, ey, s + 4);
      }
    }
    // 宝箱/喷泉屏边箭头：金色大箭头+呼吸圈，屏外也能找到
    const pulse = 0.75 + Math.sin(this.time.now * 0.006) * 0.25;
    for (const tg of targets) {
      const sx = (tg.x - view.x) * cam.zoom;
      const sy = (tg.y - view.y) * cam.zoom;
      const dx = sx - cx;
      const dy = sy - cy;
      const tt = Math.min(
        dx !== 0 ? (cx - 34) / Math.abs(dx) : Infinity,
        dy !== 0 ? (cy - 34) / Math.abs(dy) : Infinity,
      );
      const ex = cx + dx * tt;
      const ey = cy + dy * tt;
      const a = Math.atan2(dy, dx);
      const s = 17;
      g.fillStyle(tg.color, pulse);
      g.fillTriangle(
        ex + Math.cos(a) * s, ey + Math.sin(a) * s,
        ex + Math.cos(a + 2.5) * s * 0.8, ey + Math.sin(a + 2.5) * s * 0.8,
        ex + Math.cos(a - 2.5) * s * 0.8, ey + Math.sin(a - 2.5) * s * 0.8,
      );
      g.lineStyle(2.5, tg.color, pulse);
      g.strokeCircle(ex, ey, s + 7);
      g.fillStyle(0x0a0e24, 0.85);
      g.fillCircle(ex, ey, 7);
      g.fillStyle(tg.color, 1);
      g.fillCircle(ex, ey, 4);
    }
  }

  private syncProjectiles(state: GameState): void {
    const seen = new Set<number>();
    for (const pr of state.projectiles as ProjectileState[]) {
      seen.add(pr.id);
      let sprite = this.projectileSprites.get(pr.id);
      const def = PROJECTILE_TEX[pr.kind] ?? PROJECTILE_TEX.star;
      if (!sprite) {
        sprite = this.add.image(pr.pos.x, pr.pos.y, def.key)
          .setDepth(38).setBlendMode(Phaser.BlendModes.ADD);
        this.projectileSprites.set(pr.id, sprite);
      }
      sprite.setPosition(pr.pos.x, pr.pos.y)
        .setDisplaySize(def.size * 1.5, def.size)
        .setRotation(pr.angle);
      if (Math.random() < 0.55) {
        this.spawnParticle(
          pr.pos.x, pr.pos.y, -pr.vel.x * 0.05, -pr.vel.y * 0.05,
          0.22, 13, pr.kind === 'comet' || pr.kind === 'smallComet' ? 0x7dffb2 : 0xfff3c4,
          { alpha: 0.75, depth: 37, prio: 0 },
        );
      }
    }
    for (const [id, sprite] of this.projectileSprites) {
      if (!seen.has(id)) {
        sprite.destroy();
        this.projectileSprites.delete(id);
      }
    }

    const seenE = new Set<number>();
    for (const pr of state.enemyProjectiles) {
      seenE.add(pr.id);
      let sprite = this.enemyProjSprites.get(pr.id);
      if (!sprite) {
        sprite = this.add.image(pr.pos.x, pr.pos.y, 'fx-dark-bullet')
          .setDepth(38).setBlendMode(Phaser.BlendModes.ADD);
        this.enemyProjSprites.set(pr.id, sprite);
      }
      sprite.setPosition(pr.pos.x, pr.pos.y)
        .setDisplaySize(46, 34)
        .setRotation(Math.atan2(pr.vel.y, pr.vel.x));
    }
    for (const [id, sprite] of this.enemyProjSprites) {
      if (!seenE.has(id)) {
        sprite.destroy();
        this.enemyProjSprites.delete(id);
      }
    }
  }

  private syncGems(state: GameState, time: number): void {
    const p = state.player;
    const vacuuming = time < this.vacuumUntil;
    if (!vacuuming && this.vacuumFromCluster.size > 0) this.vacuumFromCluster.clear();
    // 聚类合并：600 颗顶格时一堆宝石只画一颗大的 + 数量角标，不再满屏碎点
    interface Cluster { x: number; y: number; w: number; count: number; value: number; big: boolean }
    const clusters = new Map<string, Cluster>();
    for (const gem of state.gems as GemState[]) {
      const key = `${Math.floor(gem.pos.x / GEM_CELL)},${Math.floor(gem.pos.y / GEM_CELL)}`;
      let c = clusters.get(key);
      if (!c) { c = { x: 0, y: 0, w: 0, count: 0, value: 0, big: false }; clusters.set(key, c); }
      const wgt = Math.max(1, gem.value);
      c.x += gem.pos.x * wgt;
      c.y += gem.pos.y * wgt;
      c.w += wgt;
      c.count += 1;
      c.value += gem.value;
      c.big = c.big || gem.big;
    }
    const list = [...clusters.entries()]
      .map(([key, c]) => ({ key, ...c, x: c.x / c.w, y: c.y / c.w }))
      .sort((a, b) =>
        Math.hypot(a.x - p.pos.x, a.y - p.pos.y) - Math.hypot(b.x - p.pos.x, b.y - p.pos.y))
      .slice(0, GEM_RENDER_CAP);
    const seen = new Set<string>();
    let badgeIdx = 0;
    for (const c of list) {
      seen.add(c.key);
      let sprite = this.gemSprites.get(c.key);
      if (!sprite) {
        sprite = this.add.sprite(c.x, c.y, 'gem').setDepth(20);
        this.playAnim(sprite, 'gem');
        this.gemSprites.set(c.key, sprite);
      }
      // 大小随总价值涨：单颗 26，一堆封顶约 58
      const size = Math.min(58, DISPLAY.gem + 7 * Math.log2(1 + c.value));
      let x = c.x;
      let y = c.y + Math.sin(time * 0.004 + c.x * 0.01) * 3;
      if (vacuuming) {
        let from = this.vacuumFromCluster.get(c.key);
        if (!from) { from = { x: c.x, y: c.y }; this.vacuumFromCluster.set(c.key, from); }
        const t = Phaser.Math.Clamp(1 - (this.vacuumUntil - time) / 850, 0, 1);
        const ease = t * t * (3 - 2 * t);
        x = Phaser.Math.Linear(from.x, p.pos.x, ease);
        y = Phaser.Math.Linear(from.y, p.pos.y, ease) - Math.sin(ease * Math.PI) * 46;
        for (let k = 0; k < 2; k++) {
          this.spawnParticle(x + (Math.random() - 0.5) * 14, y + (Math.random() - 0.5) * 14,
            (p.pos.x - x) * 1.4, (p.pos.y - y) * 1.4,
            0.34, 15 + Math.random() * 9, k ? 0xd8ffe6 : 0x7dffb2,
            { alpha: 0.9, depth: 21, prio: 1 });
        }
      }
      sprite.setPosition(x, y).setDisplaySize(size * (1 + Math.sin(time * 0.006 + c.x) * 0.08),
          size * (1 - Math.sin(time * 0.006 + c.x) * 0.08))
        .setDepth(20 + y * 0.0005);
      // 磁吸范围内的宝石拖出光尾，指向玩家
      const gemDist = Math.hypot(c.x - p.pos.x, c.y - p.pos.y);
      if (!vacuuming && gemDist < 230 && gemDist > 40 && Math.random() < 0.35 * this.fxScale(0)) {
        this.spawnParticle(x, y, (p.pos.x - x) * 0.9, (p.pos.y - y) * 0.9,
          0.3, 12, 0x7dffb2, { alpha: 0.75, depth: 19, prio: 0 });
      }
      if (c.big || c.value >= 10) sprite.setTint(0xd8ffe6);
      else sprite.clearTint();
      // 数量角标：一堆 ≥3 颗才标
      if (c.count >= 3 && badgeIdx < this.gemBadges.length) {
        const badge = this.gemBadges[badgeIdx++];
        badge.setPosition(x + size * 0.42, y - size * 0.42)
          .setText(`×${c.count}`).setVisible(true);
      }
    }
    for (let i = badgeIdx; i < this.gemBadges.length; i++) {
      if (this.gemBadges[i].visible) this.gemBadges[i].setVisible(false);
    }
    for (const [key, sprite] of this.gemSprites) {
      if (!seen.has(key)) {
        // 靠近玩家消失多半是被拾取，留一颗飞向经验条的残影
        if (Math.hypot(sprite.x - p.pos.x, sprite.y - p.pos.y) < 180) {
          this.spawnParticle(sprite.x, sprite.y, 0, -190, 0.42, 16, 0x7dffb2,
            { drag: 0.4, alpha: 0.9, depth: 21, prio: 0 });
        }
        sprite.destroy();
        this.gemSprites.delete(key);
      }
    }
  }
  private syncChestsAndWells(state: GameState, time: number): void {
    const seen = new Set<number>();
    for (const chest of state.chests) {
      seen.add(chest.id);
      let sprite = this.chestSprites.get(chest.id);
      if (!sprite) {
        sprite = this.add.sprite(chest.pos.x, chest.pos.y, 'chest').setDepth(24);
        this.playAnim(sprite, 'chest');
        this.chestSprites.set(chest.id, sprite);
        this.spawnRing(chest.pos.x, chest.pos.y, 110, 0xffd75d, 0.55);
        this.burst(chest.pos.x, chest.pos.y, 36, 0xffd75d, 240, 0.8, 22);
      }
      const bob = Math.sin(time * 0.0035 + chest.id) * 5;
      sprite.setPosition(chest.pos.x, chest.pos.y + bob)
        .setDisplaySize(DISPLAY.chest, DISPLAY.chest);
      if (Math.random() < 0.3) {
        this.spawnParticle(
          chest.pos.x + (Math.random() - 0.5) * 60, chest.pos.y + 26,
          0, -70 - Math.random() * 60, 0.8, 13, 0xffd75d, { alpha: 0.85, depth: 23, prio: 0 },
        );
      }
    }
    for (const [id, sprite] of this.chestSprites) {
      if (!seen.has(id)) {
        sprite.destroy();
        this.chestSprites.delete(id);
      }
    }

    const seenW = new Set<number>();
    for (const well of state.wells) {
      seenW.add(well.id);
      let sprite = this.wellSprites.get(well.id);
      if (!sprite) {
        sprite = this.add.image(well.pos.x, well.pos.y, 'fx-gravity-well')
          .setDepth(22).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.92);
        this.wellSprites.set(well.id, sprite);
      }
      sprite.setPosition(well.pos.x, well.pos.y)
        .setDisplaySize(well.radius * 2, well.radius * 2)
        .setRotation(time * (well.evolved ? -0.0022 : -0.0016));
      if (Math.random() < 0.8) {
        const a = Math.random() * Math.PI * 2;
        const r = well.radius * (0.7 + Math.random() * 0.4);
        this.spawnParticle(
          well.pos.x + Math.cos(a) * r, well.pos.y + Math.sin(a) * r,
          -Math.cos(a) * 190, -Math.sin(a) * 190,
          0.5, 15, 0x9d5dff, { alpha: 0.85, depth: 23, prio: 0 },
        );
      }
    }
    for (const [id, sprite] of this.wellSprites) {
      if (!seenW.has(id)) {
        sprite.destroy();
        this.wellSprites.delete(id);
      }
    }
  }

  private syncBlades(
    state: GameState,
    ex: ReturnType<typeof readStateEx>,
    time: number,
  ): void {
    const bladesWeapon = ex.weapons.find((w) => w.id === 'blades');
    const p = state.player;
    if (!bladesWeapon) {
      for (const b of this.bladeSprites) b.setVisible(false);
      return;
    }
    const evolved = bladesWeapon.evolved;
    const count = evolved ? 8 : Math.min(4, 1 + bladesWeapon.level);
    while (this.bladeSprites.length < count) {
      const blade = this.add.image(0, 0, 'fx-blade')
        .setDepth(36).setBlendMode(Phaser.BlendModes.ADD);
      this.bladeSprites.push(blade);
    }
    const areaMul = 1 + (ex.passives.find((x) => x.id === 'spread')?.level ?? 0) * 0.12;
    this.bladeSprites.forEach((blade, i) => {
      if (i >= count) {
        blade.setVisible(false);
        return;
      }
      const ring = evolved && i >= 4 ? 1 : 0;
      const inRing = evolved ? i % 4 : i;
      const ringCount = evolved ? 4 : count;
      const radius = (evolved ? (ring === 0 ? 110 : 175) : 95 + bladesWeapon.level * 8) * areaMul;
      const a = ex.bladeAngle * (ring === 1 ? -0.82 : 1) + (inRing / ringCount) * Math.PI * 2;
      const x = p.pos.x + Math.cos(a) * radius;
      const y = p.pos.y + Math.sin(a) * radius;
      blade.setVisible(true)
        .setPosition(x, y)
        .setDisplaySize(evolved ? 62 : 54, evolved ? 62 : 54)
        .setRotation(a + time * 0.012);
      if (Math.random() < 0.5) {
        this.spawnParticle(x, y, 0, 0, 0.26, 14, 0x6ee7ff, { alpha: 0.7, depth: 35, prio: 0 });
      }
    });
    if (evolved) {
      // 星环圣域减速圈
      this.overlay.lineStyle(3, 0x6ee7ff, 0.28);
      this.overlay.strokeCircle(p.pos.x, p.pos.y, 175 * areaMul);
    }
  }

  private drawOverlay(
    state: GameState,
    ex: ReturnType<typeof readStateEx>,
    time: number,
  ): void {
    const g = this.overlay;
    g.clear();
    const p = state.player;

    const view = this.cameras.main.worldView;
    for (const e of state.enemies) {
      if (e.pos.x < view.x - 220 || e.pos.x > view.x + view.width + 220
        || e.pos.y < view.y - 220 || e.pos.y > view.y + view.height + 220) continue;
      const base = DISPLAY[e.kind] ?? 72;
      const size = e.elite ? base * 1.7 : base;
      if (e.kind === 'boss') {
        // Boss 脚下红光晕：怪堆里也能一眼定位
        g.fillStyle(0xff4040, 0.15 + Math.sin(time * 0.006) * 0.05);
        g.fillEllipse(e.pos.x, e.pos.y + size * 0.34, size * 1.05, size * 0.36);
      }
      if (e.elite || e.kind === 'brute' || e.kind === 'boss') {
        // 精英金圈贴身 + 头顶血条（旧血条弧半径过大，飘在头顶外像调试图形）
        if (e.elite) {
          g.lineStyle(3.5, 0xffd75d, 0.85);
          g.strokeCircle(e.pos.x, e.pos.y, size * 0.5);
        }
        const frac = Math.max(0, e.hp / Math.max(1, e.maxHp));
        const bw = Math.min(190, size * 0.82);
        const bh = e.kind === 'boss' ? 11 : 8;
        const bx = e.pos.x - bw / 2;
        const by = e.pos.y - size * 0.52 - bh - 4;
        g.fillStyle(0x0a0e24, 0.78);
        g.fillRoundedRect(bx - 2, by - 2, bw + 4, bh + 4, 4);
        g.fillStyle(e.elite ? 0xffd75d : e.kind === 'boss' ? 0xff4040 : 0xff7847, 0.95);
        if (frac > 0) g.fillRoundedRect(bx, by, bw * frac, bh, 3);
      }
      // 冲锋预警线
      if (e.charging) {
        const a = Math.atan2(p.pos.y - e.pos.y, p.pos.x - e.pos.x);
        const len = e.kind === 'boss' ? 460 : 330;
        const width = e.kind === 'boss' ? 74 : 30;
        g.fillStyle(0xff4040, 0.16 + Math.sin(time * 0.02) * 0.06);
        g.save();
        g.translateCanvas(e.pos.x, e.pos.y);
        g.rotateCanvas(a);
        g.fillRect(0, -width / 2, len, width);
        g.restore();
        g.lineStyle(3, 0xff4040, 0.8);
        g.lineBetween(e.pos.x, e.pos.y, e.pos.x + Math.cos(a) * len, e.pos.y + Math.sin(a) * len);
      }
      // 护盾者弧盾
      if (e.kind === 'aegis') {
        g.lineStyle(7, 0x7d9bff, 0.85);
        g.beginPath();
        g.arc(e.pos.x, e.pos.y, size * 0.58, e.shieldAngle - 1.13, e.shieldAngle + 1.13, false);
        g.strokePath();
      }
    }

    // 陨星/酸液/弹幕预警圈
    const drawWarning = (x: number, y: number, radius: number, explodeAt: number) => {
      const remain = Math.max(0, explodeAt - state.time);
      const pulse = 0.55 + Math.sin(time * 0.02) * 0.25;
      g.lineStyle(3, 0xff4040, pulse);
      g.strokeCircle(x, y, radius);
      g.fillStyle(0xff4040, 0.1);
      g.fillCircle(x, y, radius);
      const fillFrac = Phaser.Math.Clamp(1 - remain / 0.8, 0, 1);
      g.fillStyle(0xff4040, 0.22);
      g.fillCircle(x, y, radius * fillFrac);
    };
    for (const m of state.meteors) drawWarning(m.pos.x, m.pos.y, m.radius, m.explodeAt);
    for (const h of state.hazards) drawWarning(h.pos.x, h.pos.y, h.radius, h.explodeAt);

    // 星尘喷泉光柱：冲天光柱+地面圈+倒计时弧，远处可见
    if (state.eventPickup) {
      const fp = state.eventPickup;
      const remain = Math.max(0, fp.expiresAt - state.time);
      const flicker = 0.75 + Math.sin(time * 0.01) * 0.25;
      g.fillStyle(0x7dffb2, 0.16 * flicker);
      g.fillRect(fp.pos.x - 26, fp.pos.y - 620, 52, 620);
      g.fillStyle(0xeafff2, 0.28 * flicker);
      g.fillRect(fp.pos.x - 10, fp.pos.y - 620, 20, 620);
      g.lineStyle(3.5, 0x7dffb2, 0.9);
      g.strokeCircle(fp.pos.x, fp.pos.y, fp.radius);
      g.lineStyle(5, 0xffd75d, 0.95);
      g.beginPath();
      g.arc(fp.pos.x, fp.pos.y, fp.radius + 10, -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * Math.min(1, remain / 20), false);
      g.strokePath();
      if (Math.random() < 0.7) {
        this.spawnParticle(
          fp.pos.x + (Math.random() - 0.5) * 70, fp.pos.y + 10,
          (Math.random() - 0.5) * 30, -160 - Math.random() * 140,
          0.9, 15, 0x7dffb2, { alpha: 0.9, depth: 23, prio: 1 },
        );
      }
    }

    // 宝箱脚下光晕
    for (const chest of state.chests) {
      g.fillStyle(0xffd75d, 0.16 + Math.sin(time * 0.005) * 0.05);
      g.fillEllipse(chest.pos.x, chest.pos.y + 34, 130, 44);
    }
    void ex;
  }

  private drawChains(time: number): void {
    const g = this.chainGfx;
    g.clear();
    this.chainLines = this.chainLines.filter((c) => time < c.until);
    for (const chain of this.chainLines) {
      const alpha = Math.max(0, (chain.until - time) / 180);
      for (let pass = 0; pass < 2; pass++) {
        g.lineStyle(pass === 0 ? 7 : 3, pass === 0 ? 0x9d5dff : 0xffffff, alpha * (pass === 0 ? 0.5 : 0.95));
        g.beginPath();
        chain.points.forEach((pt, i) => {
          if (i === 0) {
            g.moveTo(pt.x, pt.y);
          } else {
            const prev = chain.points[i - 1];
            const mx = (prev.x + pt.x) / 2 + (Math.random() - 0.5) * 46;
            const my = (prev.y + pt.y) / 2 + (Math.random() - 0.5) * 46;
            g.lineTo(mx, my);
            g.lineTo(pt.x, pt.y);
          }
        });
        g.strokePath();
      }
    }
  }

  // ---------- 伤害数字（24 起、暴击 36 金字描边、随构筑膨胀） ----------
  private showDamage(enemyId: number, x: number, y: number, damage: number, crit: boolean): void {
    const now = this.time.now;
    let slot = this.damagePool.find(
      (d) => d.enemyId === enemyId && now - d.lastAt < 250 && d.text.visible,
    );
    if (!slot) {
      slot = this.damagePool.find((d) => !d.text.visible) ??
        this.damagePool.reduce((a, b) => (a.bornAt < b.bornAt ? a : b));
      slot.enemyId = enemyId;
      slot.total = 0;
      slot.crit = false;
      slot.bornAt = now;
      slot.text.setPosition(x + (Math.random() - 0.5) * 26, y - 30);
    }
    slot.total += damage;
    slot.crit = slot.crit || crit;
    slot.lastAt = now;
    const magnitude = Math.log10(Math.max(10, slot.total));
    const baseSize = slot.crit ? 36 : 24;
    const scale = (baseSize / 24) * (0.85 + magnitude * 0.28);
    slot.baseScale = scale;
    slot.text
      .setText(String(Math.round(slot.total)))
      .setColor(slot.crit ? '#ffd75d' : slot.total >= 300 ? '#ffb03a' : '#ffffff')
      .setStroke('#0a0e24', slot.crit ? 7 : 5)
      .setScale(scale * 1.35)
      .setAlpha(1)
      .setVisible(true);
  }

  private updateDamageNumbers(): void {
    const now = this.time.now;
    for (const d of this.damagePool) {
      if (!d.text.visible) continue;
      const age = now - d.bornAt;
      if (age > 780) {
        d.text.setVisible(false);
        d.enemyId = -1;
        continue;
      }
      d.text.y -= 0.85;
      const pop = age < 130 ? Phaser.Math.Linear(1.35, 1, age / 130) : 1;
      d.text.setScale(d.baseScale * pop);
      d.text.setAlpha(age > 520 ? 1 - (age - 520) / 260 : 1);
    }
  }

  // ---------- 事件特效 ----------
  private hitStop(ms: number): void {
    this.hitStopUntil = Math.max(this.hitStopUntil, this.time.now + ms);
  }

  handleFx(events: SimEvent[]): void {
    const sim = this.session.sim;
    const p = sim?.state.player;
    for (const ev of events) {
      const ex = readEventEx(ev);
      switch (ex.type) {
        case 'weaponFired':
        case 'fire': {
          this.spawnParticle(ex.x, ex.y, Math.cos(ex.angle) * 60, Math.sin(ex.angle) * 60,
            0.12, 20, 0xfff3c4, { alpha: 0.8, depth: 39, prio: 0 });
          break;
        }
        case 'hit': {
          const enemyId = Number((ex.raw as { enemyId?: number }).enemyId ?? -1);
          this.showDamage(enemyId, ex.x, ex.y, ex.damage, ex.crit);
          this.burst(ex.x, ex.y, ex.crit ? 16 : 6, ex.crit ? 0xffd75d : 0xfff3c4,
            ex.crit ? 380 : 260, ex.crit ? 0.4 : 0.28, ex.crit ? 20 : 15);
          if (ex.crit) this.spawnRing(ex.x, ex.y, 56, 0xffd75d, 0.28, 0.7);
          break;
        }
        case 'kill': {
          const color = ENEMY_COLOR[ex.kind] ?? 0xff5d8f;
          const dispSize = (DISPLAY[ex.kind] ?? 72) * (ex.elite ? 1.7 : 1);
          const big = ex.kind === 'brute' || ex.kind === 'boss';
          // 爆裂按体型分级：小怪 16 → brute 64 → 精英 110 → Boss 240
          const count = ex.kind === 'boss' ? 240
            : ex.elite ? 110
            : Math.round(Phaser.Math.Clamp(dispSize * 0.42, 16, 64));
          const prio = ex.elite || big ? 2 : 1;
          this.burst(ex.x, ex.y, count, color, 320 + dispSize * 1.7, big ? 0.95 : 0.6,
            15 + dispSize * 0.08, 40, prio, 1.15);
          this.burst(ex.x, ex.y, Math.floor(count * 0.3), 0xffffff, 260 + dispSize, 0.4, 11, 41, prio, 1.3);
          this.burst(ex.x, ex.y, Math.floor(count * 0.3), 0xffd75d, 200 + dispSize * 0.8, 0.7, 11, 41, prio, 1.2);
          this.spawnResidue(ex.x, ex.y + 18, dispSize * 1.35, color);
          if (dispSize >= 84 || ex.elite) this.spawnRing(ex.x, ex.y, dispSize * 1.25, color, 0.42, 0.6);
          const deathKey = `${this.enemyKey(ex.kind)}-death`;
          if (this.textures.exists(deathKey)) {
            const corpse = this.add.sprite(ex.x, ex.y, deathKey)
              .setDisplaySize(dispSize, dispSize)
              .setDepth(25);
            if (this.anims.exists(`${deathKey}-anim`)) corpse.play(`${deathKey}-anim`);
            // 尸体沿远离玩家方向飞散 + 旋转 + 膨胀消散
            const flingA = p ? Math.atan2(ex.y - p.pos.y, ex.x - p.pos.x) : Math.random() * 6.28;
            const flingV = ex.kind === 'boss' ? 0 : big ? 90 : 190;
            this.deathFx.push({
              sprite: corpse, until: this.time.now + (ex.kind === 'boss' ? 1150 : 560),
              vx: Math.cos(flingA) * flingV, vy: Math.sin(flingA) * flingV - 40,
              spin: (Math.random() - 0.5) * (big ? 1.2 : 3.4),
              grow: dispSize * (ex.kind === 'boss' ? 0.55 : 0.85),
            });
            this.tweens.add({
              targets: corpse, alpha: 0,
              duration: ex.kind === 'boss' ? 1150 : 560, delay: 130,
            });
          }
          if (ex.elite) {
            this.spawnRing(ex.x, ex.y, 250, 0xffd75d, 0.55);
            this.hitStop(70);
            this.cameras.main.shake(180, 0.006);
          } else if (big && ex.kind !== 'boss') {
            this.hitStop(45);
            this.cameras.main.shake(140, 0.004);
          }
          break;
        }
        case 'gemPickup': {
          this.session.hud.xpPulse();
          this.burst(ex.x, ex.y, 9, 0x7dffb2, 170, 0.36, 14, 21, 0);
          if (p) this.spawnParticle(p.pos.x, p.pos.y - 20, 0, -230, 0.4, 15, 0xd8ffe6,
            { drag: 0.3, alpha: 0.95, depth: 33, prio: 0 });
          break;
        }
        case 'levelup': {
          if (!p) break;
          this.burst(p.pos.x, p.pos.y, 82, 0xffd75d, 480, 0.9, 22, 50, 2, 1.15);
          this.burst(p.pos.x, p.pos.y, 60, 0x6ee7ff, 320, 0.75, 20, 50, 2);
          this.spawnRing(p.pos.x, p.pos.y, 280, 0xffd75d, 0.55);
          this.spawnRing(p.pos.x, p.pos.y, 180, 0x6ee7ff, 0.45);
          this.pillarFx(p.pos.x, p.pos.y, 0xffd75d, 150);
          // 上升光柱粒子：脚下螺旋升起
          for (let i = 0; i < 46; i++) {
            const a = (i / 46) * Math.PI * 6;
            const r = 26 + (i % 5) * 13;
            this.spawnParticle(p.pos.x + Math.cos(a) * r, p.pos.y + 42 - (i % 9) * 8,
              Math.cos(a + 1.57) * 130, -300 - Math.random() * 190,
              0.75 + Math.random() * 0.4, 15 + Math.random() * 10,
              i % 3 ? 0xffd75d : 0x6ee7ff, { drag: 0.25, alpha: 0.95, depth: 51, prio: 2 });
          }
          this.flashScreen(0xffd75d, 0.1, 220);
          break;
        }
        case 'hurt': {
          // 受击分级：伤害占最大生命比例决定红闪/震屏/粒子量（小伤仍降噪）
          const frac = p ? Phaser.Math.Clamp(ex.damage / Math.max(1, p.maxHp), 0, 0.5) : 0.05;
          const tier = frac >= 0.18 ? 3 : frac >= 0.1 ? 2 : frac >= 0.045 ? 1 : 0;
          this.cameras.main.shake(110 + tier * 70, 0.0022 + tier * 0.0021);
          this.flashScreen(0xff2020, 0.05 + tier * 0.07, 200 + tier * 90);
          this.playerHurtUntil = this.time.now + 95 + tier * 35;
          if (tier >= 2) this.hitStop(38);
          if (p) {
            this.session.hud.hurtFlash(ex.angle);
            this.burst(p.pos.x, p.pos.y, 12 + tier * 16, 0xff4040, 260 + tier * 70, 0.4, 17, 42, tier >= 2 ? 2 : 1);
            this.burst(p.pos.x, p.pos.y, 6 + tier * 8, 0xffffff, 200, 0.3, 13, 42, 1);
            if (tier >= 1) this.spawnRing(p.pos.x, p.pos.y, 92 + tier * 26, 0xff4040, 0.36, 0.65);
          }
          break;
        }
        case 'shieldBlock': {
          this.spawnRing(ex.x, ex.y, 105, 0x6ee7ff, 0.4);
          this.burst(ex.x, ex.y, 22, 0x6ee7ff, 300, 0.45, 16, 42);
          break;
        }
        case 'dash': {
          this.burst(ex.x, ex.y, 16, 0x6ee7ff, 200, 0.35, 18, 28);
          break;
        }
        case 'tideWarning': {
          if (!p) break;
          const sides = Number((ex.raw as { sides?: number }).sides ?? 1);
          for (let i = 0; i < sides; i++) {
            const a = ex.angle + (i * Math.PI * 2) / sides;
            const ax = p.pos.x + Math.cos(a) * 400;
            const ay = p.pos.y + Math.sin(a) * 400;
            const arrow = this.add.image(ax, ay, 'fx-arrow')
              .setDisplaySize(86, 86).setRotation(a + Math.PI)
              .setDepth(47).setAlpha(0.95);
            this.tweens.add({
              targets: arrow, alpha: 0.15, scale: 1.25, duration: 1500,
              onComplete: () => arrow.destroy(),
            });
          }
          break;
        }
        case 'ringWarning': {
          if (p) this.spawnRing(p.pos.x, p.pos.y, 460, 0xff4040, 0.9, 0.55);
          break;
        }
        case 'eliteSpawn': {
          this.spawnRing(ex.x, ex.y, 200, 0xffd75d, 0.6);
          this.burst(ex.x, ex.y, 44, 0xffd75d, 340, 0.7, 22);
          this.cameras.main.shake(160, 0.0035);
          break;
        }
        case 'eliteKill': {
          this.spawnRing(ex.x, ex.y, 280, 0xffd75d, 0.65);
          break;
        }
        case 'chest': {
          this.burst(ex.x, ex.y, 40, 0xffd75d, 300, 0.8, 22);
          break;
        }
        case 'chestOpen': {
          this.chestCeremony(ex.x, ex.y, String((ex.raw as { reward?: string }).reward ?? ''));
          break;
        }
        case 'evolution': {
          this.evolutionFx();
          break;
        }
        case 'vacuumStart': {
          this.vacuumFromCluster.clear(); // 簇起点在 syncGems 首帧记录
          this.vacuumUntil = this.time.now + 850;
          if (p) this.spawnRing(p.pos.x, p.pos.y, 340, 0x7dffb2, 0.7, 0.7);
          break;
        }
        case 'comboMilestone': {
          if (!p) break;
          const tier = ex.amount >= 500 ? 3 : ex.amount >= 250 ? 2 : 1;
          this.spawnRing(p.pos.x, p.pos.y, 190 + tier * 70, 0xff9d5c, 0.5);
          this.spawnRing(p.pos.x, p.pos.y, 130 + tier * 50, 0xffd75d, 0.42, 0.8);
          this.burst(p.pos.x, p.pos.y, 34 + tier * 22, 0xff9d5c, 400, 0.65, 22, 48, 2);
          this.burst(p.pos.x, p.pos.y - 30, 20 + tier * 12, 0xffd75d, 260, 0.8, 18, 48, 2);
          break;
        }
        case 'comboShockwave': {
          // 清屏时刻：全屏特效
          this.spawnRing(ex.x, ex.y, ex.radius || 420, 0xffd75d, 0.62, 1);
          this.spawnRing(ex.x, ex.y, (ex.radius || 420) * 0.72, 0xffffff, 0.5, 0.85);
          this.burst(ex.x, ex.y, 130, 0xffd75d, 620, 0.8, 24, 50, 2);
          this.hitStop(90);
          this.cameras.main.shake(200, 0.006);
          this.flashScreen(0xffd75d, 0.16, 180);
          break;
        }
        case 'bossWarning': {
          this.cameras.main.shake(700, 0.008);
          this.flashScreen(0xff4040, 0.16, 620);
          this.time.delayedCall(340, () => this.flashScreen(0xff4040, 0.12, 520));
          if (p) {
            this.spawnRing(p.pos.x, p.pos.y, 520, 0xff4040, 1.0, 0.55);
            this.burst(p.pos.x, p.pos.y, 50, 0xff4040, 420, 0.8, 20, 48, 2);
          }
          break;
        }
        case 'bossSpawn': {
          this.lastBossPos = { x: ex.x, y: ex.y };
          this.burst(ex.x, ex.y, 155, 0xff4040, 610, 1.2, 28, 50, 2, 1.05);
          this.burst(ex.x, ex.y, 72, 0xff9d5c, 430, 1.0, 20, 50, 2, 1.1);
          this.spawnRing(ex.x, ex.y, 430, 0xff4040, 0.85);
          this.spawnRing(ex.x, ex.y, 300, 0xffffff, 0.65, 0.8);
          this.time.delayedCall(190, () => this.spawnRing(ex.x, ex.y, 520, 0xff4040, 0.9, 0.6));
          this.pillarFx(ex.x, ex.y + 60, 0xff4040, 260);
          this.spawnResidue(ex.x, ex.y + 70, 460, 0xff4040);
          this.flashScreen(0xff4040, 0.18, 420);
          this.hitStop(90);
          this.cameras.main.shake(480, 0.012);
          break;
        }
        case 'bossPhase': {
          if (p) this.spawnRing(p.pos.x, p.pos.y, 300, 0xff4040, 0.6, 0.7);
          this.cameras.main.shake(240, 0.005);
          break;
        }
        case 'bossSkill': {
          this.burst(ex.x, ex.y, 40, 0xff7847, 360, 0.6, 22);
          break;
        }
        case 'bossKill': {
          // 多段连环爆：以 Boss 最后位置为中心逐圈炸开（事件本身不带坐标）
          const bx = this.lastBossPos.x;
          const by = this.lastBossPos.y;
          this.hitStop(170);
          this.cameras.main.shake(560, 0.015);
          this.flashScreen(0xffffff, 0.34, 340);
          this.burst(bx, by, 175, 0xff4040, 660, 1.3, 29, 52, 2, 1.0);
          this.burst(bx, by, 95, 0xffd75d, 500, 1.2, 21, 52, 2, 1.05);
          this.spawnRing(bx, by, 560, 0xffd75d, 0.95);
          this.spawnRing(bx, by, 400, 0xffffff, 0.75, 0.9);
          this.pillarFx(bx, by + 80, 0xffd75d, 300);
          for (let i = 1; i <= 5; i++) {
            this.time.delayedCall(i * 150, () => {
              const ox = bx + (Math.random() - 0.5) * 380;
              const oy = by + (Math.random() - 0.5) * 300;
              const colors = [0xff4040, 0xff9d5c, 0xffd75d, 0xffffff, 0xb45dff];
              this.burst(ox, oy, 95, colors[i % colors.length], 460, 1.05, 28, 52, 2);
              this.spawnRing(ox, oy, 260, colors[i % colors.length], 0.7, 0.75);
              this.cameras.main.shake(170, 0.007);
            });
          }
          this.spawnResidue(bx, by + 80, 560, 0xffd75d);
          break;
        }
        case 'meteorHit': {
          this.burst(ex.x, ex.y, 46, 0xff7847, 430, 0.7, 26);
          this.spawnRing(ex.x, ex.y, ex.radius || 130, 0xff9d5c, 0.45);
          this.spawnResidue(ex.x, ex.y + 14, (ex.radius || 130) * 1.5, 0xff7847);
          this.cameras.main.shake(120, 0.003);
          break;
        }
        case 'nova': {
          this.spawnRing(ex.x, ex.y, ex.radius || 200, 0xffd75d, 0.42, 0.9);
          this.burst(ex.x, ex.y, 26, 0xffd75d, 380, 0.45, 18);
          break;
        }
        case 'chain': {
          if (ex.points.length > 1) {
            this.chainLines.push({ points: ex.points, until: this.time.now + 180 });
            const last = ex.points[ex.points.length - 1];
            this.burst(last.x, last.y, 8, 0xb45dff, 240, 0.3, 14);
          }
          break;
        }
        case 'revive': {
          this.burst(ex.x, ex.y, 110, 0x6ee7ff, 480, 0.9, 26, 50, 2);
          this.spawnRing(ex.x, ex.y, 420, 0x6ee7ff, 0.7);
          this.flashScreen(0x6ee7ff, 0.2, 260);
          this.deathFxDone = false;
          break;
        }
        case 'death': {
          this.hitStop(120);
          break;
        }
        default:
          break;
      }
    }
  }

  private flashScreen(color: number, alpha: number, durMs: number): void {
    this.dimRect.setFillStyle(color, alpha);
    this.tweens.add({
      targets: this.dimRect,
      fillAlpha: 0,
      duration: durMs,
      ease: 'Cubic.easeOut',
    });
  }

  /** 宝箱三段演出：全屏微暗 0.25s → 炸开金光+光柱+停顿 0.3s → 奖励卡升起（main 延迟出卡）。 */
  private chestCeremony(x: number, y: number, reward: string): void {
    this.chestCeremonyUntil = this.time.now + 620;
    this.dimRect.setFillStyle(0x02040f, 0);
    this.tweens.add({
      targets: this.dimRect, fillAlpha: 0.42, duration: 250, yoyo: true, hold: 220,
    });
    this.time.delayedCall(250, () => {
      this.pillar.setPosition(x, y + 30).setAlpha(0.95).setDisplaySize(120, 760);
      this.tweens.add({
        targets: this.pillar, alpha: 0, displayWidth: 300, duration: 620,
        ease: 'Cubic.easeOut',
      });
      this.burst(x, y, reward === 'evolution' ? 170 : 100, 0xffd75d, 520, 1.0, 26, 54, 2);
      this.burst(x, y, 50, 0xffffff, 340, 0.7, 18, 54, 2);
      this.spawnRing(x, y, 300, 0xffd75d, 0.65);
      this.hitStop(300);
      this.cameras.main.shake(200, 0.004);
    });
  }

  /** 光柱演出（升级/进化/Boss 登场死亡共用）：染色复用 fx-pillar。 */
  private pillarFx(x: number, y: number, tint: number, width: number): void {
    const pillar = this.add.image(x, y + 46, 'fx-pillar')
      .setDisplaySize(width * 0.45, 820).setAlpha(0.95).setDepth(54)
      .setBlendMode(Phaser.BlendModes.ADD).setOrigin(0.5, 1).setTint(tint);
    this.tweens.add({
      targets: pillar, alpha: 0, displayWidth: width, duration: 780,
      ease: 'Cubic.easeOut', onComplete: () => pillar.destroy(),
    });
  }

  /** 进化演出：全屏流光扫过 + 顿帧 140ms + 160 粒子（武器名大字由 main 出）。 */
  private evolutionFx(): void {
    const p = this.session.sim?.state.player;
    this.hitStop(140);
    const w = this.scale.width;
    this.sweepRect.setPosition(-w * 0.4, this.scale.height / 2)
      .setDisplaySize(w * 0.55, this.scale.height * 2.2)
      .setFillStyle(0xffd75d, 0.22);
    this.tweens.add({
      targets: this.sweepRect,
      x: w * 1.4,
      alpha: 0,
      duration: 720,
      ease: 'Cubic.easeInOut',
    });
    if (p) {
      this.burst(p.pos.x, p.pos.y, 135, 0xffd75d, 620, 1.15, 23, 54, 2, 1.1);
      this.burst(p.pos.x, p.pos.y, 72, 0xb45dff, 480, 0.95, 19, 54, 2, 1.15);
      this.burst(p.pos.x, p.pos.y, 34, 0xffffff, 360, 0.8, 14, 54, 2, 1.2);
      this.spawnRing(p.pos.x, p.pos.y, 440, 0xffd75d, 0.85);
      this.spawnRing(p.pos.x, p.pos.y, 300, 0xffffff, 0.7);
      this.time.delayedCall(220, () => this.spawnRing(p.pos.x, p.pos.y, 540, 0xb45dff, 0.9, 0.7));
      this.pillarFx(p.pos.x, p.pos.y, 0xffd75d, 210);
      // 螺旋升起的进化粒子柱
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * Math.PI * 8;
        const r = 34 + (i % 6) * 15;
        this.spawnParticle(p.pos.x + Math.cos(a) * r, p.pos.y + 46 - (i % 11) * 9,
          Math.cos(a + 1.57) * 170, -360 - Math.random() * 220,
          0.9 + Math.random() * 0.45, 16 + Math.random() * 11,
          i % 3 ? 0xffd75d : 0xb45dff, { drag: 0.22, alpha: 0.95, depth: 55, prio: 2 });
      }
      this.flashScreen(0xffd75d, 0.16, 300);
    }
    this.cameras.main.shake(300, 0.007);
  }
}
