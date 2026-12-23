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
  private dashQueuedAt = 0; // 冲刺输入缓冲：150ms 内有效，过期不误发
  private dashFrozenAt = 0; // 升级/抉择暂停时冻结缓冲时钟，选完不因面板停留过期
  private everEnabled = false; // 进过对局才自记冲刺，标题页空格开局不误冲
  private pointersDown = new Map<number, { x: number; y: number; eligible: boolean }>();
  // 升级/抉择暂停时保留的摇杆 pointer 与原点，选完按当前手指位置恢复方向
  private suspendedJoy: { id: number; ox: number; oy: number } | null = null;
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
      this.pointersDown.clear();
      this.endJoystick();
    });

    // 监听 window 而非 #app：升级/抉择面板在 #app 外，第二指点卡也要收到
    window.addEventListener('pointerdown', (e) => this.onPointerDown(e));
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
    if (e.code === 'Space') {
      // 先自记缓冲再回调：升级面板期间 main 不接 onDash 也不被吃掉
      this.queueDash();
      this.cb.onDash();
    }
    else if (e.code === 'Enter') this.cb.onConfirm();
    else if (e.code === 'Digit1' || e.code === 'Numpad1') this.cb.onChoose(0);
    else if (e.code === 'Digit2' || e.code === 'Numpad2') this.cb.onChoose(1);
    else if (e.code === 'Digit3' || e.code === 'Numpad3') this.cb.onChoose(2);
    else if (e.code === 'Escape' || e.code === 'KeyP') this.cb.onPause();
    else if (e.code === 'KeyM') this.cb.onMute();
  }

  /** 记一次冲刺意图，150ms 缓冲内下一次 sample 带 dash:true。
   *  main 在对局中收到 onDash 时也会调用（刷新时间戳，无副作用）。 */
  queueDash(): void {
    if (!this.joystickEnabled && !this.everEnabled) return;
    this.dashQueuedAt = performance.now();
    this.dashFrozenAt = 0; // 面板期间新按的按真实时间过期，不冻结
  }

  /** 开新局时清掉残留缓冲（main startRun 调用，避免开局误冲）。 */
  clearDash(): void {
    this.dashQueuedAt = 0;
    this.dashFrozenAt = 0;
  }

  /** 启用/禁用摇杆：禁用时保留仍按住的 pointer 与原点，重新启用自动恢复
   *  （治手机升级选卡后摇杆失效：手指没抬起就没有新 pointerdown，
   *   且恢复时按手指当前位置算方向，不用再挪一下才动）。 */
  setJoystickEnabled(on: boolean): void {
    if (on === this.joystickEnabled && on) return;
    this.joystickEnabled = on;
    if (!on) {
      if (this.joyActive) {
        this.suspendedJoy = { id: this.joyId, ox: this.joyOrigin.x, oy: this.joyOrigin.y };
      }
      this.joyActive = false;
      this.joyVec = { x: 0, y: 0 };
      this.joyBase.style.display = 'none';
      if (this.dashQueuedAt > 0 && this.dashFrozenAt === 0) {
        this.dashFrozenAt = performance.now();
      }
      return;
    }
    this.everEnabled = true;
    if (this.dashQueuedAt > 0 && this.dashFrozenAt > 0) {
      this.dashQueuedAt += performance.now() - this.dashFrozenAt;
      this.dashFrozenAt = 0;
    }
    if (this.joyActive) return;
    // 优先恢复暂停前的摇杆手指；没有则接管面板期间按住的非按钮手指
    let id = -1;
    let origin: { x: number; y: number } | null = null;
    if (this.suspendedJoy && this.pointersDown.has(this.suspendedJoy.id)) {
      id = this.suspendedJoy.id;
      origin = { x: this.suspendedJoy.ox, y: this.suspendedJoy.oy };
    } else {
      for (const [pid, pos] of this.pointersDown) {
        if (pos.eligible) { id = pid; origin = { x: pos.x, y: pos.y }; break; }
      }
    }
    this.suspendedJoy = null;
    if (id < 0 || !origin) return;
    const pos = this.pointersDown.get(id)!;
    this.joyActive = true;
    this.joyId = id;
    this.joyOrigin = origin;
    this.updateJoyVec(pos.x, pos.y);
    this.joyBase.style.display = 'block';
    this.placeJoystick();
  }

  /** 按手指位置算摇杆向量，move 与恢复共用。
   *  底座原点在首次触摸落点锁定，拖动全程绝不跟随漂移（老k 2026-12-24
   *  判定致命问题：滑杆一直动没法操控）；摇杆头钳制在底座半径内，
   *  超出半径只取方向、幅度归一化到 1。 */
  private updateJoyVec(x: number, y: number): void {
    const dx = x - this.joyOrigin.x;
    const dy = y - this.joyOrigin.y;
    const dist = Math.hypot(dx, dy);
    if (dist < JOY_DEADZONE) {
      this.joyVec = { x: 0, y: 0 };
    } else {
      const mag = Math.min(1, dist / JOY_RADIUS);
      this.joyVec = { x: (dx / dist) * mag, y: (dy / dist) * mag };
    }
  }

  private onPointerDown(e: PointerEvent): void {
    const btn = (e.target as HTMLElement).closest('button');
    const eligible = !btn;
    this.pointersDown.set(e.pointerId, { x: e.clientX, y: e.clientY, eligible });
    // 摇杆手指占着 primary 时，第二指点卡不产生 click（兼容鼠标事件只给
    // primary），选卡会没反应。非 primary 点按钮直接补发 click，恰好一次。
    if (!e.isPrimary && btn && !(btn as HTMLButtonElement).disabled) {
      btn.click();
      return;
    }
    if (!this.joystickEnabled || this.joyActive || !eligible) return;
    const now = performance.now();
    const nearLast =
      Math.hypot(e.clientX - this.lastTapPos.x, e.clientY - this.lastTapPos.y) < 90;
    if (now - this.lastTapUpAt < DOUBLE_TAP_MS && nearLast) {
      // 双击摇杆 = 冲刺（先自记缓冲，hitstop/升级瞬间不被吃）
      this.queueDash();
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
    const prev = this.pointersDown.get(e.pointerId);
    if (prev) {
      this.pointersDown.set(e.pointerId, { x: e.clientX, y: e.clientY, eligible: prev.eligible });
    }
    if (!this.joyActive || e.pointerId !== this.joyId) return;
    this.updateJoyVec(e.clientX, e.clientY);
    this.placeJoystick();
  }

  private onPointerUp(e: PointerEvent): void {
    this.pointersDown.delete(e.pointerId);
    if (this.suspendedJoy && e.pointerId === this.suspendedJoy.id) this.suspendedJoy = null;
    if (!this.joyActive || e.pointerId !== this.joyId) return;
    this.lastTapUpAt = performance.now();
    this.lastTapPos = { x: e.clientX, y: e.clientY };
    this.endJoystick();
    // 另一根手指还按着就直接接管，不用抬起重按
    if (this.joystickEnabled) {
      for (const [pid, pos] of this.pointersDown) {
        if (!pos.eligible) continue;
        this.joyActive = true;
        this.joyId = pid;
        this.joyOrigin = { x: pos.x, y: pos.y };
        this.joyVec = { x: 0, y: 0 };
        this.joyBase.style.display = 'block';
        this.placeJoystick();
        break;
      }
    }
  }

  endJoystick(): void {
    this.joyActive = false;
    this.suspendedJoy = null;
    this.joyId = -1;
    this.joyVec = { x: 0, y: 0 };
    this.joyBase.style.display = 'none';
  }

  /** 只读移动向量（相机前瞻用），不消费冲刺缓冲。 */
  peekMove(): { moveX: number; moveY: number } {
    const jMag = Math.hypot(this.joyVec.x, this.joyVec.y);
    if (jMag > 0.05) return { moveX: this.joyVec.x, moveY: this.joyVec.y };
    let kx = 0; let ky = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky += 1;
    const m = Math.hypot(kx, ky) || 1;
    return { moveX: kx / m, moveY: ky / m };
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
    // 冻结中（升级/抉择暂停）不消费也不过期，恢复后时钟已平移
    const dashAge = this.dashFrozenAt > 0
      ? this.dashFrozenAt - this.dashQueuedAt
      : performance.now() - this.dashQueuedAt;
    const dash = this.dashQueuedAt > 0 && this.dashFrozenAt === 0 && dashAge <= 150;
    if (dash || (this.dashFrozenAt === 0 && dashAge > 150)) this.dashQueuedAt = 0;
    if (jMag > kMag) return { moveX: this.joyVec.x, moveY: this.joyVec.y, dash };
    return { moveX: kx, moveY: ky, dash };
  }
}
