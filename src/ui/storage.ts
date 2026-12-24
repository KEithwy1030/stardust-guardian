// 存档 schema v2（DESIGN-V2 §9）：星尘/商店层数/解锁/成就/纪录/图鉴/预设/设备ID。
// 含 V1 迁移：星尘余额与最佳纪录保留，其余重置。模拟层永不碰 localStorage。
import {
  CHARACTERS,
  DIFFICULTIES,
  PASSIVES,
  SHOP_NODES,
  WEAPONS,
  characterById,
  shopPrice,
  type ShopNodeDef,
} from './catalog';
import type { MetaOptions } from './contract';

export interface BestRecord {
  time: number;
  kills: number;
  level: number;
  victory?: boolean;
}

export interface Counters {
  totalKills: number;
  totalGems: number;
  totalChests: number;
  totalElites: number;
  totalEvolutions: number;
  totalWins: number;
  lowHpKills: number;
  evolvedWeapons: string[];
  winsByCharacter: Record<string, number>;
}

export interface Profile {
  version: 2;
  stardust: number;
  shop: Record<string, number>;
  unlocks: number[];
  achievements: string[];
  records: Record<string, BestRecord>;
  best: BestRecord | null;
  codexWeapons: string[];
  characterId: string;
  difficultyId: string;
  startWeaponId: string | null;
  presets: Record<string, number>[];
  counters: Counters;
  runs: number;
  runCount: number; // 已打局数（与 runs 同步双写）：前 3 局渐进减压按此判定，老存档缺失时由 runs 迁移
  deviceId: string;
  firstDate: string;
  lastDoubleDate: string;
  muted: boolean;
  comebackRerollPending: boolean; // 首局阵亡补偿：下一局开局 +1 重随（待消耗）
  comebackRerollGranted: boolean; // 已发放过（只发一次，不叠加）
  lang: 'zh' | 'en' | null; // null=未选过，按 navigator.language
  endlessOn?: boolean; // 解锁#29 后守卫页开关；关=Boss 死正常结算通关
  fxQuality: 'auto' | 'high' | 'low';
}

