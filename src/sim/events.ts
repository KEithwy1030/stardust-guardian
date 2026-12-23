// 《星尘守卫》剧情/NPC/随机事件定义：文案、排期、数值一处定义。
// 效果应用在 sim.ts（需要内部状态）；本文件只产出纯数据，不碰模拟状态。
// 量级对齐 config.ts：玩家 100 血、填充选项回 32 血/+12 星尘、精英 +6 星尘+宝箱、
// 星尘保底 0.95/秒（一局约 500+）。事件收益/代价都压在「一次选择」量级，不改构筑走向。
import type { EventChoiceOption } from './types';

// ---- 三幕故事线（顶部横幅，UI 展示几秒即可，不暂停） ----
export interface StoryDef { id: string; at: number; title: string; text: string; }
export const STORY: StoryDef[] = [
  { id: 'prologue', at: 0.5, title: '序章 · 星尘核心',
    text: '核心熄灭前只剩一句话：守住它，星潮就会退。守卫者，拔剑。' },
  { id: 'tide', at: 180, title: '第二幕 · 星潮',
    text: '星潮漫过防线，核心的光又暗了一分。你退无可退，只能往前杀。' },
  { id: 'preBoss', at: 462, title: '终幕 · 潮声之外',
    text: '潮声忽然停了。有什么巨大的东西，正从黑暗里睁开眼睛。' },
];

// ---- NPC 抉择（暂停模拟，phase='choice'，UI 调 applyChoice(id)） ----
export interface NpcDef {
  id: 'merchant' | 'wounded';
  title: string;
  text: string;
  options: EventChoiceOption[];
  /** UI 长时间不选时的兜底选项（sim 内部按血量再修正 wounded） */
  defaultOptionId: string;
}
export const NPCS: Record<'merchant' | 'wounded', NpcDef> = {
  merchant: {
    id: 'merchant',
    title: '流浪商人',
    text: '披着星图斗篷的人从潮汐里走出来：「守卫者，我只做一笔生意。」',
    options: [
      { id: 'merchant:buy', label: '买下星核碎片', desc: '付出 45 星尘，本局全部伤害 +9%' },
      { id: 'merchant:blood', label: '以血换护符', desc: '付出 18 点生命，本局受到的伤害 -15%' },
      { id: 'merchant:decline', label: '婉拒离开', desc: '什么都不发生，继续战斗' },
    ],
    defaultOptionId: 'merchant:decline',
  },
  wounded: {
    id: 'wounded',
    title: '受伤的守卫者',
    text: '前任守卫者倒在星尘里，抓住你的手：「核心……别让它熄了。」',
    options: [
      { id: 'wounded:rescue', label: '扶起他', desc: '付出 15 点生命，他为你指路：本局移速 +8%、磁吸 +40%' },
      { id: 'wounded:leave', label: '拿走他的星尘', desc: '获得 35 星尘，但怨念引来更强的下一波（60 秒）' },
    ],
    defaultOptionId: 'wounded:rescue',
  },
};
// NPC 效果数值（sim.ts 消费）
export const NPC_EFFECTS = {
  merchantBuyDust: -45, merchantBuyDamageMul: 1.09,
  merchantBloodHp: 18, merchantBloodTakenMul: 0.85,
  woundedRescueHp: 15, woundedSpeedMul: 1.08, woundedMagnetMul: 1.4,
  woundedLeaveDust: 35, curseSeconds: 60, curseMinAlive: 15, curseSpawnMul: 1.2,
};

// ---- 随机事件池（每局抽 2–3 个，避开开局 30 秒与 Boss 战，提前 4 秒预警） ----
export type RandomEventId = 'meteorShower' | 'fountain' | 'hunter' | 'doubleXp';
export interface RandomEventDef {
  id: RandomEventId;
  title: string;
  warning: string; // 预警横幅文案（触发前 4 秒）
  text: string;    // 触发横幅文案
}
export const RANDOM_EVENTS: Record<RandomEventId, RandomEventDef> = {
  meteorShower: {
    id: 'meteorShower', title: '陨星雨',
    warning: '天幕裂开——陨星雨将至，往怪群里引！',
    text: '陨星砸落，星尘四溅！',
  },
  fountain: {
    id: 'fountain', title: '星尘喷泉',
    warning: '附近有星尘喷涌，限时出现。',
    text: '星尘喷泉涌现，20 秒内赶到拾取！',
  },
  hunter: {
    id: 'hunter', title: '精英猎手',
    warning: '有东西在黑暗里盯着你……',
    text: '精英猎手现身——杀了它，奖励丰厚！',
  },
  doubleXp: {
    id: 'doubleXp', title: '星辉共鸣',
    warning: '核心的光在变亮……',
    text: '星辉共鸣：20 秒内经验翻倍！',
  },
};
export const RANDOM_EFFECTS = {
  meteorSeconds: 6, meteorInterval: 0.5, meteorRadius: 115,
  meteorDamageBase: 50, meteorDamagePerSec: 0.35, // 伤害 = base + perSec * 当前秒数
  fountainSeconds: 20, fountainRadius: 76, fountainXpFrac: 0.4, // xpNext 的比例
  fountainHeal: 10, fountainDust: 12,
  hunterHpMul: 1.5, hunterSpeedMul: 1.1, hunterGem: 20, hunterDust: 25,
  doubleXpSeconds: 20,
  warningLead: 4, // 预警提前秒数
};

// ---- 每局排期（开局用 sim 的 rng 一次抽完，确定性不变） ----
export interface EventSchedule {
  merchantAt: number;
  woundedAt: number;
  random: { id: RandomEventId; at: number }[];
}
export function buildEventSchedule(rng: () => number): EventSchedule {
  const merchantAt = 140 + rng() * 60;   // 2:20–3:20
  const woundedAt = 305 + rng() * 70;    // 5:05–6:15
  // 随机事件三阶段窗口（均避开开局 30 秒、Boss 8:00 前留足收尾）
  const windows: [number, number][] = [[75, 145], [205, 285], [355, 425]];
  const count = rng() < 0.4 ? 3 : 2;
  // 洗牌抽事件与窗口
  const pool = Object.keys(RANDOM_EVENTS) as RandomEventId[];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const winIdx = [0, 1, 2];
  for (let i = winIdx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [winIdx[i], winIdx[j]] = [winIdx[j], winIdx[i]];
  }
  const chosenWin = winIdx.slice(0, count).sort((a, b) => a - b);
  const random = chosenWin.map((w, i) => {
    const [lo, hi] = windows[w];
    let at = lo + rng() * (hi - lo);
    // 与 NPC 抉择错开至少 25 秒，不叠弹窗
    if (Math.abs(at - merchantAt) < 25) at = merchantAt + 30;
    if (Math.abs(at - woundedAt) < 25) at = woundedAt + 30;
    return { id: pool[i], at: Math.min(at, 435) };
  });
  return { merchantAt, woundedAt, random };
}
