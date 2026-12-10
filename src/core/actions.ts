/**
 * Every input the game understands, as named actions. Gameplay code only ever
 * asks about actions, never raw keys (spec §3).
 */
export const ACTIONS = [
  // Debug free cam
  'camForward',
  'camBack',
  'camLeft',
  'camRight',
  'camUp',
  'camDown',
  'camBoost',
  // Surfer (spec §7). Several actions share a key; the surfer's state decides which it reads.
  'paddleLeft',
  'paddleRight',
  'autoPaddle',
  'sitToggle',
  'duckDive',
  'popUp',
  'weightFront',
  'weightBack',
  'leanLeft',
  'leanRight',
  'kickOut',
  'pump',
  'handDrag',
  'grabRailLeft',
  'grabRailRight',
  'replay',
  // Replay transport (only read while a replay is playing)
  'replayPause',
  'replaySlower',
  'replayFaster',
  'replayBack',
  'replayForward',
  'freeLook',
  // Keyboard look (also the steering fallback where the mouse can't be captured)
  'lookLeft',
  'lookRight',
  'lookUp',
  'lookDown',
  // Debug / meta
  'cycleCamera',
  'toggleHelp',
  'toggleDebugPanel',
] as const;

export type Action = (typeof ACTIONS)[number];

/** `code` is KeyboardEvent.code: physical key position, so WASD works on AZERTY/Dvorak too. */
export type Binding = { readonly kind: 'key'; readonly code: string } | { readonly kind: 'mouse'; readonly button: number };

export type BindingMap = Record<Action, readonly Binding[]>;

const key = (code: string): Binding => ({ kind: 'key', code });
const mouse = (button: number): Binding => ({ kind: 'mouse', button });

/** Defaults. No Ctrl-based bindings: Ctrl+W closes the tab (spec §3). */
export const DEFAULT_BINDINGS: BindingMap = {
  camForward: [key('KeyW'), key('ArrowUp')],
  camBack: [key('KeyS'), key('ArrowDown')],
  camLeft: [key('KeyA'), key('ArrowLeft')],
  camRight: [key('KeyD'), key('ArrowRight')],
  camUp: [key('KeyE'), key('Space')],
  camDown: [key('KeyQ'), key('KeyC')],
  camBoost: [key('ShiftLeft'), key('ShiftRight')],
  paddleLeft: [key('KeyA')],
  paddleRight: [key('KeyD')],
  autoPaddle: [key('KeyW')],
  sitToggle: [key('KeyS')],
  duckDive: [key('Space')],
  popUp: [key('Space')],
  weightFront: [key('KeyW')],
  weightBack: [key('KeyS')],
  leanLeft: [key('KeyA')],
  leanRight: [key('KeyD')],
  kickOut: [key('KeyX')],
  pump: [key('ShiftLeft'), key('ShiftRight')],
  handDrag: [key('KeyC')],
  grabRailLeft: [key('KeyQ')],
  grabRailRight: [key('KeyE')],
  replay: [key('KeyR')],
  replayPause: [key('Space')],
  replaySlower: [key('ArrowDown')],
  replayFaster: [key('ArrowUp')],
  replayBack: [key('ArrowLeft')],
  replayForward: [key('ArrowRight')],
  freeLook: [mouse(2)],
  lookLeft: [key('ArrowLeft')],
  lookRight: [key('ArrowRight')],
  lookUp: [key('ArrowUp')],
  lookDown: [key('ArrowDown')],
  cycleCamera: [key('KeyV')],
  toggleHelp: [key('KeyH')],
  toggleDebugPanel: [key('Backquote')],
};
