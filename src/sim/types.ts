// 《星尘守卫》V2 模拟层契约类型。数值来源 DESIGN-V2.md，契约语义见 ARCHITECTURE.md 第 5 节。
// 画面层只读 state、只收事件、只发输入；不许写模拟状态。

export type Vec = { x: number; y: number };
// 'choice' = NPC 抉择暂停（与 levelup 同机制：step 不推进，等 applyChoice）
export type Phase = 'playing' | 'levelup' | 'choice' | 'dying' | 'dead' | 'victory';

export type EnemyKind =
  | 'chaser' | 'skitter' | 'brute' | 'charger' | 'splitter'
  | 'spitter' | 'aegis' | 'summoner' | 'small' | 'boss';

export type WeaponId =
  | 'cannon' | 'blades' | 'nova' | 'chain'
  | 'comets' | 'scatter' | 'gravity' | 'meteor';

export type PassiveId = 'amp' | 'haste' | 'spread' | 'split' | 'crit' | 'field';

export type CharacterId = 'guardian' | 'cometHunter' | 'gravityPriest' | 'berserker';
export type DifficultyId = 'standard' | 'surge' | 'eclipse';
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface InputState { moveX: number; moveY: number; dash: boolean; }

// 商店加成全集（画面层按商店层数算好传入，模拟层只消费倍率/加值）
export interface ShopBonus {
  damageMul?: number;      // 星尘火力，默认 1
  hpBonus?: number;        // 星壳体魄，默认 0
  moveSpeedMul?: number;   // 疾风轨迹，默认 1
  magnetMul?: number;      // 引力亲和，默认 1
  xpMul?: number;          // 悟性，默认 1
  cooldownMul?: number;    // 急速星核·外，默认 1
  critBonus?: number;      // 致命星辉·外，默认 0（加到暴击率）
  damageTakenMul?: number; // 暗物质镀层，默认 1
  regen?: number;          // 恒星呼吸，血/秒，默认 0
}

// 跨局累计统计（解锁链/成就判定用，画面层持久化后传入）
export interface LifetimeStats {
  kills?: number; gems?: number; elites?: number; chests?: number;
  evolutions?: number; evolvedWeapons?: WeaponId[]; clears?: number;
  lowHpKills?: number; // 血量<20% 状态下累计击杀
  charactersCleared?: CharacterId[];
  bestSurvival?: number; // 单局最长存活秒
  bestLevel?: number;
  bestRunKills?: number;
  bestCombo?: number;
}

export interface MetaOptions {
  characterId?: CharacterId;          // 默认 guardian
  difficultyId?: DifficultyId;        // 默认 standard
  startWeaponId?: WeaponId;           // 默认角色起始武器（解锁 #12 后可自选）
  shop?: ShopBonus;
  reviveCount?: number;               // 商店复活次数，默认 0
  rerolls?: number;                   // 每局重随次数，默认 1
  banishes?: number;                  // 每局放逐次数，默认 0
  freeChoices?: number;               // 开局免费三选一次数（先行者），默认 0
  startChest?: boolean;               // 开局宝箱节点：开局脚边刷一个宝箱
  unlockedWeapons?: WeaponId[];       // 默认初始 4 把
  unlockedPassives?: PassiveId[];     // 默认初始 4 件
  unlockedIds?: number[];             // 已解锁链编号（1..30），判定去重用
  achievementsDone?: string[];        // 已达成成就 id
  lifetime?: LifetimeStats;
  presetWeaponIds?: WeaponId[];       // 预设方案：选项权重 +30%
  presetPassiveIds?: PassiveId[];
  shockwaveUpgraded?: boolean;        // 解锁 #19：冲击波半径 520
  guardianAwakened?: boolean;         // 解锁 #27：护盾间隔 12s
  endless?: boolean;                  // 解锁 #29：无尽模式，Boss 后不结算
  firstRun?: boolean;                 // 首局：星尘 +60 加成（runCount 缺失时兼作减压回退）
  runCount?: number;                  // 开局前已打局数（0=首局）：前 3 局减压 1/0.5/0.25，≥3 正常
  events?: boolean;                   // 剧情/NPC/随机事件，默认开；关掉做 A/B 平衡对照
  // V1 兼容（旧画面层仍可能传；与 shop 同时给时相乘/相加）
  damageMul?: number; hpBonus?: number; magnetMul?: number;
  startXp?: number; revive?: boolean; damageTakenMul?: number;
  freeStartUpgrade?: boolean;
  // 测试/预设钩子（正常游戏不用）：开局构筑与时钟跳转
  debugBuild?: { weapons?: { id: WeaponId; level: number; evolved?: boolean }[]; passives?: { id: PassiveId; level: number }[] };
  debugStartTime?: number;
}

