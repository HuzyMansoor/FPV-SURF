/**
 * Every input the game understands, as named actions. Gameplay code only ever
 * asks about actions, never raw keys (spec §3). Gameplay actions from spec §7
 * are added in the phase that implements them.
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
  // Debug / meta
  'toggleDebugPanel',
] as const;

export type Action = (typeof ACTIONS)[number];

/** `code` is KeyboardEvent.code: physical key position, so WASD works on AZERTY/Dvorak too. */
export type Binding = { readonly kind: 'key'; readonly code: string } | { readonly kind: 'mouse'; readonly button: number };

export type BindingMap = Record<Action, readonly Binding[]>;

const key = (code: string): Binding => ({ kind: 'key', code });

/** Defaults. No Ctrl-based bindings: Ctrl+W closes the tab (spec §3). */
export const DEFAULT_BINDINGS: BindingMap = {
  camForward: [key('KeyW'), key('ArrowUp')],
  camBack: [key('KeyS'), key('ArrowDown')],
  camLeft: [key('KeyA'), key('ArrowLeft')],
  camRight: [key('KeyD'), key('ArrowRight')],
  camUp: [key('KeyE'), key('Space')],
  camDown: [key('KeyQ'), key('KeyC')],
  camBoost: [key('ShiftLeft'), key('ShiftRight')],
  toggleDebugPanel: [key('Backquote')],
};
