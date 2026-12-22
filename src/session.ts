// Session：main.ts 组装、注入场景与 UI 的唯一接线对象。
import type { Sim, SimEvent } from './sim/types';
import type { AudioEngine } from './ui/audio';
import type { Hud } from './ui/hud';
import type { Input } from './ui/input';
import type { Panels } from './ui/panels';

export interface Session {
  sim: Sim | null;
  paused: boolean;
  runId: number;

  input: Input;
  audio: AudioEngine;
  hud: Hud;
  panels: Panels;

  startRun(): void;
  /** 提交升级选择（id 含武器 id，故用 string）。 */
  choose(id: string): void;
  togglePause(force?: boolean): void;
  dispatchEvents(events: SimEvent[]): void;

  fxHandler: ((events: SimEvent[]) => void) | null;
  runStartHandler: (() => void) | null;
  titleHandler: (() => void) | null;
}
