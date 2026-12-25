// 三选一生成（DESIGN-V2 §2.1）：保底、权重、稀有度、进化角标、填充项。
import {
  FAMILY, FILLER_EFFECTS, PASSIVES, PASSIVE_FAMILY, PASSIVE_SLOTS, WEAPONS, WEAPON_SLOTS,
  familyLayers, familyTier, focusActive, resonanceActive, weaponDamageAt, weaponStat,
} from './config';
import type { ChoiceOption, PassiveId, PassiveState, WeaponId, WeaponState } from './types';

export interface ChoiceContext {
  weapons: WeaponState[];
  passives: PassiveState[];
  unlockedWeapons: WeaponId[];
  unlockedPassives: PassiveId[];
  banished: Set<string>;
  playerLevel: number;
  choicesSinceNewPassive: number; // 距上次出现新被动的选数
  presetWeaponIds: WeaponId[];
  presetPassiveIds: PassiveId[];
  rare: boolean; // 宝箱稀有池：只出武器升级/被动升级/分裂棱镜/致命星辉
  rng: () => number;
}

interface Candidate { option: ChoiceOption; weight: number; }

/** 升级卡数值差（sim 实际结算口径，供 UI 直接显示；新武器 from=0）。
 *  伤害走 weaponDamageAt 曲线（非线性），冷却/数量/范围走 weaponStat。 */
export interface WeaponOptionStats {
  damageFrom: number; damageTo: number; damageDelta: number;
  cooldownFrom: number; cooldownTo: number; cooldownDelta: number;
  countFrom: number; countTo: number;
  rangeFrom: number; rangeTo: number;
}

function weaponOption(ctx: ChoiceContext, id: WeaponId, owned: WeaponState | undefined): Candidate {
  const def = WEAPONS[id];
  const level = owned ? owned.level : 0;
  const next = level + 1;
  const passiveOwned = def.evoPassive
    ? ctx.passives.some((p) => p.id === def.evoPassive)
    : false;
  const evoHint = !!def.evoPassive && passiveOwned && level + 1 >= 5;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const stats: WeaponOptionStats = {
    damageFrom: owned ? r2(weaponDamageAt(def, level)) : 0,
    damageTo: r2(weaponDamageAt(def, next)),
    damageDelta: 0,
    cooldownFrom: owned ? r2(weaponStat(def.cooldown, level)) : 0,
    cooldownTo: r2(weaponStat(def.cooldown, next)),
    cooldownDelta: 0,
    countFrom: owned ? Math.round(weaponStat(def.count, level)) : 0,
    countTo: Math.round(weaponStat(def.count, next)),
    rangeFrom: owned ? Math.round(weaponStat(def.range, level)) : 0,
    rangeTo: Math.round(weaponStat(def.range, next)),
  };
  stats.damageDelta = r2(stats.damageTo - stats.damageFrom);
  stats.cooldownDelta = owned ? r2(stats.cooldownTo - stats.cooldownFrom) : 0;
  const option = {
    kind: 'weapon', id,
    title: def.title,
    desc: owned ? `${def.title} Lv.${level} → Lv.${level + 1}：${def.desc}` : def.desc,
    level, nextLevel: level + 1, isNew: !owned,
    rarity: owned ? 'common' : 'rare',
    evoHint,
    ...stats,
  } as ChoiceOption & WeaponOptionStats;
  // 协同权重：已投资的路线更容易被喂到（决策要能执行，不是等天命）——
  // 吃数量武器配分裂棱镜、进化配对被动已在手，出现率上调。
  const splitLv = ctx.passives.find((p) => p.id === 'split')?.level ?? 0;
  const synergyMul = (def.eatsCount && splitLv > 0 ? 1.25 : 1) * (passiveOwned ? 1.2 : 1);
  return {
    weight: 100 * (ctx.presetWeaponIds.includes(id) ? 1.3 : 1) * synergyMul,
    option,
  };
}

