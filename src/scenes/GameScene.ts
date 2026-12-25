// GameScene：薄场景。固定步长推进模拟、精灵池同步状态快照、事件驱动特效。
// V2 画面圣经（DESIGN-V2 §6）：后处理 bloom+vignette+色彩分级（HUD 是 DOM 不吃）、
// 三层视差星云/碎石/星点删网格、粒子预算 2400 硬顶三贴图加色（优先级回收）、伤害数字分级爆发、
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
const PARTICLE_BUDGET = 2400; // 硬顶：池满按优先级回收低优先，绝不超发
const DAMAGE_CAP = 56;
const GEM_RENDER_CAP = 240; // 合并后同屏宝石簇上限（密度轮上调，宝石池复用）
const GEM_CELL = 64; // 宝石聚类网格（世界 px，密度轮加密：簇更细、满地感更强）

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
  baseAlpha: number;
  prio: number; // 0 尾迹/尘土 / 1 击杀命中 / 2 精英进化 Boss 宝箱，池满先回收低优先
  home: boolean; // 归巢粒子：朝玩家加速飞入（宝石拾取轨迹），到点自灭
}

interface DamageSlot {
  text: Phaser.GameObjects.Text;
  enemyId: number;
  total: number;
  lastAt: number;
  crit: boolean;
  bornAt: number;
  baseScale: number;
  vx: number; // 横向漂移：数字弧线散开，不叠成一列
  tier: number; // 已演出的档位，合并累计跨档时重新弹跳
  popAt: number;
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

  // 背景层：暗星云 + 加色星云 + 辉光色云 + 双星点 + 碎石 + 世界锁定地面纹理
  private nebula!: Phaser.GameObjects.TileSprite;
  private nebulaGlow!: Phaser.GameObjects.TileSprite;
  private ground!: Phaser.GameObjects.TileSprite;
  private rocks!: Phaser.GameObjects.TileSprite;
  private starsFar!: Phaser.GameObjects.TileSprite;
  private starsNear!: Phaser.GameObjects.TileSprite;
  private wallGfx!: Phaser.GameObjects.Graphics;

  // 实体
  private playerSprite!: Phaser.GameObjects.Sprite;
  private playerShadow!: Phaser.GameObjects.Image;
  private playerGlow!: Phaser.GameObjects.Image;
  private playerRing!: Phaser.GameObjects.Image; // 脚下青色定位环：与敌人同色辉光成一套识别语言
  private playerHalo!: Phaser.GameObjects.Sprite; // 玩家暗色剪影描边：怪堆里把主体从同色块里切出来
  private shieldRing!: Phaser.GameObjects.Image;
  private overlay!: Phaser.GameObjects.Graphics;
  private chainGfx!: Phaser.GameObjects.Graphics;
  private enemySprites = new Map<number, Phaser.GameObjects.Sprite>();
  private enemyShadows = new Map<number, Phaser.GameObjects.Image>();
  private enemyGlows = new Map<number, Phaser.GameObjects.Image>(); // 敌人同色辉光（池化，精英金/Boss 红/蓄力脉冲）
  // 对象池（密度轮）：供给 60+/秒时精灵创建/销毁 churn 是帧率杀手，死怪精灵回收复用
  private enemyPool: { sprite: Phaser.GameObjects.Sprite; shadow: Phaser.GameObjects.Image; glow: Phaser.GameObjects.Image }[] = [];
  private gemPool: Phaser.GameObjects.Sprite[] = [];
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
  private projPool: Phaser.GameObjects.Image[] = []; // 弹道池：高密度下弹道生灭 churn 不再建/毁精灵
  private enemyProjPool: Phaser.GameObjects.Image[] = [];
  private gemSprites = new Map<string, Phaser.GameObjects.Sprite>(); // 按网格聚类合并显示
  private gemBadges: Phaser.GameObjects.Text[] = [];
  private vacuumFromCluster = new Map<string, { x: number; y: number }>();
  private chestSprites = new Map<number, Phaser.GameObjects.Sprite>();
  private wellSprites = new Map<number, Phaser.GameObjects.Image>();
  private bladeSprites: Phaser.GameObjects.Image[] = [];
  private chainLines: { points: { x: number; y: number }[]; until: number }[] = [];
  private deathFx: { sprite: Phaser.GameObjects.Sprite; until: number; vx: number; vy: number; spin: number; grow: number }[] = [];

