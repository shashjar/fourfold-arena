// Keyboard + mouse input with rebindable actions and pointer lock.
//
// Gameplay code never reads raw keys: it asks for actions ("primary", "jump").
// A binding is a KeyboardEvent.code ("KeyW", "Space", "ShiftLeft") or a mouse
// button written "Mouse0" (left), "Mouse1" (middle), "Mouse2" (right),
// or "WheelUp" / "WheelDown".

import { Emitter } from './events';

export type Action =
  | 'forward' | 'back' | 'left' | 'right'
  | 'jump' | 'crouch' | 'sprint'
  | 'primary' | 'secondary'
  | 'ability1' | 'ability2' | 'mobility' | 'guard' | 'ultimate'
  | 'interact' | 'emote' | 'ping' | 'scoreboard' | 'chat' | 'menu' | 'swapFighter' | 'photo';

export const ALL_ACTIONS: Action[] = [
  'forward', 'back', 'left', 'right', 'jump', 'crouch', 'sprint',
  'primary', 'secondary', 'ability1', 'ability2', 'mobility', 'guard', 'ultimate',
  'interact', 'emote', 'ping', 'scoreboard', 'chat', 'menu', 'swapFighter', 'photo',
];

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  // not Ctrl: Ctrl+W closes the tab, and W is held most of the time
  crouch: ['KeyC'],
  sprint: [],
  primary: ['Mouse0'],
  guard: ['Mouse2'],
  secondary: ['KeyQ'],
  ability1: ['KeyE'],
  ability2: ['KeyF'],
  mobility: ['ShiftLeft'],
  ultimate: ['KeyR'],
  interact: ['KeyG'],
  emote: ['KeyB'],
  ping: ['Mouse1'],
  scoreboard: ['Tab'],
  chat: ['Enter'],
  menu: ['Escape'],
  swapFighter: ['KeyH'],
  photo: ['KeyP'],
};

export const ACTION_LABELS: Record<Action, string> = {
  forward: 'Move forward', back: 'Move back', left: 'Strafe left', right: 'Strafe right',
  jump: 'Jump', crouch: 'Crouch / slide', sprint: 'Sprint',
  primary: 'Strike (hold: Heavy)', guard: 'Guard (tap: Turn)', secondary: 'Signature', ability1: 'Technique 1', ability2: 'Technique 2',
  mobility: 'Mobility', ultimate: 'Ultimate',
  interact: 'Interact', emote: 'Emote wheel', ping: 'Ping', scoreboard: 'Scoreboard',
  chat: 'Chat', menu: 'Menu', swapFighter: 'Swap fighter', photo: 'Photo mode',
};

/** Human-readable label for a binding code, e.g. "KeyW" -> "W", "Mouse0" -> "LMB". */
export const bindingLabel = (code: string | undefined): string => {
  if (!code) return '—';
  if (code === 'Mouse0') return 'LMB';
  if (code === 'Mouse1') return 'MMB';
  if (code === 'Mouse2') return 'RMB';
  if (code === 'WheelUp') return 'Wheel↑';
  if (code === 'WheelDown') return 'Wheel↓';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'Ctrl';
  if (code === 'AltLeft' || code === 'AltRight') return 'Alt';
  if (code === 'Space') return 'Space';
  if (code === 'Escape') return 'Esc';
  if (code.startsWith('Arrow')) return code.slice(5);
  return code;
};

interface InputEvents {
  lockchange: { locked: boolean };
  /** Fired on the frame an action goes down (also while a UI is capturing, with `captured: true`). */
  action: { action: Action; down: boolean; captured: boolean };
  /** Raw key, for rebinding UIs. */
  rawkey: { code: string };
}

const BINDINGS_KEY = 'fourfold.bindings.v1';

export class Input extends Emitter<InputEvents> {
  bindings: Record<Action, string[]>;
  /** When true, gameplay actions read as up (a menu / chat box is open). */
  uiCapture = false;
  private lockPendingUntil = 0;
  /** Mouse sensitivity in radians per pixel. */
  sensitivity = 0.0022;
  invertY = false;

