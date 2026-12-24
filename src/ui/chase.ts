// 构筑决策与解锁追赶的可感知层（路B）：设计存在但玩家看不见 = 没设计。
// 只读 profile/当前构筑算展示模型，不改任何数值与判定；判定仍归 sim/progress。
import { FAMILY, PASSIVE_FAMILY, familyLayers, familyTier, resonanceActive, type PassiveFamily } from '../sim/config';
import type { PassiveId } from '../sim/types';
import { ACHIEVEMENTS, SHOP_NODES, UNLOCKS, WEAPONS, passiveById, weaponById, type UnlockKind } from './catalog';
import type { ChoiceView, PassiveView, WeaponView } from './contract';
import { achievementName, getLang, passiveName, shopDesc, shopName, t, unlockChange, unlockCond, unlockReward, weaponEvoName, weaponName } from './i18n';
import { formatTime, hasUnlock, nextPrice, nodeVisible, shopLevel, type Profile } from './storage';

const zh = (): boolean => getLang() === 'zh';

/** 吃数量武器（sim/config eatsCount 同口径：炮/刃/彗星/霰射）。 */
export const EATS_COUNT = new Set(['cannon', 'blades', 'comets', 'scatter']);

// ---------- 解锁追赶：全部未解锁里挑进度最高的一条，而不是按编号排队 ----------
export interface ChaseRun { time: number; kills: number; level: number; maxCombo: number; gemsPicked: number; }
export interface Chase {
  id: number; reward: string; change: string;
  kind: UnlockKind; kindLabel: string;
  hook: string; // 下一局具体怎么打（不是奖励名复述）
  scope: string; // 口径：累计 / 单局最佳 / 本局——have 不是本局数时必须说清
  have: number; need: number; frac: number; // 0..1
  haveText: string; needText: string; gapText: string; // 「还差 23 击杀」
  hot: boolean; // ≥80%：差一点
}
export const KIND_LABEL: Record<UnlockKind, [string, string]> = {
  play: ['⚔ 改打法', '⚔ New playstyle'], rule: ['♟ 新规则', '♟ New rule'],
  shop: ['✦ 商店', '✦ Shop'], info: ['◎ 信息', '◎ Info'], cosmetic: ['◇ 外观', '◇ Cosmetic'],
};
/** 下一局钩子：解锁后第一局具体试什么。cosmetic/info 不编打法。 */
const HOOK: Record<number, [string, string]> = {
  1: ['下一局选追踪彗星+增幅镜片，不用瞄方向、专心走位捡宝石', 'Next run: pick Homing Comets + Amplifier, stop aiming, just dodge and loot'],
  2: ['下一局凑致命星辉+连锁闪电，力系暴击溅射清群', 'Next run: Lethal Starlight + Chain Lightning for crit-splash clears'],
  4: ['下一局贴脸打：霰射星簇+环绕星刃，站怪群边缘糊脸', 'Next run: point-blank Scatter + Orbit Blades on the pack edge'],
  5: ['先去商店买重随，下一局烂选项直接重随凑进化', 'Buy Reroll in the shop first; reroll bad picks toward an evolution'],
  6: ['下一局分裂棱镜配星尘炮/彗星/霰射，弹道数量乘法', 'Next run: Split Prism with Cannon/Comets/Scatter — projectile multiplication'],
  7: ['下一局引力井聚怪+新星脉冲/陨星雨打组合爆发', 'Next run: Gravity Well groups them, Nova/Meteors burst the pile'],
  9: ['下一局换彗星猎手：不停移动就是攻速，冲刺穿群', 'Next run: Comet Hunter — constant movement is your attack speed'],
  10: ['下一局陨星雨定点砸最密处，站桩清场保宝石线', 'Next run: Meteor Rain on the densest pack, hold ground and farm gems'],
  11: ['先去商店买放逐，下一局把不要的选项踢出池子专精一系', 'Buy Banish first; kick off-build picks out of the pool'],
  12: ['守卫页自选起始武器，下一局开局就定流派', 'Pick your starting weapon on the Guardian page; set the build from second 0'],
  14: ['下一局开狂潮难度：怪更密、星尘更多，刷商店钱', 'Next run: Surge difficulty — denser horde, more stardust for the shop'],
  17: ['下一局换引力祭司：宝石线就是武器线，绕宝石走位', 'Next run: Gravity Priest — route your movement along gem trails'],
  18: ['先去商店买开局宝箱，下一局开局稀有三选一抢节奏', 'Buy Opening Chest first; start next run with a rare pick'],
  19: ['下一局保连杀不断：冲击波半径变大，连杀即清场', 'Next run: protect the combo — the bigger shockwave is your clear'],
  20: ['守卫页勾预设武器/被动，下一局选项权重+30%执行计划', 'Tick preset weapons/passives; they appear 30% more next run'],
  21: ['下一局开星蚀难度：终极挑战，星尘倍率最高', 'Next run: Eclipse difficulty — the ultimate challenge, top stardust'],
  23: ['先去商店买双倍首胜，每天第一局星尘翻倍', 'Buy Double First Win; your first run each day pays double'],
  24: ['下一局换残星狂徒：主动压低血量换伤害，别急着回血', 'Next run: Ember Berserker — stay low on HP for damage, delay healing'],
  27: ['下一局用守卫：护盾间隔缩短，可以更贪宝石线', 'Next run: Guardian with faster shield — greedier gem routes'],
  29: ['守卫页打开无尽开关：Boss 死后继续，每2分钟更强一只', 'Flip Endless on the Guardian page: bosses keep coming, stronger'],
};
export const unlockHook = (id: number): string => {
  const h = HOOK[id]; return h ? h[zh() ? 0 : 1] : '';
};

