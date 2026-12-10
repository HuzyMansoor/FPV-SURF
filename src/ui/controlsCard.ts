import { cameraConfig, catchConfig, comfortConfig, notifyConfigChange, onConfigChange, rideConfig, tutorialConfig } from '../config';

/** Which keys mean what, in the water (lying/sitting) and standing up. */
interface KeyDef {
  code: string;
  label: string;
  water?: string;
  riding?: string;
  wide?: number;
}

/** A small QWERTY: only the keys the game uses are lit; the rest are there so the picture reads as a keyboard. */
const ROWS: { indent: number; keys: KeyDef[] }[] = [
  {
    indent: 0,
    keys: [
      { code: 'KeyQ', label: 'Q', riding: 'grab L rail' },
      { code: 'KeyW', label: 'W', water: 'auto-paddle', riding: 'weight fwd' },
      { code: 'KeyE', label: 'E', riding: 'grab R rail' },
      { code: 'KeyR', label: 'R', water: 'replay last wave' },
      { code: 'KeyT', label: 'T' },
    ],
  },
  {
    indent: 0.3,
    keys: [
      { code: 'KeyA', label: 'A', water: 'paddle L', riding: 'lean L' },
      { code: 'KeyS', label: 'S', water: 'sit / lie', riding: 'weight back' },
      { code: 'KeyD', label: 'D', water: 'paddle R', riding: 'lean R' },
      { code: 'KeyF', label: 'F' },
      { code: 'KeyG', label: 'G' },
      { code: 'KeyH', label: 'H', water: 'this card', riding: 'this card' },
    ],
  },
  {
    indent: 0,
    keys: [
      { code: 'ShiftLeft', label: 'Shift', riding: 'hold: compress · let go: pump', wide: 1.6 },
      { code: 'KeyZ', label: 'Z' },
      { code: 'KeyX', label: 'X', riding: 'kick out' },
      { code: 'KeyC', label: 'C', riding: 'hand drag' },
      { code: 'KeyV', label: 'V', water: '1st/3rd view', riding: '1st/3rd view' },
    ],
  },
  {
    indent: 1.6,
    keys: [{ code: 'Space', label: 'Space', water: 'duck dive (facing out) · pop up (wave behind you)', riding: '—', wide: 4.6 }],
  },
];

const STEPS = [
  'Paddle out to the takeoff spot (follow the arrow).',
  'Sit (S) facing out to sea and wait for a set.',
  'When a wave comes: turn to face the beach.',
  'PADDLE hard (A, D, A, D…) as it reaches you.',
  'As the wave picks you up: Space to stand (a little early is fine).',
  'Look along the wave to ride down the line (V for 3rd person).',
  'Turn: look where to go, lean A/D for how hard. Back foot (S) snaps it, front foot (W) drives.',
  'Speed: Shift down the face, let go as you drop. After the ride, R replays it.',
];

/**
 * Controls card (owner request): a small keyboard picture showing what each
 * key does right now (in the water vs standing), the six steps to a first
 * wave, and the settings a player needs in the first minute: FOV, prompts,
 * and a shortcut to the takeoff. H toggles it.
 */
export class ControlsCard {
  private readonly el: HTMLDivElement;
  private readonly caps = new Map<string, { cap: HTMLDivElement; sub: HTMLSpanElement; def: KeyDef }>();
  private readonly modeEl: HTMLDivElement;
  private mode: 'water' | 'riding' | '' = '';

