// 输入动作表（ARCHITECTURE.md 第 4 节）：物理输入只在这里翻译成动作。
// move 为连续向量；confirm/choose/pause/mute 为离散回调。
import type { InputState } from '../sim/types';

export interface InputCallbacks {
  onConfirm: () => void;
  onChoose: (index: number) => void;
  onPause: () => void;
  onMute: () => void;
  /** 任意首次交互（解锁音频用）。 */
  onAnyInteraction: () => void;
}

const JOY_RADIUS = 56;
const JOY_DEADZONE = 8;

export class Input {
  private keys = new Set<string>();
  private joyActive = false;
  private joyId = -1;
  private joyOrigin = { x: 0, y: 0 };
  private joyVec = { x: 0, y: 0 };
  /** 摇杆是否可用（对局进行中且未暂停时由 main 打开）。 */
  joystickEnabled = false;

  private joyBase: HTMLElement;
  private joyKnob: HTMLElement;

  constructor(private cb: InputCallbacks) {
    this.joyBase = document.getElementById('joy-base')!;
    this.joyKnob = document.getElementById('joy-knob')!;

    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.endJoystick();
    });

    const app = document.getElementById('app')!;
    app.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    window.addEventListener('pointercancel', (e) => this.onPointerUp(e));
    // 面板按钮等 DOM 交互也算首次交互（解锁音频）
    window.addEventListener('pointerdown', () => this.cb.onAnyInteraction(), { capture: true });
  }

  private onKeyDown(e: KeyboardEvent): void {
    this.cb.onAnyInteraction();
    if (e.repeat) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      return;
    }
    switch (e.code) {
      case 'ArrowUp': case 'ArrowDown': case 'ArrowLeft': case 'ArrowRight': case 'Space':
        e.preventDefault();
        break;
    }
    this.keys.add(e.code);
    if (e.code === 'Enter' || e.code === 'Space') this.cb.onConfirm();
    else if (e.code === 'Digit1' || e.code === 'Numpad1') this.cb.onChoose(0);
    else if (e.code === 'Digit2' || e.code === 'Numpad2') this.cb.onChoose(1);
    else if (e.code === 'Digit3' || e.code === 'Numpad3') this.cb.onChoose(2);
    else if (e.code === 'Escape' || e.code === 'KeyP') this.cb.onPause();
    else if (e.code === 'KeyM') this.cb.onMute();
  }

  private onPointerDown(e: PointerEvent): void {
    if (!this.joystickEnabled || this.joyActive) return;
    // 点在按钮/面板上不触发摇杆（面板是 #app 的兄弟节点，天然不会进来；这里防 HUD 按钮）
    if ((e.target as HTMLElement).closest('button')) return;
    this.joyActive = true;
    this.joyId = e.pointerId;
    this.joyOrigin = { x: e.clientX, y: e.clientY };
    this.joyVec = { x: 0, y: 0 };
    this.joyBase.style.display = 'block';
    this.joyBase.style.left = `${e.clientX}px`;
    this.joyBase.style.top = `${e.clientY}px`;
    this.joyKnob.style.transform = 'translate(-50%,-50%)';
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.joyActive || e.pointerId !== this.joyId) return;
    const dx = e.clientX - this.joyOrigin.x;
    const dy = e.clientY - this.joyOrigin.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, JOY_RADIUS);
    const ux = dist > 0 ? dx / dist : 0;
    const uy = dist > 0 ? dy / dist : 0;
    this.joyKnob.style.transform =
      `translate(calc(-50% + ${ux * clamped}px), calc(-50% + ${uy * clamped}px))`;
    if (dist < JOY_DEADZONE) {
      this.joyVec = { x: 0, y: 0 };
    } else {
      // 向量 = 偏移 / 56，模长钳制到 1（推一半走一半速）
      const mag = Math.min(1, dist / JOY_RADIUS);
      this.joyVec = { x: ux * mag, y: uy * mag };
    }
  }

  private onPointerUp(e: PointerEvent): void {
    if (e.pointerId !== this.joyId) return;
    this.endJoystick();
  }

  endJoystick(): void {
    this.joyActive = false;
    this.joyId = -1;
    this.joyVec = { x: 0, y: 0 };
    this.joyBase.style.display = 'none';
  }

  /** 每帧采样一次：键盘与摇杆取模长较大的那个，不相加。 */
  sample(): InputState {
    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky += 1;
    const kMag = Math.hypot(kx, ky);
    if (kMag > 0) { kx /= kMag; ky /= kMag; }
    const jMag = Math.hypot(this.joyVec.x, this.joyVec.y);
    if (jMag > kMag) return { moveX: this.joyVec.x, moveY: this.joyVec.y };
    return { moveX: kx, moveY: ky };
  }
}
