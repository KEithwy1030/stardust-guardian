// Session：main.ts 组装、注入场景与 UI 的唯一接线对象。
// 模拟实例由 main.ts 创建持有；场景只读 state、只收事件；UI 只发输入动作。
import type { Sim, SimEvent, UpgradeId } from './sim/types';
import type { AudioEngine } from './ui/audio';
import type { Hud } from './ui/hud';
import type { Input } from './ui/input';
import type { Panels } from './ui/panels';

export interface Session {
  /** 当前对局的模拟实例；标题界面时为 null。重开 = 换新实例。 */
  sim: Sim | null;
  /** Esc/P/切后台暂停（场景停步进，模拟无感知）。 */
  paused: boolean;
  /** 本局序号，每次 startRun +1，用于作废旧局的延迟回调。 */
  runId: number;

  input: Input;
  audio: AudioEngine;
  hud: Hud;
  panels: Panels;

  /** 开始/重开一局：建新 Sim、清场景池、藏面板、亮 HUD。 */
  startRun(): void;
  /** 提交升级选择（点卡片或按 1/2/3 都走这里）。 */
  choose(id: UpgradeId): void;
  /** 暂停开关（仅对局进行中有效）。 */
  togglePause(force?: boolean): void;
  /** 统一消费模拟事件：场景特效 + 声音 + 面板反应。 */
  dispatchEvents(events: SimEvent[]): void;

  /** GameScene 注册的特效消费回调。 */
  fxHandler: ((events: SimEvent[]) => void) | null;
  /** GameScene 注册的新局重置回调（清精灵池、累加器、相机）。 */
  runStartHandler: (() => void) | null;
}
