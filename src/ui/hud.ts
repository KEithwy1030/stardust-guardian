// DOM HUD：血条/等级/计时/击杀/武器被动槽/Boss 血条/连杀/冲刺/星尘/经验条
// + 横幅/toast/大字/成就 toast。只读状态快照，HUD 层不吃后处理（DOM 天然隔离）。
import { passiveById, weaponById } from './catalog';
import { passiveName, quote, t, weaponName } from './i18n';
import { readStateEx, type StateEx } from './contract';
import { formatTime, type BestRecord } from './storage';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing DOM element #${id}`);
  return node as T;
}

interface RawPlayer {
  hp?: number;
  maxHp?: number;
  xp?: number;
  xpNext?: number;
}

export class Hud {
  private root = el('hud');
  private hpWrap = el('hp-wrap');
  private hpFill = el('hp-fill');
  private hpText = el('hp-text');
  private shieldBadge = el('shield-badge');
  private levelBadge = el('level-badge');
  private timer = el('timer');
  private killsNum = el('kills-num');
  private bestHud = el('best-hud');
  private stardustNum = el('stardust-num');
  private xpWrap = el('xp-wrap');
  private xpFill = el('xp-fill');
  private vignette = el('vignette');
  private hurtArc = el('hurt-arc');
  private comboWrap = el('combo-wrap');
  private comboNum = el('combo-num');
  private comboBar = el('combo-bar');
  private dashWrap = el('dash-wrap');
  private dashFill = el('dash-fill');
  private weaponSlots = el('weapon-slots');
  private passiveSlots = el('passive-slots');
  private bossWrap = el('boss-wrap');
  private bossFill = el('boss-fill');
  private bossName = el('boss-name');
  private banner = el('banner');
  private storyBanner = el('story-banner');
  private storyTitle = el('story-title');
  private storyText = el('story-text');
  private buffHud = el('buff-hud');
  private storyTimer = 0;
  private bigText = el('big-text');
  private toast = el('toast');
  private achToast = el('ach-toast');

  private best: BestRecord | null = null;
  private bannerTimer = 0;
  private toastTimer = 0;
  private achQueue: string[] = [];
  private achShowing = false;
  private xpPulseTimer = 0;
  private lastSlotsKey = '';
  private lastHpFrac = 1;

  show(): void {
    this.root.classList.add('on');
  }
  hide(): void {
    this.root.classList.remove('on');
    this.bossWrap.classList.remove('on');
  }
  reset(): void {
    this.lastSlotsKey = '';
    this.weaponSlots.innerHTML = '';
    this.passiveSlots.innerHTML = '';
    this.comboWrap.classList.remove('on');
    this.bossWrap.classList.remove('on');
    this.vignette.className = '';
    this.timer.classList.remove('gold');
  }
  setBest(best: BestRecord | null): void {
    this.best = best;
    this.bestHud.textContent = best ? `${t('best')} ${formatTime(best.time)}` : '';
  }

  update(state: unknown): void {
    const ex = readStateEx(state);
    const s = state as { player?: RawPlayer };
    const p = s.player ?? {};
    const hp = Math.max(0, p.hp ?? 0);
    const maxHp = Math.max(1, p.maxHp ?? 100);
    const hpFrac = hp / maxHp;
    this.lastHpFrac = hpFrac;
    this.hpFill.style.width = `${hpFrac * 100}%`;
    this.hpText.textContent = `${Math.ceil(hp)}/${Math.round(maxHp)}`;
    this.hpWrap.classList.toggle('low', hpFrac < 0.3);
    this.shieldBadge.classList.toggle('on', ex.shieldUp);
    this.levelBadge.textContent = `Lv.${ex.level}`;
    this.timer.textContent = formatTime(ex.time);
    const nearRecord =
      !!this.best && ex.phase === 'playing' && ex.time < this.best.time && this.best.time - ex.time <= 15;
    this.timer.classList.toggle('gold', nearRecord);
    this.killsNum.textContent = String(ex.kills);
    this.stardustNum.textContent = String(ex.stardust.total);
    const xpFrac = Math.max(0, Math.min(1, (p.xp ?? 0) / Math.max(1, p.xpNext ?? 1)));
    this.xpFill.style.width = `${xpFrac * 100}%`;

    if (ex.combo >= 2 && ex.comboTimer > 0) {
      this.comboWrap.classList.add('on');
      this.comboNum.textContent = `${ex.combo} ${t('combo')}`;
      this.comboBar.style.width = `${(ex.comboTimer / ex.comboWindow) * 100}%`;
    } else {
      this.comboWrap.classList.remove('on');
    }

    const dashFrac = 1 - ex.dashCooldown / ex.dashCooldownMax;
    this.dashFill.style.width = `${Math.max(0, Math.min(1, dashFrac)) * 100}%`;
    this.dashWrap.classList.toggle('ready', ex.dashCooldown <= 0);

    this.vignette.classList.toggle('lowhp', hpFrac < 0.3 && ex.phase === 'playing');

    if (ex.boss && ex.boss.hp > 0) {
      this.bossWrap.classList.add('on');
      this.bossName.textContent = ex.boss.name;
      this.bossFill.style.width = `${(ex.boss.hp / ex.boss.maxHp) * 100}%`;
      this.bossWrap.classList.toggle('enrage', ex.boss.hp / ex.boss.maxHp < 0.25);
    } else {
      this.bossWrap.classList.remove('on');
    }

    // 双倍经验 / 星尘喷泉倒计时 HUD
    const raw = state as { doubleXpUntil?: number; eventPickup?: { expiresAt: number } | null };
    const buffs: string[] = [];
    if ((raw.doubleXpUntil ?? 0) > ex.time) buffs.push(`${t('doubleXpHud')} ${Math.ceil((raw.doubleXpUntil ?? 0) - ex.time)}s`);
    if (raw.eventPickup) buffs.push(`${t('fountainHud')} ${Math.max(0, Math.ceil(raw.eventPickup.expiresAt - ex.time))}s`);
    this.buffHud.textContent = buffs.join('  ·  ');
    this.buffHud.classList.toggle('on', buffs.length > 0);

    this.updateSlots(ex);
  }

