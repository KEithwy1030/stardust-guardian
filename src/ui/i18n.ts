// 中英双语统一字典：所有 UI/升级卡/图鉴/结算/分享/剧情文案只从这里取。
// 数值一律引 sim/config（单数据源），文案按 id 映射，不靠 sim 传中文再翻译。
import {
  CHARACTERS as SIM_CHARACTERS,
  DIFFICULTIES as SIM_DIFFICULTIES,
  EVOLVED,
  FAMILY,
  FILLER_EFFECTS,
  GUARDIAN_SHIELD_SECONDS,
  PASSIVE_EFFECTS,
  SKIP_STARDUST,
} from '../sim/config';
import { NPC_EFFECTS, RANDOM_EFFECTS } from '../sim/events';

export type Lang = 'zh' | 'en';
let current: Lang = 'zh';
export const getLang = (): Lang => current;
export function detectLang(saved?: string | null): Lang {
  if (saved === 'zh' || saved === 'en') return saved;
  const nav = typeof navigator !== 'undefined' ? navigator.language || '' : '';
  return nav.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}
export function setLang(lang: Lang): void {
  current = lang;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = lang === 'zh' ? '星尘守卫 Stardust Guardian' : 'Stardust Guardian';
  }
}
const pick = (zh: string, en: string): string => (current === 'zh' ? zh : en);
// 标点按语言：英文模式不许出现全角「：」「「」」「？？？」「（）」
export const colon = (): string => (current === 'zh' ? '：' : ': ');
export const quote = (s: string): string => (current === 'zh' ? `「${s}」` : `"${s}"`);
export const paren = (s: string | number): string => (current === 'zh' ? `（${s}）` : `(${s})`);
export const unknownName = (): string => (current === 'zh' ? '？？？' : '???');

