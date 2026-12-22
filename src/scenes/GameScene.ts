// GameScene：薄场景。固定步长推进模拟、精灵池同步状态快照、
// 事件驱动特效（粒子/伤害数字/震屏/顿帧）。不写任何游戏规则。
import Phaser from 'phaser';
import { assetDef, COLORS, GEM_BIG_DISPLAY } from '../assets';
import type { Session } from '../session';
import type { EnemyState, GemState, ProjectileState, SimEvent } from '../sim/types';

const STEP = 1 / 60;
const ARENA = 1200; // 竞技场半边长，范围 [-1200,1200]²（DESIGN.md）

export class GameScene extends Phaser.Scene {
  private session!: Session;

  private playerSprite!: Phaser.GameObjects.Sprite;
  private playerGlow!: Phaser.GameObjects.Sprite;
  private starsFar!: Phaser.GameObjects.TileSprite;
  private starsNear!: Phaser.GameObjects.TileSprite;

  private enemySprites = new Map<number, Phaser.GameObjects.Sprite>();
  private projectileSprites = new Map<number, Phaser.GameObjects.Sprite>();
  private gemSprites = new Map<number, Phaser.GameObjects.Sprite>();

  private emitters: Record<string, Phaser.GameObjects.Particles.ParticleEmitter> = {};
  private muzzlePool: Phaser.GameObjects.Sprite[] = [];
  private ringPool: Phaser.GameObjects.Sprite[] = [];
  private damagePool: { text: Phaser.GameObjects.Text; usedAt: number }[] = [];

  private accumulator = 0;
  private hitStopUntil = 0;
  private timeScale = 1;
  private slowMoUntil = 0;
  private heartbeatAcc = 0;
  private lastSteps = 0;
  private debugEl: HTMLElement | null = null;
  private debugAcc = 0;

  constructor() {
    super('Game');
  }

  create(): void {
    this.session = this.registry.get('session') as Session;
    this.cameras.main.setBackgroundColor(COLORS.bg);

    this.buildBackground();
    this.buildEmitters();

    // 玩家光晕 + 本体
    this.playerGlow = this.add
      .sprite(0, 0, 'fx-dot')
      .setDisplaySize(170, 170)
      .setTint(COLORS.player)
      .setAlpha(0.32)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(9);
    this.playerSprite = this.add
      .sprite(0, 0, 'player')
      .setDisplaySize(assetDef('player').display, assetDef('player').display)
      .setDepth(20);
    this.playAnim(this.playerSprite, 'player');

    const cam = this.cameras.main;
    cam.centerOn(0, 0);
    this.updateCameraBounds();
    this.scale.on(Phaser.Scale.Events.RESIZE, () => this.onResize());

    if (new URLSearchParams(location.search).get('debug') === '1') {
      this.debugEl = document.getElementById('debug');
      if (this.debugEl) this.debugEl.style.display = 'block';
    }

    this.session.fxHandler = (events) => this.handleFx(events);
    this.session.runStartHandler = () => this.resetRun();
  }

