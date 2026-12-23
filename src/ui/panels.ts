// DOM 面板：标题（信息层/装饰层/操作层分离）/ 角色选择 / 难度选择 / 商店 /
// 图鉴 / 解锁链与成就 / 升级三选一 / 宝箱奖励 / 复活弹窗 / 结算 / 暂停。
import { adsAvailable } from './ads';
import {
  ACHIEVEMENTS,
  CHARACTERS,
  DIFFICULTIES,
  ENEMY_CODEX,
  PASSIVES,
  RARITY_COLOR,
  RARITY_NAME,
  SHOP_NODES,
  UNLOCKS,
  WEAPONS,
  characterById,
  difficultyById,
  passiveById,
  weaponById,
} from './catalog';
import {
  passiveLabel,
  weaponLabel,
  type ChoiceView,
  type PassiveView,
  type StardustBreakdown,
  type WeaponView,
} from './contract';
import {
  characterUnlocked,
  difficultyUnlocked,
  formatTime,
  hasUnlock,
  nextPrice,
  nodeVisible,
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
}

export class Panels {
  private startOverlay = el('start-overlay');
  private levelupOverlay = el('levelup-overlay');
  private deathOverlay = el('death-overlay');
  private pauseOverlay = el('pause-overlay');
  private reviveOverlay = el('revive-overlay');
  private sheetOverlay = el('sheet-overlay');
  private sheetTitle = el('sheet-title');
  private sheetBody = el('sheet-body');

  private profile: Profile | null = null;
  private banishMode = false;
  private reviveTimer = 0;
  private unlockPopTimers: number[] = [];

