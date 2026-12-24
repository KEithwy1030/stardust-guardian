// 构筑决策与解锁追赶的可感知层（路B）：设计存在但玩家看不见 = 没设计。
// 只读 profile/当前构筑算展示模型，不改任何数值与判定；判定仍归 sim/progress。
import { FAMILY, PASSIVE_FAMILY, familyLayers, familyTier, resonanceActive, type PassiveFamily } from '../sim/config';
import type { PassiveId } from '../sim/types';
import { UNLOCKS, WEAPONS, passiveById, weaponById } from './catalog';
import type { ChoiceView, PassiveView, WeaponView } from './contract';
import { getLang, passiveName, t, unlockChange, unlockCond, unlockReward, weaponEvoName, weaponName } from './i18n';
import { formatTime, hasUnlock, type Profile } from './storage';

const zh = (): boolean => getLang() === 'zh';

/** 吃数量武器（sim/config eatsCount 同口径：炮/刃/彗星/霰射）。 */
export const EATS_COUNT = new Set(['cannon', 'blades', 'comets', 'scatter']);

// ---------- 解锁追赶：全部未解锁里挑进度最高的一条，而不是按编号排队 ----------
export interface ChaseRun { time: number; kills: number; level: number; maxCombo: number; gemsPicked: number; }
export interface Chase {
  id: number; reward: string; change: string;
  have: number; need: number; frac: number; // 0..1
  haveText: string; needText: string; gapText: string; // 「还差 23 击杀」
  hot: boolean; // ≥80%：差一点
}

function progressOf(p: Profile, id: number, run?: ChaseRun): { have: number; need: number; unit: [string, string]; time?: boolean } | null {
  const c = p.counters;
  const bestTime = Math.max(p.best?.time ?? 0, run?.time ?? 0);
  const bestLevel = Math.max(p.best?.level ?? 0, run?.level ?? 0);
  const bestKills = Math.max(p.best?.kills ?? 0, run?.kills ?? 0);
  switch (id) {
    case 1: return { have: c.totalKills, need: 150, unit: ['累计击杀', 'total kills'] };
    case 2: return { have: bestLevel, need: 8, unit: ['单局等级', 'level in one run'] };
    case 3: return { have: c.totalChests, need: 1, unit: ['宝箱', 'chest'] };
    case 4: return { have: bestTime, need: 120, unit: ['单局存活', 'survival in one run'], time: true };
    case 5: return { have: c.totalGems, need: 600, unit: ['累计宝石', 'total gems'] };
    case 6: return run ? { have: run.maxCombo, need: 80, unit: ['单局连杀', 'combo in one run'] } : null;
    case 7: return { have: c.totalElites, need: 3, unit: ['累计精英', 'total elites'] };
    case 8: return { have: bestTime, need: 180, unit: ['单局存活', 'survival in one run'], time: true };
    case 9: return { have: bestKills, need: 900, unit: ['单局击杀', 'kills in one run'] };
    case 10: return { have: c.totalEvolutions, need: 1, unit: ['次进化', 'evolution'] };
    case 11: return { have: c.totalChests, need: 5, unit: ['累计宝箱', 'total chests'] };
    case 12: return { have: bestLevel, need: 18, unit: ['单局等级', 'level in one run'] };
    case 13: return { have: c.totalElites, need: 10, unit: ['累计精英', 'total elites'] };
    case 14: return { have: bestTime, need: 300, unit: ['单局存活', 'survival in one run'], time: true };
    case 15: return { have: c.evolvedWeapons.length, need: 3, unit: ['把武器进化过', 'weapons evolved'] };
    case 16: return { have: c.totalKills, need: 8000, unit: ['累计击杀', 'total kills'] };
    case 17: return run ? { have: run.gemsPicked, need: 1500, unit: ['单局宝石', 'gems in one run'] } : null;
    case 19: return run ? { have: run.maxCombo, need: 300, unit: ['单局连杀', 'combo in one run'] } : null;
    case 20: return { have: c.totalEvolutions, need: 6, unit: ['累计进化', 'total evolutions'] };
    case 22: return { have: c.totalWins, need: 3, unit: ['累计通关', 'total clears'] };
    case 23: return { have: bestKills, need: 4000, unit: ['单局击杀', 'kills in one run'] };
    case 24: return { have: c.lowHpKills, need: 200, unit: ['残血击杀', 'low-HP kills'] };
    case 26: return { have: c.totalChests, need: 25, unit: ['累计宝箱', 'total chests'] };
    case 27: return { have: Object.values(c.winsByCharacter).filter((n) => n > 0).length, need: 4, unit: ['个角色通关', 'guardians cleared'] };
    case 29: return { have: c.totalKills, need: 50000, unit: ['累计击杀', 'total kills'] };
    default: return null; // 难度/条件型（18/21/25/28/30）不可量化，不进追赶条
  }
}