// ---------- 通用 UI ----------
const UI: Record<string, [string, string]> = {
  gameTitle: ['星尘守卫', 'STARDUST'],
  gameSubtitle: ['STARDUST GUARDIAN', 'GUARDIAN'],
  tagline: ['移动走位 · 自动开火 · 拼构筑进化 · 8:00 击杀星蚀巨像', 'Move · Auto-fire · Build & evolve · Kill the Eclipse Colossus at 8:00'],
  start: ['开始守卫', 'START'],
  keyHint: ['WASD/摇杆移动 · 空格/双击冲刺 · 1/2/3 选卡 · Esc 暂停 · M 静音', 'WASD / joystick to move · Space / double-tap to dash · 1/2/3 to pick a card · Esc pause · M mute'],
  navCharacter: ['守卫与难度', 'Guardian & Difficulty'],
  navCharacterSub: ['4 角色 · 3 难度', '4 guardians · 3 difficulties'],
  navShop: ['星尘商店', 'Stardust Shop'],
  navShopSub: ['永久强化', 'Permanent upgrades'],
  navCodex: ['图鉴', 'Codex'],
  navCodexSub: ['武器 · 进化线索', 'Weapons · evolution clues'],
  navUnlocks: ['解锁与成就', 'Unlocks & Achievements'],
  stardust: ['星尘', 'Stardust'],
  kills: ['击杀', 'Kills'],
  dash: ['冲刺', 'Dash'],
  combo: ['连杀', 'combo'],
  best: ['最佳', 'Best'],
  bossName: ['星蚀巨像', 'Eclipse Colossus'],
  shield: ['星尘护盾', 'Stardust shield'],
  mute: ['静音', 'Mute'],
  close: ['关闭', 'Close'],
  unlocksCount: ['解锁', 'Unlocks'],
  cleared: ['已通关', 'Cleared'],
  bestRecord: ['最佳纪录', 'Best record'],
  surviveGoal: ['撑到 8:00，击杀星蚀巨像', 'Survive to 8:00 and kill the Eclipse Colossus'],
  nextUnlock: ['下一解锁', 'Next unlock'],
  allUnlocked: ['解锁链全部完成 ★', 'All unlocks complete ★'],
  difficultyWord: ['难度', ''],
  starting: ['起始', 'Starts with'],
  wins: ['通关', 'Clears'],
  times: ['次', ''],
  notYet: ['尚未出战', 'Not deployed yet'],
  inBattle: ['出战中', 'Selected'],
  preview: ['（预告）', ' (preview)'],
  chooseGuardian: ['选择守卫与难度', 'Choose Guardian & Difficulty'],
  difficulty: ['难度', 'Difficulty'],
  startWeaponPick: ['起始武器自选', 'Choose starting weapon'],
  shopTitle: ['星尘商店', 'Stardust Shop'],
  balance: ['余额', 'Balance'],
  shopNote: ['只给数值的进商店；改变打法的走解锁链。', 'Stats live in the shop; playstyle changes come from unlocks.'],
  maxed: ['已满级 ★', 'MAX ★'],
  codex: ['图鉴', 'Codex'],
  codexLocked: ['🔒 打开第 1 个宝箱后解锁图鉴。<br>进化配方藏在宝箱里。', '🔒 Open your first chest to unlock the codex.<br>Evolution recipes hide in chests.'],
  codexWeapons: ['武器与进化', 'Weapons & Evolutions'],
  evolvedCount: ['已进化', 'evolved'],
  passives: ['被动', 'Passives'],
  enemies: ['敌人', 'Enemies'],
  andWeakness: ['与弱点', ' & Weaknesses'],
  notObtained: ['尚未获得这把武器', 'Weapon not obtained yet'],
  notUnlocked: ['尚未解锁', 'Not unlocked yet'],
  evoForm: ['进化形态', 'Evolved form'],
  evoClue: ['进化线索', 'Evolution clue'],
  recipe: ['配方', 'Recipe'],
  openChest: ['开宝箱', 'open a chest'],
  noEvo: ['无进化形态，靠数值与数量堆叠。', 'No evolution; scales with stats and count.'],
  cap: ['上限', 'max'],
  layers: ['层', 'stacks'],
  weakness: ['弱点', 'Weakness'],
  unlockChain: ['解锁链', 'Unlock Chain'],
  achievements: ['成就', 'Achievements'],
  unlockSection: ['解锁链（⚔/♟/✦ 改变打法 21 条 · ◎/◇ 信息外观 9 条）', 'Unlock chain (21 change your playstyle · 9 info/cosmetic)'],
  achSection: ['成就（只给星尘与展示）', 'Achievements (stardust & bragging rights)'],
  newUnlock: ['新解锁', 'New unlock'],
  achievement: ['成就', 'Achievement'],
  levelUp: ['✦ 升级 ✦', '✦ LEVEL UP ✦'],
  chestReward: ['🎁 宝箱奖励', '🎁 CHEST REWARD'],
  openingPick: ['✦ 开局选择 ✦', '✦ OPENING PICK ✦'],
  reroll: ['重随', 'Reroll'],
  banish: ['放逐', 'Banish'],
  banishHint: ['点一张卡把它放逐出本局选项池', 'Tap a card to banish it from this run'],
  evolution: ['★ 进化', '★ EVOLVE'],
  newWeapon: ['新武器', 'New weapon'],
  newPassive: ['新被动', 'New passive'],
  evoBadge: ['进化线索', 'Evo clue'],
  reviveAdTitle: ['看广告复活？', 'Watch an ad to revive?'],
  reviveShareTitle: ['星尘未熄？', 'The stardust still burns?'],
  reviveAdDesc: ['❤+60% · 💥清屏 · 每局 1 次', '❤+60% · 💥 Shockwave · once per run'],
  reviveShareDesc: ['❤+60% · 💥清屏 · 每局 1 次（分享成功后复活）', '❤+60% · 💥 Shockwave · once per run (share to revive)'],
  reviveAdBtn: ['▶ 看广告复活', '▶ Watch ad & revive'],
  reviveShareBtn: ['分享战绩并复活', 'Share result & revive'],
  giveUp: ['放弃', 'Give up'],
  sharing: ['分享中…', 'Sharing…'],
  victoryHead: ['星尘未熄', 'STARDUST ENDURES'],
  defeatHead: ['星尘熄灭', 'STARDUST FALLEN'],
  newRecord: ['★ 新纪录！★', '★ NEW RECORD! ★'],
  survived: ['存活', 'Survived'],
  level: ['等级', 'Level'],
  noBuild: ['无构筑', 'No build'],
  runStardust: ['本局星尘', 'Run stardust'],
  again: ['再来一局', 'PLAY AGAIN'],
  doubleAd: ['▶ 看广告星尘 ×2', '▶ Watch ad: stardust ×2'],
  doubleShare: ['分享战绩，星尘 ×2', 'Share result: stardust ×2'],
  shareResult: ['分享战绩', 'Share result'],
  downloadCard: ['下载战绩卡', 'Download result card'],
  downloadCardNoShare: ['下载战绩卡（不算分享）', 'Download card (not a share)'],
  toTitle: ['回标题', 'Title'],
  restartHint: ['回车 / 空格重开', 'Enter / Space to restart'],
  paused: ['已暂停', 'PAUSED'],
  resume: ['继续战斗', 'RESUME'],
  resumeHint: ['Esc / P 继续', 'Esc / P to resume'],
  manualCopyTitle: ['自动复制失败，长按/选中下面文案手动复制，复制好点确认', 'Auto-copy failed. Long-press / select the text below to copy it, then confirm.'],
  manualCopyConfirm: ['已复制，确认', 'Copied — confirm'],
  manualCopyStatus: ['请手动复制下面的战绩文案，复制好点「已复制，确认」。', 'Copy the result text below, then tap "Copied — confirm".'],
  shareCancelledRevive: ['已取消分享，未复活/未发奖。可以再点一次重试。', 'Share cancelled — no revive or reward. Tap again to retry.'],
  shareCancelledDouble: ['已取消分享，星尘未翻倍。可以再点一次重试。', 'Share cancelled — stardust not doubled. Tap again to retry.'],
  shareCancelled: ['已取消分享。可以再点一次重试。', 'Share cancelled. Tap again to retry.'],
  cardDownloadedRevive: ['战绩卡已下载。复活仍需点上方分享并分享成功。', 'Card downloaded. Reviving still needs a successful share above.'],
  cardDownloaded: ['战绩卡已下载（下载不算分享，不发奖）。', 'Card downloaded (downloads do not count as shares — no reward).'],
  copiedRevive: ['已复制战绩，去粘贴分享！✦ 复活 ✦', 'Result copied — go paste & share! ✦ REVIVED ✦'],
  manualRevive: ['已确认复制，去粘贴分享！✦ 复活 ✦', 'Copy confirmed — go paste & share! ✦ REVIVED ✦'],
  sharedRevive: ['分享成功！✦ 复活 ✦', 'Shared! ✦ REVIVED ✦'],
  copiedDouble: ['已复制战绩，去粘贴分享！星尘已翻倍 ✦', 'Result copied — go paste & share! Stardust doubled ✦'],
  manualDouble: ['已确认复制，去粘贴分享！星尘已翻倍 ✦', 'Copy confirmed — go paste & share! Stardust doubled ✦'],
  sharedDouble: ['分享成功！星尘已翻倍 ✦', 'Shared! Stardust doubled ✦'],
  copiedShare: ['已复制战绩，去粘贴分享！', 'Result copied — go paste & share!'],
  manualShare: ['已确认复制，去粘贴分享！', 'Copy confirmed — go paste & share!'],
  sharedOk: ['分享成功！', 'Shared!'],
  // 横幅/toast
  tideWarning: ['⚠ 星潮压境！', '⚠ STAR TIDE INCOMING!'],
  ringWarning: ['⚠ 怪潮环形包围！', '⚠ SURROUNDED!'],
  eliteWarning: ['⚠ 精英即将降临 ⚠', '⚠ ELITE INCOMING ⚠'],
  eliteSpawn: ['★ 精英降临 ★', '★ ELITE HAS ARRIVED ★'],
  eliteKillChest: ['🎁 精英击杀，宝箱掉落！', '🎁 Elite slain — chest dropped!'],
  vacuum: ['✦ 宝石真空 ✦', '✦ GEM VACUUM ✦'],
  comboKill: ['连杀！', 'combo!'],
  comboWave: ['连杀冲击波！', 'combo shockwave!'],
  bossWarning: ['☠ 星蚀巨像正在降临 ☠', '☠ THE ECLIPSE COLOSSUS APPROACHES ☠'],
  bossEnrage: ['☠ 星蚀巨像狂暴！', '☠ COLOSSUS ENRAGED!'],
  bossCollapse: ['☠ 星蚀巨像引力坍缩！', '☠ GRAVITY COLLAPSE!'],
  unlockToast: ['🔓 解锁', '🔓 Unlocked'],
  reviveBanner: ['✦ 星尘复活！', '✦ REVIVED!'],
  reviveWave: ['✦ 复活！清屏冲击波 ✦', '✦ REVIVED! Shockwave! ✦'],
  recordBanner: ['★ 已超越最佳纪录！', '★ NEW BEST!'],
  evoBanner: ['★ 武器进化 ★', '★ WEAPON EVOLVED ★'],
  evoFallback: ['进化！', 'EVOLVED!'],
  doubleToast: ['✦ 星尘翻倍', '✦ Stardust doubled'],
  shareToast: ['战绩图已下载，文案已复制', 'Result card downloaded, text copied'],
  doubleXpHud: ['✦ 双倍经验', '✦ DOUBLE XP'],
  fountainHud: ['✦ 星尘喷泉', '✦ Stardust Fountain'],
  fountainPicked: [`✦ ❤+${RANDOM_EFFECTS.fountainHeal} ✦+${RANDOM_EFFECTS.fountainDust} 经验+${Math.round(RANDOM_EFFECTS.fountainXpFrac * 100)}%`, `✦ ❤+${RANDOM_EFFECTS.fountainHeal} ✦+${RANDOM_EFFECTS.fountainDust} XP+${Math.round(RANDOM_EFFECTS.fountainXpFrac * 100)}%`],
  deathCause: ['死因', 'Cause of death'],
  nextUnlockGap: ['差多少解锁下一件', 'Next unlock progress'],
  chaseDone: ['已达成，结算解锁！', 'Done — unlocks at settlement!'],
  comebackBonus: ['🎁 下一局开局 +1 重随（首局阵亡补偿，只此一次）', '🎁 Next run starts with +1 reroll (first-run comeback, once only)'],
  presetPick: ['预设方案（解锁#20）：勾选的武器/被动升级出现权重 +30%', 'Loadout preset (#20): ticked weapons/passives appear 30% more'],
  endlessToggle: ['无尽模式（解锁#29）', 'Endless mode (#29)'],
  endlessOn: ['开：Boss 死后不结算，每 2 分钟更强一只', 'ON: no victory settlement, stronger boss every 2 min'],
  endlessOff: ['关：击杀 Boss 正常通关结算', 'OFF: killing the Boss clears the run'],
  titleNoPassive: ['「无被动者」', '"The Passive-less"'],
  shopChaseHead: ['商店追赶', 'Shop chase'],
  achChaseHead: ['最近成就', 'Nearest achievement'],
  alsoChasing: ['再下一件', 'Also chasing'],
  newUnlockTry: ['下一局试试', 'Try next run'],
  cantAffordGap: ['还差', 'short by'],
  comebackPending: ['🎁 下一局 +1 重随待领取', '🎁 +1 reroll waiting for your next run'],
  firstRecord: ['首局纪录 ★', 'First record ★'],
  routeReady: ['选它，开箱即进化！', 'Pick it, then open a chest to evolve!'],
  buildForming: ['构筑成型中…', 'Build forming…'],
  langBtn: ['EN', '中文'],
};
export function t(key: string): string {
  const e = UI[key];
  return e ? pick(e[0], e[1]) : key;
}
export const skipLabel = (): string =>
  pick(`跳过 +${SKIP_STARDUST} 星尘`, `Skip +${SKIP_STARDUST} stardust`);
