import { tutorialConfig } from '../config';
import { makeFieldSample } from '../ocean/nearshoreField';
import type { getWaveModel } from '../ocean/waveField';
import { lineupSpawn } from '../world/spawn';
import { isGliding } from './popup';
import type { Surfer } from './surfer';
import type { Outcome } from './stateMachine';

type WaveModel = ReturnType<typeof getWaveModel>;

const TWO_PI = Math.PI * 2;
/** Crests to look ahead for a good wave (a long-period lull can hide the next set further out). */
const LOOKAHEAD_CRESTS = 14;
/** Facing within this of straight at the beach counts as "facing the beach" (cos of ~55°). */
const FACING_SHORE_COS = 0.57;
/** Seconds before a wave reaches you, out of position, to call the duck dive (about the dive's own lead). */
const DUCK_LEAD = 1.2;

export type CueKind =
  | 'none'
  | 'goToPeak'
  | 'wait'
  | 'duckDive'
  | 'turn'
  | 'getReady'
  | 'paddle'
  | 'popUp'
  | 'queued'
  | 'ride'
  | 'climbOn'
  | 'tip';

export interface Cue {
  kind: CueKind;
  /** Seconds until the next good wave's crest reaches you (−: it just passed). Infinity: none in sight. */
  tWave: number;
  /** Its face height at the lineup (ft). */
  faceFt: number;
  /** Takeoff spot: distance (m) and world yaw toward it (camera convention: forward = (−sin, −cos)). */
  peakDistance: number;
  peakYaw: number;
  /** For 'tip': the outcome it explains, and the ride stats when it was a ride. */
  outcome: Outcome;
  /** True when the surfer is pointed at the beach. */
  facingShore: boolean;
}

/**
 * Lesson coach (spec §15 onboarding): reads the surfer and the wave model and
 * says what to do next: get to the takeoff, wait, turn for the beach,
 * paddle, pop up, ride; after a miss or wipeout, why it happened. It uses
 * only the same wave truth the physics uses (the set schedule and crest
 * phase at your position), never scripted timings. No DOM here, so the
 * headless harness can follow it like a player would.
 */
export class Coach {
  readonly cue: Cue = { kind: 'none', tWave: Infinity, faceFt: 0, peakDistance: 0, peakYaw: 0, outcome: 'none', facingShore: false };
  /** Waves caught (popped up and rode) since the start: the lesson fades after a few. */
  catches = 0;
  private lastOutcomeAt = -Infinity;
  private tipOutcome: Outcome = 'none';
  private tipUntil = -Infinity;
  private spot = { x: 0, z: 0 };
  private spotAt = -Infinity;
  private readonly fs = makeFieldSample();

  constructor(private readonly w: WaveModel) {}

  /** Prompts showing at all (auto mode fades them after enough catches). */
  get active(): boolean {
    const mode = tutorialConfig.values.prompts;
    if (mode === 'off') return false;
    return mode === 'always' || this.catches < tutorialConfig.values.lessonCatches;
  }

  update(s: Surfer, t: number): Cue {
    const c = tutorialConfig.values;
    const cue = this.cue;
    const b = s.body;
    const f = this.w.field;

    // The takeoff spot follows the swell size (and the config), so refresh it now and then.
    if (t - this.spotAt > 2 || t < this.spotAt) {
      const sp = lineupSpawn(this.w);
      this.spot.x = sp.x;
      this.spot.z = sp.z;
      this.spotAt = t;
    }

    // Swell direction and phase where you are.
    const fp = f.sample(b.pos.x, b.pos.z, this.fs);
    const kLen = Math.hypot(fp.kx, fp.kz) || 1;
    const khx = fp.kx / kLen;
    const khz = fp.kz / kLen;
    const fwdX = -Math.sin(b.heading);
    const fwdZ = -Math.cos(b.heading);
    cue.facingShore = fwdX * khx + fwdZ * khz > FACING_SHORE_COS;

    // Next good crest at your position: crest n passes x when φ(x) − ωt = 2πn.
    this.nextWave(fp.phi, fp.tau, t, c.minFaceFt, c.paddleAfter);

    // Where the takeoff is, relative to you.
    const dx = this.spot.x - b.pos.x;
    const dz = this.spot.z - b.pos.z;
    cue.peakDistance = Math.hypot(dx, dz);
    cue.peakYaw = Math.atan2(-dx, -dz);
    const along = -(dx * khx + dz * khz); // + = you are shoreward of the spot
    const side = Math.abs(dx * khz - dz * khx);
    const inZone = along > -c.zoneSeaward && along < c.zoneShoreward && side < c.zoneSideways;

    // Outcomes: a new one starts a tip (or counts a catch).
    if (s.outcomeAt !== this.lastOutcomeAt) {
      this.lastOutcomeAt = s.outcomeAt;
      const o = s.outcome;
      if (o === 'caught' || o === 'late') this.catches++;
      if (o !== 'caught' && o !== 'late' && o !== 'none' && o !== 'kickOut') {
        this.tipOutcome = o;
        this.tipUntil = t + c.tipTime;
      }
    }
    cue.outcome = this.tipOutcome;

    cue.kind = this.pick(s, t, inZone);
    return cue;
  }

  private pick(s: Surfer, t: number, inZone: boolean): CueKind {
    const c = tutorialConfig.values;
    const cue = this.cue;
    switch (s.state) {
      case 'popUp':
      case 'kickOut':
        return 'none';
      case 'riding':
        return s.stateTime < 4 ? 'ride' : 'none';
      case 'catching':
        if (s.popQueued > 0) return 'queued';
        return isGliding(s) ? 'popUp' : 'paddle';
      case 'wipeout':
      case 'resurfacing':
        return t < this.tipUntil ? 'tip' : 'none';
      case 'recovering':
        return 'climbOn';
      default:
        break;
    }
    if (s.popQueued > 0) return 'queued';
    // Paddling, sitting or duck diving: a tip after a miss first, unless a wave needs you now.
    const waveNow = cue.tWave < c.paddleLead && cue.tWave > -c.paddleAfter;
    const atPeak = inZone || cue.peakDistance < 35;
    // Inside, a wave that reaches you is whitewater: go under it.
    if (!atPeak && !cue.facingShore && cue.tWave < DUCK_LEAD && cue.tWave > -0.3) {
      return s.state === 'duckDive' ? 'none' : 'duckDive';
    }
    if (t < this.tipUntil && !waveNow) return 'tip';
    if (waveNow && atPeak) return cue.facingShore ? 'paddle' : 'turn';
    if (cue.tWave < c.turnLead && cue.tWave >= c.paddleLead && atPeak) {
      return cue.facingShore ? 'getReady' : 'turn';
    }
    if (!inZone) return 'goToPeak';
    return 'wait';
  }

  /** Fills tWave/faceFt with the next crest big enough to ride reaching your position. */
  private nextWave(phi: number, tau: number, t: number, minFt: number, after: number): void {
    const w = this.w;
    const cue = this.cue;
    cue.tWave = Infinity;
    cue.faceFt = 0;
    const q = (phi - w.omega * t) / TWO_PI;
    // Start one crest back so a wave that has just passed keeps the paddle cue for `after` seconds.
    const n0 = Math.ceil(q);
    for (let n = n0; n > n0 - LOOKAHEAD_CRESTS; n--) {
      const tn = (phi - TWO_PI * n) / w.omega;
      if (tn - t < -after) continue;
      const ft = w.schedule.faceFtForAmplitude(w.schedule.envelope(tn - tau));
      if (ft >= minFt) {
        cue.tWave = tn - t;
        cue.faceFt = ft;
        return;
      }
    }
  }
}
