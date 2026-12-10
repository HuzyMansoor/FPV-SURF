import type { Cue } from '../surfer/coach';
import type { Outcome } from '../surfer/stateMachine';
import type { Surfer } from '../surfer/surfer';

/**
 * Lesson prompt (spec §15): one short line at the top of the screen, a
 * second smaller line, an arrow to the takeoff when you're out of position,
 * and a countdown bar while a wave is coming. Plain DOM, no GPU cost.
 */
export class CoachView {
  private readonly el: HTMLDivElement;
  private readonly main: HTMLDivElement;
  private readonly sub: HTMLDivElement;
  private readonly arrow: HTMLDivElement;
  private readonly bar: HTMLDivElement;
  private readonly barFill: HTMLDivElement;
  private lastKey = '';

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'coach';
    this.arrow = document.createElement('div');
    this.arrow.className = 'coach-arrow';
    this.arrow.textContent = '↑';
    this.main = document.createElement('div');
    this.main.className = 'coach-main';
    this.sub = document.createElement('div');
    this.sub.className = 'coach-sub';
    this.bar = document.createElement('div');
    this.bar.className = 'coach-bar';
    this.barFill = document.createElement('div');
    this.bar.appendChild(this.barFill);
    this.el.append(this.arrow, this.main, this.sub, this.bar);
    parent.appendChild(this.el);
  }

  /** `lessonOn`: full prompts; off still shows the post-ride card. `lookYaw`: camera yaw, for the arrow. */
  update(cue: Cue, s: Surfer, lessonOn: boolean, lookYaw: number, turnLead: number): void {
    let kind = cue.kind;
    if (!lessonOn && !(kind === 'tip' && cue.outcome === 'rideOver')) kind = 'none';
    const [main, sub, tone] = this.text(kind, cue, s);
    this.el.style.opacity = kind === 'none' ? '0' : '1';
    if (kind === 'none') return;
    const key = `${main}|${sub}|${tone}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.main.textContent = main;
      this.sub.textContent = sub;
      this.el.dataset['tone'] = tone;
    }
    // Arrow toward the takeoff, relative to where you look.
    const showArrow = kind === 'goToPeak';
    this.arrow.style.display = showArrow ? 'block' : 'none';
    if (showArrow) {
      const rel = cue.peakYaw - lookYaw; // + = to the left
      this.arrow.style.transform = `rotate(${(-rel * 180) / Math.PI}deg)`;
    }
    // Countdown while a wave is coming.
    const counting = (kind === 'turn' || kind === 'getReady' || kind === 'paddle') && cue.tWave > 0 && Number.isFinite(cue.tWave);
    this.bar.style.display = counting ? 'block' : 'none';
    if (counting) this.barFill.style.width = `${Math.max(0, Math.min(1, 1 - cue.tWave / turnLead)) * 100}%`;
  }

  private text(kind: Cue['kind'], c: Cue, s: Surfer): [string, string, string] {
    const ft = `${c.faceFt.toFixed(0)} ft`;
    const secs = `${Math.max(0, c.tWave).toFixed(0)} s`;
    switch (kind) {
      case 'goToPeak':
        return ['Paddle to the takeoff spot', `${c.peakDistance.toFixed(0)} m · follow the arrow · A/D to paddle, mouse to steer`, 'info'];
      case 'wait':
        return Number.isFinite(c.tWave)
          ? ['Wait here for a good wave', `next one (${ft}) in ~${secs} · face out to sea and watch it come · S sits up`, 'info']
          : ['Wait here — it’s a lull', 'no set in sight yet · S sits up', 'info'];
      case 'duckDive':
        return ['DUCK DIVE! (Space)', 'push the board under the wave', 'warn'];
      case 'turn':
        return ['Wave coming — turn to face the beach', `${ft} in ${secs} · steer with the mouse toward the shore`, 'warn'];
      case 'getReady':
        return ['Get ready…', `${ft} in ${secs} · paddle when it says PADDLE`, 'warn'];
      case 'paddle':
        return ['PADDLE!', 'tap A and D one after the other, fast (or hold W) · nose to the beach', 'go'];
      case 'queued':
        return ['Space held — keep paddling', 'you’ll stand the moment the wave picks you up', 'go'];
      case 'popUp':
        return ['SPACE — pop up!', 'you’re gliding: the wave has you', 'go'];
      case 'ride':
        return ['Look along the wave to ride it', 'mouse sets the line · W/S weight · A/D lean · X kick out', 'info'];
      case 'climbOn':
        return ['Climbing back on…', '', 'info'];
      case 'tip':
        return tipText(c.outcome, s);
      default:
        return ['', '', 'info'];
    }
  }
}

function tipText(o: Outcome, s: Surfer): [string, string, string] {
  switch (o) {
    case 'early':
      return ['Too early', 'wait until the board tips down and starts to glide, then Space', 'bad'];
    case 'missed':
      return ['Missed — the wave passed under you', 'start paddling a little sooner and keep the nose to the beach', 'bad'];
    case 'pearl':
      return ['Nose dive!', 'pop up as soon as the glide starts — don’t wait', 'bad'];
    case 'lip':
      return ['The lip landed on you', 'sit a little further out, or go a little earlier', 'bad'];
    case 'pitched':
      return ['Too steep — over the falls', 'angle along the wave: look sideways down the line as you stand', 'bad'];
    case 'spinOut':
      return ['Spun out — the tail let go', 'ease off: less back foot or lean, or grab the rail (Q/E) to hold the line', 'bad'];
    case 'rideOver': {
      const r = s.lastRide;
      return [`Ride: ${r.waveTime.toFixed(1)} s on the wave · ${r.distance.toFixed(0)} m`, `top speed ${(r.maxSpeed * 3.6).toFixed(0)} km/h · paddle back out for another`, 'good'];
    }
    default:
      return ['', '', 'info'];
  }
}