export const rarityName = (r: string): string =>
  ({
    common: pick('普通', 'Common'), rare: pick('稀有', 'Rare'),
    epic: pick('史诗', 'Epic'), legendary: pick('传说', 'Legendary'),
    evolution: pick('进化', 'Evolution'),
  } as Record<string, string>)[r] ?? r;
export const deathCauseName = (cause: string): string =>
  ({
    contact: pick('被怪潮淹没（接触伤害）', 'Overrun by the horde (contact)'),
    bullet: pick('死于酸液/弹幕', 'Killed by acid / barrage'),
    acid: pick('死于酸液', 'Killed by acid'),
    charge: pick('死于冲锋撞击', 'Killed by a charge'),
  } as Record<string, string>)[cause] ?? pick('星尘熄灭', 'The stardust faded');

// ---------- 武器/被动（数值来自 config） ----------
const WEAPON_TEXT: Record<string, { name: [string, string]; desc: [string, string]; evo: [string, string]; clue: [string, string] | null }> = {
  cannon: { name: ['星尘炮', 'Stardust Cannon'], desc: ['朝最近敌人连射星弹，穿透成串。', 'Rapid star bolts at the nearest enemy, piercing through packs.'], evo: ['超新星炮', 'Supernova Cannon'], clue: ['炮口在等一面能把光分开的镜子。', 'The barrel waits for a mirror that splits light.'] },
  blades: { name: ['环绕星刃', 'Orbit Blades'], desc: ['星刃绕身旋转，切割贴身怪群，强击退。', 'Blades orbit you, shredding anything close with heavy knockback.'], evo: ['星环圣域', 'Star Ring Sanctuary'], clue: ['刃圈渴望更大的疆域。', 'The ring of blades yearns for a wider domain.'] },
  nova: { name: ['新星脉冲', 'Nova Pulse'], desc: ['以自身为中心周期爆发，推开并伤害一圈。', 'Periodic blast centered on you, damaging and pushing back a full ring.'], evo: ['恒星心跳', 'Stellar Heartbeat'], clue: ['心跳若能再快一些，星星就不会熄灭。', 'If the heartbeat quickened, the star would never die.'] },
  chain: { name: ['连锁闪电', 'Chain Lightning'], desc: ['打最近敌人并跳跃传导。', 'Strikes the nearest enemy and arcs to others.'], evo: ['天罚雷暴', 'Wrathstorm'], clue: ['雷霆只垂青致命的一击。', 'Thunder favors the lethal strike.'] },
  comets: { name: ['追踪彗星', 'Homing Comets'], desc: ['发射追踪彗星，命中小范围爆炸。', 'Homing comets that explode on impact.'], evo: ['彗星风暴', 'Comet Storm'], clue: ['彗星的尾巴里藏着第二颗彗星，只差一面增幅的镜。', 'A second comet hides in the tail, waiting for an amplifying mirror.'] },
  scatter: { name: ['霰射星簇', 'Scatter Cluster'], desc: ['朝怪群方向扇形喷射，近距离糊脸。无进化，靠数值与数量堆叠。', 'Fan of pellets toward the pack; brutal up close. No evolution — scales with stats and count.'], evo: ['', ''], clue: null },
  gravity: { name: ['引力井', 'Gravity Well'], desc: ['在怪最密处生成黑洞，吸怪 + 持续伤害。', 'A black hole at the densest pack: pulls enemies in, burns them down.'], evo: ['事件视界', 'Event Horizon'], clue: ['当引力强到连光都逃不掉，井就成了视界。', 'When gravity traps even light, the well becomes a horizon.'] },
  meteor: { name: ['陨星雨', 'Meteor Rain'], desc: ['随机陨星砸向怪群，大范围高伤。无进化，靠数值与数量堆叠。', 'Meteors rain on the pack for huge area damage. No evolution — scales with stats and count.'], evo: ['', ''], clue: null },
};
export const weaponName = (id: string, fb = id): string => {
  const w = WEAPON_TEXT[id]; return w ? pick(w.name[0], w.name[1]) : fb;
};
export const weaponDesc = (id: string, fb = ''): string => {
  const w = WEAPON_TEXT[id]; return w ? pick(w.desc[0], w.desc[1]) : fb;
};
export const weaponEvoName = (id: string, fb = ''): string => {
  const w = WEAPON_TEXT[id]; return w && w.evo[0] ? pick(w.evo[0], w.evo[1]) : fb;
};
export const weaponClue = (id: string, fb = ''): string => {
  const w = WEAPON_TEXT[id]; return w?.clue ? pick(w.clue[0], w.clue[1]) : fb;
};
export function weaponEvoDesc(id: string): string {
  const e = EVOLVED as unknown as Record<string, Record<string, number>>;
  const v = e[id];
  if (!v) return '';
  switch (id) {
    case 'cannon': return pick(`星弹命中爆炸，伤害 ${v.damage}，弹道 ${v.count}，穿透 ${v.pierce}，爆炸半径 ${v.explodeRadius}。`, `Bolts explode on hit: ${v.damage} damage, ${v.count} projectiles, pierce ${v.pierce}, blast radius ${v.explodeRadius}.`);
    case 'blades': return pick(`双圈星刃，伤害 ${v.damage}/次，圈内敌人减速，击退翻倍。`, `Twin blade rings, ${v.damage} damage per hit, slows enemies inside, double knockback.`);
    case 'nova': return pick(`冷却 ${v.cooldown}s，伤害 ${v.damage}，半径 ${v.radius}；每击杀 ${v.healPerKills} 只回 ${v.heal} 血。`, `${v.cooldown}s cooldown, ${v.damage} damage, radius ${v.radius}; heal ${v.heal} every ${v.healPerKills} kills.`);
    case 'chain': return pick(`跳跃 ${v.jumps} 次，伤害 ${v.damage}，冷却 ${v.cooldown}s。`, `Chains ${v.jumps} times, ${v.damage} damage, ${v.cooldown}s cooldown.`);
    case 'comets': return pick(`每次 ${v.count} 颗，伤害 ${v.damage}，爆炸半径 ${v.explodeRadius}；命中分裂小彗星。`, `${v.count} comets per volley, ${v.damage} damage, blast radius ${v.explodeRadius}; splits on hit.`);
    case 'gravity': return pick(`引力井常驻跟随，半径 ${v.radius}，持续伤害 ${v.dps}/秒；残血非精英敌人被直接吞噬。`, `The well follows you: radius ${v.radius}, ${v.dps} DPS; low-HP non-elites are devoured.`);
    default: return '';
  }
}
const PASSIVE_NAME: Record<string, [string, string]> = {
  amp: ['增幅镜片', 'Amplifier Lens'], haste: ['急速星核', 'Haste Core'],
  spread: ['扩散透镜', 'Diffusion Lens'], split: ['分裂棱镜', 'Split Prism'],
  crit: ['致命星辉', 'Lethal Starlight'], field: ['引力场', 'Gravity Field'],
};
export const passiveName = (id: string, fb = id): string => {
  const p = PASSIVE_NAME[id]; return p ? pick(p[0], p[1]) : fb;
};
export function passiveDesc(id: string): string {
  const e = PASSIVE_EFFECTS;
  const o = FAMILY.overload;
  // 卡面说清：哪一系（配谁质变）+ 堆过头的代价。质变进度在路线行（chase.choiceRoute）。
  switch (id) {
    case 'amp': return pick(`【力系·配暴击】全部伤害 ×${e.ampMul}；4层起过载冷却 ×${o.ampCdMul}/层`, `[Power] All damage ×${e.ampMul}; overload 4+: cooldowns ×${o.ampCdMul}/layer`);
    case 'haste': return pick(`【速系·配分裂】全部冷却 ×${e.hasteMul}，移速+${Math.round(e.hasteMovePerLayer * 1000) / 10}%/层；4层起过载伤害 ×${o.hasteDmgMul}/层`, `[Tempo] All cooldowns ×${e.hasteMul}, move +${Math.round(e.hasteMovePerLayer * 1000) / 10}%/layer; overload 4+: damage ×${o.hasteDmgMul}/layer`);
    case 'spread': return pick(`【域系·配引力场】全部范围 ×${e.spreadMul}；4层起过载伤害 ×${o.spreadDmgMul}/层`, `[Domain] All area ×${e.spreadMul}; overload 4+: damage ×${o.spreadDmgMul}/layer`);
    case 'split': return pick(`【速系·配急速】吃数量武器 +1 弹道；代价伤害 ×${o.splitDmgMulPerLayer}/层`, `[Tempo] +1 projectile for count weapons; cost: damage ×${o.splitDmgMulPerLayer}/layer`);
    case 'crit': return pick(`【力系·配增幅】暴击率 +${Math.round(e.critChance * 100)}%，暴伤 +${Math.round(e.critDamage * 100)}%；4层起非暴击 ×${o.critNonCritMul}/层`, `[Power] Crit +${Math.round(e.critChance * 100)}%, crit dmg +${Math.round(e.critDamage * 100)}%; overload 4+: non-crit ×${o.critNonCritMul}/layer`);
    case 'field': return pick(`【域系·配扩散】磁吸 ×${e.fieldMagnetMul}，宝石更快到手；4层起过载移速 ×${o.fieldMoveMul}/层`, `[Domain] Magnet ×${e.fieldMagnetMul}, gems arrive sooner; overload 4+: move speed ×${o.fieldMoveMul}/layer`);
    default: return '';
  }
}
export const fillerText = (id: string): { title: string; desc: string } => {
  const f = FILLER_EFFECTS;
  if (id === 'heal') return { title: pick('星尘补给', 'Stardust Supply'), desc: pick(`回复 ${f.heal} 血`, `Heal ${f.heal} HP`) };
  if (id === 'stardust') return { title: pick('星尘袋', 'Stardust Pouch'), desc: pick(`+${f.stardust} 星尘`, `+${f.stardust} stardust`) };
  return { title: pick('顿悟', 'Insight'), desc: pick(`经验 +${Math.round(f.xpFrac * 100)}% 本级`, `+${Math.round(f.xpFrac * 100)}% of this level's XP`) };
};

