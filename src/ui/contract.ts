// 画面层对模拟契约的结构类型与防御式归一化。
// 契约以 DESIGN-V2.md §9 为准；模拟层并行施工，字段形状若有出入，
// 这里统一兜底，画面层其余代码只消费归一化后的视图类型。
import {
  PASSIVES,
  WEAPONS,
  passiveById,
  weaponById,
  type Rarity,
} from './catalog';

/** 开局 meta（§9）：角色/难度/起始武器/商店加成/次数/已解锁集合/预设权重。
 *  附带 V1 字段保证旧模拟层也能跑。 */
export interface MetaOptions {
  characterId: string;
  difficultyId: string;
  startWeaponId: string;
  shop: {
    damageMul: number; hpBonus: number; moveSpeedMul: number; magnetMul: number;
    xpMul: number; cooldownMul: number; critBonus: number;
    damageTakenMul: number; regen: number;
  };
  reviveCount: number;
  rerolls: number;
  banishes: number;
  freeChoices: number;
  startChest: boolean;
  unlockedWeapons: string[];
  unlockedPassives: string[];
  unlockedIds: number[];
  achievementsDone: string[];
  lifetime: Record<string, unknown>;
  presetWeaponIds: string[];
  presetPassiveIds: string[];
  shockwaveUpgraded: boolean;
  guardianAwakened: boolean;
  endless: boolean;
  firstRun?: boolean;
}

/** 模拟层 id 别名 → 画面层规范 id。 */
const ID_ALIAS: Record<string, string> = {
  stardustCannon: 'cannon', starCannon: 'cannon', gun: 'cannon',
  orbitBlades: 'blades', blade: 'blades',
  novaPulse: 'nova',
  chainLightning: 'chain', lightning: 'chain',
  homingComets: 'comets', comet: 'comets',
  scatterCluster: 'scatter', shotgun: 'scatter',
  gravityWell: 'gravity', blackhole: 'gravity',
  meteorRain: 'meteor', meteors: 'meteor',
  amplifier: 'amp', damage: 'amp',
  hasteCore: 'haste', cooldown: 'haste',
  areaLens: 'spread', range: 'spread', area: 'spread', diffuse: 'spread',
  splitPrism: 'split', projectile: 'split', amount: 'split',
  critStar: 'crit', critChance: 'crit',
  gravityField: 'field', magnetField: 'field', magnet: 'field',
  hunter: 'cometHunter', priest: 'gravityPriest',
};

export function normId(id: string): string {
  return ID_ALIAS[id] ?? id;
}

export interface WeaponView {
  id: string;
  level: number; // 1..5，进化后 5
  evolved: boolean;
  cooldownFrac: number; // 0..1，1 = 就绪
}

export interface PassiveView {
  id: string;
  level: number;
}

export interface ChoiceView {
  index: number;
  id: string; // 武器/被动/填充项 id（规范 id）
  kind: 'weapon' | 'passive' | 'weaponUp' | 'passiveUp' | 'filler' | 'evolution';
  title: string;
  desc: string;
  icon: string; // 素材键，空 = 用色块兜底
  color: string;
  rarity: Rarity;
  levelText: string; // "Lv.2 → Lv.3" / "新武器" / "★ 进化"
  evoHint: boolean; // 进化线索角标
  rawId: string; // 模拟层原始 id（chooseUpgrade 兜底用）
}

export interface BossView {
  hp: number;
  maxHp: number;
  phase: string;
  name: string;
}

export interface StardustBreakdown {
  kills: number;
  survival: number;
  elites: number;
  boss: number;
  skips: number;
  bonus: number; // 保底差额 + 首局加成
  total: number;
}

export interface RunStats {
  damageTaken: number;
  gemsPicked: number;
  evolutions: number;
  elitesKilled: number;
  chestsOpened: number;
  maxCombo: number;
  lowHpKills: number;
  lowHpTime: number;
  bossKillTime: number; // Boss 战耗时，0 = 未击杀
  revived: boolean;
  passivesChosen: number;
  weaponsUsed: number;
  deathCause: string;
}

