// 入口：建 Phaser Game、挂 DOM UI、接线（唯一组装点）。
// 局外成长：profile 存星尘/节点/局数/纪录，开局组装 meta 传 createSim。
import Phaser from 'phaser';
import { BootScene } from './scenes/BootScene';
import { GameScene } from './scenes/GameScene';
import type { Session } from './session';
import { createSim } from './sim/sim';
import type { Sim, SimEvent } from './sim/types';
import { AudioEngine } from './ui/audio';
import { MILESTONE_DEFS, readEventEx, readStateEx, weaponLabel, type MetaOptions } from './ui/contract';
import { Hud } from './ui/hud';
import { Input } from './ui/input';
import { Panels } from './ui/panels';
import {
  buildMeta,
  buyNode,
  loadProfile,
  saveProfile,
  type BestRecord,
} from './ui/storage';

const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
const fixedSeed = seedParam !== null && Number.isFinite(Number(seedParam)) ? Number(seedParam) : null;

const profile = loadProfile();
const audio = new AudioEngine();
const hud = new Hud();

let session: Session;
let recordBrokenThisRun = false;
let stardustBankedThisRun = false;
let levelupShowTimer = 0;

const panels = new Panels({
  onStart: () => {
    audio.unlock();
    audio.click();
    session.startRun();
  },
  onChoose: (id) => session.choose(id),
  onBuy: (id) => {
    audio.unlock();
    if (buyNode(profile, id)) {
      audio.buy();
      panels.showStart(profile);
    }
  },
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
  onDash: () => {
    const sim = session.sim;
    if (sim && readStateEx(sim.state).phase === 'playing' && !session.paused) {
      input.queueDash();
    } else if (!sim || panels.startVisible || panels.deathVisible) {
      // 标题/结算时空格 = 开始
      audio.click();
      session.startRun();
    }
  },
  onChoose: (index) => {
    const sim = session.sim;
    if (sim && readStateEx(sim.state).phase === 'levelup' && sim.state.pendingChoices?.[index]) {
      session.choose(sim.state.pendingChoices[index].id);
    }
  },
  onPause: () => session.togglePause(),
  onMute: () => toggleMute(),
  onAnyInteraction: () => audio.unlock(),
});

function refreshInputGate(): void {
  const sim = session.sim;
  const active = !!sim && readStateEx(sim.state).phase === 'playing' && !session.paused;
  input.joystickEnabled = active;
  if (!active) input.endJoystick();
}

function startRun(): void {
  session.runId++;
  const meta: MetaOptions = buildMeta(profile);
  profile.runs += 1;
  saveProfile(profile);
  const create = createSim as unknown as (seed: number, meta?: MetaOptions) => Sim;
  session.sim = create(fixedSeed ?? Date.now(), meta);
  session.paused = false;
  recordBrokenThisRun = false;
  stardustBankedThisRun = false;
  window.clearTimeout(levelupShowTimer);
  panels.hideStart();
  panels.hideLevelUp();
  panels.hideDeath();
  panels.hidePause();
  hud.reset();
  hud.setBest(profile.best);
  hud.show();
  hud.update(session.sim.state);
  session.runStartHandler?.();
  refreshInputGate();
  // 开局免费三选一（前 3 局）：模拟直接进入 levelup
  const sim = session.sim;
  if (readStateEx(sim.state).phase === 'levelup' && sim.state.pendingChoices) {
    const choices = sim.state.pendingChoices;
    levelupShowTimer = window.setTimeout(() => panels.showLevelUp(choices), 350);
  }
  if (import.meta.env.DEV) {
    (window as unknown as { __sim?: unknown }).__sim = session.sim;
  }
}

function toTitle(): void {
  session.runId++;
  session.sim = null;
  session.paused = false;
  window.clearTimeout(levelupShowTimer);
  panels.hideDeath();
  panels.hideLevelUp();
  panels.hidePause();
  hud.hide();
  hud.reset();
  panels.showStart(profile);
  session.titleHandler?.();
  refreshInputGate();
}

function choose(id: string): void {
  const sim = session.sim;
  if (!sim || readStateEx(sim.state).phase !== 'levelup') return;
  window.clearTimeout(levelupShowTimer);
  const events = sim.chooseUpgrade(id as never);
  audio.confirm();
  dispatchEvents(events);
  if (sim.state.pendingChoices === null) panels.hideLevelUp();
  refreshInputGate();
}