// ---------- 角色/难度/商店 ----------
const CHAR_TEXT: Record<string, { name: [string, string]; rule: [string, string]; unlock: [string, string] }> = {
  guardian: { name: ['守卫', 'Guardian'], rule: [`星尘护盾：每 ${GUARDIAN_SHIELD_SECONDS} 秒获得一层护盾，抵挡一次任意伤害`, `Stardust Shield: gain a shield every ${GUARDIAN_SHIELD_SECONDS}s that blocks one hit`], unlock: ['默认解锁', 'Unlocked by default'] },
  cometHunter: { name: ['彗星猎手', 'Comet Hunter'], rule: ['动能：移动中全部冷却 ×0.75，冲刺冷却减半', 'Kinetic: cooldowns ×0.75 while moving, dash cooldown halved'], unlock: ['单局击杀 900', '900 kills in one run'] },
  gravityPriest: { name: ['引力祭司', 'Gravity Priest'], rule: ['宝石即弹药：每拾取 1 颗宝石，对周围敌人造成伤害；磁吸 +60%', 'Gems are ammo: each gem picked up damages nearby enemies; magnet +60%'], unlock: ['单局拾取宝石 1500', 'Pick up 1500 gems in one run'] },
  berserker: { name: ['残星狂徒', 'Ember Berserker'], rule: ['残星：每缺失 10% 血量伤害 +9%（上限 +81%），回复减半', 'Ember: +9% damage per 10% HP missing (max +81%), healing halved'], unlock: ['血量 <20% 状态下累计击杀 200', '200 total kills while below 20% HP'] },
};
export const characterName = (id: string, fb = id): string => {
  const c = CHAR_TEXT[id]; return c ? pick(c.name[0], c.name[1]) : fb;
};
export const characterRule = (id: string, fb = ''): string => {
  const c = CHAR_TEXT[id]; return c ? pick(c.rule[0], c.rule[1]) : fb;
};
export const characterUnlock = (id: string, fb = ''): string => {
  const c = CHAR_TEXT[id]; return c ? pick(c.unlock[0], c.unlock[1]) : fb;
};
export function characterStats(id: string): string {
  const c = (SIM_CHARACTERS as Record<string, { hp: number; speed: number }>)[id];
  if (!c) return '';
  return pick(`血量 ${c.hp} · 移速 ${c.speed}`, `HP ${c.hp} · Speed ${c.speed}`);
}
const DIFF_TEXT: Record<string, { name: [string, string]; unlock: [string, string] }> = {
  standard: { name: ['标准', 'Standard'], unlock: ['默认解锁', 'Unlocked by default'] },
  surge: { name: ['狂潮', 'Surge'], unlock: ['单局存活 5:00', 'Survive 5:00 in one run'] },
  eclipse: { name: ['星蚀', 'Eclipse'], unlock: ['标准难度击杀 Boss', 'Kill the Boss on Standard'] },
};
export const difficultyName = (id: string, fb = id): string => {
  const d = DIFF_TEXT[id]; return d ? pick(d.name[0], d.name[1]) : fb;
};
export const difficultyUnlock = (id: string, fb = ''): string => {
  const d = DIFF_TEXT[id]; return d ? pick(d.unlock[0], d.unlock[1]) : fb;
};
export function difficultyDesc(id: string): string {
  const d = (SIM_DIFFICULTIES as Record<string, { spawnMul: number; hpMul: number; stardustMul: number }>)[id];
  if (!d) return '';
  return pick(
    `刷怪 ×${d.spawnMul}${d.hpMul !== 1 ? ` · 敌血 ×${d.hpMul}` : ''} · 星尘 ×${d.stardustMul}`,
    `Spawns ×${d.spawnMul}${d.hpMul !== 1 ? ` · Enemy HP ×${d.hpMul}` : ''} · Stardust ×${d.stardustMul}`,
  );
}
const SHOP_TEXT: Record<string, { name: [string, string]; desc: [string, string]; unlock?: [string, string] }> = {
  power: { name: ['星尘火力', 'Stardust Power'], desc: ['全部伤害 +4%（乘算）', 'All damage +4% (multiplicative)'] },
  body: { name: ['星壳体魄', 'Star Shell Body'], desc: ['血量上限 +12', 'Max HP +12'] },
  speed: { name: ['疾风轨迹', 'Gale Trail'], desc: ['移速 +3%', 'Move speed +3%'] },
  magnet: { name: ['引力亲和', 'Gravity Affinity'], desc: ['磁吸半径 +18%', 'Magnet radius +18%'] },
  wisdom: { name: ['悟性', 'Wisdom'], desc: ['宝石经验 +4%', 'Gem XP +4%'] },
  haste: { name: ['急速星核·外', 'Haste Core+'], desc: ['全部冷却 ×0.98', 'All cooldowns ×0.98'] },
  crit: { name: ['致命星辉·外', 'Lethal Starlight+'], desc: ['暴击率 +2%', 'Crit chance +2%'] },
  armor: { name: ['暗物质镀层', 'Dark Matter Plating'], desc: ['受伤 ×0.96（总减伤上限 40%）', 'Damage taken ×0.96 (max 40% reduction)'] },
  regen: { name: ['恒星呼吸', 'Stellar Breath'], desc: ['每秒回复 +0.35 血', 'Regenerate +0.35 HP/s'] },
  revive: { name: ['星尘复活', 'Stardust Revive'], desc: ['每局复活 1 次回 50% 血', 'Revive once per run at 50% HP'] },
  reroll: { name: ['命运重随', 'Fate Reroll'], desc: ['每局重随 +1（基础 1 次）', '+1 reroll per run (base 1)'], unlock: ['累计拾取宝石 600', 'Pick up 600 gems total'] },
  pioneer: { name: ['先行者', 'Pioneer'], desc: ['开局免费三选一 +1 次', '+1 free opening pick'] },
  banish: { name: ['放逐', 'Banish'], desc: ['每局放逐 +1（把选项移出本局池）', '+1 banish per run (remove an option from the pool)'], unlock: ['累计打开 5 个宝箱', 'Open 5 chests total'] },
  startChest: { name: ['开局宝箱', 'Opening Chest'], desc: ['开局直接稀有三选一', 'Your opening pick is rare-tier'], unlock: ['狂潮难度存活 4:00', 'Survive 4:00 on Surge'] },
  doubleFirst: { name: ['双倍首胜', 'Double First Win'], desc: ['每日首局星尘 ×2', 'First run each day: stardust ×2'], unlock: ['单局击杀 4000', '4000 kills in one run'] },
};
export const shopName = (id: string, fb = id): string => {
  const s = SHOP_TEXT[id]; return s ? pick(s.name[0], s.name[1]) : fb;
};
export const shopDesc = (id: string, fb = ''): string => {
  const s = SHOP_TEXT[id]; return s ? pick(s.desc[0], s.desc[1]) : fb;
};
export const shopUnlock = (id: string, fb = ''): string => {
  const s = SHOP_TEXT[id]; return s?.unlock ? pick(s.unlock[0], s.unlock[1]) : fb;
};

