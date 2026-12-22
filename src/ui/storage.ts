// 局外成长存档：星尘余额、永久强化节点、局数、最佳纪录、静音偏好。
// 模拟层永不碰 localStorage，只在这里。开局由 main 组装 meta 传给 createSim。
import type { MetaOptions } from './contract';

export interface BestRecord {
  time: number;
  kills: number;
  level: number;
}

export type NodeId = 'damage' | 'hp' | 'magnet' | 'startXp' | 'revive';

export interface MetaNodeDef {
  id: NodeId;
  title: string;
  desc: string;
  costs: number[];
}

export const META_NODES: MetaNodeDef[] = [
  { id: 'damage', title: '星尘火力', desc: '攻击 +5%/级', costs: [30, 60, 100] },
  { id: 'hp', title: '星壳体魄', desc: '血量 +10/级', costs: [25, 50, 90] },
  { id: 'magnet', title: '引力核心', desc: '磁吸 +20%/级', costs: [20, 40, 70] },
  { id: 'startXp', title: '开局星辉', desc: '开局经验 +2/级', costs: [40, 80, 140] },
  { id: 'revive', title: '星尘复活', desc: '每局复活一次', costs: [150] },
];

export interface Profile {
  stardust: number;
  nodes: Record<NodeId, number>;
  runs: number;
  best: BestRecord | null;
}

const PROFILE_KEY = 'stardust-guardian:profile';
const BEST_KEY = 'stardust-guardian:best';
const MUTED_KEY = 'stardust-guardian:muted';

function emptyNodes(): Record<NodeId, number> {
  return { damage: 0, hp: 0, magnet: 0, startXp: 0, revive: 0 };
}

export function loadProfile(): Profile {
  const profile: Profile = { stardust: 0, nodes: emptyNodes(), runs: 0, best: null };
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Profile>;
      if (typeof p.stardust === 'number') profile.stardust = Math.max(0, Math.floor(p.stardust));
      if (typeof p.runs === 'number') profile.runs = Math.max(0, Math.floor(p.runs));
      if (p.nodes) {
        for (const def of META_NODES) {
          const v = p.nodes[def.id];
          if (typeof v === 'number') {
            profile.nodes[def.id] = Math.min(def.costs.length, Math.max(0, Math.floor(v)));
          }
        }
      }
      if (p.best && typeof p.best.time === 'number') profile.best = p.best;
    }
    if (!profile.best) profile.best = loadBest();
  } catch {
    // 存储不可用时用空档案
  }
  return profile;
}

export function saveProfile(profile: Profile): void {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    if (profile.best) localStorage.setItem(BEST_KEY, JSON.stringify(profile.best));
  } catch {
    // 静默
  }
}

export function nextCost(profile: Profile, id: NodeId): number | null {
  const def = META_NODES.find((n) => n.id === id)!;
  const lvl = profile.nodes[id];
  return lvl < def.costs.length ? def.costs[lvl] : null;
}

export function nextUnlock(
  profile: Profile,
): { def: MetaNodeDef; level: number; cost: number; lack: number } | null {
  let best: { def: MetaNodeDef; level: number; cost: number; lack: number } | null = null;
  for (const def of META_NODES) {
    const cost = nextCost(profile, def.id);
    if (cost === null) continue;
    const cand = {
      def,
      level: profile.nodes[def.id] + 1,
      cost,
      lack: Math.max(0, cost - profile.stardust),
    };
    if (!best || cand.cost < best.cost) best = cand;
  }
  return best;
}

export function buyNode(profile: Profile, id: NodeId): boolean {
  const cost = nextCost(profile, id);
  if (cost === null || profile.stardust < cost) return false;
  profile.stardust -= cost;
  profile.nodes[id] += 1;
  saveProfile(profile);
  return true;
}

/** 按已购节点组装 createSim 的 meta；前 3 局新手保护（承伤 0.7 + 开局免费三选一）。 */
export function buildMeta(profile: Profile): MetaOptions {
  const rookie = profile.runs < 3;
  return {
    damageMul: 1 + 0.05 * profile.nodes.damage,
    hpBonus: 10 * profile.nodes.hp,
    magnetMul: 1 + 0.2 * profile.nodes.magnet,
    startXp: 2 * profile.nodes.startXp,
    revive: profile.nodes.revive >= 1,
    damageTakenMul: rookie ? 0.7 : 1,
    freeStartUpgrade: rookie,
  };
}

export function loadBest(): BestRecord | null {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BestRecord>;
    if (typeof parsed.time !== 'number') return null;
    return {
      time: parsed.time,
      kills: typeof parsed.kills === 'number' ? parsed.kills : 0,
      level: typeof parsed.level === 'number' ? parsed.level : 1,
    };
  } catch {
    return null;
  }
}

export function saveBest(best: BestRecord): void {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(best));
  } catch {
    // 静默
  }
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
    // 静默
  }
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
