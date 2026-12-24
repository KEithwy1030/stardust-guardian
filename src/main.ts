// 入口：建 Phaser Game、挂 DOM UI、接线（唯一组装点）。
// V2：角色/难度/商店/图鉴/解锁链/成就/埋点/广告复活与双倍星尘全接线。
import Phaser from 'phaser';
import { BootScene } from './scenes/BootScene';
import { GameScene } from './scenes/GameScene';
import type { Session } from './session';
import { createSim } from './sim/sim';
import type { Sim, SimEvent } from './sim/types';
import { adsAvailable, shareResultCard, showRewardedAd } from './ui/ads';
import { AudioEngine } from './ui/audio';
import {
  ACHIEVEMENTS,
  UNLOCKS,
  characterById,
  difficultyById,
  weaponById,
} from './ui/catalog';
import {
  readEventEx,
  readStateEx,
  weaponLabel,
  passiveLabel,
  type ChoiceView,
} from './ui/contract';
import { Hud } from './ui/hud';
import {
  achievementName, characterName, choiceResolvedText, detectLang, difficultyName,
  getLang, quote, randomEventText, setLang, storyText, t, unlockCond, unlockReward,
  weaponEvoName, weaponName,
} from './ui/i18n';
import { Input } from './ui/input';
import { Panels, type SettlementData } from './ui/panels';
import {
  buildMeta,
  buyNode,
  doubleFirstAvailable,
  formatTime,
  loadProfile,
  markDoubleFirstUsed,
  saveProfile,
  type BestRecord,
} from './ui/storage';
import { Telemetry, detectPlatform, detectSource } from './ui/telemetry';

const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
const fixedSeed =
  seedParam !== null && Number.isFinite(Number(seedParam)) ? Number(seedParam) : null;

const profile = loadProfile();
// 语言优先级：URL ?lang=zh|en（CrazyGames 英文默认、抖音中文版、老k试玩中文靠它指定）> 存档选择 > 浏览器语言
const langParam = params.get('lang');
if (langParam === 'zh' || langParam === 'en') {
  profile.lang = langParam;
  saveProfile(profile);
}
setLang(detectLang(profile.lang));
const audio = new AudioEngine();
audio.muted = profile.muted;
const hud = new Hud();
const telemetry = new Telemetry(profile.deviceId);

telemetry.track('session_start', {
  platform: detectPlatform(),
  source: detectSource(),
  runs: profile.runs,
});
const dayDiff = Math.floor(
  (Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(profile.firstDate)) / 86400000,
);
if (dayDiff >= 1) telemetry.track('d1_return', { dayDiff, firstDate: profile.firstDate });

let session: Session;
let recordBrokenThisRun = false;
let settledThisRun = false;
let adReviveUsed = false;
let reviveOfferPending = false;
let doubleUsed = false;
let levelupShowTimer = 0;
let bossReachedAt = 0;
let eliteSpawnAt = new Map<number, number>();
let lastSettlement: SettlementData | null = null;
// 结算入账对账（QA 复打 P0-1）：死亡瞬间先入账，复活弹窗不再挡钱；
// 复活后继续打，最终结算只补增量，防重复入账。
interface Credited {
  stardust: number;
  unlocks: Set<number>;
  achievements: Set<string>;
  kills: number; gems: number; chests: number; elites: number;
  evolutions: number; lowHpKills: number;
  winCounted: boolean;
  doubleFirst: boolean | null; // null=未定（局中放弃不消耗每日双倍）
  prevBest: BestRecord | null;
  prevBestTaken: boolean;
}
let credited: Credited | null = null;
function freshCredited(): Credited {
  return {
    stardust: 0, unlocks: new Set(), achievements: new Set(),
    kills: 0, gems: 0, chests: 0, elites: 0, evolutions: 0, lowHpKills: 0,
    winCounted: false, doubleFirst: null, prevBest: null, prevBestTaken: false,
  };
}

