/**
 * Surfer state machine (spec §6.1), Phase 2 subset:
 *
 *   Sitting ⇄ Paddling → DuckDive → Paddling
 *   Paddling → Catching → PopUp → Riding → KickOut → Paddling
 *   Riding → (ride over) → Paddling
 *   any active state → Wipeout → Resurfacing → Recovering → Paddling
 *
 * "PaddlingForWave" is the Paddling state while the board points shoreward
 * (`Surfer.forWave`): there Space means pop-up; pointed out to sea it means
 * duck dive. Beach/EnteringWater, TurtleRoll and the riding sub-states
 * (turns, barrel, air) come in later phases.
 */
export type SurferStateName =
  | 'sitting'
  | 'paddling'
  | 'duckDive'
  | 'catching'
  | 'popUp'
  | 'riding'
  | 'kickOut'
  | 'wipeout'
  | 'resurfacing'
  | 'recovering';

/** States where the surfer is attached to the board (the rest: tumbling free, board on the leash). */
export const ON_BOARD: ReadonlySet<SurferStateName> = new Set<SurferStateName>([
  'sitting',
  'paddling',
  'duckDive',
  'catching',
  'popUp',
  'riding',
  'kickOut',
]);

/** Per-tick player (or AI) input, already resolved from raw keys by a controller. */
export interface SurferIntent {
  /** World yaw the surfer wants to go (look direction unless free-looking). */
  steerYaw: number;
  /** Where the head looks (world yaw/pitch); drives the head and the eyes. */
  lookYaw: number;
  lookPitch: number;
  paddleLeft: boolean;
  paddleRight: boolean;
  autoPaddle: boolean;
  sitToggle: boolean;
  duckDive: boolean;
  popUp: boolean;
  /** −1 back foot … +1 front foot. */
  weight: number;
  /** −1 … +1; magnitude = how hard to lean into the turn. */
  lean: number;
  kickOut: boolean;
  /** Shift held: compressing (release = extend). */
  pump: boolean;
  /** C held: hand in the face. */
  handDrag: boolean;
  /** Q/E held: grabbing the left (−1) / right (+1) rail; 0 = none. */
  grabRail: number;
}

export function makeIntent(): SurferIntent {
  return {
    steerYaw: 0,
    lookYaw: 0,
    lookPitch: 0,
    paddleLeft: false,
    paddleRight: false,
    autoPaddle: false,
    sitToggle: false,
    duckDive: false,
    popUp: false,
    weight: 0,
    lean: 0,
    kickOut: false,
    pump: false,
    handDrag: false,
    grabRail: 0,
  };
}

/** Why the last ride or attempt ended; shown in the debug overlay and used by the automated checks. */
export type Outcome =
  | 'none'
  | 'early'
  | 'missed'
  | 'caught'
  | 'late'
  | 'pearl'
  | 'lip'
  | 'pitched'
  | 'spinOut'
  | 'kickOut'
  | 'rideOver';
