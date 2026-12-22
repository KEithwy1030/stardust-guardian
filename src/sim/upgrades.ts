// 强化池与武器池定义与抽选（DESIGN.md 第 8 节）。效果数值在 config.ts。
// 2026-12-22 好玩版：删射程/经验亲和；Lv.3、Lv.6 给武器三选一；
// 宝箱给稀有三选一。
import type { UpgradeChoice, UpgradeId, WeaponId } from './types';

interface UpgradeDef {
  title: string;
  desc: string;
  maxStacks: number;
}

export const UPGRADES: Record<UpgradeId, UpgradeDef> = {
  damage: { title: '星尘火力', desc: '攻击力 +20%', maxStacks: 8 },
  fireRate: { title: '急速星核', desc: '攻速 +15%', maxStacks: 6 },
  moveSpeed: { title: '疾风轨迹', desc: '移速 +8%', maxStacks: 5 },
  maxHp: { title: '星壳装甲', desc: '血量上限 +25，立即回复 25', maxStacks: 6 },
  regen: { title: '恒星呼吸', desc: '每秒回复 +0.6 血', maxStacks: 5 },
  magnet: { title: '引力场', desc: '磁吸半径 +45%', maxStacks: 4 },
  projectile: { title: '分裂星光', desc: '弹道 +1', maxStacks: 3 },
  pierce: { title: '穿透星芒', desc: '弹道穿透 +1', maxStacks: 3 },
  crit: { title: '致命星辉', desc: '暴击率 +10%', maxStacks: 5 },
  armor: { title: '暗物质镀层', desc: '受到的伤害 ×0.88', maxStacks: 4 },
  heal: { title: '星尘补给', desc: '立即回复 40 点生命', maxStacks: Infinity },
  blades: { title: '环绕星刃', desc: '2 把星刃绕身旋转，接触伤害 18', maxStacks: 1 },
  nova: { title: '新星脉冲', desc: '每 2 秒爆发脉冲，半径 170 伤害 26', maxStacks: 1 },
  chain: { title: '连锁闪电', desc: '每 1.6 秒闪电链，伤害 30 跳 3 个目标', maxStacks: 1 },
};

export const WEAPON_IDS: WeaponId[] = ['blades', 'nova', 'chain'];

// 常规 stat 池 10 种（heal 是填充项，不进常规池）
const POOL: UpgradeId[] = [
  'damage', 'fireRate', 'moveSpeed', 'maxHp', 'regen', 'magnet',
  'projectile', 'pierce', 'crit', 'armor',
];

// 宝箱稀有池：只出构筑核心项
const RARE_POOL: UpgradeId[] = [
  'projectile', 'pierce', 'crit', 'damage', 'fireRate', 'armor',
];

function shuffle<T>(rng: () => number, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function toChoice(
  id: UpgradeId,
  kind: 'stat' | 'weapon',
  stacks: Record<UpgradeId, number>,
): UpgradeChoice {
  return {
    id,
    kind,
    title: UPGRADES[id].title,
    desc: UPGRADES[id].desc,
    stacks: id === 'heal' ? 0 : stacks[id],
    maxStacks: UPGRADES[id].maxStacks,
  };
}

function drawFromPool(
  rng: () => number,
  pool: UpgradeId[],
  stacks: Record<UpgradeId, number>,
  count: number,
): UpgradeChoice[] {
  const available = shuffle(
    rng,
    pool.filter((id) => stacks[id] < UPGRADES[id].maxStacks),
  );
  return available.slice(0, count).map((id) => toChoice(id, 'stat', stacks));
}

function fillWithHeal(
  choices: UpgradeChoice[],
  stacks: Record<UpgradeId, number>,
): UpgradeChoice[] {
  while (choices.length < 3) choices.push(toChoice('heal', 'stat', stacks));
  return choices;
}

// 常规 stat 三选一：随机抽 3 个不同的；已叠满的不再出现；不足用 heal 填充
export function drawChoices(
  rng: () => number,
  stacks: Record<UpgradeId, number>,
): UpgradeChoice[] {
  return fillWithHeal(drawFromPool(rng, POOL, stacks, 3), stacks);
}

// 宝箱稀有三选一：只从稀有池抽；稀有池叠满后用常规池补位，再不足 heal
export function drawRareChoices(
  rng: () => number,
  stacks: Record<UpgradeId, number>,
): UpgradeChoice[] {
  const choices = drawFromPool(rng, RARE_POOL, stacks, 3);
  if (choices.length < 3) {
    const rest = drawFromPool(
      rng,
      POOL.filter((id) => !choices.some((c) => c.id === id)),
      stacks,
      3 - choices.length,
    );
    choices.push(...rest);
  }
  return fillWithHeal(choices, stacks);
}

// 武器三选一（Lv.3 / Lv.6）：未拥有的武器全列出；不足 3 个用 stat 补位，
// 武器全拥有时退化为常规 stat 三选一
export function drawWeaponChoices(
  rng: () => number,
  stacks: Record<UpgradeId, number>,
  owned: WeaponId[],
): UpgradeChoice[] {
  const unowned = WEAPON_IDS.filter((id) => !owned.includes(id));
  if (unowned.length === 0) return drawChoices(rng, stacks);
  const choices = unowned.map((id) => toChoice(id, 'weapon', stacks));
  if (choices.length < 3) {
    choices.push(...drawFromPool(rng, POOL, stacks, 3 - choices.length));
  }
  return fillWithHeal(choices, stacks);
}
