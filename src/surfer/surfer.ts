import { Euler, Quaternion, Vector3 } from 'three';
import { paddleConfig, rideConfig } from '../config';
import { makeWavePointSample, makeWaveSample, sampleWave, sampleWavePoint } from '../ocean/waveField';
import { SurferBody } from './boardPhysics';
import { ON_BOARD, type Outcome, type SurferIntent, type SurferStateName } from './stateMachine';
import { makePose, popUpPose, pronePose, sittingPose, standingPose, treadPose, tumblePose, type ArmStroke, type Pose, type PoseParams } from './pose';
import { tickCatching, tickDuckDive, tickPaddling, tickSitting } from './paddling';
import { popupWindow, tickPopUp } from './popup';
import { tickKickOut, tickRiding } from './riding';
import { tickLooseBoard, tickRecovering, tickResurfacing, tickWipeout } from './wipeout';

/** Break phases up to here are lip (pitching, tube); later is collapse/whitewater. */
const LIP_PHASE_END = 3.6;

export interface RideStats {
  /** Seconds standing (pop-up done) on this ride. */
  time: number;
  /** Seconds of that on the wave itself (on the face or in its whitewater), not drifting after it. */
  waveTime: number;
  /** Horizontal distance travelled while standing (m). */
  distance: number;
  maxSpeed: number;
  /** How it ended (for the last ride). */
  end: Outcome;
}

/** Board drifting on its leash while the surfer is off it. */
export interface LooseBoard {
  readonly pos: Vector3;
  readonly prevPos: Vector3;
  readonly vel: Vector3;
  heading: number;
  readonly quat: Quaternion;
  readonly prevQuat: Quaternion;
  readonly wave: ReturnType<typeof makeWaveSample>;
}

/**
 * One surfer: board + body physics and the state machine (spec §6).
 * Driven by a `SurferIntent` per tick, from the player controller now and
 * from an AI controller later: same physics for both (spec §10).
 */
export class Surfer {
  readonly body = new SurferBody();
  state: SurferStateName = 'paddling';
  stateTime = 0;
  /** Animation clock (s of sim time). */
  clock = 0;
  stamina = 1;

  // Paddling
  readonly left: ArmStroke = { t: Infinity };
  readonly right: ArmStroke = { t: Infinity };
  leftEff = 1;
  rightEff = 1;
  /** −1 left, +1 right, 0 none yet. */
  lastArm = 0;
  lastStrokeAt = -Infinity;
  autoTimer = 0;
  /** Paddling locked (s) after an early pop-up press. */
  lockout = 0;
  /** Board points shoreward ("PaddlingForWave"). */
  forWave = false;

  // Catching
  glideTime = 0;
  glideLost = 0;
  /** 0…1 how strongly the wave is carrying the board (camera feedback). */
  glide = 0;
  popUpDuration = 0;
  popUpLate = false;
  /** Forgiving pop-up: an early Space press waiting for the glide (s left). */
  popQueued = 0;
  /** Auto-angle: seconds of assist left, and the down-the-line direction (the side the wave peels to). */
  assistLeft = 0;
  readonly peelDir = new Vector3();
  /** Steering target the auto-angle wants this tick (world yaw), or NaN. The player rig turns the view toward it. */
  assistYaw = Number.NaN;
  /** Seconds since the feet landed on the deck in the pop-up (camera landing dip). */
  sinceLanded = Infinity;

  // Riding
  weight = 0;
  lean = 0;
  crouch = 0.35;
  sliding = false;
  /** Sideways acceleration the rails supplied this tick (m/s², + = toward the left). */
  railAccel = 0;
  slowTime = 0;
  /** Slip angle between the board and its path through the water (rad, signed). */
  slip = 0;
  /** Time the slip has been past the pro spin-out angle (s). */
  spinTime = 0;
  /** Pump compression (0 extended … 1 compressed) and the last tick's pump thrust (m/s², + = drive). */
  compress = 0;
  pumpAccel = 0;
  /** Hand in the face (0…1) and on which side of the board (+1 = board right). */
  handDrag = 0;
  handSide = 1;
  /** Grabbing a rail (0…1) and which (+1 = board right). */
  grab = 0;
  grabSide = 1;
  /** Time the head has been in breaking water this ride (s), for the lip grace. */
  lipTime = 0;

  // Wipeout
  holdTime = 0;
  tumblePitch = 0;
  tumbleRoll = 0;
  /** Camera shake (0…1), decays. */
  shake = 0;
  readonly loose: LooseBoard = {
    pos: new Vector3(),
    prevPos: new Vector3(),
    vel: new Vector3(),
    heading: 0,
    quat: new Quaternion(),
    prevQuat: new Quaternion(),
    wave: makeWaveSample(),
  };

  outcome: Outcome = 'none';
  outcomeAt = -Infinity;
  readonly ride: RideStats = { time: 0, waveTime: 0, distance: 0, maxSpeed: 0, end: 'none' };
  readonly lastRide: RideStats = { time: 0, waveTime: 0, distance: 0, maxSpeed: 0, end: 'none' };

