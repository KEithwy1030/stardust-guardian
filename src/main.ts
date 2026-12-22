// 入口：建 Phaser Game、挂 DOM UI、接线（唯一组装点）。
// Sim 实例在这里创建并注入场景；重开 = 丢弃旧 Sim 建新的。
import Phaser from 'phaser';
import { BootScene } from './scenes/BootScene';
import { GameScene } from './scenes/GameScene';
import type { Session } from './session';
import { createSim } from './sim/sim';
import type { SimEvent, UpgradeId } from './sim/types';
import { AudioEngine } from './ui/audio';
import { Hud } from './ui/hud';
import { Input } from './ui/input';
import { Panels } from './ui/panels';
import { loadBest, saveBest, type BestRecord } from './ui/storage';

const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
const fixedSeed = seedParam !== null && Number.isFinite(Number(seedParam)) ? Number(seedParam) : null;

let best: BestRecord | null = loadBest();

const audio = new AudioEngine();
const hud = new Hud();

let session: Session;

const panels = new Panels({
  onStart: () => {
    audio.unlock();
    audio.click();
    session.startRun();
  },
  onChoose: (id) => session.choose(id),
});

const input = new Input({
  onConfirm: () => {
    if (!session.sim || panels.startVisible || panels.deathVisible) {
      audio.click();
      session.startRun();
    } else if (session.paused) {
      session.togglePause(false);
    }
  },
  onChoose: (index) => {
    const sim = session.sim;
    if (sim && sim.state.phase === 'levelup' && sim.state.pendingChoices?.[index]) {
      session.choose(sim.state.pendingChoices[index].id);
    }
  },
  onPause: () => session.togglePause(),
  onMute: () => toggleMute(),
  onAnyInteraction: () => audio.unlock(),
});

function refreshInputGate(): void {
  const sim = session.sim;
  const active = !!sim && sim.state.phase === 'playing' && !session.paused;
  input.joystickEnabled = active;
  if (!active) input.endJoystick();
}

function startRun(): void {
  session.runId++;
  session.sim = createSim(fixedSeed ?? Date.now());
  session.paused = false;
  panels.hideStart();
  panels.hideLevelUp();
  panels.hideDeath();
  panels.hidePause();
  hud.reset();
  hud.setBest(best);
  hud.show();
  hud.update(session.sim.state);
  session.runStartHandler?.();
  refreshInputGate();
  if (import.meta.env.DEV) {
    (window as unknown as { __sim?: unknown }).__sim = session.sim;
  }
}

function choose(id: UpgradeId): void {
  const sim = session.sim;
  if (!sim || sim.state.phase !== 'levelup') return;
  const events = sim.chooseUpgrade(id);
  audio.confirm();
  dispatchEvents(events);
  // 选完回到 playing 时 pendingChoices 清空（契约语义 4）；不用 phase 比较，避开 TS 窄化
  if (sim.state.pendingChoices === null) panels.hideLevelUp();
  refreshInputGate();
}

function togglePause(force?: boolean): void {
  const sim = session.sim;
  if (!sim || sim.state.phase !== 'playing') return;
  const target = force ?? !session.paused;
  if (target === session.paused) return;
  session.paused = target;
  if (target) panels.showPause();
  else panels.hidePause();
  refreshInputGate();
}

function dispatchEvents(events: SimEvent[]): void {
  session.fxHandler?.(events);
  audio.playEvents(events);
  for (const ev of events) {
    if (ev.type === 'levelup') {
      panels.showLevelUp(ev.choices);
      refreshInputGate();
    } else if (ev.type === 'death') {
      onDeath(ev);
    }
  }
}

function onDeath(ev: Extract<SimEvent, { type: 'death' }>): void {
  const isRecord = !best || ev.survivalTime > best.time;
  if (isRecord) {
    best = { time: ev.survivalTime, kills: ev.kills, level: ev.level };
    saveBest(best);
  }
  hud.setBest(best);
  refreshInputGate();
  // 死亡慢动作 + 渐暗播完再出结算面板
  const runId = session.runId;
  window.setTimeout(() => {
    if (session.runId !== runId) return; // 已重开，旧局回调作废
    panels.showDeath(
      { time: ev.survivalTime, kills: ev.kills, level: ev.level },
      best,
      isRecord,
    );
    audio.panelPop();
    if (isRecord) audio.record();
  }, 1500);
}

session = {
  sim: null,
  paused: false,
  runId: 0,
  input,
  audio,
  hud,
  panels,
  fxHandler: null,
  runStartHandler: null,
  startRun,
  choose,
  togglePause,
  dispatchEvents,
};

// 静音按钮
const muteBtn = document.getElementById('mute-btn') as HTMLButtonElement;
function syncMuteBtn(): void {
  muteBtn.textContent = audio.muted ? '🔇' : '🔊';
}
function toggleMute(): void {
  audio.unlock();
  audio.toggleMute();
  syncMuteBtn();
}
muteBtn.addEventListener('click', toggleMute);
syncMuteBtn();

// 切后台自动暂停
document.addEventListener('visibilitychange', () => {
  if (document.hidden) session.togglePause(true);
});

// 标题界面：星空 + 守卫待机，点开始立刻进游戏
panels.showStart(best);
hud.setBest(best);

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'app',
  backgroundColor: '#070b1a',
  scale: {
    mode: Phaser.Scale.RESIZE,
    width: window.innerWidth,
    height: window.innerHeight,
  },
  render: { antialias: true, pixelArt: false },
  scene: [BootScene, GameScene],
});
game.registry.set('session', session);
