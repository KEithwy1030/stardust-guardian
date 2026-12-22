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
  /** 当前角色素材键（player-guardian 等），场景标题/战斗共用。 */
  characterSprite: string;
  /** 后处理质量：auto 按帧率降级，high 全开，low 只留 vignette。 */
  fxQuality: 'auto' | 'high' | 'low';

  input: Input;
  audio: AudioEngine;
  hud: Hud;
  panels: Panels;

  startRun(): void;
  togglePause(force?: boolean): void;
  dispatchEvents(events: SimEvent[]): void;

  fxHandler: ((events: SimEvent[]) => void) | null;
  runStartHandler: (() => void) | null;
  titleHandler: (() => void) | null;
}