  // ---------- 背景：星云 + 两层视差星点 + 竞技场边界 ----------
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
        .setAlpha(0.20)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setScrollFactor(0.55)
        .setDepth(-8);
    });

    const { width, height } = this.scale;
    this.starsFar = this.add
      .tileSprite(0, 0, width, height, 'stars-far')
      .setOrigin(0)
      .setScrollFactor(0)
      .setDepth(-10);
    this.starsNear = this.add
      .tileSprite(0, 0, width, height, 'stars-near')
      .setOrigin(0)
      .setScrollFactor(0)
      .setDepth(-9);

    // 地面参考网格（弱，帮助感知移动）+ 发光边界墙
    const g = this.add.graphics().setDepth(0);
    g.lineStyle(1, COLORS.player, 0.05);
    for (let v = -ARENA; v <= ARENA; v += 200) {
      g.lineBetween(v, -ARENA, v, ARENA);
      g.lineBetween(-ARENA, v, ARENA, v);
    }
    g.lineStyle(12, COLORS.player, 0.10);
    g.strokeRect(-ARENA, -ARENA, ARENA * 2, ARENA * 2);
    g.lineStyle(3, COLORS.player, 0.85);
    g.strokeRect(-ARENA, -ARENA, ARENA * 2, ARENA * 2);
    g.fillStyle(COLORS.player, 0.9);
    for (const [x, y] of [[-ARENA, -ARENA], [ARENA, -ARENA], [-ARENA, ARENA], [ARENA, ARENA]]) {
      g.fillCircle(x, y, 7);
    }
  }

  private buildEmitters(): void {
    const make = (
      tint: number,
      speed: [number, number],
      lifespan: [number, number],
      scale: number,
      alphaStart = 1,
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
        .setDepth(30);

    this.emitters = {
      sparks: make(COLORS.white, [60, 220], [160, 300], 0.3, 0.75),
      sparksGold: make(COLORS.gold, [90, 320], [220, 420], 0.6, 0.9),
      burstChaser: make(COLORS.chaser, [40, 270], [300, 560], 0.95),
      burstBrute: make(COLORS.brute, [60, 400], [420, 850], 1.35),
      burstGold: make(COLORS.gold, [80, 430], [520, 1050], 1.1),
      burstCyan: make(COLORS.player, [60, 480], [620, 1250], 1.45),
      gemFlash: make(COLORS.gem, [20, 95], [200, 360], 0.6),
    };
  }

  // ---------- 主循环 ----------
  update(_time: number, deltaMs: number): void {
    const cam = this.cameras.main;
    this.starsFar.tilePositionX = cam.scrollX * 0.3;
    this.starsFar.tilePositionY = cam.scrollY * 0.3;
    this.starsNear.tilePositionX = cam.scrollX * 0.6;
    this.starsNear.tilePositionY = cam.scrollY * 0.6;

    const sim = this.session.sim;
    if (!sim) {
      // 标题界面：守卫在星空下待机呼吸
      const bob = Math.sin(_time / 600) * 6;
      this.playerSprite.setPosition(0, bob);
      this.playerGlow.setPosition(0, bob);
      return;
    }

    const state = sim.state;
    if (!this.session.paused && state.phase === 'playing') {
      const now = performance.now();
      if (now >= this.hitStopUntil) {
        // 固定步长累加器：真实 dt 钳制 0.1s，一帧最多步进 5 次，超出丢弃
        this.timeScale = now < this.slowMoUntil ? 0.25 : 1;
        this.accumulator += Math.min(deltaMs / 1000, 0.1) * this.timeScale;
        const input = this.session.input.sample();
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
      // 濒死心跳（每 1 秒一声）
      const p = state.player;
      if (p.maxHp > 0 && p.hp / p.maxHp < 0.3) {
        this.heartbeatAcc += deltaMs;
        if (this.heartbeatAcc >= 1000) {
          this.heartbeatAcc = 0;
          this.session.audio.heartbeat();
        }
      } else {
        this.heartbeatAcc = 0;
      }
    } else {
      this.accumulator = 0;
    }

    this.syncSprites();
    this.session.hud.update(state);
    this.updateDebug(deltaMs);
  }

  // ---------- 状态快照 → 精灵 ----------
  private syncSprites(): void {
    const state = this.session.sim!.state;
    const p = state.player;

    if (state.phase !== 'dead') {
      this.playerSprite.setVisible(true).setPosition(p.pos.x, p.pos.y);
      this.playerGlow.setVisible(true).setPosition(p.pos.x, p.pos.y);
      const cos = Math.cos(p.facing);
      if (cos < -0.08) this.playerSprite.setFlipX(true);
      else if (cos > 0.08) this.playerSprite.setFlipX(false);
      const speed = Math.hypot(p.vel.x, p.vel.y);
      if (speed > 12) this.playAnim(this.playerSprite, 'player');
      else if (this.playerSprite.anims.isPlaying) {
        this.playerSprite.anims.stop();
        this.playerSprite.setFrame(0);
      }
      // 无敌期间半透明闪烁
      const invuln = state.time < p.invulnUntil;
      this.playerSprite.setAlpha(invuln ? (Math.floor(state.time * 18) % 2 === 0 ? 0.45 : 0.9) : 1);
    }

    this.syncPool(this.enemySprites, state.enemies, (e) => this.makeEnemy(e), (sprite, e) => {
      sprite.setPosition(e.pos.x, e.pos.y);
      if (e.vel.x < -6) sprite.setFlipX(true);
      else if (e.vel.x > 6) sprite.setFlipX(false);
      // 受击白闪（读 flashUntil，不猜事件）
      if (state.time < e.flashUntil) sprite.setTintFill(0xffffff);
      else sprite.clearTint();
    });

    this.syncPool(this.projectileSprites, state.projectiles, (pr) => this.makeProjectile(pr), (sprite, pr) => {
      sprite.setPosition(pr.pos.x, pr.pos.y);
      sprite.setRotation(Math.atan2(pr.vel.y, pr.vel.x));
    });

    this.syncPool(this.gemSprites, state.gems, (gem) => this.makeGem(gem), (sprite, gem) => {
      sprite.setPosition(gem.pos.x, gem.pos.y);
      const big = sprite.getData('big') as boolean;
      if (big !== gem.big) {
        sprite.setData('big', gem.big);
        const d = gem.big ? GEM_BIG_DISPLAY : assetDef('gem').display;
        sprite.setDisplaySize(d, d);
      }
    });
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
    const key = e.kind === 'brute' ? 'enemy-brute' : 'enemy-chaser';
    const d = assetDef(key).display;
    const sprite = this.add
      .sprite(e.pos.x, e.pos.y, key)
      .setDisplaySize(d, d)
      .setDepth(e.kind === 'brute' ? 12 : 11);
    this.playAnim(sprite, key);
    // 随机动画相位，怪群不齐步走
    if (sprite.anims.currentAnim) {
      sprite.anims.setProgress(Math.random());
    }
    return sprite;
  }

  private makeProjectile(pr: ProjectileState): Phaser.GameObjects.Sprite {
    const d = assetDef('projectile').display;
    return this.add
      .sprite(pr.pos.x, pr.pos.y, 'projectile')
      .setDisplaySize(d, d)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(15);
  }

  private makeGem(gem: GemState): Phaser.GameObjects.Sprite {
    const d = gem.big ? GEM_BIG_DISPLAY : assetDef('gem').display;
    const sprite = this.add
      .sprite(gem.pos.x, gem.pos.y, 'gem')
      .setDisplaySize(d, d)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(5)
      .setData('big', gem.big);
    this.playAnim(sprite, 'gem');
    if (sprite.anims.currentAnim) sprite.anims.setProgress(Math.random());
    return sprite;
  }

  private playAnim(sprite: Phaser.GameObjects.Sprite, assetKey: string): void {
    const animKey = assetDef(assetKey).animKey;
    if (animKey && this.anims.exists(animKey) && sprite.anims.currentAnim?.key !== animKey) {
      sprite.play(animKey);
    } else if (animKey && this.anims.exists(animKey) && !sprite.anims.isPlaying) {
      sprite.play(animKey);
    }
  }

  // ---------- 事件 → 特效（强度分级照 DESIGN.md 第 9 节） ----------
  private handleFx(events: SimEvent[]): void {
    const state = this.session.sim?.state;
    for (const ev of events) {
      switch (ev.type) {
        case 'fire': {
          const x = ev.pos.x + Math.cos(ev.angle) * 30;
          const y = ev.pos.y + Math.sin(ev.angle) * 30;
          this.muzzleFlash(x, y);
          break;
        }
        case 'hit': {
          if (ev.crit) this.emitters.sparksGold.explode(8, ev.pos.x, ev.pos.y);
          else this.emitters.sparks.explode(3, ev.pos.x, ev.pos.y);
          this.damageNumber(ev.pos.x, ev.pos.y - 26, ev.damage, ev.crit);
          break;
        }
        case 'kill': {
          if (ev.kind === 'brute') {
            this.emitters.burstBrute.explode(36, ev.pos.x, ev.pos.y);
            this.spawnRing(ev.pos.x, ev.pos.y, COLORS.brute, 2.4, 420);
            this.hitStopUntil = performance.now() + 70; // 顿帧 70ms
            this.shake(150, 4);
          } else {
            this.emitters.burstChaser.explode(10, ev.pos.x, ev.pos.y);
          }
          this.killPop(ev.kind, ev.pos.x, ev.pos.y);
          break;
        }
        case 'gemPickup': {
          this.emitters.gemFlash.explode(4, ev.pos.x, ev.pos.y);
          this.session.hud.pulseXp();
          break;
        }
        case 'levelup': {
          if (state) {
            const { x, y } = state.player.pos;
            this.emitters.burstGold.explode(60, x, y);
            this.spawnRing(x, y, COLORS.gold, 3.2, 650);
            this.levelupGlow();
          }
          break;
        }
        case 'hurt': {
          this.session.hud.flashHurt();
          this.shake(200, 6);
          break;
        }
        case 'death': {
          if (state) {
            const { x, y } = state.player.pos;
            this.emitters.burstCyan.explode(80, x, y);
            this.spawnRing(x, y, COLORS.player, 4.2, 900);
          }
          this.playerSprite.setVisible(false);
          this.playerGlow.setVisible(false);
          this.slowMoUntil = performance.now() + 1200; // 慢动作 0.25 倍速 1.2 秒
          this.shake(500, 10);
          this.cameras.main.fade(1400, 4, 7, 20);
          break;
        }
      }
    }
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
        sprite = this.add
          .sprite(x, y, 'fx-dot')
          .setTint(COLORS.bolt)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setDepth(16);
        this.muzzlePool.push(sprite);
      }
    }
    this.tweens.killTweensOf(sprite);
    sprite.setVisible(true).setPosition(x, y).setDisplaySize(44, 44).setAlpha(0.85);
    this.tweens.add({
      targets: sprite,
      alpha: 0,
      displayWidth: 18,
      displayHeight: 18,
      duration: 70,
      onComplete: () => sprite!.setVisible(false),
    });
  }

  private spawnRing(x: number, y: number, tint: number, maxScale: number, duration: number): void {
    let ring = this.ringPool.find((s) => !s.visible);
    if (!ring) {
      if (this.ringPool.length >= 6) ring = this.ringPool[0];
      else {
        ring = this.add
          .sprite(x, y, 'fx-ring')
          .setBlendMode(Phaser.BlendModes.ADD)
          .setDepth(28);
        this.ringPool.push(ring);
      }
    }
    this.tweens.killTweensOf(ring);
    ring.setVisible(true).setPosition(x, y).setTint(tint).setScale(0.25).setAlpha(0.95);
    this.tweens.add({
      targets: ring,
      scaleX: maxScale,
      scaleY: maxScale,
      alpha: 0,
      duration,
      ease: 'Cubic.easeOut',
      onComplete: () => ring!.setVisible(false),
    });
  }

  private killPop(kind: 'chaser' | 'brute', x: number, y: number): void {
    const key = kind === 'brute' ? 'enemy-brute' : 'enemy-chaser';
    const d = assetDef(key).display;
    const ghost = this.add.sprite(x, y, key).setDisplaySize(d, d).setDepth(13).setTintFill(0xffffff);
    const base = ghost.scaleX;
    this.tweens.add({
      targets: ghost,
      scaleX: base * 1.45,
      scaleY: base * 1.45,
      alpha: 0,
      duration: 170,
      ease: 'Cubic.easeOut',
      onComplete: () => ghost.destroy(),
    });
  }

  private levelupGlow(): void {
    this.tweens.killTweensOf(this.playerGlow);
    this.playerGlow.setTint(COLORS.gold).setAlpha(0.9).setDisplaySize(260, 260);
    this.tweens.add({
      targets: this.playerGlow,
      alpha: 0.32,
      displayWidth: 170,
      displayHeight: 170,
      duration: 800,
      ease: 'Cubic.easeOut',
      onComplete: () => this.playerGlow.setTint(COLORS.player),
    });
  }

  private damageNumber(x: number, y: number, amount: number, crit: boolean): void {
    let slot = this.damagePool.find((s) => !s.text.visible);
    if (!slot) {
      if (this.damagePool.length < 40) {
        const text = this.add
          .text(0, 0, '', {
            fontFamily: 'system-ui, sans-serif',
            fontStyle: 'bold',
            color: '#ffffff',
            stroke: 'rgba(0,0,0,0.75)',
            strokeThickness: 4,
          })
          .setOrigin(0.5)
          .setDepth(40)
          .setVisible(false);
        slot = { text, usedAt: 0 };
        this.damagePool.push(slot);
      } else {
        // 同屏上限 40，超了丢弃最旧的
        slot = this.damagePool.reduce((a, b) => (a.usedAt <= b.usedAt ? a : b));
      }
    }
    const { text } = slot;
    slot.usedAt = performance.now();
    this.tweens.killTweensOf(text);
    text
      .setText(String(Math.round(amount)))
      .setFontSize(crit ? 22 : 16)
      .setColor(crit ? '#ffd76e' : '#ffffff')
      .setPosition(x + (Math.random() * 16 - 8), y)
      .setAlpha(1)
      .setVisible(true);
    this.tweens.add({
      targets: text,
      y: y - 36,
      alpha: 0,
      duration: 500,
      ease: 'Cubic.easeOut',
      onComplete: () => text.setVisible(false),
    });
  }

  // ---------- 新局重置 / 相机 ----------
  private resetRun(): void {
    for (const pool of [this.enemySprites, this.projectileSprites, this.gemSprites]) {
      for (const sprite of pool.values()) sprite.destroy();
      pool.clear();
    }
    this.accumulator = 0;
    this.hitStopUntil = 0;
    this.slowMoUntil = 0;
    this.heartbeatAcc = 0;
    const cam = this.cameras.main;
    cam.resetFX();
    this.playerSprite.setVisible(true).setAlpha(1).setPosition(0, 0).setFlipX(false);
    this.playerGlow.setVisible(true).setTint(COLORS.player).setAlpha(0.32).setDisplaySize(170, 170);
    this.playAnim(this.playerSprite, 'player');
    cam.centerOn(0, 0);
    cam.startFollow(this.playerSprite, true, 0.12, 0.12);
    this.updateCameraBounds();
  }

  private updateCameraBounds(): void {
    const cam = this.cameras.main;
    // 钳制在竞技场内；视口比竞技场大时居中（扩 bounds 到视口尺寸）
    const bw = Math.max(ARENA * 2, cam.width);
    const bh = Math.max(ARENA * 2, cam.height);
    cam.setBounds(-bw / 2, -bh / 2, bw, bh);
  }

  private onResize(): void {
    const { width, height } = this.scale;
    this.starsFar.setSize(width, height);
    this.starsNear.setSize(width, height);
    this.updateCameraBounds();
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
