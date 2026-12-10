import { maneuverConfig } from '../config';
import type { RideRecorder } from '../replay/rideRecorder';

/** Debug overlay (spec §16 Phase 3): what the detector sees right now and what it has labelled on this wave. */
export class ManeuverOverlay {
  private readonly el: HTMLDivElement;
  private readonly now: HTMLDivElement;
  private readonly tel: HTMLDivElement;
  private readonly list: HTMLDivElement;
  private shown = '';

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'mv-overlay hidden';
    this.now = document.createElement('div');
    this.now.className = 'mv-now';
    this.tel = document.createElement('div');
    this.list = document.createElement('div');
    this.el.append(this.now, this.tel, this.list);
    parent.appendChild(this.el);
  }

  update(rec: RideRecorder, visible: boolean): void {
    const f0 = rec.live;
    const on = visible && maneuverConfig.values.overlay && (f0.state === 'riding' || f0.state === 'popUp' || rec.current !== null);
    this.el.classList.toggle('hidden', !on);
    if (!on) return;
    const f = rec.live;
    const riding = f.state === 'riding' || f.state === 'popUp';
    this.now.textContent = riding ? rec.detector.current || 'trim' : rec.last ? 'R: replay the last wave' : '';
    this.tel.textContent = riding
      ? `${f.speed.toFixed(1)} m/s  slip ${(f.slip * 57.3).toFixed(0)}°${f.sliding ? ' SKID' : ''}  face ${Number.isNaN(f.facePos) ? '—' : f.facePos.toFixed(2)}/${f.faceHeight.toFixed(1)} m  line ${(f.theta * 57.3).toFixed(0)}°\n` +
        `yaw ${f.yawRate.toFixed(1)}  rail ${f.railAccel.toFixed(1)} m/s²  ${f.frontside ? 'FS' : 'BS'}${f.pumpAccel > 0.05 ? `  pump +${f.pumpAccel.toFixed(1)}` : ''}${f.inTube ? '  TUBE' : ''}${f.layer > 0 ? '  LIP' : ''}`
      : '';
    this.tel.style.whiteSpace = 'pre';
    const ms = rec.current?.maneuvers ?? [];
    const key = ms.map((m) => m.label + m.made).join('|');
    if (key !== this.shown) {
      this.shown = key;
      this.list.textContent = '';
      for (const m of ms.slice(-6)) {
        const d = document.createElement('div');
        d.className = 'mv-item';
        d.textContent = `${m.label}${m.made ? '' : ' ✗'}  ${m.detail}`;
        this.list.appendChild(d);
      }
    }
  }
}