  /** Pose for this tick (board frame on the board, body frame off it). */
  readonly pose: Pose = makePose();
  readonly poseParams: PoseParams = {
    strokePower: 0.3,
    strokeRecover: 0.5,
    left: this.left,
    right: this.right,
    crouch: 0.35,
    weight: 0,
    lookYaw: 0,
    stance: 1,
    clock: 0,
    handDrag: 0,
    handSide: 1,
    grab: 0,
    grabSide: 1,
  };
  private readonly poseA = makePose();
  private readonly poseB = makePose();
  private readonly headSample = makeWavePointSample();
  private readonly headColumn = makeWaveSample();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly tmp = new Vector3();
  private time = 0;

  get onBoard(): boolean {
    return ON_BOARD.has(this.state);
  }

  /** Put the surfer prone on the board at (x, z), facing `heading`. */
  spawn(x: number, z: number, heading: number, t: number): void {
    this.body.place(x, z, heading, t);
    this.time = t;
    this.stamina = 1;
    this.left.t = this.right.t = Infinity;
    this.glide = this.glideTime = 0;
    this.shake = 0;
    this.outcome = 'none';
    this.enter('paddling');
  }

  /** Record an outcome without a state change (e.g. an early press). */
  note(outcome: Outcome): void {
    this.outcome = outcome;
    this.outcomeAt = this.time;
  }

  enter(state: SurferStateName, outcome?: Outcome): void {
    if (this.state === 'riding' && state !== 'riding') this.endRide(outcome ?? 'none');
    if (state === 'riding') Object.assign(this.ride, { time: 0, waveTime: 0, distance: 0, maxSpeed: 0, end: 'none' });
    if ((state === 'wipeout' || state === 'resurfacing' || state === 'recovering') && this.onBoard) {
      // Off the board: the body point becomes the chest; the board floats on its leash.
      this.detachBoard();
      this.tmp.copy(this.pose.chest).applyQuaternion(this.body.quat).add(this.body.pos);
      this.body.pos.copy(this.tmp);
      this.body.prevPos.copy(this.tmp);
      this.tumblePitch = this.tumbleRoll = 0;
      this.shake = 1;
    }
    this.state = state;
    this.stateTime = 0;
    if (state !== 'paddling' && state !== 'catching') this.popQueued = 0;
    if (state !== 'popUp' && state !== 'riding') this.assistLeft = 0;
    if (outcome) {
      this.outcome = outcome;
      this.outcomeAt = this.time;
    }
  }

  private endRide(end: Outcome): void {
    Object.assign(this.lastRide, this.ride);
    this.lastRide.end = end;
  }

  tick(dt: number, intent: SurferIntent, t: number): void {
    this.time = t;
    this.clock += dt;
    this.stateTime += dt;
    this.shake = Math.max(0, this.shake - dt * 1.5);
    this.sinceLanded += dt;
    this.assistYaw = Number.NaN;
    this.body.begin(t, this.state === 'riding');
    if (!this.onBoard) {
      this.loose.prevPos.copy(this.loose.pos);
      this.loose.prevQuat.copy(this.loose.quat);
    }
    switch (this.state) {
      case 'sitting':
        tickSitting(this, dt, intent, t);
        break;
      case 'paddling':
        tickPaddling(this, dt, intent, t);
        break;
      case 'duckDive':
        tickDuckDive(this, dt, intent, t);
        break;
      case 'catching':
        tickCatching(this, dt, intent, t);
        break;
      case 'popUp':
        tickPopUp(this, dt, intent, t);
        break;
      case 'riding':
        tickRiding(this, dt, intent, t);
        break;
      case 'kickOut':
        tickKickOut(this, dt, intent, t);
        break;
      case 'wipeout':
        tickWipeout(this, dt, intent, t);
        break;
      case 'resurfacing':
        tickResurfacing(this, dt, intent, t);
        break;
      case 'recovering':
        tickRecovering(this, dt, intent, t);
        break;
    }
    if (!this.onBoard) tickLooseBoard(this, dt, t);
    this.updatePose(intent);
  }

  // ---- shared helpers for the state modules --------------------------------

  /** Advance both arms' stroke clocks. */
  advanceStrokes(dt: number): void {
    this.left.t += dt;
    this.right.t += dt;
  }

  /** Start a stroke with one arm (−1 left, +1 right) if that arm has recovered. Returns true if it started. */
  startStroke(arm: number, efficiency: number): boolean {
    const p = paddleConfig.values;
    const s = arm < 0 ? this.left : this.right;
    if (s.t < p.strokePower + p.strokeRecover * 0.6) return false;
    let eff = efficiency;
    if (this.lastArm === arm) eff *= p.sameArmEfficiency;
    else if (this.lastArm !== 0) {
      // Rhythm: alternating strokes keep full thrust up to the rhythm interval, then fade.
      const gap = this.clock - this.lastStrokeAt;
      if (gap > p.rhythmInterval) eff *= Math.max(0.6, p.rhythmInterval / gap);
    }
    s.t = 0;
    if (arm < 0) this.leftEff = eff;
    else this.rightEff = eff;
    this.lastArm = arm;
    this.lastStrokeAt = this.clock;
    this.stamina = Math.max(0, this.stamina - p.strokeCost);
    return true;
  }

