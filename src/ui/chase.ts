// 构筑决策与解锁追赶的可感知层（路B）：设计存在但玩家看不见 = 没设计。
// 只读 profile/当前构筑算展示模型，不改任何数值与判定；判定仍归 sim/progress。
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

// ---------- 构筑身份：这局在往哪条流派成型 ----------
export function buildIdentity(weapons: WeaponView[], passives: PassiveView[]): string {
  const lv = (id: string) => passives.find((p) => p.id === id)?.level ?? 0;
  const wlv = (id: string) => weapons.find((w) => w.id === id)?.level ?? 0;
  const evolved = weapons.filter((w) => w.evolved).length;
  const tags: [number, string, string][] = [
    [lv('crit') * 2 + wlv('chain'), '暴击流', 'Crit'],
    [lv('split') * 2.5, '弹幕流', 'Barrage'],
    [wlv('gravity') * 1.5 + lv('field'), '聚怪流', 'Gravity'],
    [wlv('blades') + wlv('nova') + wlv('scatter'), '近身流', 'Close-range'],
    [wlv('comets') * 1.5, '追踪流', 'Homing'],
    [wlv('chain') * 1.5, '连锁流', 'Chain'],
    [lv('amp') * 1.5, '增幅流', 'Amplify'],
    [lv('haste') * 1.5 + wlv('nova'), '急速流', 'Haste'],
    [lv('spread') * 1.5, '范围流', 'Area'],
    [evolved * 3, '进化流', 'Evolution'],
  ];
  const top = tags.filter(([s]) => s >= 2).sort((a, b) => b[0] - a[0]).slice(0, 2);
  if (top.length === 0) return t('buildForming');
  const names = top.map(([, z, e]) => (zh() ? z : e));
  return zh() ? `构筑成型：${names.join(' · ')}` : `Build: ${names.join(' · ')}`;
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
    return { text: zh() ? '无进化 · 靠增幅/急速堆叠' : 'No evolution · scales with Amplify/Haste', hot: false, warn: false };
  }

  if (c.kind === 'passive' || c.kind === 'passiveUp') {
    const paired = WEAPONS.find((w) => w.evoPassive === c.id);
    const eats = weapons.filter((w) => EATS_COUNT.has(w.id)).length;
    let synergy = '';
    let warn = false;
    if (c.id === 'split') {
      synergy = eats > 0
        ? (zh() ? `${eats} 把吃数量武器受益` : `${eats} count-weapon${eats > 1 ? 's' : ''} benefit`)
        : (zh() ? '暂无吃数量武器' : 'No count-weapon yet');
      warn = eats === 0;
    } else if (c.id === 'field') {
      synergy = zh() ? '磁吸 + 经验' : 'Magnet + XP';
    } else if (weapons.length > 0) {
      synergy = zh() ? `全 ${weapons.length} 把武器受益` : `All ${weapons.length} weapons benefit`;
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
      return { text: synergy ? `${head} · ${synergy}` : head, hot: ready, warn };
    }
    return synergy ? { text: synergy, hot: false, warn } : null;
  }
  return null; // 填充项不编路线
}
