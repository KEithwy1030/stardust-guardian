// GameScene：薄场景。固定步长推进模拟、精灵池同步状态快照、事件驱动特效。
// 好玩版参数写死：取景 zoom 桌面1.45/手机1.2、守卫120px、反馈梯子拉开、
// 受伤降噪（奖励永远比惩罚响）、粒子预算260、敌人 y 排序、武器表现。
import Phaser from 'phaser';
import { COLORS, ENEMY_VISUAL, GEM_BIG_DISPLAY } from '../assets';
import type { Session } from '../session';
import type { EnemyState, GemState, ProjectileState, SimEvent } from '../sim/types';
import { WEAPON_NAMES, readEventEx, readStateEx, type WeaponView } from '../ui/contract';

const STEP = 1 / 60;
const ARENA = 1200;
const PARTICLE_BUDGET = 260;
const GEM_RENDER_CAP = 80;
const DAMAGE_CAP = 18;

// 新素材接线：charger/splitter/small 用真素材、去染色（assets.ts 的
// ENEMY_VISUAL 仍是旧条图+染色顶替表，这里覆盖三键，其余照旧）。
const ENEMY_VISUAL_NEW: Record<string, { key: string; display: number; tint: number | null }> = {
  charger: { key: 'enemy-charger', display: 110, tint: null },
  splitter: { key: 'enemy-splitter', display: 96, tint: null },
  small: { key: 'enemy-small', display: 48, tint: null },
};

function enemyVisual(kind: string): { key: string; display: number; tint: number | null } {
  return ENEMY_VISUAL_NEW[kind] ?? ENEMY_VISUAL[kind] ?? ENEMY_VISUAL.chaser;
}

interface DamageSlot {
  text: Phaser.GameObjects.Text;
  enemyId: number;
  total: number;
  lastAt: number;
  crit: boolean;
}

export class GameScene extends Phaser.Scene {
  private session!: Session;

  private playerSprite!: Phaser.GameObjects.Sprite;
  private playerGlow!: Phaser.GameObjects.Sprite;
  private overlay!: Phaser.GameObjects.Graphics; // 精英金边/血条弧/守卫描边/定位环
  private chainGfx!: Phaser.GameObjects.Graphics;
  private starsFar!: Phaser.GameObjects.TileSprite;
  private starsNear!: Phaser.GameObjects.TileSprite;
  private titleOrbiters: { sprite: Phaser.GameObjects.Sprite; radius: number; speed: number; phase: number }[] = [];

  private enemySprites = new Map<number, Phaser.GameObjects.Sprite>();
  private projectileSprites = new Map<number, Phaser.GameObjects.Sprite>();
  private gemSprites = new Map<number, Phaser.GameObjects.Sprite>();
  private chestSprites = new Map<number, Phaser.GameObjects.Sprite>();
  private bladeSprites: Phaser.GameObjects.Sprite[] = [];
  private chainLines: { points: { x: number; y: number }[]; until: number; evolved: boolean }[] = [];

  private emitters: Record<string, Phaser.GameObjects.Particles.ParticleEmitter> = {};
  private muzzlePool: Phaser.GameObjects.Sprite[] = [];
  private ringPool: Phaser.GameObjects.Sprite[] = [];
  private damagePool: DamageSlot[] = [];

  private accumulator = 0;
  private hitStopUntil = 0;
  private heartbeatAcc = 0;
  private lastSteps = 0;
  private debugEl: HTMLElement | null = null;
  private debugAcc = 0;

  // 玩家视觉平滑（加速度1800/减速度2200，只影响表现不改模拟数值）
  private visualPos = { x: 0, y: 0 };
  private visualVel = { x: 0, y: 0 };
  private camCenter = { x: 0, y: 0 };
  private lookAhead = { x: 0, y: 0 };
  private dustAcc = 0;
  private trailAcc = 0;
  private dashFxUntil = 0;
  private afterimageAt = 0;
  private afterimages: Phaser.GameObjects.Sprite[] = [];
  private deathFxDone = false;
  private lastEventRadius = 170;
  private lastChainPoints: { x: number; y: number }[] = [];
  private lastPhase = '';

  constructor() {
    super('Game');
  }

  create(): void {
    this.session = this.registry.get('session') as Session;
    this.cameras.main.setBackgroundColor(COLORS.bg);
    this.buildBackground();
    this.buildEmitters();
    this.makeArrowTexture();

    this.playerGlow = this.add
      .sprite(0, 0, 'fx-dot')
      .setDisplaySize(130, 130)
      .setTint(COLORS.player)
      .setAlpha(0.22)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(18);
    this.playerSprite = this.add.sprite(0, 0, 'player').setDisplaySize(240, 240).setDepth(26);
    this.playAnim(this.playerSprite, 'player');
    this.overlay = this.add.graphics().setDepth(34);
    this.chainGfx = this.add.graphics().setDepth(44);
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
  }

  private isMobile(): boolean {
    return this.scale.width <= 700;
  }

  private applyZoom(): void {
    this.cameras.main.setZoom(this.isMobile() ? 1.2 : 1.45);
  }

  // ---------- 背景 ----------
  private buildBackground(): void {
    const nebulaTints = [0x2a3f8f, 0x5b2a86, 0x0f5f6e, 0x7a2a5e, 0x1d4e89, 0x4a2a7a, 0x0e6e5c];
    const spots: [number, number, number][] = [
      [-800, -700, 9], [700, -850, 11], [-950, 500, 8], [900, 750, 10],
      [0, -1050, 7], [-300, 950, 9], [1050, -100, 7],
    ];
    spots.forEach(([x, y, s], i) => {
      this.add
        .sprite(x, y, 'nebula')
        .setScale(s)
        .setTint(nebulaTints[i % nebulaTints.length])
        .setAlpha(0.2)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setScrollFactor(0.55)
        .setDepth(-8);
    });
    const { width, height } = this.scale;
    this.starsFar = this.add.tileSprite(0, 0, width, height, 'stars-far')
      .setOrigin(0).setScrollFactor(0).setDepth(-10);
    this.starsNear = this.add.tileSprite(0, 0, width, height, 'stars-near')
      .setOrigin(0).setScrollFactor(0).setDepth(-9);

    const g = this.add.graphics().setDepth(0);
    g.lineStyle(1, COLORS.player, 0.05);
    for (let v = -ARENA; v <= ARENA; v += 200) {
      g.lineBetween(v, -ARENA, v, ARENA);
      g.lineBetween(-ARENA, v, ARENA, v);
    }
    g.lineStyle(12, COLORS.player, 0.1);
    g.strokeRect(-ARENA, -ARENA, ARENA * 2, ARENA * 2);
    g.lineStyle(3, COLORS.player, 0.85);
    g.strokeRect(-ARENA, -ARENA, ARENA * 2, ARENA * 2);
    g.fillStyle(COLORS.player, 0.9);
    for (const [x, y] of [[-ARENA, -ARENA], [ARENA, -ARENA], [-ARENA, ARENA], [ARENA, ARENA]]) {
      g.fillCircle(x, y, 7);
    }
  }