  /** Thrust (m/s²) and yaw rate (rad/s) from the arms currently in their pull. */
  strokeOutput(): { thrust: number; yaw: number } {
    const p = paddleConfig.values;
    const fatigue = p.lowStaminaThrust + (1 - p.lowStaminaThrust) * Math.min(1, this.stamina / 0.4);
    const accel = (p.strokeImpulse / p.strokePower) * fatigue;
    let thrust = 0;
    let yaw = 0;
    if (this.left.t < p.strokePower) {
      thrust += accel * this.leftEff;
      yaw -= p.strokeYaw; // left arm pulls the left side forward: board turns right
    }
    if (this.right.t < p.strokePower) {
      thrust += accel * this.rightEff;
      yaw += p.strokeYaw;
    }
    return { thrust, yaw };
  }

  /** True while either arm is pulling. */
  get stroking(): boolean {
    const P = paddleConfig.values.strokePower;
    return this.left.t < P || this.right.t < P;
  }

  /** Eye position in world space for the current tick. */
  eyeWorld(out: Vector3): Vector3 {
    return out.copy(this.pose.eye).applyQuaternion(this.body.quat).add(this.body.pos);
  }

  /**
   * The water has closed over the surfer's head at a breaking wave.
   * `lipOnly`: count only a pitching or curling lip (phase < 3.6), not broken
   * whitewater. Prone paddlers get shoved by whitewater (flow drag), not
   * wiped out; only the lip landing on them does that.
   */
  headInBreakingWater(t: number, lipOnly = false): boolean {
    if (this.body.wave.phase < 1.5) return false;
    const e = this.eyeWorld(this.tmp);
    const s = sampleWavePoint(e.x, e.y, e.z, t, this.headSample);
    if (!s.isInsideWater || s.phase < 1.8) return false;
    if (!lipOnly) return true;
    // Prone: only water thrown over the head counts (inside an overhang, above the lowest surface),
    // not simply being under the surface (e.g. still coming up from a duck dive).
    return s.phase < LIP_PHASE_END && e.y > sampleWave(e.x, e.z, t, this.headColumn).height;
  }

  /** Free-body orientation from the heading and tumble angles (off the board). */
  setFreeOrientation(): void {
    this.euler.set(this.tumblePitch, this.body.heading, this.tumbleRoll);
    this.body.quat.setFromEuler(this.euler);
  }

  private detachBoard(): void {
    const l = this.loose;
    l.pos.copy(this.body.pos);
    l.prevPos.copy(this.body.pos);
    l.vel.copy(this.body.vel);
    l.heading = this.body.heading;
    l.quat.copy(this.body.quat);
    l.prevQuat.copy(this.body.quat);
  }

  private updatePose(intent: SurferIntent): void {
    const pp = this.poseParams;
    const p = paddleConfig.values;
    pp.strokePower = p.strokePower;
    pp.strokeRecover = p.strokeRecover;
    pp.crouch = this.crouch;
    pp.weight = this.weight;
    pp.clock = this.clock;
    const riding = this.state === 'riding';
    pp.handDrag = riding ? this.handDrag : 0;
    pp.handSide = this.handSide;
    pp.grab = riding ? this.grab : 0;
    pp.grabSide = this.grabSide;
    pp.stance = rideConfig.values.stance === 'goofy' ? -1 : 1;
    const relYaw = intent.lookYaw - this.body.heading;
    pp.lookYaw = Math.atan2(Math.sin(relYaw), Math.cos(relYaw));
    switch (this.state) {
      case 'sitting':
        sittingPose(pp, this.pose);
        break;
      case 'popUp':
        popUpPose(pp, Math.min(this.stateTime / Math.max(this.popUpDuration, 1e-3), 1), pronePose(pp, this.poseA), standingPose(pp, this.poseB), this.pose);
        break;
      case 'riding':
        standingPose(pp, this.pose);
        break;
      case 'wipeout':
        tumblePose(pp, this.pose);
        break;
      case 'resurfacing':
      case 'recovering':
        treadPose(pp, this.pose);
        break;
      default:
        pronePose(pp, this.pose);
    }
  }

  /** Debug: one-line state summary. */
  describe(): string {
    const b = this.body;
    const extra =
      this.state === 'catching'
        ? `  glide ${this.glideTime.toFixed(2)}/${popupWindow().toFixed(2)} s`
        : this.state === 'riding'
          ? `  ride ${this.ride.waveTime.toFixed(1)} s on the wave  slip ${(this.slip * 57.3).toFixed(0)}°${this.sliding ? ' SLIDE' : ''}`
          : this.state === 'wipeout'
            ? `  hold ${Math.max(0, this.holdTime - this.stateTime).toFixed(1)} s`
            : '';
    return `${this.state}${this.forWave && this.state === 'paddling' ? ' (for wave)' : ''}  ${b.speed.toFixed(1)} m/s  stamina ${(this.stamina * 100).toFixed(0)}%${extra}`;
  }
}
