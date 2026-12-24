// V2 静态目录：武器/被动/角色/难度/商店/解锁链/成就/进化/敌人图鉴。
// 数值与文案逐字照 DESIGN-V2.md §2/§4/§5/§6，改数值先改规格。
// id 为画面层规范 id；模拟层若用别名，contract.ts 的别名表负责归一。
// 数值单数据源：被动 desc/上限、角色血量移速、难度倍率、进化数值、护盾秒数
// 一律引 sim/config，本文件只留名称/图标/颜色/解锁位，禁止再抄一份数值。
import {
  CHARACTERS as SIM_CHARACTERS,
  DIFFICULTIES as SIM_DIFFICULTIES,
  GUARDIAN_SHIELD_SECONDS,
  PASSIVES as SIM_PASSIVES,
} from '../sim/config';

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary' | 'evolution';

export const RARITY_COLOR: Record<Rarity, string> = {
  common: '#cfd6e4',
  rare: '#4da3ff',
  epic: '#b45dff',
  legendary: '#ffd75d',
  evolution: '#ffd75d',
};
export const RARITY_NAME: Record<Rarity, string> = {
  common: '普通',
  rare: '稀有',
  epic: '史诗',
  legendary: '传说',
  evolution: '进化',
};

export interface WeaponDef {
  id: string;
  name: string;
  en: string;
  icon: string; // 素材清单键
  color: string;
  desc: string;
  evoPassive: string | null; // 进化所需被动 id
  evoName: string | null;
  evoDesc: string | null;
  clue: string | null; // 图鉴进化线索
  unlockId: number | null; // 解锁链编号，null = 初始可用
}

export const WEAPONS: WeaponDef[] = [
  {
    id: 'cannon', name: '星尘炮', en: 'Stardust Cannon', icon: 'icon-weapon-cannon',
    color: '#6ee7ff', desc: '朝最近敌人连射星弹，穿透成串。',
    evoPassive: 'split', evoName: '超新星炮',
    evoDesc: null,
    clue: '炮口在等一面能把光分开的镜子。', unlockId: null,
  },
  {
    id: 'blades', name: '环绕星刃', en: 'Orbit Blades', icon: 'icon-weapon-blades',
    color: '#8ef3ff', desc: '星刃绕身旋转，切割贴身怪群，强击退。',
    evoPassive: 'spread', evoName: '星环圣域',
    evoDesc: null,
    clue: '刃圈渴望更大的疆域。', unlockId: null,
  },
  {
    id: 'nova', name: '新星脉冲', en: 'Nova Pulse', icon: 'icon-weapon-nova',
    color: '#ffd75d', desc: '以自身为中心周期爆发，推开并伤害一圈。',
    evoPassive: 'haste', evoName: '恒星心跳',
    evoDesc: null,
    clue: '心跳若能再快一些，星星就不会熄灭。', unlockId: null,
  },
  {
    id: 'chain', name: '连锁闪电', en: 'Chain Lightning', icon: 'icon-weapon-chain',
    color: '#b45dff', desc: '打最近敌人并跳跃传导。',
    evoPassive: 'crit', evoName: '天罚雷暴',
    evoDesc: null,
    clue: '雷霆只垂青致命的一击。', unlockId: null,
  },
  {
    id: 'comets', name: '追踪彗星', en: 'Homing Comets', icon: 'icon-weapon-comets',
    color: '#7dffb2', desc: '发射追踪彗星，命中小范围爆炸。',
    evoPassive: 'amp', evoName: '彗星风暴',
    evoDesc: null,
    clue: '彗星的尾巴里藏着第二颗彗星，只差一面增幅的镜。', unlockId: 1,
  },
  {
    id: 'scatter', name: '霰射星簇', en: 'Scatter Cluster', icon: 'icon-weapon-scatter',
    color: '#ff9d5c', desc: '朝怪群方向扇形喷射，近距离糊脸。无进化，靠数值与数量堆叠。',
    evoPassive: null, evoName: null, evoDesc: null, clue: null, unlockId: 4,
  },
  {
    id: 'gravity', name: '引力井', en: 'Gravity Well', icon: 'icon-weapon-gravity',
    color: '#9d5dff', desc: '在怪最密处生成黑洞，吸怪 + 持续伤害。',
    evoPassive: 'field', evoName: '事件视界',
    evoDesc: null,
    clue: '当引力强到连光都逃不掉，井就成了视界。', unlockId: 7,
  },
  {
    id: 'meteor', name: '陨星雨', en: 'Meteor Rain', icon: 'icon-weapon-meteor',
    color: '#ff7847', desc: '随机陨星砸向怪群，大范围高伤。无进化，靠数值与数量堆叠。',
    evoPassive: null, evoName: null, evoDesc: null, clue: null, unlockId: 10,
  },
];

