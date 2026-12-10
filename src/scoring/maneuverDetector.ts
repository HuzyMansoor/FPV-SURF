import { maneuverConfig } from '../config';
import type { Outcome, SurferStateName } from '../surfer/stateMachine';
import type { TelemetryFrame } from './telemetry';

export type ManeuverKind =
  | 'bottomTurn'
  | 'topTurn'
  | 'snap'
  | 'reentry'
  | 'cutback'
  | 'roundhouse'
  | 'carve'
  | 'floater'
  | 'tube'
  | 'pumping'
  | 'kickOut'
  | 'wipeout';

export interface Maneuver {
  kind: ManeuverKind;
  /** Human label, e.g. "Frontside bottom turn". */
  label: string;
  t0: number;
  t1: number;
  /** Heading change (°) for turns, seconds for tubes/floaters, speed gained for pumping. */
  amount: number;
  /** Made (landed / clean exit / rode away); false = fell or got caught. */
  made: boolean;
  detail: string;
}

const DEG = 180 / Math.PI;

interface TurnTrack {
  t0: number;
  theta0: number;
  dir: number;
  dpsi: number;
  peakRate: number;
  slide: number;
  fMin: number;
  fMax: number;
  minLip: number;
  quiet: number;
}

interface Pending {
  m: Maneuver;
  confirmAt: number;
}

/**
 * Labels maneuvers from physics telemetry (spec §8), never from the controls.
 * Turns are segments of sustained yaw rate; each is classified by the line on
 * the face before and after (down → up = bottom turn, up → down = top turn,
 * shoulder → pocket = cutback), where on the face it happened, how hard the
 * tail let go and how close to the lip. Floaters (riding on top of the lip),
 * tube rides (head under the lip) and pumping come from their own signals.
 * Made-or-not is confirmed a moment later from whether the surfer is still up.
 */
export class ManeuverDetector {
  readonly maneuvers: Maneuver[] = [];
  /** What is happening right now, for the debug overlay. */
  current = '';
  private turn: TurnTrack | null = null;
  private readonly thetaHist: Array<{ t: number; theta: number }> = [];
  private lastT = Number.NaN;
  private lastCutback: Maneuver | null = null;
  private floaterStart = Number.NaN;
  private tubeStart = Number.NaN;
  private tubeLast = Number.NaN;
  private readonly pumps: number[] = [];
  private pumpSeg: { t0: number; speed0: number; n: number } | null = null;
  private pumpHigh = false;
  private lastSpeed = 0;
  private readonly pending: Pending[] = [];
  private state: SurferStateName = 'paddling';

  reset(): void {
    this.maneuvers.length = 0;
    this.current = '';
    this.turn = null;
    this.thetaHist.length = 0;
    this.lastT = Number.NaN;
    this.lastCutback = null;
    this.floaterStart = this.tubeStart = this.tubeLast = Number.NaN;
    this.pumps.length = 0;
    this.pumpSeg = null;
    this.pumpHigh = false;
    this.pending.length = 0;
  }

  /** Feed one tick. */
  push(f: TelemetryFrame): void {
    const c = maneuverConfig.values;
    const dt = Number.isNaN(this.lastT) ? 0 : f.t - this.lastT;
    this.lastT = f.t;
    this.lastSpeed = f.speed;
    this.confirm(f.t, f.state === 'riding');
    if (f.state !== 'riding') {
      this.closeAll(f);
      this.state = f.state;
      this.current = '';
      return;
    }
    this.state = f.state;
    this.thetaHist.push({ t: f.t, theta: f.theta });
    while (this.thetaHist.length > 2 && this.thetaHist[0]!.t < f.t - 0.3) this.thetaHist.shift();
    this.trackTurn(f, dt, c);
    this.trackFloater(f, c);
    this.trackTube(f, c);
    this.trackPumps(f, c);
    this.current = this.describeNow(f);
  }

  /** The surfer changed state (wipeout, kick out, ride over). */
  onStateChange(from: SurferStateName, to: SurferStateName, outcome: Outcome, t: number): void {
    if (from !== 'riding') return;
    if (to === 'kickOut') this.add({ kind: 'kickOut', label: 'Kick out', t0: t, t1: t + 0.8, amount: 0, made: true, detail: '' });
    else if (to === 'wipeout') {
      this.add({ kind: 'wipeout', label: `Wipeout (${outcome})`, t0: t, t1: t + 1, amount: 0, made: false, detail: outcome });
      for (const p of this.pending) p.m.made = false;
      this.pending.length = 0;
    }
  }

