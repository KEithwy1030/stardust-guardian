// 输入动作表：物理输入只在这里翻译成动作。
// move 连续向量；dash 离散（空格/双击摇杆，采样时消费一次）；其余离散回调。
export interface InputSample {
  moveX: number;
  moveY: number;
  dash: boolean;
}

export interface InputCallbacks {
  onConfirm: () => void;
  onDash: () => void;
  onChoose: (index: number) => void;
  onPause: () => void;
  onMute: () => void;
  onAnyInteraction: () => void;
}

const JOY_RADIUS = 64;
const JOY_DEADZONE = 5;
const DOUBLE_TAP_MS = 320;

export class Input {
  private keys = new Set<string>();
  private joyActive = false;
  private joyId = -1;
  private joyOrigin = { x: 0, y: 0 };
  private joyVec = { x: 0, y: 0 };
  private dashQueued = false;
  private lastTapUpAt = 0;
  private lastTapPos = { x: 0, y: 0 };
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
    window.addEventListener('pointerdown', () => this.cb.onAnyInteraction(), { capture: true });
  }

  private onKeyDown(e: KeyboardEvent): void {
    this.cb.onAnyInteraction();
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.repeat) return;
    this.keys.add(e.code);
    if (e.code === 'Space') this.cb.onDash();
    else if (e.code === 'Enter') this.cb.onConfirm();
    else if (e.code === 'Digit1' || e.code === 'Numpad1') this.cb.onChoose(0);
    else if (e.code === 'Digit2' || e.code === 'Numpad2') this.cb.onChoose(1);
    else if (e.code === 'Digit3' || e.code === 'Numpad3') this.cb.onChoose(2);
    else if (e.code === 'Escape' || e.code === 'KeyP') this.cb.onPause();
    else if (e.code === 'KeyM') this.cb.onMute();
  }

  /** main 在对局中收到 onDash 时调用，下一次 sample 带 dash:true。 */
  queueDash(): void {
    this.dashQueued = true;
  }

  private onPointerDown(e: PointerEvent): void {
    if (!this.joystickEnabled || this.joyActive) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const now = performance.now();
    const nearLast =
      Math.hypot(e.clientX - this.lastTapPos.x, e.clientY - this.lastTapPos.y) < 90;
    if (now - this.lastTapUpAt < DOUBLE_TAP_MS && nearLast) {
      // 双击摇杆 = 冲刺
      this.cb.onDash();
      this.lastTapUpAt = 0;
    }
    this.joyActive = true;
    this.joyId = e.pointerId;
    this.joyOrigin = { x: e.clientX, y: e.clientY };
    this.joyVec = { x: 0, y: 0 };
    this.joyBase.style.display = 'block';
    this.placeJoystick();
  }

  private placeJoystick(): void {
    this.joyBase.style.left = `${this.joyOrigin.x}px`;
    this.joyBase.style.top = `${this.joyOrigin.y}px`;
    const kx = this.joyVec.x * JOY_RADIUS;
    const ky = this.joyVec.y * JOY_RADIUS;
    this.joyKnob.style.transform = `translate(calc(-50% + ${kx}px), calc(-50% + ${ky}px))`;
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.joyActive || e.pointerId !== this.joyId) return;
    let dx = e.clientX - this.joyOrigin.x;
    let dy = e.clientY - this.joyOrigin.y;
    let dist = Math.hypot(dx, dy);
    if (dist > JOY_RADIUS) {
      // 手指超界：原点跟随，保持满推
      const excess = dist - JOY_RADIUS;
      this.joyOrigin.x += (dx / dist) * excess;
      this.joyOrigin.y += (dy / dist) * excess;
      dx = e.clientX - this.joyOrigin.x;
      dy = e.clientY - this.joyOrigin.y;
      dist = Math.hypot(dx, dy);
    }
    if (dist < JOY_DEADZONE) {
      this.joyVec = { x: 0, y: 0 };
    } else {
      const mag = Math.min(1, dist / JOY_RADIUS);
      this.joyVec = { x: (dx / dist) * mag, y: (dy / dist) * mag };
    }
    this.placeJoystick();
  }

  private onPointerUp(e: PointerEvent): void {
    if (e.pointerId !== this.joyId) return;
    this.lastTapUpAt = performance.now();
    this.lastTapPos = { x: e.clientX, y: e.clientY };
    this.endJoystick();
  }

  endJoystick(): void {
    this.joyActive = false;
    this.joyId = -1;
    this.joyVec = { x: 0, y: 0 };
    this.joyBase.style.display = 'none';
  }

  sample(): InputSample {
    let kx = 0;
    let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky += 1;
    const kMag = Math.hypot(kx, ky);
    if (kMag > 0) {
      kx /= kMag;
      ky /= kMag;
    }
    const jMag = Math.hypot(this.joyVec.x, this.joyVec.y);
    const dash = this.dashQueued;
    this.dashQueued = false;
    if (jMag > kMag) return { moveX: this.joyVec.x, moveY: this.joyVec.y, dash };
    return { moveX: kx, moveY: ky, dash };
  }
}
