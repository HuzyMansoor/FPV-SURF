import { ACTIONS, DEFAULT_BINDINGS, type Action, type Binding, type BindingMap } from './actions';

/**
 * Action-based input with pointer lock.
 *
 * Edge events ("pressed") are tracked twice because the sim and the renderer
 * run at different rates:
 *  - `pressedThisTick()` is for sim code. It stays set until a sim tick
 *    consumes it (`endTick`), so a press is seen exactly once even if a frame
 *    runs 0 or 3 ticks.
 *  - `pressedThisFrame()` is for per-frame UI (panel toggle), cleared by `endFrame`.
 */
export class Input {
  private bindings: BindingMap = { ...DEFAULT_BINDINGS };
  private codeToActions = new Map<string, Action[]>();
  private buttonToActions = new Map<number, Action[]>();

  private keysDown = new Set<string>();
  private buttonsDown = new Set<number>();
  private tickPressed = new Set<Action>();
  private framePressed = new Set<Action>();

  private lookX = 0;
  private lookY = 0;
  private wheelSteps = 0;
  private locked = false;
  /** Set when the browser refused pointer lock (e.g. a sandboxed frame): look by dragging instead. */
  private lockRefused = false;
  private dragging = false;
  private readonly disposers: Array<() => void> = [];

  constructor(private readonly lockTarget: HTMLElement) {
    this.rebuildLookup();
    this.listen<KeyboardEvent>(window, 'keydown', (e) => this.onKeyDown(e));
    this.listen<KeyboardEvent>(window, 'keyup', (e) => this.keysDown.delete(e.code));
    this.listen<MouseEvent>(lockTarget, 'mousedown', (e) => this.onMouseDown(e));
    this.listen<MouseEvent>(window, 'mouseup', (e) => {
      this.buttonsDown.delete(e.button);
      if ((e.buttons & 0b011) === 0) this.dragging = false;
    });
    this.listen(document, 'pointerlockerror', () => (this.lockRefused = true));
    this.listen<MouseEvent>(window, 'mousemove', (e) => this.onMouseMove(e));
    this.listen<WheelEvent>(lockTarget, 'wheel', (e) => this.onWheel(e), { passive: false });
    this.listen(lockTarget, 'contextmenu', (e) => e.preventDefault());
    this.listen(document, 'pointerlockchange', () => this.onLockChange());
    this.listen(window, 'blur', () => this.releaseAll());
  }

  // ---- queries -----------------------------------------------------------

  isDown(action: Action): boolean {
    for (const b of this.bindings[action]) {
      if (b.kind === 'key' ? this.keysDown.has(b.code) : this.buttonsDown.has(b.button)) return true;
    }
    return false;
  }

  /** Raw key state by KeyboardEvent.code (UI only: gameplay asks about actions). */
  isKeyDown(code: string): boolean {
    return this.keysDown.has(code);
  }

  /** -1, 0 or 1 from a pair of opposing actions. */
  axis(negative: Action, positive: Action): number {
    return (this.isDown(positive) ? 1 : 0) - (this.isDown(negative) ? 1 : 0);
  }

  pressedThisTick(action: Action): boolean {
    return this.tickPressed.has(action);
  }

  pressedThisFrame(action: Action): boolean {
    return this.framePressed.has(action);
  }

  /** Mouse movement in pixels since the last call (only while pointer-locked). */
  consumeLook(): { dx: number; dy: number } {
    const out = { dx: this.lookX, dy: this.lookY };
    this.lookX = this.lookY = 0;
    return out;
  }

  /** Wheel notches since the last call; positive = scrolled up/away. */
  consumeWheel(): number {
    const w = this.wheelSteps;
    this.wheelSteps = 0;
    return w;
  }

  get isPointerLocked(): boolean {
    return this.locked;
  }

  /** True when looking works by dragging because pointer lock was refused. */
  get isDragLook(): boolean {
    return this.lockRefused;
  }

  // ---- frame bookkeeping -------------------------------------------------

  endTick(): void {
    this.tickPressed.clear();
  }

  endFrame(): void {
    this.framePressed.clear();
  }

  // ---- bindings ----------------------------------------------------------

  getBindings(): Readonly<BindingMap> {
    return this.bindings;
  }

  setBindings(action: Action, bindings: readonly Binding[]): void {
    this.bindings = { ...this.bindings, [action]: bindings };
    this.rebuildLookup();
  }

  requestPointerLock(): void {
    if (this.locked) return;
    // Some browsers return a promise that rejects (e.g. if called too soon after exit); others return void.
    try {
      const result: unknown = this.lockTarget.requestPointerLock();
      if (result instanceof Promise) result.catch(() => (this.lockRefused = true));
    } catch {
      this.lockRefused = true;
    }
  }

  dispose(): void {
    this.disposers.forEach((d) => d());
    this.disposers.length = 0;
  }

  // ---- internals ---------------------------------------------------------

  private rebuildLookup(): void {
    this.codeToActions.clear();
    this.buttonToActions.clear();
    for (const action of ACTIONS) {
      for (const b of this.bindings[action]) {
        if (b.kind === 'key') addTo(this.codeToActions, b.code, action);
        else addTo(this.buttonToActions, b.button, action);
      }
    }
  }

  private press(actions: readonly Action[] | undefined): void {
    if (!actions) return;
    for (const a of actions) {
      this.tickPressed.add(a);
      this.framePressed.add(a);
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (isTypingTarget(e.target)) return;
    const actions = this.codeToActions.get(e.code);
    // Stop the browser acting on game keys (Space scrolls, ' and / open Firefox quick-find).
    if (actions && (this.locked || e.code === 'Backquote')) e.preventDefault();
    if (e.repeat) return;
    this.keysDown.add(e.code);
    this.press(actions);
  }

  private onMouseDown(e: MouseEvent): void {
    if (!this.locked) {
      if (this.lockRefused && (e.button === 0 || e.button === 2)) {
        // Drag-look: left drag looks/steers, right drag is a held right button (free-look) that also looks.
        this.dragging = true;
        if (e.button === 2) {
          this.buttonsDown.add(2);
          this.press(this.buttonToActions.get(2));
        }
        return;
      }
      // First click only captures the mouse; it is not a game input.
      if (e.button === 0) this.requestPointerLock();
      return;
    }
    this.buttonsDown.add(e.button);
    this.press(this.buttonToActions.get(e.button));
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.locked && !this.dragging) return;
    this.lookX += e.movementX;
    this.lookY += e.movementY;
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.deltaY !== 0) this.wheelSteps += e.deltaY < 0 ? 1 : -1;
  }

  private onLockChange(): void {
    this.locked = document.pointerLockElement === this.lockTarget;
    document.body.classList.toggle('locked', this.locked);
    if (!this.locked) this.releaseAll();
  }

  private releaseAll(): void {
    this.keysDown.clear();
    this.buttonsDown.clear();
    this.lookX = this.lookY = 0;
  }

  private listen<E extends Event>(
    target: EventTarget,
    type: string,
    handler: (e: E) => void,
    options?: AddEventListenerOptions,
  ): void {
    const h = handler as unknown as EventListener;
    target.addEventListener(type, h, options);
    this.disposers.push(() => target.removeEventListener(type, h, options));
  }
}

function addTo<K>(map: Map<K, Action[]>, id: K, action: Action): void {
  const list = map.get(id);
  if (list) list.push(action);
  else map.set(id, [action]);
}

function isTypingTarget(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLInputElement ||
    t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement ||
    (t instanceof HTMLElement && t.isContentEditable)
  );
}