function progressOf(p: Profile, id: number, run?: ChaseRun): { have: number; need: number; unit: [string, string]; time?: boolean; scope: [string, string] } | null {
  const cum: [string, string] = ['累计', 'lifetime']; const best: [string, string] = ['单局最佳', 'best run']; const cur: [string, string] = ['本局', 'this run'];
  const c = p.counters;
  const bestTime = Math.max(p.best?.time ?? 0, run?.time ?? 0);
  const bestLevel = Math.max(p.best?.level ?? 0, run?.level ?? 0);
  const bestKills = Math.max(p.best?.kills ?? 0, run?.kills ?? 0);
  switch (id) {
    case 1: return { have: c.totalKills, need: 150, unit: ['累计击杀', 'total kills'] , scope: cum};
    case 2: return { have: bestLevel, need: 8, unit: ['单局等级', 'level in one run'] , scope: best};
    case 3: return { have: c.totalChests, need: 1, unit: ['宝箱', 'chest'] , scope: cum};
    case 4: return { have: bestTime, need: 120, unit: ['单局存活', 'survival in one run'], time: true , scope: best};
    case 5: return { have: c.totalGems, need: 600, unit: ['累计宝石', 'total gems'] , scope: cum};
    case 6: return run ? { have: run.maxCombo, need: 80, unit: ['单局连杀', 'combo in one run'], scope: cur } : null;
    case 7: return { have: c.totalElites, need: 3, unit: ['累计精英', 'total elites'] , scope: cum};
    case 8: return { have: bestTime, need: 180, unit: ['单局存活', 'survival in one run'], time: true , scope: best};
    case 9: return { have: bestKills, need: 900, unit: ['单局击杀', 'kills in one run'] , scope: best};
    case 10: return { have: c.totalEvolutions, need: 1, unit: ['次进化', 'evolution'] , scope: cum};
    case 11: return { have: c.totalChests, need: 5, unit: ['累计宝箱', 'total chests'] , scope: cum};
    case 12: return { have: bestLevel, need: 18, unit: ['单局等级', 'level in one run'] , scope: best};
    case 13: return { have: c.totalElites, need: 10, unit: ['累计精英', 'total elites'] , scope: cum};
    case 14: return { have: bestTime, need: 300, unit: ['单局存活', 'survival in one run'], time: true , scope: best};
    case 15: return { have: c.evolvedWeapons.length, need: 3, unit: ['把武器进化过', 'weapons evolved'] , scope: cum};
    case 16: return { have: c.totalKills, need: 8000, unit: ['累计击杀', 'total kills'] , scope: cum};
    case 17: return run ? { have: run.gemsPicked, need: 1500, unit: ['单局宝石', 'gems in one run'], scope: cur } : null;
    case 19: return run ? { have: run.maxCombo, need: 300, unit: ['单局连杀', 'combo in one run'], scope: cur } : null;
    case 20: return { have: c.totalEvolutions, need: 6, unit: ['累计进化', 'total evolutions'] , scope: cum};
    case 22: return { have: c.totalWins, need: 3, unit: ['累计通关', 'total clears'] , scope: cum};
    case 23: return { have: bestKills, need: 4000, unit: ['单局击杀', 'kills in one run'] , scope: best};
    case 24: return { have: c.lowHpKills, need: 200, unit: ['残血击杀', 'low-HP kills'] , scope: cum};
    case 26: return { have: c.totalChests, need: 25, unit: ['累计宝箱', 'total chests'] , scope: cum};
    case 27: return { have: Object.values(c.winsByCharacter).filter((n) => n > 0).length, need: 4, unit: ['个角色通关', 'guardians cleared'] , scope: cum};
    case 29: return { have: c.totalKills, need: 50000, unit: ['累计击杀', 'total kills'] , scope: cum};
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
    kind: def.kind, kindLabel: KIND_LABEL[def.kind][zh() ? 0 : 1],
    hook: unlockHook(id), scope: pr.scope[zh() ? 0 : 1],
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

/** 追赶排序：进度为主、改打法类加权——皮肤差一点也不许抢走新武器/角色的追赶位；
 *  未接线奖励（wired:false）降权，不拿假目标钩人。 */
const KIND_BONUS: Record<UnlockKind, number> = { play: 0.25, rule: 0.18, shop: 0.1, info: 0, cosmetic: -0.5 };
export function chaseList(p: Profile, run?: ChaseRun, n = 2): Chase[] {
  return UNLOCKS
    .filter((u) => !hasUnlock(p, u.id))
    .map((u) => ({ u, ch: chaseFor(p, u.id, run) }))
    .filter((x): x is { u: typeof x.u; ch: Chase } => !!x.ch && x.ch.frac < 1)
    .sort((a, b) => (b.ch.frac + KIND_BONUS[b.ch.kind] + (b.u.wired === false ? -0.5 : 0))
      - (a.ch.frac + KIND_BONUS[a.ch.kind] + (a.u.wired === false ? -0.5 : 0)) || a.u.id - b.u.id)
    .slice(0, n).map((x) => x.ch);
}
export function nearestChase(p: Profile, run?: ChaseRun): Chase | null {
  return chaseList(p, run, 1)[0] ?? null;
}

/** 成就追赶（只算可量化且口径真实的）：差多少、值多少星尘。 */
export interface AchChase { id: string; name: string; reward: number; have: number; need: number; frac: number; gapText: string; scope: string; }
export function achievementChase(p: Profile, run?: ChaseRun): AchChase | null {
  const c = p.counters;
  const bestKills = Math.max(p.best?.kills ?? 0, run?.kills ?? 0);
  const rows: [string, number, number, [string, string], [string, string]][] = [
    ['kills100', bestKills, 100, ['单局击杀', 'kills in one run'], ['单局最佳', 'best run']],
    ['kills1000', bestKills, 1000, ['单局击杀', 'kills in one run'], ['单局最佳', 'best run']],
    ['kills5000', bestKills, 5000, ['单局击杀', 'kills in one run'], ['单局最佳', 'best run']],
    ['chests10', c.totalChests, 10, ['累计宝箱', 'total chests'], ['累计', 'lifetime']],
    ['evolve1', c.totalEvolutions, 1, ['次进化', 'evolution'], ['累计', 'lifetime']],
    ['evolveAll', c.evolvedWeapons.length, 6, ['把武器进化过', 'weapons evolved'], ['累计', 'lifetime']],
    ['allChars', Object.values(c.winsByCharacter).filter((n) => n > 0).length, 4, ['个角色通关', 'guardians cleared'], ['累计', 'lifetime']],
    ['eternal', c.totalWins, 10, ['累计通关', 'total clears'], ['累计', 'lifetime']],
    ...(run ? [['gemRich', run.gemsPicked, 2000, ['单局宝石', 'gems in one run'], ['本局', 'this run']] as [string, number, number, [string, string], [string, string]]] : []),
  ];
  let best: AchChase | null = null;
  for (const [id, have, need, unit, scope] of rows) {
    if (p.achievements.includes(id) || have >= need) continue;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) continue;
    const frac = have / need;
    if (!best || frac > best.frac) {
      best = { id, name: achievementName(id, def.name), reward: def.reward, have, need, frac,
        scope: scope[zh() ? 0 : 1],
        gapText: zh() ? `还差 ${need - have} ${unit[0]}` : `${need - have} ${unit[1]} to go` };
    }
  }
  return best;
}

/** 商店追赶：能买的先报能买什么+改变什么；不能买报差多少星尘买最便宜的下一层。 */
export function shopChaseText(p: Profile): string {
  const opts = SHOP_NODES.filter((d) => nodeVisible(p, d))
    .map((d) => ({ d, price: nextPrice(p, d) }))
    .filter((x): x is { d: typeof x.d; price: number } => x.price !== null)
    .sort((a, b) => a.price - b.price);
  if (opts.length === 0) return zh() ? '商店已买满 ★' : 'Shop maxed ★';
  const afford = opts.find((x) => p.stardust >= x.price);
  if (afford) {
    return zh()
      ? `✦ ${p.stardust} 可买「${shopName(afford.d.id, afford.d.name)}」${shopLevel(p, afford.d.id) + 1}层（✦${afford.price}）：${shopDesc(afford.d.id, afford.d.desc)}`
      : `✦ ${p.stardust} buys ${shopName(afford.d.id, afford.d.name)} Lv.${shopLevel(p, afford.d.id) + 1} (✦${afford.price}): ${shopDesc(afford.d.id, afford.d.desc)}`;
  }
  const next = opts[0];
  return zh()
    ? `还差 ✦${next.price - p.stardust} 买「${shopName(next.d.id, next.d.name)}」（${shopDesc(next.d.id, next.d.desc)}）——下一局多撑一会儿就够`
    : `${next.price - p.stardust} ✦ short of ${shopName(next.d.id, next.d.name)} (${shopDesc(next.d.id, next.d.desc)}) — survive a bit longer next run`;
}

export function nextConditionalText(p: Profile): string {
  const next = UNLOCKS.find((u) => !hasUnlock(p, u.id));
  return next ? `${t('nextUnlock')} #${next.id} ${unlockReward(next.id, next.reward)} — ${unlockCond(next.id, next.condition)}` : t('allUnlocked');
}

/** 追赶条 HTML（标题/结算共用）：奖励 + 进度条 + 差多少 + 改变什么打法。 */
export function chaseHtml(ch: Chase, compact = false): string {
  const pct = Math.round(ch.frac * 100);
  return `<span class="chase${ch.hot ? ' hot' : ''}">
    <span class="chase-line">${ch.hot ? '🔥 ' : '🔒 '}${t('nextUnlock')} <span class="chase-kind kind-${ch.kind}">${ch.kindLabel}</span> <b>${ch.reward}</b>
      <span class="chase-num">${ch.scope} ${ch.haveText}/${ch.needText}</span>
      <span class="chase-gap">${ch.gapText}</span></span>
    <span class="chase-bar"><span class="chase-fill" style="width:${pct}%"></span></span>
    ${compact ? '' : `<span class="chase-change">↳ ${ch.change}${ch.hook ? `<br>🎯 ${ch.hook}` : ''}</span>`}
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
