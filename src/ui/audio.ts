// WebAudio 全合成音效 + 分层 BGM。无外部音频文件。
// 去机械声：每声随机音高微变（打击类 ±3–6%，旋律类 ±0.6% 防跑调）、
// 随机起音/衰减/力度、泛音层叠加、锯齿/方波过低通软化、
// 合成脉冲混响 + 反馈延迟空间感（干湿比克制）。
// 击杀音按五声音阶随连杀爬升，断连（2.2s 无击杀或 combo 归零）重置。
// BGM 分层：氛围垫+低音脉冲常开，鼓点/琶音/主旋律随 setIntensity(0..1)
// 平滑淡入；setBossMode(true) 切调式（A 自然小调→A 小调/Bb/E 压迫进行）
// 与节奏（96→134 BPM），在小节边界生效。奖励永远比惩罚响，
// 防破音：发声数上限+优先级抢占（重要音挤掉垫/琶音/开火）、密度增益（越密每声越轻）、
// 主总线胶水压缩→限幅→软天花板（峰值 ≤-1dB 硬保证），同类音效限频/合并。
import { readEventEx } from './contract';
import { loadMuted, saveMuted } from './storage';

const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31];
const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const smooth = (v: number, lo: number, hi: number): number => {
  const t = clamp01((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};
const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

interface Chord { root: number; tones: number[] } // root 为 MIDI，tones 为半音偏移
const MIN = [0, 3, 7, 10];
const MAJ = [0, 4, 7, 11];
// 普通：Am–F–C–G；Boss：Am–Am–B♭–E（小调压迫感，属和弦收尾）
const PROG_NORMAL: Chord[] = [
  { root: 45, tones: MIN }, { root: 41, tones: MAJ },
  { root: 48, tones: MAJ }, { root: 43, tones: MAJ },
];
const PROG_BOSS: Chord[] = [
  { root: 45, tones: MIN }, { root: 45, tones: MIN },
  { root: 46, tones: MAJ }, { root: 40, tones: MAJ },
];

interface ToneOpts {
  type: OscillatorType; from: number; to?: number; dur: number; gain: number;
  delay?: number; at?: number; attack?: number;
  /** 音高随机微变比例，默认 0.045（±4.5%）；旋律音传 0.006 */
  humanize?: number;
  /** 泛音层强度 0..1，默认 0.5；0 关闭 */
  partials?: number;
  filterFreq?: number; filterTo?: number;
  dest?: GainNode; send?: number; echo?: number; vibrato?: number; prio?: number;
}
interface Voice {
  startAt: number; endAt: number; prio: number; music: boolean;
  gain: GainNode; sources: AudioScheduledSourceNode[]; left: number; dead: boolean;
}
const MASTER_GAIN = 1.15;
const CAP_TOTAL = 48; // 同时发声上限（tone/noise 计 1 声，泛音不另计）
const CAP_SFX = 26;
const CAP_MUSIC = 32;

interface NoiseOpts {
  dur: number; gain: number; filterFreq: number; filterTo?: number;
  type?: BiquadFilterType; q?: number; delay?: number; at?: number;
  attack?: number; dest?: GainNode; send?: number; echo?: number; prio?: number;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private reverbIn: GainNode | null = null;
  private delayIn: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted: boolean;

  private voices = 0;
  private voiceList: Voice[] = [];
  private prioHint = 3; // 当前音效优先级：0 垫 1 琶音 2 开火/命中/宝石 3 鼓/贝斯/主旋律 4 击杀 5 精英/升级 6 进化/Boss/胜负
  private lastAt = new Map<string, number>();
  private gemStreak = 0;
  private lastGemAt = 0;
  private killStreak = 0;
  private lastKillAt = 0;
  private combo = 0; // main 每批事件前同步 state.combo

  // BGM 状态
  private intensity = 0.25;
  private bossMode = false;
  private pendingBoss: boolean | null = null;
  private musicOn = false;
  private schedTimer = 0;
  private step = 0; // 全局 16 分音符步数
  private nextStepAt = 0;
  private layers: Record<'pad' | 'bass' | 'drums' | 'arp' | 'lead', GainNode> | null = null;
  private leadNote = 76;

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
    const ctx = new AC();
    this.ctx = ctx;

    // 总线：master → 胶水压缩 → 限幅 → 软天花板 → 输出。
    // 旧单压缩器 attack 3ms 挡不住击杀/底鼓瞬态（峰值冲到 -0.8dB），
    // 且无发声上限时并发 200+ 声源把音频线程压到爆音。限幅管瞬态，
    // 软天花板（0.75 以下线性、渐近 0.89）给峰值 ≤-1dB 的硬保证。
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -16;
    glue.knee.value = 14;
    glue.ratio.value = 4;
    glue.attack.value = 0.002;
    glue.release.value = 0.18;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3.2;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.07;
    const ceil = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 511.5) - 1;
      const a = Math.abs(x);
      curve[i] = Math.sign(x) * (a <= 0.75 ? a : 0.75 + 0.14 * Math.tanh((a - 0.75) / 0.14));
    }
    ceil.curve = curve;
    ceil.oversample = '2x';
    glue.connect(limiter).connect(ceil).connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : MASTER_GAIN;
    this.master.connect(glue);

    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.9;
    this.musicBus.connect(this.master);

    // 混响：合成脉冲响应（立体声指数衰减噪声 + 低通平滑），湿声克制
    const verb = ctx.createConvolver();
    verb.buffer = this.makeImpulse(2.4, 2.6);
    const verbWet = ctx.createGain();
    verbWet.gain.value = 0.48;
    verb.connect(verbWet).connect(this.master);
    this.reverbIn = ctx.createGain();
    this.reverbIn.connect(verb);

    // 延迟：0.28s 反馈延迟，环内低通逐圈变暗
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.28;
    const fb = ctx.createGain();
    fb.gain.value = 0.34;
    const fbLp = ctx.createBiquadFilter();
    fbLp.type = 'lowpass';
    fbLp.frequency.value = 2400;
    delay.connect(fb).connect(fbLp).connect(delay);
    const delayWet = ctx.createGain();
    delayWet.gain.value = 0.44;
    delay.connect(delayWet).connect(this.master);
    delay.connect(this.reverbIn); // 回声尾巴进混响，空间连成一片
    this.delayIn = ctx.createGain();
    this.delayIn.connect(delay);

    // 分层增益
    const mk = (): GainNode => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.musicBus as GainNode);
      return g;
    };
    this.layers = { pad: mk(), bass: mk(), drums: mk(), arp: mk(), lead: mk() };

    const len = ctx.sampleRate;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      // 粉红化一点：白噪声混一阶低通，少刺耳
      const w = Math.random() * 2 - 1;
      lp += 0.35 * (w - lp);
      data[i] = w * 0.7 + lp * 0.6;
    }
    this.applyIntensity(0.1);
    this.startMusic(); // 基础层常开
  }

  private makeImpulse(dur: number, decay: number): AudioBuffer {
    const ctx = this.ctx as AudioContext;
    const rate = ctx.sampleRate;
    const buf = ctx.createBuffer(2, Math.floor(rate * dur), rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      const pre = Math.floor(rate * 0.012); // 12ms 预延迟，保清晰度
      for (let i = pre; i < d.length; i++) {
        const t = (i - pre) / d.length;
        const w = Math.random() * 2 - 1;
        lp += 0.32 * (w - lp); // 暗混响，不抢高频
        d[i] = lp * Math.pow(1 - t, decay) * 1.6;
      }
    }
    return buf;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    saveMuted(this.muted);
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER_GAIN, this.ctx.currentTime, 0.02);
    }
    return this.muted;
  }

  setCombo(combo: number): void {
    if (combo === 0) this.killStreak = 0; // 断连重置爬升
    this.combo = combo;
  }

  /** 战斗强度 0..1：驱动 BGM 分层淡入，平滑过渡。 */
  setIntensity(v: number): void {
    this.intensity = clamp01(v);
    this.applyIntensity(1.1);
  }

  /** Boss 战换曲：调式/节奏在下一小节边界切换；强度自动托底。 */
  setBossMode(on: boolean): void {
    if (!this.ctx) { this.bossMode = on; return; }
    this.pendingBoss = on;
    if (on) this.startMusic();
    this.applyIntensity(0.8);
  }

  startMusic(): void {
    if (!this.ctx || this.musicOn) return;
    this.musicOn = true;
    this.step = 0;
    this.nextStepAt = this.ctx.currentTime + 0.06;
    this.schedTimer = window.setInterval(() => this.schedule(), 25);
  }

  stopMusic(): void {
    this.musicOn = false;
    if (this.schedTimer) window.clearInterval(this.schedTimer);
    this.schedTimer = 0;
  }

  /** 兼容旧调用：Boss 音乐 = Boss 模式。 */
  startBossMusic(): void { this.setBossMode(true); }
  stopBossMusic(): void { this.setBossMode(false); }

  /** 死亡/胜利 sting（事件 death/victory 也会触发）。 */
  sting(kind: 'death' | 'victory'): void {
    if (!this.ctx || this.muted) return;
    if (kind === 'death') this.death(); else this.victory();
  }

  /** 输出抽头：供录制/频谱验证接分析器或录音节点。 */
  getOutputTap(): { ctx: AudioContext; node: AudioNode } | null {
    if (!this.ctx || !this.master) return null;
    return { ctx: this.ctx, node: this.master };
  }

  playEvents(events: unknown[]): void {
    if (!this.ctx || this.muted) return;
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
      case 'chest': case 'chestSpawn': this.chestAppear(); break;
      case 'chestOpen': this.chestOpen(); break;
      case 'milestone': this.milestone(); break;
      case 'comboMilestone': this.comboMilestone(amount); break;
      case 'evolution': this.evolution(); break;
      case 'revive': this.revive(); break;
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

  // ---------- 限频 / 复音 ----------
  private gate(key: string, minMs: number): boolean {
    const now = performance.now();
    if (now - (this.lastAt.get(key) ?? -1e9) < minMs) return false;
    this.lastAt.set(key, now);
    return true;
  }
  private activeVoices(): Voice[] {
    const now = (this.ctx as AudioContext).currentTime;
    return this.voiceList.filter((v) => !v.dead && v.endAt > now && v.startAt <= now + 0.03);
  }
  private crowded(): boolean {
    return this.activeVoices().filter((v) => !v.music).length >= 20;
  }
  /** 密度增益：同时响的音效越多，每声越轻（重要音效地板更高），爽感靠音高/层次不靠叠音量。 */
  private densityScale(prio: number): number {
    const n = this.activeVoices().filter((v) => !v.music).length;
    return prio >= 5
      ? Math.max(0.65, Math.min(1, Math.sqrt(14 / Math.max(14, n))))
      : Math.max(0.38, Math.min(1, Math.sqrt(9 / Math.max(9, n))));
  }
  private steal(v: Voice, now: number): void {
    v.dead = true;
    this.voiceList = this.voiceList.filter((x) => x !== v);
    v.gain.gain.setTargetAtTime(0, now, 0.003); // 6ms 级淡出防咔哒
    for (const src of v.sources) { try { src.stop(now + 0.04); } catch { /* 已停 */ } }
  }
  /** 发声准入：超上限时抢占最低优先级（垫/琶音/开火先让位），抢不到就丢弃本声。 */
  private admit(prio: number, music: boolean, startAt: number, endAt: number, gain: GainNode): Voice | null {
    const now = (this.ctx as AudioContext).currentTime;
    this.voiceList = this.voiceList.filter((v) => !v.dead && v.endAt > now);
    const active = this.activeVoices();
    const mus = active.filter((v) => v.music).length;
    const overTotal = active.length >= CAP_TOTAL;
    const overSub = music ? mus >= CAP_MUSIC : active.length - mus >= CAP_SFX;
    if (overTotal || overSub) {
      const pool = active.filter((v) =>
        (!overTotal || overSub ? v.music === music : true) &&
        (v.prio < prio || (v.prio === prio && prio >= 5)));
      if (!pool.length) return null;
      pool.sort((a, b) => a.prio - b.prio || a.startAt - b.startAt);
      this.steal(pool[0], now);
    }
    const voice: Voice = { startAt, endAt, prio, music, gain, sources: [], left: 0, dead: false };
    this.voiceList.push(voice);
    this.voices = this.activeVoices().length;
    return voice;
  }
  private release(v: Voice): void {
    if (v.dead) return;
    if (--v.left <= 0) {
      v.dead = true;
      this.voiceList = this.voiceList.filter((x) => x !== v);
    }
  }

  // ---------- 合成原语（全部人性化） ----------
  private route(g: GainNode, dest: GainNode | undefined, send: number, echo: number): void {
    g.connect(dest ?? (this.sfxBus as GainNode));
    const ctx = this.ctx as AudioContext;
    if (send > 0 && this.reverbIn) {
      const s = ctx.createGain(); s.gain.value = send;
      g.connect(s).connect(this.reverbIn);
    }
    if (echo > 0 && this.delayIn) {
      const s = ctx.createGain(); s.gain.value = echo;
      g.connect(s).connect(this.delayIn);
    }
  }

  private tone(o: ToneOpts): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const music = o.dest !== undefined;
    const prio = o.prio ?? this.prioHint;
    const hum = o.humanize ?? 0.045;
    const pitchMul = 1 + rand(-hum, hum);
    const t0 = Math.max(ctx.currentTime,
      (o.at ?? ctx.currentTime + (o.delay ?? 0)) + rand(-0.002, 0.002));
    const dur = o.dur * rand(0.85, 1.25);
    const attack = (o.attack ?? 0.004) * rand(0.6, 1.9);
    const peak = o.gain * rand(0.9, 1.1) * (music ? 1 : this.densityScale(prio));

    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const vg = ctx.createGain(); // 抢占淡出专用节点，不动包络
    const voice = this.admit(prio, music, t0, t0 + dur + 0.05, vg);
    if (!voice) return;
    g.connect(vg);
    let head: AudioNode = g;
    if (o.filterFreq !== undefined) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(o.filterFreq * rand(0.9, 1.1), t0);
      if (o.filterTo !== undefined) {
        f.frequency.exponentialRampToValueAtTime(Math.max(60, o.filterTo), t0 + dur);
      }
      f.connect(g);
      head = f;
    }
    this.route(vg, o.dest, o.send ?? 0.14, o.echo ?? 0);

    const mkOsc = (type: OscillatorType, freq: number, to: number | undefined,
      gainScale: number, durScale: number): void => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t0);
      if (to !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur * durScale);
      }
      if (o.vibrato) {
        const lfo = ctx.createOscillator();
        lfo.frequency.value = rand(4.6, 5.6);
        const depth = ctx.createGain();
        depth.gain.setValueAtTime(0, t0);
        depth.gain.linearRampToValueAtTime(o.vibrato, t0 + dur * 0.4);
        lfo.connect(depth).connect(osc.detune);
        lfo.start(t0); lfo.stop(t0 + dur + 0.05);
      }
      if (gainScale === 1) {
        osc.connect(head);
      } else {
        const pg = ctx.createGain();
        pg.gain.setValueAtTime(gainScale, t0);
        pg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * durScale);
        osc.connect(pg).connect(head);
      }
      voice.sources.push(osc);
      voice.left++;
      osc.onended = () => this.release(voice);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    };

    mkOsc(o.type, o.from * pitchMul, o.to !== undefined ? o.to * pitchMul : undefined, 1, 1);
    // 泛音层：2/3 次谐波快速衰减，微失谐，避免纯波形的电子味
    const part = o.partials ?? 0.5;
    const load = this.activeVoices().length;
    // 负载高时先砍泛音层（听感损失最小，声源数立减）
    if (part > 0 && o.from < 5000 && !(load > 38 && prio <= 4)) {
      mkOsc('sine', o.from * 2 * pitchMul * rand(0.998, 1.002),
        o.to !== undefined ? o.to * 2 * pitchMul : undefined, part * 0.32, 0.55);
      if (o.from < 2200 && load <= 30) {
        mkOsc('sine', o.from * 3.01 * pitchMul, undefined, part * 0.1, 0.35);
      }
    }
  }

  private noise(o: NoiseOpts): void {
    if (!this.ctx || !this.noiseBuf) return;
    const ctx = this.ctx;
    const music = o.dest !== undefined;
    const prio = o.prio ?? this.prioHint;
    const t0 = Math.max(ctx.currentTime,
      (o.at ?? ctx.currentTime + (o.delay ?? 0)) + rand(-0.002, 0.002));
    const dur = o.dur * rand(0.85, 1.2);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.playbackRate.value = rand(0.92, 1.08);
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'bandpass';
    f.Q.value = o.q ?? rand(0.7, 1.3);
    f.frequency.setValueAtTime(o.filterFreq * rand(0.92, 1.08), t0);
    if (o.filterTo !== undefined) {
      f.frequency.exponentialRampToValueAtTime(Math.max(40, o.filterTo), t0 + dur);
    }
    const g = ctx.createGain();
    const attack = (o.attack ?? 0.003) * rand(0.6, 1.8);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(
      o.gain * rand(0.9, 1.1) * (music ? 1 : this.densityScale(prio)), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const vg = ctx.createGain();
    const voice = this.admit(prio, music, t0, t0 + dur + 0.05, vg);
    if (!voice) return;
    src.connect(f).connect(g).connect(vg);
    this.route(vg, o.dest, o.send ?? 0.08, o.echo ?? 0);
    voice.sources.push(src);
    voice.left++;
    src.onended = () => this.release(voice);
    src.start(t0, rand(0, 0.8));
    src.stop(t0 + dur + 0.05);
  }

  private duckMusic(depth = 0.4, hold = 0.45): void {
    if (!this.ctx || !this.musicBus) return;
    const t = this.ctx.currentTime;
    const g = this.musicBus.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0.9 * (1 - depth), t, 0.03);
    g.setTargetAtTime(0.9, t + hold, 0.35);
  }

  // ---------- 具体音效（响度分级：进化/Boss > 升级 > 精英 > 击杀 > 宝石 > 命中/开火） ----------
  private fire(att: number): void {
    this.prioHint = 2;
    if (this.crowded() || !this.gate('fire', 50)) return;
    const f = 880 * rand(0.94, 1.06);
    this.tone({ type: 'triangle', from: f, to: f * rand(0.5, 0.62), dur: 0.07, gain: 0.05 * att, partials: 0.35, send: 0.06 });
    this.noise({ dur: 0.03, gain: 0.02 * att, filterFreq: 3200, filterTo: 1400, send: 0.04 });
  }

  private hit(crit: boolean, att: number): void {
    this.prioHint = 2;
    if (this.crowded() || !this.gate('hit', 40)) return;
    if (crit) {
      this.noise({ dur: 0.07, gain: 0.11 * att, filterFreq: 2800, filterTo: 1200, send: 0.12 });
      this.tone({ type: 'triangle', from: 1560, to: 2100, dur: 0.1, gain: 0.08 * att, send: 0.2, echo: 0.1 });
    } else {
      this.noise({ dur: 0.045, gain: 0.07 * att, filterFreq: 1900, filterTo: 900, send: 0.06 });
      this.tone({ type: 'sine', from: 620, to: 380, dur: 0.05, gain: 0.03 * att, partials: 0.3, send: 0.05 });
    }
  }

  private kill(kind: string, elite: boolean, att: number): void {
    this.prioHint = elite ? 5 : 4;
    if (elite ? !this.gate('eliteKill', 140) : !this.gate('kill', 50)) return;
    const now = performance.now();
    if (now - this.lastKillAt > 2200) this.killStreak = 0;
    this.lastKillAt = now;
    // 五声音阶爬升：连杀越长音越高，断连重置
    const semi = PENTA[Math.min(this.killStreak, PENTA.length - 1)];
    this.killStreak++;
    const note = 440 * Math.pow(2, semi / 12);
    if (elite) {
      this.tone({ type: 'sine', from: 150, to: 42, dur: 0.6, gain: 0.34 * att, partials: 0.25, send: 0.18 });
      this.noise({ dur: 0.5, gain: 0.2 * att, filterFreq: 900, filterTo: 160, type: 'lowpass', send: 0.15 });
      [0, 4, 7].forEach((s, i) => {
        this.tone({ type: 'triangle', from: note * Math.pow(2, s / 12), dur: 0.34, gain: 0.11 * att, delay: 0.04 + i * 0.06, humanize: 0.008, partials: 0.7, send: 0.3, echo: 0.14 });
      });
    } else if (kind === 'brute') {
      this.tone({ type: 'sine', from: 115, to: 38, dur: 0.48, gain: 0.28 * att, partials: 0.25, send: 0.14 });
      this.noise({ dur: 0.42, gain: 0.17 * att, filterFreq: 700, filterTo: 140, type: 'lowpass', send: 0.12 });
      this.tone({ type: 'triangle', from: note / 2, dur: 0.26, gain: 0.1 * att, humanize: 0.01, partials: 0.6, send: 0.24, echo: 0.1 });
    } else {
      // 小怪：五声拨弦音 + 轻闷响，爬升感来自音高而非音量
      this.tone({ type: 'triangle', from: note, to: note * 0.96, dur: 0.19, gain: 0.14 * att, humanize: 0.012, partials: 0.75, send: 0.26, echo: 0.12 });
      this.tone({ type: 'sine', from: 165, to: 62, dur: 0.13, gain: 0.07 * att, partials: 0.2, send: 0.08 });
      this.noise({ dur: 0.05, gain: 0.045 * att, filterFreq: 2400, filterTo: 1000, send: 0.08 });
    }
  }

  private gem(att: number): void {
    this.prioHint = 2;
    if (this.crowded() || !this.gate('gem', 45)) return;
    const now = performance.now();
    this.gemStreak = now - this.lastGemAt < 1000 ? Math.min(this.gemStreak + 1, PENTA.length - 1) : 0;
    this.lastGemAt = now;
    const f = 880 * Math.pow(2, PENTA[this.gemStreak] / 12);
    this.tone({ type: 'sine', from: f, dur: 0.24, gain: 0.1 * att, humanize: 0.008, partials: 0.65, send: 0.3, echo: 0.16 });
  }

  private levelup(): void {
    this.prioHint = 5;
    if (!this.gate('levelup', 300)) return;
    this.duckMusic(0.35, 0.5);
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.6, gain: 0.12, delay: i * 0.07 + rand(0, 0.012), humanize: 0.006, partials: 0.7, send: 0.32, echo: 0.12 });
    });
    this.tone({ type: 'sine', from: 261.6, dur: 0.8, gain: 0.12, humanize: 0.006, partials: 0.4, send: 0.2 });
    this.noise({ dur: 0.4, gain: 0.04, filterFreq: 5200, filterTo: 9000, type: 'highpass', send: 0.25 });
  }

  private evolution(): void {
    this.prioHint = 6;
    if (!this.gate('evolution', 400)) return;
    this.duckMusic(0.5, 0.8);
    this.tone({ type: 'sine', from: 98, to: 196, dur: 0.9, gain: 0.22, attack: 0.06, humanize: 0.01, partials: 0.5, send: 0.25 });
    [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568, 2093].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.75, gain: 0.12, delay: 0.08 + i * 0.08 + rand(0, 0.012), humanize: 0.006, partials: 0.75, send: 0.36, echo: 0.16 });
    });
    this.noise({ dur: 0.7, gain: 0.05, filterFreq: 3000, filterTo: 8000, type: 'highpass', attack: 0.15, send: 0.3 });
  }

  private hurt(): void {
    this.prioHint = 5;
    if (!this.gate('hurt', 130)) return;
    this.tone({ type: 'sine', from: 135, to: 60, dur: 0.19, gain: 0.15, partials: 0.3, send: 0.1 });
    this.noise({ dur: 0.1, gain: 0.05, filterFreq: 600, filterTo: 220, type: 'lowpass', send: 0.06 });
  }

  heartbeat(): void {
    this.prioHint = 4;
    if (!this.ctx || this.muted || !this.gate('heartbeat', 380)) return;
    this.tone({ type: 'sine', from: 64, to: 44, dur: 0.15, gain: 0.15, humanize: 0.03, partials: 0.2, send: 0.06 });
    this.tone({ type: 'sine', from: 59, to: 41, dur: 0.13, gain: 0.1, delay: 0.19, humanize: 0.03, partials: 0.2, send: 0.06 });
  }

  private death(): void {
    this.prioHint = 6;
    this.setBossMode(false);
    this.setIntensity(0.08);
    this.duckMusic(0.65, 1.6);
    // 下行小调 sting：A–F–D–A 低音收束
    [440, 349.2, 293.7, 220].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.85, gain: 0.13, delay: i * 0.26, attack: 0.02, humanize: 0.006, partials: 0.6, send: 0.45, vibrato: 6 });
    });
    this.tone({ type: 'sawtooth', from: 110, to: 41, dur: 1.9, gain: 0.14, attack: 0.03, humanize: 0.01, partials: 0.3, filterFreq: 900, filterTo: 160, send: 0.35 });
    this.noise({ dur: 1.2, gain: 0.07, filterFreq: 1200, filterTo: 180, type: 'lowpass', attack: 0.05, send: 0.3 });
  }

  private victory(): void {
    this.prioHint = 6;
    this.setBossMode(false);
    this.setIntensity(0.35);
    this.duckMusic(0.4, 0.9);
    [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.9, gain: 0.12, delay: i * 0.11 + rand(0, 0.01), humanize: 0.006, partials: 0.75, send: 0.38, echo: 0.14 });
    });
    [261.6, 329.6, 392, 523.25].forEach((f) => {
      this.tone({ type: 'triangle', from: f, dur: 1.9, gain: 0.075, delay: 0.72, attack: 0.04, humanize: 0.006, partials: 0.6, send: 0.45, vibrato: 5 });
    });
    this.noise({ dur: 0.6, gain: 0.045, filterFreq: 6000, filterTo: 9500, type: 'highpass', delay: 0.65, attack: 0.08, send: 0.35 });
  }

  private dash(): void {
    this.prioHint = 3;
    if (!this.gate('dash', 90)) return;
    this.noise({ dur: 0.2, gain: 0.08, filterFreq: 700, filterTo: 2600, q: 1.6, attack: 0.03, send: 0.16 });
    this.tone({ type: 'sine', from: 480, to: 1080, dur: 0.15, gain: 0.04, partials: 0.4, send: 0.14 });
  }

  private tideWarning(): void {
    this.prioHint = 5;
    if (!this.gate('tideWarning', 900)) return;
    [0, 0.38].forEach((d) => {
      this.tone({ type: 'triangle', from: 196, dur: 0.3, gain: 0.13, delay: d, humanize: 0.01, partials: 0.8, filterFreq: 1400, send: 0.22 });
      this.tone({ type: 'sine', from: 98, dur: 0.3, gain: 0.09, delay: d, humanize: 0.01, partials: 0.3, send: 0.15 });
    });
  }

  private eliteSpawn(): void {
    this.prioHint = 5;
    if (!this.gate('eliteSpawn', 250)) return;
    this.tone({ type: 'sawtooth', from: 92, to: 185, dur: 0.55, gain: 0.15, attack: 0.03, partials: 0.4, filterFreq: 700, filterTo: 1600, send: 0.25 });
    this.noise({ dur: 0.45, gain: 0.08, filterFreq: 500, filterTo: 180, type: 'lowpass', send: 0.18 });
  }

  private chestAppear(): void {
    this.prioHint = 4;
    if (!this.gate('chestAppear', 350)) return;
    [1046.5, 1318.5, 1568].forEach((f, i) => {
      this.tone({ type: 'sine', from: f, dur: 0.32, gain: 0.075, delay: i * 0.09, humanize: 0.008, partials: 0.65, send: 0.34, echo: 0.16 });
    });
  }

  private chestOpen(): void {
    this.prioHint = 5;
    if (!this.gate('chestOpen', 350)) return;
    this.duckMusic(0.3, 0.45);
    [659.25, 783.99, 1046.5, 1318.5, 1568, 2093].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.5, gain: 0.11, delay: i * 0.06 + rand(0, 0.01), humanize: 0.006, partials: 0.7, send: 0.34, echo: 0.14 });
    });
    this.noise({ dur: 0.35, gain: 0.045, filterFreq: 6000, filterTo: 9000, type: 'highpass', send: 0.28 });
  }

  private milestone(): void {
    this.prioHint = 4;
    if (!this.gate('milestone', 300)) return;
    [783.99, 1046.5].forEach((f, i) => {
      this.tone({ type: 'sine', from: f, dur: 0.38, gain: 0.095, delay: i * 0.1, humanize: 0.008, partials: 0.65, send: 0.32, echo: 0.14 });
    });
  }

  private comboMilestone(amount: number): void {
    this.prioHint = 5;
    if (!this.gate('comboMilestone', 300)) return;
    const base = amount >= 50 ? 880 : amount >= 25 ? 740 : 622;
    [1, 1.25, 1.5, 2].forEach((m, i) => {
      this.tone({ type: 'triangle', from: base * m, dur: 0.32, gain: 0.11, delay: i * 0.06, humanize: 0.008, partials: 0.7, send: 0.3, echo: 0.14 });
    });
  }

  private revive(): void {
    this.prioHint = 5;
    if (!this.gate('revive', 600)) return;
    this.duckMusic(0.35, 0.6);
    [392, 523.25, 659.25, 783.99].forEach((f, i) => {
      this.tone({ type: 'sine', from: f, dur: 0.65, gain: 0.11, delay: i * 0.1, attack: 0.035, humanize: 0.006, partials: 0.65, send: 0.4, echo: 0.12 });
    });
  }

  private vacuum(): void {
    this.prioHint = 4;
    if (!this.gate('vacuum', 700)) return;
    PENTA.slice(0, 11).forEach((semi, i) => {
      const f = 660 * Math.pow(2, semi / 12);
      this.tone({ type: 'sine', from: f, dur: 0.3, gain: 0.08, delay: i * 0.055, humanize: 0.008, partials: 0.6, send: 0.3, echo: 0.14 });
    });
    [1046.5, 1318.5, 1568].forEach((f) => {
      this.tone({ type: 'triangle', from: f, dur: 0.85, gain: 0.09, delay: 0.62, humanize: 0.006, partials: 0.65, send: 0.4 });
    });
  }

  private shockwave(): void {
    this.prioHint = 5;
    if (!this.gate('shockwave', 260)) return;
    this.duckMusic(0.3, 0.35);
    this.tone({ type: 'sine', from: 220, to: 40, dur: 0.65, gain: 0.3, partials: 0.25, send: 0.2 });
    this.noise({ dur: 0.55, gain: 0.15, filterFreq: 1400, filterTo: 220, type: 'lowpass', send: 0.18 });
    this.tone({ type: 'triangle', from: 1175, to: 2349, dur: 0.36, gain: 0.09, delay: 0.04, partials: 0.6, send: 0.3, echo: 0.12 });
  }

  private bossSpawn(): void {
    this.prioHint = 6;
    this.setBossMode(true);
    this.duckMusic(0.55, 0.9);
    // 低音铜管式咆哮 + 太鼓
    [55, 82.4].forEach((f, i) => {
      this.tone({ type: 'sawtooth', from: f, to: f * 0.94, dur: 1.7, gain: 0.17 - i * 0.05, delay: i * 0.12, attack: 0.09, humanize: 0.01, partials: 0.35, filterFreq: 500, filterTo: 1100, send: 0.35 });
    });
    this.tone({ type: 'sine', from: 98, to: 36, dur: 1.1, gain: 0.3, partials: 0.2, send: 0.2 });
    this.noise({ dur: 1.3, gain: 0.09, filterFreq: 400, filterTo: 120, type: 'lowpass', attack: 0.06, send: 0.28 });
  }

  private bossPhase(): void {
    this.prioHint = 5;
    if (!this.gate('bossPhase', 350)) return;
    [147, 110].forEach((f, i) => {
      this.tone({ type: 'sawtooth', from: f, dur: 0.34, gain: 0.13, delay: i * 0.32, attack: 0.015, humanize: 0.012, partials: 0.5, filterFreq: 1200, filterTo: 600, send: 0.24 });
    });
    this.noise({ dur: 0.3, gain: 0.07, filterFreq: 800, filterTo: 240, type: 'lowpass', send: 0.15 });
  }

  private bossKill(): void {
    this.prioHint = 6;
    this.setBossMode(false);
    this.duckMusic(0.6, 1.1);
    this.tone({ type: 'sine', from: 185, to: 29, dur: 1.5, gain: 0.4, partials: 0.25, send: 0.25 });
    this.noise({ dur: 1.2, gain: 0.22, filterFreq: 1600, filterTo: 140, type: 'lowpass', send: 0.22 });
    [440, 554.4, 659.3, 880].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.8, gain: 0.1, delay: 0.35 + i * 0.09, humanize: 0.006, partials: 0.7, send: 0.4, echo: 0.14 });
    });
  }

  private nova(): void {
    this.prioHint = 2;
    if (this.crowded() || !this.gate('nova', 90)) return;
    this.noise({ dur: 0.24, gain: 0.06, filterFreq: 900, filterTo: 300, type: 'lowpass', send: 0.14 });
    this.tone({ type: 'sine', from: 330, to: 110, dur: 0.26, gain: 0.07, partials: 0.4, send: 0.14 });
  }

  private chainZap(): void {
    this.prioHint = 2;
    if (this.crowded() || !this.gate('chain', 65)) return;
    this.noise({ dur: 0.09, gain: 0.05, filterFreq: 4200, filterTo: 6500, type: 'highpass', q: 2, send: 0.16, echo: 0.08 });
    this.tone({ type: 'triangle', from: rand(1800, 2600), to: rand(900, 1300), dur: 0.07, gain: 0.03, partials: 0.4, send: 0.14 });
  }

  // ---------- BGM 分层调度 ----------
  private applyIntensity(tau: number): void {
    if (!this.ctx || !this.layers) return;
    const i = this.bossMode || this.pendingBoss ? Math.max(this.intensity, 0.78) : this.intensity;
    const t = this.ctx.currentTime;
    const set = (g: GainNode, v: number) => g.gain.setTargetAtTime(v, t, tau);
    set(this.layers.pad, 0.5 + 0.4 * i);
    set(this.layers.bass, 0.65 + 0.5 * i);
    set(this.layers.drums, smooth(i, 0.18, 0.55));
    set(this.layers.arp, smooth(i, 0.38, 0.75));
    set(this.layers.lead, smooth(i, 0.6, 0.95));
  }

  private schedule(): void {
    if (!this.ctx || !this.layers) return;
    const bpm = this.bossMode ? 134 : 96;
    const stepDur = 60 / bpm / 4;
    if (this.nextStepAt < this.ctx.currentTime - 0.05) {
      this.nextStepAt = this.ctx.currentTime + 0.05; // 切后台回来不补播
    }
    while (this.nextStepAt < this.ctx.currentTime + 0.15) {
      if (!this.muted) this.scheduleStep(this.step, this.nextStepAt, stepDur);
      this.step++;
      this.nextStepAt += stepDur;
    }
  }

  private scheduleStep(step: number, t: number, stepDur: number): void {
    const L = this.layers as NonNullable<typeof this.layers>;
    const s16 = step % 16;
    const bar = Math.floor(step / 16);
    if (s16 === 0 && this.pendingBoss !== null) {
      this.bossMode = this.pendingBoss;
      this.pendingBoss = null;
      this.applyIntensity(0.8);
    }
    const prog = this.bossMode ? PROG_BOSS : PROG_NORMAL;
    const chord = prog[bar % prog.length];
    const barDur = stepDur * 16;
    const jt = () => t + rand(-0.005, 0.005); // 人手时值微偏

    if (s16 === 0) this.padChord(chord, t, barDur, L.pad);
    this.bassStep(chord, s16, jt(), stepDur, L.bass);
    this.drumStep(s16, jt(), L.drums);
    this.arpStep(chord, s16, jt(), L.arp);
    if (s16 === 0 && bar % 2 === 0) this.leadPhrase(chord, t, stepDur, L.lead);
  }

  private padChord(chord: Chord, t: number, barDur: number, dest: GainNode): void {
    this.prioHint = 0;
    // 双失谐三角波 + 低通，慢起音氛围垫
    const notes = [chord.root + 12, ...chord.tones.slice(0, 3).map((s) => chord.root + 12 + s), chord.root + 24];
    for (const m of notes) {
      for (const det of [-6, 6]) {
        this.tone({
          type: 'triangle', from: midiHz(m) * Math.pow(2, det / 1200),
          dur: barDur + 0.5, gain: 0.032, at: t, attack: barDur * 0.35,
          humanize: 0.0015, partials: 0.35, filterFreq: 1150, dest, send: 0.55,
        });
      }
    }
  }

  private bassStep(chord: Chord, s16: number, t: number, stepDur: number, dest: GainNode): void {
    this.prioHint = 3;
    const rootHz = midiHz(chord.root);
    if (this.bossMode) {
      // 16 分驱动 + 小节尾五度/八度推进
      const lift = s16 === 14 ? 7 : s16 === 15 ? 12 : 0;
      const accent = s16 % 4 === 0 ? 1 : s16 % 2 === 0 ? 0.75 : 0.55;
      this.tone({ type: 'triangle', from: rootHz * Math.pow(2, lift / 12), dur: stepDur * 1.7, gain: 0.15 * accent, at: t, attack: 0.004, humanize: 0.006, partials: 0.55, filterFreq: 640, dest, send: 0.05 });
    } else if (s16 % 2 === 0) {
      const accent = s16 % 8 === 0 ? 1 : 0.72;
      const fifth = s16 === 14 ? 7 : 0;
      this.tone({ type: 'sine', from: rootHz * Math.pow(2, fifth / 12), dur: stepDur * 3.2, gain: 0.15 * accent, at: t, attack: 0.006, humanize: 0.006, partials: 0.5, dest, send: 0.06 });
    }
  }

  private drumStep(s16: number, t: number, dest: GainNode): void {
    this.prioHint = 3;
    const vel = rand(0.88, 1.08);
    if (s16 % 4 === 0 || (this.bossMode && s16 === 14)) {
      this.tone({ type: 'sine', from: 128, to: 42, dur: 0.17, gain: 0.42 * vel, at: t, attack: 0.002, humanize: 0.03, partials: 0.15, dest, send: 0.04 });
    }
    if (s16 === 4 || s16 === 12) {
      this.noise({ dur: 0.13, gain: 0.15 * vel, filterFreq: 1900, filterTo: 1100, q: 0.8, at: t, dest, send: 0.18 });
      this.tone({ type: 'triangle', from: 192, to: 150, dur: 0.07, gain: 0.06 * vel, at: t, partials: 0.3, dest, send: 0.1 });
    }
    if (s16 % 4 === 2) {
      this.noise({ dur: 0.055, gain: 0.055 * vel, filterFreq: 7600, type: 'highpass', at: t, dest, send: 0.1 });
    } else if (s16 % 2 === 1 && Math.random() < 0.5) {
      this.noise({ dur: 0.03, gain: 0.022 * vel, filterFreq: 8200, type: 'highpass', at: t, dest, send: 0.08 });
    }
  }

  private arpStep(chord: Chord, s16: number, t: number, dest: GainNode): void {
    this.prioHint = 1;
    const pattern = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 2, 1];
    const idx = pattern[s16];
    const semi = chord.tones[idx % chord.tones.length] + (idx === 3 ? 12 : 0);
    const accent = s16 % 4 === 0 ? 1 : 0.68;
    this.tone({
      type: 'triangle', from: midiHz(chord.root + 24 + semi), dur: 0.17,
      gain: 0.052 * accent, at: t, attack: 0.003, humanize: 0.005,
      partials: 0.6, dest, send: 0.3, echo: 0.32,
    });
  }

  private leadPhrase(chord: Chord, t: number, stepDur: number, dest: GainNode): void {
    this.prioHint = 3;
    // A 小调五声随机游走旋律，稀疏留白，带颤音与回声
    const scale = [69, 72, 74, 76, 79, 81, 84];
    let pos = scale.indexOf(this.leadNote);
    if (pos < 0) pos = 3;
    let cursor = 0;
    const notes = 4 + Math.floor(rand(0, 3));
    for (let n = 0; n < notes; n++) {
      pos = Math.min(scale.length - 1, Math.max(0, pos + Math.floor(rand(-2, 3))));
      const lenSteps = [2, 3, 4, 6][Math.floor(rand(0, 4))];
      if (cursor + lenSteps > 30) break;
      if (Math.random() > 0.18) { // 偶尔休止
        this.tone({
          type: 'sine', from: midiHz(scale[pos]), dur: stepDur * lenSteps * 1.15,
          gain: 0.072, at: t + cursor * stepDur + rand(-0.006, 0.006),
          attack: 0.025, humanize: 0.004, partials: 0.7, dest, send: 0.42, echo: 0.24, vibrato: 7,
        });
      }
      cursor += lenSteps;
    }
    this.leadNote = scale[pos];
    void chord;
  }

  // ---------- UI 音 ----------
  panelPop(): void {
    this.prioHint = 4;
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 660, to: 990, dur: 0.17, gain: 0.07, humanize: 0.02, partials: 0.55, send: 0.2 });
  }

  record(): void {
    this.prioHint = 4;
    if (!this.ctx || this.muted) return;
    [659.25, 783.99, 1046.5].forEach((f, i) => {
      this.tone({ type: 'triangle', from: f, dur: 0.32, gain: 0.075, delay: i * 0.11, humanize: 0.008, partials: 0.65, send: 0.3, echo: 0.12 });
    });
  }

  confirm(): void {
    this.prioHint = 4;
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'triangle', from: 784, to: 1175, dur: 0.15, gain: 0.09, humanize: 0.015, partials: 0.6, send: 0.22 });
  }

  buy(): void {
    this.prioHint = 4;
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 1318.5, dur: 0.2, gain: 0.09, humanize: 0.01, partials: 0.6, send: 0.28, echo: 0.12 });
    this.tone({ type: 'sine', from: 1760, dur: 0.26, gain: 0.07, delay: 0.07, humanize: 0.01, partials: 0.6, send: 0.28, echo: 0.12 });
  }

  click(): void {
    this.prioHint = 4;
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'sine', from: 720, to: 540, dur: 0.065, gain: 0.05, humanize: 0.03, partials: 0.45, send: 0.12 });
  }
}