const FAMILY_NAME = { power: '力系', tempo: '速系', domain: '域系' } as const;
const FAMILY_TIER_TEXT = {
  power: ['暴击率+7%·暴击溅射65%/130px+溢伤传导45%', '暴击率+5%·溅射60%/185px+溢伤50%+暴伤+90%'],
  tempo: ['伤害+4%·每20杀全武器冷却-0.4s+移速+3%+冲刺冷却-10%', '伤害+38%·每13杀冷却-0.55s+冲刺冷却-45%+移速+10%+回血'],
  domain: ['伤害+4%·250px领域减速20%+易伤12%', '315px减速20%+易伤10%(精英/Boss不减半)'],
} as const;

function passiveOption(ctx: ChoiceContext, id: PassiveId, owned: PassiveState | undefined): Candidate {
  const def = PASSIVES[id];
  const level = owned ? owned.level : 0;
  // 进化角标：已有对应武器满级时，拿这件被动即凑齐配方
  const evoHint = ctx.weapons.some(
    (w) => w.level >= 5 && !w.evolved && WEAPONS[w.id].evoPassive === id,
  );
  const epic = id === 'split' || id === 'crit';
  // 三系进度写进卡面：拿这张是触发质变/凑共鸣/进过载，玩家当场能判。
  const fam = PASSIVE_FAMILY[id];
  const famBefore = familyLayers(ctx.passives, fam);
  const famAfter = famBefore + 1;
  const tierBefore = familyTier(fam, famBefore);
  const tierAfter = familyTier(fam, famAfter);
  const afterPassives = owned
    ? ctx.passives.map((p) => (p.id === id ? { ...p, level: p.level + 1 } : p))
    : [...ctx.passives, { id, level: 1 }];
  const resonanceGain = !resonanceActive(ctx.passives) && resonanceActive(afterPassives);
  const overload = level + 1 >= FAMILY.overload.fromLayer;
  const loadTotal = ctx.passives.reduce((acc, x) => acc + x.level, 0);
  let route = `${FAMILY_NAME[fam]} ${famBefore}→${famAfter} 层｜负荷 ${loadTotal}→${loadTotal + 1}/${FAMILY.load.cap}`;
  if (tierAfter > tierBefore) route += `：★触发${tierAfter === 2 ? '二段' : ''}质变 ${FAMILY_TIER_TEXT[fam][tierAfter - 1]}`;
  else if (tierAfter < 2) {
    const need = tierAfter === 0 ? FAMILY.tier1Layers[fam] : FAMILY.tier2Layers[fam];
    route += `，距${tierAfter === 0 ? '' : '二段'}质变还差 ${need - famAfter} 层`;
  }
  if (resonanceGain) route += '；★三系共鸣达成（伤害+12%/移速+8%/冲刺冷却-25%）';
  const focusBefore = focusActive(ctx.passives); const focusAfter = focusActive(afterPassives);
  if (!focusBefore && focusAfter) route += '；★专精共鸣达成（伤害+90%/受伤-28%，副系合计须≤5层）';
  else if (focusBefore && !focusAfter) route += '；⚠拿这张将失去专精共鸣（副系超5层）';
  if (overload) route += '；⚠过载层，代价见上';
  // 能触发质变/共鸣的卡出现率上调（路线可执行），过载卡略降（强卡不喂到嘴边）
  const routeMul = (tierAfter > tierBefore || resonanceGain || (!focusActive(ctx.passives) && focusActive(afterPassives)) ? 1.6 : 1) * (overload ? 0.75 : 1);
  return {
    weight: 80 * def.weightMul * (ctx.presetPassiveIds.includes(id) ? 1.3 : 1) * routeMul,
    option: {
      kind: 'passive', id,
      title: def.title,
      desc: `${def.desc}（${level} → ${level + 1} 层）｜${route}`,
      level, nextLevel: level + 1, isNew: !owned,
      rarity: epic ? 'epic' : 'rare',
      evoHint,
    },
  };
}

const FILLERS: ChoiceOption[] = [
  { kind: 'filler', id: 'heal', title: '星尘补给', desc: `回复 ${FILLER_EFFECTS.heal} 血`, level: 0, nextLevel: 0, isNew: false, rarity: 'common', evoHint: false },
  { kind: 'filler', id: 'stardust', title: '星尘袋', desc: `+${FILLER_EFFECTS.stardust} 星尘`, level: 0, nextLevel: 0, isNew: false, rarity: 'common', evoHint: false },
  { kind: 'filler', id: 'xpBoost', title: '顿悟', desc: `经验 +${Math.round(FILLER_EFFECTS.xpFrac * 100)}% 本级`, level: 0, nextLevel: 0, isNew: false, rarity: 'common', evoHint: false },
];