export interface PassiveDef {
  id: string;
  name: string;
  icon: string;
  color: string;
  desc: string; // 每层效果
  max: number;
  unlockId: number | null;
  rarity: Rarity;
}

export const PASSIVES: PassiveDef[] = [
  { id: 'amp', name: '增幅镜片', icon: 'icon-passive-amplify', color: '#ffd75d', desc: SIM_PASSIVES.amp.desc, max: SIM_PASSIVES.amp.max, unlockId: null, rarity: 'rare' },
  { id: 'haste', name: '急速星核', icon: 'icon-passive-haste', color: '#6ee7ff', desc: SIM_PASSIVES.haste.desc, max: SIM_PASSIVES.haste.max, unlockId: null, rarity: 'rare' },
  { id: 'spread', name: '扩散透镜', icon: 'icon-passive-diffuse', color: '#4da3ff', desc: SIM_PASSIVES.spread.desc, max: SIM_PASSIVES.spread.max, unlockId: null, rarity: 'rare' },
  { id: 'split', name: '分裂棱镜', icon: 'icon-passive-split', color: '#b45dff', desc: SIM_PASSIVES.split.desc, max: SIM_PASSIVES.split.max, unlockId: 6, rarity: 'epic' },
  { id: 'crit', name: '致命星辉', icon: 'icon-passive-crit', color: '#ff5d8f', desc: SIM_PASSIVES.crit.desc, max: SIM_PASSIVES.crit.max, unlockId: 2, rarity: 'epic' },
  { id: 'field', name: '引力场', icon: 'icon-passive-magnet', color: '#7dffb2', desc: SIM_PASSIVES.field.desc, max: SIM_PASSIVES.field.max, unlockId: null, rarity: 'rare' },
];

export interface CharacterDef {
  id: string;
  name: string;
  en: string;
  sprite: string; // 素材清单键
  startWeapon: string;
  rule: string; // 规则一句话
  stats: string; // 基础修正
  unlockId: number | null;
  unlockText: string;
  color: string;
}

export const CHARACTERS: CharacterDef[] = [
  {
    id: 'guardian', name: '守卫', en: 'Guardian', sprite: 'player-guardian',
    startWeapon: 'cannon', rule: `星尘护盾：每 ${GUARDIAN_SHIELD_SECONDS} 秒获得一层护盾，抵挡一次任意伤害`,
    stats: `血量 ${SIM_CHARACTERS.guardian.hp} · 移速 ${SIM_CHARACTERS.guardian.speed}`, unlockId: null, unlockText: '默认解锁', color: '#6ee7ff',
  },
  {
    id: 'cometHunter', name: '彗星猎手', en: 'Comet Hunter', sprite: 'player-hunter',
    startWeapon: 'comets', rule: '动能：移动中全部冷却 ×0.75，冲刺冷却减半',
    stats: `血量 ${SIM_CHARACTERS.cometHunter.hp} · 移速 ${SIM_CHARACTERS.cometHunter.speed}`, unlockId: 9, unlockText: '单局击杀 900', color: '#7dffb2',
  },
  {
    id: 'gravityPriest', name: '引力祭司', en: 'Gravity Priest', sprite: 'player-priest',
    startWeapon: 'gravity', rule: '宝石即弹药：每拾取 1 颗宝石，对周围敌人造成伤害；磁吸 +60%',
    stats: `血量 ${SIM_CHARACTERS.gravityPriest.hp} · 移速 ${SIM_CHARACTERS.gravityPriest.speed}`, unlockId: 17, unlockText: '单局拾取宝石 1500', color: '#9d5dff',
  },
  {
    id: 'berserker', name: '残星狂徒', en: 'Ember Berserker', sprite: 'player-berserker',
    startWeapon: 'scatter', rule: '残星：每缺失 10% 血量伤害 +9%（上限 +81%），回复减半',
    stats: `血量 ${SIM_CHARACTERS.berserker.hp} · 移速 ${SIM_CHARACTERS.berserker.speed}`, unlockId: 24, unlockText: '血量 <20% 状态下累计击杀 200', color: '#ff7847',
  },
];