const panels = new Panels({
  onStart: () => {
    audio.unlock();
    audio.click();
    startRun();
  },
  onChoose: (choice) => choose(choice),
  onReroll: () => {
    const sim = session.sim;
    if (!sim) return;
    audio.click();
    dispatchEvents(sim.reroll());
    refreshChoicePanel('levelup');
  },
  onBanish: (choice) => {
    const sim = session.sim;
    if (!sim) return;
    audio.click();
    dispatchEvents(sim.banish(choice.index));
    refreshChoicePanel('levelup');
  },
  onSkip: () => {
    const sim = session.sim;
    if (!sim) return;
    audio.confirm();
    telemetry.track('level_choice', { level: readStateEx(sim.state).level, skipped: true });
    dispatchEvents(sim.skip());
    afterChoice();
  },
  onBuy: (nodeId) => {
    audio.unlock();
    if (buyNode(profile, nodeId)) {
      audio.buy();
      telemetry.track('shop_buy', {
        node: nodeId,
        level: profile.shop[nodeId] ?? 0,
        balance: profile.stardust,
      });
      panels.showShop(profile);
      panels.showStart(profile);
      panels.showShop(profile);
    }
  },
  onSelectCharacter: (id) => {
    profile.characterId = id;
    session.characterSprite = characterById(id).sprite;
    saveProfile(profile);
    audio.click();
    panels.showStart(profile);
    session.titleHandler?.();
  },
  onSelectDifficulty: (id) => {
    profile.difficultyId = id;
    saveProfile(profile);
    audio.click();
    panels.showStart(profile);
  },
  onSelectStartWeapon: (id) => {
    profile.startWeaponId = id;
    saveProfile(profile);
    audio.click();
  },
  onReviveAd: () => void reviveWithAd(),
  onReviveDecline: () => { reviveOfferPending = false; settleRun(false); },
  onDoubleStardust: () => void doubleStardust(),
  onShare: () => shareResult(),
  onRestart: () => {
    audio.unlock();
    audio.click();
    startRun();
  },
  onToTitle: () => {
    audio.click();
    toTitle();
  },
  onResume: () => togglePause(false),
  onChoiceOption: (optionId) => {
    const sim = session.sim;
    if (!sim || sim.state.phase !== 'choice') return;
    audio.confirm();
    telemetry.track('npc_choice', { option: optionId, time: Math.round(sim.state.time) });
    dispatchEvents(sim.applyChoice(optionId));
    panels.hideChoice();
    afterChoice();
  },
  onToggleLang: () => {
    const next = getLang() === 'zh' ? 'en' : 'zh';
    setLang(next);
    profile.lang = next;
    saveProfile(profile);
    audio.click();
    panels.applyStaticText();
    hud.setBest(profile.records[profile.difficultyId] ?? profile.best);
    if (session.sim) hud.update(session.sim.state);
    telemetry.track('lang_switch', { lang: next });
  },
});

const input = new Input({
  onConfirm: () => {
    if (!session.sim || panels.startVisible || panels.deathVisible) {
      if (panels.sheetVisible) return;
      audio.click();
      startRun();
    } else if (session.paused) {
      togglePause(false);
    }
  },
  onDash: () => {
    const sim = session.sim;
    if (sim && readStateEx(sim.state).phase === 'playing' && !session.paused) {
      input.queueDash();
    } else if (!sim || panels.startVisible || panels.deathVisible) {
      if (panels.sheetVisible) return;
      audio.click();
      startRun();
    }
  },
  onChoose: (index) => {
    const sim = session.sim;
    if (!sim) return;
    if (sim.state.phase === 'choice') {
      const opt = sim.state.pendingEventChoice?.options[index];
      if (opt) {
        audio.confirm();
        dispatchEvents(sim.applyChoice(opt.id));
        panels.hideChoice();
        afterChoice();
      }
      return;
    }
    if (readStateEx(sim.state).phase !== 'levelup') return;
    const choice = readStateEx(sim.state).choices?.[index];
    if (choice) choose(choice);
  },
  onPause: () => togglePause(),
  onMute: () => toggleMute(),
  onAnyInteraction: () => audio.unlock(),
});

function refreshInputGate(): void {
  const sim = session.sim;
  const active = !!sim && readStateEx(sim.state).phase === 'playing' && !session.paused;
  // 禁用时保留仍按住的 pointer，选完卡/抉择自动恢复摇杆（手机失效修复）
  input.setJoystickEnabled(active);
}

