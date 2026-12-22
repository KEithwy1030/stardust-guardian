// WebAudio 全合成音效。层级写死：奖励永远比惩罚响。
// 开火 .06 / 命中 .09 / 小怪击杀 .16 / 宝石 .12 / 重锤 .32 / 升级峰值 .42 /
// 受伤 .18 / 心跳 .16。限流开火 35ms、命中 25ms，同帧多事件自动衰减。
import { readEventEx } from './contract';
import { loadMuted, saveMuted } from './storage';

const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted: boolean;

  private lastFireAt = 0;
  private lastHitAt = 0;
  private gemStreak = 0;
  private lastGemAt = 0;
  private combo = 0; // main 每批事件前同步 state.combo

  constructor() {
    this.muted = loadMuted();
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    saveMuted(this.muted);
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.02);
    }
    return this.muted;
  }

  setCombo(combo: number): void {
    this.combo = combo;
  }

  playEvents(events: unknown[]): void {
    if (!this.ctx || this.muted) return;
    // 同帧同类事件衰减：gain / sqrt(数量)
    const counts = new Map<string, number>();
    const exs = events.map((ev) => readEventEx(ev));
    for (const ex of exs) counts.set(ex.type, (counts.get(ex.type) ?? 0) + 1);
    const att = (type: string) => 1 / Math.sqrt(counts.get(type) ?? 1);
    for (const ex of exs) {
      switch (ex.type) {
        case 'fire': case 'weaponFired': this.fire(att(ex.type)); break;
        case 'hit': this.hit(ex.crit, att('hit')); break;
        case 'kill': this.kill(ex.kind, ex.elite, att('kill')); break;
        case 'gemPickup': this.gem(att('gemPickup')); break;
        case 'levelup': this.levelup(); break;
        case 'hurt': this.hurt(); break;
        case 'death': this.death(); break;
        default: this.extra(ex.type, ex.amount); break;
      }
    }
  }

  private extra(type: string, amount: number): void {
    switch (type) {
      case 'dash': this.dash(); break;
      case 'tideWarning': this.tideWarning(); break;
      case 'eliteSpawn': this.eliteSpawn(); break;
      case 'chest': this.chestAppear(); break;
      case 'chestOpen': this.chestOpen(); break;
      case 'milestone': this.milestone(); break;
      case 'comboMilestone': this.comboMilestone(amount); break;
      case 'evolution': this.evolution(); break;
      case 'revive': this.revive(); break;
      case 'chestSpawn': this.chestAppear(); break;
      case 'eliteKill': this.kill('brute', true, 1); break;
      case 'vacuumStart': this.vacuum(); break;
      case 'comboShockwave': this.shockwave(); break;
      case 'bossSpawn': this.bossSpawn(); break;
      case 'bossPhase': this.bossPhase(); break;
      case 'bossKill': this.bossKill(); break;
      case 'victory': this.victory(); break;
      case 'nova': this.nova(); break;
      case 'chain': this.chainZap(); break;
    }
  }

  // ---------- 合成原语 ----------
  private tone(opts: {
    type: OscillatorType; from: number; to?: number; dur: number;
    gain: number; delay?: number; attack?: number;
  }): void {
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + (opts.delay ?? 0);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(opts.from, t0);
    if (opts.to !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t0 + opts.dur);
    }
    const attack = opts.attack ?? 0.004;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(opts.gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + opts.dur + 0.05);
  }

  private noise(opts: {
    dur: number; gain: number; filterFreq: number; type?: BiquadFilterType; delay?: number;
  }): void {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const t0 = this.ctx.currentTime + (opts.delay ?? 0);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = opts.type ?? 'bandpass';
    filter.frequency.value = opts.filterFreq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(opts.gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t0);
    src.stop(t0 + opts.dur + 0.05);
  }

  private jitter(base: number, ratio = 0.1): number {
    return base * (1 + (Math.random() * 2 - 1) * ratio);
  }

  // ---------- 具体音效 ----------
  private fire(att: number): void {
    const now = performance.now();
    if (now - this.lastFireAt < 35) return;
    this.lastFireAt = now;
    const f = this.jitter(920);
    this.tone({ type: 'sine', from: f, to: f * 0.55, dur: 0.07, gain: 0.06 * att });
  }

  private hit(crit: boolean, att: number): void {
    const now = performance.now();
    if (now - this.lastHitAt < 25) return;
    this.lastHitAt = now;
    if (crit) {
      this.noise({ dur: 0.06, gain: 0.13 * att, filterFreq: this.jitter(2800) });
      this.tone({ type: 'triangle', from: this.jitter(1680), dur: 0.09, gain: 0.09 * att });
    } else {
      this.noise({ dur: 0.04, gain: 0.09 * att, filterFreq: this.jitter(1900) });
    }
  }

  private kill(kind: string, elite: boolean, att: number): void {
    // 连杀爬坡：2.5 秒窗口内每杀 +1 半音，上限 +12（combo 由 state 同步）
    const semis = Math.min(12, Math.max(0, this.combo - 1));
    const pitch = Math.pow(2, semis / 12);
    if (elite) {
      this.tone({ type: 'sine', from: 150 * pitch, to: 45, dur: 0.55, gain: 0.38 * att });
      this.noise({ dur: 0.45, gain: 0.24 * att, filterFreq: 420, type: 'lowpass' });
      this.tone({ type: 'triangle', from: 880 * pitch, to: 1760 * pitch, dur: 0.3, gain: 0.12, delay: 0.05 });
    } else if (kind === 'brute') {
      this.tone({ type: 'sine', from: 110 * pitch, to: 38, dur: 0.45, gain: 0.32 * att });
      this.noise({ dur: 0.4, gain: 0.2 * att, filterFreq: 320, type: 'lowpass' });
    } else {
      const f = this.jitter(440) * pitch;
      this.tone({ type: 'sine', from: f, to: 150 * pitch, dur: 0.13, gain: 0.16 * att });
      this.noise({ dur: 0.05, gain: 0.07 * att, filterFreq: this.jitter(2400) });
    }
  }

  private gem(att: number): void {
    const now = performance.now();
    this.gemStreak =
      now - this.lastGemAt < 1000 ? Math.min(this.gemStreak + 1, PENTA.length - 1) : 0;
    this.lastGemAt = now;
    const f = 880 * Math.pow(2, PENTA[this.gemStreak] / 12);
    this.tone({ type: 'sine', from: f, dur: 0.22, gain: 0.12 * att });
    this.tone({ type: 'sine', from: f * 2, dur: 0.12, gain: 0.04 * att });
  }

  private levelup(): void {
    // 峰值 0.42：五音琶音叠加控制在峰值内
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.55, gain: 0.13, delay: i * 0.07 });
    });
    this.tone({ type: 'sine', from: 2093, dur: 0.7, gain: 0.06, delay: 0.3 });
    this.noise({ dur: 0.35, gain: 0.05, filterFreq: 5200, type: 'highpass' });
  }

  private hurt(): void {
    // 降噪：gain 0.18，永远比奖励轻
    this.tone({ type: 'sine', from: 130, to: 62, dur: 0.18, gain: 0.18 });
    this.noise({ dur: 0.1, gain: 0.06, filterFreq: 500, type: 'lowpass' });
  }

  heartbeat(): void {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 62, to: 45, dur: 0.14, gain: 0.16 });
    this.tone({ type: 'sine', from: 58, to: 42, dur: 0.12, gain: 0.11, delay: 0.18 });
  }

  private death(): void {
    this.tone({ type: 'sawtooth', from: 620, to: 70, dur: 1.25, gain: 0.16, attack: 0.01 });
    this.tone({ type: 'sine', from: 310, to: 40, dur: 1.4, gain: 0.22, attack: 0.01 });
  }

  private dash(): void {
    this.noise({ dur: 0.18, gain: 0.1, filterFreq: 1400 });
    this.tone({ type: 'sine', from: 500, to: 1100, dur: 0.14, gain: 0.05 });
  }

  private tideWarning(): void {
    this.tone({ type: 'square', from: 196, dur: 0.28, gain: 0.12 });
    this.tone({ type: 'square', from: 196, dur: 0.28, gain: 0.12, delay: 0.36 });
  }

  private eliteSpawn(): void {
    this.tone({ type: 'sawtooth', from: 98, to: 196, dur: 0.5, gain: 0.18, attack: 0.02 });
    this.noise({ dur: 0.4, gain: 0.1, filterFreq: 260, type: 'lowpass' });
  }

  private chestAppear(): void {
    [1046.5, 1318.5, 1568].forEach((f, i) => {
      this.tone({ type: 'sine', from: f, dur: 0.3, gain: 0.08, delay: i * 0.09 });
    });
  }

  private chestOpen(): void {
    [659.25, 783.99, 1046.5, 1318.5, 1568, 2093].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.45, gain: 0.12, delay: i * 0.06 });
    });
    this.noise({ dur: 0.3, gain: 0.06, filterFreq: 6000, type: 'highpass' });
  }

  private milestone(): void {
    [783.99, 1046.5].forEach((f, i) => {
      this.tone({ type: 'sine', from: f, dur: 0.35, gain: 0.1, delay: i * 0.1 });
    });
  }

  private comboMilestone(amount: number): void {
    const base = amount >= 50 ? 880 : amount >= 25 ? 740 : 622;
    [1, 1.25, 1.5].forEach((m, i) => {
      this.tone({ type: 'triangle', from: base * m, dur: 0.3, gain: 0.13, delay: i * 0.07 });
    });
  }

  private evolution(): void {
    [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568, 2093].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.7, gain: 0.13, delay: i * 0.08 });
    });
    this.tone({ type: 'sine', from: 130, to: 65, dur: 0.8, gain: 0.24 });
  }

  private revive(): void {
    [392, 523.25, 659.25, 783.99].forEach((f, i) => {
      this.tone({ type: 'sine', from: f, dur: 0.6, gain: 0.12, delay: i * 0.1, attack: 0.03 });
    });
  }

  private vacuum(): void {
    // 宝石真空：五声音阶爬到顶 + 和弦收尾（§1.4/§6.6）
    PENTA.forEach((semi, i) => {
      const f = 660 * Math.pow(2, semi / 12);
      this.tone({ type: 'sine', from: f, dur: 0.3, gain: 0.09, delay: i * 0.055 });
    });
    [1046.5, 1318.5, 1568].forEach((f) => {
      this.tone({ type: 'triangle', from: f, dur: 0.8, gain: 0.1, delay: PENTA.length * 0.055 });
    });
  }

  private shockwave(): void {
    this.tone({ type: 'sine', from: 220, to: 40, dur: 0.6, gain: 0.34 });
    this.noise({ dur: 0.5, gain: 0.18, filterFreq: 900, type: 'lowpass' });
    this.tone({ type: 'triangle', from: 1175, to: 2349, dur: 0.35, gain: 0.1, delay: 0.04 });
  }

  private bossSpawn(): void {
    this.tone({ type: 'sawtooth', from: 65, to: 49, dur: 1.6, gain: 0.26, attack: 0.05 });
    this.tone({ type: 'sawtooth', from: 98, to: 73, dur: 1.6, gain: 0.18, attack: 0.05, delay: 0.15 });
    this.noise({ dur: 1.2, gain: 0.12, filterFreq: 200, type: 'lowpass' });
    this.startBossMusic();
  }

  private bossPhase(): void {
    this.tone({ type: 'square', from: 147, dur: 0.3, gain: 0.14 });
    this.tone({ type: 'square', from: 110, dur: 0.4, gain: 0.14, delay: 0.32 });
  }

  private bossKill(): void {
    this.stopBossMusic();
    this.tone({ type: 'sine', from: 180, to: 30, dur: 1.4, gain: 0.42 });
    this.noise({ dur: 1.1, gain: 0.26, filterFreq: 500, type: 'lowpass' });
  }

  private victory(): void {
    this.stopBossMusic();
    [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568, 2093, 2637].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 1.0, gain: 0.12, delay: i * 0.12 });
    });
    [261.6, 329.6, 392].forEach((f) => {
      this.tone({ type: 'sine', from: f, dur: 1.8, gain: 0.08, delay: 0.9, attack: 0.05 });
    });
  }

  private nova(): void {
    this.noise({ dur: 0.22, gain: 0.07, filterFreq: 700, type: 'lowpass' });
    this.tone({ type: 'sine', from: 330, to: 110, dur: 0.25, gain: 0.08 });
  }

  private chainZap(): void {
    this.noise({ dur: 0.09, gain: 0.06, filterFreq: this.jitter(4200), type: 'highpass' });
  }

  // Boss 音乐转段：低音脉冲 + 加密音序（合成，无外部音频）
  private bossMusicTimer = 0;
  private bossBeat = 0;
  startBossMusic(): void {
    if (!this.ctx || this.bossMusicTimer) return;
    const bassLine = [55, 55, 65.4, 55, 49, 49, 73.4, 82.4];
    const arp = [220, 261.6, 329.6, 261.6, 220, 196, 246.9, 293.7];
    this.bossMusicTimer = window.setInterval(() => {
      if (!this.ctx || this.muted) return;
      const i = this.bossBeat % 8;
      this.tone({ type: 'sawtooth', from: bassLine[i], dur: 0.34, gain: 0.11 });
      this.tone({ type: 'square', from: arp[i], dur: 0.16, gain: 0.035 });
      if (this.bossBeat % 2 === 0) this.noise({ dur: 0.05, gain: 0.03, filterFreq: 6000, type: 'highpass' });
      this.bossBeat++;
    }, 340);
  }
  stopBossMusic(): void {
    if (this.bossMusicTimer) window.clearInterval(this.bossMusicTimer);
    this.bossMusicTimer = 0;
    this.bossBeat = 0;
  }

  panelPop(): void {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 660, to: 990, dur: 0.16, gain: 0.08 });
  }

  record(): void {
    if (!this.ctx || this.muted) return;
    [659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone({ type: 'square', from: f, dur: 0.28, gain: 0.07, delay: i * 0.11 });
    });
  }

  confirm(): void {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'triangle', from: 784, to: 1175, dur: 0.14, gain: 0.1 });
  }

  buy(): void {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 1318.5, dur: 0.18, gain: 0.1 });
    this.tone({ type: 'sine', from: 1760, dur: 0.24, gain: 0.08, delay: 0.07 });
  }

  click(): void {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 720, to: 540, dur: 0.06, gain: 0.06 });
  }
}