export function chaseFor(p: Profile, id: number, run?: ChaseRun): Chase | null {
  const def = UNLOCKS.find((u) => u.id === id);
  const pr = progressOf(p, id, run);
  if (!def || !pr) return null;
  const have = Math.min(pr.have, pr.need);
  const frac = pr.need > 0 ? have / pr.need : 0;
  const fmt = (n: number) => (pr.time ? formatTime(n) : String(Math.floor(n)));
  const gap = Math.max(0, pr.need - pr.have);
  return {
    id, reward: unlockReward(id, def.reward), change: unlockChange(id, def.change),
    have, need: pr.need, frac,
    haveText: fmt(have), needText: fmt(pr.need),
    gapText: gap <= 0
      ? t('chaseDone')
      : pr.time
        ? (zh() ? `还差存活 ${Math.ceil(gap)} 秒` : `Survive ${Math.ceil(gap)}s longer`)
        : (zh() ? `还差 ${Math.ceil(gap)} ${pr.unit[0]}` : `${Math.ceil(gap)} ${pr.unit[1]} to go`),
    hot: frac >= 0.8,
  };
}

/** 最近的一条解锁（进度最高；并列取编号小）。无可量化项时退回编号序第一条的条件文案。 */
export function nearestChase(p: Profile, run?: ChaseRun): Chase | null {
  let best: Chase | null = null;
  for (const u of UNLOCKS) {
    if (hasUnlock(p, u.id)) continue;
    const ch = chaseFor(p, u.id, run);
    if (ch && (!best || ch.frac > best.frac)) best = ch;
  }
  return best;
}

export function nextConditionalText(p: Profile): string {
  const next = UNLOCKS.find((u) => !hasUnlock(p, u.id));
  return next ? `${t('nextUnlock')} #${next.id} ${unlockReward(next.id, next.reward)} — ${unlockCond(next.id, next.condition)}` : t('allUnlocked');
}

/** 追赶条 HTML（标题/结算共用）：奖励 + 进度条 + 差多少 + 改变什么打法。 */
export function chaseHtml(ch: Chase, compact = false): string {
  const pct = Math.round(ch.frac * 100);
  return `<span class="chase${ch.hot ? ' hot' : ''}">
    <span class="chase-line">${ch.hot ? '🔥 ' : '🔒 '}${t('nextUnlock')} <b>${ch.reward}</b>
      <span class="chase-num">${ch.haveText}/${ch.needText}</span>
      <span class="chase-gap">${ch.gapText}</span></span>
    <span class="chase-bar"><span class="chase-fill" style="width:${pct}%"></span></span>
    ${compact ? '' : `<span class="chase-change">↳ ${ch.change}</span>`}
  </span>`;
}

// ---------- 构筑身份：三系层数决定流派（与 sim FAMILY 同口径） ----------
const FAMILY_LABEL: Record<PassiveFamily, [string, string]> = {
  power: ['力系暴击溅射', 'Power splash'],
  tempo: ['速系击杀加速', 'Tempo rush'],
  domain: ['域系控场', 'Domain control'],
};
const asSimPassives = (passives: PassiveView[]) =>
  passives.filter((p) => p.id in PASSIVE_FAMILY)
    .map((p) => ({ id: p.id as PassiveId, level: p.level }));