  constructor(private cb: PanelsCallbacks) {
    el('start-btn').addEventListener('click', () => cb.onStart());
    el('restart-btn').addEventListener('click', () => cb.onRestart());
    el('title-btn').addEventListener('click', () => cb.onToTitle());
    el('resume-btn').addEventListener('click', () => cb.onResume());
    el('sheet-close').addEventListener('click', () => this.hideSheet());
    el('revive-btn').addEventListener('click', () => {
      this.stopReviveCountdown();
      cb.onReviveAd();
    });
    el('revive-skip-btn').addEventListener('click', () => {
      this.stopReviveCountdown();
      cb.onReviveDecline();
    });
    el('double-btn').addEventListener('click', () => cb.onDoubleStardust());
    el('share-btn').addEventListener('click', () => cb.onShare());
    el('reroll-btn').addEventListener('click', () => cb.onReroll());
    el('banish-btn').addEventListener('click', () => {
      this.banishMode = !this.banishMode;
      el('banish-btn').classList.toggle('armed', this.banishMode);
      el('levelup-hint').textContent = this.banishMode
        ? '点一张卡把它放逐出本局选项池'
        : '';
    });
    el('skip-btn').addEventListener('click', () => cb.onSkip());
    // 标题屏入口按钮
    el('nav-character').addEventListener('click', () => this.profile && this.showCharacters(this.profile));
    el('nav-shop').addEventListener('click', () => this.profile && this.showShop(this.profile));
    el('nav-codex').addEventListener('click', () => this.profile && this.showCodex(this.profile));
    el('nav-unlocks').addEventListener('click', () => this.profile && this.showUnlocks(this.profile));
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
    el('start-balance').textContent = `✦ 星尘 ${profile.stardust}`;
    el('title-character').innerHTML =
      `<span style="color:${character.color}">${character.name}</span> · ${weaponById(character.startWeapon)?.name ?? ''}`;
    el('title-difficulty').innerHTML =
      `<span style="color:${difficulty.color}">${difficulty.name}难度</span> · 星尘 ×${difficulty.stardustMul}`;
    const rec = profile.records[profile.difficultyId] ?? profile.best;
    el('start-best').textContent = rec
      ? rec.victory
        ? `★ 已通关 ${difficulty.name} · 最佳 ${formatTime(rec.time)} · 击杀 ${rec.kills}`
        : `最佳纪录 ${formatTime(rec.time)} · 击杀 ${rec.kills} · Lv.${rec.level}`
      : '撑到 8:00，击杀星蚀巨像';
    // 下一条解锁进度提示
    const next = UNLOCKS.find((u) => !hasUnlock(profile, u.id));
    el('next-unlock').textContent = next
      ? `下一解锁 #${next.id}「${next.reward}」— ${next.condition}`
      : '解锁链全部完成 ★';
    el('unlock-count').textContent = `解锁 ${profile.unlocks.length}/30`;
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
          <span class="char-fallback">${unlocked ? c.name.slice(0, 1) : '?'}</span>
        </div>
        <div class="char-name">${unlocked ? c.name : '？？？'}</div>
        <div class="char-en">${c.en}</div>
        ${unlocked
          ? `<div class="char-rule">${c.rule}</div>
             <div class="char-stats">${c.stats} · 起始：${weaponById(c.startWeapon)?.name ?? ''}</div>
             <div class="char-rec">${wins > 0 ? `★ 通关 ${wins} 次` : rec ? `最佳 ${formatTime(rec.time)}` : '尚未出战'}</div>`
          : `<div class="char-lock">🔒 ${c.unlockText}</div>`}
        ${selected ? '<div class="char-selected">出战中</div>' : ''}
      </button>`;
    }).join('');

    const diffs = DIFFICULTIES.map((d) => {
      const unlocked = difficultyUnlocked(profile, d.id);
      const selected = profile.difficultyId === d.id;
      const preview = d.id === 'surge' && !unlocked && hasUnlock(profile, 8);
      return `<button class="diff-btn${selected ? ' selected' : ''}${unlocked ? '' : ' locked'}"
        data-diff="${d.id}" ${unlocked ? '' : 'disabled'} style="--slot:${d.color}">
        <span class="diff-name">${d.name}${preview ? '（预告）' : ''}</span>
        <span class="diff-desc">${unlocked ? d.desc : `🔒 ${d.unlockText}`}</span>
      </button>`;
    }).join('');

    let startWeaponHtml = '';
    if (hasUnlock(profile, 12)) {
      const character = characterById(profile.characterId);
      const current = profile.startWeaponId ?? character.startWeapon;
      startWeaponHtml = `<div class="sheet-section">起始武器自选</div><div class="start-weapon-row">${WEAPONS.filter(
        (w) => w.unlockId === null || hasUnlock(profile, w.unlockId),
      )
        .map(
          (w) => `<button class="start-weapon${current === w.id ? ' selected' : ''}" data-start-weapon="${w.id}" style="--slot:${w.color}">
            <img src="assets/${w.icon}.png" alt="" onerror="this.remove()"><span>${w.name}</span></button>`,
        )
        .join('')}</div>`;
    }

    this.showSheet(
      '选择守卫与难度',
      `<div class="char-grid">${cards}</div>
       <div class="sheet-section">难度</div>
       <div class="diff-row">${diffs}</div>
       ${startWeaponHtml}`,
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
        return `<div class="node locked">
          <div class="n-icon">?</div>
          <div class="n-title">？？？</div>
          <div class="n-desc">🔒 ${def.unlockText ?? ''}</div>
        </div>`;
      }
      const pips = Array.from({ length: def.max }, (_, i) =>
        `<span class="pip${i < lv ? ' on' : ''}"></span>`,
      ).join('');
      return `<button class="node${afford ? ' afford' : ''}" data-node="${def.id}" ${maxed || !afford ? 'disabled' : ''}>
        <div class="n-icon">${def.icon}</div>
        <div class="n-title">${def.name}</div>
        <div class="n-desc">${def.desc}</div>
        <div class="n-pips">${pips}</div>
        <div class="n-price${!maxed && !afford ? ' cant' : ''}">${maxed ? '已满级 ★' : `✦ ${price}`}</div>
      </button>`;
    }).join('');
    this.showSheet(
      `星尘商店 · 余额 ✦ ${profile.stardust}`,
      `<div class="shop-grid">${nodes}</div>
       <div class="sheet-note">只给数值的进商店；改变打法的走解锁链。</div>`,
    );
    this.sheetBody.querySelectorAll('[data-node]').forEach((b) =>
      b.addEventListener('click', () => this.cb.onBuy((b as HTMLElement).dataset.node!)),
    );
  }

  showCodex(profile: Profile): void {
    this.profile = profile;
    if (!hasUnlock(profile, 3) && profile.codexWeapons.length === 0) {
      this.showSheet(
        '图鉴',
        `<div class="sheet-note big">🔒 打开第 1 个宝箱后解锁图鉴。<br>进化配方藏在宝箱里。</div>`,
      );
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
          <div class="codex-name">？？？</div>
          <div class="codex-desc">尚未获得这把武器</div></div>`;
      }
      return `<div class="codex-card${evolved ? ' evolved' : ''}" style="--slot:${w.color}">
        <div class="codex-icon"><img src="assets/${w.icon}.png" alt="" onerror="this.remove()"><span>${w.name.slice(0, 1)}</span></div>
        <div class="codex-name">${w.name}${evolved ? ' ★' : ''}</div>
        <div class="codex-desc">${w.desc}</div>
        ${w.evoName
          ? evolved
            ? `<div class="codex-evo">进化形态「${w.evoName}」：${w.evoDesc}</div>`
            : `<div class="codex-clue">进化线索：「${w.clue}」${allClues && passive ? `<br>配方：${w.name} Lv.5 + ${passive.name} + 开宝箱` : ''}</div>`
          : '<div class="codex-clue">无进化形态，靠数值与数量堆叠。</div>'}
      </div>`;
    }).join('');

    const passivePages = PASSIVES.map((p) => {
      const unlocked = p.unlockId === null || hasUnlock(profile, p.unlockId);
      return `<div class="codex-card small${unlocked ? '' : ' locked'}" style="--slot:${p.color}">
        <div class="codex-icon"><img src="assets/${p.icon}.png" alt="" onerror="this.remove()"><span>${unlocked ? p.name.slice(0, 1) : '?'}</span></div>
        <div class="codex-name">${unlocked ? p.name : '？？？'}</div>
        <div class="codex-desc">${unlocked ? `${p.desc}（上限 ${p.max} 层）` : '尚未解锁'}</div>
      </div>`;
    }).join('');

    const weaknessUnlocked = hasUnlock(profile, 25);
    const enemyPages = ENEMY_CODEX.map(
      (e) => `<div class="codex-card small" style="--slot:${e.color}">
        <div class="codex-icon"><img src="assets/${e.sprite}.png" alt="" onerror="this.remove()" style="object-fit:cover;object-position:0% 50%"><span>${e.name.slice(0, 1)}</span></div>
        <div class="codex-name">${e.name}</div>
        <div class="codex-desc">${e.desc}</div>
        ${weaknessUnlocked ? `<div class="codex-clue">弱点：${e.weakness}</div>` : ''}
      </div>`,
    ).join('');

    this.showSheet(
      '图鉴',
      `<div class="sheet-section">武器与进化（${profile.counters.evolvedWeapons.length}/6 已进化）</div>
       <div class="codex-grid">${weaponPages}</div>
       <div class="sheet-section">被动</div>
       <div class="codex-grid">${passivePages}</div>
       <div class="sheet-section">敌人${weaknessUnlocked ? '与弱点' : ''}</div>
       <div class="codex-grid">${enemyPages}</div>`,
    );
  }

  showUnlocks(profile: Profile): void {
    this.profile = profile;
    const unlockRows = UNLOCKS.map((u) => {
      const done = hasUnlock(profile, u.id);
      return `<div class="unlock-row${done ? ' done' : ''}">
        <span class="unlock-id">#${u.id}</span>
        <span class="unlock-main">
          <span class="unlock-reward">${done ? '★' : '🔒'} ${u.reward}</span>
          <span class="unlock-cond">${u.condition} · ${u.change}</span>
        </span>
      </div>`;
    }).join('');
    const achRows = ACHIEVEMENTS.map((a) => {
      const done = profile.achievements.includes(a.id);
      return `<div class="unlock-row${done ? ' done' : ''}">
        <span class="unlock-id">🏆</span>
        <span class="unlock-main">
          <span class="unlock-reward">${a.name} <span class="ach-reward">+${a.reward} 星尘</span></span>
          <span class="unlock-cond">${a.condition}</span>
        </span>
      </div>`;
    }).join('');
    this.showSheet(
      `解锁链 ${profile.unlocks.length}/30 · 成就 ${profile.achievements.length}/20`,
      `<div class="sheet-section">解锁链（每条都改变下一局打法）</div>
       <div class="unlock-list">${unlockRows}</div>
       <div class="sheet-section">成就（只给星尘与展示）</div>
       <div class="unlock-list">${achRows}</div>`,
    );
  }

  // ---------- 升级三选一 ----------
  showLevelUp(choices: ChoiceView[], rerollsLeft: number, banishesLeft: number, headText = '✦ 升级 ✦'): void {
    this.banishMode = false;
    el('banish-btn').classList.remove('armed');
    el('levelup-hint').textContent = '';
    el('levelup-head').textContent = headText;
    const cardsEl = el('cards');
    cardsEl.innerHTML = choices
      .map((c) => {
        const rarityColor = RARITY_COLOR[c.rarity];
        return `<button class="card rarity-${c.rarity}" data-index="${c.index}" style="--rarity:${rarityColor};--slot:${c.color}">
          ${c.evoHint ? '<span class="evo-badge">进化线索</span>' : ''}
          <span class="c-rarity">${RARITY_NAME[c.rarity]}</span>
          <span class="c-icon"><img src="assets/${c.icon}.png" alt="" onerror="this.remove()"><span>${c.title.slice(0, 1)}</span></span>
          <span class="c-title">${c.title}</span>
          <span class="c-level">${c.levelText}</span>
          <span class="c-desc">${c.desc}</span>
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
    rerollBtn.textContent = `⚄ 重随（${rerollsLeft}）`;
    rerollBtn.disabled = rerollsLeft <= 0;
    const banishBtn = el<HTMLButtonElement>('banish-btn');
    banishBtn.textContent = `✕ 放逐（${banishesLeft}）`;
    banishBtn.disabled = banishesLeft <= 0;
    this.levelupOverlay.classList.add('on');
  }
  hideLevelUp(): void {
    this.levelupOverlay.classList.remove('on');
  }

  // ---------- 复活弹窗（激励视频，5 秒倒计时） ----------
  showReviveOffer(onTimeout: () => void): void {
    const hasAds = adsAvailable();
    el('revive-title').textContent = hasAds ? '看广告复活？' : '星尘未熄？';
    el('revive-desc').textContent = hasAds
      ? '回 60% 血 + 清屏冲击波，每局 1 次'
      : '回 60% 血 + 清屏冲击波（分享战绩后复活）';
    el('revive-btn').textContent = hasAds ? '▶ 看广告复活' : '分享战绩并复活';
    this.reviveOverlay.classList.add('on');
    let left = 5;
    const countEl = el('revive-count');
    countEl.textContent = String(left);
    this.stopReviveCountdown();
    this.reviveTimer = window.setInterval(() => {
      left -= 1;
      countEl.textContent = String(Math.max(0, left));
      if (left <= 0) {
        this.stopReviveCountdown();
        this.hideReviveOffer();
        onTimeout();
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
    this.unlockPopTimers.forEach((t) => window.clearTimeout(t));
    this.unlockPopTimers = [];
    const panel = el('death-panel');
    panel.classList.toggle('victory', data.victory);
    el('death-head').textContent = data.victory ? '星尘未熄' : '星尘熄灭';
    el('record-badge').classList.toggle('on', data.isRecord);
    el('d-time').textContent = formatTime(data.time);
    el('d-kills').textContent = String(data.kills);
    el('d-level').textContent = String(data.level);

    const buildHtml = [
      ...data.weapons.map(
        (w) => `<span class="build-chip weapon${w.evolved ? ' evolved' : ''}" style="--slot:${weaponById(w.id)?.color ?? '#cfd6e4'}">${weaponLabel(w)}</span>`,
      ),
      ...data.passives.map(
        (p) => `<span class="build-chip" style="--slot:${passiveById(p.id)?.color ?? '#cfd6e4'}">${passiveLabel(p)}</span>`,
      ),
    ].join('');
    el('build-list').innerHTML = buildHtml || '<span class="build-chip">无构筑</span>';

    const b = data.breakdown;
    const rows: [string, number][] = [
      ['击杀', b.kills],
      ['存活', b.survival],
      ['精英', b.elites],
      ['Boss', b.boss],
      ['跳过选择', b.skips],
      ['保底/首局加成', b.bonus],
    ];
    el('stardust-detail').innerHTML =
      rows
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `<div class="sd-row"><span>${k}</span><span>+${v}</span></div>`)
        .join('') +
      `<div class="sd-row total"><span>本局星尘</span><span>✦ ${b.total}</span></div>
       <div class="sd-row"><span>余额</span><span>✦ ${data.balance}</span></div>`;

    const diffText =
      !data.victory && data.prevBest && !data.isRecord
        ? `差 ${Math.ceil(data.prevBest.time - data.time)} 秒破纪录（最佳 ${formatTime(data.prevBest.time)}）`
        : data.isRecord
          ? '★ 新纪录！'
          : '';
    el('death-best').textContent = diffText;

    // 新解锁逐条弹出
    const unlockEl = el('new-unlocks');
    unlockEl.innerHTML = '';
    const pops = [
      ...data.newUnlocks.map((u) => `🔓 新解锁 #${u.id}「${u.reward}」`),
      ...data.newAchievements.map((a) => `🏆 成就「${a.name}」 +${a.reward} 星尘`),
    ];
    pops.forEach((text, i) => {
      const t = window.setTimeout(() => {
        const div = document.createElement('div');
        div.className = 'unlock-pop';
        div.textContent = text;
        unlockEl.appendChild(div);
      }, 350 + i * 450);
      this.unlockPopTimers.push(t);
    });

    const doubleBtn = el<HTMLButtonElement>('double-btn');
    doubleBtn.style.display = data.doubleAvailable && !data.doubleUsed ? '' : 'none';
    doubleBtn.textContent = adsAvailable() ? '▶ 看广告星尘 ×2' : '分享战绩图';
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