// ===== 构筑状态 =====
export interface WeaponState {
  id: WeaponId;
  level: number;        // 1..5，进化后仍为 5
  evolved: boolean;
  cooldownLeft: number; // 距下次触发秒（blades/gravity 进化常驻为 0）
  cooldownTotal: number;
}
export interface PassiveState { id: PassiveId; level: number; } // level = 层数

export type OptionKind = 'weapon' | 'passive' | 'filler' | 'evolution';
export interface ChoiceOption {
  kind: OptionKind;
  id: string;           // WeaponId | PassiveId | 'heal' | 'stardust' | 'xpBoost'
  title: string;
  desc: string;
  level: number;        // 当前等级/层数（新拿为 0）
  nextLevel: number;    // 选后等级（进化为 5，填充为 0）
  isNew: boolean;
  rarity: Rarity;
  evoHint: boolean;     // 能凑进化配方（进化线索角标）
  // 武器选项真实数值差（upgrades.weaponOption 按 sim 实际曲线填；被动/填充/进化缺省）
  damageFrom?: number; damageTo?: number; damageDelta?: number;
  cooldownFrom?: number; cooldownTo?: number; cooldownDelta?: number;
  countFrom?: number; countTo?: number;
  rangeFrom?: number; rangeTo?: number;
}

// V1 兼容别名
export type UpgradeChoice = ChoiceOption;
export type UpgradeId = string;

export interface PlayerStats {
  damageMul: number;    // 当前全部伤害倍率（被动×商店×角色×残血，动态）
  cooldownMul: number;  // 当前全部冷却倍率
  rangeMul: number;
  critChance: number;
  critDamageMul: number;
  moveSpeed: number;    // 当前移速 px/s
  magnetRadius: number;
}

// ===== 实体状态 =====
export interface PlayerState {
  pos: Vec; vel: Vec;
  hp: number; maxHp: number;
  level: number; xp: number; xpNext: number;
  radius: number;
  facing: number;
  invulnUntil: number;
  shield: boolean;      // 守卫星尘护盾存在
  stats: PlayerStats;
}

export interface EnemyState {
  id: number; kind: EnemyKind;
  pos: Vec; vel: Vec;
  hp: number; maxHp: number;
  radius: number;
  flashUntil: number;
  elite: boolean;
  charging: boolean;    // charger 蓄力 / Boss 冲锋蓄力（画预警）
  shieldAngle: number;  // aegis 盾朝向（弧度），其余为 facing
  facing: number;
  slowUntil: number;    // 星环圣域减速截止
}

export type ProjectileKind = 'star' | 'pellet' | 'comet' | 'smallComet';
export interface ProjectileState {
  id: number; kind: ProjectileKind;
  pos: Vec; vel: Vec; radius: number; angle: number;
}
export interface EnemyProjectileState {
  id: number; pos: Vec; vel: Vec; radius: number; damage: number;
}
export interface GemState { id: number; pos: Vec; value: number; big: boolean; }
export interface ChestState { id: number; pos: Vec; }
export interface WellState { id: number; pos: Vec; radius: number; evolved: boolean; }
export interface MeteorState { id: number; pos: Vec; radius: number; explodeAt: number; }
export interface HazardState {
  id: number; kind: 'acid' | 'bossRing';
  pos: Vec; radius: number; explodeAt: number; damage: number;
}