export function buildChoices(ctx: ChoiceContext): ChoiceOption[] {
  const candidates: Candidate[] = [];
  const ownedW = new Map(ctx.weapons.map((w) => [w.id, w]));
  const ownedP = new Map(ctx.passives.map((p) => [p.id, p]));

  for (const id of ctx.unlockedWeapons) {
    if (ctx.banished.has(id)) continue;
    const owned = ownedW.get(id);
    if (owned) {
      if (owned.level < 5 && !owned.evolved) candidates.push(weaponOption(ctx, id, owned));
    } else if (!ctx.rare && ctx.weapons.length < WEAPON_SLOTS) {
      candidates.push(weaponOption(ctx, id, undefined));
    }
  }
  // 构筑负荷上限：总层数达 cap 后不再出被动卡（预算耗尽转武器/填充），
  // 选哪 12 层成为真决策；宝箱稀有池同受上限约束。
  const loadFull = ctx.passives.reduce((acc, x) => acc + x.level, 0) >= FAMILY.load.cap;
  for (const id of ctx.unlockedPassives) {
    if (loadFull) break;
    if (ctx.banished.has(id)) continue;
    const owned = ownedP.get(id);
    if (owned) {
      if (owned.level < PASSIVES[id].max) candidates.push(passiveOption(ctx, id, owned));
    } else if (ctx.passives.length < PASSIVE_SLOTS) {
      // 稀有池只允许分裂棱镜/致命星辉作为新被动出现
      if (!ctx.rare || id === 'split' || id === 'crit') {
        candidates.push(passiveOption(ctx, id, undefined));
      }
    }
  }

  const picked: Candidate[] = [];
  const take = (c: Candidate) => {
    picked.push(c);
    candidates.splice(candidates.indexOf(c), 1);
  };
  const weightedPick = (pool: Candidate[]): Candidate | null => {
    if (pool.length === 0) return null;
    let total = 0;
    for (const c of pool) total += c.weight;
    let r = ctx.rng() * total;
    for (const c of pool) { r -= c.weight; if (r <= 0) return c; }
    return pool[pool.length - 1];
  };

  // 保底 1：Lv.8 前武器槽未满，至少 1 把新武器
  if (!ctx.rare && ctx.playerLevel < 8 && ctx.weapons.length < WEAPON_SLOTS) {
    const news = candidates.filter((c) => c.option.kind === 'weapon' && c.option.isNew);
    const c = weightedPick(news);
    if (c) take(c);
  }
  // 保底 2：被动槽未满且等级 ≥5，至少每两次出现 1 件新被动
  if (
    !ctx.rare && ctx.playerLevel >= 5 && ctx.passives.length < PASSIVE_SLOTS &&
    ctx.choicesSinceNewPassive >= 1 && picked.length < 3
  ) {
    const news = candidates.filter((c) => c.option.kind === 'passive' && c.option.isNew);
    const c = weightedPick(news);
    if (c) take(c);
  }
  while (picked.length < 3) {
    const c = weightedPick(candidates);
    if (!c) break;
    take(c);
  }

  const options = picked.map((c) => c.option);
  // 填充项补足 3 个（不重复）
  for (const f of FILLERS) {
    if (options.length >= 3) break;
    if (!options.some((o) => o.id === f.id)) options.push({ ...f });
  }
  // 洗牌，避免保底项永远在第一位
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(ctx.rng() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  return options.slice(0, 3);
}

/** 可进化项：武器 Lv.5 + 对应被动任意层数 + 未进化 */
export function evolvableWeapons(
  weapons: WeaponState[], passives: PassiveState[],
): WeaponId[] {
  return weapons
    .filter((w) => w.level >= 5 && !w.evolved && WEAPONS[w.id].evoPassive &&
      passives.some((p) => p.id === WEAPONS[w.id].evoPassive))
    .map((w) => w.id);
}
