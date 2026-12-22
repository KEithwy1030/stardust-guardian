// 解锁链 30 条 + 成就 20 个（DESIGN-V2 §5.1/§5.3）。
// 模拟层只判定：meta 传 lifetime + 已解锁集，本局 runStats 合并后评估；
// 持久化归画面层。局内达成发 unlockProgress/achievement 事件，结算定格清单。
import type { CharacterId, DifficultyId, LifetimeStats, RunStats, WeaponId } from './types';

export interface ProgressContext {
  characterId: CharacterId;
  difficultyId: DifficultyId;
  survivalTime: number;
  kills: number;
  level: number;
  victory: boolean;
  run: RunStats;
  // 本局构筑快照（判定极简/满级等）
  weaponCount: number;
  weaponsMaxed: number;
  passiveCount: number;
}

export interface MergedStats {
  kills: number; gems: number; elites: number; chests: number;
  evolutions: number; evolvedWeapons: WeaponId[]; clears: number;
  lowHpKills: number; charactersCleared: CharacterId[];
}

export function mergeStats(life: LifetimeStats, ctx: ProgressContext): MergedStats {
  const evolved = new Set<WeaponId>([...(life.evolvedWeapons ?? []), ...ctx.run.evolvedWeapons]);
  const cleared = new Set<CharacterId>(life.charactersCleared ?? []);
  if (ctx.victory) cleared.add(ctx.characterId);
  return {
    kills: (life.kills ?? 0) + ctx.kills,
    gems: (life.gems ?? 0) + ctx.run.gemsPicked,
    elites: (life.elites ?? 0) + ctx.run.elitesKilled,
    chests: (life.chests ?? 0) + ctx.run.chestsOpened,
    evolutions: (life.evolutions ?? 0) + ctx.run.evolutions,
    evolvedWeapons: [...evolved],
    clears: (life.clears ?? 0) + (ctx.victory ? 1 : 0),
    lowHpKills: (life.lowHpKills ?? 0) + ctx.run.lowHpKills,
    charactersCleared: [...cleared],
  };
}

export interface UnlockDef {
  id: number; title: string; reward: string;
  test: (m: MergedStats, c: ProgressContext) => boolean;
}

export const UNLOCKS: UnlockDef[] = [
  { id: 1, title: '累计击杀 12000', reward: '武器：追踪彗星', test: (m) => m.kills >= 12000 },
  { id: 2, title: '单局达到 Lv.16', reward: '被动：致命星辉', test: (_m, c) => c.level >= 16 },
  { id: 3, title: '打开第 1 个宝箱', reward: '图鉴系统', test: (m) => m.chests >= 1 },
  { id: 4, title: '单局存活 4:30', reward: '武器：霰射星簇', test: (_m, c) => c.survivalTime >= 270 },
  { id: 5, title: '累计拾取宝石 12000', reward: '商店：重随节点上架', test: (m) => m.gems >= 12000 },
  { id: 6, title: '单局连杀达到 2500', reward: '被动：分裂棱镜', test: (_m, c) => c.run.maxCombo >= 2500 },
  { id: 7, title: '击杀 12 只精英（累计）', reward: '武器：引力井', test: (m) => m.elites >= 12 },
  { id: 8, title: '单局存活 5:30', reward: '难度：狂潮（预告）', test: (_m, c) => c.survivalTime >= 330 },
  { id: 9, title: '单局击杀 3500', reward: '角色：彗星猎手', test: (_m, c) => c.kills >= 3500 },
  { id: 10, title: '完成第一次进化', reward: '武器：陨星雨', test: (m) => m.evolutions >= 1 },
  { id: 11, title: '累计打开 14 个宝箱', reward: '商店：放逐节点上架', test: (m) => m.chests >= 14 },
  { id: 12, title: '单局达到 Lv.26', reward: '起始武器自选', test: (_m, c) => c.level >= 26 },
  { id: 13, title: '击杀 28 只精英（累计）', reward: '精英猎手标记', test: (m) => m.elites >= 28 },
  { id: 14, title: '单局存活 6:00', reward: '难度：狂潮正式开启', test: (_m, c) => c.survivalTime >= 360 },
  { id: 15, title: '用 3 把不同武器各完成一次进化', reward: '图鉴：进化全线索显示', test: (m) => m.evolvedWeapons.length >= 3 },
  { id: 16, title: '累计击杀 40000', reward: '角色皮肤：守卫·绯红描边', test: (m) => m.kills >= 40000 },
  { id: 17, title: '单局拾取宝石 3200', reward: '角色：引力祭司', test: (_m, c) => c.run.gemsPicked >= 3200 },
  { id: 18, title: '狂潮难度存活 4:00', reward: '商店：开局宝箱节点上架', test: (_m, c) => c.difficultyId === 'surge' && c.survivalTime >= 240 },
  { id: 19, title: '单局连杀达到 3500', reward: '连杀冲击波强化', test: (_m, c) => c.run.maxCombo >= 3500 },
  { id: 20, title: '累计进化 14 次', reward: '武器槽预设方案', test: (m) => m.evolutions >= 14 },
  { id: 21, title: '标准难度击杀 Boss', reward: '难度：星蚀', test: (_m, c) => c.victory && c.difficultyId === 'standard' },
  { id: 22, title: '累计通关 3 次', reward: '角色皮肤：全角色·星尘流光', test: (m) => m.clears >= 3 },
  { id: 23, title: '单局击杀 4500', reward: '商店：双倍首胜节点上架', test: (_m, c) => c.kills >= 4500 },
  { id: 24, title: '血量 <20% 状态下击杀 500（累计）', reward: '角色：残星狂徒', test: (m) => m.lowHpKills >= 500 },
  { id: 25, title: '星蚀难度存活 5:00', reward: '图鉴：敌人弱点页', test: (_m, c) => c.difficultyId === 'eclipse' && c.survivalTime >= 300 },
  { id: 26, title: '累计打开 50 个宝箱', reward: '宝箱双选', test: (m) => m.chests >= 50 },
  { id: 27, title: '用 4 个角色各通关一次', reward: '角色：守卫·觉醒', test: (m) => m.charactersCleared.length >= 4 },
  { id: 28, title: '单局不选任何被动存活 4:00', reward: '成就专属称号系统', test: (_m, c) => c.passiveCount === 0 && c.survivalTime >= 240 },
  { id: 29, title: '累计击杀 80000', reward: '无尽模式', test: (m) => m.kills >= 80000 },
  { id: 30, title: '星蚀难度击杀 Boss', reward: '守卫金色描边 + 专属结算演出', test: (_m, c) => c.victory && c.difficultyId === 'eclipse' },
];