export function buildIdentity(weapons: WeaponView[], passives: PassiveView[]): string {
  const simP = asSimPassives(passives);
  const parts: string[] = [];
  if (resonanceActive(simP)) parts.push(zh() ? '三系共鸣' : 'Tri-resonance');
  const fams = (Object.keys(FAMILY_LABEL) as PassiveFamily[])
    .map((f) => ({ f, layers: familyLayers(simP, f), tier: familyTier(f, familyLayers(simP, f)) }))
    .filter((x) => x.layers >= 2)
    .sort((a, b) => b.layers - a.layers);
  for (const x of fams.slice(0, 2)) {
    const name = FAMILY_LABEL[x.f][zh() ? 0 : 1];
    parts.push(x.tier > 0 ? `${name}${'★'.repeat(x.tier)}` : `${name} ${x.layers}${zh() ? '层' : 'L'}`);
  }
  const evolved = weapons.filter((w) => w.evolved).length;
  if (evolved > 0) parts.push(zh() ? `进化×${evolved}` : `Evolved×${evolved}`);
  if (parts.length === 0) return t('buildForming');
  return zh() ? `构筑成型：${parts.join(' · ')}` : `Build: ${parts.join(' · ')}`;
}

// ---------- 升级卡路线行：选这张，离进化/协同还差什么 ----------
export interface RouteLine { text: string; hot: boolean; warn: boolean; }

const pips = (n: number, max = 5): string =>
  '●'.repeat(Math.max(0, Math.min(max, n))) + '○'.repeat(Math.max(0, max - Math.min(max, n)));