// ---------- 解锁链/成就/敌人图鉴 ----------
const UNLOCK_EN: Record<number, { cond: string; reward: string; change: string }> = {
  1: { cond: '150 total kills', reward: 'Weapon: Homing Comets', change: 'A no-aim homing build appears' },
  2: { cond: 'Reach Lv.8 in one run', reward: 'Passive: Lethal Starlight', change: 'Crit builds open up; numbers start popping' },
  3: { cond: 'Open your 1st chest', reward: 'Codex system', change: 'Evolution recipes give you a long-term chase' },
  4: { cond: 'Survive 2:00 in one run', reward: 'Weapon: Scatter Cluster', change: 'Point-blank build, completely different positioning' },
  5: { cond: 'Pick up 600 gems total', reward: 'Shop: Reroll node', change: 'Rerolls forgive bad luck' },
  6: { cond: '80 combo in one run', reward: 'Passive: Split Prism', change: 'Projectile count multiplies — count weapons transform' },
  7: { cond: 'Kill 3 elites total', reward: 'Weapon: Gravity Well', change: 'Grouping builds that combo with area weapons' },
  8: { cond: 'Survive 3:00 in one run', reward: 'Difficulty: Surge (preview)', change: 'Preview only, no playstyle change; survive 5:00 to open Surge' },
  9: { cond: '900 kills in one run', reward: 'Guardian: Comet Hunter', change: 'Movement is attack speed; footwork becomes DPS' },
  10: { cond: 'Complete your first evolution', reward: 'Weapon: Meteor Rain', change: 'Huge fixed-point burst; stand-and-clear build' },
  11: { cond: 'Open 5 chests total', reward: 'Shop: Banish node', change: 'Clean the pool; specialist builds become possible' },
  12: { cond: 'Reach Lv.18 in one run', reward: 'Choose starting weapon', change: 'You set the build direction from the start' },
  13: { cond: 'Kill 10 elites total', reward: 'Elite hunter mark', change: 'Info only: elites already glow gold; this is a hunter record' },
  14: { cond: 'Survive 5:00 in one run', reward: 'Difficulty: Surge unlocked', change: 'A place to farm stardust' },
  15: { cond: 'Evolve 3 different weapons', reward: 'Codex: all evolution clues', change: 'Build recipes on purpose, no more guessing' },
  16: { cond: '8000 total kills', reward: 'Skin: Guardian · Crimson Outline', change: 'Cosmetic: crimson name on the title screen, no playstyle change' },
  17: { cond: 'Pick up 1500 gems in one run', reward: 'Guardian: Gravity Priest', change: 'Picking up gems becomes a weapon' },
  18: { cond: 'Survive 4:00 on Surge', reward: 'Shop: Opening Chest node', change: 'Rare opening pick; the pace moves up' },
  19: { cond: '300 combo in one run', reward: 'Combo shockwave upgraded', change: 'Combo becomes your core clear tool' },
  20: { cond: 'Evolve 6 times total', reward: 'Weapon loadout presets', change: 'Tick presets on the Guardian page; they appear 30% more in level-ups' },
  21: { cond: 'Kill the Boss on Standard', reward: 'Difficulty: Eclipse', change: 'The ultimate challenge opens' },
  22: { cond: 'Clear 3 times total', reward: 'Skin: All Guardians · Stardust Flow', change: 'Cosmetic: stardust-flow name color on title, no playstyle change' },
  23: { cond: '4000 kills in one run', reward: 'Shop: Double First Win node', change: 'A reason to come back daily' },
  24: { cond: '200 total kills below 20% HP', reward: 'Guardian: Ember Berserker', change: 'Low-HP build: trade health for damage' },
  25: { cond: 'Survive 5:00 on Eclipse', reward: 'Codex: enemy weakness page', change: 'Build counters for every enemy' },
  26: { cond: 'Open 25 chests total', reward: 'Chest double-pick', change: 'Planned, not live yet — chests are still single-pick' },
  27: { cond: 'Clear once with all 4 guardians', reward: 'Guardian: Awakened', change: 'Guardian shield recharges faster; greedier routes' },
  28: { cond: 'Survive 4:00 with no passives', reward: 'Achievement titles', change: 'Title only: shows on the title screen, no playstyle change' },
  29: { cond: '50000 total kills', reward: 'Endless mode', change: 'Toggle on Guardian page: bosses keep coming every 2 min, stronger' },
  30: { cond: 'Kill the Boss on Eclipse', reward: 'Golden outline + special victory show', change: 'Cosmetic: golden name on title, the graduation mark' },
};
export const unlockCond = (id: number, fb: string): string => (current === 'en' ? UNLOCK_EN[id]?.cond ?? fb : fb);
export const unlockReward = (id: number, fb: string): string => (current === 'en' ? UNLOCK_EN[id]?.reward ?? fb : fb);
export const unlockChange = (id: number, fb: string): string => (current === 'en' ? UNLOCK_EN[id]?.change ?? fb : fb);