function startRun(): void {
  input.clearDash(); // 防死亡屏空格重开误冲
  creditRun(false, false); // 上一局未结算先入账，绝不丢钱
  credited = freshCredited();
  session.runId++;
  const meta = buildMeta(profile);
  profile.runs += 1;
  saveProfile(profile);
  session.characterSprite = characterById(profile.characterId).sprite;
  session.sim = createSim(fixedSeed ?? Date.now(), meta as never) as Sim;
  session.paused = false;
  recordBrokenThisRun = false;
  settledThisRun = false;
  adReviveUsed = false;
  reviveOfferPending = false;
  doubleUsed = false;
  bossReachedAt = 0;
  eliteSpawnAt = new Map();
  lastSettlement = null;
  window.clearTimeout(levelupShowTimer);
  panels.hideStart();
  panels.hideLevelUp();
  panels.hideChoice();
  panels.hideDeath();
  panels.hidePause();
  panels.hideReviveOffer();
  hud.reset();
  hud.setBest(profile.records[profile.difficultyId] ?? profile.best);
  hud.show();
  hud.update(session.sim.state);
  session.runStartHandler?.();
  refreshInputGate();
  telemetry.track('run_start', {
    character: profile.characterId,
    difficulty: profile.difficultyId,
    startWeapon: meta.startWeaponId,
    shopLevels: Object.values(profile.shop).reduce((a, b) => a + b, 0),
    runNumber: profile.runs,
  });
  // 开局免费三选一 / 开局宝箱
  const ex = readStateEx(session.sim.state);
  if (ex.phase === 'levelup' && ex.choices) {
    levelupShowTimer = window.setTimeout(() => refreshChoicePanel(ex.choicesContext || 'free'), 400);
  }
  if (import.meta.env.DEV || params.get('debug') === '1') {
    const w = window as unknown as { __sim?: unknown; __dispatch?: unknown };
    w.__sim = session.sim;
    w.__dispatch = dispatchEvents;
  }
}

function toTitle(): void {
  creditRun(false, false);
  credited = null;
  session.runId++;
  session.sim = null;
  session.paused = false;
  window.clearTimeout(levelupShowTimer);
  panels.hideDeath();
  panels.hideLevelUp();
  panels.hidePause();
  panels.hideReviveOffer();
  hud.hide();
  hud.reset();
  session.characterSprite = characterById(profile.characterId).sprite;
  panels.showStart(profile);
  session.titleHandler?.();
  refreshInputGate();
}

function refreshChoicePanel(context: string): void {
  const sim = session.sim;
  if (!sim) return;
  const ex = readStateEx(sim.state);
  if (ex.phase !== 'levelup' || !ex.choices) {
    panels.hideLevelUp();
    return;
  }
  const head = t(context === 'chest' ? 'chestReward' : context === 'free' ? 'openingPick' : 'levelUp');
  panels.showLevelUp(ex.choices, ex.rerollsLeft, ex.banishesLeft, head, { weapons: ex.weapons, passives: ex.passives });
  refreshInputGate();
}

function afterChoice(): void {
  const sim = session.sim;
  if (!sim) return;
  const ex = readStateEx(sim.state);
  if (ex.phase === 'levelup' && ex.choices) {
    // 积压等级逐个弹
    levelupShowTimer = window.setTimeout(() => refreshChoicePanel(ex.choicesContext || 'levelup'), 260);
  } else {
    panels.hideLevelUp();
  }
  refreshInputGate();
}

function choose(choice: ChoiceView): void {
  const sim = session.sim;
  if (!sim || readStateEx(sim.state).phase !== 'levelup') return;
  window.clearTimeout(levelupShowTimer);
  const exBefore = readStateEx(sim.state);
  telemetry.track('level_choice', {
    level: exBefore.level,
    options: exBefore.choices?.map((c) => c.id) ?? [],
    chosen: choice.id,
    kind: choice.kind,
  });
  audio.confirm();
  dispatchEvents(sim.chooseOption(choice.index));
  afterChoice();
}

function togglePause(force?: boolean): void {
  const sim = session.sim;
  if (!sim || readStateEx(sim.state).phase !== 'playing') return;
  const target = force ?? !session.paused;
  if (target === session.paused) return;
  session.paused = target;
  if (target) panels.showPause();
  else panels.hidePause();
  refreshInputGate();
}