  private buildTitleOrbiters(): void {
    const kinds = ['enemy-chaser', 'enemy-brute', 'enemy-chaser', 'enemy-chaser',
      'enemy-brute', 'enemy-chaser', 'enemy-chaser', 'enemy-brute'];
    kinds.forEach((key, i) => {
      const d = key === 'enemy-brute' ? 110 : 76;
      const sprite = this.add.sprite(0, 0, key).setDisplaySize(d, d).setDepth(15).setAlpha(0.92);
      this.playAnim(sprite, key);
      this.titleOrbiters.push({
        sprite, radius: 235 + (i % 3) * 42, speed: 0.22 + (i % 4) * 0.05,
        phase: (i / kinds.length) * Math.PI * 2,
      });
    });
    for (let i = 0; i < 12; i++) {
      const sprite = this.add.sprite(0, 0, 'gem')
        .setDisplaySize(i % 4 === 0 ? 40 : 26, i % 4 === 0 ? 40 : 26)
        .setBlendMode(Phaser.BlendModes.ADD).setDepth(16);
      this.playAnim(sprite, 'gem');
      this.titleOrbiters.push({
        sprite, radius: 185 + (i % 3) * 55, speed: -0.34 - (i % 3) * 0.06,
        phase: (i / 12) * Math.PI * 2,
      });
    }
  }

  private makeArrowTexture(): void {
    if (this.textures.exists('fx-arrow')) return;
    const g = this.add.graphics();
    g.fillStyle(0xff4d5e, 0.95);
    g.fillTriangle(8, 8, 8, 56, 56, 32);
    g.lineStyle(4, 0xffffff, 0.9);
    g.strokeTriangle(8, 8, 8, 56, 56, 32);
    g.generateTexture('fx-arrow', 64, 64);
    g.destroy();
  }

  private buildEmitters(): void {
    const make = (
      tint: number,
      speed: [number, number],
      lifespan: [number, number],
      scale: number,
      alphaStart: number,
      depth: number,
    ): Phaser.GameObjects.Particles.ParticleEmitter =>
      this.add
        .particles(0, 0, 'fx-dot', {
          speed: { min: speed[0], max: speed[1] },
          lifespan: { min: lifespan[0], max: lifespan[1] },
          scale: { start: scale, end: 0 },
          alpha: { start: alphaStart, end: 0 },
          tint,
          blendMode: 'ADD',
          emitting: false,
        })
        .setDepth(depth);

    // 普通粒子在角色层下（depth 8）；暴击/升级置顶（45）
    this.emitters = {
      sparks: make(COLORS.white, [50, 190], [100, 180], 0.18, 0.55, 8),
      sparksGold: make(COLORS.gold, [90, 320], [220, 420], 0.5, 0.9, 45),
      burstSmall: make(COLORS.chaser, [40, 260], [220, 420], 0.8, 1, 8),
      burstCharger: make(COLORS.charger, [50, 300], [240, 460], 0.85, 1, 8),
      burstSplitter: make(COLORS.splitter, [50, 320], [260, 500], 0.95, 1, 8),
      burstBrute: make(COLORS.brute, [60, 420], [420, 850], 1.2, 1, 8),
      burstElite: make(COLORS.gold, [70, 480], [500, 950], 1.35, 1, 45),
      burstGold: make(COLORS.gold, [80, 460], [520, 1050], 1.05, 1, 45),
      burstCyan: make(COLORS.player, [60, 520], [620, 1250], 1.3, 1, 45),
      gemFlash: make(COLORS.gem, [20, 95], [200, 360], 0.55, 0.9, 8),
      trail: make(COLORS.bolt, [0, 24], [120, 200], 0.24, 0.55, 7),
      dust: make(0x9db8d6, [10, 45], [300, 600], 0.5, 0.28, 7),
    };
  }

  /** 全局粒子预算 260：超预算自动削减本次爆发。 */
  private explode(emitter: Phaser.GameObjects.Particles.ParticleEmitter, count: number, x: number, y: number): void {
    let alive = 0;
    for (const e of Object.values(this.emitters)) alive += e.getAliveParticleCount();
    const allowed = Math.max(0, PARTICLE_BUDGET - alive);
    if (allowed <= 0) return;
    emitter.explode(Math.min(count, allowed), x, y);
  }

  // ---------- 主循环 ----------
  update(time: number, deltaMs: number): void {
    const cam = this.cameras.main;
    this.starsFar.tilePositionX = cam.scrollX * 0.3;
    this.starsFar.tilePositionY = cam.scrollY * 0.3;
    this.starsNear.tilePositionX = cam.scrollX * 0.6;
    this.starsNear.tilePositionY = cam.scrollY * 0.6;

    const sim = this.session.sim;
    if (!sim) {
      this.updateTitle(time);
      return;
    }

    const state = sim.state;
    const ex = readStateEx(state);
    const dtReal = Math.min(deltaMs / 1000, 0.05);

    if (!this.session.paused && (ex.phase === 'playing' || ex.phase === 'dying')) {
      const now = performance.now();
      if (now >= this.hitStopUntil) {
        this.accumulator += Math.min(deltaMs / 1000, 0.1);
        const input = this.session.input.sample();
        const events: SimEvent[] = [];
        let steps = 0;
        while (this.accumulator >= STEP && steps < 5) {
          events.push(...sim.step(STEP, input as never));
          this.accumulator -= STEP;
          steps++;
        }
        if (steps === 5) this.accumulator = 0;
        this.lastSteps = steps;
        if (events.length > 0) this.session.dispatchEvents(events);
      }
      // 濒死心跳：间隔随血量 1.1→0.7 秒，gain 0.16（audio 内）
      const p = state.player;
      const hpFrac = p.maxHp > 0 ? p.hp / p.maxHp : 1;
      if (hpFrac < 0.3 && ex.phase === 'playing') {
        this.heartbeatAcc += deltaMs;
        const interval = 700 + (Math.max(0, hpFrac) / 0.3) * 400;
        if (this.heartbeatAcc >= interval) {
          this.heartbeatAcc = 0;
          this.session.audio.heartbeat();
        }
      } else {
        this.heartbeatAcc = 0;
      }
    } else {
      this.accumulator = 0;
    }

    if (ex.phase === 'dying' && this.lastPhase !== 'dying') this.deathFx();
    this.lastPhase = ex.phase;

    this.updatePlayerVisual(dtReal);
    this.syncSprites(dtReal);
    this.updateWeapons(ex.weapons, ex.bladeAngle);
    this.updateCamera(dtReal);
    this.session.hud.update(state);
    this.updateDebug(deltaMs);
  }