export interface DifficultyDef {
  id: string;
  name: string;
  desc: string;
  stardustMul: number;
  unlockId: number | null;
  unlockText: string;
  color: string;
}

export const DIFFICULTIES: DifficultyDef[] = [
  { id: 'standard', name: '标准', desc: `刷怪 ×${SIM_DIFFICULTIES.standard.spawnMul} · 星尘 ×${SIM_DIFFICULTIES.standard.stardustMul}`, stardustMul: SIM_DIFFICULTIES.standard.stardustMul, unlockId: null, unlockText: '默认解锁', color: '#6ee7ff' },
  { id: 'surge', name: '狂潮', desc: `刷怪 ×${SIM_DIFFICULTIES.surge.spawnMul} · 敌血 ×${SIM_DIFFICULTIES.surge.hpMul} · 星尘 ×${SIM_DIFFICULTIES.surge.stardustMul}`, stardustMul: SIM_DIFFICULTIES.surge.stardustMul, unlockId: 14, unlockText: '单局存活 5:00', color: '#ffd75d' },
  { id: 'eclipse', name: '星蚀', desc: `刷怪 ×${SIM_DIFFICULTIES.eclipse.spawnMul} · 敌血 ×${SIM_DIFFICULTIES.eclipse.hpMul} · 星尘 ×${SIM_DIFFICULTIES.eclipse.stardustMul}`, stardustMul: SIM_DIFFICULTIES.eclipse.stardustMul, unlockId: 21, unlockText: '标准难度击杀 Boss', color: '#ff5d8f' },
];

export interface ShopNodeDef {
  id: string;
  name: string;
  icon: string; // emoji 兜底 / 图标键
  desc: string; // 每层效果
  max: number;
  basePrice: number;
  unlockId: number | null; // 非空 = 解锁链上架位，未解锁显示剪影
  unlockText?: string;
}

/** 层价 = 基础价 × 1.65^(层数−1)，四舍五入到 5（§5.2）。 */
export function shopPrice(def: ShopNodeDef, currentLevel: number): number {
  const raw = def.basePrice * Math.pow(1.65, currentLevel);
  return Math.round(raw / 5) * 5;
}