function dispatchEvents(events: SimEvent[]): void {
  const sim = session.sim;
  if (sim) audio.setCombo(readStateEx(sim.state).combo);
  session.fxHandler?.(events);
  audio.playEvents(events);
  for (const ev of events) {
    const ex = readEventEx(ev);
    switch (ex.type) {
      case 'levelup': {
        window.clearTimeout(levelupShowTimer);
        // 先播 450ms 爆发再出三选一卡
        levelupShowTimer = window.setTimeout(() => refreshChoicePanel('levelup'), 450);
        refreshInputGate();
        break;
      }
      case 'chestOpen': {
        const reward = String((ex.raw as { reward?: string }).reward ?? 'rare');
        telemetry.track('chest_open', {
          time: sim ? readStateEx(sim.state).time : 0,
          reward,
          weapon: ex.label,
        });
        window.clearTimeout(levelupShowTimer);
        // 宝箱三段演出约 620ms 后奖励卡升起
        levelupShowTimer = window.setTimeout(() => refreshChoicePanel('chest'), 680);
        refreshInputGate();
        break;
      }
      case 'story': {
        const raw = ex.raw as { id?: string; title?: string; text?: string };
        const loc = storyText(String(raw.id ?? ''), String(raw.title ?? ''), String(raw.text ?? ''));
        hud.showStory(loc.title, loc.text, 'story');
        telemetry.track('story', { id: raw.id ?? '' });
        break;
      }
      case 'eventWarning': {
        const raw = ex.raw as { id?: string; title?: string; text?: string };
        const loc = randomEventText(String(raw.id ?? ''), String(raw.title ?? ''), String(raw.text ?? ''), true);
        hud.showStory(loc.title, loc.text, 'warning');
        break;
      }
      case 'randomEvent': {
        const raw = ex.raw as { id?: string; title?: string; text?: string };
        const loc = randomEventText(String(raw.id ?? ''), String(raw.title ?? ''), String(raw.text ?? ''), false);
        hud.showStory(loc.title, loc.text, 'event');
        telemetry.track('random_event', { id: raw.id ?? '', time: sim ? Math.round(sim.state.time) : 0 });
        break;
      }
      case 'choice': {
        if (sim?.state.pendingEventChoice) panels.showChoice(sim.state.pendingEventChoice);
        refreshInputGate();
        break;
      }
      case 'choiceResolved': {
        const raw = ex.raw as { optionId?: string; text?: string; auto?: boolean };
        panels.hideChoice();
        hud.showToast(choiceResolvedText(String(raw.optionId ?? ''), String(raw.text ?? '')));
        refreshInputGate();
        break;
      }
      case 'eventPickup':
        hud.showToast(t('fountainPicked'));
        break;
      case 'evolution': {
        const def = weaponById(ex.label);
        hud.showBigText(weaponEvoName(ex.label, def?.evoName ?? t('evoFallback')), 'evolution');
        hud.showBanner(t('evoBanner'), 'elite');
        break;
      }
      case 'tideWarning':
        hud.showBanner(t('tideWarning'), 'tide');
        break;
      case 'ringWarning':
        hud.showBanner(t('ringWarning'), 'tide');
        break;
      case 'eliteWarning':
        hud.showBanner(t('eliteWarning'), 'elite');
        break;
      case 'eliteSpawn': {
        eliteSpawnAt.set(Number((ex.raw as { enemyId?: number }).enemyId ?? -1),
          sim ? readStateEx(sim.state).time : 0);
        hud.showBanner(t('eliteSpawn'), 'elite');
        break;
      }
      case 'eliteKill': {
        telemetry.track('elite_kill', {
          time: sim ? readStateEx(sim.state).time : 0,
          kind: ex.kind,
          killTime: Number((ex.raw as { killTime?: number }).killTime ?? 0),
        });
        hud.showToast(t('eliteKillChest'));
        break;
      }
      case 'vacuumStart':
        hud.showBanner(t('vacuum'), 'revive');
        break;
      case 'comboMilestone':
        hud.showBigText(`${ex.amount} ${t('comboKill')}`);
        break;
      case 'comboShockwave':
        hud.showBigText(`${ex.amount} ${t('comboWave')}`);
        break;
      case 'bossWarning':
        hud.showBanner(t('bossWarning'), 'boss');
        break;
      case 'bossSpawn': {
        bossReachedAt = sim ? readStateEx(sim.state).time : 480;
        telemetry.track('boss_reach', { time: bossReachedAt });
        audio.setBossMode(true); // playEvents 的 bossSpawn 同步触发，显式接线兜底
        hud.showBigText(t('bossName'), 'boss');
        break;
      }
      case 'bossPhase':
        hud.showBanner(
          t(Number((ex.raw as { phase?: number }).phase ?? 2) >= 3 ? 'bossEnrage' : 'bossCollapse'),
          'boss',
        );
        break;
      case 'bossKill':
        audio.setBossMode(false);
        telemetry.track('boss_kill', {
          killTime: Number((ex.raw as { killTime?: number }).killTime ?? 0),
          hpLeft: sim?.state.player.hp ?? 0,
        });
        break;
      case 'achievement': {
        const raw = ex.raw as { achievementId?: string; title?: string; reward?: number };
        const title = achievementName(String(raw.achievementId ?? ''), String(raw.title ?? ''));
        hud.showAchievement(title, Number(raw.reward ?? 0));
        break;
      }
      case 'unlockProgress': {
        const id = Number((ex.raw as { unlockId?: number }).unlockId ?? 0);
        const def = UNLOCKS.find((u) => u.id === id);
        if (def) hud.showToast(`${t('unlockToast')} ${quote(unlockReward(def.id, def.reward))}`);
        break;
      }
      case 'revive':
        hud.showBanner(t('reviveBanner'), 'revive');
        break;
      case 'adReviveOffer': {
        creditRun(false, true); // 死亡即入账，弹窗只决定复不复活
        if (!adReviveUsed) {
          reviveOfferPending = true;
          telemetry.track('ad_offer', { type: 'revive', env: adsAvailable() ? 'ad' : 'share' });
          const runId = session.runId;
          window.setTimeout(() => {
            if (session.runId !== runId || settledThisRun) return;
            panels.showReviveOffer(() => { reviveOfferPending = false; settleRun(false); });
          }, 1100);
        } else {
          settleRun(false);
        }
        break;
      }
      case 'death': {
        audio.setBossMode(false); // death sting 由 playEvents 触发
        creditRun(false, true);
        // adReviveOffer 可能同批或随后到达；给它 1.2 秒窗口再结算
        const runId = session.runId;
        window.setTimeout(() => {
          if (session.runId !== runId || settledThisRun) return;
          // 复活弹窗待决时不结算，等玩家选择/倒计时结束
          if (!reviveOfferPending && !panels.deathVisible) settleRun(false);
        }, 1400);
        break;
      }
      case 'victory': {
        audio.setBossMode(false); // victory sting 由 playEvents 触发
        creditRun(true, true);
        const runId = session.runId;
        window.setTimeout(() => {
          if (session.runId !== runId || settledThisRun) return;
          settleRun(true);
        }, 1900);
        break;
      }
      default:
        break;
    }
  }
  // 局内破纪录瞬间提示
  const best = profile.records[profile.difficultyId] ?? profile.best;
  if (
    sim && best && !recordBrokenThisRun &&
    readStateEx(sim.state).phase === 'playing' &&
    sim.state.time > best.time
  ) {
    recordBrokenThisRun = true;
    hud.showBanner(t('recordBanner'), 'record');
    audio.record();
  }
}