  private updateTitle(time: number): void {
    const bob = Math.sin(time / 600) * 7;
    this.playerSprite.setVisible(true).setPosition(0, bob).setDisplaySize(240, 240);
    this.playerGlow.setVisible(true).setPosition(0, bob).setDisplaySize(300, 300).setAlpha(0.22);
    this.overlay.clear();
    const maxR = (this.scale.width / this.cameras.main.zoom) * 0.46;
    for (const o of this.titleOrbiters) {
      const a = o.phase + (time / 1000) * o.speed;
      const r = Math.min(o.radius, maxR);
      o.sprite.setVisible(true).setPosition(Math.cos(a) * r, Math.sin(a) * r * 0.82 + bob * 0.4);
      o.sprite.setFlipX(Math.cos(a) * o.speed > 0);
    }
    this.cameras.main.centerOn(0, this.isMobile() ? 105 : 60);
  }

  private enterTitle(): void {
    this.clearPools();
    this.playerSprite.setAlpha(1).setRotation(0);
    this.deathFxDone = false;
    this.lastPhase = '';
    this.cameras.main.resetFX();
    this.applyZoom();
  }

  // ---------- 玩家视觉平滑 / 相机 ----------
  private updatePlayerVisual(dt: number): void {
    const state = this.session.sim!.state;
    const p = state.player;
    const speed = Math.hypot(p.vel.x, p.vel.y);
    const dashing = speed > 600 || performance.now() < this.dashFxUntil;
    if (dashing) {
      this.visualVel = { x: p.vel.x, y: p.vel.y };
      this.visualPos.x += this.visualVel.x * dt;
      this.visualPos.y += this.visualVel.y * dt;
      // 冲刺残影（最多 5 个）
      const now = performance.now();
      if (now - this.afterimageAt > 45 && this.afterimages.length < 5) {
        this.afterimageAt = now;
        const ghost = this.add
          .sprite(this.visualPos.x, this.visualPos.y, 'player', this.playerSprite.frame.name)
          .setDisplaySize(120, 120)
          .setTint(COLORS.player)
          .setAlpha(0.45)
          .setFlipX(this.playerSprite.flipX)
          .setDepth(19);
        this.afterimages.push(ghost);
        this.tweens.add({
          targets: ghost, alpha: 0, duration: 260,
          onComplete: () => {
            ghost.destroy();
            this.afterimages = this.afterimages.filter((g) => g !== ghost);
          },
        });
      }
    } else {
      const desiredX = p.vel.x + (p.pos.x - this.visualPos.x) * 10;
      const desiredY = p.vel.y + (p.pos.y - this.visualPos.y) * 10;
      let dvx = desiredX - this.visualVel.x;
      let dvy = desiredY - this.visualVel.y;
      const dv = Math.hypot(dvx, dvy);
      const speedingUp = Math.hypot(desiredX, desiredY) > Math.hypot(this.visualVel.x, this.visualVel.y);
      const maxDv = (speedingUp ? 1800 : 2200) * dt;
      if (dv > maxDv && dv > 0) {
        dvx = (dvx / dv) * maxDv;
        dvy = (dvy / dv) * maxDv;
      }
      this.visualVel.x += dvx;
      this.visualVel.y += dvy;
      this.visualPos.x += this.visualVel.x * dt;
      this.visualPos.y += this.visualVel.y * dt;
    }
    if (Math.hypot(p.pos.x - this.visualPos.x, p.pos.y - this.visualPos.y) > 160) {
      this.visualPos = { x: p.pos.x, y: p.pos.y };
      this.visualVel = { x: p.vel.x, y: p.vel.y };
    }
    // 脚下尘土 8 粒子/秒
    const vSpeed = Math.hypot(this.visualVel.x, this.visualVel.y);
    if (vSpeed > 60 && readStateEx(state).phase === 'playing') {
      this.dustAcc += dt * 8;
      while (this.dustAcc >= 1) {
        this.dustAcc -= 1;
        this.explode(this.emitters.dust, 1, this.visualPos.x, this.visualPos.y + 42);
      }
    }
  }

  private updateCamera(dt: number): void {
    const cam = this.cameras.main;
    const vSpeed = Math.hypot(this.visualVel.x, this.visualVel.y);
    const targetLook =
      vSpeed > 30
        ? { x: (this.visualVel.x / vSpeed) * 70, y: (this.visualVel.y / vSpeed) * 70 }
        : { x: 0, y: 0 };
    const lk = Math.min(1, dt * 3.2);
    this.lookAhead.x += (targetLook.x - this.lookAhead.x) * lk;
    this.lookAhead.y += (targetLook.y - this.lookAhead.y) * lk;
    const tx = this.visualPos.x + this.lookAhead.x;
    const ty = this.visualPos.y + this.lookAhead.y;
    const ck = Math.min(1, dt * 7);
    this.camCenter.x += (tx - this.camCenter.x) * ck;
    this.camCenter.y += (ty - this.camCenter.y) * ck;
    const halfW = cam.width / 2 / cam.zoom;
    const halfH = cam.height / 2 / cam.zoom;
    const cx = halfW >= ARENA ? 0 : Phaser.Math.Clamp(this.camCenter.x, -ARENA + halfW, ARENA - halfW);
    const cy = halfH >= ARENA ? 0 : Phaser.Math.Clamp(this.camCenter.y, -ARENA + halfH, ARENA - halfH);
    cam.centerOn(cx, cy);
  }