  private updateSlots(ex: StateEx): void {
    const key = document.documentElement.lang + '|' +
      ex.weapons.map((w) => `${w.id}:${w.level}:${w.evolved ? 1 : 0}`).join(',') +
      '|' +
      ex.passives.map((p) => `${p.id}:${p.level}`).join(',');
    if (key === this.lastSlotsKey) return;
    this.lastSlotsKey = key;
    this.weaponSlots.innerHTML = ex.weapons
      .map((w) => {
        const def = weaponById(w.id);
        const color = def?.color ?? '#cfd6e4';
        const label = w.evolved ? '★' : `Lv.${w.level}`;
        const wName = weaponName(w.id, def?.name ?? w.id);
        return `<div class="slot weapon${w.evolved ? ' evolved' : ''}" style="--slot:${color}" title="${wName}">
          <img src="assets/${def?.icon ?? ''}.png" alt="" onerror="this.remove()">
          <span class="slot-fallback">${wName.slice(0, 1)}</span>
          <span class="slot-lv">${label}</span></div>`;
      })
      .join('');
    this.passiveSlots.innerHTML = ex.passives
      .map((p) => {
        const def = passiveById(p.id);
        const color = def?.color ?? '#cfd6e4';
        const pName = passiveName(p.id, def?.name ?? p.id);
        return `<div class="slot passive" style="--slot:${color}" title="${pName}">
          <img src="assets/${def?.icon ?? ''}.png" alt="" onerror="this.remove()">
          <span class="slot-fallback">${pName.slice(0, 1)}</span>
          <span class="slot-lv">${p.level}</span></div>`;
      })
      .join('');
  }

  xpPulse(): void {
    this.xpWrap.classList.add('pulse');
    window.clearTimeout(this.xpPulseTimer);
    this.xpPulseTimer = window.setTimeout(() => this.xpWrap.classList.remove('pulse'), 130);
  }

  hurtFlash(angleFromPlayer: number): void {
    this.vignette.classList.remove('flash');
    void this.vignette.offsetWidth;
    this.vignette.classList.add('flash');
    const deg = (angleFromPlayer * 180) / Math.PI + 90;
    this.hurtArc.style.transform = `translate(-50%,-50%) rotate(${deg}deg)`;
    this.hurtArc.classList.remove('show');
    void this.hurtArc.offsetWidth;
    this.hurtArc.classList.add('show');
  }

  showBanner(text: string, kind: string): void {
    this.banner.textContent = text;
    this.banner.className = `show ${kind}`;
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      this.banner.className = '';
    }, 1800);
  }

  showBigText(text: string, kind = ''): void {
    this.bigText.textContent = text;
    this.bigText.className = '';
    void this.bigText.offsetWidth;
    this.bigText.className = `show ${kind}`;
  }

  showToast(text: string): void {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('show'), 2400);
  }

  /** 剧情/随机事件顶部横幅：几秒自动消失，pointer-events:none 不挡战斗。 */
  showStory(title: string, text: string, kind: 'story' | 'warning' | 'event' = 'story'): void {
    this.storyTitle.textContent = title;
    this.storyText.textContent = text;
    this.storyBanner.className = `show ${kind}`;
    window.clearTimeout(this.storyTimer);
    this.storyTimer = window.setTimeout(() => { this.storyBanner.className = ''; }, kind === 'warning' ? 3200 : 4200);
  }

  showAchievement(name: string, reward: number): void {
    this.achQueue.push(`🏆 ${t('achievement')} ${quote(name)} +${reward} ${t('stardust')}`);
    if (!this.achShowing) this.nextAchievement();
  }

  private nextAchievement(): void {
    const text = this.achQueue.shift();
    if (!text) {
      this.achShowing = false;
      this.achToast.classList.remove('show');
      return;
    }
    this.achShowing = true;
    this.achToast.textContent = text;
    this.achToast.classList.add('show');
    window.setTimeout(() => {
      this.achToast.classList.remove('show');
      window.setTimeout(() => this.nextAchievement(), 320);
    }, 2600);
  }

  get hpFrac(): number {
    return this.lastHpFrac;
  }
}