export interface StateEx {
  phase: string; // playing | levelup | dying | dead | victory
  time: number;
  kills: number;
  level: number;
  dashCooldown: number;
  dashCooldownMax: number;
  combo: number;
  comboTimer: number;
  comboWindow: number;
  weapons: WeaponView[];
  passives: PassiveView[];
  choices: ChoiceView[] | null;
  rerollsLeft: number;
  banishesLeft: number;
  bladeAngle: number;
  shieldUp: boolean;
  boss: BossView | null;
  minAlive: number;
  stardust: StardustBreakdown;
  runStats: RunStats;
  victory: boolean;
  choicesContext: string;
  newUnlocks: number[];
  newAchievements: string[];
  result: string;
}

type AnyRec = Record<string, unknown>;
const asRec = (v: unknown): AnyRec => (v && typeof v === 'object' ? (v as AnyRec) : {});
const num = (v: unknown, fb = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fb;
const str = (v: unknown, fb = ''): string => (typeof v === 'string' ? v : fb);
const bool = (v: unknown): boolean => v === true;

function normalizeWeapons(raw: unknown, evolvedRaw: unknown): WeaponView[] {
  const evolved = new Set<string>();
  if (Array.isArray(evolvedRaw)) {
    for (const e of evolvedRaw) if (typeof e === 'string') evolved.add(normId(e));
  }
  const out: WeaponView[] = [];
  const push = (idRaw: string, level: number, ev: boolean, cd: number) => {
    const id = normId(idRaw);
    if (!id || out.some((w) => w.id === id)) return;
    out.push({
      id,
      level: Math.max(1, Math.min(5, Math.floor(level) || 1)),
      evolved: ev || evolved.has(id),
      cooldownFrac: Math.max(0, Math.min(1, cd)),
    });
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') push(item, 1, false, 1);
      else {
        const r = asRec(item);
        push(
          str(r.id, str(r.kind, str(r.type))),
          num(r.level, num(r.stacks, 1)),
          bool(r.evolved) || bool(r.evolution),
          num(r.cooldownFrac, num(r.cooldownProgress, 1)),
        );
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, v] of Object.entries(raw as AnyRec)) {
      if (typeof v === 'number' && v > 0) push(id, v, false, 1);
      else if (v === true) push(id, 1, false, 1);
      else {
        const r = asRec(v);
        const lv = num(r.level, num(r.stacks, 0));
        if (lv > 0 || bool(r.owned)) push(id, lv || 1, bool(r.evolved), num(r.cooldownFrac, 1));
      }
    }
  }
  return out;
}

function normalizePassives(raw: unknown): PassiveView[] {
  const out: PassiveView[] = [];
  const push = (idRaw: string, level: number) => {
    const id = normId(idRaw);
    if (!id || level <= 0 || out.some((p) => p.id === id)) return;
    out.push({ id, level: Math.floor(level) });
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') push(item, 1);
      else {
        const r = asRec(item);
        push(str(r.id, str(r.kind)), num(r.level, num(r.stacks, num(r.count, 1))));
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, v] of Object.entries(raw as AnyRec)) {
      if (typeof v === 'number') push(id, v);
      else push(id, num(asRec(v).level, num(asRec(v).stacks, 0)));
    }
  }
  return out;
}

const FILLER_META: Record<string, { title: string; desc: string; icon: string; color: string }> = {
  heal: { title: '星尘回复', desc: '回复 40 血', icon: 'icon-filler-heal', color: '#7dffb2' },
  stardust: { title: '星尘袋', desc: '+20 星尘（结算发放）', icon: 'icon-filler-stardust', color: '#ffd75d' },
  xpBoost: { title: '经验灌注', desc: '经验 +30% 本级', icon: 'icon-filler-xp', color: '#4da3ff' },
};