export interface AchievementDef {
  id: string; title: string; reward: number;
  test: (m: MergedStats, c: ProgressContext) => boolean;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'kills100', title: '初露锋芒', reward: 30, test: (_m, c) => c.kills >= 100 },
  { id: 'kills1000', title: '千人斩', reward: 80, test: (_m, c) => c.kills >= 1000 },
  { id: 'kills5000', title: '万军辟易', reward: 300, test: (_m, c) => c.kills >= 5000 },
  { id: 'combo150', title: '连杀大师', reward: 80, test: (_m, c) => c.run.maxCombo >= 2500 },
  { id: 'combo500', title: '不断之链', reward: 250, test: (_m, c) => c.run.maxCombo >= 500 },
  { id: 'chests10', title: '宝箱猎人', reward: 100, test: (m) => m.chests >= 10 },
  { id: 'evolve1', title: '进化者', reward: 100, test: (m) => m.evolutions >= 1 },
  { id: 'evolveAll', title: '全进化图鉴', reward: 500, test: (m) => m.evolvedWeapons.length >= 6 },
  { id: 'ironWall', title: '铜墙铁壁', reward: 150, test: (_m, c) => c.survivalTime >= 300 && c.run.damageTaken < 50 },
  { id: 'knifeDance', title: '刀尖起舞', reward: 150, test: (_m, c) => c.run.lowHpStreak >= 30 },
  { id: 'speedKill', title: '速通者', reward: 300, test: (_m, c) => c.run.bossKillTime >= 0 && c.run.bossKillTime <= 45 },
  { id: 'boss1', title: '屠龙者', reward: 200, test: (_m, c) => c.victory },
  { id: 'surgeClear', title: '狂潮征服者', reward: 400, test: (_m, c) => c.victory && c.difficultyId === 'surge' },
  { id: 'eclipseClear', title: '星蚀征服者', reward: 800, test: (_m, c) => c.victory && c.difficultyId === 'eclipse' },
  { id: 'allChars', title: '全角色通关', reward: 600, test: (m) => m.charactersCleared.length >= 4 },
  { id: 'gems2000', title: '宝石富翁', reward: 120, test: (_m, c) => c.run.gemsPicked >= 2000 },
  { id: 'fullBuild', title: '满级构筑', reward: 200, test: (_m, c) => c.weaponsMaxed >= 4 },
  { id: 'minimalist', title: '极简主义', reward: 200, test: (_m, c) => c.weaponCount === 1 && c.survivalTime >= 240 },
  { id: 'phoenix', title: '不死鸟', reward: 250, test: (_m, c) => c.victory && c.run.revived },
  { id: 'clears10', title: '星尘未熄', reward: 1000, test: (m) => m.clears >= 10 },
];

export function evaluateUnlocks(
  life: LifetimeStats, already: number[], ctx: ProgressContext,
): number[] {
  const m = mergeStats(life, ctx);
  const have = new Set(already);
  return UNLOCKS.filter((u) => !have.has(u.id) && u.test(m, ctx)).map((u) => u.id);
}

export function evaluateAchievements(
  life: LifetimeStats, already: string[], ctx: ProgressContext,
): AchievementDef[] {
  const m = mergeStats(life, ctx);
  const have = new Set(already);
  return ACHIEVEMENTS.filter((a) => !have.has(a.id) && a.test(m, ctx));
}