  constructor(parent: HTMLElement, onStartAtPeak: () => void, debugViews: boolean) {
    this.el = document.createElement('div');
    this.el.className = 'controls-card';
    this.el.innerHTML = `
      <div class="cc-head"><b>How to surf</b><span>H hides this</span></div>
      <div class="cc-mode"></div>
      <div class="cc-kb"></div>
      <div class="cc-mouse">
        <svg viewBox="0 0 24 36" width="22" height="33" aria-hidden="true">
          <rect x="1" y="1" width="22" height="34" rx="11" fill="none" stroke="currentColor" stroke-width="2"/>
          <line x1="12" y1="1" x2="12" y2="14" stroke="currentColor" stroke-width="2"/>
          <path d="M12 2 A10 10 0 0 1 22 12 L22 14 L12 14 Z" fill="#4fc3f7"/>
        </svg>
        <div><b>Move mouse</b>: look = steer (click the game first)<br><b>Hold right button</b>: look around without steering<br><b>Arrow keys</b>: look/steer without a mouse</div>
      </div>
      <ol class="cc-steps">${STEPS.map((s) => `<li>${s}</li>`).join('')}</ol>
      <div class="cc-settings">
        <label>Field of view <input type="range" min="70" max="110" step="1" data-k="fov"><output></output></label>
        <label>View (V) <select data-k="view"><option value="first">first person</option><option value="third">third person</option></select></label>
        <label>Pop-up <select data-k="assist"><option value="forgiving">forgiving</option><option value="pro">pro (strict timing)</option></select></label>
        <label>Rail assist <select data-k="rails"><option value="forgiving">forgiving (skid, no fall)</option><option value="pro">pro (spin-outs)</option></select></label>
        <label>Lesson prompts <select data-k="prompts"><option value="auto">until 3 waves</option><option value="always">always</option><option value="off">off</option></select></label>
        <button type="button" data-k="peak">Start at the takeoff spot (skip the paddle-out)</button>
      </div>
      ${debugViews ? '<div class="cc-foot">Playtest build: V also reaches the free cam · ` opens the tuning panel</div>' : ''}
    `;
    parent.appendChild(this.el);
    this.modeEl = this.el.querySelector('.cc-mode')!;

    // Keyboard picture.
    const kb = this.el.querySelector('.cc-kb')!;
    for (const row of ROWS) {
      const r = document.createElement('div');
      r.className = 'cc-row';
      r.style.paddingLeft = `${row.indent * 40}px`;
      for (const key of row.keys) {
        const def = key;
        const cap = document.createElement('div');
        cap.className = 'cc-key';
        if (def.wide) cap.style.width = `${def.wide * 40 - 4}px`;
        const k = document.createElement('b');
        k.textContent = def.label;
        const sub = document.createElement('span');
        cap.append(k, sub);
        r.appendChild(cap);
        this.caps.set(def.code, { cap, sub, def });
      }
      kb.appendChild(r);
    }

    // Settings: FOV (remembered between visits), prompts mode, start at the takeoff.
    const fov = this.el.querySelector<HTMLInputElement>('input[data-k="fov"]')!;
    const fovOut = fov.nextElementSibling as HTMLOutputElement;
    const saved = Number(readStore(FOV_KEY));
    if (saved >= 70 && saved <= 110) this.setFov(saved);
    fov.value = String(cameraConfig.values.fov);
    fovOut.textContent = `${cameraConfig.values.fov}°`;
    fov.addEventListener('input', () => {
      this.setFov(Number(fov.value));
      fovOut.textContent = `${fov.value}°`;
      writeStore(FOV_KEY, fov.value);
    });
    // Give the keys back to the game once the slider is let go.
    fov.addEventListener('change', () => fov.blur());
    const prompts = this.el.querySelector<HTMLSelectElement>('select[data-k="prompts"]')!;
    prompts.value = tutorialConfig.values.prompts;
    prompts.addEventListener('change', () => {
      tutorialConfig.values.prompts = prompts.value;
      notifyConfigChange(tutorialConfig, 'prompts');
      prompts.blur();
    });
    const view = this.el.querySelector<HTMLSelectElement>('select[data-k="view"]')!;
    const syncView = (): void => {
      view.value = comfortConfig.values.thirdPerson ? 'third' : 'first';
    };
    syncView();
    onConfigChange(comfortConfig, (k) => k === 'thirdPerson' && syncView());
    view.addEventListener('change', () => {
      comfortConfig.values.thirdPerson = view.value === 'third';
      notifyConfigChange(comfortConfig, 'thirdPerson');
      view.blur();
    });
    const assist = this.el.querySelector<HTMLSelectElement>('select[data-k="assist"]')!;
    assist.value = catchConfig.values.assist;
    assist.addEventListener('change', () => {
      catchConfig.values.assist = assist.value;
      notifyConfigChange(catchConfig, 'assist');
      assist.blur();
    });
    const rails = this.el.querySelector<HTMLSelectElement>('select[data-k="rails"]')!;
    rails.value = rideConfig.values.railAssist;
    rails.addEventListener('change', () => {
      rideConfig.values.railAssist = rails.value;
      notifyConfigChange(rideConfig, 'railAssist');
      rails.blur();
    });
    const peak = this.el.querySelector<HTMLButtonElement>('button[data-k="peak"]')!;
    peak.addEventListener('click', () => {
      onStartAtPeak();
      peak.blur();
    });

    this.visible = tutorialConfig.values.showControlsAtStart;
  }

  get visible(): boolean {
    return !this.el.classList.contains('hidden');
  }

  set visible(v: boolean) {
    this.el.classList.toggle('hidden', !v);
  }

  toggle(): void {
    this.visible = !this.visible;
  }

  /** Per frame: relabel the keys for lying/sitting vs standing, and light the keys being held. */
  update(standing: boolean, held: (code: string) => boolean): void {
    const mode = standing ? 'riding' : 'water';
    if (mode !== this.mode) {
      this.mode = mode;
      this.modeEl.textContent = standing ? 'Standing up (riding)' : 'In the water (lying or sitting)';
      for (const { cap, sub, def } of this.caps.values()) {
        const text = standing ? def.riding : def.water;
        sub.textContent = text ?? '';
        cap.classList.toggle('used', !!text && text !== '—');
      }
    }
    for (const [code, { cap }] of this.caps) cap.classList.toggle('down', held(code));
  }

  private setFov(v: number): void {
    cameraConfig.values.fov = v;
    notifyConfigChange(cameraConfig, 'fov');
  }
}

const FOV_KEY = 'fpvsurf.fov';

/** localStorage can throw in sandboxed frames (the artifact preview); settings then last for the visit only. */
function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // not persisted
  }
}