  // ---------- 状态快照 → 精灵 ----------
  private syncSprites(dt: number): void {
    const state = this.session.sim!.state;
    const ex = readStateEx(state);
    const p = state.player;
    const now = performance.now();

    if (ex.phase !== 'dead' && !this.deathFxDone) {
      this.playerSprite.setVisible(true).setPosition(this.visualPos.x, this.visualPos.y)
        .setDisplaySize(120, 120);
      this.playerGlow.setVisible(true).setPosition(this.visualPos.x, this.visualPos.y)
        .setDisplaySize(130, 130).setAlpha(0.22);
      const cos = Math.cos(p.facing);
      if (cos < -0.08) this.playerSprite.setFlipX(true);
      else if (cos > 0.08) this.playerSprite.setFlipX(false);
      // 身体倾斜 ±8°
      const tilt = Phaser.Math.Clamp(this.visualVel.x / 260, -1, 1) * Phaser.Math.DegToRad(8);
      this.playerSprite.setRotation(tilt);
      this.playerSprite.setDepth(20 + ((this.visualPos.y + ARENA) / (ARENA * 2)) * 12);
      const speed = Math.hypot(p.vel.x, p.vel.y);
      if (speed > 12) this.playAnim(this.playerSprite, 'player');
      else if (this.playerSprite.anims.isPlaying) {
        this.playerSprite.anims.stop();
        this.playerSprite.setFrame(0);
      }
      const invuln = state.time < p.invulnUntil;
      this.playerSprite.setAlpha(invuln ? (Math.floor(state.time * 18) % 2 === 0 ? 0.45 : 0.9) : 1);
    }

    this.syncPool(this.enemySprites, state.enemies, (e) => this.makeEnemy(e), (sprite, e) => {
      const rec = e as EnemyState & { elite?: boolean };
      if (sprite.getData('elite') !== (rec.elite === true)) {
        sprite.setData('elite', rec.elite === true);
        const visual = enemyVisual(e.kind);
        const d = visual.display * (rec.elite ? 1.6 : 1);
        sprite.setDisplaySize(d, d);
        sprite.setData('baseScale', sprite.scaleX);
      }
      sprite.setData('kind', e.kind);
      const knockUntil = (sprite.getData('knockUntil') as number) ?? 0;
      const knockFrac = Math.max(0, (knockUntil - now) / 120);
      const kx = ((sprite.getData('knockX') as number) ?? 0) * knockFrac;
      const ky = ((sprite.getData('knockY') as number) ?? 0) * knockFrac;
      sprite.setPosition(e.pos.x + kx, e.pos.y + ky);
      sprite.setDepth(20 + ((e.pos.y + ARENA) / (ARENA * 2)) * 12);
      if (e.vel.x < -6) sprite.setFlipX(true);
      else if (e.vel.x > 6) sprite.setFlipX(false);
      // 受击 squash 0.82×1.18 / 70ms
      const base = sprite.getData('baseScale') as number;
      const squash = now < ((sprite.getData('squashUntil') as number) ?? 0);
      sprite.setScale(base * (squash ? 0.82 : 1), base * (squash ? 1.18 : 1));
      if (state.time < e.flashUntil) sprite.setTintFill(0xffffff);
      else {
        const tint = enemyVisual(e.kind).tint;
        if (tint) sprite.setTint(tint);
        else sprite.clearTint();
      }
    });

    this.trailAcc += dt;
    const emitTrail = this.trailAcc >= 0.07;
    if (emitTrail) this.trailAcc = 0;
    this.syncPool(this.projectileSprites, state.projectiles, (pr) => this.makeProjectile(pr), (sprite, pr) => {
      sprite.setPosition(pr.pos.x, pr.pos.y);
      sprite.setRotation(Math.atan2(pr.vel.y, pr.vel.x));
      if (emitTrail) {
        this.explode(this.emitters.trail, 1, pr.pos.x, pr.pos.y);
      }
    });

    // 宝石超过 80 颗合并显示：只画价值最高的前 80
    let gems = state.gems;
    if (gems.length > GEM_RENDER_CAP) {
      gems = [...gems].sort((a, b) => b.value - a.value).slice(0, GEM_RENDER_CAP);
    }
    this.syncPool(this.gemSprites, gems, (gem) => this.makeGem(gem), (sprite, gem) => {
      sprite.setPosition(gem.pos.x, gem.pos.y);
      const big = sprite.getData('big') as boolean;
      if (big !== gem.big) {
        sprite.setData('big', gem.big);
        const d = gem.big ? GEM_BIG_DISPLAY : 24;
        sprite.setDisplaySize(d, d).setAlpha(gem.big ? 0.95 : 0.75);
      }
    });

    const chests = (state as { chests?: { id: number; pos: { x: number; y: number } }[] }).chests ?? [];
    this.syncPool(this.chestSprites, chests, (c) => {
      const sprite = this.add.sprite(c.pos.x, c.pos.y, 'chest')
        .setDisplaySize(76, 76).setDepth(10);
      this.playAnim(sprite, 'chest');
      this.tweens.add({
        targets: sprite, scaleX: sprite.scaleX * 1.14, scaleY: sprite.scaleY * 1.14,
        duration: 520, yoyo: true, repeat: -1, ease: 'Sine.easeInOut',
      });
      return sprite;
    }, (sprite, c) => sprite.setPosition(c.pos.x, c.pos.y));

    this.drawOverlay(state);
  }