  // 粒子池（2400 硬顶，三贴图，加色，超限按优先级回收）
  private particles: Particle[] = [];
  private particleCursor = 0;
  private activeParticles = 0;
  private residues: Residue[] = [];
  private residueCursor = 0;
  private ringPool: Phaser.GameObjects.Image[] = [];
  private flashPool: Phaser.GameObjects.Image[] = []; // 命中闪光池（fx-glow 加色）
  private frameGfx!: Phaser.GameObjects.Graphics; // 全屏边框光（进化/连杀/Boss 预警）
  private damagePool: DamageSlot[] = [];
  // 纯视觉击退：命中时把敌人精灵推开再弹回，不改 sim 位置/数值
  private knockFx = new Map<number, { x: number; y: number }>();
  private enemyMeta = new Map<number, { kind: string; elite: boolean }>();
  private hitStopGate = { killAt: 0, critAt: 0, meteorAt: 0 }; // 高频顿帧节流，防慢动作糊成一团
  private comboTierSeen = 0; // 已演出的连杀高档位（100/200/350/500，sim 只发 10/25/50 里程碑）
  private killTimes: number[] = []; // 近 1 秒击杀时刻：密度高时小杀演出自动收敛，大杀不收
  private hitTimes: number[] = []; // 近 1 秒命中时刻：百量级密度下普通命中闪光抽样，防白糊
  private density = 0; // 屏上密度系数 0..1（45 只起、120 只满）：背景压暗/辉光退场/玩家定位增强共用
  private onScreenCount = 0;
  private bossChargingPrev = false;
  private moteAcc = 0; // 前景浮尘生成累积（纵深层，prio0 先砍）
  private spawnFxFrame = 0; // 本帧入场演出计数，封顶防刷怪潮环池抖动
  private bossGhost = new Map<number, number>(); // Boss/精英血条残影（掉血白条缓慢追赶）
  private meteorWarnAt = 0;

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
    this.playerRing = this.add.image(0, 42, 'fx-ring')
      .setDisplaySize(148, 60).setTint(0x6ee7ff).setAlpha(0)
      .setBlendMode(Phaser.BlendModes.ADD).setDepth(29);
    this.playerHalo = this.add.sprite(0, 0, this.session.characterSprite)
      .setDisplaySize(230, 230).setDepth(29.5).setTintFill(0x04061a).setAlpha(0).setVisible(false);
    this.playerSprite = this.add.sprite(0, 0, this.session.characterSprite)
      .setDisplaySize(230, 230).setDepth(30);
    this.playAnim(this.playerSprite, this.session.characterSprite);
    this.shieldRing = this.add.image(0, 0, 'fx-shield-ring')
      .setDisplaySize(132, 132).setAlpha(0).setDepth(32)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.overlay = this.add.graphics().setDepth(46);
    this.chainGfx = this.add.graphics().setDepth(48);
    this.edgeGfx = this.add.graphics().setDepth(47).setScrollFactor(0);
    this.frameGfx = this.add.graphics().setDepth(58).setScrollFactor(0).setAlpha(0);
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
    // 密度轮：桌面取景拉远（1280 宽半宽 490→575px），同屏怪数与怪潮规模对得上；
    // 敌人显示已同步缩 ~17%，拉远不糊、主体仍可读。手机取景不变（小屏可读优先）。
    const zoom = this.isMobile()
      ? Math.max(0.74, this.scale.width / 500)
      : Math.min(1.15, Math.max(0.92, this.scale.width / 1150));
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
        0xffffff, 1, 1, 0.95, this.isMobile() ? 0.38 : 0.5, 4, // 百量级密度：bloom 收一档，防加色层叠成白糊
      );
      this.vignetteFx = cam.postFX.addVignette(0.5, 0.5, 0.72, 0.38);
      this.colorFx = cam.postFX.addColorMatrix();
      this.colorFx.contrast(0.12).saturate(0.02); // 对比换饱和：主体边缘更利、糖果色不溢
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
    if (this.fpsTimer < 2000) return;
    const avgFps = (this.fpsFrames * 1000) / Math.max(1, this.fpsAcc);
    this.fpsAcc = 0;
    this.fpsFrames = 0;
    this.fpsTimer = 0;
    if (avgFps < 32) this.setFxLevel(2);
    else if (avgFps < 45 && this.fxLevel < 2) this.setFxLevel(this.fxLevel + 1);
    else if (avgFps > 57 && this.fxLevel > 0) this.setFxLevel(this.fxLevel - 1); // 帧率回来逐级恢复
  }

  /** 粒子数量系数：降级档位 + 池占用双重收紧，预算 2400 硬顶不变；prio2 演出保底不收。 */
  private fxScale(prio = 1): number {
    let scale = this.fxLevel === 0 ? 1 : this.fxLevel === 1 ? 0.65 : 0.4;
    // 密度轮：击杀 60+/秒时旧阈值粒子池常年顶格糊屏，收紧曲线（预算 2400 硬顶不变）
    if (prio < 2 && this.activeParticles > 1500) scale *= 0.22;
    else if (prio < 2 && this.activeParticles > 900) scale *= 0.4;
    else if (prio < 2 && this.activeParticles > 550) scale *= 0.65;
    return scale;
  }

  // ---------- 背景层（精致度轮：星云三层深度 + 世界锁定地面纹理） ----------
  private buildBackground(): void {
    const mk = (key: string, depth: number, alpha: number) =>
      this.add.tileSprite(0, 0, 100, 100, key)
        .setScrollFactor(0).setDepth(depth).setAlpha(alpha).setOrigin(0.5);
    // 纵深分级（路C）：远层压暗偏冷、地面层提亮，主体从背景里浮出来；
    // 旧版各层同亮度，星云紫糊满屏与敌人同色抢戏。
    this.nebula = mk('bg-nebula', 0, 1).setTint(0x7e8ab8); // 远层再压暗偏冷，纵深靠明度差不靠亮度
    // 辉光色云加色提亮暗星云出层次（只加这一层全屏加色，无头软件渲染不堆填充）
    this.nebulaGlow = mk('bg-nebula-glow', 2, 0.42)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.starsFar = mk('bg-stars-far', 3, 0.4);
    // 碎石压暗偏蓝：只当背景剪影，不许抢主体（QA 截图里棕色大块糊满屏）
    this.rocks = mk(this.makeRockTile(), 4, 0.3).setTint(0x7e90c4);
    this.ground = mk('bg-ground', 5, 0.85).setTint(0x8f99bd); // 世界锁定：tilePosition 与相机 1:1，地面有参照；压暗藏平铺接缝
    this.starsNear = mk('bg-stars-near', 6, 0.5);
    this.nebula.setTileScale(0.9, 0.9);
    this.nebulaGlow.setTileScale(1.15, 1.15);
    this.starsFar.setTileScale(0.62, 0.62);
    this.starsNear.setTileScale(0.78, 0.78);
    this.wallGfx = this.add.graphics().setDepth(7);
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
    for (let i = 0; i < 52; i++) { // 密度轮：碎石 18→52 块/砖
      const rockKey = `rock-${String(1 + Math.floor(Math.random() * 16)).padStart(2, '0')}`;
      const src = this.textures.get(rockKey).getSourceImage() as HTMLImageElement;
      if (!src || !src.width) continue;
      const size = 20 + Math.random() * 66;
      const x = Math.random() * 1024;
      const y = Math.random() * 1024;
      const alpha = 0.35 + Math.random() * 0.4;
      const rot = Math.random() * Math.PI * 2;
      // 九宫格同参补绘：双轴无缝（旧版只补 x 且 alpha 不一致，接缝成可见网格线）
      for (const ox of [-1024, 0, 1024]) for (const oy of [-1024, 0, 1024]) {
        g.save();
        g.globalAlpha = alpha;
        g.translate(x + ox, y + oy);
        g.rotate(rot);
        g.drawImage(src, -size / 2, -size / 2, size, size);
        g.restore();
      }
    }
    tex.refresh();
    return key;
  }

  private resizeBackground(): void {
    const w = this.scale.width + 80;
    const h = this.scale.height + 80;
    for (const layer of [this.nebula, this.nebulaGlow, this.starsFar, this.rocks, this.ground, this.starsNear]) {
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
    this.nebulaGlow.tilePositionX = sx * 0.22 + time * 3.1;
    this.nebulaGlow.tilePositionY = sy * 0.22 + time * 1.6;
    this.nebulaGlow.setAlpha((0.42 + Math.sin(time * 0.35) * 0.06) * (1 - this.density * 0.38)); // 色云呼吸；怪潮时背景主动退场
    this.rocks.tilePositionX = sx * 0.35;
    this.rocks.tilePositionY = sy * 0.35;
    this.starsFar.tilePositionX = sx * 0.45;
    this.starsFar.tilePositionY = sy * 0.45;
    this.ground.tilePositionX = sx; // 世界锁定地面：与实体同速，移动有参照
    this.ground.tilePositionY = sy;
    this.starsNear.tilePositionX = sx * 0.6;
    this.starsNear.tilePositionY = sy * 0.6;
    this.starsNear.setAlpha((0.36 + Math.sin(time * 2.1) * 0.07) * (1 - this.density * 0.45));
    this.drawArenaWall(time);
  }

  // ---------- 池 ----------
  private buildPools(): void {
    const texKeys = ['particle-dot', 'particle-spark', 'particle-shard', 'particle-star'];
    for (let i = 0; i < PARTICLE_BUDGET; i++) {
      const sprite = this.add.image(-9999, -9999, texKeys[i % 4])
        .setDepth(40).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
      this.particles.push({
        sprite, vx: 0, vy: 0, life: 0, maxLife: 1, drag: 0, grow: 0, spin: 0, active: false, baseAlpha: 1, prio: 0, home: false,
      });
    }
    for (let i = 0; i < 120; i++) {
      const sprite = this.add.image(-9999, -9999, 'fx-glow')
        .setDepth(12).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
      this.residues.push({ sprite, until: 0, maxAlpha: 0.3 });
    }
    for (let i = 0; i < 64; i++) {
      const ring = this.add.image(-9999, -9999, 'fx-ring')
        .setDepth(44).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
      this.ringPool.push(ring);
    }
    for (let i = 0; i < 56; i++) {
      const flash = this.add.image(-9999, -9999, 'fx-glow')
        .setDepth(43).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
      this.flashPool.push(flash);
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
        text, enemyId: -1, total: 0, lastAt: 0, crit: false, bornAt: 0, baseScale: 1, vx: 0, tier: 0, popAt: 0,
      });
    }
    for (let i = 0; i < 96; i++) {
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
    opts: { drag?: number; grow?: number; spin?: number; alpha?: number; depth?: number; prio?: number; home?: boolean; stretch?: number } = {},
  ): void {
    // 预算 2400 硬顶：优先占空位，其次回收低优先；低优先粒子挤不掉高优先就直接丢弃
    const prio = opts.prio ?? 1;
    if (prio === 0 && this.activeParticles > 1850) return; // 池压高先砍尾迹尘土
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
    p.baseAlpha = opts.alpha ?? 1;
    p.prio = prio;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.maxLife = life;
    p.home = opts.home ?? false;
    p.drag = opts.drag ?? 2.2;
    p.grow = opts.grow ?? 0;
    p.spin = opts.spin ?? 0;
    const stretch = opts.stretch ?? 1;
    p.sprite
      .setPosition(x, y)
      .setDisplaySize(size * stretch, size / Math.sqrt(stretch))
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
    let scaled = Math.max(prio >= 2 ? Math.ceil(count * 0.45) : 1, Math.round(count * this.fxScale(prio)));
    if (this.activeParticles > 1900) scaled = Math.max(2, Math.ceil(scaled * 0.45)); // 池近顶格时大演出也让步，防白团糊屏（预算不变）
    for (let i = 0; i < scaled; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.25 + Math.random() * 0.95);
      this.spawnParticle(
        x, y, Math.cos(a) * v, Math.sin(a) * v,
        life * (0.6 + Math.random() * 0.7),
        size * 0.62 * (0.6 + Math.random() * 0.9), tint,
        { spin: (Math.random() - 0.5) * 9, depth, prio, drag, alpha: 0.45 },
      );
    }
  }

  /** 方向锥火花：命中/弹道用，沿受力方向喷溅拉长，方向感与各向同性爆裂拉开。 */
  private coneBurst(
    x: number, y: number, angle: number, count: number, tint: number,
    speed: number, life: number, size: number, depth = 42, prio = 1, spread = 0.85,
  ): void {
    const scaled = Math.max(1, Math.round(count * this.fxScale(prio)));
    for (let i = 0; i < scaled; i++) {
      const a = angle + (Math.random() - 0.5) * 2 * spread;
      const v = speed * (0.45 + Math.random() * 0.85);
      this.spawnParticle(x, y, Math.cos(a) * v, Math.sin(a) * v,
        life * (0.6 + Math.random() * 0.7), size * (0.55 + Math.random() * 0.7), tint,
        { drag: 3.4, depth, prio, alpha: 0.9, stretch: 2.6 });
    }
  }

  private spawnRing(x: number, y: number, radius: number, tint: number, dur = 0.42, alpha = 0.55, squashY = 1): void {
    const ring = this.ringPool.find((r) => !r.visible) ?? this.ringPool[0];
    this.tweens.killTweensOf(ring);
    ring.setPosition(x, y).setTint(tint).setAlpha(alpha).setVisible(true)
      .setDisplaySize(30, 30 * squashY);
    this.tweens.add({
      targets: ring,
      displayWidth: radius * 2,
      displayHeight: radius * 2 * squashY,
      alpha: 0,
      duration: dur * 1000,
      ease: 'Cubic.easeOut',
      onComplete: () => ring.setVisible(false),
    });
  }

  /** 命中闪光：一团加色光晕快速胀开消散，打击感的"判定点"。 */
  private spawnFlash(x: number, y: number, size: number, tint: number, alpha = 0.85, durMs = 130): void {
    const f = this.flashPool.find((s) => !s.visible) ?? this.flashPool[0];
    this.tweens.killTweensOf(f);
    f.setPosition(x, y).setTint(tint).setAlpha(alpha).setVisible(true)
      .setDisplaySize(size * 0.45, size * 0.45);
    this.tweens.add({
      targets: f, displayWidth: size, displayHeight: size, alpha: 0,
      duration: durMs, ease: 'Cubic.easeOut',
      onComplete: () => f.setVisible(false),
    });
  }

  /** 收缩预警环：从外向内收拢到判定半径，Boss 技能/陨星预警用。 */
  private spawnRingIn(x: number, y: number, fromR: number, toR: number, tint: number, dur = 0.55, alpha = 0.85): void {
    const ring = this.ringPool.find((r) => !r.visible) ?? this.ringPool[0];
    this.tweens.killTweensOf(ring);
    ring.setPosition(x, y).setTint(tint).setAlpha(alpha).setVisible(true)
      .setDisplaySize(fromR * 2, fromR * 2);
    this.tweens.add({
      targets: ring, displayWidth: toR * 2, displayHeight: toR * 2, alpha: alpha * 0.35,
      duration: dur * 1000, ease: 'Cubic.easeIn',
      onComplete: () => ring.setVisible(false),
    });
  }

  /** 全屏边框光：四边内发光描边，进化/连杀档位/Boss 预警的"全屏级"反馈。 */
  private frameFlash(color: number, width = 26, alpha = 0.85, durMs = 520): void {
    const g = this.frameGfx;
    const w = this.scale.width;
    const h = this.scale.height;
    const z = this.cameras.main.zoom || 1; // scrollFactor0 仍吃相机 zoom，边框坐标须反算回屏幕内
    g.clear();
    for (let i = 0; i < 4; i++) {
      const inset = 2 + i * (width / 4);
      const x0 = w / 2 - (w / 2 - inset) / z;
      const y0 = h / 2 - (h / 2 - inset) / z;
      g.lineStyle(width / 3.2 / z, color, alpha * (1 - i * 0.24));
      g.strokeRect(x0, y0, w - x0 * 2, h - y0 * 2);
    }
    g.setAlpha(1);
    this.tweens.killTweensOf(g);
    this.tweens.add({
      targets: g, alpha: 0, duration: durMs, ease: 'Cubic.easeOut',
      onComplete: () => g.clear(),
    });
  }

  private spawnResidue(x: number, y: number, size: number, tint: number): void {
    const r = this.residues[this.residueCursor];
    this.residueCursor = (this.residueCursor + 1) % this.residues.length;
    r.until = this.time.now + 1400; // 密度轮：残留光斑寿命/透明度减半，防击杀簇叠成白团
    r.maxAlpha = 0.14;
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
      if (p.home) { // 归巢：朝玩家加速（宝石轨迹），贴近即灭，不留残点
        const tp = this.session.sim?.state.player.pos;
        if (tp) {
          const dx = tp.x - p.sprite.x;
          const dy = tp.y - p.sprite.y;
          const d = Math.hypot(dx, dy);
          if (d < 30) { p.life = Math.min(p.life, 0.01); }
          else {
            p.vx += (dx / d) * 3400 * dt;
            p.vy += (dy / d) * 3400 * dt;
            const sp = Math.hypot(p.vx, p.vy);
            if (sp > 980) { p.vx *= 980 / sp; p.vy *= 980 / sp; }
          }
        }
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
      p.sprite.setAlpha(p.baseAlpha * Math.min(1, (p.life / p.maxLife) * 1.6)); // 密度轮：尊重出生 alpha，防加色粒子全亮糊屏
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
    this.playerHalo.setVisible(false);
    this.playerRing.setAlpha(0);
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
    this.playerHalo.setTexture(this.session.characterSprite).setVisible(true);
    this.playAnim(this.playerSprite, this.session.characterSprite);
    this.playerGlow.setDisplaySize(420, 420).setAlpha(0.17);
    this.playerRing.setAlpha(0.38);
    this.playerShadow.setDisplaySize(112, 56).setAlpha(0.42);
    this.cameras.main.centerOn(0, 0);
    this.burst(0, 0, 60, 0x6ee7ff, 320, 0.7, 26);
    this.spawnRing(0, 0, 190, 0x6ee7ff, 0.5);
  }

  private clearEntities(): void {
    for (const map of [
      this.enemySprites, this.enemyShadows, this.enemyGlows,
      this.gemSprites, this.chestSprites, this.wellSprites,
    ]) {
      for (const sprite of map.values()) sprite.destroy();
      map.clear();
    }
    for (const sprite of this.projectileSprites.values()) {
      if (this.projPool.length < 240) { sprite.setVisible(false); this.projPool.push(sprite); }
      else sprite.destroy();
    }
    this.projectileSprites.clear();
    for (const sprite of this.enemyProjSprites.values()) {
      if (this.enemyProjPool.length < 160) { sprite.setVisible(false); this.enemyProjPool.push(sprite); }
      else sprite.destroy();
    }
    this.enemyProjSprites.clear();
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
    this.knockFx.clear();
    this.enemyMeta.clear();
    this.comboTierSeen = 0;
    this.killTimes = [];
    this.hitTimes = [];
    this.density = 0;
    this.onScreenCount = 0;
    this.bossChargingPrev = false;
    for (const f of this.flashPool) f.setVisible(false);
    for (const r of this.ringPool) r.setVisible(false);
    this.frameGfx?.clear();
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
      .setAlpha(0.5 - lift * 0.15);
    const breathe = 1 + Math.sin(time * 0.0028) * 0.06;
    // 连杀火焰：连杀越高火越旺、光晕越偏橙金
    const combo = ex.combo;
    const flameTier = combo >= 200 ? 4 : combo >= 100 ? 3 : combo >= 50 ? 2 : combo >= 25 ? 1 : combo >= 10 ? 0.5 : 0;
    // 暗色剪影描边：同帧放大 14% 压在玩家身后，怪堆里主体轮廓不与同色怪块粘连
    this.playerHalo
      .setPosition(this.playerSprite.x, this.playerSprite.y)
      .setDisplaySize(this.playerSprite.displayWidth * 1.14, this.playerSprite.displayHeight * 1.14)
      .setRotation(tilt).setFlipX(this.playerFlip)
      .setFrame(this.playerSprite.frame)
      .setDepth(this.playerSprite.depth - 0.5)
      .setAlpha(dying ? 0 : 0.5 + this.density * 0.28)
      .setVisible(!dying);
    this.playerGlow
      .setPosition(this.visualPos.x, this.visualPos.y)
      .setDisplaySize(380 * breathe * (1 + flameTier * 0.07), 380 * breathe * (1 + flameTier * 0.07))
      .setTint(flameTier >= 3 ? 0xffb03a : flameTier >= 1 ? 0xffd75d : 0x6ee7ff)
      .setAlpha(0.13 + flameTier * 0.035 + this.density * 0.05);
    this.playerRing
      .setPosition(this.visualPos.x, this.visualPos.y + 42)
      .setDisplaySize(148 * breathe, 60 * breathe)
      .setTint(flameTier >= 1 ? 0xffd75d : 0x6ee7ff)
      .setAlpha(dying ? 0 : 0.38 + Math.sin(time * 0.004) * 0.09 + flameTier * 0.05 + this.density * 0.2);
    if (flameTier > 0 && ex.phase === 'playing') {
      this.flameAcc += dt * (24 + flameTier * 32) * this.fxScale(1);
      while (this.flameAcc >= 1) {
        this.flameAcc -= 1;
        const fx = this.visualPos.x + (Math.random() - 0.5) * 52;
        const fy = this.visualPos.y + 34 + Math.random() * 10;
        this.spawnParticle(fx, fy, -p.vel.x * 0.22 + (Math.random() - 0.5) * 36,
          -95 - Math.random() * 90 - flameTier * 26,
          0.42 + Math.random() * 0.25, 30 + flameTier * 11 + Math.random() * 16,
          flameTier >= 3 ? 0xffd75d : 0xff9d5c,
          { drag: 0.6, grow: -46, alpha: 0.7, depth: 29, prio: 1 });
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
      this.dustAcc += dt * 12;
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

    // 连杀档位升级全屏反馈（高档位）：跨档瞬间边框光+冲击波，掉档重置
    const comboTiers = [100, 200, 350, 500];
    const tierNow = comboTiers.filter((t) => combo >= t).length;
    if (tierNow > this.comboTierSeen && ex.phase === 'playing') {
      this.comboTierSeen = tierNow;
      this.comboTierFx(tierNow);
    } else if (tierNow < this.comboTierSeen) {
      this.comboTierSeen = tierNow;
    }
    // 前景浮尘（纵深层）：大团低透明光尘从镜头前飘过，prio0 池压时先砍
    if (ex.phase === 'playing') {
      this.moteAcc += dt * 7 * this.fxScale(0) * (1 - this.density * 0.7); // 怪潮时前景尘退场，不糊主体
      while (this.moteAcc >= 1) {
        this.moteAcc -= 1;
        const view = this.cameras.main.worldView;
        this.spawnParticle(
          view.x + Math.random() * view.width, view.y + Math.random() * view.height,
          -26 - Math.random() * 34, 12 + Math.random() * 22,
          2.4 + Math.random() * 1.4, 22 + Math.random() * 30,
          Math.random() < 0.6 ? 0x6ee7ff : 0xb45dff,
          { drag: 0, alpha: 0.03 + Math.random() * 0.03, depth: 49, prio: 0 },
        );
      }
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
    this.spawnFxFrame = 0;
    let onScreenNow = 0;
    const seen = new Set<number>();
    const view = this.cameras.main.worldView;
    const margin = 190;
    for (const e of state.enemies) {
      seen.add(e.id);
      let sprite = this.enemySprites.get(e.id);
      if (!sprite) {
        const pooled = this.enemyPool.pop();
        if (pooled) {
          sprite = pooled.sprite;
          sprite.setTexture(this.enemyKey(e.kind)).setPosition(e.pos.x, e.pos.y)
            .setDepth(26).setAlpha(1).setRotation(0).clearTint().setVisible(true);
          this.enemyShadows.set(e.id, pooled.shadow.setVisible(true));
          this.enemyGlows.set(e.id, pooled.glow.setVisible(true));
        } else {
          sprite = this.add.sprite(e.pos.x, e.pos.y, this.enemyKey(e.kind)).setDepth(26);
          const shadow = this.add.image(e.pos.x, e.pos.y + 26, 'fx-shadow')
            .setAlpha(0.3).setDepth(14);
          this.enemyShadows.set(e.id, shadow);
          const glow = this.add.image(e.pos.x, e.pos.y, 'fx-glow')
            .setBlendMode(Phaser.BlendModes.ADD).setDepth(15).setAlpha(0.15);
          this.enemyGlows.set(e.id, glow);
        }
        this.playAnim(sprite, this.enemyKey(e.kind));
        // 入场演出：屏内出生落点地面椭圆环+同色尘，精英/Boss 必演、普通怪抽样封顶
        {
          const view0 = this.cameras.main.worldView;
          const inView = e.pos.x > view0.x && e.pos.x < view0.x + view0.width
            && e.pos.y > view0.y && e.pos.y < view0.y + view0.height;
          const bigSpawn = e.elite || e.kind === 'boss';
          if (inView && (bigSpawn || (this.spawnFxFrame < 6 && Math.random() < 0.55 * this.fxScale(1)))) {
            this.spawnFxFrame++;
            const disp = (DISPLAY[e.kind] ?? 72) * (e.elite ? 1.7 : 1);
            const col = e.elite ? 0xffd75d : (ENEMY_COLOR[e.kind] ?? 0xff5d8f);
            this.spawnRing(e.pos.x, e.pos.y + disp * 0.34, disp * 0.62, col,
              bigSpawn ? 0.55 : 0.38, bigSpawn ? 0.85 : 0.5, 0.42);
            this.burst(e.pos.x, e.pos.y + disp * 0.2, bigSpawn ? 26 : 7, col,
              190, 0.42, 14, 24, bigSpawn ? 2 : 1);
            if (bigSpawn) this.spawnFlash(e.pos.x, e.pos.y, disp * 1.7, col, 0.6, 190);
          }
        }
        this.enemySprites.set(e.id, sprite);
        this.enemyMeta.set(e.id, { kind: e.kind, elite: e.elite });
        this.enemyAnim.set(e.id, {
          phase: (e.id * 2.39996) % (Math.PI * 2), // 黄金角错相位
          bornAt: time, flip: false, hurtTex: false,
        });
        if (e.kind === 'boss') this.lastBossPos = { x: e.pos.x, y: e.pos.y };
      }
      const anim = this.enemyAnim.get(e.id)!;
      if (e.kind === 'boss') {
        this.lastBossPos = { x: e.pos.x, y: e.pos.y };
        // Boss 蓄力→冲刺释放瞬间演出（预警在 bossSkill 事件，释放靠状态跳变判）
        const bSpeed = Math.hypot(e.vel.x, e.vel.y);
        if (this.bossChargingPrev && !e.charging && bSpeed > 260) {
          this.burst(e.pos.x, e.pos.y, 80, 0xff7847, 560, 0.7, 26, 50, 2, 1.1);
          this.burst(e.pos.x, e.pos.y, 40, 0xffffff, 380, 0.45, 17, 50, 2, 1.2);
          this.spawnRing(e.pos.x, e.pos.y, 280, 0xff4040, 0.55, 0.9);
          this.spawnFlash(e.pos.x, e.pos.y, 340, 0xff7847, 0.8, 200);
          this.frameFlash(0xff4040, 30, 0.8, 460);
          this.hitStop(34);
          this.cameras.main.shake(280, 0.009);
        }
        this.bossChargingPrev = e.charging;
      }
      const base = DISPLAY[e.kind] ?? 72;
      const size = e.elite ? base * 1.7 : base;
      // 屏外剔除：300 只怪只画看得见的，省渲染也防动画池空转
      const onScreen = e.pos.x > view.x - margin && e.pos.x < view.x + view.width + margin
        && e.pos.y > view.y - margin && e.pos.y < view.y + view.height + margin;
      const shadow = this.enemyShadows.get(e.id);
      const glow = this.enemyGlows.get(e.id);
      if (!onScreen) {
        sprite.setVisible(false);
        shadow?.setVisible(false);
        glow?.setVisible(false);
        continue;
      }
      onScreenNow++;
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
      // 纯视觉击退：偏移指数弹回，sim 位置不动
      let kbx = 0;
      let kby = 0;
      const kb = this.knockFx.get(e.id);
      if (kb) {
        kbx = kb.x;
        kby = kb.y;
        const decay = Math.exp(-13 * dt);
        kb.x *= decay;
        kb.y *= decay;
        if (Math.abs(kb.x) < 0.4 && Math.abs(kb.y) < 0.4) this.knockFx.delete(e.id);
      }
      sprite
        .setPosition(e.pos.x + kbx + (jitter ? (Math.random() - 0.5) * jitter * 2 : 0),
          e.pos.y + kby + bobY + (jitter ? (Math.random() - 0.5) * jitter : 0))
        .setDisplaySize(size * squashX * pop, size * squashY * pop)
        .setRotation(tilt)
        .setFlipX(anim.flip)
        .setAlpha(Math.min(1, 0.25 + bornAge * 1.1)) // 刷怪环收近后出生淡入，防屏内冒出感
        .setDepth(depth);
      if (flash && e.kind === 'boss') sprite.setTintFill(0xff8f8f); // Boss 受击泛红闪
      else if (flash && !useHurtTex) sprite.setTintFill(0xffffff);
      else if (e.elite) sprite.setTint(0xffe9a8);
      else if (e.kind === 'aegis') sprite.setTint(0xa9c2ff); // 护盾者偏钢蓝，和玩家骑士拉开
      // 层级辨识：杂兵压暗去饱和当背景层，威胁种（冲锋/喷吐/召唤/蛮兽）全色跳出来
      else if (e.kind === 'small' || e.kind === 'skitter' || e.kind === 'chaser' || e.kind === 'splitter') sprite.setTint(this.density > 0.4 ? 0xb4bace : 0xd6dae8);
      else sprite.clearTint();
      const lift = eSpeed > 16 ? Math.abs(Math.cos(ph)) : 0;
      shadow?.setPosition(e.pos.x + kbx * 0.7, e.pos.y + kby * 0.7 + size * 0.36)
        .setDisplaySize(size * 0.82 * (1 - lift * 0.16) * pop, size * 0.4 * (1 - lift * 0.16) * pop)
        .setAlpha(0.38 - lift * 0.11);
      // 同色辉光分级（百量级密度）：杂兵辉光退场（129 团加色叠加是糊屏主因+填充浪费），
      // 威胁种留淡光、蛮兽中光、精英金/Boss 红/蓄力脉冲不收；alpha 近零直接不画省填充
      if (glow) {
        const threat = e.kind === 'charger' || e.kind === 'spitter' || e.kind === 'summoner' || e.kind === 'aegis';
        const baseAlpha = e.kind === 'boss' || e.elite ? 0.3
          : e.charging ? 0.3 + Math.sin(time * 0.02) * 0.1
          : e.kind === 'brute' ? 0.17
          : threat ? 0.11 * (1 - this.density * 0.5)
          : 0.045 * (1 - this.density);
        const glowAlpha = baseAlpha * Math.min(1, 0.25 + bornAge * 1.1);
        const showGlow = glowAlpha > 0.02 && (e.elite || e.kind === 'boss' || this.fxLevel < 2);
        const glowSize = size * (e.elite || e.kind === 'boss' ? 1.8 : threat || e.kind === 'brute' ? 1.45 : 1.2) * pop;
        glow.setVisible(showGlow)
          .setPosition(e.pos.x + kbx * 0.7, e.pos.y + kby * 0.7 + size * 0.06)
          .setDisplaySize(glowSize, glowSize)
          .setTint(e.elite ? 0xffd75d : (ENEMY_COLOR[e.kind] ?? 0xff5d8f))
          .setAlpha(glowAlpha);
      }
      // 减速 tint 提示
      if (!flash && state.time < e.slowUntil) sprite.setTint(0x9fd8ff);
      if (e.elite && Math.random() < 0.3 * this.fxScale(1)) {
        this.spawnParticle(
          e.pos.x + (Math.random() - 0.5) * size * 0.8, e.pos.y + size * 0.3,
          (Math.random() - 0.5) * 30, -80 - Math.random() * 70,
          0.55, 16, 0xffd75d, { alpha: 0.85, depth: 27, prio: 1 },
        );
      }
      if (e.kind === 'boss' && Math.random() < 0.65) {
        this.spawnParticle(
          e.pos.x + (Math.random() - 0.5) * size * 0.9, e.pos.y + size * 0.34,
          (Math.random() - 0.5) * 46, -110 - Math.random() * 110,
          0.7, 24, Math.random() < 0.5 ? 0xff4040 : 0xff9d5c,
          { alpha: 0.9, depth: 28, prio: 2 },
        );
      }
    }
    for (const [id, sprite] of this.enemySprites) {
      if (!seen.has(id)) {
        const shadow = this.enemyShadows.get(id);
        const glow = this.enemyGlows.get(id);
        if (shadow && glow && this.enemyPool.length < 300) {
          sprite.anims.stop();
          sprite.setVisible(false).clearTint();
          shadow.setVisible(false);
          glow.setVisible(false);
          this.enemyPool.push({ sprite, shadow, glow });
        } else {
          sprite.destroy();
          shadow?.destroy();
          glow?.destroy();
        }
        this.enemySprites.delete(id);
        this.enemyShadows.delete(id);
        this.enemyGlows.delete(id);
        this.flashGate.delete(id);
        this.enemyAnim.delete(id);
        this.enemyMeta.delete(id);
        this.knockFx.delete(id);
        this.bossGhost.delete(id);
      }
    }
    this.onScreenCount = onScreenNow;
    const densityTarget = Phaser.Math.Clamp((onScreenNow - 45) / 75, 0, 1);
    this.density += (densityTarget - this.density) * Math.min(1, dt * 2.5);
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
        sprite = this.projPool.pop() ?? this.add.image(pr.pos.x, pr.pos.y, def.key)
          .setDepth(38).setBlendMode(Phaser.BlendModes.ADD);
        sprite.setTexture(def.key).setVisible(true);
        this.projectileSprites.set(pr.id, sprite);
      }
      // 弹道收细：旧版 1.72×1.15 大软团，百怪屏上弹道糊成光带；拉长压扁出方向感
      sprite.setPosition(pr.pos.x, pr.pos.y)
        .setDisplaySize(def.size * 1.6, def.size * 0.92)
        .setRotation(pr.angle);
      // 弹道辨识：每种武器一种尾迹色+拉长光痕（星弹金/散射青/彗星绿），扫一眼知哪把武器在打
      if (Math.random() < 0.55 * (1 - this.density * 0.55) * this.fxScale(0)) {
        const trailTint = pr.kind === 'comet' ? 0x7dffb2
          : pr.kind === 'smallComet' ? 0xd8ffe6
          : pr.kind === 'pellet' ? 0x6ee7ff : 0xffd75d;
        this.spawnParticle(
          pr.pos.x, pr.pos.y, -pr.vel.x * 0.06, -pr.vel.y * 0.06,
          0.3, 12, trailTint,
          { alpha: 0.55, depth: 37, prio: 0, stretch: 3.2, drag: 1.2 },
        );
      }
    }
    for (const [id, sprite] of this.projectileSprites) {
      if (!seen.has(id)) {
        if (this.projPool.length < 240) { sprite.setVisible(false); this.projPool.push(sprite); }
        else sprite.destroy();
        this.projectileSprites.delete(id);
      }
    }

    const seenE = new Set<number>();
    for (const pr of state.enemyProjectiles) {
      seenE.add(pr.id);
      let sprite = this.enemyProjSprites.get(pr.id);
      if (!sprite) {
        sprite = this.enemyProjPool.pop() ?? this.add.image(pr.pos.x, pr.pos.y, 'fx-dark-bullet')
          .setDepth(38).setBlendMode(Phaser.BlendModes.ADD);
        sprite.setVisible(true);
        this.enemyProjSprites.set(pr.id, sprite);
      }
      // 敌弹脉冲呼吸+品红光痕：危险弹道与玩家弹道一眼分开
      const pulse = 1 + Math.sin(state.time * 14 + pr.id * 1.7) * 0.14;
      sprite.setPosition(pr.pos.x, pr.pos.y)
        .setDisplaySize(52 * pulse, 38 * pulse)
        .setRotation(Math.atan2(pr.vel.y, pr.vel.x));
      if (Math.random() < 0.45 * this.fxScale(0)) {
        this.spawnParticle(pr.pos.x, pr.pos.y, -pr.vel.x * 0.05, -pr.vel.y * 0.05,
          0.3, 14, 0xff5d8f, { alpha: 0.6, depth: 37, prio: 0, stretch: 3, drag: 1.2 });
      }
    }
    for (const [id, sprite] of this.enemyProjSprites) {
      if (!seenE.has(id)) {
        if (this.enemyProjPool.length < 160) { sprite.setVisible(false); this.enemyProjPool.push(sprite); }
        else sprite.destroy();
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
      .map(([key, c]) => {
        const x = c.x / c.w;
        const y = c.y / c.w;
        return { key, ...c, x, y, d2: (x - p.pos.x) ** 2 + (y - p.pos.y) ** 2 };
      })
      .sort((a, b) => a.d2 - b.d2)
      .slice(0, GEM_RENDER_CAP);
    const seen = new Set<string>();
    let badgeIdx = 0;
    for (const c of list) {
      seen.add(c.key);
      let sprite = this.gemSprites.get(c.key);
      if (!sprite) {
        sprite = this.gemPool.pop()
          ?? this.add.sprite(c.x, c.y, 'gem').setDepth(20);
        sprite.setPosition(c.x, c.y).setDepth(20).setAlpha(1).clearTint().setVisible(true);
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
            (Math.random() - 0.5) * 160, -60 - Math.random() * 90,
            0.7, 15 + Math.random() * 9, k ? 0xd8ffe6 : 0x7dffb2,
            { alpha: 0.9, depth: 21, prio: 1, drag: 0.5, home: true });
        }
      }
      sprite.setPosition(x, y).setDisplaySize(size * (1 + Math.sin(time * 0.006 + c.x) * 0.08),
          size * (1 - Math.sin(time * 0.006 + c.x) * 0.08))
        .setDepth(20 + y * 0.0005);
      // 磁吸范围内的宝石拖出归巢光尾：先侧飘再加速飞入玩家，轨迹可读
      const gemDist = Math.hypot(c.x - p.pos.x, c.y - p.pos.y);
      if (!vacuuming && gemDist < 260 && gemDist > 40 && Math.random() < 0.5 * this.fxScale(0)) {
        const px = -(p.pos.y - y) / Math.max(1, gemDist);
        const py = (p.pos.x - x) / Math.max(1, gemDist);
        const side = (Math.random() - 0.5) * 220;
        this.spawnParticle(x, y, px * side, py * side - 40,
          0.95, 12, Math.random() < 0.4 ? 0xd8ffe6 : 0x7dffb2,
          { alpha: 0.8, depth: 19, prio: 0, drag: 0.45, home: true });
      }
      if ((c.big || c.value >= 10) && Math.random() < 0.06 * this.fxScale(0)) {
        this.spawnParticle(x + (Math.random() - 0.5) * size, y - size * 0.3,
          0, -55 - Math.random() * 50, 0.7, 13, c.big ? 0xffd75d : 0xd8ffe6,
          { alpha: 0.9, depth: 21, prio: 0, drag: 0.3 });
      }
      if (c.big) sprite.setTint(0xffe9a8);
      else if (c.value >= 10) sprite.setTint(0xd8ffe6);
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
        // 靠近玩家消失多半是被拾取：三颗光点弧线飞入玩家，拾取有轨迹
        if (Math.hypot(sprite.x - p.pos.x, sprite.y - p.pos.y) < 220) {
          for (let k = 0; k < 3; k++) {
            this.spawnParticle(sprite.x, sprite.y,
              (Math.random() - 0.5) * 260, -150 - Math.random() * 130,
              0.95, 14, k ? 0x7dffb2 : 0xd8ffe6,
              { drag: 0.45, alpha: 0.95, depth: 21, prio: 0, home: true });
          }
        }
        if (this.gemPool.length < 260) {
          sprite.anims.stop();
          sprite.setVisible(false).clearTint();
          this.gemPool.push(sprite);
        } else sprite.destroy();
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
      for (let k = 0; k < 2; k++) {
        if (Math.random() >= 0.85 * this.fxScale(0)) continue;
        const a = Math.random() * Math.PI * 2;
        const r = well.radius * (0.7 + Math.random() * 0.4);
        this.spawnParticle(
          well.pos.x + Math.cos(a) * r, well.pos.y + Math.sin(a) * r,
          -Math.cos(a) * 230 - Math.sin(a) * 120, -Math.sin(a) * 230 + Math.cos(a) * 120,
          0.55, 18, well.evolved ? 0xb45dff : 0x9d5dff, { alpha: 0.9, depth: 23, prio: 0 },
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
      if (Math.random() < 0.5 * (1 - this.density * 0.5) * this.fxScale(0)) {
        this.spawnParticle(x, y, 0, 0, 0.26, 13, evolved ? 0xffd75d : 0x6ee7ff,
          { alpha: 0.55, depth: 35, prio: 0 });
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
        // 精英旋转分段符文环 / Boss 双环反向旋转：静圈改活环，怪堆里一眼锁定
        if (e.elite || e.kind === 'boss') {
          const ringCol = e.kind === 'boss' ? 0xff4040 : 0xffd75d;
          const rot = time * 0.0016 * (e.kind === 'boss' ? -1 : 1);
          g.lineStyle(e.kind === 'boss' ? 4 : 3.5, ringCol, 0.85);
          for (let seg = 0; seg < 6; seg++) {
            const a0 = rot + (seg / 6) * Math.PI * 2;
            g.beginPath();
            g.arc(e.pos.x, e.pos.y, size * 0.52, a0, a0 + 0.72, false);
            g.strokePath();
          }
          if (e.kind === 'boss') {
            g.lineStyle(2.5, 0xff9d5c, 0.7);
            for (let seg = 0; seg < 8; seg++) {
              const a0 = -rot * 1.4 + (seg / 8) * Math.PI * 2;
              g.beginPath();
              g.arc(e.pos.x, e.pos.y, size * 0.6, a0, a0 + 0.42, false);
              g.strokePath();
            }
          }
        }
        const frac = Math.max(0, e.hp / Math.max(1, e.maxHp));
        if (e.kind === 'brute' && !e.elite && frac >= 1) {
          // 满血蛮兽不画条：百怪屏上几十条满格橙条是纯噪音，掉血才出现
        } else {
        // 掉血残影：白条滞后追赶，爆发伤害量级可读
        let ghost = this.bossGhost.get(e.id);
        if (ghost === undefined || ghost < frac) ghost = frac;
        else ghost = Math.max(frac, ghost - 0.0035);
        this.bossGhost.set(e.id, ghost);
        const bw = Math.min(190, size * 0.82);
        const bh = e.kind === 'boss' ? 11 : 8;
        const bx = e.pos.x - bw / 2;
        const by = e.pos.y - size * 0.52 - bh - 4;
        g.fillStyle(0x0a0e24, 0.78);
        g.fillRoundedRect(bx - 2, by - 2, bw + 4, bh + 4, 4);
        if (ghost > frac) {
          g.fillStyle(0xffffff, 0.55);
          g.fillRoundedRect(bx, by, bw * ghost, bh, 3);
        }
        g.fillStyle(e.elite ? 0xffd75d : e.kind === 'boss' ? 0xff4040 : 0xff7847, 0.95);
        if (frac > 0) g.fillRoundedRect(bx, by, bw * frac, bh, 3);
        // 血条刻度：每 10% 一道，只给精英/Boss（蛮兽条简化，省 Graphics 几何重建）
        if (e.elite || e.kind === 'boss') {
          g.lineStyle(1.5, 0x0a0e24, 0.65);
          for (let tick = 1; tick < 10; tick++) {
            g.lineBetween(bx + (bw * tick) / 10, by, bx + (bw * tick) / 10, by + bh);
          }
        }
        }
      }
      // 远程威胁头顶菱形标（喷吐/召唤=优先集火目标）：怪堆里靠形状+位置辨识，不靠颜色猜
      if ((e.kind === 'spitter' || e.kind === 'summoner') && !e.elite) {
        const my = e.pos.y - size * 0.62 + Math.sin(time * 0.006 + e.id) * 3;
        const ms = e.kind === 'summoner' ? 8 : 6.5;
        g.fillStyle(0x0a0e24, 0.8);
        g.fillTriangle(e.pos.x, my - ms - 2, e.pos.x + ms + 2, my, e.pos.x, my + ms + 2);
        g.fillTriangle(e.pos.x, my - ms - 2, e.pos.x - ms - 2, my, e.pos.x, my + ms + 2);
        g.fillStyle(ENEMY_COLOR[e.kind] ?? 0xffffff, 0.95);
        g.fillTriangle(e.pos.x, my - ms, e.pos.x + ms, my, e.pos.x, my + ms);
        g.fillTriangle(e.pos.x, my - ms, e.pos.x - ms, my, e.pos.x, my + ms);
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
        // 预警道流动箭纹：朝冲锋方向滚动，方向与紧迫感可读
        g.save();
        g.translateCanvas(e.pos.x, e.pos.y);
        g.rotateCanvas(a);
        g.lineStyle(3, 0xff8f8f, 0.55);
        const flow = (time * 0.28) % 56;
        for (let cx = flow; cx < len; cx += 56) {
          g.lineBetween(cx, -width * 0.32, cx + 18, 0);
          g.lineBetween(cx + 18, 0, cx, width * 0.32);
        }
        g.restore();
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

  // ---------- 伤害数字爆发分级（档位拉开：字号/颜色/弹跳/感叹号全分级） ----------
  // 普通白 24 / 大额≥180 橙 34 / 巨额≥600 红橙 44 / 暴击金 46! / 暴击大额≥600 亮金 58!!
  private showDamage(enemyId: number, x: number, y: number, damage: number, crit: boolean): void {
    const now = this.time.now;
    // 暴击不并进普通数字槽（会被稀释），单独爆发；普通命中并进同怪槽累计
    let slot = this.damagePool.find(
      (d) => d.enemyId === enemyId && now - d.lastAt < 250 && d.text.visible
        && (d.crit || !crit),
    );
    if (!slot && !(crit && damage >= 600)) {
      // 百量级密度：同屏数字封顶（合并累计不受限）；普通 >24 抽样、暴击同屏 >8 抽样，巨额暴击永远全显
      let active = 0;
      let activeCrit = 0;
      for (const d of this.damagePool) if (d.text.visible) { active++; if (d.crit) activeCrit++; }
      if (crit ? activeCrit > 8 && Math.random() > 0.35
        : active > 24 && Math.random() > 0.3) return;
    }
    if (!slot) {
      slot = this.damagePool.find((d) => !d.text.visible) ??
        this.damagePool.reduce((a, b) => (a.bornAt < b.bornAt ? a : b));
      slot.enemyId = enemyId;
      slot.total = 0;
      slot.crit = false;
      slot.bornAt = now;
      slot.popAt = now;
      slot.tier = -1;
      slot.vx = (Math.random() - 0.5) * (crit ? 90 : 56);
      slot.text.setPosition(x + (Math.random() - 0.5) * 34, y - 34)
        .setRotation((Math.random() - 0.5) * (crit ? 0.26 : 0.14));
    }
    slot.total += damage;
    slot.crit = slot.crit || crit;
    slot.lastAt = now;
    const t = slot.total;
    const tier = slot.crit ? (t >= 600 ? 4 : 3) : t >= 600 ? 2 : t >= 180 ? 1 : 0;
    const baseSize = [24, 34, 44, 46, 58][tier];
    const magnitude = Math.log10(Math.max(10, t));
    const scale = Math.min(1.8, (baseSize / 24) * (0.88 + magnitude * 0.16)); // 合并累计再大字号封顶，防巨字糊屏
    slot.baseScale = scale;
    if (tier > slot.tier) { slot.tier = tier; slot.popAt = now; } // 合并跨档重新弹跳，节奏点落在跨档瞬间
    const suffix = tier === 4 ? '!!' : tier === 3 ? '!' : '';
    slot.text
      .setText(`${Math.round(t)}${suffix}`)
      .setColor(['#ffffff', '#ffb03a', '#ff7847', '#ffd75d', '#ffe95d'][tier])
      .setStroke(tier >= 3 ? '#7a2b00' : '#0a0e24', tier >= 3 ? 8 : tier >= 1 ? 6 : 5)
      .setScale(scale * (tier >= 3 ? 1.75 : tier >= 1 ? 1.5 : 1.35))
      .setAlpha(1)
      .setDepth(52 + tier)
      .setVisible(true);
  }

  private updateDamageNumbers(): void {
    const now = this.time.now;
    for (const d of this.damagePool) {
      if (!d.text.visible) continue;
      const age = now - d.bornAt;
      const life = d.crit ? 980 : this.density > 0.5 ? 680 : 800;
      if (age > life) {
        d.text.setVisible(false);
        d.enemyId = -1;
        continue;
      }
      // 弧线漂移：横向散开+上升减速+倾斜回正，数字不叠列
      const rise = Math.max(0.25, 1 - age / life);
      d.text.y -= (d.crit ? 1.5 : 1.05) * rise + 0.25;
      d.text.x += d.vx * 0.016 * rise;
      d.text.rotation *= 0.92;
      // 弹跳：暴击 1.75→0.92→1 过冲回弹，普通 1.35→1（以 popAt 计，跨档重弹）
      const popAge = now - d.popAt;
      let pop: number;
      if (d.crit) {
        pop = popAge < 150 ? Phaser.Math.Linear(1.75, 0.92, popAge / 150)
          : popAge < 260 ? Phaser.Math.Linear(0.92, 1, (popAge - 150) / 110) : 1;
      } else {
        pop = popAge < 130 ? Phaser.Math.Linear(1.35, 1, popAge / 130) : 1;
      }
      d.text.setScale(d.baseScale * pop);
      const fadeAt = life - 280;
      d.text.setAlpha(age > fadeAt ? 1 - (age - fadeAt) / 280 : 1);
    }
  }

  // ---------- 事件特效 ----------
  private hitStop(ms: number): void {
    this.hitStopUntil = Math.max(this.hitStopUntil, this.time.now + ms);
  }

  /**
   * 顿帧分级（高频档节流，防整局慢动作）：
   * 普通击杀 20ms/140ms 节流（约 1 帧）、暴击 34ms/170ms 节流（约 2 帧）、陨星 26ms/220ms 节流；
   * brute 45 / 精英 95 / Boss 击杀 200 / 进化 190 不节流（见各事件）。
   */
  private hitStopTier(kind: 'kill' | 'crit' | 'meteor'): void {
    const now = this.time.now;
    if (kind === 'kill' && now - this.hitStopGate.killAt >= 140) {
      this.hitStopGate.killAt = now;
      this.hitStop(20);
    } else if (kind === 'crit' && now - this.hitStopGate.critAt >= 170) {
      this.hitStopGate.critAt = now;
      this.hitStop(34);
    } else if (kind === 'meteor' && now - this.hitStopGate.meteorAt >= 220) {
      this.hitStopGate.meteorAt = now;
      this.hitStop(26);
    }
  }

  /** 连杀高档位（100/200/350/500）全屏反馈：边框光+冲击波+闪屏，档位越高越狠。 */
  private comboTierFx(tier: number): void {
    const p = this.session.sim?.state.player;
    if (!p) return;
    const color = tier >= 3 ? 0xffe95d : 0xff9d5c;
    this.frameFlash(color, 26 + tier * 10, 0.9, 640);
    this.flashScreen(color, 0.07 + tier * 0.035, 300);
    this.spawnRing(p.pos.x, p.pos.y, 320 + tier * 110, color, 0.62, 0.95);
    this.spawnRing(p.pos.x, p.pos.y, 210 + tier * 80, 0xffffff, 0.5, 0.8);
    this.burst(p.pos.x, p.pos.y, 70 + tier * 36, color, 560, 0.85, 25, 50, 2, 1.1);
    this.burst(p.pos.x, p.pos.y - 40, 36 + tier * 18, 0xffd75d, 360, 0.95, 19, 50, 2, 1.05);
    this.spawnFlash(p.pos.x, p.pos.y, 300 + tier * 70, color, 0.75, 220);
    if (tier >= 2) this.hitStop(34 + tier * 8);
    this.cameras.main.shake(190 + tier * 40, 0.004 + tier * 0.0012);
  }

  handleFx(events: SimEvent[]): void {
    const sim = this.session.sim;
    const p = sim?.state.player;
    for (const ev of events) {
      const ex = readEventEx(ev);
      switch (ex.type) {
        case 'weaponFired':
        case 'fire': {
          this.spawnFlash(ex.x, ex.y, 74, 0xfff3c4, 0.65, 90);
          this.spawnParticle(ex.x, ex.y, Math.cos(ex.angle) * 90, Math.sin(ex.angle) * 90,
            0.14, 22, 0xfff3c4, { alpha: 0.9, depth: 39, prio: 0 });
          break;
        }
        case 'hit': {
          const enemyId = Number((ex.raw as { enemyId?: number }).enemyId ?? -1);
          const hitNow = this.time.now;
          this.hitTimes.push(hitNow);
          while (this.hitTimes.length > 0 && hitNow - this.hitTimes[0] > 1000) this.hitTimes.shift();
          const hitRate = this.hitTimes.length;
          this.showDamage(enemyId, ex.x, ex.y, ex.damage, ex.crit);
          // 方向火花：沿玩家→敌人方向喷溅，命中方向可读（旧版各向同性爆点）
          const hitAngle = p ? Math.atan2(ex.y - p.pos.y, ex.x - p.pos.x) : Math.random() * 6.28;
          this.coneBurst(ex.x, ex.y, hitAngle, ex.crit ? (hitRate > 90 ? 10 : 18) : hitRate > 150 ? 2 : hitRate > 60 ? 3 : 5,
            ex.crit ? 0xffd75d : 0xfff3c4,
            ex.crit ? 560 : 380, ex.crit ? 0.42 : 0.26, ex.crit ? 20 : 14, 42, 1,
            ex.crit ? 1.05 : 0.7);
          if (ex.crit) {
            this.burst(ex.x, ex.y, 12, 0xffffff, 300, 0.34, 14, 42, 1, 1.4);
            this.spawnRing(ex.x, ex.y, 84, 0xffd75d, 0.32, 0.85);
            this.spawnFlash(ex.x, ex.y, 150, 0xffd75d, 0.9, 150);
            this.hitStopTier('crit');
          } else if (ex.damage >= 180) {
            this.spawnRing(ex.x, ex.y, 62, 0xffb03a, 0.28, 0.7);
            this.spawnFlash(ex.x, ex.y, 104, 0xffb03a, 0.8, 120);
          } else if (Math.random() < (hitRate > 90 ? 0.12 : hitRate > 45 ? 0.35 : 1)) {
            // 普通命中闪光按命中率抽样：百怪屏上每击必闪=常年白糊，暴击/大额不收
            this.spawnFlash(ex.x, ex.y, 44, 0xfff3c4, 0.38, 85);
          }
          // 纯视觉击退：沿远离玩家方向推精灵（精英/Boss 强抗性），sim 位置不动
          if (p && enemyId >= 0) {
            const meta = this.enemyMeta.get(enemyId);
            const resist = meta?.kind === 'boss' ? 0.04
              : meta?.elite ? 0.22 : meta?.kind === 'brute' ? 0.45 : 1;
            const dx = ex.x - p.pos.x;
            const dy = ex.y - p.pos.y;
            const d = Math.max(1, Math.hypot(dx, dy));
            const mag = (ex.crit ? 30 : 15) * resist
              * Phaser.Math.Clamp(ex.damage / 70, 0.6, 1.9);
            const cur = this.knockFx.get(enemyId) ?? { x: 0, y: 0 };
            cur.x += (dx / d) * mag;
            cur.y += (dy / d) * mag;
            const len = Math.hypot(cur.x, cur.y);
            if (len > 46) { cur.x *= 46 / len; cur.y *= 46 / len; }
            if (this.knockFx.size < 500) this.knockFx.set(enemyId, cur);
          }
          break;
        }
        case 'kill': {
          const color = ENEMY_COLOR[ex.kind] ?? 0xff5d8f;
          const dispSize = (DISPLAY[ex.kind] ?? 72) * (ex.elite ? 1.7 : 1);
          const big = ex.kind === 'brute' || ex.kind === 'boss';
          // 击杀反馈密度分级：小杀小动静、大杀大场面。
          // tier0 小怪 16 粒 / tier1 中怪 34 / tier2 brute 96+二段爆 / tier3 精英 165 / Boss 350；
          // 近 1 秒击杀 >22 时小/中杀再收敛（环/闪光抽样率同步降），大杀不收，预算留给大场面。
          const nowMs = this.time.now;
          this.killTimes.push(nowMs);
          while (this.killTimes.length > 0 && nowMs - this.killTimes[0] > 1000) this.killTimes.shift();
          const dense = this.killTimes.length > 14;
          const swarm = this.killTimes.length > 30; // 怪潮档：小杀只留一撮粒子+尸体抽样，预算与画面都让给大杀
          const tier = ex.kind === 'boss' || ex.elite ? 3 : big ? 2 : dispSize >= 64 ? 1 : 0;
          let count = ex.kind === 'boss' ? 350 : ex.elite ? 165 : tier === 2 ? 96 : tier === 1 ? 34 : 16;
          if (swarm && tier === 0) count = 5;
          else if (dense && tier === 0) count = 9;
          else if (swarm && tier === 1) count = 12;
          else if (dense && tier === 1) count = 18;
          const prio = tier >= 2 ? 2 : 1;
          this.burst(ex.x, ex.y, count, color, 340 + dispSize * 1.9, big ? 1.05 : 0.6,
            16 + dispSize * 0.09, 40, prio, 1.15);
          if (tier >= 1) {
            this.burst(ex.x, ex.y, Math.floor(count * 0.3), 0xffffff, 300 + dispSize, 0.44, 13, 41, prio, 1.3);
            this.burst(ex.x, ex.y, Math.floor(count * 0.3), 0xffd75d, 230 + dispSize * 0.9, 0.78, 13, 41, prio, 1.2);
          } else {
            this.burst(ex.x, ex.y, 4, 0xffffff, 260, 0.36, 11, 41, prio, 1.3);
          }
          if (tier === 2) { // brute 二段爆：延迟金色余爆+大闪光，和小怪拉开量级
            this.spawnFlash(ex.x, ex.y, dispSize * 2.3, color, 0.85, 200);
            this.time.delayedCall(110, () => {
              this.burst(ex.x, ex.y, 30, 0xffd75d, 420, 0.8, 17, 42, 2, 1.1);
              this.spawnRing(ex.x, ex.y, dispSize * 1.6, 0xffd75d, 0.5, 0.7);
            });
          }
          const residueP = tier >= 2 ? 1 : tier === 1 ? (swarm ? 0.2 : 0.5) : swarm ? 0 : dense ? 0.08 : 0.22;
          if (Math.random() < residueP) this.spawnResidue(ex.x, ex.y + 18, dispSize * 1.5, color);
          const ringP = tier >= 2 ? 1 : tier === 1 ? (swarm ? 0.15 : dense ? 0.3 : 0.6) : swarm ? 0 : dense ? 0.06 : 0.28;
          if (Math.random() < ringP) {
            // 地面冲击椭圆（精英保留正圆大环）：击杀落点贴地，不飘
            if (ex.elite) this.spawnRing(ex.x, ex.y, dispSize * 1.5, color, 0.4, 0.85);
            else this.spawnRing(ex.x, ex.y + dispSize * 0.3, dispSize * (tier === 0 ? 0.85 : 1.0),
              color, 0.38, tier === 0 ? 0.42 : 0.55, 0.42);
          }
          // 灵魂回流：击杀光点弧线飞回玩家，击杀→收益节奏闭环（密度高时小杀收敛）
          if (tier >= 2 || (tier === 1 && !swarm) || (!dense && Math.random() < 0.5)) {
            const wisps = tier >= 2 ? 5 : tier === 1 ? 3 : 2;
            for (let k = 0; k < wisps; k++) {
              this.spawnParticle(ex.x, ex.y,
                (Math.random() - 0.5) * 340, -190 - Math.random() * 170,
                1.0, 13 + Math.random() * 6, k % 2 ? 0xffffff : color,
                { drag: 0.45, alpha: 0.9, depth: 33, prio: tier >= 2 ? 2 : 1, home: true });
            }
          }
          if (dispSize >= 84 || ex.elite) {
            this.time.delayedCall(90, () => this.spawnRing(ex.x, ex.y, dispSize * 1.9, 0xffffff, 0.48, 0.55));
          }
          const flashP = tier >= 2 ? 1 : tier === 1 ? (swarm ? 0.15 : dense ? 0.3 : 0.6) : swarm ? 0 : dense ? 0.06 : 0.28;
          if (Math.random() < flashP) {
            this.spawnFlash(ex.x, ex.y, dispSize * (ex.elite ? 2.6 : tier === 0 ? 1.25 : 1.7),
              color, tier === 0 ? 0.55 : 0.85, ex.elite ? 220 : 140);
          }
          if (!ex.elite && !big) this.hitStopTier('kill');
          const deathKey = `${this.enemyKey(ex.kind)}-death`;
          if (this.textures.exists(deathKey) && this.deathFx.length < 64 && !(swarm && tier === 0 && Math.random() > 0.35)) { // 尸体飞散封顶+怪潮抽样，防高密度精灵堆积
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
            this.spawnRing(ex.x, ex.y, 300, 0xffd75d, 0.6, 0.9);
            this.hitStop(95);
            this.cameras.main.shake(220, 0.0075);
          } else if (big && ex.kind !== 'boss') {
            this.hitStop(45);
            this.cameras.main.shake(140, 0.004);
          }
          break;
        }
        case 'gemPickup': {
          this.session.hud.xpPulse();
          this.burst(ex.x, ex.y, 5, 0x7dffb2, 150, 0.32, 13, 21, 0);
          // 拾取轨迹：光点从宝石处弧线飞入玩家（归巢粒子），不再原地闪一下
          for (let k = 0; k < 4; k++) {
            this.spawnParticle(ex.x, ex.y,
              (Math.random() - 0.5) * 300, -170 - Math.random() * 150,
              0.95, 14, k % 2 ? 0x7dffb2 : 0xd8ffe6,
              { drag: 0.45, alpha: 0.95, depth: 33, prio: 0, home: true });
          }
          break;
        }
        case 'levelup': {
          if (!p) break;
          this.burst(p.pos.x, p.pos.y, 125, 0xffd75d, 560, 1.0, 24, 50, 2, 1.15);
          this.burst(p.pos.x, p.pos.y, 90, 0x6ee7ff, 380, 0.85, 21, 50, 2);
          this.spawnRing(p.pos.x, p.pos.y, 340, 0xffd75d, 0.6, 0.95);
          this.spawnRing(p.pos.x, p.pos.y, 220, 0x6ee7ff, 0.5, 0.85);
          this.spawnFlash(p.pos.x, p.pos.y, 340, 0xffd75d, 0.85, 230);
          this.frameFlash(0xffd75d, 20, 0.65, 500);
          this.pillarFx(p.pos.x, p.pos.y, 0xffd75d, 180);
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
          if (tier >= 3) this.frameFlash(0xff2020, 36, 0.9, 560);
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
          this.burst(ex.x, ex.y, 28, 0x6ee7ff, 280, 0.42, 20, 28);
          this.spawnRing(ex.x, ex.y, 96, 0x6ee7ff, 0.34, 0.7);
          this.spawnFlash(ex.x, ex.y, 130, 0x6ee7ff, 0.7, 130);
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
        case 'eliteWarning': {
          this.frameFlash(0xffd75d, 22, 0.75, 700);
          if (p) this.spawnRingIn(p.pos.x, p.pos.y, 460, 190, 0xffd75d, 0.8, 0.7);
          break;
        }
        case 'eliteSpawn': {
          this.spawnRing(ex.x, ex.y, 200, 0xffd75d, 0.6);
          this.burst(ex.x, ex.y, 44, 0xffd75d, 340, 0.7, 22);
          this.cameras.main.shake(160, 0.0035);
          break;
        }
        case 'eliteKill': {
          // 精英击杀演出：金色全屏边框+光柱+双环+闪屏（与 kill 事件的爆裂叠成大场面）
          this.frameFlash(0xffd75d, 34, 0.9, 620);
          this.flashScreen(0xffd75d, 0.13, 320);
          this.spawnRing(ex.x, ex.y, 340, 0xffd75d, 0.7, 0.95);
          this.time.delayedCall(140, () => this.spawnRing(ex.x, ex.y, 460, 0xffffff, 0.8, 0.65));
          this.burst(ex.x, ex.y, 95, 0xffd75d, 540, 0.95, 24, 52, 2, 1.1);
          this.burst(ex.x, ex.y, 45, 0xffffff, 380, 0.7, 16, 52, 2, 1.2);
          this.spawnFlash(ex.x, ex.y, 380, 0xffd75d, 0.9, 240);
          this.pillarFx(ex.x, ex.y, 0xffd75d, 170);
          this.spawnResidue(ex.x, ex.y + 30, 340, 0xffd75d);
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
          const tier = ex.amount >= 50 ? 3 : ex.amount >= 25 ? 2 : 1;
          this.frameFlash(0xff9d5c, 18 + tier * 9, 0.85, 560);
          this.flashScreen(0xff9d5c, 0.05 + tier * 0.03, 260);
          this.spawnRing(p.pos.x, p.pos.y, 230 + tier * 85, 0xff9d5c, 0.55, 0.9);
          this.spawnRing(p.pos.x, p.pos.y, 150 + tier * 60, 0xffd75d, 0.46, 0.85);
          this.burst(p.pos.x, p.pos.y, 48 + tier * 30, 0xff9d5c, 470, 0.72, 24, 48, 2);
          this.burst(p.pos.x, p.pos.y - 30, 28 + tier * 16, 0xffd75d, 300, 0.88, 19, 48, 2);
          this.spawnFlash(p.pos.x, p.pos.y, 240 + tier * 60, 0xff9d5c, 0.7, 200);
          if (tier >= 3) this.hitStop(36);
          break;
        }
        case 'comboShockwave': {
          // 清屏时刻：全屏特效
          this.spawnRing(ex.x, ex.y, ex.radius || 420, 0xffd75d, 0.62, 1);
          this.spawnRing(ex.x, ex.y, (ex.radius || 420) * 0.72, 0xffffff, 0.5, 0.85);
          this.burst(ex.x, ex.y, 190, 0xffd75d, 700, 0.9, 26, 50, 2, 1.1);
          this.burst(ex.x, ex.y, 80, 0xffffff, 520, 0.65, 18, 50, 2, 1.2);
          this.frameFlash(0xffd75d, 38, 0.95, 640);
          this.spawnFlash(ex.x, ex.y, 520, 0xffd75d, 0.9, 260);
          this.hitStop(110);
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
          const bx = this.lastBossPos.x;
          const by = this.lastBossPos.y;
          this.frameFlash(0xff4040, 40, 0.95, 720);
          this.flashScreen(0xff4040, 0.18, 420);
          this.spawnRing(bx, by, 500, 0xff4040, 0.8, 0.95);
          this.burst(bx, by, 130, 0xff4040, 600, 1.0, 27, 52, 2, 1.05);
          this.burst(bx, by, 60, 0xff9d5c, 440, 0.85, 20, 52, 2, 1.1);
          this.pillarFx(bx, by + 60, 0xff4040, 240);
          this.hitStop(64);
          this.cameras.main.shake(340, 0.008);
          break;
        }
        case 'bossSkill': {
          // 预警+释放按技能分型：收缩环=蓄力判定，边框光=全屏警告
          const skill = String((ex.raw as { skill?: string }).skill ?? '');
          if (skill === 'summon') {
            this.spawnRingIn(ex.x, ex.y, 380, 140, 0xb45dff, 0.6, 0.9);
            this.pillarFx(ex.x, ex.y + 40, 0xb45dff, 190);
            this.burst(ex.x, ex.y, 85, 0xb45dff, 480, 0.8, 23, 50, 2, 1.1);
            this.frameFlash(0xb45dff, 24, 0.7, 520);
            this.flashScreen(0xb45dff, 0.09, 300);
          } else if (skill === 'charge') {
            // 蓄力预警（释放演出在 syncEnemies 判 charging 跳变）
            this.spawnRingIn(ex.x, ex.y, 340, 120, 0xff4040, 0.8, 0.95);
            this.frameFlash(0xff4040, 34, 0.9, 780);
            this.flashScreen(0xff4040, 0.12, 380);
            this.burst(ex.x, ex.y, 60, 0xff4040, 420, 0.65, 22, 50, 2, 1.15);
            this.cameras.main.shake(220, 0.006);
          } else if (skill === 'barrage') {
            this.spawnRing(ex.x, ex.y, 270, 0xff9d5c, 0.55, 0.9);
            this.burst(ex.x, ex.y - 30, 80, 0xff9d5c, 520, 0.75, 23, 50, 2, 1.1);
            this.frameFlash(0xff9d5c, 24, 0.7, 520);
            for (let i = 1; i <= 2; i++) {
              this.time.delayedCall(i * 380, () => {
                this.burst(this.lastBossPos.x, this.lastBossPos.y - 30, 55, 0xff7847, 480, 0.65, 21, 50, 2, 1.1);
                this.spawnRing(this.lastBossPos.x, this.lastBossPos.y, 220, 0xff9d5c, 0.5, 0.75);
              });
            }
          } else if (skill === 'collapse') {
            this.frameFlash(0xb45dff, 42, 0.95, 760);
            this.flashScreen(0xb45dff, 0.16, 460);
            if (p) this.spawnRingIn(p.pos.x, p.pos.y, 480, 180, 0xb45dff, 0.9, 0.9);
            this.spawnRing(ex.x, ex.y, 420, 0xb45dff, 0.75, 0.85);
            this.burst(ex.x, ex.y, 110, 0xb45dff, 580, 0.95, 25, 50, 2, 1.05);
            this.hitStop(52);
            this.cameras.main.shake(360, 0.009);
          } else {
            this.burst(ex.x, ex.y, 70, 0xff7847, 460, 0.7, 24, 50, 2);
            this.spawnRing(ex.x, ex.y, 240, 0xff7847, 0.55, 0.85);
          }
          break;
        }
        case 'bossKill': {
          // 多段连环爆：以 Boss 最后位置为中心逐圈炸开（事件本身不带坐标）
          const bx = this.lastBossPos.x;
          const by = this.lastBossPos.y;
          this.hitStop(205);
          this.cameras.main.shake(560, 0.015);
          this.flashScreen(0xffffff, 0.34, 340);
          this.burst(bx, by, 260, 0xff4040, 740, 1.45, 31, 52, 2, 1.0);
          this.burst(bx, by, 150, 0xffd75d, 560, 1.3, 23, 52, 2, 1.05);
          this.frameFlash(0xffd75d, 46, 0.95, 800);
          this.spawnFlash(bx, by, 640, 0xffffff, 0.95, 320);
          this.spawnRing(bx, by, 640, 0xffd75d, 1.0, 0.95);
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
        case 'meteorWarning': {
          if (this.time.now - this.meteorWarnAt >= 90) {
            this.meteorWarnAt = this.time.now;
            const r = ex.radius || 110;
            this.spawnRingIn(ex.x, ex.y, r * 2.1, r, 0xff9d5c, 0.55, 0.75);
          }
          break;
        }
        case 'meteorHit': {
          this.burst(ex.x, ex.y, 78, 0xff7847, 520, 0.8, 29, 44, 1, 1.15);
          this.burst(ex.x, ex.y, 22, 0xffffff, 360, 0.5, 15, 44, 1, 1.25);
          this.spawnRing(ex.x, ex.y, (ex.radius || 130) * 1.25, 0xff9d5c, 0.5, 0.9);
          this.spawnFlash(ex.x, ex.y, (ex.radius || 130) * 2.4, 0xff9d5c, 0.9, 190);
          this.spawnResidue(ex.x, ex.y + 14, (ex.radius || 130) * 1.7, 0xff7847);
          this.hitStopTier('meteor');
          this.cameras.main.shake(150, 0.004);
          break;
        }
        case 'nova': {
          this.spawnRing(ex.x, ex.y, ex.radius || 200, 0xffd75d, 0.46, 0.95);
          this.spawnRing(ex.x, ex.y, (ex.radius || 200) * 0.66, 0xffffff, 0.38, 0.8);
          this.burst(ex.x, ex.y, 36, 0xffd75d, 470, 0.55, 19, 44, 1, 1.15);
          this.spawnFlash(ex.x, ex.y, (ex.radius || 200) * 1.5, 0xffd75d, 0.6, 170);
          break;
        }
        case 'chain': {
          if (ex.points.length > 1) {
            this.chainLines.push({ points: ex.points, until: this.time.now + 210 });
            for (const pt of ex.points) {
              this.burst(pt.x, pt.y, 9, 0xb45dff, 300, 0.36, 16, 44, 1, 1.3);
              this.spawnFlash(pt.x, pt.y, 92, 0xb45dff, 0.7, 120);
            }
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
    this.tweens.killTweensOf(this.dimRect);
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

  /** 进化全屏级演出：压暗→金闪、双向流光、边框光、三环冲击波、螺旋粒子柱（武器名大字由 main 出）。 */
  private evolutionFx(): void {
    const p = this.session.sim?.state.player;
    this.hitStop(190);
    const w = this.scale.width;
    const h = this.scale.height;
    // 先压暗全屏聚光，再金闪爆发
    this.tweens.killTweensOf(this.dimRect);
    this.dimRect.setFillStyle(0x02040f, 0.34);
    this.tweens.add({ targets: this.dimRect, fillAlpha: 0, duration: 460, ease: 'Cubic.easeOut' });
    this.time.delayedCall(150, () => this.flashScreen(0xffd75d, 0.2, 380));
    this.frameFlash(0xffd75d, 44, 0.95, 820);
    // 双向流光扫过全屏
    this.sweepRect.setPosition(-w * 0.4, h / 2)
      .setDisplaySize(w * 0.55, h * 2.2)
      .setFillStyle(0xffd75d, 0.24).setAlpha(1);
    this.tweens.killTweensOf(this.sweepRect);
    this.tweens.add({
      targets: this.sweepRect, x: w * 1.4, alpha: 0,
      duration: 760, ease: 'Cubic.easeInOut',
    });
    const sweep2 = this.add.rectangle(w * 1.4, h / 2, w * 0.4, h * 2.2, 0xb45dff, 0.16)
      .setDepth(61).setScrollFactor(0).setAngle(-18);
    this.tweens.add({
      targets: sweep2, x: -w * 0.4, alpha: 0, duration: 900, delay: 120,
      ease: 'Cubic.easeInOut', onComplete: () => sweep2.destroy(),
    });
    if (p) {
      this.burst(p.pos.x, p.pos.y, 215, 0xffd75d, 720, 1.3, 25, 54, 2, 1.1);
      this.burst(p.pos.x, p.pos.y, 120, 0xb45dff, 560, 1.1, 21, 54, 2, 1.15);
      this.burst(p.pos.x, p.pos.y, 60, 0xffffff, 420, 0.9, 16, 54, 2, 1.2);
      this.spawnRing(p.pos.x, p.pos.y, 520, 0xffd75d, 0.9, 0.95);
      this.spawnRing(p.pos.x, p.pos.y, 350, 0xffffff, 0.75, 0.9);
      this.time.delayedCall(220, () => this.spawnRing(p.pos.x, p.pos.y, 660, 0xb45dff, 0.95, 0.75));
      this.spawnFlash(p.pos.x, p.pos.y, 560, 0xffd75d, 0.95, 300);
      this.pillarFx(p.pos.x, p.pos.y, 0xffd75d, 270);
      // 螺旋升起的进化粒子柱
      for (let i = 0; i < 96; i++) {
        const a = (i / 96) * Math.PI * 10;
        const r = 36 + (i % 7) * 16;
        this.spawnParticle(p.pos.x + Math.cos(a) * r, p.pos.y + 48 - (i % 13) * 9,
          Math.cos(a + 1.57) * 200, -400 - Math.random() * 260,
          1.0 + Math.random() * 0.5, 17 + Math.random() * 12,
          i % 3 ? 0xffd75d : 0xb45dff, { drag: 0.22, alpha: 0.95, depth: 55, prio: 2 });
      }
    }
    this.cameras.main.shake(380, 0.009);
  }
}