async function reviveWithAd(): Promise<void> {
  const sim = session.sim;
  if (!sim || adReviveUsed) return;
  panels.hideReviveOffer();
  let ok = false;
  if (adsAvailable()) {
    ok = await showRewardedAd('revive');
  } else {
    // 无广告环境：分享战绩图后复活（§7.2 兜底）
    shareResult();
    ok = true;
  }
  telemetry.track('ad_complete', { type: 'revive', completed: ok });
  if (!ok) {
    settleRun(false);
    return;
  }
  adReviveUsed = true;
  reviveOfferPending = false;
  settledThisRun = false;
  dispatchEvents(sim.adRevive());
  hud.showBanner(t('reviveWave'), 'revive');
  refreshInputGate();
}

/** 入账（可重复调用，增量对账）：星尘/解锁/成就/纪录/计数写入 profile 并落盘。
 *  final=true 表示本局已终局（死亡/胜利），允许消耗每日双倍。 */
function creditRun(victory: boolean, final: boolean): void {
  const sim = session?.sim;
  if (!sim || !credited) return;
  const ex = readStateEx(sim.state);
  if (!credited.prevBestTaken) {
    credited.prevBestTaken = true;
    credited.prevBest = profile.records[profile.difficultyId]
      ? { ...profile.records[profile.difficultyId] }
      : null;
  }
  const prevBest = credited.prevBest;
  if (!prevBest || ex.time > prevBest.time || (victory && !prevBest.victory)) {
    const cur = profile.records[profile.difficultyId];
    if (!cur || ex.time >= cur.time) {
      profile.records[profile.difficultyId] = {
        time: ex.time, kills: ex.kills, level: ex.level, victory,
      };
    }
  }
  if (!profile.best || ex.time > profile.best.time) {
    profile.best = { time: ex.time, kills: ex.kills, level: ex.level, victory };
  }

  // 星尘：目标总额（含每日首局双倍）与已入账做增量
  if (credited.doubleFirst === null && final) {
    credited.doubleFirst = doubleFirstAvailable(profile) && ex.stardust.total > 0;
    if (credited.doubleFirst) markDoubleFirstUsed(profile);
  }
  const target = ex.stardust.total * (credited.doubleFirst ? 2 : 1);
  if (target > credited.stardust) {
    profile.stardust += target - credited.stardust;
    credited.stardust = target;
  }

  for (const id of ex.newUnlocks) {
    if (credited.unlocks.has(id) || profile.unlocks.includes(id)) continue;
    credited.unlocks.add(id);
    profile.unlocks.push(id);
    telemetry.track('unlock', { unlockId: id, runs: profile.runs });
  }
  for (const id of ex.newAchievements) {
    if (credited.achievements.has(id) || profile.achievements.includes(id)) continue;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    credited.achievements.add(id);
    profile.achievements.push(id);
    if (def) profile.stardust += def.reward;
  }

  const c = profile.counters;
  c.totalKills += Math.max(0, ex.kills - credited.kills);
  credited.kills = Math.max(credited.kills, ex.kills);
  c.totalGems += Math.max(0, ex.runStats.gemsPicked - credited.gems);
  credited.gems = Math.max(credited.gems, ex.runStats.gemsPicked);
  c.totalChests += Math.max(0, ex.runStats.chestsOpened - credited.chests);
  credited.chests = Math.max(credited.chests, ex.runStats.chestsOpened);
  c.totalElites += Math.max(0, ex.runStats.elitesKilled - credited.elites);
  credited.elites = Math.max(credited.elites, ex.runStats.elitesKilled);
  c.totalEvolutions += Math.max(0, ex.runStats.evolutions - credited.evolutions);
  credited.evolutions = Math.max(credited.evolutions, ex.runStats.evolutions);
  c.lowHpKills += Math.max(0, ex.runStats.lowHpKills - credited.lowHpKills);
  credited.lowHpKills = Math.max(credited.lowHpKills, ex.runStats.lowHpKills);
  for (const w of ex.weapons) {
    if (!profile.codexWeapons.includes(w.id)) profile.codexWeapons.push(w.id);
    if (w.evolved && !c.evolvedWeapons.includes(w.id)) c.evolvedWeapons.push(w.id);
  }
  if (victory && !credited.winCounted) {
    credited.winCounted = true;
    c.totalWins += 1;
    c.winsByCharacter[profile.characterId] =
      (c.winsByCharacter[profile.characterId] ?? 0) + 1;
  }
  saveProfile(profile);
}