export function normalizeChoices(
  raw: unknown,
  ownedWeapons: WeaponView[],
  ownedPassives: PassiveView[],
): ChoiceView[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  return raw.map((item, index) => {
    const r = asRec(item);
    const rawId = str(r.id, str(r.kind, str(r.type)));
    const id = normId(rawId);
    const weapon = weaponById(id);
    const passive = passiveById(id);
    const kindRaw = str(r.kind, str(r.type));
    let kind: ChoiceView['kind'] = 'filler';
    if (bool(r.evolution) || kindRaw === 'evolution') kind = 'evolution';
    else if (weapon) kind = ownedWeapons.some((w) => w.id === id) ? 'weaponUp' : 'weapon';
    else if (passive) kind = ownedPassives.some((p) => p.id === id) ? 'passiveUp' : 'passive';

    const rarityRaw = str(r.rarity);
    let rarity: Rarity = 'common';
    if (['common', 'rare', 'epic', 'legendary', 'evolution'].includes(rarityRaw)) {
      rarity = rarityRaw as Rarity;
    } else if (kind === 'evolution') rarity = 'legendary';
    else if (passive) rarity = passive.rarity;
    else if (kind === 'weapon' || kind === 'passive') rarity = 'rare';

    const curLevel = num(r.level, NaN);
    const nextLevel = num(r.nextLevel, NaN);
    const isNew = bool(r.isNew);
    let levelText = '';
    if (kind === 'evolution') levelText = '★ 进化';
    else if (isNew && kind === 'weapon') levelText = '新武器 Lv.1';
    else if (isNew && kind === 'passive') levelText = '新被动 Lv.1';
    else if (Number.isFinite(curLevel) && Number.isFinite(nextLevel) && nextLevel > 0) {
      levelText = `Lv.${curLevel} → Lv.${nextLevel}`;
    } else if (kind === 'weaponUp' || kind === 'passiveUp') {
      const cur =
        ownedWeapons.find((w) => w.id === id)?.level ??
        ownedPassives.find((p) => p.id === id)?.level ?? 0;
      levelText = `Lv.${cur} → Lv.${cur + 1}`;
    }

    const filler = FILLER_META[id] ?? FILLER_META[rawId];
    return {
      index,
      id,
      kind,
      title: str(r.title, str(r.name, weapon?.name ?? passive?.name ?? filler?.title ?? rawId)),
      desc: str(r.desc, str(r.description, weapon?.desc ?? passive?.desc ?? filler?.desc ?? '')),
      icon: str(r.icon, weapon?.icon ?? passive?.icon ?? filler?.icon ?? ''),
      color: weapon?.color ?? passive?.color ?? filler?.color ?? '#cfd6e4',
      rarity,
      levelText,
      evoHint: bool(r.evoHint) || bool(r.evolutionHint) || bool(r.clue),
      rawId,
    };
  });
}

export function readStateEx(state: unknown): StateEx {
  const s = asRec(state);
  const player = asRec(s.player);
  const weapons = normalizeWeapons(s.weapons, s.evolvedWeapons);
  const passives = normalizePassives(s.passives);
  const sd = asRec(s.stardustDetail ?? s.stardustBreakdown);
  const rs = asRec(s.runStats);
  const bossRaw = s.boss ? asRec(s.boss) : null;
  const phase = str(s.phase, 'playing');
  return {
    phase,
    time: num(s.time),
    kills: Math.floor(num(s.kills)),
    level: Math.max(1, Math.floor(num(player.level, num(s.level, 1)))),
    dashCooldown: Math.max(0, num(s.dashCooldown)),
    dashCooldownMax: Math.max(0.1, num(s.dashCooldownMax, 2.2)),
    combo: Math.max(0, Math.floor(num(s.combo))),
    comboTimer: Math.max(0, num(s.comboTimer)),
    comboWindow: Math.max(0.5, num(s.comboWindow, 5)),
    weapons,
    passives,
    choices: normalizeChoices(s.pendingChoices ?? s.choices, weapons, passives),
    rerollsLeft: Math.max(0, Math.floor(num(s.rerollsLeft, num(s.rerolls, 0)))),
    banishesLeft: Math.max(0, Math.floor(num(s.banishesLeft, num(s.banishes, 0)))),
    bladeAngle: num(s.bladeAngle),
    shieldUp: bool(s.shieldUp) || bool(player.shield) || bool(player.shieldUp),
    boss: bossRaw
      ? {
          hp: Math.max(0, num(bossRaw.hp)),
          maxHp: Math.max(1, num(bossRaw.maxHp, num(bossRaw.hp, 1))),
          phase: String(num(bossRaw.phase, 1)),
          name: str(bossRaw.name, '星蚀巨像'),
        }
      : null,
    minAlive: Math.floor(num(s.minAlive)),
    stardust: {
      kills: Math.floor(num(sd.kills)),
      survival: Math.floor(num(sd.survival)),
      elites: Math.floor(num(sd.elites)),
      boss: Math.floor(num(sd.boss)),
      skips: Math.floor(num(sd.skips)),
      bonus: Math.floor(num(sd.bonus)),
      total: Math.floor(num(sd.total, num(s.stardust))),
    },
    runStats: {
      damageTaken: num(rs.damageTaken),
      gemsPicked: Math.floor(num(rs.gemsPicked, num(rs.gems))),
      evolutions: Math.floor(num(rs.evolutions)),
      elitesKilled: Math.floor(num(rs.elitesKilled, num(rs.elites))),
      chestsOpened: Math.floor(num(rs.chestsOpened, num(rs.chests))),
      maxCombo: Math.floor(num(rs.maxCombo, num(s.combo))),
      lowHpKills: Math.floor(num(rs.lowHpKills)),
      lowHpTime: num(rs.lowHpTime),
      bossKillTime: num(rs.bossKillTime),
      revived: bool(rs.revived),
      passivesChosen: Math.floor(num(rs.passivesChosen, passives.length)),
      weaponsUsed: Math.floor(num(rs.weaponsUsed, weapons.length)),
      deathCause: str(rs.deathCause, str(s.deathCause)),
    },
    victory: phase === 'victory' || bool(s.victory) || str(s.result) === 'victory',
    choicesContext: str(s.choicesContext),
    newUnlocks: Array.isArray(s.newUnlocks) ? (s.newUnlocks as number[]) : [],
    newAchievements: Array.isArray(s.newAchievements) ? (s.newAchievements as string[]) : [],
    result: str(s.result),
  };
}