  private drawOverlay(state: typeof this.session.sim extends null ? never : NonNullable<typeof this.session.sim>['state']): void {
    const g = this.overlay;
    g.clear();
    // 守卫：脚下白色定位环 + 2px 青色描边
    if (this.playerSprite.visible) {
      g.lineStyle(3, 0xffffff, 0.85);
      g.strokeEllipse(this.visualPos.x, this.visualPos.y + 46, 74, 24);
      g.lineStyle(2, COLORS.player, 0.9);
      g.strokeCircle(this.visualPos.x, this.visualPos.y, 56);
    }
    // 精英金边 + 血条弧；重锤者血条弧
    for (const e of state.enemies) {
      const rec = e as EnemyState & { elite?: boolean };
      const display = enemyVisual(e.kind).display;
      const disp = display * (rec.elite ? 1.6 : 1);
      if (rec.elite) {
        g.lineStyle(3, COLORS.gold, 0.95);
        g.strokeCircle(e.pos.x, e.pos.y, disp * 0.52);
      }
      if ((e as EnemyState & { charging?: boolean }).charging) {
        // charger 蓄力预警：红圈收缩 + 朝玩家方向线
        const pulse = 0.75 + Math.sin(performance.now() / 70) * 0.25;
        g.lineStyle(4, 0xff4d5e, pulse);
        g.strokeCircle(e.pos.x, e.pos.y, disp * 0.62);
        const a = Math.atan2(state.player.pos.y - e.pos.y, state.player.pos.x - e.pos.x);
        g.lineStyle(3, 0xff4d5e, 0.55);
        g.lineBetween(e.pos.x, e.pos.y, e.pos.x + Math.cos(a) * 150, e.pos.y + Math.sin(a) * 150);
      }
      if (rec.elite || e.kind === 'brute') {
        const frac = e.maxHp > 0 ? Math.max(0, e.hp / e.maxHp) : 0;
        const r = disp * 0.58;
        g.lineStyle(5, 0x000000, 0.45);
        g.beginPath();
        g.arc(e.pos.x, e.pos.y, r, -Math.PI / 2, Math.PI * 1.5, false);
        g.strokePath();
        g.lineStyle(5, rec.elite ? COLORS.gold : COLORS.brute, 0.95);
        g.beginPath();
        g.arc(e.pos.x, e.pos.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac, false);
        g.strokePath();
      }
    }
    // 连锁闪电
    const cg = this.chainGfx;
    cg.clear();
    const now = performance.now();
    this.chainLines = this.chainLines.filter((l) => l.until > now);
    for (const line of this.chainLines) {
      cg.lineStyle(line.evolved ? 5 : 3, line.evolved ? COLORS.gold : COLORS.player, 0.9);
      cg.beginPath();
      line.points.forEach((pt, i) => {
        if (i === 0) cg.moveTo(pt.x, pt.y);
        else cg.lineTo(pt.x, pt.y);
      });
      cg.strokePath();
    }
  }

  private syncPool<T extends { id: number }>(
    pool: Map<number, Phaser.GameObjects.Sprite>,
    entities: T[],
    create: (entity: T) => Phaser.GameObjects.Sprite,
    update: (sprite: Phaser.GameObjects.Sprite, entity: T) => void,
  ): void {
    const seen = new Set<number>();
    for (const entity of entities) {
      seen.add(entity.id);
      let sprite = pool.get(entity.id);
      if (!sprite) {
        sprite = create(entity);
        pool.set(entity.id, sprite);
      }
      update(sprite, entity);
    }
    for (const [id, sprite] of pool) {
      if (!seen.has(id)) {
        sprite.destroy();
        pool.delete(id);
      }
    }
  }

  private makeEnemy(e: EnemyState): Phaser.GameObjects.Sprite {
    const visual = enemyVisual(e.kind);
    const sprite = this.add.sprite(e.pos.x, e.pos.y, visual.key)
      .setDisplaySize(visual.display, visual.display);
    if (visual.tint) sprite.setTint(visual.tint);
    sprite.setData('baseScale', sprite.scaleX);
    sprite.setData('kind', e.kind);
    sprite.setData('elite', (e as EnemyState & { elite?: boolean }).elite === true);
    this.playAnim(sprite, visual.key);
    if (sprite.anims.currentAnim) sprite.anims.setProgress(Math.random());
    return sprite;
  }

  private makeProjectile(pr: ProjectileState): Phaser.GameObjects.Sprite {
    return this.add
      .sprite(pr.pos.x, pr.pos.y, 'projectile')
      .setDisplaySize(48, 20)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(35);
  }

  private makeGem(gem: GemState): Phaser.GameObjects.Sprite {
    const d = gem.big ? GEM_BIG_DISPLAY : 24;
    const sprite = this.add
      .sprite(gem.pos.x, gem.pos.y, 'gem')
      .setDisplaySize(d, d)
      .setAlpha(gem.big ? 0.95 : 0.75)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(6)
      .setData('big', gem.big);
    this.playAnim(sprite, 'gem');
    if (sprite.anims.currentAnim) sprite.anims.setProgress(Math.random());
    return sprite;
  }

  private playAnim(sprite: Phaser.GameObjects.Sprite, assetKey: string): void {
    const animKey =
      assetKey === 'player' ? 'player-run'
      : assetKey === 'enemy-chaser' ? 'chaser-run'
      : assetKey === 'enemy-brute' ? 'brute-run'
      : assetKey === 'enemy-charger' ? 'charger-run'
      : assetKey === 'enemy-splitter' ? 'splitter-run'
      : assetKey === 'enemy-small' ? 'small-run'
      : assetKey === 'chest' ? 'chest-glow'
      : assetKey === 'gem' ? 'gem-spin'
      : undefined;
    if (!animKey || !this.anims.exists(animKey)) return;
    if (sprite.anims.currentAnim?.key !== animKey || !sprite.anims.isPlaying) {
      sprite.play(animKey);
    }
  }

  // ---------- 武器表现 ----------
  private updateWeapons(weapons: WeaponView[], bladeAngle: number): void {
    const blades = weapons.find((w) => w.id === 'blades');
    const px = this.visualPos.x;
    const py = this.visualPos.y;
    // 模拟：2 把半径90；进化 4 把双圈（内90/外150）
    const bladeCount = blades ? (blades.evolved ? 4 : 2) : 0;
    while (this.bladeSprites.length < bladeCount) {
      this.bladeSprites.push(
        this.add.sprite(px, py, 'weapon-blade').setBlendMode(Phaser.BlendModes.ADD).setDepth(36),
      );
    }
    this.bladeSprites.forEach((sprite, i) => {
      if (i >= bladeCount || !blades) {
        sprite.setVisible(false);
        return;
      }
      const perRing = blades.evolved ? 2 : bladeCount;
      const ring = blades.evolved && i >= 2 ? 1 : 0;
      const a = bladeAngle + ((i % perRing) / perRing) * Math.PI * 2 + ring * 0.8;
      const r = ring === 1 ? 150 : 90;
      sprite.setVisible(this.playerSprite.visible)
        .setPosition(px + Math.cos(a) * r, py + Math.sin(a) * r)
        .setDisplaySize(blades.evolved ? 56 : 48, blades.evolved ? 56 : 48)
        .setRotation(a + Math.PI / 2);
      if (blades.evolved) sprite.setTint(COLORS.gold);
      else sprite.clearTint();
    });
  }