/** 差多少解锁下一件：可量化条件给差额，其余给条件原文。 */
function nextUnlockGapText(ex: ReturnType<typeof readStateEx>): string {
  const next = UNLOCKS.find((u) => !profile.unlocks.includes(u.id));
  if (!next) return t('allUnlocked');
  const zh = getLang() === 'zh';
  const c = profile.counters;
  const bestTime = Math.max(profile.best?.time ?? 0, ex.time);
  const gap = (need: number, have: number, unitZh: string, unitEn: string): string | null =>
    have >= need ? null : zh ? `还差 ${need - have} ${unitZh}` : `${need - have} ${unitEn} to go`;
  const timeGap = (needSec: number): string | null =>
    bestTime >= needSec ? null
      : zh ? `还差存活 ${Math.ceil(needSec - bestTime)} 秒（单局）`
        : `Survive ${Math.ceil(needSec - bestTime)}s longer in one run`;
  let g: string | null = null;
  switch (next.id) {
    case 1: g = gap(150, c.totalKills, '累计击杀', 'total kills'); break;
    case 2: g = gap(8, Math.max(profile.best?.level ?? 0, ex.level), '单局等级', 'levels in one run'); break;
    case 3: g = gap(1, c.totalChests, '宝箱', 'chests'); break;
    case 4: g = timeGap(120); break;
    case 5: g = gap(600, c.totalGems, '累计宝石', 'total gems'); break;
    case 6: g = gap(80, ex.runStats.maxCombo, '连杀（单局）', 'combo in one run'); break;
    case 7: g = gap(3, c.totalElites, '累计精英', 'total elites'); break;
    case 8: g = timeGap(180); break;
    case 9: g = gap(900, ex.kills, '击杀（单局）', 'kills in one run'); break;
    case 10: g = gap(1, c.totalEvolutions, '次进化', 'evolutions'); break;
    case 11: g = gap(5, c.totalChests, '累计宝箱', 'total chests'); break;
    case 12: g = gap(18, Math.max(profile.best?.level ?? 0, ex.level), '单局等级', 'levels in one run'); break;
    case 13: g = gap(10, c.totalElites, '累计精英', 'total elites'); break;
    case 14: g = timeGap(300); break;
    case 16: g = gap(8000, c.totalKills, '累计击杀', 'total kills'); break;
    case 17: g = gap(1500, ex.runStats.gemsPicked, '宝石（单局）', 'gems in one run'); break;
    case 19: g = gap(300, ex.runStats.maxCombo, '连杀（单局）', 'combo in one run'); break;
    case 20: g = gap(6, c.totalEvolutions, '累计进化', 'total evolutions'); break;
    case 22: g = gap(3, c.totalWins, '累计通关', 'total clears'); break;
    case 23: g = gap(4000, ex.kills, '击杀（单局）', 'kills in one run'); break;
    case 24: g = gap(200, c.lowHpKills, '残血击杀', 'low-HP kills'); break;
    case 26: g = gap(25, c.totalChests, '累计宝箱', 'total chests'); break;
    case 29: g = gap(50000, c.totalKills, '累计击杀', 'total kills'); break;
    default: g = null;
  }
  const head = `${t('nextUnlock')} #${next.id} ${quote(unlockReward(next.id, next.reward))}`;
  return g ? `${head} — ${g}` : `${head} — ${unlockCond(next.id, next.condition)}`;
}