const PROFILE_KEY = 'stardust-guardian:profile-v2';
const V1_PROFILE_KEY = 'stardust-guardian:profile';
const V1_BEST_KEY = 'stardust-guardian:best';
const MUTED_KEY = 'stardust-guardian:muted';

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function newDeviceId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `dev-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  }
}

function freshProfile(): Profile {
  return {
    version: 2,
    stardust: 0,
    shop: {},
    unlocks: [],
    achievements: [],
    records: {},
    best: null,
    codexWeapons: [],
    characterId: 'guardian',
    difficultyId: 'standard',
    startWeaponId: null,
    presets: [],
    counters: {
      totalKills: 0, totalGems: 0, totalChests: 0, totalElites: 0,
      totalEvolutions: 0, totalWins: 0, lowHpKills: 0,
      evolvedWeapons: [], winsByCharacter: {},
    },
    runs: 0,
    runCount: 0,
    deviceId: newDeviceId(),
    firstDate: today(),
    lastDoubleDate: '',
    muted: false,
    comebackRerollPending: false,
    comebackRerollGranted: false,
    lang: null,
    fxQuality: 'auto',
  };
}

/** runs/runCount 双写同步：任一合法（有限非负数）取最大值回填两字段，
 *  缺失/损坏/负数按 0，老玩家存档迁移不崩、局数不回退。 */
function syncRunCount(p: Profile): number {
  const valid = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  const n = Math.max(valid(p.runs), valid(p.runCount));
  p.runs = n;
  p.runCount = n;
  return n;
}

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const p = { ...freshProfile(), ...(JSON.parse(raw) as Partial<Profile>) };
      p.version = 2;
      syncRunCount(p); // 老存档无 runCount/值损坏：由 runs 迁移，两字段取合法最大值
      p.counters = { ...freshProfile().counters, ...(p.counters ?? {}) };
      return p;
    }
  } catch {
    /* 损坏存档走迁移/新建 */
  }
  const p = freshProfile();
  try {
    const v1 = localStorage.getItem(V1_PROFILE_KEY);
    if (v1) {
      const old = JSON.parse(v1) as { stardust?: number; best?: BestRecord; runs?: number };
      if (typeof old.stardust === 'number') p.stardust = Math.max(0, Math.floor(old.stardust));
      if (old.best) p.best = old.best;
      if (typeof old.runs === 'number') p.runs = old.runs;
      syncRunCount(p);
    }
    if (!p.best) {
      const bestRaw = localStorage.getItem(V1_BEST_KEY);
      if (bestRaw) p.best = JSON.parse(bestRaw) as BestRecord;
    }
    p.muted = localStorage.getItem(MUTED_KEY) === '1';
    if (p.best) p.records.standard = p.best;
  } catch {
    /* 无 V1 存档 */
  }
  saveProfile(p);
  return p;
}

export function saveProfile(p: Profile): void {
  syncRunCount(p); // main 只自增 runs，落盘时同步 runCount
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
    localStorage.setItem(MUTED_KEY, p.muted ? '1' : '0');
  } catch {
    /* 存储满/隐私模式：静默，游戏继续 */
  }
}

export const hasUnlock = (p: Profile, id: number): boolean => p.unlocks.includes(id);
export const shopLevel = (p: Profile, id: string): number => p.shop[id] ?? 0;

export function nodeVisible(p: Profile, def: ShopNodeDef): boolean {
  return def.unlockId === null || hasUnlock(p, def.unlockId);
}

export function nextPrice(p: Profile, def: ShopNodeDef): number | null {
  const lv = shopLevel(p, def.id);
  return lv >= def.max ? null : shopPrice(def, lv);
}

export function buyNode(p: Profile, id: string): boolean {
  const def = SHOP_NODES.find((n) => n.id === id);
  if (!def || !nodeVisible(p, def)) return false;
  const price = nextPrice(p, def);
  if (price === null || p.stardust < price) return false;
  p.stardust -= price;
  p.shop[id] = shopLevel(p, id) + 1;
  saveProfile(p);
  return true;
}

export function unlockedWeaponIds(p: Profile): string[] {
  return WEAPONS.filter((w) => w.unlockId === null || hasUnlock(p, w.unlockId)).map((w) => w.id);
}
export function unlockedPassiveIds(p: Profile): string[] {
  return PASSIVES.filter((x) => x.unlockId === null || hasUnlock(p, x.unlockId)).map((x) => x.id);
}
export function characterUnlocked(p: Profile, id: string): boolean {
  const c = CHARACTERS.find((x) => x.id === id);
  return !!c && (c.unlockId === null || hasUnlock(p, c.unlockId));
}
export function difficultyUnlocked(p: Profile, id: string): boolean {
  const d = DIFFICULTIES.find((x) => x.id === id);
  return !!d && (d.unlockId === null || hasUnlock(p, d.unlockId));
}

/**
 * 首局阵亡补偿：只在第 1 局结算（死亡）时发放一次，下一局开局 +1 重随。
 * 返回当前是否有待消耗的补偿（结算屏预告用；重复调用不叠加、不重复发放）。
 * runs 在开局时已 +1（main.startRun），故首局结算时 runs===1。
 */
export function grantFirstRunComeback(p: Profile): boolean {
  if (!p.comebackRerollGranted && p.runs === 1) {
    p.comebackRerollGranted = true;
    p.comebackRerollPending = true;
    saveProfile(p);
  }
  return p.comebackRerollPending;
}

/** 组装开局 meta（§9，与模拟层 MetaOptions 逐字对齐）。开局即消耗待发放的补偿重随。 */
export function buildMeta(p: Profile): MetaOptions {
  const lv = (id: string) => shopLevel(p, id);
  const character = characterById(p.characterId);
  const startWeaponId =
    hasUnlock(p, 12) && p.startWeaponId && unlockedWeaponIds(p).includes(p.startWeaponId)
      ? p.startWeaponId
      : character.startWeapon;
  const preset = hasUnlock(p, 20) && p.presets[0] ? Object.keys(p.presets[0]) : [];
  const c = p.counters;
  const comebackBonus = p.comebackRerollPending ? 1 : 0;
  if (comebackBonus) {
    p.comebackRerollPending = false; // 只发一次：开局消耗，main 随后 saveProfile 落盘
    saveProfile(p);
  }
  return {
    characterId: character.id,
    difficultyId: p.difficultyId,
    startWeaponId,
    shop: {
      damageMul: Math.pow(1.04, lv('power')),
      hpBonus: 12 * lv('body'),
      moveSpeedMul: Math.pow(1.03, lv('speed')),
      magnetMul: Math.pow(1.18, lv('magnet')),
      xpMul: Math.pow(1.04, lv('wisdom')),
      cooldownMul: Math.pow(0.98, lv('haste')),
      critBonus: 0.02 * lv('crit'),
      damageTakenMul: Math.max(0.6, Math.pow(0.96, lv('armor'))),
      regen: 0.35 * lv('regen'),
    },
    reviveCount: lv('revive'),
    rerolls: 1 + lv('reroll') + comebackBonus, // 基础 1 + 商店 + 首局补偿（一次性）
    banishes: lv('banish'),
    freeChoices: lv('pioneer'),
    startChest: lv('startChest') > 0,
    unlockedWeapons: unlockedWeaponIds(p),
    unlockedPassives: unlockedPassiveIds(p),
    unlockedIds: [...p.unlocks],
    achievementsDone: [...p.achievements],
    lifetime: {
      kills: c.totalKills,
      gems: c.totalGems,
      elites: c.totalElites,
      chests: c.totalChests,
      evolutions: c.totalEvolutions,
      evolvedWeapons: [...c.evolvedWeapons],
      clears: c.totalWins,
      lowHpKills: c.lowHpKills,
      charactersCleared: Object.keys(c.winsByCharacter).filter((k) => (c.winsByCharacter[k] ?? 0) > 0),
      bestSurvival: p.best?.time ?? 0,
      bestLevel: p.best?.level ?? 0,
      bestRunKills: p.best?.kills ?? 0,
    },
    presetWeaponIds: preset.filter((id) => WEAPONS.some((w) => w.id === id)),
    presetPassiveIds: preset.filter((id) => PASSIVES.some((x) => x.id === id)),
    shockwaveUpgraded: hasUnlock(p, 19),
    guardianAwakened: hasUnlock(p, 27),
    endless: hasUnlock(p, 29) && !!p.endlessOn, // #29 真接线（原硬编码 false，解锁了也开不了）
    firstRun: syncRunCount(p) === 0,
    runCount: p.runCount, // 开局前已打局数（main 在 buildMeta 后才自增）
  };
}

export function doubleFirstAvailable(p: Profile): boolean {
  return shopLevel(p, 'doubleFirst') > 0 && p.lastDoubleDate !== today();
}
export function markDoubleFirstUsed(p: Profile): void {
  p.lastDoubleDate = today();
  saveProfile(p);
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function loadMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTED_KEY, muted ? '1' : '0');
  } catch {
    /* 静默 */
  }
}
