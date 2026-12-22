// 最佳纪录与静音偏好，localStorage 读写（ARCHITECTURE.md 第 7 节）。
// 模拟层永不碰 localStorage，只在这里。

export interface BestRecord {
  time: number; // 存活秒数
  kills: number;
  level: number;
}

const BEST_KEY = 'stardust-guardian:best';
const MUTED_KEY = 'stardust-guardian:muted';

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
    // 存储不可用（隐私模式等）时静默，游戏照常跑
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
    // 同上，静默
  }
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