export interface BossState {
  enemyId: number; hp: number; maxHp: number;
  phase: number;        // 1 正常 / 2 半血（引力坍缩加入）/ 3 狂暴（<25%）
  skill: string;        // 当前/上一个技能 id：summon|charge|barrage|collapse|''
}

export interface StardustDetail {
  kills: number; survival: number; elites: number;
  boss: number; skips: number; bonus: number; total: number;
}

export interface RunStats {
  damageTaken: number;
  gemsPicked: number;
  evolutions: number;
  evolvedWeapons: WeaponId[];
  elitesKilled: number;
  chestsOpened: number;
  maxCombo: number;
  lowHpKills: number;       // 血<20% 时击杀数
  lowHpTime: number;        // 血<10% 累计秒
  lowHpStreak: number;      // 血<10% 连续秒
  bossKillTime: number;     // Boss 击杀耗时秒，未杀为 -1
  revived: boolean;
  weaponsUsed: WeaponId[];
  passivesTaken: number;
  deathCause: string;       // contact|bullet|acid|charge|''
  spawnedTotal: number;     // 本局总刷怪数（计数对账：kills <= spawnedTotal）
  shockwaveKills: number;   // 冲击波击杀（不计入连杀，防自喂循环）
}

// NPC 抉择（events.ts 定义文案；state.pendingEventChoice 是 UI 渲染的唯一真相源）
export interface EventChoiceOption { id: string; label: string; desc: string; }
export interface PendingEventChoice {
  id: string;           // NPC id：'merchant' | 'wounded'
  title: string;
  text: string;
  options: EventChoiceOption[];
}
// 限时拾取点（星尘喷泉）：UI 按 pos/radius 画光柱，expiresAt 为 sim 秒
export interface EventPickupState {
  kind: 'fountain'; pos: Vec; radius: number; expiresAt: number;
}

export interface GameState {
  phase: Phase;
  time: number;
  kills: number;
  player: PlayerState;
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  enemyProjectiles: EnemyProjectileState[];
  gems: GemState[];
  chests: ChestState[];
  wells: WellState[];
  meteors: MeteorState[];
  hazards: HazardState[];
  pendingChoices: ChoiceOption[] | null;
  choicesContext: 'levelup' | 'chest' | 'free' | null;
  pendingEventChoice: PendingEventChoice | null; // phase='choice' 时非空
  eventPickup: EventPickupState | null;          // 星尘喷泉拾取点
  doubleXpUntil: number;                         // 双倍经验截止 sim 秒（0=无，HUD 画倒计时）
  rerollsLeft: number;
  banishesLeft: number;
  dashCooldown: number;
  dashCooldownMax: number;
  combo: number;
  comboTimer: number;
  comboShockwaveNext: number; // 下一次冲击波连杀阈值
  weapons: WeaponState[];
  passives: PassiveState[];
  evolvedWeapons: WeaponId[]; // V1 兼容
  bladeAngle: number;
  minAlive: number;           // 当前保底存活量
  boss: BossState | null;
  result: 'victory' | 'defeat' | null;
  stardust: number;           // 本局星尘总计（实时）
  stardustDetail: StardustDetail;
  milestones: string[];       // V1 兼容里程碑 id
  runStats: RunStats;
  newUnlocks: number[];       // 本局新触发解锁编号（结算时定格）
  newAchievements: string[];
}