const ACH_EN: Record<string, { name: string; cond: string }> = {
  kills100: { name: 'First Blood', cond: '100 kills in one run' },
  kills1000: { name: 'Thousand Slayer', cond: '1000 kills in one run' },
  kills5000: { name: 'Army Breaker', cond: '5000 kills in one run' },
  combo150: { name: 'Combo Master', cond: '150 combo' },
  combo500: { name: 'Unbroken Chain', cond: '500 combo' },
  chests10: { name: 'Chest Hunter', cond: 'Open 10 chests total' },
  evolve1: { name: 'Evolver', cond: 'Complete any evolution' },
  evolveAll: { name: 'All Evolutions', cond: 'Complete all 6 evolutions' },
  tank: { name: 'Iron Wall', cond: 'Take <50 damage and survive 5:00' },
  dance: { name: 'Blade Dancer', cond: 'Survive 30s below 10% HP' },
  speedrun: { name: 'Speedrunner', cond: 'Kill the Boss within 45s of its arrival' },
  dragonslayer: { name: 'Dragonslayer', cond: 'Kill the Boss for the first time' },
  surgeClear: { name: 'Surge Conqueror', cond: 'Clear on Surge' },
  eclipseClear: { name: 'Eclipse Conqueror', cond: 'Clear on Eclipse' },
  allChars: { name: 'All Guardians Clear', cond: 'Clear with all 4 guardians' },
  gemRich: { name: 'Gem Tycoon', cond: 'Pick up 2000 gems in one run' },
  fullBuild: { name: 'Maxed Build', cond: 'Max out 4 weapons in one run' },
  minimalist: { name: 'Minimalist', cond: 'Survive 4:00 with 1 weapon' },
  phoenix: { name: 'Phoenix', cond: 'Clear after reviving' },
  eternal: { name: 'Stardust Eternal', cond: 'Clear 10 times total' },
};
export const achievementName = (id: string, fb: string): string => (current === 'en' ? ACH_EN[id]?.name ?? fb : fb);
export const achievementCond = (id: string, fb: string): string => (current === 'en' ? ACH_EN[id]?.cond ?? fb : fb);

