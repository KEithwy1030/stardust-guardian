// DOM 面板：开始 / 升级三选一 / 结算 / 暂停。菜单不进 Phaser 场景。
import type { UpgradeChoice, UpgradeId } from '../sim/types';
import { formatTime, type BestRecord } from './storage';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing DOM element #${id}`);
  return node as T;
}

export interface PanelsCallbacks {
  onStart: () => void;
  onChoose: (id: UpgradeId) => void;
}

const CONFETTI_COLORS = ['#6ee7ff', '#ffd76e', '#7dffb2', '#ff5d8f', '#fff3c4'];

export class Panels {
  private startOverlay = el('start-overlay');
  private startBest = el('start-best');
  private levelupOverlay = el('levelup-overlay');
  private cards = el('cards');
  private deathOverlay = el('death-overlay');
  private recordBadge = el('record-badge');
  private deathBest = el('death-best');
  private pauseOverlay = el('pause-overlay');
  private countTimers: number[] = [];

  constructor(private cb: PanelsCallbacks) {
    el<HTMLButtonElement>('start-btn').addEventListener('click', () => this.cb.onStart());
    el<HTMLButtonElement>('restart-btn').addEventListener('click', () => this.cb.onStart());
  }

  // ---------- 开始 ----------
  showStart(best: BestRecord | null): void {
    this.startBest.textContent = best
      ? `最佳纪录 ${formatTime(best.time)} · 击杀 ${best.kills} · Lv.${best.level}`
      : '';
    this.startOverlay.classList.add('on');
  }

  hideStart(): void {
    this.startOverlay.classList.remove('on');
  }

  get startVisible(): boolean {
    return this.startOverlay.classList.contains('on');
  }

  // ---------- 升级三选一 ----------
  showLevelUp(choices: UpgradeChoice[]): void {
    this.cards.innerHTML = '';
    choices.forEach((choice, i) => {
      const card = document.createElement('button');
      card.className = 'card';
      const stacksLine = choice.id === 'heal'
        ? '立即生效'
        : `已叠 ${choice.stacks}/${choice.maxStacks}`;
      card.innerHTML =
        `<div class="c-title"></div><div class="c-desc"></div>` +
        `<div class="c-stacks">${stacksLine}</div><br><span class="c-key">${i + 1}</span>`;
      card.querySelector('.c-title')!.textContent = choice.title;
      card.querySelector('.c-desc')!.textContent = choice.desc;
      card.addEventListener('click', () => this.cb.onChoose(choice.id));
      this.cards.appendChild(card);
    });
    this.levelupOverlay.classList.add('on');
  }

  hideLevelUp(): void {
    this.levelupOverlay.classList.remove('on');
  }

  get levelUpVisible(): boolean {
    return this.levelupOverlay.classList.contains('on');
  }

  // ---------- 结算 ----------
  showDeath(
    stats: { time: number; kills: number; level: number },
    best: BestRecord | null,
    isRecord: boolean,
  ): void {
    this.recordBadge.classList.toggle('on', isRecord);
    this.deathBest.textContent = best
      ? `最佳纪录 ${formatTime(best.time)} · 击杀 ${best.kills} · Lv.${best.level}`
      : '';
    this.deathOverlay.classList.add('on');
    // 数字滚动计数
    this.countUp(el('d-time'), stats.time, (v) => formatTime(v));
    this.countUp(el('d-kills'), stats.kills, (v) => String(Math.round(v)));
    this.countUp(el('d-level'), stats.level, (v) => String(Math.round(v)));
    if (isRecord) this.rainConfetti();
  }

  hideDeath(): void {
    this.deathOverlay.classList.remove('on');
    this.countTimers.forEach((t) => window.clearInterval(t));
    this.countTimers = [];
    this.deathOverlay.querySelectorAll('.confetti').forEach((n) => n.remove());
  }

  get deathVisible(): boolean {
    return this.deathOverlay.classList.contains('on');
  }

  private countUp(node: HTMLElement, target: number, fmt: (v: number) => string): void {
    const start = performance.now();
    const dur = 800;
    node.textContent = fmt(0);
    const timer = window.setInterval(() => {
      const t = Math.min(1, (performance.now() - start) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      node.textContent = fmt(target * eased);
      if (t >= 1) window.clearInterval(timer);
    }, 30);
    this.countTimers.push(timer);
  }

  private rainConfetti(): void {
    for (let i = 0; i < 46; i++) {
      const piece = document.createElement('div');
      piece.className = 'confetti';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      piece.style.animationDuration = `${1.6 + Math.random() * 1.6}s`;
      piece.style.animationDelay = `${Math.random() * 0.5}s`;
      this.deathOverlay.appendChild(piece);
      window.setTimeout(() => piece.remove(), 3800);
    }
  }

  // ---------- 暂停 ----------
  showPause(): void {
    this.pauseOverlay.classList.add('on');
  }

  hidePause(): void {
    this.pauseOverlay.classList.remove('on');
  }
}