  // ---- turns -----------------------------------------------------------------

  private trackTurn(f: TelemetryFrame, dt: number, c: typeof maneuverConfig.values): void {
    const rate = f.yawRate;
    const tr = this.turn;
    if (!tr) {
      if (Math.abs(rate) > c.turnStartRate) {
        this.turn = {
          t0: f.t,
          theta0: this.thetaHist[0]!.theta,
          dir: Math.sign(rate),
          dpsi: 0,
          peakRate: 0,
          slide: 0,
          fMin: Infinity,
          fMax: -Infinity,
          minLip: Infinity,
          quiet: 0,
        };
      }
      return;
    }
    tr.dpsi += rate * dt;
    tr.peakRate = Math.max(tr.peakRate, Math.abs(rate));
    if (f.sliding) tr.slide += dt;
    if (!Number.isNaN(f.facePos)) {
      tr.fMin = Math.min(tr.fMin, f.facePos);
      tr.fMax = Math.max(tr.fMax, f.facePos);
    }
    tr.minLip = Math.min(tr.minLip, f.distanceToLip);
    const reversed = Math.sign(rate) !== tr.dir && Math.abs(rate) > c.turnStartRate;
    if (Math.abs(rate) < c.turnEndRate) tr.quiet += dt;
    else tr.quiet = 0;
    if (tr.quiet >= c.turnEndHold || reversed) {
      this.endTurn(tr, f, c);
      this.turn = null;
      if (reversed) this.trackTurn(f, 0, c);
    }
  }

  private endTurn(tr: TurnTrack, f: TelemetryFrame, c: typeof maneuverConfig.values): void {
    const deg = Math.abs(tr.dpsi) * DEG;
    if (deg < c.minTurn) return;
    const th0 = tr.theta0 * DEG;
    const th1 = f.theta * DEG;
    const cos0 = Math.cos(tr.theta0);
    const cos1 = Math.cos(f.theta);
    const side = f.frontside ? 'Frontside' : 'Backside';
    const base = { t0: tr.t0, t1: f.t, amount: deg, made: true };
    const detail = `${deg.toFixed(0)}° line ${th0.toFixed(0)}°→${th1.toFixed(0)}° face ${fmt(tr.fMin)}–${fmt(tr.fMax)} peak ${tr.peakRate.toFixed(1)} rad/s slide ${tr.slide.toFixed(2)} s`;
    // Rebound after a cutback: back toward the shoulder → the cutback was a roundhouse.
    const lc = this.lastCutback;
    if (lc && tr.t0 - lc.t1 <= c.roundhouseGap && cos0 < c.cutbackCos && cos1 > c.cutbackCos) {
      lc.kind = 'roundhouse';
      lc.label = 'Roundhouse cutback';
      lc.amount += deg;
      lc.t1 = f.t;
      lc.detail += ` + rebound ${deg.toFixed(0)}°${f.foam > 0.3 ? ' off the whitewater' : ''}`;
      this.lastCutback = null;
      return;
    }
    if (deg >= c.cutback && cos0 > c.cutbackCos && cos1 < -c.cutbackCos) {
      const m: Maneuver = { kind: 'cutback', label: 'Cutback', ...base, detail };
      this.add(m);
      this.lastCutback = m;
      return;
    }
    const L = c.lineAngle;
    // Where no face could be measured (small or broken wave), the line alone decides.
    const noFace = !Number.isFinite(tr.fMin);
    if (th0 < -L && th1 > L && (noFace || tr.fMin < c.bottomFace)) {
      this.add({ kind: 'bottomTurn', label: `${side} bottom turn`, ...base, detail });
      return;
    }
    if (th0 > L && th1 < -L && (noFace || tr.fMax > c.topFace)) {
      if (tr.minLip <= c.reentryLip) this.add({ kind: 'reentry', label: `${side} re-entry`, ...base, detail });
      else if (tr.peakRate >= c.snapRate && tr.slide >= c.snapSlide) this.add({ kind: 'snap', label: `${side} snap`, ...base, detail });
      else this.add({ kind: 'topTurn', label: `${side} top turn`, ...base, detail });
      return;
    }
    this.add({ kind: 'carve', label: `Carve ${deg.toFixed(0)}°`, ...base, detail });
  }

  // ---- floaters, tubes, pumps ----------------------------------------------------