const ENEMY_EN: Record<string, { name: string; desc: string; weakness: string }> = {
  chaser: { name: 'Chaser', desc: 'Runs straight at you; the bulk of the horde.', weakness: 'Piercing and area weapons shred whole lines.' },
  skitter: { name: 'Skitter', desc: 'Sine-wave strafing, fast melee; punishes standing still.', weakness: 'Orbit Blades and Nova guard your inner ring.' },
  brute: { name: 'Brute', desc: 'Slow tank, high knockback resistance, anchors the pack.', weakness: 'Focus single-target: Chain, Comets.' },
  charger: { name: 'Charger', desc: 'Pauses, telegraphs, then dashes in a line. Sidestep the warning.', weakness: 'A sitting duck while charging; drop meteors on it.' },
  splitter: { name: 'Splitter', desc: 'Splits into 3 small ones on death.', weakness: 'Area damage clears the children too.' },
  spitter: { name: 'Spitter', desc: 'Keeps its distance and lobs acid with a warning ring.', weakness: 'It retreats when approached; homing comets snipe it.' },
  aegis: { name: 'Aegis', desc: 'Frontal arc shield blocks projectiles.', weakness: 'Nova, Blades, Gravity, Meteor and Chain still hit.' },
  summoner: { name: 'Summoner', desc: 'Keeps distance, summons small ones every 4s.', weakness: 'Kill it first; homing and chain jumps snipe it.' },
  boss: { name: 'Eclipse Colossus', desc: 'Arrives at 8:00. Summons guards, eclipse charge, dark barrage, gravity collapse.', weakness: 'Its charge into a wall stuns it — your damage window.' },
};
export const enemyName = (kind: string, fb: string): string => (current === 'en' ? ENEMY_EN[kind]?.name ?? fb : fb);
export const enemyDesc = (kind: string, fb: string): string => (current === 'en' ? ENEMY_EN[kind]?.desc ?? fb : fb);
export const enemyWeakness = (kind: string, fb: string): string => (current === 'en' ? ENEMY_EN[kind]?.weakness ?? fb : fb);

// ---------- 剧情 / NPC / 随机事件（游戏 UI：图标+短句+数值，数值引 sim/events 单数据源） ----------
const STORY_TEXT: Record<string, { title: [string, string]; text: [string, string] }> = {
  prologue: { title: ['✦ 序章', '✦ PROLOGUE'], text: ['守住核心，星潮会退。', 'Hold the core. The tide will break.'] },
  tide: { title: ['🌊 第二幕 · 星潮', '🌊 ACT II · STAR TIDE'], text: ['退无可退，往前杀。', 'No retreat. Cut forward.'] },
  preBoss: { title: ['☠ 终幕', '☠ FINALE'], text: ['黑暗里，有东西睁眼了。', 'Something vast opens its eyes.'] },
};
export const storyText = (id: string, title: string, text: string): { title: string; text: string } => {
  const s = STORY_TEXT[id];
  return s ? { title: pick(s.title[0], s.title[1]), text: pick(s.text[0], s.text[1]) } : { title, text };
};

const NPC_TEXT: Record<string, { title: [string, string]; text: [string, string] }> = {
  merchant: { title: ['流浪商人', 'Wandering Merchant'], text: ['「只做一笔生意。」', '"One deal only."'] },
  wounded: { title: ['受伤的守卫者', 'Wounded Guardian'], text: ['「核心……别让它熄了。」', '"The core… don\'t let it die."'] },
};
export const npcText = (id: string, title: string, text: string): { title: string; text: string } => {
  const n = NPC_TEXT[id];
  return n ? { title: pick(n.title[0], n.title[1]), text: pick(n.text[0], n.text[1]) } : { title, text };
};

/** 选项 = 短标签 + 代价/收益 chips（图标+数字），不再写句子。 */
export interface NpcChip { text: string; kind: 'cost' | 'gain' | 'warn' | 'none' }
export interface NpcOptionView { label: string; chips: NpcChip[] }
const pct = (mul: number): string => `${mul >= 1 ? '+' : '-'}${Math.abs(Math.round((mul - 1) * 100))}%`;
export function npcOption(id: string, label: string, _desc: string): NpcOptionView {
  const e = NPC_EFFECTS;
  switch (id) {
    case 'merchant:buy':
      return { label: pick('星核碎片', 'Core Shard'), chips: [
        { text: `✦${e.merchantBuyDust}`, kind: 'cost' },
        { text: `⚔${pct(e.merchantBuyDamageMul)}`, kind: 'gain' },
      ] };
    case 'merchant:blood':
      return { label: pick('护符', 'Charm'), chips: [
        { text: `❤-${e.merchantBloodHp}`, kind: 'cost' },
        { text: pick(`🛡受伤${pct(e.merchantBloodTakenMul)}`, `🛡Taken ${pct(e.merchantBloodTakenMul)}`), kind: 'gain' },
      ] };
    case 'merchant:decline':
      return { label: pick('离开', 'Leave'), chips: [{ text: '—', kind: 'none' }] };
    case 'wounded:rescue':
      return { label: pick('扶起他', 'Help Him'), chips: [
        { text: `❤-${e.woundedRescueHp}`, kind: 'cost' },
        { text: `👟${pct(e.woundedSpeedMul)}`, kind: 'gain' },
        { text: `🧲${pct(e.woundedMagnetMul)}`, kind: 'gain' },
      ] };
    case 'wounded:leave':
      return { label: pick('拿走星尘', 'Take Stardust'), chips: [
        { text: `✦+${e.woundedLeaveDust}`, kind: 'gain' },
        { text: `👹×${e.curseSpawnMul} · ${e.curseSeconds}s`, kind: 'warn' },
      ] };
    default:
      return { label, chips: [] };
  }
}

export function choiceResolvedText(optionId: string, fb: string): string {
  const e = NPC_EFFECTS;
  switch (optionId) {
    case 'merchant:buy': return `⚔${pct(e.merchantBuyDamageMul)}`;
    case 'merchant:blood': return pick(`🛡受伤${pct(e.merchantBloodTakenMul)}`, `🛡Taken ${pct(e.merchantBloodTakenMul)}`);
    case 'merchant:decline': return pick('👋 商人消失', '👋 Merchant gone');
    case 'wounded:rescue': return `👟${pct(e.woundedSpeedMul)} 🧲${pct(e.woundedMagnetMul)}`;
    case 'wounded:leave': return `✦+${e.woundedLeaveDust} ⚠${e.curseSeconds}s`;
    default: return fb;
  }
}