  // ---------- 事件 → 特效 ----------
  private handleFx(events: SimEvent[]): void {
    const state = this.session.sim?.state;
    for (const ev of events) {
      const ex = readEventEx(ev);
      switch (ev.type) {
        case 'fire': {
          const e = ev as { pos: { x: number; y: number }; angle: number };
          this.muzzleFlash(e.pos.x + Math.cos(e.angle) * 42, e.pos.y + Math.sin(e.angle) * 42);
          break;
        }
        case 'hit': {
          const e = ev as { enemyId: number; pos: { x: number; y: number }; damage: number; crit: boolean };
          if (e.crit) this.explode(this.emitters.sparksGold, 8, e.pos.x, e.pos.y);
          else this.explode(this.emitters.sparks, 5, e.pos.x, e.pos.y);
          this.damageNumber(e.enemyId, e.pos.x, e.pos.y - 34, e.damage, e.crit);
          const sprite = this.enemySprites.get(e.enemyId);
          if (sprite && state) {
            sprite.setData('squashUntil', performance.now() + 70);
            const dx = e.pos.x - state.player.pos.x;
            const dy = e.pos.y - state.player.pos.y;
            const d = Math.hypot(dx, dy) || 1;
            sprite.setData('knockX', (dx / d) * 11);
            sprite.setData('knockY', (dy / d) * 11);
            sprite.setData('knockUntil', performance.now() + 120);
          }
          break;
        }
        case 'kill': {
          const sprite = this.enemySprites.get((ev as { enemyId: number }).enemyId);
          const elite = ex.elite || sprite?.getData('elite') === true;
          const kind = ex.kind || (sprite?.getData('kind') as string) || 'chaser';
          this.killFx(kind, elite, ex.x, ex.y);
          break;
        }
        case 'gemPickup': {
          this.explode(this.emitters.gemFlash, 4, ex.x, ex.y);
          this.flyGemToXpBar(ex.x, ex.y);
          break;
        }
        case 'levelup': {
          if (state) {
            const { x, y } = state.player.pos;
            this.explode(this.emitters.burstGold, 90, x, y);
            this.spawnRing(x, y, COLORS.gold, 520, 650, 45);
            this.fullscreenFlash(COLORS.gold, 0.18, 120);
            this.levelupGlow();
          }
          break;
        }
        case 'hurt': {
          let angle = 0;
          if (state && state.enemies.length > 0) {
            let nearest = state.enemies[0];
            let nd = Infinity;
            for (const en of state.enemies) {
              const d = Math.hypot(en.pos.x - state.player.pos.x, en.pos.y - state.player.pos.y);
              if (d < nd) {
                nd = d;
                nearest = en;
              }
            }
            angle = Math.atan2(
              nearest.pos.y - state.player.pos.y,
              nearest.pos.x - state.player.pos.x,
            );
          }
          this.session.hud.flashHurt(angle);
          this.shake(120, 3);
          break;
        }
        case 'death': {
          this.deathFx();
          break;
        }
        default: {
          const raw = ev as { radius?: number; points?: { x: number; y: number }[] };
          if (typeof raw.radius === 'number') this.lastEventRadius = raw.radius;
          if (Array.isArray(raw.points)) this.lastChainPoints = raw.points;
          this.extraFx(ex.type, ex.x, ex.y, ex.angle, ex.amount, ex.label);
          break;
        }
      }
    }
  }

  private killFx(kind: string, elite: boolean, x: number, y: number): void {
    if (elite) {
      this.explode(this.emitters.burstElite, 80, x, y);
      this.spawnRing(x, y, COLORS.gold, 440, 520, 45);
      this.hitStopUntil = performance.now() + 110;
      this.shake(220, 7);
    } else if (kind === 'brute') {
      this.explode(this.emitters.burstBrute, 54, x, y);
      this.spawnRing(x, y, COLORS.brute, 360, 460, 9);
      this.hitStopUntil = performance.now() + 90;
      this.shake(180, 5);
    } else if (kind === 'charger') {
      this.explode(this.emitters.burstCharger, 16, x, y);
    } else if (kind === 'splitter') {
      this.explode(this.emitters.burstSplitter, 22, x, y);
      this.spawnRing(x, y, COLORS.splitter, 200, 340, 9);
    } else {
      // 小怪击杀：14 粒子 / 420ms
      this.explode(this.emitters.burstSmall, 14, x, y);
    }
    this.killPop(kind, x, y);
  }