export function choiceRoute(
  c: ChoiceView, weapons: WeaponView[], passives: PassiveView[],
): RouteLine | null {
  const ownedP = (id: string) => passives.some((p) => p.id === id);
  const ownedW = (id: string) => weapons.find((w) => w.id === id);

  if (c.kind === 'weapon' || c.kind === 'weaponUp') {
    const def = weaponById(c.id);
    if (!def) return null;
    const nextLv = Math.min(5, (ownedW(c.id)?.level ?? 0) + 1);
    if (def.evoPassive && def.evoName) {
      const has = ownedP(def.evoPassive);
      const ready = nextLv >= 5 && has;
      const text = ready
        ? `★ ${weaponEvoName(c.id, def.evoName)} — ${t('routeReady')}`
        : `★ ${weaponEvoName(c.id, def.evoName)} ${pips(nextLv)} + ${passiveName(def.evoPassive, passiveById(def.evoPassive)?.name ?? '')}${has ? ' ✓' : ' ✗'}`;
      return { text, hot: ready, warn: !has && nextLv >= 4 };
    }
    // 无进化武器：协同点在吃数量/全武器被动
    const splitLv = passives.find((p) => p.id === 'split')?.level ?? 0;
    if (EATS_COUNT.has(c.id)) {
      return splitLv > 0
        ? { text: zh() ? `分裂棱镜 +${splitLv} 弹道受益` : `Split Prism +${splitLv} projectiles apply`, hot: false, warn: false }
        : { text: zh() ? '无进化 · 吃数量（配分裂棱镜）' : 'No evolution · scales with Split Prism', hot: false, warn: false };
    }
    return { text: zh() ? '无进化 · 大范围爆发，配力系溅射/域系易伤' : 'No evolution · big burst, pairs Power splash / Domain vuln', hot: false, warn: false };
  }

  if (c.kind === 'passive' || c.kind === 'passiveUp') {
    const paired = WEAPONS.find((w) => w.evoPassive === c.id);
    const eats = weapons.filter((w) => EATS_COUNT.has(w.id)).length;
    // 三系进度：拿这张触发质变/凑共鸣/进过载，还是只是垫层——当场说清
    const simP = asSimPassives(passives);
    const fam = PASSIVE_FAMILY[c.id as PassiveId];
    const curLv = passives.find((p) => p.id === c.id)?.level ?? 0;
    const famBefore = fam ? familyLayers(simP, fam) : 0;
    const famAfter = famBefore + 1;
    const tierBefore = fam ? familyTier(fam, famBefore) : 0;
    const tierAfter = fam ? familyTier(fam, famAfter) : 0;
    const afterP = curLv > 0
      ? simP.map((p) => (p.id === c.id ? { ...p, level: p.level + 1 } : p))
      : [...simP, { id: c.id as PassiveId, level: 1 }];
    const resonanceGain = !resonanceActive(simP) && resonanceActive(afterP);
    const overload = curLv + 1 >= FAMILY.overload.fromLayer;
    const TIER_TEXT: Record<PassiveFamily, [string, string][]> = {
      power: [['暴击溅射50%+溢伤传导', 'crit splash 50% + overkill carry'], ['溅射75%+溢伤50%+暴伤', 'splash 75% + overkill 50%']],
      tempo: [['每24杀冷却-0.35s+移速/冲刺', '24 kills: CD -0.35s + move/dash'], ['每16杀冷却-0.5s+冲刺加速+回血', '16 kills: CD -0.5s + dash + heal']],
      domain: [['领域减速16%+易伤8%', 'domain slow 16% + vuln 8%'], ['减速28%+易伤16%', 'slow 28% + vuln 16%']],
    };
    let synergy = '';
    let hot = false;
    let warn = overload;
    if (fam) {
      const name = FAMILY_LABEL[fam][zh() ? 0 : 1];
      if (tierAfter > tierBefore) {
        synergy = zh()
          ? `★${name}质变：${TIER_TEXT[fam][tierAfter - 1][0]}`
          : `★${name}: ${TIER_TEXT[fam][tierAfter - 1][1]}`;
        hot = true;
      } else if (tierAfter < 2) {
        const need = tierAfter === 0 ? FAMILY.tier1Layers[fam] : FAMILY.tier2Layers[fam];
        synergy = zh()
          ? `${name} ${famBefore}→${famAfter}层，距${tierAfter === 0 ? '' : '二段'}质变差${need - famAfter}层`
          : `${name} ${famBefore}→${famAfter}, ${need - famAfter} to ${tierAfter === 0 ? '' : 'tier-2 '}breakthrough`;
      } else {
        synergy = zh() ? `${name}★★已满` : `${name} maxed`;
      }
      if (resonanceGain) {
        synergy += zh() ? ' · ★三系共鸣达成' : ' · ★Tri-resonance';
        hot = true;
      }
      if (overload) synergy += zh() ? ' · ⚠过载付代价' : ' · ⚠overload cost';
    }
    if (c.id === 'split' && eats === 0) {
      synergy += zh() ? ' · 暂无吃数量武器' : ' · no count-weapon yet';
      warn = true;
    }
    if (paired?.evoName) {
      const w = ownedW(paired.id);
      const ready = !!w && w.level >= 5 && !w.evolved;
      const head = ready
        ? `★ ${weaponEvoName(paired.id, paired.evoName)} — ${t('routeReady')}`
        : w
          ? `★ ${weaponName(paired.id, paired.name)} ${pips(w.level)} → ${weaponEvoName(paired.id, paired.evoName)}`
          : (zh() ? `配 ${weaponName(paired.id, paired.name)} → ★${weaponEvoName(paired.id, paired.evoName)}`
                 : `Pairs ${weaponName(paired.id, paired.name)} → ★${weaponEvoName(paired.id, paired.evoName)}`);
      return { text: synergy ? `${head} · ${synergy}` : head, hot: hot || ready, warn };
    }
    return synergy ? { text: synergy, hot, warn } : null;
  }
  return null; // 填充项不编路线
}
