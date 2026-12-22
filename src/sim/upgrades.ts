// 强化池定义与抽选（DESIGN.md 第 8 节）。效果数值在 config.ts 的 UPGRADE_EFFECTS。
import type { UpgradeChoice, UpgradeId } from './types';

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
  range: { title: '远望星瞳', desc: '射程 +15%', maxStacks: 4 },
  xpGain: { title: '星尘亲和', desc: '经验获取 +20%', maxStacks: 4 },
  heal: { title: '星尘补给', desc: '立即回复 40 点生命', maxStacks: Infinity },
};

// 常规池 12 种（heal 是填充项，不进常规池）
const POOL: UpgradeId[] = [
  'damage', 'fireRate', 'moveSpeed', 'maxHp', 'regen', 'magnet',
  'projectile', 'pierce', 'crit', 'armor', 'range', 'xpGain',
];

// 随机抽 3 个不同的；已叠满的不再出现；不足 3 个时空位用 heal 填充
//（可重复出现、可重复选）。
export function drawChoices(
  rng: () => number,
  stacks: Record<UpgradeId, number>,
): UpgradeChoice[] {
  const available = POOL.filter((id) => stacks[id] < UPGRADES[id].maxStacks);
  for (let i = available.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = available[i];
    available[i] = available[j];
    available[j] = tmp;
  }
  const choices: UpgradeChoice[] = available.slice(0, 3).map((id) => ({
    id,
    title: UPGRADES[id].title,
    desc: UPGRADES[id].desc,
    stacks: stacks[id],
    maxStacks: UPGRADES[id].maxStacks,
  }));
  while (choices.length < 3) {
    choices.push({
      id: 'heal',
      title: UPGRADES.heal.title,
      desc: UPGRADES.heal.desc,
      stacks: 0,
      maxStacks: Infinity,
    });
  }
  return choices;
}