export const SHOP_NODES: ShopNodeDef[] = [
  { id: 'power', name: '星尘火力', icon: '✦', desc: '全部伤害 +4%（乘算）', max: 5, basePrice: 60, unlockId: null },
  { id: 'body', name: '星壳体魄', icon: '♥', desc: '血量上限 +12', max: 5, basePrice: 50, unlockId: null },
  { id: 'speed', name: '疾风轨迹', icon: '➤', desc: '移速 +3%', max: 4, basePrice: 70, unlockId: null },
  { id: 'magnet', name: '引力亲和', icon: '◎', desc: '磁吸半径 +18%', max: 4, basePrice: 45, unlockId: null },
  { id: 'wisdom', name: '悟性', icon: '◆', desc: '宝石经验 +4%', max: 5, basePrice: 80, unlockId: null },
  { id: 'haste', name: '急速星核·外', icon: '◐', desc: '全部冷却 ×0.98', max: 4, basePrice: 110, unlockId: null },
  { id: 'crit', name: '致命星辉·外', icon: '✧', desc: '暴击率 +2%', max: 4, basePrice: 90, unlockId: null },
  { id: 'armor', name: '暗物质镀层', icon: '⬢', desc: '受伤 ×0.96（总减伤上限 40%）', max: 4, basePrice: 100, unlockId: null },
  { id: 'regen', name: '恒星呼吸', icon: '✿', desc: '每秒回复 +0.35 血', max: 4, basePrice: 75, unlockId: null },
  { id: 'revive', name: '星尘复活', icon: '♻', desc: '每局复活 1 次回 50% 血', max: 1, basePrice: 600, unlockId: null },
  { id: 'reroll', name: '命运重随', icon: '⚄', desc: '每局重随 +1（基础 1 次）', max: 3, basePrice: 150, unlockId: 5, unlockText: '累计拾取宝石 600' },
  { id: 'pioneer', name: '先行者', icon: '☄', desc: '开局免费三选一 +1 次', max: 2, basePrice: 400, unlockId: null },
  // 解锁链上架位（第 13–15 个，不计入 12 节点基础盘）
  { id: 'banish', name: '放逐', icon: '✕', desc: '每局放逐 +1（把选项移出本局池）', max: 2, basePrice: 250, unlockId: 11, unlockText: '累计打开 5 个宝箱' },
  { id: 'startChest', name: '开局宝箱', icon: '🎁', desc: '开局直接稀有三选一', max: 1, basePrice: 900, unlockId: 18, unlockText: '狂潮难度存活 4:00' },
  { id: 'doubleFirst', name: '双倍首胜', icon: '×2', desc: '每日首局星尘 ×2', max: 1, basePrice: 500, unlockId: 23, unlockText: '单局击杀 4000' },
];

export type UnlockKind = 'play' | 'rule' | 'shop' | 'info' | 'cosmetic';
export interface UnlockDef {
  id: number;
  condition: string;
  reward: string;
  change: string; // 改变什么打法（cosmetic/info 须明说不改变打法，不许冒充）
  kind: UnlockKind; // play=新武器/被动/角色 rule=新规则/难度 shop=商店上架 info=信息 cosmetic=外观/称号
  wired?: boolean; // false=奖励尚未真接线，追赶排序降权且文案明说
}