function togglePause(force?: boolean): void {
  const sim = session.sim;
  if (!sim || readStateEx(sim.state).phase !== 'playing') return;
  const target = force ?? !session.paused;
  if (target === session.paused) return;
  session.paused = target;
  if (target) panels.showPause();
  else panels.hidePause();
  refreshInputGate();
}

function dispatchEvents(events: SimEvent[]): void {
  const sim = session.sim;
  if (sim) audio.setCombo(readStateEx(sim.state).combo);
  session.fxHandler?.(events);
  audio.playEvents(events);
  for (const ev of events) {
    const ex = readEventEx(ev);
    switch (ev.type) {
      case 'levelup': {
        // 先播 450ms 爆发再出三选一卡
        const choices = (ev as Extract<SimEvent, { type: 'levelup' }>).choices;
        window.clearTimeout(levelupShowTimer);
        levelupShowTimer = window.setTimeout(() => {
          if (session.sim && readStateEx(session.sim.state).phase === 'levelup') {
            panels.showLevelUp(choices);
          }
        }, 450);
        refreshInputGate();
        break;
      }
      case 'death': {
        onDeath(ev as Extract<SimEvent, { type: 'death' }>);
        break;
      }
      default: {
        if (ex.type === 'tideWarning') hud.showBanner('⚠ 怪潮来袭！', 'tide');
        else if (ex.type === 'eliteSpawn') hud.showBanner('★ 精英出现！', 'elite');
        else if (ex.type === 'milestone') {
          hud.showToast(`🏆 里程碑达成：${MILESTONE_DEFS.find((m) => m.id === ex.label)?.title ?? ex.label ?? '新里程碑'}`);
        } else if (ex.type === 'revive') hud.showBanner('✦ 星尘复活！', 'revive');
        else if (ex.type === 'chest') hud.showToast('🎁 宝箱出现！');
        break;
      }
    }
  }
  // 局内破纪录瞬间全屏提示
  if (
    sim && profile.best && !recordBrokenThisRun &&
    readStateEx(sim.state).phase === 'playing' &&
    sim.state.time > profile.best.time
  ) {
    recordBrokenThisRun = true;
    hud.showBanner('★ 已超越最佳纪录！', 'record');
    audio.record();
  }
}

function onDeath(ev: Extract<SimEvent, { type: 'death' }>): void {
  const sim = session.sim;
  const ex = sim ? readStateEx(sim.state) : null;
  const prevBest: BestRecord | null = profile.best ? { ...profile.best } : null;
  const isRecord = !prevBest || ev.survivalTime > prevBest.time;
  if (isRecord) {
    profile.best = { time: ev.survivalTime, kills: ev.kills, level: ev.level };
  }
  // 本局星尘入账（只入一次）
  const earned = ex?.stardust ?? 0;
  if (!stardustBankedThisRun) {
    stardustBankedThisRun = true;
    profile.stardust += earned;
  }
  saveProfile(profile);
  hud.setBest(profile.best);
  refreshInputGate();
  const weaponsText = ex ? ex.weapons.map(weaponLabel).join(' / ') : '';
  const milestones = ex?.milestones ?? [];
  const runId = session.runId;
  window.setTimeout(() => {
    if (session.runId !== runId) return;
    panels.showDeath(
      {
        time: ev.survivalTime,
        kills: ev.kills,
        level: ev.level,
        stardustEarned: earned,
        balance: profile.stardust,
        weaponsText,
        milestones,
      },
      profile,
      isRecord,
      prevBest,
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
  titleHandler: null,
  startRun,
  choose,
  togglePause,
  dispatchEvents,
};

// 结算回标题（买永久强化）
document.getElementById('title-btn')?.addEventListener('click', () => {
  audio.click();
  toTitle();
});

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

document.addEventListener('visibilitychange', () => {
  if (document.hidden) session.togglePause(true);
});

// 标题界面：240px 守卫 + 怪群宝石环绕（场景渲染），DOM 只放标题/商店/按钮
panels.showStart(profile);
hud.setBest(profile.best);

const game = new Phaser.Game({
  type: params.get('renderer') === 'canvas' ? Phaser.CANVAS : Phaser.AUTO,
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