  private extraFx(type: string, x: number, y: number, angle: number, amount: number, label: string): void {
    const state = this.session.sim?.state;
    const px = state?.player.pos.x ?? this.visualPos.x;
    const py = state?.player.pos.y ?? this.visualPos.y;
    switch (type) {
      case 'dash': {
        this.dashFxUntil = performance.now() + 320;
        this.spawnRing(px, py, COLORS.player, 170, 300, 9);
        this.explode(this.emitters.trail, 10, px, py);
        break;
      }
      case 'tideWarning': {
        this.tideArrow(angle);
        break;
      }
      case 'eliteSpawn': {
        this.shake(220, 4);
        if (x !== 0 || y !== 0) this.spawnRing(x, y, COLORS.gold, 320, 600, 45);
        break;
      }
      case 'chest': {
        this.spawnRing(x, y, COLORS.gold, 240, 520, 9);
        this.explode(this.emitters.burstGold, 24, x, y);
        break;
      }
      case 'chestOpen': {
        this.explode(this.emitters.burstGold, 56, x, y);
        this.spawnRing(x, y, COLORS.gold, 380, 560, 45);
        this.shake(160, 4);
        this.floatText(x, y - 60, '回血 + 稀有三选一！', '#ffd76e', 24);
        break;
      }
      case 'nova': {
        const radius = (this.lastEventRadius ?? 170);
        this.spawnRing(px, py, COLORS.player, radius * 2, 420, 9);
        this.explode(this.emitters.gemFlash, 16, px, py);
        break;
      }
      case 'chain': {
        if (this.lastChainPoints.length > 1) {
          this.chainLines.push({
            points: this.lastChainPoints,
            until: performance.now() + 180,
            evolved: this.lastChainPoints.length > 5,
          });
        }
        break;
      }
      case 'milestone': {
        this.spawnRing(px, py, COLORS.gem, 300, 520, 9);
        this.explode(this.emitters.gemFlash, 18, px, py);
        break;
      }
      case 'comboMilestone': {
        const n = amount >= 50 ? 50 : amount >= 25 ? 25 : 10;
        this.session.hud.showBigText(`${n} 连杀！`);
        this.spawnRing(px, py, COLORS.gold, 340 + n * 4, 560, 45);
        this.shake(160, n >= 50 ? 4 : n >= 25 ? 3 : 2);
        this.explode(this.emitters.burstGold, 30 + n, px, py);
        break;
      }
      case 'evolution': {
        this.fullscreenFlash(COLORS.gold, 0.3, 320);
        this.explode(this.emitters.burstGold, 110, px, py);
        this.spawnRing(px, py, COLORS.gold, 720, 800, 45);
        this.shake(260, 6);
        this.session.hud.showBigText(label ? `武器进化 · ${WEAPON_NAMES[label] ?? label}` : '武器进化！');
        break;
      }
      case 'revive': {
        this.deathFxDone = false;
        this.playerSprite.setVisible(true).setAlpha(1);
        this.playerGlow.setVisible(true);
        this.visualPos = { x: px, y: py };
        this.explode(this.emitters.burstCyan, 70, px, py);
        this.explode(this.emitters.burstGold, 40, px, py);
        this.spawnRing(px, py, COLORS.player, 460, 650, 45);
        this.fullscreenFlash(COLORS.player, 0.22, 240);
        break;
      }
    }
  }

  private deathFx(): void {
    if (this.deathFxDone) return;
    this.deathFxDone = true;
    const state = this.session.sim?.state;
    const x = state?.player.pos.x ?? this.visualPos.x;
    const y = state?.player.pos.y ?? this.visualPos.y;
    this.explode(this.emitters.burstCyan, 120, x, y);
    this.spawnRing(x, y, COLORS.player, 560, 900, 45);
    this.shake(350, 8);
    this.playerSprite.setVisible(false);
    this.playerGlow.setVisible(false);
    this.cameras.main.fade(1300, 4, 7, 20);
  }

  private tideArrow(angle: number): void {
    const cam = this.cameras.main;
    const cx = cam.width / 2;
    const cy = cam.height / 2;
    const dist = Math.min(cam.width, cam.height) / 2 - 76;
    const arrow = this.add
      .sprite(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, 'fx-arrow')
      .setScrollFactor(0)
      .setDepth(60)
      .setRotation(angle)
      .setDisplaySize(64, 64);
    this.tweens.add({
      targets: arrow, alpha: 0.25, duration: 280, yoyo: true, repeat: 5,
      onComplete: () => arrow.destroy(),
    });
  }

  private fullscreenFlash(color: number, alpha: number, duration: number): void {
    const rect = this.add
      .rectangle(0, 0, this.scale.width, this.scale.height, color, alpha)
      .setOrigin(0)
      .setScrollFactor(0)
      .setDepth(55);
    this.tweens.add({
      targets: rect, alpha: 0, duration,
      onComplete: () => rect.destroy(),
    });
  }

  private flyGemToXpBar(x: number, y: number): void {
    const cam = this.cameras.main;
    const target = cam.getWorldPoint(cam.width / 2, cam.height - 6);
    const sprite = this.add.sprite(x, y, 'gem')
      .setDisplaySize(26, 26)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(46);
    const ctrl = { x: (x + target.x) / 2, y: Math.min(y, target.y) - 130 };
    const obj = { t: 0 };
    this.tweens.add({
      targets: obj,
      t: 1,
      duration: 420,
      ease: 'Cubic.easeIn',
      onUpdate: () => {
        const t = obj.t;
        const ix = (1 - t) * (1 - t) * x + 2 * (1 - t) * t * ctrl.x + t * t * target.x;
        const iy = (1 - t) * (1 - t) * y + 2 * (1 - t) * t * ctrl.y + t * t * target.y;
        sprite.setPosition(ix, iy).setDisplaySize(26 - 12 * t, 26 - 12 * t);
      },
      onComplete: () => {
        sprite.destroy();
        this.spawnRing(this.visualPos.x, this.visualPos.y, COLORS.gem, 90, 300, 9);
        this.session.hud.pulseXp();
      },
    });
  }

  private shake(durationMs: number, px: number): void {
    const cam = this.cameras.main;
    cam.shake(durationMs, px / Math.max(1, cam.width));
  }

  private muzzleFlash(x: number, y: number): void {
    let sprite = this.muzzlePool.find((s) => !s.visible);
    if (!sprite) {
      if (this.muzzlePool.length >= 8) sprite = this.muzzlePool[0];
      else {
        sprite = this.add.sprite(x, y, 'fx-dot')
          .setTint(COLORS.bolt).setBlendMode(Phaser.BlendModes.ADD).setDepth(36);
        this.muzzlePool.push(sprite);
      }
    }
    this.tweens.killTweensOf(sprite);
    sprite.setVisible(true).setPosition(x, y).setDisplaySize(46, 46).setAlpha(0.85);
    this.tweens.add({
      targets: sprite, alpha: 0, displayWidth: 18, displayHeight: 18, duration: 70,
      onComplete: () => sprite!.setVisible(false),
    });
  }

  private spawnRing(x: number, y: number, tint: number, diameter: number, duration: number, depth: number): void {
    let ring = this.ringPool.find((s) => !s.visible);
    if (!ring) {
      if (this.ringPool.length >= 10) ring = this.ringPool[0];
      else {
        ring = this.add.sprite(x, y, 'fx-ring').setBlendMode(Phaser.BlendModes.ADD);
        this.ringPool.push(ring);
      }
    }
    this.tweens.killTweensOf(ring);
    const targetScale = diameter / 128;
    ring.setVisible(true).setPosition(x, y).setTint(tint).setDepth(depth)
      .setScale(targetScale * 0.15).setAlpha(0.95);
    this.tweens.add({
      targets: ring, scaleX: targetScale, scaleY: targetScale, alpha: 0,
      duration, ease: 'Cubic.easeOut',
      onComplete: () => ring!.setVisible(false),
    });
  }