export const UNLOCKS: UnlockDef[] = [
  { id: 1, condition: '累计击杀 150', reward: '武器：追踪彗星', change: '不用瞄方向的追踪流派出现', kind: 'play' },
  { id: 2, condition: '单局达到 Lv.8', reward: '被动：致命星辉', change: '暴击流派开启，数字开始跳', kind: 'play' },
  { id: 3, condition: '打开第 1 个宝箱', reward: '图鉴系统', change: '开始追进化配方，选武器有了长线目标', kind: 'info' },
  { id: 4, condition: '单局存活 2:00', reward: '武器：霰射星簇', change: '近身糊脸流派，站位完全不同', kind: 'play' },
  { id: 5, condition: '累计拾取宝石 600', reward: '商店：重随节点上架', change: '构筑容错出现', kind: 'shop' },
  { id: 6, condition: '单局连杀达到 80', reward: '被动：分裂棱镜', change: '数量乘法开启，吃数量武器质变', kind: 'play' },
  { id: 7, condition: '累计击杀 3 只精英', reward: '武器：引力井', change: '聚怪流派，配合范围武器打组合', kind: 'play' },
  { id: 8, condition: '单局存活 3:00', reward: '难度：狂潮（预告）', change: '只是预告，不改变打法；存活 5:00 正式开启狂潮', kind: 'cosmetic' },
  { id: 9, condition: '单局击杀 900', reward: '角色：彗星猎手', change: '移动即攻速，走位变成输出', kind: 'play' },
  { id: 10, condition: '完成第一次进化', reward: '武器：陨星雨', change: '大范围定点爆发，站桩清场流派', kind: 'play' },
  { id: 11, condition: '累计打开 5 个宝箱', reward: '商店：放逐节点上架', change: '池子净化，专精构筑成为可能', kind: 'shop' },
  { id: 12, condition: '单局达到 Lv.18', reward: '起始武器自选', change: '开局构筑方向由玩家定', kind: 'rule' },
  { id: 13, condition: '累计击杀 10 只精英', reward: '精英猎手标记', change: '信息类：精英本就金色辉光，此条是猎手记录，不改变打法', kind: 'info' },
  { id: 14, condition: '单局存活 5:00', reward: '难度：狂潮正式开启', change: '刷星尘的去处', kind: 'rule' },
  { id: 15, condition: '用 3 把不同武器各完成一次进化', reward: '图鉴：进化全线索显示', change: '定向凑配方，不再靠猜', kind: 'info' },
  { id: 16, condition: '累计击杀 8000', reward: '皮肤：守卫·绯红描边', change: '外观类：标题屏守卫名变绯红，不改变打法', kind: 'cosmetic' },
  { id: 17, condition: '单局拾取宝石 1500', reward: '角色：引力祭司', change: '捡宝石从后勤变成武器', kind: 'play' },
  { id: 18, condition: '狂潮难度存活 4:00', reward: '商店：开局宝箱节点上架', change: '开局稀有三选一，节奏前移', kind: 'shop' },
  { id: 19, condition: '单局连杀达到 300', reward: '连杀冲击波强化', change: '连杀变成核心清场手段', kind: 'rule' },
  { id: 20, condition: '累计进化 6 次', reward: '武器槽预设方案', change: '在守卫页勾选预设武器/被动，升级选项出现权重 +30%，执行计划流', kind: 'rule' },
  { id: 21, condition: '标准难度击杀 Boss', reward: '难度：星蚀', change: '终极挑战开启', kind: 'rule' },
  { id: 22, condition: '累计通关 3 次', reward: '皮肤：全角色·星尘流光', change: '外观类：标题屏守卫名变星尘流光色，不改变打法', kind: 'cosmetic' },
  { id: 23, condition: '单局击杀 4000', reward: '商店：双倍首胜节点上架', change: '每日回来的理由', kind: 'shop' },
  { id: 24, condition: '血量 <20% 状态下累计击杀 200', reward: '角色：残星狂徒', change: '残血流派，主动压血换伤害', kind: 'play' },
  { id: 25, condition: '星蚀难度存活 5:00', reward: '图鉴：敌人弱点页', change: '针对性构筑', kind: 'info' },
  { id: 26, condition: '累计打开 25 个宝箱', reward: '宝箱双选', change: '规则类规划中，尚未生效——现在开箱仍是单选，不改变打法', kind: 'rule', wired: false },
  { id: 27, condition: '用 4 个角色各通关一次', reward: '角色：守卫·觉醒', change: '守卫护盾间隔缩短，老角色新打法', kind: 'play' },
  { id: 28, condition: '单局不选任何被动存活 4:00', reward: '称号系统', change: '称号类：标题屏显示「无被动者」，不改变打法', kind: 'cosmetic' },
  { id: 29, condition: '累计击杀 50000', reward: '无尽模式', change: '守卫页可开关无尽：Boss 死后不结算，每 2 分钟再来一只更强的', kind: 'rule' },
  { id: 30, condition: '星蚀难度击杀 Boss', reward: '守卫金色描边 + 专属结算演出', change: '外观类：标题屏守卫名变金色，毕业标记，不改变打法', kind: 'cosmetic' },
];

