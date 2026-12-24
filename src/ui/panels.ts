// DOM 面板：标题（信息层/装饰层/操作层分离）/ 角色选择 / 难度选择 / 商店 /
// 图鉴 / 解锁链与成就 / 升级三选一 / 宝箱奖励 / 复活弹窗 / 结算 / 暂停。
import {
  adsAvailable,
  buildShareText,
  downloadResultCard,
  shareResultText,
  type ShareCardData,
  type ShareOutcome,
} from './ads';
import {
  ACHIEVEMENTS,
  CHARACTERS,
  DIFFICULTIES,
  ENEMY_CODEX,
  PASSIVES,
  RARITY_COLOR,
  SHOP_NODES,
  UNLOCKS,
  WEAPONS,
  characterById,
  difficultyById,
  passiveById,
  weaponById,
} from './catalog';
import { achievementChase, buildIdentity, chaseFor, chaseHtml, chaseList, choiceRoute, KIND_LABEL, nextConditionalText, shopChaseText, unlockHook } from './chase';
import {
  passiveLabel,
  weaponLabel,
  type ChoiceView,
  type PassiveView,
  type StardustBreakdown,
  type WeaponView,
} from './contract';
import {
  achievementCond, achievementName, breakdownLabel, characterName, characterRule,
  characterStats, characterUnlock, deathCauseName, difficultyDesc, difficultyName,
  difficultyUnlock, enemyDesc, enemyName, enemyWeakness, getLang, npcOption, npcText,
  colon, deathGoalText, paren, passiveDesc, passiveName, quote, rarityName, shopDesc, shopName,
  shopUnlock, skipLabel, t, unknownName,
  unlockChange, unlockCond, unlockReward, vsBestText, weaponClue, weaponDesc, weaponEvoDesc,
  weaponEvoName, weaponName,
} from './i18n';
import {
  characterUnlocked,
  difficultyUnlocked,
  formatTime,
  grantFirstRunComeback,
  hasUnlock,
  nextPrice,
  nodeVisible,
  saveProfile,
  shopLevel,
  type BestRecord,
  type Profile,
} from './storage';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing DOM element #${id}`);
  return node as T;
}

export interface PanelsCallbacks {
  onStart: () => void;
  onChoose: (choice: ChoiceView) => void;
  onReroll: () => void;
  onBanish: (choice: ChoiceView) => void;
  onSkip: () => void;
  onBuy: (nodeId: string) => void;
  onSelectCharacter: (id: string) => void;
  onSelectDifficulty: (id: string) => void;
  onSelectStartWeapon: (id: string) => void;
  onReviveAd: () => void;
  onReviveDecline: () => void;
  onDoubleStardust: () => void;
  onShare: () => void;
  onRestart: () => void;
  onToTitle: () => void;
  onResume: () => void;
  onChoiceOption: (optionId: string) => void;
  onToggleLang: () => void;
}

export interface SettlementData {
  victory: boolean;
  time: number;
  kills: number;
  level: number;
  weapons: WeaponView[];
  passives: PassiveView[];
  breakdown: StardustBreakdown;
  balance: number;
  newUnlocks: { id: number; reward: string }[];
  newAchievements: { name: string; reward: number }[];
  isRecord: boolean;
  prevBest: BestRecord | null;
  doubleAvailable: boolean; // 可看广告/分享双倍
  doubleUsed: boolean;
  deathCause: string;
  nextUnlockText: string; // 旧差额文案（兜底）
  maxCombo?: number; gemsPicked?: number; // 追赶条单局口径
}

export class Panels {
  private startOverlay = el('start-overlay');
  private levelupOverlay = el('levelup-overlay');
  private deathOverlay = el('death-overlay');
  private pauseOverlay = el('pause-overlay');
  private reviveOverlay = el('revive-overlay');
  private choiceOverlay = el('choice-overlay');
  private sheetOverlay = el('sheet-overlay');
  private sheetTitle = el('sheet-title');
  private sheetBody = el('sheet-body');

  private profile: Profile | null = null;
  private banishMode = false;
  private reviveTimer = 0;
  private unlockPopTimers: number[] = [];
  // 分享闭环状态：进行中防连点，已发奖防刷（每局复活 1 次由 main/sim 的 adReviveUsed 再兜底）
  private reviveOnTimeout: (() => void) | null = null;
  private reviveShareData: ShareCardData | null = null;
  private reviveBusy = false;
  private reviveShareDone = false;
  private settlement: SettlementData | null = null;
  private settlementBusy = false;
  private reviveStatus!: HTMLElement;
  private reviveManual!: HTMLElement;
  private reviveManualText!: HTMLTextAreaElement;
  private deathStatus!: HTMLElement;
  private deathManual!: HTMLElement;
  private deathManualText!: HTMLTextAreaElement;
  private manualConfirm: (() => void) | null = null;