  private killPop(kind: string, x: number, y: number): void {
    const visual = enemyVisual(kind);
    const ghost = this.add.sprite(x, y, visual.key)
      .setDisplaySize(visual.display, visual.display).setDepth(33).setTintFill(0xffffff);
    const base = ghost.scaleX;
    this.tweens.add({
      targets: ghost, scaleX: base * 1.45, scaleY: base * 1.45, alpha: 0,
      duration: 170, ease: 'Cubic.easeOut',
      onComplete: () => ghost.destroy(),
    });
  }

  private levelupGlow(): void {
    this.tweens.killTweensOf(this.playerGlow);
    this.playerGlow.setTint(COLORS.gold).setAlpha(0.85).setDisplaySize(300, 300);
    this.tweens.add({
      targets: this.playerGlow, alpha: 0.22, displayWidth: 130, displayHeight: 130,
      duration: 800, ease: 'Cubic.easeOut',
      onComplete: () => this.playerGlow.setTint(COLORS.player),
    });
  }

  private floatText(x: number, y: number, content: string, color: string, size: number): void {
    const text = this.add
      .text(x, y, content, {
        fontFamily: 'system-ui, sans-serif', fontStyle: 'bold', fontSize: `${size}px`,
        color, stroke: 'rgba(0,0,0,0.8)', strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(50);
    this.tweens.add({
      targets: text, y: y - 56, alpha: 0, duration: 1100, ease: 'Cubic.easeOut',
      onComplete: () => text.destroy(),
    });
  }

  private damageNumber(enemyId: number, x: number, y: number, amount: number, crit: boolean): void {
    const now = performance.now();
    // 同怪 0.25 秒内合并；同屏上限 18
    let slot = this.damagePool.find(
      (s) => s.text.visible && s.enemyId === enemyId && now - s.lastAt < 250,
    );
    if (slot) {
      slot.total += amount;
      slot.crit = slot.crit || crit;
      slot.lastAt = now;
      slot.text.setText(String(Math.round(slot.total)));
      slot.text.setFontSize(slot.crit ? 26 : 18);
      slot.text.setColor(slot.crit ? '#ffd76e' : '#ffffff');
      this.tweens.killTweensOf(slot.text);
      slot.text.setPosition(x, y).setAlpha(1).setScale(slot.crit ? 1.35 : 1.15);
      this.tweens.add({
        targets: slot.text, y: y - 40, alpha: 0, scaleX: 1, scaleY: 1,
        duration: 520, ease: 'Cubic.easeOut',
        onComplete: () => slot!.text.setVisible(false),
      });
      return;
    }
    slot = this.damagePool.find((s) => !s.text.visible);
    if (!slot) {
      if (this.damagePool.length < DAMAGE_CAP) {
        const text = this.add
          .text(0, 0, '', {
            fontFamily: 'system-ui, sans-serif', fontStyle: 'bold',
            color: '#ffffff', stroke: 'rgba(0,0,0,0.8)', strokeThickness: 4,
          })
          .setOrigin(0.5)
          .setDepth(50)
          .setVisible(false);
        slot = { text, enemyId: -1, total: 0, lastAt: 0, crit: false };
        this.damagePool.push(slot);
      } else {
        slot = this.damagePool.reduce((a, b) => (a.lastAt <= b.lastAt ? a : b));
      }
    }
    slot.enemyId = enemyId;
    slot.total = amount;
    slot.crit = crit;
    slot.lastAt = now;
    const { text } = slot;
    this.tweens.killTweensOf(text);
    text
      .setText(String(Math.round(amount)))
      .setFontSize(crit ? 26 : 18)
      .setColor(crit ? '#ffd76e' : '#ffffff')
      .setPosition(x + (Math.random() * 14 - 7), y)
      .setAlpha(1)
      .setScale(crit ? 1.35 : 1)
      .setVisible(true);
    this.tweens.add({
      targets: text, y: y - 40, alpha: 0, scaleX: 1, scaleY: 1,
      duration: 520, ease: 'Cubic.easeOut',
      onComplete: () => text.setVisible(false),
    });
  }

  // ---------- 新局重置 / 相机 ----------
  private clearPools(): void {
    for (const pool of [this.enemySprites, this.projectileSprites, this.gemSprites]) {
      for (const sprite of pool.values()) sprite.destroy();
      pool.clear();
    }
    for (const chest of this.chestSprites.values()) {
      this.tweens.killTweensOf(chest);
      chest.destroy();
    }
    this.chestSprites.clear();
    this.chainLines = [];
    for (const slot of this.damagePool) slot.text.setVisible(false);
  }

  private resetRun(): void {
    this.clearPools();
    for (const o of this.titleOrbiters) o.sprite.setVisible(false);
    this.accumulator = 0;
    this.hitStopUntil = 0;
    this.heartbeatAcc = 0;
    this.deathFxDone = false;
    this.lastPhase = '';
    this.visualPos = { x: 0, y: 0 };
    this.visualVel = { x: 0, y: 0 };
    this.camCenter = { x: 0, y: 0 };
    this.lookAhead = { x: 0, y: 0 };
    const cam = this.cameras.main;
    cam.resetFX();
    this.applyZoom();
    this.playerSprite.setVisible(true).setAlpha(1).setPosition(0, 0)
      .setDisplaySize(120, 120).setFlipX(false).setRotation(0);
    this.playerGlow.setVisible(true).setTint(COLORS.player).setAlpha(0.22).setDisplaySize(130, 130);
    this.playAnim(this.playerSprite, 'player');
    cam.centerOn(0, 0);
  }

  private onResize(): void {
    const { width, height } = this.scale;
    this.starsFar.setSize(width, height);
    this.starsNear.setSize(width, height);
    this.applyZoom();
  }

  private updateDebug(deltaMs: number): void {
    if (!this.debugEl || !this.session.sim) return;
    this.debugAcc += deltaMs;
    if (this.debugAcc < 250) return;
    this.debugAcc = 0;
    const s = this.session.sim.state;
    this.debugEl.textContent =
      `fps ${Math.round(this.game.loop.actualFps)}  steps ${this.lastSteps}\n` +
      `enemies ${s.enemies.length}  projectiles ${s.projectiles.length}  gems ${s.gems.length}`;
  }
}