  private down = new Set<string>();
  private codeToActions = new Map<string, Action[]>();
  private actionDown = new Map<Action, boolean>();
  private pressedThisFrame = new Set<Action>();
  private releasedThisFrame = new Set<Action>();
  private pressTime = new Map<Action, number>();
  private mouseDX = 0;
  private mouseDY = 0;
  private element: HTMLElement | null = null;
  private _locked = false;
  /** Synthetic actions held down by tests / bots driving the local player. */
  private synthetic = new Set<Action>();

  constructor() {
    super();
    this.bindings = structuredClone(DEFAULT_BINDINGS);
    try {
      const saved = localStorage.getItem(BINDINGS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Record<Action, string[]>>;
        for (const a of ALL_ACTIONS) if (Array.isArray(parsed[a])) this.bindings[a] = parsed[a]!;
      }
    } catch { /* ignore corrupt storage */ }
    this.rebuild();
  }

  get locked(): boolean { return this._locked; }

  attach(element: HTMLElement): void {
    this.element = element;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('pointerlockchange', this.onLockChange);
  }

  detach(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('pointerlockchange', this.onLockChange);
  }

  requestLock(): void {
    if (!this.element || this._locked) return;
    // one request at a time: a second one while the first is pending can drop the lock in some browsers
    const now = performance.now();
    if (now < this.lockPendingUntil) return;
    this.lockPendingUntil = now + 600;
    try {
      const p = this.element.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => { this.lockPendingUntil = 0; /* needs a user gesture; the next click asks again */ });
    } catch { this.lockPendingUntil = 0; }
  }

  exitLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // ---- queries -----------------------------------------------------------

  isDown(action: Action): boolean {
    if (this.synthetic.has(action)) return true;
    if (this.uiCapture) return false;
    return this.actionDown.get(action) === true;
  }
  /** True only on the frame the action went down. */
  pressed(action: Action): boolean { return this.pressedThisFrame.has(action); }
  released(action: Action): boolean { return this.releasedThisFrame.has(action); }
  /** Seconds the action has been held (0 if up). */
  heldFor(action: Action, now: number): number {
    if (!this.isDown(action)) return 0;
    return Math.max(0, now - (this.pressTime.get(action) ?? now));
  }

  /** Movement axes: x = right(+)/left(-), y = forward(+)/back(-). Normalized. */
  moveAxes(): { x: number; y: number } {
    let x = 0, y = 0;
    if (this.isDown('right')) x += 1;
    if (this.isDown('left')) x -= 1;
    if (this.isDown('forward')) y += 1;
    if (this.isDown('back')) y -= 1;
    const l = Math.hypot(x, y);
    return l > 1 ? { x: x / l, y: y / l } : { x, y };
  }

  /** Mouse look delta accumulated since the last call, already scaled to radians. */
  consumeLook(): { yaw: number; pitch: number } {
    const yaw = -this.mouseDX * this.sensitivity;
    const pitch = -this.mouseDY * this.sensitivity * (this.invertY ? -1 : 1);
    this.mouseDX = 0;
    this.mouseDY = 0;
    return { yaw, pitch };
  }

  /** Call once at the end of every frame. */
  endFrame(): void {
    this.pressedThisFrame.clear();
    this.releasedThisFrame.clear();
  }

  // ---- bindings ----------------------------------------------------------

  setBinding(action: Action, codes: string[]): void {
    this.bindings[action] = codes;
    this.rebuild();
    try { localStorage.setItem(BINDINGS_KEY, JSON.stringify(this.bindings)); } catch { /* ignore */ }
  }
  resetBindings(): void {
    this.bindings = structuredClone(DEFAULT_BINDINGS);
    this.rebuild();
    try { localStorage.removeItem(BINDINGS_KEY); } catch { /* ignore */ }
  }
  /** Label of the first binding of an action (for HUD key hints). */
  label(action: Action): string { return bindingLabel(this.bindings[action][0]); }

  // ---- synthetic input (tests, tutorials) ---------------------------------

  /** Hold or release an action programmatically. */
  setSynthetic(action: Action, down: boolean, now = performance.now() / 1000): void {
    const was = this.synthetic.has(action);
    if (down && !was) {
      this.synthetic.add(action);
      this.pressedThisFrame.add(action);
      this.pressTime.set(action, now);
      this.emit('action', { action, down: true, captured: false });
    } else if (!down && was) {
      this.synthetic.delete(action);
      this.releasedThisFrame.add(action);
      this.emit('action', { action, down: false, captured: false });
    }
  }
  /** Add a look delta in pixels (as if the mouse moved). */
  addLook(dxPixels: number, dyPixels: number): void {
    this.mouseDX += dxPixels;
    this.mouseDY += dyPixels;
  }

  // ---- internals ---------------------------------------------------------

  private rebuild(): void {
    this.codeToActions.clear();
    for (const a of ALL_ACTIONS) {
      for (const code of this.bindings[a]) {
        const list = this.codeToActions.get(code) ?? [];
        list.push(a);
        this.codeToActions.set(code, list);
      }
    }
  }

  private setCode(code: string, isDown: boolean): void {
    if (isDown === this.down.has(code)) return;
    if (isDown) this.down.add(code); else this.down.delete(code);
    const actions = this.codeToActions.get(code);
    if (!actions) return;
    const now = performance.now() / 1000;
    for (const a of actions) {
      // An action is down if any of its bindings is down.
      const anyDown = this.bindings[a].some((c) => this.down.has(c));
      const was = this.actionDown.get(a) === true;
      if (anyDown === was) continue;
      this.actionDown.set(a, anyDown);
      if (anyDown) {
        this.pressTime.set(a, now);
        if (!this.uiCapture) this.pressedThisFrame.add(a);
      } else if (!this.uiCapture) {
        this.releasedThisFrame.add(a);
      }
      this.emit('action', { action: a, down: anyDown, captured: this.uiCapture });
    }
  }

  private isTyping(e: Event): boolean {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) { if (this._locked) e.preventDefault(); return; }
    this.emit('rawkey', { code: e.code });
    if (this.isTyping(e)) {
      // Still let Escape / Enter reach action listeners while typing.
      if (e.code !== 'Escape' && e.code !== 'Enter') return;
    }
    if (this._locked || e.code === 'Tab') e.preventDefault();
    this.setCode(e.code, true);
  };
  private onKeyUp = (e: KeyboardEvent): void => { this.setCode(e.code, false); };
  private onMouseDown = (e: MouseEvent): void => {
    if (!this._locked && !this.isCanvasTarget(e)) return;
    this.setCode('Mouse' + e.button, true);
  };
  private onMouseUp = (e: MouseEvent): void => { this.setCode('Mouse' + e.button, false); };
  private onMouseMove = (e: MouseEvent): void => {
    if (!this._locked) return;
    // Some browsers report huge spurious deltas right after locking; clamp them.
    const mx = Math.max(-400, Math.min(400, e.movementX || 0));
    const my = Math.max(-400, Math.min(400, e.movementY || 0));
    this.mouseDX += mx;
    this.mouseDY += my;
  };
  private onWheel = (e: WheelEvent): void => {
    const code = e.deltaY < 0 ? 'WheelUp' : 'WheelDown';
    this.setCode(code, true);
    this.setCode(code, false);
  };
  private onBlur = (): void => {
    for (const code of [...this.down]) this.setCode(code, false);
  };
  private onContextMenu = (e: Event): void => { if (this._locked || this.isCanvasTarget(e)) e.preventDefault(); };
  private onLockChange = (): void => {
    const was = this._locked;
    this._locked = document.pointerLockElement === this.element;
    this.lockPendingUntil = 0;
    if (was === this._locked) return; // some browsers repeat the event without a change
    if (!this._locked) for (const code of [...this.down]) this.setCode(code, false);
    this.emit('lockchange', { locked: this._locked });
  };
  private isCanvasTarget(e: Event): boolean {
    return !!this.element && e.target === this.element;
  }
}
