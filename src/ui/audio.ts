// WebAudio 全合成音效（DESIGN.md 第 9 节分级）：不依赖音频文件。
// 首次用户交互后才初始化；M 键/按钮静音，偏好存 localStorage。
import type { SimEvent } from '../sim/types';
import { loadMuted, saveMuted } from './storage';

const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]; // 五声音阶半音梯

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted: boolean;

  private lastFireAt = 0;
  private lastHitAt = 0;
  private gemStreak = 0;
  private lastGemAt = 0;

  constructor() {
    this.muted = loadMuted();
  }

  /** 首次点击/按键时调用；重复调用无副作用。 */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);
    // 预生成 1 秒白噪声，命中/轰鸣共用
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

  /** 消费模拟事件发声；高频事件（开火/命中）限流防糊成一片。 */
  playEvents(events: SimEvent[]): void {
    if (!this.ctx || this.muted) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'fire': this.fire(); break;
        case 'hit': this.hit(ev.crit); break;
        case 'kill': if (ev.kind === 'brute') this.killBrute(); else this.killChaser(); break;
        case 'gemPickup': this.gem(); break;
        case 'levelup': this.levelup(); break;
        case 'hurt': this.hurt(); break;
        case 'death': this.death(); break;
      }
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
    if (opts.to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t0 + opts.dur);
    const attack = opts.attack ?? 0.004;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(opts.gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + opts.dur + 0.05);
  }

  private noise(opts: { dur: number; gain: number; filterFreq: number; type?: BiquadFilterType; delay?: number }): void {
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

  // ---------- 具体音效（强度分级照 DESIGN.md） ----------
  private fire(): void {
    const now = performance.now();
    if (now - this.lastFireAt < 70) return;
    this.lastFireAt = now;
    const f = this.jitter(880);
    this.tone({ type: 'sine', from: f, to: f * 0.55, dur: 0.07, gain: 0.035 });
  }

  private hit(crit: boolean): void {
    const now = performance.now();
    if (now - this.lastHitAt < 45) return;
    this.lastHitAt = now;
    if (crit) {
      this.noise({ dur: 0.06, gain: 0.10, filterFreq: this.jitter(2600) });
      this.tone({ type: 'triangle', from: this.jitter(1560), dur: 0.09, gain: 0.07 });
    } else {
      this.noise({ dur: 0.04, gain: 0.055, filterFreq: this.jitter(1800) });
    }
  }

  private killChaser(): void {
    this.tone({ type: 'sine', from: this.jitter(420), to: 140, dur: 0.13, gain: 0.10 });
  }

  private killBrute(): void {
    this.tone({ type: 'sine', from: 110, to: 38, dur: 0.45, gain: 0.42 });
    this.noise({ dur: 0.4, gain: 0.22, filterFreq: 320, type: 'lowpass' });
  }

  private gem(): void {
    const now = performance.now();
    // 1 秒内连捡音高逐级升高（五声音阶），断开重置
    this.gemStreak = now - this.lastGemAt < 1000 ? Math.min(this.gemStreak + 1, PENTA.length - 1) : 0;
    this.lastGemAt = now;
    const f = 880 * Math.pow(2, PENTA[this.gemStreak] / 12);
    this.tone({ type: 'sine', from: f, dur: 0.22, gain: 0.09 });
    this.tone({ type: 'sine', from: f * 2, dur: 0.12, gain: 0.03 });
  }

  private levelup(): void {
    // 上行琶音和弦，全游戏最亮的声音
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.55, gain: 0.14, delay: i * 0.07 });
    });
    this.tone({ type: 'sine', from: 2093, dur: 0.7, gain: 0.05, delay: 0.3 });
  }

  private hurt(): void {
    this.tone({ type: 'sine', from: 130, to: 58, dur: 0.22, gain: 0.30 });
    this.noise({ dur: 0.15, gain: 0.12, filterFreq: 500, type: 'lowpass' });
  }

  heartbeat(): void {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 62, to: 45, dur: 0.14, gain: 0.34 });
    this.tone({ type: 'sine', from: 58, to: 42, dur: 0.12, gain: 0.24, delay: 0.18 });
  }

  private death(): void {
    this.tone({ type: 'sawtooth', from: 620, to: 70, dur: 1.25, gain: 0.16, attack: 0.01 });
    this.tone({ type: 'sine', from: 310, to: 40, dur: 1.4, gain: 0.22, attack: 0.01 });
  }

  /** 结算面板出现时一声轻响。 */
  panelPop(): void {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 660, to: 990, dur: 0.16, gain: 0.08 });
  }

  /** 破纪录小号角式上行音。 */
  record(): void {
    if (!this.ctx || this.muted) return;
    [659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone({ type: 'square', from: f, dur: 0.28, gain: 0.06, delay: i * 0.11 });
    });
  }

  /** 升级选完的确认音（UI 自己播，见 ARCHITECTURE 契约语义 4）。 */
  confirm(): void {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'triangle', from: 784, to: 1175, dur: 0.14, gain: 0.10 });
  }

  click(): void {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 720, to: 540, dur: 0.06, gain: 0.06 });
  }
}
