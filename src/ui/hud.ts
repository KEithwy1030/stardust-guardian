// DOM HUD：血条/等级/计时/击杀/连杀/冲刺冷却/星尘/经验条 + 横幅/toast/大字。
// 只读状态快照。奖励永远比惩罚响：受伤暗角 alpha 上限 0.28。
import type { GameState } from '../sim/types';
import { readStateEx } from './contract';
import { formatTime, type BestRecord } from './storage';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing DOM element #${id}`);
  return node as T;
}

export class Hud {
  private root = el('hud');
  private hpWrap = el('hp-wrap');
  private hpFill = el('hp-fill');
  private hpText = el('hp-text');
  private levelBadge = el('level-badge');
  private timer = el('timer');
  private killsNum = el('kills-num');
  private bestHud = el('best-hud');
  private xpWrap = el('xp-wrap');
  private xpFill = el('xp-fill');
  private vignette = el('vignette');
  private hurtArc = el('hurt-arc');
  private comboWrap = el('combo-wrap');
  private comboNum = el('combo-num');
  private comboBar = el('combo-bar');
  private dashWrap = el('dash-wrap');
  private dashFill = el('dash-fill');
  private stardustNum = el('stardust-num');
  private banner = el('banner');
  private toast = el('toast');
  private bigText = el('big-text');

  private best: BestRecord | null = null;
  private last = {
    hp: -1, maxHp: -1, level: -1, sec: -1, kills: -1, xpPct: -1,
    low: false, combo: -1, stardust: -1, nearRecord: false,
  };
  private xpPulseTimer = 0;
  private bannerTimer = 0;
  private toastTimer = 0;
  private bigTimer = 0;

  show(): void {
    this.root.classList.add('on');
  }

  hide(): void {
    this.root.classList.remove('on');
    this.setLowHp(false);
  }

  setBest(best: BestRecord | null): void {
    this.best = best;
    this.bestHud.textContent = best ? `最佳 ${formatTime(best.time)}` : '';
  }

  update(state: GameState): void {
    const p = state.player;
    const ex = readStateEx(state);
    const hp = Math.max(0, Math.ceil(p.hp));
    const maxHp = Math.round(p.maxHp);
    if (hp !== this.last.hp || maxHp !== this.last.maxHp) {
      this.last.hp = hp;
      this.last.maxHp = maxHp;
      this.hpFill.style.width = `${maxHp > 0 ? (hp / maxHp) * 100 : 0}%`;
      this.hpText.textContent = `${hp}/${maxHp}`;
    }
    const low = p.maxHp > 0 && p.hp / p.maxHp < 0.3 && ex.phase === 'playing';
    if (low !== this.last.low) {
      this.last.low = low;
      this.hpWrap.classList.toggle('low', low);
      this.setLowHp(low);
    }
    if (p.level !== this.last.level) {
      this.last.level = p.level;
      this.levelBadge.textContent = `Lv.${p.level}`;
    }
    // 距纪录 ≤15 秒：计时变金倒数
    const nearRecord =
      !!this.best && state.time < this.best.time && this.best.time - state.time <= 15 &&
      ex.phase === 'playing';
    const sec = Math.floor(state.time);
    if (sec !== this.last.sec || nearRecord !== this.last.nearRecord) {
      this.last.sec = sec;
      this.last.nearRecord = nearRecord;
      this.timer.textContent = nearRecord && this.best
        ? `距纪录 ${Math.ceil(this.best.time - state.time)}`
        : formatTime(state.time);
      this.timer.classList.toggle('gold', nearRecord);
    }
    if (state.kills !== this.last.kills) {
      this.last.kills = state.kills;
      this.killsNum.textContent = String(state.kills);
    }
    if (ex.stardust !== this.last.stardust) {
      this.last.stardust = ex.stardust;
      this.stardustNum.textContent = String(ex.stardust);
    }
    const xpPct = p.xpNext > 0 ? Math.min(100, Math.round((p.xp / p.xpNext) * 1000) / 10) : 100;
    if (xpPct !== this.last.xpPct) {
      this.last.xpPct = xpPct;
      this.xpFill.style.width = `${xpPct}%`;
    }
    // 连杀 + 剩余时间条（5 秒窗口）
    if (ex.combo !== this.last.combo) {
      this.last.combo = ex.combo;
      this.comboWrap.classList.toggle('on', ex.combo >= 2);
      this.comboNum.textContent = `${ex.combo} 连杀`;
    }
    if (ex.combo >= 2) {
      this.comboBar.style.width = `${Math.min(100, (ex.comboTimer / 5) * 100)}%`;
    }
    // 冲刺冷却
    const ready = ex.dashCooldown <= 0;
    this.dashWrap.classList.toggle('ready', ready);
    this.dashFill.style.width = ready
      ? '100%'
      : `${Math.max(0, Math.min(100, (1 - ex.dashCooldown / ex.dashCooldownMax) * 100))}%`;
  }

  pulseXp(): void {
    this.xpWrap.classList.remove('pulse');
    void this.xpWrap.offsetWidth;
    this.xpWrap.classList.add('pulse');
    window.clearTimeout(this.xpPulseTimer);
    this.xpPulseTimer = window.setTimeout(() => this.xpWrap.classList.remove('pulse'), 180);
  }

  /** 受伤：暗角轻闪（上限 0.28）+ 受击方向红弧。angle 为攻击来源方向角。 */
  flashHurt(angle: number): void {
    this.vignette.classList.remove('flash');
    void this.vignette.offsetWidth;
    this.vignette.classList.add('flash');
    this.hurtArc.style.transform = `translate(-50%,-50%) rotate(${angle}rad)`;
    this.hurtArc.classList.remove('show');
    void this.hurtArc.offsetWidth;
    this.hurtArc.classList.add('show');
  }

  setLowHp(on: boolean): void {
    this.vignette.classList.toggle('lowhp', on);
    if (!on) this.last.low = false;
  }

  showBanner(text: string, kind: 'tide' | 'elite' | 'record' | 'revive' = 'tide'): void {
    this.banner.textContent = text;
    this.banner.className = `show ${kind}`;
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      this.banner.className = '';
    }, 2200);
  }

  showToast(text: string): void {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('show'), 2600);
  }

  showBigText(text: string): void {
    this.bigText.textContent = text;
    this.bigText.classList.remove('show');
    void this.bigText.offsetWidth;
    this.bigText.classList.add('show');
    window.clearTimeout(this.bigTimer);
    this.bigTimer = window.setTimeout(() => this.bigText.classList.remove('show'), 1400);
  }

  reset(): void {
    this.last = {
      hp: -1, maxHp: -1, level: -1, sec: -1, kills: -1, xpPct: -1,
      low: false, combo: -1, stardust: -1, nearRecord: false,
    };
    this.hpWrap.classList.remove('low');
    this.timer.classList.remove('gold');
    this.comboWrap.classList.remove('on');
    this.setLowHp(false);
    this.vignette.classList.remove('flash');
    this.banner.className = '';
    this.toast.classList.remove('show');
    this.bigText.classList.remove('show');
  }
}
