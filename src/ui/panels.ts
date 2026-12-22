// DOM 面板：标题（星尘商店）/ 升级三选一 / 结算 / 暂停。菜单不进 Phaser 场景。
import type { UpgradeChoice } from '../sim/types';
import type { MilestoneView } from './contract';
import {
  META_NODES,
  formatTime,
  nextCost,
  nextUnlock,
  type BestRecord,
  type NodeId,
  type Profile,
} from './storage';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing DOM element #${id}`);
  return node as T;
}

export interface PanelsCallbacks {
  onStart: () => void;
  onChoose: (id: string) => void;
  onBuy: (id: NodeId) => void;
}

export interface DeathStats {
  time: number;
  kills: number;
  level: number;
  stardustEarned: number;
  balance: number;
  weaponsText: string;
  milestones: MilestoneView[];
}

const CONFETTI_COLORS = ['#6ee7ff', '#ffd76e', '#7dffb2', '#ff5d8f', '#fff3c4'];

export class Panels {
  private startOverlay = el('start-overlay');
  private startBest = el('start-best');
  private startBalance = el('start-balance');
  private nextUnlockEl = el('next-unlock');
  private nextUnlockBar = el('next-unlock-bar');
  private shop = el('shop');
  private levelupOverlay = el('levelup-overlay');
  private cards = el('cards');
  private deathOverlay = el('death-overlay');
  private recordBadge = el('record-badge');
  private deathBest = el('death-best');
  private deathExtra = el('death-extra');
  private milestoneList = el('milestone-list');
  private nextGoal = el('next-goal');
  private pauseOverlay = el('pause-overlay');
  private countTimers: number[] = [];
  private lastDeath: DeathStats | null = null;

  constructor(private cb: PanelsCallbacks) {
    el<HTMLButtonElement>('start-btn').addEventListener('click', () => this.cb.onStart());
    el<HTMLButtonElement>('restart-btn').addEventListener('click', () => this.cb.onStart());
    el<HTMLButtonElement>('copy-btn').addEventListener('click', () => void this.copyRecord());
  }

  // ---------- 标题 ----------
  showStart(profile: Profile): void {
    const best = profile.best;
    this.startBest.textContent = best
      ? `最佳纪录 ${formatTime(best.time)} · 击杀 ${best.kills} · Lv.${best.level}`
      : '还没有纪录，这一局创造它';
    this.startBalance.textContent = `✦ 星尘 ${profile.stardust}`;
    const next = nextUnlock(profile);
    if (next) {
      this.nextUnlockEl.textContent =
        next.lack > 0
          ? `下一解锁：${next.def.title} Lv.${next.level}，还差 ${next.lack} 星尘`
          : `下一解锁：${next.def.title} Lv.${next.level}，星尘够了，可以买！`;
      this.nextUnlockBar.style.width = `${Math.min(100, (profile.stardust / next.cost) * 100)}%`;
    } else {
      this.nextUnlockEl.textContent = '永久强化已全部买满';
      this.nextUnlockBar.style.width = '100%';
    }
    this.renderShop(profile);
    this.startOverlay.classList.add('on');
  }

  private renderShop(profile: Profile): void {
    this.shop.innerHTML = '';
    for (const def of META_NODES) {
      const lvl = profile.nodes[def.id];
      const cost = nextCost(profile, def.id);
      const btn = document.createElement('button');
      btn.className = 'node';
      const pips = def.costs
        .map((_, i) => `<span class="pip${i < lvl ? ' on' : ''}"></span>`)
        .join('');
      const price = cost === null ? '已满' : `✦ ${cost}`;
      btn.innerHTML =
        `<div class="n-title">${def.title}</div>` +
        `<div class="n-desc">${def.desc}</div>` +
        `<div class="n-pips">${pips}</div>` +
        `<div class="n-price">${price}</div>`;
      btn.disabled = cost === null || profile.stardust < cost;
      if (cost !== null && profile.stardust >= cost) btn.classList.add('afford');
      btn.addEventListener('click', () => this.cb.onBuy(def.id));
      this.shop.appendChild(btn);
    }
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
      const c = choice as UpgradeChoice & { kind?: string };
      const isWeapon = c.kind === 'weapon';
      const card = document.createElement('button');
      card.className = `card${isWeapon ? ' weapon' : ''}`;
      const stacksLine =
        choice.id === 'heal' ? '立即生效' : `已叠 ${choice.stacks}/${choice.maxStacks}`;
      card.innerHTML =
        `<div class="c-kind">${isWeapon ? '⚔ 武器' : '✦ 强化'}</div>` +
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
  showDeath(stats: DeathStats, profile: Profile, isRecord: boolean, prevBest: BestRecord | null): void {
    this.lastDeath = stats;
    this.recordBadge.classList.toggle('on', isRecord);
    const lines: string[] = [];
    lines.push(`本局星尘 +${stats.stardustEarned} · 余额 ✦ ${stats.balance}`);
    if (!isRecord && prevBest) {
      const lack = Math.max(1, Math.ceil(prevBest.time - stats.time));
      lines.push(`差 ${lack} 秒破纪录（最佳 ${formatTime(prevBest.time)}）`);
    }
    const next = nextUnlock(profile);
    if (next) {
      lines.push(
        next.lack > 0
          ? `差 ${next.lack} 星尘解锁「${next.def.title} Lv.${next.level}」`
          : `星尘够买「${next.def.title} Lv.${next.level}」了，回标题购买`,
      );
    }
    if (stats.weaponsText) lines.push(`武器：${stats.weaponsText}`);
    this.deathExtra.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
    this.deathBest.textContent = profile.best
      ? `最佳纪录 ${formatTime(profile.best.time)} · 击杀 ${profile.best.kills} · Lv.${profile.best.level}`
      : '';
    // 里程碑勾选 + 下一个目标
    const done = stats.milestones.filter((m) => m.done);
    const upcoming = stats.milestones.find((m) => !m.done);
    this.milestoneList.innerHTML = stats.milestones
      .map((m) => `<span class="ms${m.done ? ' done' : ''}">${m.done ? '✓' : '○'} ${m.title}</span>`)
      .join('');
    this.nextGoal.textContent = upcoming
      ? `下一个目标：${upcoming.title}（已达成 ${done.length}/${stats.milestones.length}）`
      : '里程碑全部达成！';
    this.deathOverlay.classList.add('on');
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

  private async copyRecord(): Promise<void> {
    const d = this.lastDeath;
    if (!d) return;
    const text =
      `《星尘守卫》存活 ${formatTime(d.time)} · 击杀 ${d.kills} · Lv.${d.level}` +
      (d.weaponsText ? ` · 武器 ${d.weaponsText}` : '');
    const btn = el<HTMLButtonElement>('copy-btn');
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = '已复制 ✓';
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      btn.textContent = '已复制 ✓';
    }
    window.setTimeout(() => {
      btn.textContent = '复制战绩';
    }, 1600);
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

  showPause(): void {
    this.pauseOverlay.classList.add('on');
  }

  hidePause(): void {
    this.pauseOverlay.classList.remove('on');
  }
}
