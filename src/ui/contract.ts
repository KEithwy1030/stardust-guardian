// 画面层对新契约的结构类型与归一化。
// 模拟层并行改造中，字段形状以任务书契约为准；这里做防御式读取，
// weapons/milestones/事件的细字段无论模拟层怎么命名，画面层都能消费。
import type { GameState, SimEvent } from '../sim/types';

export interface MetaOptions {
  damageMul: number;
  hpBonus: number;
  magnetMul: number;
  startXp: number;
  revive: boolean;
  damageTakenMul: number;
  freeStartUpgrade: boolean;
}

export type EnemyKindEx = 'chaser' | 'brute' | 'charger' | 'splitter' | 'small';

export interface WeaponView {
  id: string; // blades | nova | chain | 其他
  level: number;
  evolved: boolean;
}

export interface MilestoneView {
  id: string;
  title: string;
  done: boolean;
}

/** 里程碑定义（结算清单与下一个目标用；模拟层给了标题就用模拟层的）。 */
export const MILESTONE_DEFS: { id: string; title: string }[] = [
  { id: 'survive60', title: '存活 60 秒' },
  { id: 'survive120', title: '存活 120 秒' },
  { id: 'survive180', title: '存活 180 秒' },
  { id: 'survive240', title: '存活 240 秒' },
  { id: 'kills50', title: '单局击杀 50' },
  { id: 'kills100', title: '单局击杀 100' },
  { id: 'kills200', title: '单局击杀 200' },
  { id: 'level5', title: '达到 Lv.5' },
  { id: 'level8', title: '达到 Lv.8' },
  { id: 'level10', title: '达到 Lv.10' },
];

export const WEAPON_NAMES: Record<string, string> = {
  blades: '旋转星刃',
  nova: '星尘新星',
  chain: '连锁星电',
};

type AnyRec = Record<string, unknown>;

function asRec(v: unknown): AnyRec {
  return v && typeof v === 'object' ? (v as AnyRec) : {};
}
function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

/** state 的新字段统一从这里读，缺失时给安全默认值。 */
export interface StateEx {
  phase: string;
  dashCooldown: number; // 剩余秒数（>0 冷却中）
  dashCooldownMax: number;
  combo: number;
  comboTimer: number; // 连杀剩余秒数
  stardust: number; // 本局已赚星尘
  weapons: WeaponView[];
  bladeAngle: number;
  milestones: MilestoneView[];
}

export function readStateEx(state: GameState): StateEx {
  const s = asRec(state);
  return {
    phase: str(s.phase, 'playing'),
    dashCooldown: Math.max(0, num(s.dashCooldown)),
    dashCooldownMax: Math.max(0.1, num(s.dashCooldownMax, num(s.dashCooldownTotal, 2.2))),
    combo: Math.max(0, Math.floor(num(s.combo))),
    comboTimer: Math.max(0, num(s.comboTimer)),
    stardust: Math.max(0, Math.floor(num(s.stardust))),
    weapons: (() => {
      const evolved = new Set(
        Array.isArray(s.evolvedWeapons) ? (s.evolvedWeapons as string[]) : [],
      );
      return normalizeWeapons(s.weapons).map((w) => ({
        ...w,
        evolved: w.evolved || evolved.has(w.id),
      }));
    })(),
    bladeAngle: num(s.bladeAngle),
    milestones: normalizeMilestones(s.milestones),
  };
}

export function normalizeWeapons(raw: unknown): WeaponView[] {
  const out: WeaponView[] = [];
  const push = (id: string, level: number, evolved: boolean) => {
    if (!id) return;
    out.push({ id, level: Math.max(1, Math.floor(level) || 1), evolved });
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') push(item, 1, false);
      else {
        const r = asRec(item);
        push(
          str(r.id, str(r.kind, str(r.type, str(r.name)))),
          num(r.level, num(r.stacks, num(r.tier, 1))),
          r.evolved === true || r.evolution === true || num(r.tier) >= 2,
        );
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, v] of Object.entries(raw as AnyRec)) {
      if (typeof v === 'number') {
        if (v > 0) push(id, v, false);
      } else if (v === true) push(id, 1, false);
      else {
        const r = asRec(v);
        const level = num(r.level, num(r.stacks, 0));
        if (level > 0 || r.owned === true) {
          push(id, level || 1, r.evolved === true || num(r.tier) >= 2);
        }
      }
    }
  }
  return out;
}

export function normalizeMilestones(raw: unknown): MilestoneView[] {
  const doneIds = new Set<string>();
  const titles = new Map<string, string>();
  const ingest = (id: string, title: string, done: boolean) => {
    if (!id) return;
    if (title) titles.set(id, title);
    if (done) doneIds.add(id);
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') ingest(item, '', true);
      else {
        const r = asRec(item);
        ingest(
          str(r.id, str(r.key)),
          str(r.title, str(r.name, str(r.desc))),
          r.done === true || r.achieved === true || r.unlocked === true || r.completed === true,
        );
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, v] of Object.entries(raw as AnyRec)) {
      if (v === true) ingest(id, '', true);
      else {
        const r = asRec(v);
        ingest(id, str(r.title, str(r.name)), r.done === true || r.achieved === true);
      }
    }
  }
  // 以定义表为清单骨架，模拟层多给的里程碑追加在后
  const views: MilestoneView[] = MILESTONE_DEFS.map((d) => ({
    id: d.id,
    title: titles.get(d.id) ?? d.title,
    done: doneIds.has(d.id),
  }));
  for (const id of doneIds) {
    if (!views.some((v) => v.id === id)) {
      views.push({ id, title: titles.get(id) ?? id, done: true });
    }
  }
  return views;
}

/** 事件的防御式读取：新事件字段名未定，统一在这里取。 */
export interface EventEx {
  type: string;
  x: number;
  y: number;
  angle: number; // 方向角（tideWarning/dash）
  amount: number; // combo 数 / 星尘数等
  label: string; // 里程碑/武器/奖励文案
  elite: boolean;
  kind: string;
}

export function readEventEx(ev: SimEvent): EventEx {
  const r = asRec(ev);
  const pos = asRec(r.pos);
  const dir = asRec(r.dir ?? r.direction);
  let angle = num(r.angle, num(r.direction, NaN));
  if (!Number.isFinite(angle) && (typeof dir.x === 'number' || typeof dir.y === 'number')) {
    angle = Math.atan2(num(dir.y), num(dir.x));
  }
  if (!Number.isFinite(angle)) angle = 0;
  return {
    type: str(r.type),
    x: num(pos.x, num(r.x)),
    y: num(pos.y, num(r.y)),
    angle,
    amount: num(r.combo, num(r.count, num(r.value, num(r.amount, num(r.stardust))))),
    label: str(r.title, str(r.name, str(r.label, str(r.weapon, str(r.id))))),
    elite: r.elite === true,
    kind: str(r.kind),
  };
}

export function weaponLabel(w: WeaponView): string {
  const name = WEAPON_NAMES[w.id] ?? w.id;
  return w.evolved ? `${name}·进化` : `${name} Lv.${w.level}`;
}