/** 事件防御式读取：§9 新事件 + V1 事件统一形状。 */
export interface EventEx {
  type: string;
  x: number;
  y: number;
  angle: number;
  amount: number;
  damage: number;
  crit: boolean;
  label: string; // 武器/里程碑/成就 id 等
  kind: string; // 敌人 kind / 奖励类型
  elite: boolean;
  radius: number;
  points: { x: number; y: number }[];
  raw: AnyRec;
}

export function readEventEx(ev: unknown): EventEx {
  const r = asRec(ev);
  const pos = asRec(r.pos);
  const dir = asRec(r.dir ?? r.direction);
  let angle = num(r.angle, num(r.direction, NaN));
  if (!Number.isFinite(angle) && (typeof dir.x === 'number' || typeof dir.y === 'number')) {
    angle = Math.atan2(num(dir.y), num(dir.x));
  }
  if (!Number.isFinite(angle)) angle = 0;
  const points = Array.isArray(r.points)
    ? (r.points as unknown[]).map((p) => {
        const pr = asRec(p);
        return { x: num(pr.x), y: num(pr.y) };
      })
    : [];
  return {
    type: str(r.type),
    x: num(pos.x, num(r.x)),
    y: num(pos.y, num(r.y)),
    angle,
    amount: num(r.combo, num(r.count, num(r.value, num(r.amount, num(r.stardust))))),
    damage: num(r.damage),
    crit: bool(r.crit),
    label: normId(str(r.weapon, str(r.id, str(r.title, str(r.name, str(r.label)))))),
    kind: str(r.kind),
    elite: bool(r.elite),
    radius: num(r.radius),
    points,
    raw: r,
  };
}

/** 模拟层可选 API 的防御式调用面（§9）。 */
export interface SimApi {
  chooseOption?: (index: number) => unknown[];
  chooseUpgrade?: (id: string) => unknown[];
  reroll?: () => unknown[];
  banish?: (index: number) => unknown[];
  skip?: () => unknown[];
  adRevive?: () => unknown[];
  reviveWithAd?: () => unknown[];
}

export function weaponLabel(w: WeaponView): string {
  const def = weaponById(w.id);
  const name = def?.name ?? w.id;
  return w.evolved && def?.evoName ? `${def.evoName} ★` : `${name} Lv.${w.level}`;
}

export function passiveLabel(p: PassiveView): string {
  const def = passiveById(p.id);
  return `${def?.name ?? p.id} Lv.${p.level}`;
}

export { WEAPONS, PASSIVES };
export type { Rarity };