function settleRun(victory: boolean): void {
  const sim = session.sim;
  if (!sim || settledThisRun) return;
  settledThisRun = true;
  panels.hideReviveOffer();
  creditRun(victory, true);
  const ex = readStateEx(sim.state);
  const prevBest = credited?.prevBest ?? null;
  const isRecord = victory || !prevBest || ex.time > prevBest.time;
  const earned = credited?.stardust ?? ex.stardust.total;
  const doubledByFirst = credited?.doubleFirst === true;

  telemetry.track('run_end', {
    victory,
    survivalSec: Math.round(ex.time),
    kills: ex.kills,
    level: ex.level,
    build: ex.weapons.map((w) => `${w.id}:${w.level}${w.evolved ? '★' : ''}`),
    passives: ex.passives.map((p) => `${p.id}:${p.level}`),
    deathCause: ex.runStats.deathCause,
    stardust: earned,
    character: profile.characterId,
    difficulty: profile.difficultyId,
  });

  hud.setBest(profile.records[profile.difficultyId] ?? profile.best);
  refreshInputGate();

  lastSettlement = {
    victory,
    time: ex.time,
    kills: ex.kills,
    level: ex.level,
    weapons: ex.weapons,
    passives: ex.passives,
    breakdown: { ...ex.stardust, total: earned },
    balance: profile.stardust,
    newUnlocks: ex.newUnlocks.map((id) => ({
      id,
      reward: unlockReward(id, UNLOCKS.find((u) => u.id === id)?.reward ?? `#${id}`),
    })),
    newAchievements: ex.newAchievements
      .map((id) => ACHIEVEMENTS.find((a) => a.id === id))
      .filter((a): a is NonNullable<typeof a> => !!a)
      .map((a) => ({ name: achievementName(a.id, a.name), reward: a.reward })),
    deathCause: ex.runStats.deathCause,
    nextUnlockText: nextUnlockGapText(ex),
    maxCombo: ex.runStats.maxCombo,
    gemsPicked: ex.runStats.gemsPicked,
    isRecord,
    prevBest,
    doubleAvailable: earned > 0 && !doubledByFirst,
    doubleUsed: false,
  };
  panels.showSettlement(lastSettlement);
  audio.panelPop();
  if (isRecord || victory) audio.record();
}