  constructor(private cb: PanelsCallbacks) {
    el('start-btn').addEventListener('click', () => cb.onStart());
    el('restart-btn').addEventListener('click', () => cb.onRestart());
    el('title-btn').addEventListener('click', () => cb.onToTitle());
    el('resume-btn').addEventListener('click', () => cb.onResume());
    el('sheet-close').addEventListener('click', () => this.hideSheet());
    // 抽屉另两条关法（qa-v5 实测缺失）：点遮罩（点到 overlay 本身、非抽屉内）关闭；
    // Esc 关闭且截停冒泡，防 Input 的 Esc→暂停在标题屏误触发。
    this.sheetOverlay.addEventListener('click', (e) => {
      if (e.target === this.sheetOverlay) this.hideSheet();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.sheetVisible) {
        e.preventDefault();
        e.stopPropagation();
        this.hideSheet();
      }
    }, { capture: true });
    this.buildShareUi();
    this.buildChaseUi();
    el('revive-btn').addEventListener('click', () => void this.onReviveClick());
    el('revive-skip-btn').addEventListener('click', () => {
      if (this.reviveBusy) return;
      this.stopReviveCountdown();
      cb.onReviveDecline();
    });
    el('double-btn').addEventListener('click', () => void this.onDoubleClick());
    el('share-btn').addEventListener('click', () => void this.onShareClick());
    el('reroll-btn').addEventListener('click', () => cb.onReroll());
    el('banish-btn').addEventListener('click', () => {
      this.banishMode = !this.banishMode;
      el('banish-btn').classList.toggle('armed', this.banishMode);
      el('levelup-hint').textContent = this.banishMode
        ? t('banishHint')
        : '';
    });
    el('skip-btn').addEventListener('click', () => cb.onSkip());
    // 标题屏入口按钮
    el('nav-character').addEventListener('click', () => this.profile && this.showCharacters(this.profile));
    el('nav-shop').addEventListener('click', () => this.profile && this.showShop(this.profile));
    el('nav-codex').addEventListener('click', () => this.profile && this.showCodex(this.profile));
    el('nav-unlocks').addEventListener('click', () => this.profile && this.showUnlocks(this.profile));
    el('lang-btn').addEventListener('click', () => cb.onToggleLang());
  }

  /** index.html 静态文案按当前语言刷新（标题/按钮/HUD 标签/结算表头等）。 */
  applyStaticText(): void {
    const set = (id: string, text: string) => { const n = document.getElementById(id); if (n) n.textContent = text; };
    const setHtml = (id: string, html: string) => { const n = document.getElementById(id); if (n) n.innerHTML = html; };
    set('game-title', t('gameTitle'));
    set('game-subtitle', t('gameSubtitle'));
    set('game-tagline', t('tagline'));
    set('start-btn', t('start'));
    set('key-hint', t('keyHint'));
    set('lang-btn', t('langBtn'));
    setHtml('nav-character', `${t('navCharacter')}<span class="nav-sub">${t('navCharacterSub')}</span>`);
    setHtml('nav-shop', `${t('navShop')}<span class="nav-sub">${t('navShopSub')}</span>`);
    setHtml('nav-codex', `${t('navCodex')}<span class="nav-sub">${t('navCodexSub')}</span>`);
    setHtml('nav-unlocks', `${t('navUnlocks')}<span class="nav-sub" id="unlock-count"></span>`);
    set('kills-label', t('kills'));
    set('dash-label', t('dash'));
    set('boss-name', t('bossName'));
    const shield = document.getElementById('shield-badge');
    if (shield) shield.title = t('shield');
    const sheetClose = document.getElementById('sheet-close');
    if (sheetClose) sheetClose.setAttribute('aria-label', t('close'));
    const mute = document.getElementById('mute-btn');
    if (mute) mute.setAttribute('aria-label', t('mute'));
    set('skip-btn', skipLabel());
    set('revive-skip-btn', t('giveUp'));
    set('restart-btn', t('again') + (this.profile?.comebackRerollPending && this.deathVisible ? ' ⚄+1' : ''));
    set('share-btn', t('shareResult'));
    set('title-btn', t('toTitle'));
    set('restart-hint', t('restartHint'));
    set('record-badge', t('newRecord'));
    set('d-time-label', t('survived'));
    set('d-kills-label', t('kills'));
    set('d-level-label', t('level'));
    set('resume-btn', t('resume'));
    set('resume-hint', t('resumeHint'));
    const pauseHead = document.getElementById('pause-head');
    if (pauseHead) pauseHead.textContent = t('paused');
    // 分享闭环动态注入的按钮文案同步刷新
    const rd = document.getElementById('revive-download-btn');
    if (rd) rd.textContent = t('downloadCardNoShare');
    const dd = document.getElementById('download-card-btn');
    if (dd) dd.textContent = t('downloadCard');
    document.querySelectorAll('[data-manual-confirm]').forEach((b) => { b.textContent = t('manualCopyConfirm'); });
    document.querySelectorAll('.manual-copy-title').forEach((b) => { b.textContent = t('manualCopyTitle'); });
    if (this.profile && this.startVisible) this.showStart(this.profile);
  }


  // 追赶条/路线行/构筑条样式与 DOM（动态注入，不改 index.html）
  private buildStrip!: HTMLElement;
  private buildChaseUi(): void {
    const style = document.createElement('style');
    style.textContent = `
      .chase{display:inline-flex;flex-direction:column;gap:3px;align-items:center;max-width:min(92vw,560px);
        background:rgba(7,11,26,.72);border:1px solid rgba(255,215,93,.35);border-radius:14px;padding:7px 16px;
        backdrop-filter:blur(4px)}
      .chase-line{font-size:13.5px;font-weight:900;color:var(--ink)}
      .chase-line b{color:var(--gold)}
      .chase-num{color:var(--player);font-variant-numeric:tabular-nums}
      .chase-gap{color:#ff8fa3}
      .chase.hot .chase-gap{color:var(--gold);animation:chasePulse .7s ease-in-out infinite alternate}
      @keyframes chasePulse{from{opacity:.65}to{opacity:1;text-shadow:0 0 12px rgba(255,215,93,.9)}}
      .chase-bar{display:block;width:min(72vw,340px);height:8px;border-radius:999px;overflow:hidden;
        background:rgba(255,255,255,.13);border:1px solid rgba(255,255,255,.22)}
      .chase-fill{display:block;height:100%;border-radius:999px;
        background:linear-gradient(90deg,var(--player),var(--gem),var(--gold));transition:width .5s ease}
      .chase-change{font-size:12px;font-weight:700;color:var(--ink-dim);line-height:1.5}
      .chase-kind{font-size:11px;font-weight:900;border:1px solid rgba(255,255,255,.35);border-radius:999px;padding:1px 8px;color:var(--player)}
      .chase-kind.kind-cosmetic,.chase-kind.kind-info{color:var(--ink-dim)}
      .chase-second{display:block;margin-top:5px;font-size:12px;font-weight:700;color:var(--ink-dim)}
      .kind-badge{font-size:11px;font-weight:900;border:1px solid rgba(255,255,255,.3);border-radius:999px;padding:0 7px;color:var(--player)}
      .kind-badge.kind-cosmetic,.kind-badge.kind-info{color:var(--ink-dim)}
      .unlock-bar{display:block;margin-top:4px;width:180px;max-width:60vw;height:6px;border-radius:999px;
        overflow:hidden;background:rgba(255,255,255,.12)}
      .unlock-bar i{display:block;height:100%;background:linear-gradient(90deg,var(--player),var(--gold))}
      #build-strip{margin:-8px 0 14px;display:flex;gap:7px;flex-wrap:wrap;justify-content:center;align-items:center;
        max-width:min(94vw,720px)}
      .build-identity{font-size:14px;font-weight:900;color:var(--gold);
        border:1px solid rgba(255,215,93,.55);border-radius:999px;padding:3px 13px;
        background:rgba(80,58,10,.45)}
      .build-mini{font-size:12px;font-weight:800;color:var(--ink-dim);
        border:1px solid rgba(255,255,255,.25);border-radius:999px;padding:3px 10px}
      .build-mini b{color:var(--slot,#eaf6ff)}
      .c-route{margin-top:9px;font-size:12px;font-weight:900;line-height:1.45;color:var(--player);
        border-top:1px dashed rgba(255,255,255,.22);padding-top:8px}
      .c-route.hot{color:var(--gold);text-shadow:0 0 10px rgba(255,215,93,.8)}
      .c-route.warn{color:#ff8fa3}
      .build-chip.identity{color:var(--gold);border-color:rgba(255,215,93,.6);background:rgba(80,58,10,.5)}
    `;
    document.head.appendChild(style);
    this.buildStrip = document.createElement('div');
    this.buildStrip.id = 'build-strip';
    el('cards').before(this.buildStrip);
  }

  // ---------- 分享闭环 UI（动态注入，不改 index.html） ----------
  private buildShareUi(): void {
    const mk = (html: string): HTMLElement => {
      const d = document.createElement('div');
      d.innerHTML = html;
      return d.firstElementChild as HTMLElement;
    };
    const statusStyle =
      'margin-top:12px;font-size:15px;font-weight:700;color:#ffd75d;min-height:20px;text-align:center';
    const manualHtml = (id: string) =>
      `<div id="${id}" style="display:none;margin-top:10px;text-align:center">
         <div class="manual-copy-title" style="font-size:14px;font-weight:700;color:#eaf6ff;margin-bottom:6px">${t('manualCopyTitle')}</div>
         <textarea readonly rows="3" style="width:100%;box-sizing:border-box;background:#0a1030;color:#eaf6ff;border:1px solid #ffd75d;border-radius:8px;padding:8px;font-size:13px"></textarea>
         <button class="big-btn" data-manual-confirm style="margin-top:8px">${t('manualCopyConfirm')}</button>
       </div>`;
    // 复活弹窗：状态行 + 手动复制框 + 独立下载战绩卡按钮
    const revivePanel = this.reviveOverlay.querySelector('.revive-panel')!;
    this.reviveStatus = mk(`<div id="revive-share-status" style="${statusStyle}"></div>`);
    this.reviveManual = mk(manualHtml('revive-manual'));
    this.reviveManualText = this.reviveManual.querySelector('textarea')!;
    const reviveDownload = mk(
      `<button id="revive-download-btn" class="ghost-btn" style="margin-top:10px">${t('downloadCardNoShare')}</button>`,
    );
    revivePanel.append(this.reviveStatus, this.reviveManual, reviveDownload);
    reviveDownload.addEventListener('click', () => {
      if (this.reviveShareData) downloadResultCard(this.reviveShareData);
      this.reviveStatus.textContent = t('cardDownloadedRevive');
    });
    // 结算面板：状态行 + 手动复制框 + 独立下载战绩卡按钮
    const deathPanel = el('death-panel');
    this.deathStatus = mk(`<div id="death-share-status" style="${statusStyle}"></div>`);
    this.deathManual = mk(manualHtml('death-manual'));
    this.deathManualText = this.deathManual.querySelector('textarea')!;
    const deathDownload = mk(
      `<button id="download-card-btn" class="ghost-btn">${t('downloadCard')}</button>`,
    );
    el('share-btn').after(deathDownload);
    deathPanel.append(this.deathStatus, this.deathManual);
    deathDownload.addEventListener('click', () => {
      const data = this.settlementShareData();
      if (data) downloadResultCard(data);
      this.deathStatus.textContent = t('cardDownloaded');
    });
    for (const box of [this.reviveManual, this.deathManual]) {
      box.querySelector('[data-manual-confirm]')!.addEventListener('click', () => {
        box.style.display = 'none';
        const confirm = this.manualConfirm;
        this.manualConfirm = null;
        confirm?.();
      });
    }
  }

  private setToast(text: string): void {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = text;
    toast.classList.add('show');
    window.setTimeout(() => toast.classList.remove('show'), 2600);
  }

  /** 复活时刻的战绩快照：读 HUD（存活/击杀/等级）+ 当前角色难度 + 构筑槽位。 */
  private snapshotShareData(): ShareCardData {
    const slots = document.querySelectorAll('#weapon-slots .slot, #passive-slots .slot');
    const build = Array.from(slots).map((s) => (s as HTMLElement).title).filter(Boolean).join(' / ');
    return {
      victory: false,
      timeText: document.getElementById('timer')?.textContent?.trim() || '00:00',
      kills: Number(document.getElementById('kills-num')?.textContent) || 0,
      level: Number((document.getElementById('level-badge')?.textContent ?? '').replace(/\D/g, '')) || 1,
      buildText: build || weaponName('cannon'),
      difficultyName: this.profile ? difficultyName(this.profile.difficultyId) : '',
      characterName: this.profile ? characterName(this.profile.characterId) : '',
      characterSprite: this.profile ? characterById(this.profile.characterId).sprite : 'player-guardian',
    };
  }

  private settlementShareData(): ShareCardData | null {
    const d = this.settlement;
    if (!d) return null;
    return {
      victory: d.victory,
      timeText: formatTime(d.time),
      kills: d.kills,
      level: d.level,
      buildText:
        [...d.weapons.map(weaponLabel), ...d.passives.map(passiveLabel)].join(' / ') || weaponName('cannon'),
      difficultyName: this.profile ? difficultyName(this.profile.difficultyId) : '',
      characterName: this.profile ? characterName(this.profile.characterId) : '',
      characterSprite: this.profile ? characterById(this.profile.characterId).sprite : 'player-guardian',
    };
  }

  /**
   * 分享门：shared/copied 直接成功；manual 弹手动复制框、点确认才成功；
   * cancelled 返回 false（不发奖，留在原弹窗可重试）。
   */
  private async runShareGate(
    data: ShareCardData,
    status: HTMLElement,
    manual: HTMLElement,
    manualText: HTMLTextAreaElement,
  ): Promise<ShareOutcome | 'manual-confirmed' | 'cancelled'> {
    const outcome = await shareResultText(data);
    if (outcome === 'cancelled') {
      status.textContent = t('shareCancelledRevive');
      return 'cancelled';
    }
    if (outcome === 'manual') {
      manualText.value = buildShareText(data);
      manual.style.display = '';
      manualText.focus();
      manualText.select();
      status.textContent = t('manualCopyStatus');
      return new Promise((resolve) => {
        this.manualConfirm = () => resolve('manual-confirmed');
      });
    }
    return outcome;
  }

  private async onReviveClick(): Promise<void> {
    if (this.reviveBusy || this.reviveShareDone) return;
    this.stopReviveCountdown(); // 分享面板可能停留超过倒计时，先停表
    el('revive-count').style.visibility = 'hidden';
    if (adsAvailable()) {
      this.cb.onReviveAd();
      return;
    }
    const data = this.reviveShareData ?? this.snapshotShareData();
    this.reviveBusy = true;
    const btn = el<HTMLButtonElement>('revive-btn');
    btn.disabled = true;
    btn.textContent = t('sharing');
    try {
      const result = await this.runShareGate(
        data, this.reviveStatus, this.reviveManual, this.reviveManualText,
      );
      if (result === 'cancelled') {
        // 不复活，留在复活弹窗可重试；给 10 秒重试窗口，超时走原结算
        btn.disabled = false;
        btn.textContent = t('reviveShareBtn');
        this.startReviveCountdown(10);
        return;
      }
      this.reviveShareDone = true; // 每局只发一次
      this.cb.onReviveAd(); // main 无广告分支只做复活（下载已移除）
      const msg = t(result === 'copied' ? 'copiedRevive' : result === 'manual-confirmed' ? 'manualRevive' : 'sharedRevive');
      window.setTimeout(() => this.setToast(msg), 700); // 延后，防被复活/解锁提示覆盖
    } finally {
      this.reviveBusy = false;
      btn.disabled = false;
    }
  }

  private async onDoubleClick(): Promise<void> {
    if (adsAvailable()) {
      this.cb.onDoubleStardust();
      return;
    }
    if (this.settlementBusy) return;
    const data = this.settlementShareData();
    if (!data) return;
    this.settlementBusy = true;
    const btn = el<HTMLButtonElement>('double-btn');
    btn.disabled = true;
    try {
      const result = await this.runShareGate(
        data, this.deathStatus, this.deathManual, this.deathManualText,
      );
      if (result === 'cancelled') {
        this.deathStatus.textContent = t('shareCancelledDouble');
        btn.disabled = false;
        return;
      }
      this.cb.onDoubleStardust();
      const msg = t(result === 'copied' ? 'copiedDouble' : result === 'manual-confirmed' ? 'manualDouble' : 'sharedDouble');
      this.deathStatus.textContent = msg;
      this.setToast(msg);
    } finally {
      this.settlementBusy = false;
    }
  }

  private async onShareClick(): Promise<void> {
    if (this.settlementBusy) return;
    const data = this.settlementShareData();
    if (!data) return;
    this.settlementBusy = true;
    try {
      const result = await this.runShareGate(
        data, this.deathStatus, this.deathManual, this.deathManualText,
      );
      if (result === 'cancelled') {
        this.deathStatus.textContent = t('shareCancelled');
      } else {
        const msg = t(result === 'copied' ? 'copiedShare' : result === 'manual-confirmed' ? 'manualShare' : 'sharedOk');
        this.deathStatus.textContent = msg;
        this.setToast(msg);
      }
    } finally {
      this.settlementBusy = false;
    }
  }

  get startVisible(): boolean {
    return this.startOverlay.classList.contains('on');
  }
  get deathVisible(): boolean {
    return this.deathOverlay.classList.contains('on');
  }
  get levelupVisible(): boolean {
    return this.levelupOverlay.classList.contains('on');
  }
  get anyOverlayVisible(): boolean {
    return (
      this.startVisible ||
      this.deathVisible ||
      this.levelupVisible ||
      this.pauseOverlay.classList.contains('on') ||
      this.reviveOverlay.classList.contains('on') ||
      this.choiceOverlay.classList.contains('on') ||
      this.sheetOverlay.classList.contains('on')
    );
  }

  // ---------- 标题屏 ----------
  showStart(profile: Profile): void {
    this.profile = profile;
    this.hideSheet();
    this.startOverlay.classList.add('on');
    const character = characterById(profile.characterId);
    const difficulty = difficultyById(profile.difficultyId);
    el('start-balance').textContent = `✦ ${t('stardust')} ${profile.stardust}`;
    // 外观/称号解锁在标题屏真可见（#16 绯红/#22 流光/#30 金色/#28 称号），不冒充改打法
    const skinColor = hasUnlock(profile, 30) ? '#ffd75d' : hasUnlock(profile, 22) ? '#b45dff' : hasUnlock(profile, 16) ? '#ff5d8f' : character.color;
    el('title-character').innerHTML =
      `<span style="color:${skinColor}">${characterName(character.id, character.name)}${hasUnlock(profile, 28) ? ` ${t('titleNoPassive')}` : ''}</span> · ${weaponName(character.startWeapon)}${hasUnlock(profile, 29) && profile.endlessOn ? ' · ∞' : ''}`;
    el('title-difficulty').innerHTML =
      `<span style="color:${difficulty.color}">${difficultyName(difficulty.id, difficulty.name)}${t('difficultyWord')}</span> · ${t('stardust')} ×${difficulty.stardustMul}`;
    const rec = profile.records[profile.difficultyId] ?? profile.best;
    el('start-best').textContent = rec
      ? rec.victory
        ? `★ ${t('cleared')} ${difficultyName(difficulty.id, difficulty.name)} · ${t('best')} ${formatTime(rec.time)} · ${t('kills')} ${rec.kills}`
        : `${t('bestRecord')} ${formatTime(rec.time)} · ${t('kills')} ${rec.kills} · Lv.${rec.level}`
      : t('surviveGoal');
    const chases = chaseList(profile, undefined, 2);
    el('next-unlock').innerHTML = chases[0]
      ? chaseHtml(chases[0]) + (chases[1]
        ? `<span class="chase-second">${t('alsoChasing')} ${chases[1].kindLabel} <b>${chases[1].reward}</b> ${chases[1].scope} ${chases[1].haveText}/${chases[1].needText} · ${chases[1].gapText}</span>` : '')
      : nextConditionalText(profile);
    if (profile.comebackRerollPending) {
      el('start-best').textContent += ` · ${t('comebackPending')}`;
    }
    const uc = document.getElementById('unlock-count');
    if (uc) uc.textContent = `${t('unlocksCount')} ${profile.unlocks.length}/30`;
  }
  hideStart(): void {
    this.startOverlay.classList.remove('on');
    this.hideSheet();
  }

  // ---------- 通用底部抽屉（角色/商店/图鉴/解锁） ----------
  private showSheet(title: string, html: string): void {
    this.sheetTitle.textContent = title;
    this.sheetBody.innerHTML = html;
    this.sheetOverlay.classList.add('on');
    this.sheetBody.scrollTop = 0;
  }
  hideSheet(): void {
    this.sheetOverlay.classList.remove('on');
  }
  get sheetVisible(): boolean {
    return this.sheetOverlay.classList.contains('on');
  }

  showCharacters(profile: Profile): void {
    this.profile = profile;
    const cards = CHARACTERS.map((c) => {
      const unlocked = characterUnlocked(profile, c.id);
      const selected = profile.characterId === c.id;
      const rec = profile.records[profile.difficultyId];
      const wins = profile.counters.winsByCharacter[c.id] ?? 0;
      return `<button class="char-card${selected ? ' selected' : ''}${unlocked ? '' : ' locked'}"
        data-char="${c.id}" ${unlocked ? '' : 'disabled'} style="--slot:${c.color}">
        <div class="char-art">
          <img src="assets/${c.sprite}.png" alt="" onerror="this.remove()"
            style="height:100%;aspect-ratio:1/1;object-fit:cover;object-position:0% 50%${unlocked ? '' : ';filter:brightness(0.14) saturate(0.35)'}">
          <span class="char-fallback">${unlocked ? characterName(c.id, c.name).slice(0, 1) : '?'}</span>
        </div>
        <div class="char-name">${unlocked ? characterName(c.id, c.name) : unknownName()}</div>
        <div class="char-en">${getLang() === 'zh' ? c.en : ''}</div>
        ${unlocked
          ? `<div class="char-rule">${characterRule(c.id, c.rule)}</div>
             <div class="char-stats">${characterStats(c.id)} · ${t('starting')}${colon()}${weaponName(c.startWeapon)}</div>
             <div class="char-rec">${wins > 0 ? `★ ${t('wins')} ${wins} ${t('times')}` : rec ? `${t('best')} ${formatTime(rec.time)}` : t('notYet')}</div>`
          : `<div class="char-lock">🔒 ${characterUnlock(c.id, c.unlockText)}</div>`}
        ${selected ? `<div class="char-selected">${t('inBattle')}</div>` : ''}
      </button>`;
    }).join('');

    const diffs = DIFFICULTIES.map((d) => {
      const unlocked = difficultyUnlocked(profile, d.id);
      const selected = profile.difficultyId === d.id;
      const preview = d.id === 'surge' && !unlocked && hasUnlock(profile, 8);
      return `<button class="diff-btn${selected ? ' selected' : ''}${unlocked ? '' : ' locked'}"
        data-diff="${d.id}" ${unlocked ? '' : 'disabled'} style="--slot:${d.color}">
        <span class="diff-name">${difficultyName(d.id, d.name)}${preview ? t('preview') : ''}</span>
        <span class="diff-desc">${unlocked ? difficultyDesc(d.id) : `🔒 ${difficultyUnlock(d.id, d.unlockText)}`}</span>
      </button>`;
    }).join('');

    let startWeaponHtml = '';
    if (hasUnlock(profile, 12)) {
      const character = characterById(profile.characterId);
      const current = profile.startWeaponId ?? character.startWeapon;
      startWeaponHtml = `<div class="sheet-section">${t('startWeaponPick')}</div><div class="start-weapon-row">${WEAPONS.filter(
        (w) => w.unlockId === null || hasUnlock(profile, w.unlockId),
      )
        .map(
          (w) => `<button class="start-weapon${current === w.id ? ' selected' : ''}" data-start-weapon="${w.id}" style="--slot:${w.color}">
            <img src="assets/${w.icon}.png" alt="" onerror="this.remove()"><span>${weaponName(w.id, w.name)}</span></button>`,
        )
        .join('')}</div>`;
    }

    // 解锁#20 预设真接线：勾选写入 presets[0]，buildMeta 传 sim 权重+30%（原无任何 UI 写入，永远为空）
    let presetHtml = '';
    if (hasUnlock(profile, 20)) {
      const preset = profile.presets[0] ?? {};
      const chip = (id: string, name: string, color: string) =>
        `<button class="start-weapon${preset[id] ? ' selected' : ''}" data-preset="${id}" style="--slot:${color}"><span>${preset[id] ? '✓ ' : ''}${name}</span></button>`;
      presetHtml = `<div class="sheet-section">${t('presetPick')}</div><div class="start-weapon-row">${
        WEAPONS.filter((w) => w.unlockId === null || hasUnlock(profile, w.unlockId)).map((w) => chip(w.id, weaponName(w.id, w.name), w.color)).join('')
      }</div>`;
    }
    const endlessHtml = hasUnlock(profile, 29)
      ? `<div class="sheet-section">${t('endlessToggle')}</div><div class="diff-row">
           <button class="diff-btn${profile.endlessOn ? ' selected' : ''}" data-endless="1"><span class="diff-name">∞</span><span class="diff-desc">${t(profile.endlessOn ? 'endlessOn' : 'endlessOff')}</span></button>
         </div>` : '';
    this.showSheet(
      t('chooseGuardian'),
      `<div class="char-grid">${cards}</div>
       <div class="sheet-section">${t('difficulty')}</div>
       <div class="diff-row">${diffs}</div>
       ${startWeaponHtml}${presetHtml}${endlessHtml}`,
    );
    this.sheetBody.querySelectorAll('[data-preset]').forEach((b) =>
      b.addEventListener('click', () => {
        if (!this.profile) return;
        const id = (b as HTMLElement).dataset.preset!;
        const preset = { ...(this.profile.presets[0] ?? {}) };
        if (preset[id]) delete preset[id]; else preset[id] = 1;
        this.profile.presets[0] = preset;
        saveProfile(this.profile);
        this.showCharacters(this.profile);
      }),
    );
    this.sheetBody.querySelectorAll('[data-endless]').forEach((b) =>
      b.addEventListener('click', () => {
        if (!this.profile) return;
        this.profile.endlessOn = !this.profile.endlessOn;
        saveProfile(this.profile);
        this.showCharacters(this.profile);
        this.showStart(this.profile);
      }),
    );
    this.sheetBody.querySelectorAll('[data-char]').forEach((b) =>
      b.addEventListener('click', () => {
        this.cb.onSelectCharacter((b as HTMLElement).dataset.char!);
        if (this.profile) this.showCharacters(this.profile);
      }),
    );
    this.sheetBody.querySelectorAll('[data-diff]').forEach((b) =>
      b.addEventListener('click', () => {
        this.cb.onSelectDifficulty((b as HTMLElement).dataset.diff!);
        if (this.profile) this.showCharacters(this.profile);
      }),
    );
    this.sheetBody.querySelectorAll('[data-start-weapon]').forEach((b) =>
      b.addEventListener('click', () => {
        this.cb.onSelectStartWeapon((b as HTMLElement).dataset.startWeapon!);
        if (this.profile) this.showCharacters(this.profile);
      }),
    );
  }

  showShop(profile: Profile): void {
    this.profile = profile;
    const nodes = SHOP_NODES.map((def) => {
      const visible = nodeVisible(profile, def);
      const lv = shopLevel(profile, def.id);
      const price = nextPrice(profile, def);
      const maxed = price === null;
      const afford = !maxed && profile.stardust >= price;
      if (!visible) {
        const ch = def.unlockId !== null ? chaseFor(profile, def.unlockId) : null;
        return `<div class="node locked">
          <div class="n-icon">?</div>
          <div class="n-title">${unknownName()}</div>
          <div class="n-desc">🔒 ${shopUnlock(def.id, def.unlockText ?? '')}${ch ? `<br>${ch.scope} ${ch.haveText}/${ch.needText} · ${ch.gapText}` : ''}</div>
        </div>`;
      }
      const pips = Array.from({ length: def.max }, (_, i) =>
        `<span class="pip${i < lv ? ' on' : ''}"></span>`,
      ).join('');
      return `<button class="node${afford ? ' afford' : ''}" data-node="${def.id}" ${maxed || !afford ? 'disabled' : ''}>
        <div class="n-icon">${def.icon}</div>
        <div class="n-title">${shopName(def.id, def.name)}</div>
        <div class="n-desc">${shopDesc(def.id, def.desc)}</div>
        <div class="n-pips">${pips}</div>
        <div class="n-price${!maxed && !afford ? ' cant' : ''}">${maxed ? t('maxed') : afford ? `✦ ${price}` : `✦ ${price}（${t('cantAffordGap')} ${price - profile.stardust}）`}</div>
      </button>`;
    }).join('');
    this.showSheet(
      `${t('shopTitle')} · ${t('balance')} ✦ ${profile.stardust}`,
      `<div class="sheet-note" style="margin:0 0 12px">🎯 ${t('shopChaseHead')}：${shopChaseText(profile)}</div>
       <div class="shop-grid">${nodes}</div>
       <div class="sheet-note">${t('shopNote')}</div>`,
    );
    this.sheetBody.querySelectorAll('[data-node]').forEach((b) =>
      b.addEventListener('click', () => this.cb.onBuy((b as HTMLElement).dataset.node!)),
    );
  }

  showCodex(profile: Profile): void {
    this.profile = profile;
    if (!hasUnlock(profile, 3) && profile.codexWeapons.length === 0) {
      this.showSheet(t('codex'), `<div class="sheet-note big">${t('codexLocked')}</div>`);
      return;
    }
    const allClues = hasUnlock(profile, 15);
    const weaponPages = WEAPONS.map((w) => {
      const seen = profile.codexWeapons.includes(w.id) || w.unlockId === null;
      const evolved = profile.counters.evolvedWeapons.includes(w.id);
      const passive = w.evoPassive ? passiveById(w.evoPassive) : null;
      if (!seen) {
        return `<div class="codex-card locked">
          <div class="codex-icon">?</div>
          <div class="codex-name">${unknownName()}</div>
          <div class="codex-desc">${t('notObtained')}</div></div>`;
      }
      return `<div class="codex-card${evolved ? ' evolved' : ''}" style="--slot:${w.color}">
        <div class="codex-icon"><img src="assets/${w.icon}.png" alt="" onerror="this.remove()"><span>${weaponName(w.id, w.name).slice(0, 1)}</span></div>
        <div class="codex-name">${weaponName(w.id, w.name)}${evolved ? ' ★' : ''}</div>
        <div class="codex-desc">${weaponDesc(w.id, w.desc)}</div>
        ${w.evoName
          ? evolved
            ? `<div class="codex-evo">${t('evoForm')} ${quote(weaponEvoName(w.id, w.evoName))}${colon()}${weaponEvoDesc(w.id)}</div>`
            : `<div class="codex-clue">${t('evoClue')}${colon()}${quote(weaponClue(w.id, w.clue ?? ''))}${allClues && passive ? `<br>${t('recipe')}${colon()}${weaponName(w.id, w.name)} Lv.5 + ${passiveName(passive.id, passive.name)} + ${t('openChest')}` : ''}</div>`
          : `<div class="codex-clue">${t('noEvo')}</div>`}
      </div>`;
    }).join('');

    const passivePages = PASSIVES.map((p) => {
      const unlocked = p.unlockId === null || hasUnlock(profile, p.unlockId);
      return `<div class="codex-card small${unlocked ? '' : ' locked'}" style="--slot:${p.color}">
        <div class="codex-icon"><img src="assets/${p.icon}.png" alt="" onerror="this.remove()"><span>${unlocked ? passiveName(p.id, p.name).slice(0, 1) : '?'}</span></div>
        <div class="codex-name">${unlocked ? passiveName(p.id, p.name) : unknownName()}</div>
        <div class="codex-desc">${unlocked ? `${passiveDesc(p.id)} ${paren(`${t('cap')} ${p.max} ${t('layers')}`)}` : t('notUnlocked')}</div>
      </div>`;
    }).join('');

    const weaknessUnlocked = hasUnlock(profile, 25);
    const enemyPages = ENEMY_CODEX.map(
      (e) => `<div class="codex-card small" style="--slot:${e.color}">
        <div class="codex-icon"><img src="assets/${e.sprite}.png" alt="" onerror="this.remove()" style="object-fit:cover;object-position:0% 50%"><span>${enemyName(e.kind, e.name).slice(0, 1)}</span></div>
        <div class="codex-name">${enemyName(e.kind, e.name)}</div>
        <div class="codex-desc">${enemyDesc(e.kind, e.desc)}</div>
        ${weaknessUnlocked ? `<div class="codex-clue">${t('weakness')}${colon()}${enemyWeakness(e.kind, e.weakness)}</div>` : ''}
      </div>`,
    ).join('');

    this.showSheet(
      t('codex'),
      `<div class="sheet-section">${t('codexWeapons')} ${paren(`${profile.counters.evolvedWeapons.length}/6 ${t('evolvedCount')}`)}</div>
       <div class="codex-grid">${weaponPages}</div>
       <div class="sheet-section">${t('passives')}</div>
       <div class="codex-grid">${passivePages}</div>
       <div class="sheet-section">${t('enemies')}${weaknessUnlocked ? t('andWeakness') : ''}</div>
       <div class="codex-grid">${enemyPages}</div>`,
    );
  }

  showUnlocks(profile: Profile): void {
    this.profile = profile;
    const unlockRows = UNLOCKS.map((u) => {
      const done = hasUnlock(profile, u.id);
      const ch = done ? null : chaseFor(profile, u.id);
      return `<div class="unlock-row${done ? ' done' : ''}">
        <span class="unlock-id">#${u.id}</span>
        <span class="unlock-main">
          <span class="unlock-reward">${done ? '★' : '🔒'} <span class="kind-badge kind-${u.kind}">${KIND_LABEL[u.kind][getLang() === 'zh' ? 0 : 1]}</span> ${unlockReward(u.id, u.reward)}${ch ? ` <span class="chase-num">${ch.scope} ${ch.haveText}/${ch.needText}</span>` : ''}</span>
          <span class="unlock-cond">${unlockCond(u.id, u.condition)} · ${unlockChange(u.id, u.change)}${ch ? ` · ${ch.gapText}` : ''}${!done && unlockHook(u.id) ? `<br>🎯 ${unlockHook(u.id)}` : ''}</span>
          ${ch ? `<span class="unlock-bar"><i style="width:${Math.round(ch.frac * 100)}%"></i></span>` : ''}
        </span>
      </div>`;
    }).join('');
    const achRows = ACHIEVEMENTS.map((a) => {
      const done = profile.achievements.includes(a.id);
      return `<div class="unlock-row${done ? ' done' : ''}">
        <span class="unlock-id">🏆</span>
        <span class="unlock-main">
          <span class="unlock-reward">${achievementName(a.id, a.name)} <span class="ach-reward">+${a.reward} ${t('stardust')}</span></span>
          <span class="unlock-cond">${achievementCond(a.id, a.condition)}</span>
        </span>
      </div>`;
    }).join('');
    const ac = achievementChase(profile);
    this.showSheet(
      `${t('unlockChain')} ${profile.unlocks.length}/30 · ${t('achievements')} ${profile.achievements.length}/20`,
      `${ac ? `<div class="sheet-note" style="margin:0 0 10px">🏆 ${t('achChaseHead')}「${ac.name}」+${ac.reward} ${t('stardust')} · ${ac.scope} ${ac.have}/${ac.need} · ${ac.gapText}</div>` : ''}
       <div class="sheet-section">${t('unlockSection')}</div>
       <div class="unlock-list">${unlockRows}</div>
       <div class="sheet-section">${t('achSection')}</div>
       <div class="unlock-list">${achRows}</div>`,
    );
  }

  // ---------- 升级三选一 ----------
  showLevelUp(choices: ChoiceView[], rerollsLeft: number, banishesLeft: number, headText = t('levelUp'), build?: { weapons: WeaponView[]; passives: PassiveView[] }): void {
    this.banishMode = false;
    el('banish-btn').classList.remove('armed');
    el('levelup-hint').textContent = '';
    el('levelup-head').textContent = headText;
    if (build) {
      const minis = [
        ...build.weapons.map((w) => `<span class="build-mini" style="--slot:${weaponById(w.id)?.color ?? '#cfd6e4'}"><b>${weaponLabel(w)}</b></span>`),
        ...build.passives.map((pp) => `<span class="build-mini" style="--slot:${passiveById(pp.id)?.color ?? '#cfd6e4'}"><b>${passiveLabel(pp)}</b></span>`),
      ].join('');
      this.buildStrip.innerHTML = `<span class="build-identity">${buildIdentity(build.weapons, build.passives)}</span>${minis}`;
      this.buildStrip.style.display = '';
    } else {
      this.buildStrip.style.display = 'none';
    }
    const cardsEl = el('cards');
    cardsEl.innerHTML = choices
      .map((c) => {
        const rarityColor = RARITY_COLOR[c.rarity];
        return `<button class="card rarity-${c.rarity}" data-index="${c.index}" style="--rarity:${rarityColor};--slot:${c.color}">
          ${c.evoHint ? `<span class="evo-badge">${t('evoBadge')}</span>` : ''}
          <span class="c-rarity">${rarityName(c.rarity)}</span>
          <span class="c-icon"><img src="assets/${c.icon}.png" alt="" onerror="this.remove()"><span>${c.title.slice(0, 1)}</span></span>
          <span class="c-main">
            <span class="c-title">${c.title}</span>
            <span class="c-level">${c.levelText}</span>
            <span class="c-desc">${c.desc}</span>
            ${c.delta ? `<span class="c-delta">${c.delta}</span>` : ''}
            ${build ? (() => { const r = choiceRoute(c, build.weapons, build.passives); return r ? `<span class="c-route${r.hot ? ' hot' : ''}${r.warn ? ' warn' : ''}">${r.text}</span>` : ''; })() : ''}
          </span>
          <span class="c-key">${c.index + 1}</span>
        </button>`;
      })
      .join('');
    cardsEl.querySelectorAll('[data-index]').forEach((b) => {
      b.addEventListener('click', () => {
        const choice = choices[Number((b as HTMLElement).dataset.index)];
        if (!choice) return;
        if (this.banishMode) {
          this.banishMode = false;
          el('banish-btn').classList.remove('armed');
          this.cb.onBanish(choice);
        } else {
          this.cb.onChoose(choice);
        }
      });
    });
    const rerollBtn = el<HTMLButtonElement>('reroll-btn');
    rerollBtn.textContent = `⚄ ${t('reroll')} ${paren(rerollsLeft)}`;
    rerollBtn.disabled = rerollsLeft <= 0;
    const banishBtn = el<HTMLButtonElement>('banish-btn');
    banishBtn.textContent = `✕ ${t('banish')} ${paren(banishesLeft)}`;
    banishBtn.disabled = banishesLeft <= 0;
    this.levelupOverlay.classList.add('on');
  }
  hideLevelUp(): void {
    this.levelupOverlay.classList.remove('on');
  }

  // ---------- NPC 抉择面板（立绘 + 台词气泡 + 图标选项 + 代价/收益 chips） ----------
  showChoice(pending: { id: string; title: string; text: string; options: { id: string; label: string; desc: string }[] }): void {
    const head = npcText(pending.id, pending.title, pending.text);
    // 立绘用现有素材顶替（不生图）：商人=召唤者（斗篷法杖），受伤守卫者=守卫
    const portrait = pending.id === 'wounded' ? 'player-guardian/01' : 'enemy-summoner/01';
    const accent = pending.id === 'wounded' ? '#6ee7ff' : '#b45dff';
    const optIcon: Record<string, string> = {
      'merchant:buy': 'icon-passive-amplify',
      'merchant:blood': 'fx-shield-ring',
      'wounded:rescue': 'icon-passive-magnet',
      'wounded:leave': 'icon-stardust',
    };
    const panel = this.choiceOverlay.querySelector('.panel') as HTMLElement;
    panel.classList.add('npc-panel');
    panel.style.setProperty('--npc', accent);
    panel.innerHTML = `
      <div class="npc-head">
        <div class="npc-portrait">
          <img src="assets/${portrait}.png" alt="" onerror="this.remove()">
          <span class="npc-nameplate" id="choice-title">${head.title}</span>
        </div>
        <div class="npc-speech" id="choice-text">${head.text}</div>
      </div>
      <div id="choice-options">${pending.options.map((o, i) => {
        const loc = npcOption(o.id, o.label, o.desc);
        const icon = optIcon[o.id];
        return `<button class="choice-opt" data-option="${o.id}">
          <span class="choice-opt-icon">${icon
            ? `<img src="assets/${icon}.png" alt="" onerror="this.remove()">`
            : '<span class="choice-opt-glyph">👋</span>'}</span>
          <span class="choice-opt-label">${loc.label}</span>
          <span class="choice-chips">${loc.chips.map((c) =>
            `<span class="chip ${c.kind}">${c.text}</span>`).join('')}</span>
          <span class="c-key">${i + 1}</span>
        </button>`;
      }).join('')}</div>`;
    panel.querySelectorAll('[data-option]').forEach((b) =>
      b.addEventListener('click', () => this.cb.onChoiceOption((b as HTMLElement).dataset.option!)),
    );
    this.choiceOverlay.classList.add('on');
  }
  hideChoice(): void {
    this.choiceOverlay.classList.remove('on');
  }
  get choiceVisible(): boolean {
    return this.choiceOverlay.classList.contains('on');
  }

  // ---------- 复活弹窗（激励视频/真分享，5 秒倒计时） ----------
  showReviveOffer(onTimeout: () => void): void {
    const hasAds = adsAvailable();
    this.reviveOnTimeout = onTimeout;
    this.reviveShareData = this.snapshotShareData();
    this.reviveBusy = false;
    this.reviveShareDone = false;
    this.reviveStatus.textContent = '';
    this.reviveManual.style.display = 'none';
    el('revive-title').textContent = t(hasAds ? 'reviveAdTitle' : 'reviveShareTitle');
    el('revive-desc').textContent = t(hasAds ? 'reviveAdDesc' : 'reviveShareDesc');
    const btn = el<HTMLButtonElement>('revive-btn');
    btn.disabled = false;
    btn.textContent = t(hasAds ? 'reviveAdBtn' : 'reviveShareBtn');
    this.reviveOverlay.classList.add('on');
    this.startReviveCountdown(5);
  }
  private startReviveCountdown(seconds: number): void {
    let left = seconds;
    const countEl = el('revive-count');
    countEl.style.visibility = '';
    countEl.textContent = String(left);
    this.stopReviveCountdown();
    this.reviveTimer = window.setInterval(() => {
      left -= 1;
      countEl.textContent = String(Math.max(0, left));
      if (left <= 0) {
        this.stopReviveCountdown();
        this.hideReviveOffer();
        this.reviveOnTimeout?.();
      }
    }, 1000);
  }
  private stopReviveCountdown(): void {
    if (this.reviveTimer) window.clearInterval(this.reviveTimer);
    this.reviveTimer = 0;
  }
  hideReviveOffer(): void {
    this.stopReviveCountdown();
    this.reviveOverlay.classList.remove('on');
  }

  // ---------- 结算（死亡/胜利共用） ----------
  showSettlement(data: SettlementData): void {
    this.settlement = data;
    this.settlementBusy = false;
    this.deathStatus.textContent = '';
    this.deathManual.style.display = 'none';
    this.unlockPopTimers.forEach((t) => window.clearTimeout(t));
    this.unlockPopTimers = [];
    const panel = el('death-panel');
    panel.classList.toggle('victory', data.victory);
    el('death-head').textContent = t(data.victory ? 'victoryHead' : 'defeatHead');
    el('death-cause').textContent = data.victory ? '' : `${t('deathCause')}${colon()}${deathCauseName(data.deathCause)}`;
    const runChase = { time: data.time, kills: data.kills, level: data.level, maxCombo: data.maxCombo ?? 0, gemsPicked: data.gemsPicked ?? 0 };
    const chases = this.profile ? chaseList(this.profile, runChase, 2) : [];
    const ac = this.profile ? achievementChase(this.profile, runChase) : null;
    el('next-unlock-gap').innerHTML = (chases[0] ? chaseHtml(chases[0]) : data.nextUnlockText)
      + (chases[1] ? `<span class="chase-second">${t('alsoChasing')} ${chases[1].kindLabel} <b>${chases[1].reward}</b> ${chases[1].scope} ${chases[1].haveText}/${chases[1].needText} · ${chases[1].gapText}</span>` : '')
      + (ac ? `<span class="chase-second">🏆 ${t('achChaseHead')}「${ac.name}」+${ac.reward} ${t('stardust')} · ${ac.scope} ${ac.have}/${ac.need} · ${ac.gapText}</span>` : '')
      + (this.profile ? `<span class="chase-second">🎯 ${shopChaseText(this.profile)}</span>` : '');
    el('record-badge').classList.toggle('on', data.isRecord);
    el('d-time').textContent = formatTime(data.time);
    el('d-kills').textContent = String(data.kills);
    el('d-level').textContent = String(data.level);
    // 首局阵亡补偿：发放一次（重复结算展示不叠加），结算屏预告 + 再来一局按钮带 ⚄+1
    const comebackPending = !data.victory && this.profile
      ? grantFirstRunComeback(this.profile)
      : false;
    const comebackEl = document.getElementById('comeback-bonus');
    if (comebackEl) {
      comebackEl.textContent = comebackPending ? t('comebackBonus') : '';
      comebackEl.classList.toggle('on', comebackPending);
    }
    el('restart-btn').textContent = t('again') + (comebackPending ? ' ⚄+1' : '');
    // 具体目标行：150s 前指向翻盘点，之后指向破纪录/下一里程碑
    const goalEl = document.getElementById('death-goal');
    if (goalEl) {
      goalEl.textContent = data.victory
        ? ''
        : deathGoalText(data.time, data.kills, data.prevBest?.time ?? null, data.prevBest?.kills ?? null);
      goalEl.classList.toggle('on', !data.victory);
    }
    // 本局 vs 最佳（存活/击杀/等级逐项差多少）
    const setVs = (id: string, text: string) => {
      const n = document.getElementById(id);
      if (n) n.textContent = text;
    };
    setVs('d-time-best', vsBestText('time', data.time, data.prevBest?.time ?? null));
    setVs('d-kills-best', vsBestText('kills', data.kills, data.prevBest?.kills ?? null));
    setVs('d-level-best', vsBestText('level', data.level, data.prevBest?.level ?? null));

    const buildHtml = [
      ...data.weapons.map(
        (w) => `<span class="build-chip weapon${w.evolved ? ' evolved' : ''}" style="--slot:${weaponById(w.id)?.color ?? '#cfd6e4'}">${weaponLabel(w)}</span>`,
      ),
      ...data.passives.map(
        (p) => `<span class="build-chip" style="--slot:${passiveById(p.id)?.color ?? '#cfd6e4'}">${passiveLabel(p)}</span>`,
      ),
    ].join('');
    el('build-list').innerHTML = `<span class="build-chip identity">${buildIdentity(data.weapons, data.passives)}</span>` + (buildHtml || `<span class="build-chip">${t('noBuild')}</span>`);

    const b = data.breakdown;
    const rows: [string, number][] = [
      [breakdownLabel('kills'), b.kills],
      [breakdownLabel('survival'), b.survival],
      [breakdownLabel('elites'), b.elites],
      [breakdownLabel('boss'), b.boss],
      [breakdownLabel('skips'), b.skips],
      [breakdownLabel('bonus'), b.bonus],
    ];
    el('stardust-detail').innerHTML =
      rows
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `<div class="sd-row"><span>${k}</span><span>+${v}</span></div>`)
        .join('') +
      `<div class="sd-row total"><span>${t('runStardust')}</span><span>✦ ${b.total}</span></div>
       <div class="sd-row"><span>${t('balance')}</span><span>✦ ${data.balance}</span></div>`;

    el('death-best').textContent = ''; // 目标行+逐项对比已覆盖，旧一行差额退役防重复

    // 新解锁逐条弹出
    const unlockEl = el('new-unlocks');
    unlockEl.innerHTML = '';
    const pops = [
      ...data.newUnlocks.map((u) => `🔓 ${t('newUnlock')} ${quote(u.reward)} — ${unlockChange(u.id, UNLOCKS.find((x) => x.id === u.id)?.change ?? '')}${unlockHook(u.id) ? ` · ${t('newUnlockTry')}：${unlockHook(u.id)}` : ''}`),
      ...data.newAchievements.map((a) => `🏆 ${t('achievement')} ${quote(a.name)} +${a.reward} ${t('stardust')}`),
    ];
    pops.forEach((text, i) => {
      const timer = window.setTimeout(() => {
        const div = document.createElement('div');
        div.className = 'unlock-pop';
        div.textContent = text;
        unlockEl.appendChild(div);
      }, 350 + i * 450);
      this.unlockPopTimers.push(timer);
    });

    const doubleBtn = el<HTMLButtonElement>('double-btn');
    doubleBtn.style.display = data.doubleAvailable && !data.doubleUsed ? '' : 'none';
    doubleBtn.textContent = t(adsAvailable() ? 'doubleAd' : 'doubleShare');
    doubleBtn.disabled = false;

    this.deathOverlay.classList.add('on');
    if (data.victory) this.spawnConfetti(panel);
  }
  hideDeath(): void {
    this.deathOverlay.classList.remove('on');
  }

  private spawnConfetti(panel: HTMLElement): void {
    const colors = ['#6ee7ff', '#ffd75d', '#7dffb2', '#ff5d8f', '#b45dff'];
    for (let i = 0; i < 60; i++) {
      const c = document.createElement('div');
      c.className = 'confetti';
      c.style.left = `${Math.random() * 100}%`;
      c.style.background = colors[i % colors.length];
      c.style.animationDuration = `${1.6 + Math.random() * 1.8}s`;
      c.style.animationDelay = `${Math.random() * 0.6}s`;
      panel.appendChild(c);
      window.setTimeout(() => c.remove(), 4200);
    }
  }

  showPause(): void {
    this.pauseOverlay.classList.add('on');
  }
  hidePause(): void {
    this.pauseOverlay.classList.remove('on');
  }
}