// ===== 事件 =====
export type SimEvent =
  | { type: 'weaponFired'; weapon: WeaponId; pos: Vec; angle: number }
  | { type: 'fire'; pos: Vec; angle: number } // V1 兼容（星尘炮开火）
  | { type: 'hit'; enemyId: number; pos: Vec; damage: number; crit: boolean; weapon: string }
  | { type: 'kill'; enemyId: number; kind: EnemyKind; pos: Vec; elite: boolean }
  | { type: 'gemPickup'; pos: Vec; value: number }
  | { type: 'levelup'; level: number; choices: ChoiceOption[] }
  | { type: 'choiceMade'; option: ChoiceOption }
  | { type: 'hurt'; damage: number; hp: number; angle: number; cause: string }
  | { type: 'shieldBlock'; pos: Vec }
  | { type: 'death'; survivalTime: number; kills: number; level: number }
  | { type: 'victory'; survivalTime: number; kills: number; level: number }
  | { type: 'dash'; pos: Vec; angle: number }
  | { type: 'tideWarning'; direction: number; sides: number }
  | { type: 'ringWarning'; count: number }
  | { type: 'eliteWarning' } // 精英提前 2.5 秒预警
  | { type: 'eliteSpawn'; enemyId: number; pos: Vec; kind: EnemyKind }
  | { type: 'eliteKill'; enemyId: number; kind: EnemyKind; pos: Vec; killTime: number }
  | { type: 'chest'; id: number; pos: Vec }
  | { type: 'chestOpen'; pos: Vec; reward: 'evolution' | 'rare'; weapon: string }
  | { type: 'evolution'; weapon: WeaponId }
  | { type: 'vacuumStart'; gemCount: number }
  | { type: 'comboMilestone'; combo: number }
  | { type: 'comboShockwave'; pos: Vec; radius: number; combo: number }
  | { type: 'milestone'; id: string }
  | { type: 'bossWarning' }
  | { type: 'bossSpawn'; enemyId: number; pos: Vec }
  | { type: 'bossPhase'; phase: number }
  | { type: 'bossSkill'; skill: string; pos: Vec }
  | { type: 'bossKill'; killTime: number }
  | { type: 'meteorWarning'; pos: Vec; radius: number }
  | { type: 'meteorHit'; pos: Vec; radius: number }
  | { type: 'nova'; pos: Vec; radius: number }
  | { type: 'chain'; points: Vec[] }
  | { type: 'revive'; pos: Vec }
  | { type: 'adReviveOffer' } // 商店复活耗尽后的死亡：画面层弹激励视频复活
  | { type: 'unlockProgress'; unlockId: number }
  | { type: 'achievement'; achievementId: string; title: string; reward: number }
  // 剧情/NPC/随机事件（events.ts）：story/eventWarning/randomEvent 顶部横幅展示几秒；
  // choice 弹抉择面板（同时 phase='choice' 暂停，state.pendingEventChoice 同内容）；
  // choiceResolved.text 为结果 toast 文案，auto=true 表示 UI 超时未选、sim 兜底选了默认项。
  | { type: 'story'; id: string; title: string; text: string }
  | { type: 'choice'; id: string; title: string; text: string; options: EventChoiceOption[] }
  | { type: 'choiceResolved'; id: string; optionId: string; text: string; auto: boolean }
  | { type: 'eventWarning'; id: string; title: string; text: string }
  | { type: 'randomEvent'; id: string; title: string; text: string; pos?: Vec }
  | { type: 'eventPickup'; kind: 'fountain'; pos: Vec };

export interface Sim {
  readonly state: GameState;
  step(dt: number, input: InputState): SimEvent[];
  chooseOption(index: number): SimEvent[];
  reroll(): SimEvent[];
  banish(index: number): SimEvent[];
  skip(): SimEvent[];
  /** 广告复活（画面层看完广告后调）：回 60% 血 + 清屏冲击波。仅 dying 阶段有效。 */
  adRevive(): SimEvent[];
  /** NPC 抉择：phase='choice' 时传 options[].id，应用代价/收益并恢复 playing。 */
  applyChoice(id: string): SimEvent[];
  chooseUpgrade(id: string): SimEvent[]; // V1 兼容别名
}