async function doubleStardust(): Promise<void> {
  if (!lastSettlement || doubleUsed) return;
  let ok = false;
  if (adsAvailable()) {
    telemetry.track('ad_offer', { type: 'double', env: 'ad' });
    ok = await showRewardedAd('double');
  } else {
    shareResult();
    ok = true;
  }
  telemetry.track('ad_complete', { type: 'double', completed: ok });
  if (!ok) return;
  doubleUsed = true;
  const extra = lastSettlement.breakdown.total;
  profile.stardust += extra;
  if (credited) credited.stardust += extra;
  saveProfile(profile);
  lastSettlement = {
    ...lastSettlement,
    breakdown: { ...lastSettlement.breakdown, total: extra * 2 },
    balance: profile.stardust,
    doubleUsed: true,
  };
  panels.showSettlement(lastSettlement);
  audio.buy();
  hud.showToast(`${t('doubleToast')} +${extra}`);
}

function shareResult(): void {
  const data = lastSettlement;
  const ex = session.sim ? readStateEx(session.sim.state) : null;
  const buildText = data
    ? [...data.weapons.map(weaponLabel), ...data.passives.map(passiveLabel)].join(' / ')
    : ex
      ? ex.weapons.map(weaponLabel).join(' / ')
      : '';
  const text = shareResultCard({
    victory: data?.victory ?? false,
    timeText: formatTime(data?.time ?? ex?.time ?? 0),
    kills: data?.kills ?? ex?.kills ?? 0,
    level: data?.level ?? ex?.level ?? 1,
    buildText: buildText || weaponName('cannon'),
    difficultyName: difficultyName(profile.difficultyId),
    characterName: characterName(profile.characterId),
  });
  void navigator.clipboard?.writeText(text).catch(() => undefined);
  hud.showToast(t('shareToast'));
}

session = {
  sim: null,
  paused: false,
  runId: 0,
  characterSprite: characterById(profile.characterId).sprite,
  fxQuality: profile.fxQuality,
  input,
  audio,
  hud,
  panels,
  fxHandler: null,
  runStartHandler: null,
  titleHandler: null,
  startRun,
  togglePause,
  dispatchEvents,
};

const muteBtn = document.getElementById('mute-btn') as HTMLButtonElement;
function syncMuteBtn(): void {
  muteBtn.textContent = audio.muted ? '🔇' : '🔊';
}
function toggleMute(): void {
  audio.unlock();
  audio.toggleMute();
  profile.muted = audio.muted;
  saveProfile(profile);
  syncMuteBtn();
}
muteBtn.addEventListener('click', toggleMute);
syncMuteBtn();

document.addEventListener('visibilitychange', () => {
  if (document.hidden) togglePause(true);
});

panels.applyStaticText();
panels.showStart(profile);
hud.setBest(profile.records[profile.difficultyId] ?? profile.best);

// 音频强度喂入：每秒按屏上敌数（玩家 620px 内）+ 波次时间算 0..1
window.setInterval(() => {
  const sim = session.sim;
  if (!sim || session.paused || sim.state.phase !== 'playing') return;
  const p = sim.state.player.pos;
  let onScreen = 0;
  for (const e of sim.state.enemies) {
    const dx = e.pos.x - p.x; const dy = e.pos.y - p.y;
    if (dx * dx + dy * dy <= 620 * 620) onScreen++;
  }
  const intensity = Math.max(0.08, Math.min(1,
    0.14 + onScreen / 95 + (sim.state.time / 480) * 0.34 + (sim.state.boss ? 0.3 : 0)));
  audio.setIntensity(intensity);
}, 1000);

const game = new Phaser.Game({
  type: params.get('renderer') === 'canvas' ? Phaser.CANVAS : Phaser.AUTO,
  parent: 'app',
  backgroundColor: '#070b1a',
  scale: {
    mode: Phaser.Scale.RESIZE,
    width: window.innerWidth,
    height: window.innerHeight,
  },
  render: { antialias: true, pixelArt: false },
  scene: [BootScene, GameScene],
});
game.registry.set('session', session);