  private trackFloater(f: TelemetryFrame, c: typeof maneuverConfig.values): void {
    if (f.layer >= 1) {
      if (Number.isNaN(this.floaterStart)) this.floaterStart = f.t;
    } else if (!Number.isNaN(this.floaterStart)) {
      const dur = f.t - this.floaterStart;
      if (dur >= c.floaterTime) {
        const m: Maneuver = { kind: 'floater', label: 'Floater', t0: this.floaterStart, t1: f.t, amount: dur, made: true, detail: `${dur.toFixed(2)} s over the lip` };
        this.add(m, f.t + c.landingTime);
      }
      this.floaterStart = Number.NaN;
    }
  }

  private trackTube(f: TelemetryFrame, c: typeof maneuverConfig.values): void {
    if (f.inTube) {
      if (Number.isNaN(this.tubeStart)) this.tubeStart = f.t;
      this.tubeLast = f.t;
    } else if (!Number.isNaN(this.tubeStart) && f.t - this.tubeLast > c.tubeGap) this.endTube(c);
  }

  private endTube(c: typeof maneuverConfig.values): void {
    const dur = this.tubeLast - this.tubeStart;
    if (dur >= c.tubeTime) {
      this.add(
        { kind: 'tube', label: 'Tube ride', t0: this.tubeStart, t1: this.tubeLast, amount: dur, made: true, detail: `${dur.toFixed(1)} s covered` },
        this.tubeLast + c.cleanExit,
      );
    }
    this.tubeStart = this.tubeLast = Number.NaN;
  }

  private trackPumps(f: TelemetryFrame, c: typeof maneuverConfig.values): void {
    const high = f.pumpAccel > c.pumpPeak;
    if (high && !this.pumpHigh) this.pumps.push(f.t);
    this.pumpHigh = high;
    while (this.pumps.length > 0 && this.pumps[0]! < f.t - c.pumpWindow) this.pumps.shift();
    const seg = this.pumpSeg;
    if (!seg) {
      if (this.pumps.length >= c.pumpCount) this.pumpSeg = { t0: this.pumps[0]!, speed0: f.speed, n: this.pumps.length };
    } else if (this.pumps.length === 0) {
      this.endPumping(f.t, f.speed);
    } else if (high && this.pumps[this.pumps.length - 1] === f.t) seg.n++;
  }

  private endPumping(t: number, speed: number): void {
    const seg = this.pumpSeg;
    if (!seg) return;
    const gain = speed - seg.speed0;
    this.add({ kind: 'pumping', label: `Pumping ×${seg.n}`, t0: seg.t0, t1: t, amount: gain, made: true, detail: `${gain >= 0 ? '+' : ''}${gain.toFixed(1)} m/s` });
    this.pumpSeg = null;
  }

  // ---- bookkeeping -------------------------------------------------------------

  private closeAll(f: TelemetryFrame): void {
    const c = maneuverConfig.values;
    if (this.state !== 'riding') return;
    if (this.turn) this.endTurn(this.turn, f, c);
    this.turn = null;
    if (!Number.isNaN(this.tubeStart)) this.endTube(c);
    if (!Number.isNaN(this.floaterStart)) this.trackFloater({ ...f, layer: 0 }, c);
    this.endPumping(f.t, this.lastSpeed);
    this.pumps.length = 0;
  }

  private add(m: Maneuver, confirmAt?: number): void {
    this.maneuvers.push(m);
    if (confirmAt !== undefined) this.pending.push({ m, confirmAt });
  }

  private confirm(t: number, riding: boolean): void {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i]!;
      if (t >= p.confirmAt || !riding) {
        if (p.m.kind === 'tube') p.m.label = p.m.made ? 'Tube ride — clean exit' : 'Tube ride — caught';
        if (p.m.kind === 'floater' && !p.m.made) p.m.label = 'Floater — fell';
        this.pending.splice(i, 1);
      }
    }
  }

  private describeNow(f: TelemetryFrame): string {
    const parts: string[] = [];
    if (this.turn) parts.push(`turning ${(Math.abs(this.turn.dpsi) * DEG).toFixed(0)}°`);
    if (!Number.isNaN(this.tubeStart)) parts.push(`TUBE ${(f.t - this.tubeStart).toFixed(1)} s`);
    if (!Number.isNaN(this.floaterStart)) parts.push('on the lip');
    if (this.pumpSeg) parts.push('pumping');
    return parts.join(' · ');
  }
}

function fmt(v: number): string {
  return Number.isFinite(v) ? v.toFixed(2) : '—';
}
