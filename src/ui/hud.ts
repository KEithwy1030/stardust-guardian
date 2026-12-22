// DOM HUD：血条/等级/计时/击杀/最佳/经验条，值变了才写 DOM。
// 只读状态快照，不改模拟状态。
import type { GameState } from '../sim/types';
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

  private last = { hp: -1, maxHp: -1, level: -1, sec: -1, kills: -1, xpPct: -1, low: false };
  private xpPulseTimer = 0;

  show(): void {
    this.root.classList.add('on');
  }

  hide(): void {
    this.root.classList.remove('on');
    this.setLowHp(false);
  }

  setBest(best: BestRecord | null): void {
    this.bestHud.textContent = best ? `最佳 ${formatTime(best.time)}` : '';
  }

  /** 每帧调用；内部做变更检测。 */
  update(state: GameState): void {
    const p = state.player;
    const hp = Math.max(0, Math.ceil(p.hp));
    const maxHp = Math.round(p.maxHp);
    if (hp !== this.last.hp || maxHp !== this.last.maxHp) {
      this.last.hp = hp;
      this.last.maxHp = maxHp;
      this.hpFill.style.width = `${maxHp > 0 ? (hp / maxHp) * 100 : 0}%`;
      this.hpText.textContent = `${hp}/${maxHp}`;
    }
    const low = p.maxHp > 0 && p.hp / p.maxHp < 0.3 && state.phase === 'playing';
    if (low !== this.last.low) {
      this.last.low = low;
      this.hpWrap.classList.toggle('low', low);
      this.setLowHp(low);
    }
    if (p.level !== this.last.level) {
      this.last.level = p.level;
      this.levelBadge.textContent = `Lv.${p.level}`;
    }
    const sec = Math.floor(state.time);
    if (sec !== this.last.sec) {
      this.last.sec = sec;
      this.timer.textContent = formatTime(state.time);
    }
    if (state.kills !== this.last.kills) {
      this.last.kills = state.kills;
      this.killsNum.textContent = String(state.kills);
    }
    const xpPct = p.xpNext > 0 ? Math.min(100, Math.round((p.xp / p.xpNext) * 1000) / 10) : 100;
    if (xpPct !== this.last.xpPct) {
      this.last.xpPct = xpPct;
      this.xpFill.style.width = `${xpPct}%`;
    }
  }

  /** 捡宝石时经验条脉冲一下。 */
  pulseXp(): void {
    this.xpWrap.classList.add('pulse');
    window.clearTimeout(this.xpPulseTimer);
    this.xpPulseTimer = window.setTimeout(() => this.xpWrap.classList.remove('pulse'), 140);
  }

  /** 受伤：红色边缘暗角闪一下。 */
  flashHurt(): void {
    this.vignette.classList.remove('flash');
    // 强制重排，让动画能重播
    void this.vignette.offsetWidth;
    this.vignette.classList.add('flash');
  }

  /** 濒死：红色暗角持续呼吸脉动。 */
  setLowHp(on: boolean): void {
    this.vignette.classList.toggle('lowhp', on);
    if (!on) this.last.low = false;
  }

  reset(): void {
    this.last = { hp: -1, maxHp: -1, level: -1, sec: -1, kills: -1, xpPct: -1, low: false };
    this.hpWrap.classList.remove('low');
    this.setLowHp(false);
    this.vignette.classList.remove('flash');
  }
}