const RANDOM_TEXT: Record<string, { title: [string, string]; warning: [string, string]; text: [string, string] }> = {
  meteorShower: {
    title: ['☄ 陨星雨', '☄ METEOR SHOWER'],
    warning: ['⚠ 引向怪群！', '⚠ Lure it into the pack!'],
    text: [`☄ ${RANDOM_EFFECTS.meteorSeconds}s 砸落！`, `☄ ${RANDOM_EFFECTS.meteorSeconds}s of impact!`],
  },
  fountain: {
    title: ['✦ 星尘喷泉', '✦ STARDUST FOUNTAIN'],
    warning: ['⚠ 附近喷涌', '⚠ Surging nearby'],
    text: [
      `⏱${RANDOM_EFFECTS.fountainSeconds}s ❤+${RANDOM_EFFECTS.fountainHeal} ✦+${RANDOM_EFFECTS.fountainDust} 经验+${Math.round(RANDOM_EFFECTS.fountainXpFrac * 100)}%`,
      `⏱${RANDOM_EFFECTS.fountainSeconds}s ❤+${RANDOM_EFFECTS.fountainHeal} ✦+${RANDOM_EFFECTS.fountainDust} XP+${Math.round(RANDOM_EFFECTS.fountainXpFrac * 100)}%`,
    ],
  },
  hunter: {
    title: ['👹 精英猎手', '👹 ELITE HUNTER'],
    warning: ['⚠ 被盯上了……', '⚠ It is watching you…'],
    text: [`☠ 击杀 → 💎+${RANDOM_EFFECTS.hunterGem} ✦+${RANDOM_EFFECTS.hunterDust}`, `☠ Kill → 💎+${RANDOM_EFFECTS.hunterGem} ✦+${RANDOM_EFFECTS.hunterDust}`],
  },
  doubleXp: {
    title: ['⭐ 星辉共鸣', '⭐ STARLIGHT'],
    warning: ['⚠ 核心变亮……', '⚠ The core brightens…'],
    text: [`经验 ×2 · ${RANDOM_EFFECTS.doubleXpSeconds}s`, `XP ×2 · ${RANDOM_EFFECTS.doubleXpSeconds}s`],
  },
};
export const randomEventText = (
  id: string, title: string, text: string, warning: boolean,
): { title: string; text: string } => {
  const r = RANDOM_TEXT[id];
  if (!r) return { title, text };
  const line = warning ? r.warning : r.text;
  return { title: pick(r.title[0], r.title[1]), text: pick(line[0], line[1]) };
};

// ---------- 结算钩子：具体目标 + 本局 vs 最佳（死亡重开） ----------
const fmtClock = (sec: number): string => {
  const v = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
};
/** 单项对比行：最佳值 + 差多少/超多少；无最佳（首局）显示首局纪录。 */
export function vsBestText(kind: 'time' | 'kills' | 'level', cur: number, best: number | null): string {
  if (best === null) return t('firstRecord');
  const bestText = kind === 'time' ? fmtClock(best) : kind === 'level' ? `Lv.${best}` : String(best);
  const diff = kind === 'time' ? Math.round(cur - best) : cur - best;
  const unit = kind === 'time' ? pick('秒', 's') : kind === 'kills' ? pick('杀', ' kills') : pick('级', ' lv');
  if (diff > 0) return pick(`最佳 ${bestText} · ★ 超越 +${diff}${unit}`, `Best ${bestText} · ★ +${diff}${unit} past it`);
  if (diff < 0) return pick(`最佳 ${bestText} · 差 ${-diff}${unit}`, `Best ${bestText} · ${-diff}${unit} short`);
  return pick(`最佳 ${bestText} · 追平！`, `Best ${bestText} · tied!`);
}
/**
 * 结算目标行（非胜利）：150s 前指向 2:30 翻盘点；之后指向下一个里程碑/破纪录。
 * 附带差多少杀破击杀纪录（有最佳且未破时）。
 */
export function deathGoalText(
  time: number, kills: number, bestTime: number | null, bestKills: number | null,
): string {
  const killGap = bestKills !== null && kills < bestKills
    ? pick(` · 差 ${bestKills - kills} 杀破击杀纪录`, ` · ${bestKills - kills} kills short of your kill record`)
    : '';
  if (time < 150) {
    const left = Math.ceil(150 - time);
    return pick(
      `🎯 再坚持 ${left} 秒 → 2:30 翻盘点（第三把武器成型，清场翻盘）${killGap}`,
      `🎯 Survive ${left}s more → 2:30 turning point (3rd weapon online, tide flips)${killGap}`,
    );
  }
  if (bestTime !== null && time < bestTime) {
    const left = Math.ceil(bestTime - time);
    return pick(
      `🎯 已过翻盘点！再坚持 ${left} 秒破存活纪录（最佳 ${fmtClock(bestTime)}）${killGap}`,
      `🎯 Past the turning point! Survive ${left}s more to break your record (best ${fmtClock(bestTime)})${killGap}`,
    );
  }
  const milestones: [number, string, string][] = [
    [180, '3:00（解锁狂潮预告）', '3:00 (Surge preview unlock)'],
    [300, '5:00（解锁狂潮难度）', '5:00 (Surge difficulty unlock)'],
    [480, '8:00 星蚀巨像', '8:00 Eclipse Colossus'],
  ];
  const next = milestones.find(([sec]) => time < sec);
  if (next) {
    const left = Math.ceil(next[0] - time);
    return pick(
      `🎯 已过翻盘点！再坚持 ${left} 秒 → ${next[1]}${killGap}`,
      `🎯 Past the turning point! Survive ${left}s more → ${next[2]}${killGap}`,
    );
  }
  return pick(`🎯 撑到巨像面前了——下一局击杀它！${killGap}`, `🎯 You reached the Colossus — kill it next run!${killGap}`);
}

// ---------- 结算明细 / 分享 ----------
export const breakdownLabel = (key: string): string =>
  ({
    kills: pick('击杀', 'Kills'), survival: pick('存活', 'Survival'),
    elites: pick('精英', 'Elites'), boss: 'Boss',
    skips: pick('跳过选择', 'Skips'), bonus: pick('保底/首局加成', 'Minimum / first-run bonus'),
  } as Record<string, string>)[key] ?? key;

export interface ShareTextData {
  victory: boolean; timeText: string; kills: number; level: number;
  buildText: string; difficultyName: string; characterName: string;
}
export function buildShareTextI18n(data: ShareTextData, url: string): string {
  if (current === 'zh') {
    return (
      `《星尘守卫》${data.difficultyName}难度 · ${data.characterName} · ` +
      `${data.victory ? '击杀星蚀巨像，星尘未熄！' : `存活 ${data.timeText}`}` +
      ` · 击杀 ${data.kills} · Lv.${data.level} · 构筑：${data.buildText}` +
      `\n你能撑到 8:00 击杀星蚀巨像吗？${url}`
    );
  }
  return (
    `Stardust Guardian · ${data.difficultyName} · ${data.characterName} · ` +
    `${data.victory ? 'Slew the Eclipse Colossus — the stardust endures!' : `Survived ${data.timeText}`}` +
    ` · ${data.kills} kills · Lv.${data.level} · Build: ${data.buildText}` +
    `\nCan you survive to 8:00 and kill the Eclipse Colossus? ${url}`
  );
}