export interface AchievementDef {
  id: string;
  name: string;
  condition: string;
  reward: number; // 星尘
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'kills100', name: '初露锋芒', condition: '单局击杀 100', reward: 30 },
  { id: 'kills1000', name: '千人斩', condition: '单局击杀 1000', reward: 80 },
  { id: 'kills5000', name: '万军辟易', condition: '单局击杀 5000', reward: 300 },
  { id: 'combo150', name: '连杀大师', condition: '连杀 150', reward: 80 },
  { id: 'combo500', name: '不断之链', condition: '连杀 500', reward: 250 },
  { id: 'chests10', name: '宝箱猎人', condition: '累计开箱 10', reward: 100 },
  { id: 'evolve1', name: '进化者', condition: '完成任意进化', reward: 100 },
  { id: 'evolveAll', name: '全进化图鉴', condition: '6 条进化各完成一次', reward: 500 },
  { id: 'tank', name: '铜墙铁壁', condition: '单局受伤总计 <50 且存活 5:00', reward: 150 },
  { id: 'dance', name: '刀尖起舞', condition: '血量 <10% 存活 30 秒', reward: 150 },
  { id: 'speedrun', name: '速通者', condition: 'Boss 战 45 秒内击杀', reward: 300 },
  { id: 'dragonslayer', name: '屠龙者', condition: '首次击杀 Boss', reward: 200 },
  { id: 'surgeClear', name: '狂潮征服者', condition: '狂潮难度通关', reward: 400 },
  { id: 'eclipseClear', name: '星蚀征服者', condition: '星蚀难度通关', reward: 800 },
  { id: 'allChars', name: '全角色通关', condition: '4 角色各通关一次', reward: 600 },
  { id: 'gemRich', name: '宝石富翁', condition: '单局拾取宝石 2000', reward: 120 },
  { id: 'fullBuild', name: '满级构筑', condition: '单局 4 武器全满级', reward: 200 },
  { id: 'minimalist', name: '极简主义', condition: '单局只用 1 把武器存活 4:00', reward: 200 },
  { id: 'phoenix', name: '不死鸟', condition: '复活后通关', reward: 250 },
  { id: 'eternal', name: '星尘未熄', condition: '累计通关 10 次', reward: 1000 },
];

export interface EnemyCodexDef {
  kind: string;
  name: string;
  sprite: string;
  color: string;
  desc: string;
  weakness: string; // 解锁 #25 后显示
}

export const ENEMY_CODEX: EnemyCodexDef[] = [
  { kind: 'chaser', name: '追击者', sprite: 'enemy-chaser', color: '#ff5d8f', desc: '直线追玩家，怪潮主体。', weakness: '穿透与范围武器一发一片。' },
  { kind: 'skitter', name: '疾行者', sprite: 'enemy-skitter', color: '#ff3d71', desc: '正弦蛇形走位，贴身快攻，逼玩家不能站桩。', weakness: '环绕星刃与脉冲守贴身圈。' },
  { kind: 'brute', name: '重锤者', sprite: 'enemy-brute', color: '#ff7847', desc: '慢速坦克，击退抗性高，压阵型。', weakness: '集火单体：闪电、彗星。' },
  { kind: 'charger', name: '冲锋者', sprite: 'enemy-charger', color: '#c792ff', desc: '停顿蓄力后直线冲刺，看预警线横移躲开。', weakness: '蓄力时是活靶子，陨星雨定点砸。' },
  { kind: 'splitter', name: '分裂者', sprite: 'enemy-splitter', color: '#5dff8f', desc: '死亡分裂 3 只小怪。', weakness: '范围伤害连小怪一起清。' },
  { kind: 'spitter', name: '喷吐者', sprite: 'enemy-spitter', color: '#d8ff5d', desc: '停在远处抛射酸液球，落点有预警圈。', weakness: '贴近它会后退，追踪彗星点名。' },
  { kind: 'aegis', name: '护盾者', sprite: 'enemy-aegis', color: '#7d9bff', desc: '正面弧盾免疫弹道伤害。', weakness: '脉冲、星刃、引力、陨星、闪电照常打。' },
  { kind: 'summoner', name: '召唤者', sprite: 'enemy-summoner', color: '#9d5dff', desc: '保持距离，每 4 秒召唤小怪。', weakness: '优先击杀，追踪与闪电跳跃点名。' },
  { kind: 'boss', name: '星蚀巨像', sprite: 'boss-eclipse', color: '#ff4040', desc: '8:00 降临。召唤护卫、星蚀冲锋、暗星弹幕、引力坍缩。', weakness: '冲锋撞墙眩晕是输出窗口。' },
];

export const weaponById = (id: string): WeaponDef | undefined => WEAPONS.find((w) => w.id === id);
export const passiveById = (id: string): PassiveDef | undefined => PASSIVES.find((p) => p.id === id);
export const characterById = (id: string): CharacterDef =>
  CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
export const difficultyById = (id: string): DifficultyDef =>
  DIFFICULTIES.find((d) => d.id === id) ?? DIFFICULTIES[0];
