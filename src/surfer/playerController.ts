import { MathUtils } from 'three';
import type { Input } from '../core/input';
import { cameraConfig, rideConfig } from '../config';
import { makeIntent, type SurferIntent } from './stateMachine';
import type { Surfer } from './surfer';

/** Keyboard look rate (rad/s) for the arrow keys. */
const KEY_LOOK_RATE = 1.6;
/** Time for the head to swing back to the steering direction after free-look (s). */
const FREE_LOOK_RETURN = 0.3;

/**
 * Turns raw input into a `SurferIntent` (spec §7). Look = steer: the board
 * turns toward where you look ("the head leads the turn"). Hold right mouse
 * to free-look: the head turns, steering stays where it was; on release the
 * head swings back to the steering direction and look-steering resumes.
 * Arrow keys look too, and while riding A/D swing the look as well as
 * setting lean, so the game is playable where the mouse can't be captured.
 */
/**
 * Start-of-session look pitch (rad, down): low enough that the hands
 * reaching to the catch are in view while paddling (spec §5.2).
 */
/** How fast the view follows the pop-up auto-angle (1/s). */
const ASSIST_LOOK_RATE = 3;
const START_PITCH = -0.3;

export class PlayerController {
  lookYaw = 0;
  lookPitch = START_PITCH;
  steerYaw = 0;
  private freeLooking = false;
  private returnLeft = 0;
  readonly intent: SurferIntent = makeIntent();

  reset(yaw: number): void {
    this.lookYaw = this.steerYaw = yaw;
    this.lookPitch = START_PITCH;
    this.freeLooking = false;
    this.returnLeft = 0;
  }

  /** Per rendered frame: mouse look (never lags the display). */
  updateFrame(input: Input, surfer: Surfer): void {
    const { dx, dy } = input.consumeLook();
    const c = cameraConfig.values;
    this.lookYaw -= dx * c.mouseSensitivity;
    this.lookPitch -= dy * c.mouseSensitivity * (c.invertY ? -1 : 1);
    this.clampPitch(surfer);
    input.consumeWheel();
  }

  /** Per sim tick: keyboard look, free-look, and the intent for this tick. */
  tick(dt: number, input: Input, surfer: Surfer): SurferIntent {
    const i = this.intent;
    const riding = surfer.state === 'riding' || surfer.state === 'popUp';
    this.lookYaw += input.axis('lookRight', 'lookLeft') * KEY_LOOK_RATE * dt;
    this.lookPitch += input.axis('lookDown', 'lookUp') * KEY_LOOK_RATE * 0.6 * dt;
    const lean = riding ? input.axis('leanLeft', 'leanRight') : 0;
    if (riding) this.lookYaw -= lean * rideConfig.values.keyTurnRate * dt;
    this.clampPitch(surfer);

    const held = input.isDown('freeLook');
    if (held) {
      this.freeLooking = true;
      this.returnLeft = 0;
    } else if (this.freeLooking) {
      this.freeLooking = false;
      this.returnLeft = FREE_LOOK_RETURN;
    }
    if (this.returnLeft > 0) {
      // Swing the head back to where the board is being steered.
      this.returnLeft -= dt;
      const diff = Math.atan2(Math.sin(this.steerYaw - this.lookYaw), Math.cos(this.steerYaw - this.lookYaw));
      this.lookYaw += diff * (1 - Math.exp(-12 * dt));
      if (this.returnLeft <= 0) this.lookYaw = this.steerYaw;
    } else if (!this.freeLooking) {
      // Forgiving pop-up: the view swings with the auto-angle, so you end up
      // looking (and so steering) down the line, and own the line from there.
      if (!Number.isNaN(surfer.assistYaw)) {
        const d = Math.atan2(Math.sin(surfer.assistYaw - this.lookYaw), Math.cos(surfer.assistYaw - this.lookYaw));
        this.lookYaw += d * (1 - Math.exp(-ASSIST_LOOK_RATE * dt));
      }
      this.steerYaw = this.lookYaw;
    }

    i.steerYaw = this.steerYaw;
    i.lookYaw = this.lookYaw;
    i.lookPitch = this.lookPitch;
    i.paddleLeft = !riding && input.pressedThisTick('paddleLeft');
    i.paddleRight = !riding && input.pressedThisTick('paddleRight');
    i.autoPaddle = !riding && input.isDown('autoPaddle');
    i.sitToggle = !riding && input.pressedThisTick('sitToggle');
    i.duckDive = input.pressedThisTick('duckDive');
    i.popUp = input.pressedThisTick('popUp');
    i.weight = riding ? input.axis('weightBack', 'weightFront') : 0;
    i.lean = lean;
    i.kickOut = input.pressedThisTick('kickOut');
    i.pump = riding && input.isDown('pump');
    i.handDrag = riding && input.isDown('handDrag');
    i.grabRail = riding ? input.axis('grabRailLeft', 'grabRailRight') : 0;
    return i;
  }

  get isFreeLooking(): boolean {
    return this.freeLooking || this.returnLeft > 0;
  }

  private clampPitch(surfer: Surfer): void {
    const prone = surfer.state === 'paddling' || surfer.state === 'catching' || surfer.state === 'duckDive' || surfer.state === 'kickOut';
    const lo = MathUtils.degToRad(prone ? -65 : -80);
    const hi = MathUtils.degToRad(prone ? 50 : 75);
    this.lookPitch = MathUtils.clamp(this.lookPitch, lo, hi);
  }
}
