// Keyboard + pointer input.
//
//  Keyboard : WASD / arrows to move, Space (or Shift, J, K, Z, X) to dash,
//             E / Q / C (or Right-Click) to activate equipped Skill.
//  Touch    : drag anywhere to steer (relative, 1:1 with a little gain), tap or
//             use a second finger to dash, or tap the SKILL button.

const MOVE_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
]);
const DASH_KEYS = new Set(['Space', 'ShiftLeft', 'ShiftRight', 'KeyJ', 'KeyK', 'KeyZ', 'KeyX']);
const SKILL_KEYS = new Set(['KeyE', 'KeyQ', 'KeyC']);

const TAP_MS = 260;
const TAP_PX = 14;

export class Input {
  /** gameplay keys only count while this is true */
  enabled = false;
  /** a finger / mouse button is steering */
  dragging = false;
  isTouch = false;
  /** accumulated pointer movement since last read, in CSS px */
  dragX = 0;
  dragY = 0;
  /** virtual joystick state (touch UI) */
  joyX = 0;
  joyY = 0;
  joyActive = false;

  onPause: (() => void) | null = null;
  onRestart: (() => void) | null = null;
  onUnlock: (() => void) | null = null;
  onTouchMode: (() => void) | null = null;

  private keys = new Set<string>();
  private dash = false;
  private skill = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private moveId: number | null = null;
  private startT = 0;
  private moved = 0;
  private readonly target: HTMLElement;
  private readonly axisOut = { x: 0, y: 0 };

  constructor(target: HTMLElement) {
    this.target = target;
    target.addEventListener('pointerdown', this.onDown);
    target.addEventListener('pointermove', this.onMove);
    target.addEventListener('pointerup', this.onUp);
    target.addEventListener('pointercancel', this.onUp);
    target.addEventListener('contextmenu', this.onContext);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.release);
    window.addEventListener('pointerdown', this.onAnyDown, true);
    document.addEventListener('visibilitychange', this.release);
  }

  destroy(): void {
    const t = this.target;
    t.removeEventListener('pointerdown', this.onDown);
    t.removeEventListener('pointermove', this.onMove);
    t.removeEventListener('pointerup', this.onUp);
    t.removeEventListener('pointercancel', this.onUp);
    t.removeEventListener('contextmenu', this.onContext);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.release);
    window.removeEventListener('pointerdown', this.onAnyDown, true);
    document.removeEventListener('visibilitychange', this.release);
  }

  /** Drop any queued dash / skill / drag so a new floor starts clean. */
  reset(): void {
    this.release();
    this.dash = false;
    this.skill = false;
    this.dragX = 0;
    this.dragY = 0;
  }

  queueDash(): void {
    if (this.enabled) this.dash = true;
  }

  takeDash(): boolean {
    const d = this.dash;
    this.dash = false;
    return d;
  }

  queueSkill(): void {
    if (this.enabled) this.skill = true;
  }

  takeSkill(): boolean {
    const s = this.skill;
    this.skill = false;
    return s;
  }

  /** Normalized keyboard movement vector. */
  axis(): { x: number; y: number } {
    const k = this.keys;
    let x = 0;
    let y = 0;
    if (k.has('ArrowLeft') || k.has('KeyA')) x -= 1;
    if (k.has('ArrowRight') || k.has('KeyD')) x += 1;
    if (k.has('ArrowUp') || k.has('KeyW')) y -= 1;
    if (k.has('ArrowDown') || k.has('KeyS')) y += 1;
    if (x !== 0 && y !== 0) {
      x *= Math.SQRT1_2;
      y *= Math.SQRT1_2;
    }
    this.axisOut.x = x;
    this.axisOut.y = y;
    return this.axisOut;
  }

  private release = (): void => {
    this.keys.clear();
    this.pointers.clear();
    this.moveId = null;
    this.dragging = false;
    this.dragX = 0;
    this.dragY = 0;
    this.joyX = 0;
    this.joyY = 0;
    this.joyActive = false;
  };

  private onContext = (e: Event): void => {
    e.preventDefault();
  };

  /** Any touch anywhere (menus included) switches hints to touch wording. */
  private onAnyDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' || this.isTouch) return;
    this.isTouch = true;
    this.onTouchMode?.();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.onUnlock) this.onUnlock();
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const code = e.code;
    // Only while playing: outside play, Space / Enter must keep activating focused buttons.
    if (this.enabled && (MOVE_KEYS.has(code) || DASH_KEYS.has(code) || SKILL_KEYS.has(code))) {
      e.preventDefault();
    }
    if (e.repeat) return;
    this.keys.add(code);
    if (code === 'KeyP' || code === 'Escape') {
      this.onPause?.();
      return;
    }
    if (code === 'KeyR') {
      this.onRestart?.();
      return;
    }
    if (this.enabled) {
      if (DASH_KEYS.has(code)) this.dash = true;
      else if (SKILL_KEYS.has(code)) this.skill = true;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button === 2) {
      e.preventDefault();
      this.onUnlock?.();
      if (this.enabled) this.skill = true;
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.onUnlock?.();
    if (e.pointerType !== 'mouse' && !this.isTouch) {
      this.isTouch = true;
      this.onTouchMode?.();
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      this.target.setPointerCapture(e.pointerId);
    } catch {
      /* capture is a nicety, not a requirement */
    }
    if (this.moveId === null) {
      this.moveId = e.pointerId;
      this.startT = performance.now();
      this.moved = 0;
      this.dragging = true;
    } else if (this.enabled) {
      // a second finger while steering: dash
      this.dash = true;
    }
  };

  private onMove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    if (e.pointerId === this.moveId) {
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      this.dragX += dx;
      this.dragY += dy;
      this.moved += Math.abs(dx) + Math.abs(dy);
    }
    p.x = e.clientX;
    p.y = e.clientY;
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    if (e.pointerId !== this.moveId) return;
    // a quick tap without movement is a dash
    if (
      this.enabled &&
      e.type === 'pointerup' &&
      performance.now() - this.startT < TAP_MS &&
      this.moved < TAP_PX
    ) {
      this.dash = true;
    }
    // hand steering over to another finger that is still down
    let next: number | null = null;
    for (const id of this.pointers.keys()) next = id;
    if (next !== null) {
      this.moveId = next;
      this.startT = 0;
      this.moved = TAP_PX;
    } else {
      this.moveId = null;
      this.dragging = false;
      this.dragX = 0;
      this.dragY = 0;
    }
  };
}
