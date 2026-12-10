// Maneuver bot: catches a wave like the coached beginner, then rides a scripted
// sequence. The script's intended maneuvers are the ground truth; the live
// detector's labels are compared against them.
import { initWaveModel, sampleWave, makeWaveSample } from '/src/ocean/waveField';
import { Surfer } from '/src/surfer/surfer';
import { makeIntent } from '/src/surfer/stateMachine';
import { insideSpawn, lineupSpawn } from '/src/world/spawn';
import { Coach } from '/src/surfer/coach';
import { RideRecorder } from '/src/replay/rideRecorder';
import * as cfg from '/src/config';

const DT = 1 / 120;
const TRACE = process.env.TRACE === '1';
const PLACE = process.env.CATCH !== '1';
type Truth = { kind: string; t0: number; t1: number; open: boolean };

export async function main(args: string[]) {
  const script = args[0] ?? 'turns';
  const runs = Number(args[1] ?? 3);
  const verbose = args.includes('-v');
  for (const [k, v] of args.filter((a) => a.includes('=')).map((a) => a.split('='))) {
    const [sec, key] = k!.split('.'); (cfg as any)[sec + 'Config'].values[key!] = isNaN(Number(v)) ? v : Number(v);
  }
  const w = initWaveModel();
  const tally: Record<string, { n: number; ok: number; as: Record<string, number> }> = {};
  let falsePos = 0;
  const fpKinds: Record<string, number> = {};
  for (let r = Number(process.env.FIRST ?? 0); r < runs; r++) {
    const res = session(w, 60 + r * 173, script, verbose);
    if (!res) { console.log(`run ${r}: no ride`); continue; }
    const { truth, det, summary } = res;
    console.log(`run ${r}: ${summary}`);
    const used = new Set<number>();
    for (const tr of truth) {
      const e = (tally[tr.kind + (tr.open ? '' : ' (whitewater)')] ??= { n: 0, ok: 0, as: {} });
      e.n++;
      // Best overlapping detection.
      let hit = -1, hitKind = 'missed';
      for (let i = 0; i < det.length; i++) {
        const d = det[i]!;
        if (d.t1 < tr.t0 - 0.6 || d.t0 > tr.t1 + 0.6) continue;
        if (match(tr.kind, d.kind)) { hit = i; hitKind = d.kind; break; }
        if (hitKind === 'missed') hitKind = d.kind;
      }
      if (hit >= 0) { e.ok++; used.add(hit); } else e.as[hitKind] = (e.as[hitKind] ?? 0) + 1;
      if (verbose) console.log(`   truth ${tr.kind} ${tr.t0.toFixed(1)}–${tr.t1.toFixed(1)} → ${hit >= 0 ? 'OK ' + det[hit]!.label : hitKind}`);
    }
    for (let i = 0; i < det.length; i++) {
      const d = det[i]!;
      if (used.has(i) || d.kind === 'carve' || d.kind === 'wipeout' || d.kind === 'pumping' && !truth.some((x) => x.kind === 'pumping')) continue;
      if (truth.some((x) => match(x.kind, d.kind) && !(d.t1 < x.t0 - 0.6 || d.t0 > x.t1 + 0.6))) continue;
      falsePos++; fpKinds[d.kind] = (fpKinds[d.kind] ?? 0) + 1;
    }
    if (verbose) for (const d of det) console.log(`   det ${d.t0.toFixed(1)}–${d.t1.toFixed(1)} ${d.label} ${d.made ? '' : '✗'} ${d.detail}`);
  }
  console.log(`\n${script}:`);
  for (const [k, e] of Object.entries(tally)) console.log(`  ${k}: ${e.ok}/${e.n} correct${Object.keys(e.as).length ? '  else ' + JSON.stringify(e.as) : ''}`);
  console.log(`  extra labels (not scripted): ${falsePos} ${JSON.stringify(fpKinds)}`);
}

function match(truth: string, det: string): boolean {
  if (truth === det) return true;
  if (truth === 'topTurn') return det === 'snap' || det === 'reentry' || det === 'topTurn';
  if (truth === 'snap') return det === 'snap' || det === 'reentry';
  if (truth === 'cutback') return det === 'cutback' || det === 'roundhouse';
  return false;
}

/** Test fixture: find a green face just ahead of a breaking section after time t0 and put the rider on it, riding. */
function placeOnFace(w: any, s: Surfer, tStart: number): number | null {
  const f = w.field;
  const ws = makeWaveSample();
  sampleWave(f.peakX, f.peakZ, tStart, ws);
  const kx = ws.waveDirection.x, kz = ws.waveDirection.z, ex = -kz, ez = kx;
  for (let t = tStart; t < tStart + 300; t += 0.5) {
    const rows: any[] = [];
    for (let a = -80; a <= 80; a += 3) {
      let hc = -Infinity, dc = 0, ph = 0;
      for (let d = -40; d <= 40; d += 1) {
        sampleWave(f.peakX + ex * a + kx * d, f.peakZ + ez * a + kz * d, t, ws);
        if (ws.height > hc && ws.depth > 0.8) { hc = ws.height; dc = d; ph = ws.phase; }
      }
      // Face: steepest point within 7 m shoreward of the crest.
      let steep = 0, fd = dc, c = 0;
      for (let d = dc; d <= dc + 7; d += 0.5) {
        sampleWave(f.peakX + ex * a + kx * d, f.peakZ + ez * a + kz * d, t, ws);
        const ang = Math.acos(Math.min(1, ws.normal.y)) * 57.3;
        if (ws.layer === 0 && !ws.isInsideTube && ang > steep && ang < 40) { steep = ang; fd = d; c = ws.waveSpeed; }
      }
      rows.push({ a, hc, ph, steep, fd, c });
    }
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.ph < 2 || r.ph >= 2.8 || r.hc < 0.5) continue;
      for (const dir of [1, -1]) {
        for (let k = 2; k <= 5; k++) {
          const q = rows[i + dir * k];
          if (!q || q.ph >= 1.6 || q.hc < 0.5 || q.steep < 15) continue;
          const x = f.peakX + ex * q.a + kx * q.fd, z = f.peakZ + ez * q.a + kz * q.fd;
          const dl = { x: ex * dir, z: ez * dir }; // away from the pocket
          // Move with the wave (shoreward ≈ crest speed) and down the line: like a rider who has just made the drop.
          const vx = kx * q.c * 1.05 + dl.x * q.c * 0.8, vz = kz * q.c * 1.05 + dl.z * q.c * 0.8;
          const heading = Math.atan2(-vx, -vz);
          if (process.env.PDBG) console.log(`place t ${t} pocket a ${r.a} ph ${r.ph.toFixed(1)} → a ${q.a} ph ${q.ph.toFixed(1)} h ${q.hc.toFixed(1)} steep ${q.steep.toFixed(0)}`);
          s.spawn(x, z, heading, t);
          s.body.vel.set(vx, 0, vz);
          s.enter('popUp');
          (s as any).popUpDuration = 0.01;
          return t;
        }
      }
    }
  }
  return null;
}

function session(w: any, t0: number, script: string, verbose: boolean) {
  const s = new Surfer();
  if (PLACE) {
    const tp = placeOnFace(w, s, t0);
    if (tp === null) return null;
    t0 = tp;
  } else {
    const sp = lineupSpawn(w);
    s.spawn(sp.x, sp.z, sp.heading, t0);
    s.enter('sitting');
  }
  const coach = new Coach(w);
  const rec = new RideRecorder();
  const it = makeIntent();
  const probe = makeWaveSample();
  let stroke = 0, popDelay = -1;
  const truth: Truth[] = [];
  let phase = 'start', phaseT = 0, open: Truth | null = null;
  let rideT = -1;
  let cycles = 0;
  let onFace = false;
  const begin = (kind: string, t: number) => { if (open) { open.t1 = t; truth.push(open); } open = kind ? { kind, t0: t, t1: t, open: onFace } : null; };
  for (let t = t0; t < t0 + 400; t += DT) {
    const cue = coach.update(s, t);
    const b = s.body;
    const kh = b.wave.waveDirection;
    const shore = Math.atan2(-kh.x, -kh.z);
    const seaward = Math.atan2(kh.x, kh.z);
    it.paddleLeft = it.paddleRight = it.popUp = it.duckDive = it.sitToggle = it.kickOut = false;
    it.autoPaddle = false; it.weight = 0; it.lean = 0; it.pump = false; it.handDrag = false; it.grabRail = 0;
    const paddle = () => { stroke += DT; if (stroke > 0.4) { stroke = 0; if (s.lastArm < 0) it.paddleRight = true; else it.paddleLeft = true; } };
    if (s.state === 'riding' || s.state === 'popUp') {
      if (rideT < 0) rideT = t;
      // Wave frame: dl = toward the shoulder (increasing s), up = −kh.
      const sA = sampleWave(b.pos.x - kh.z * 3, b.pos.z + kh.x * 3, t, probe).s;
      const sB = sampleWave(b.pos.x + kh.z * 3, b.pos.z - kh.x * 3, t, probe).s;
      const dl = sA >= sB ? { x: -kh.z, z: kh.x } : { x: kh.z, z: -kh.x };
      const yawFor = (phi: number) => { // phi: 0 down the line, +90 up the face (seaward), ±180 back to the pocket
        const p = phi * Math.PI / 180;
        const hx = dl.x * Math.cos(p) - kh.x * Math.sin(p), hz = dl.z * Math.cos(p) - kh.z * Math.sin(p);
        return Math.atan2(-hx, -hz);
      };
      const tel = rec.live;
      const fp = Number.isNaN(tel.facePos) ? 0.5 : tel.facePos;
      const el = t - phaseT;
      onFace = b.wave.phase < 3 && !Number.isNaN(tel.facePos);
      const go = (p: string) => { phase = p; phaseT = t; };
      // Trim controller: hold mid-face; stay near the breaking section (slow down when far ahead of it).
      const lip = b.wave.distanceToLip;
      const trimPhi = Math.max(-30, Math.min(12, -12 + 40 * (0.5 - fp)));
      let phi = trimPhi;
      if (s.state === 'popUp' || t - rideT < 1.0) { phi = -40; }
      else switch (script) {
        case 'trim': break;
        case 'turns': case 'snaps': {
          if (phase === 'start') go('trim');
          if (phase === 'trim') { if (el > 1.2 && onFace) go('down'); }
          else if (phase === 'down') { phi = -60; it.lean = 0.5; if ((fp < 0.3 && el > 0.3) || el > 1.8) { go('bottom'); begin('bottomTurn', t); } }
          else if (phase === 'bottom') { phi = 65; it.lean = 1; if ((fp > 0.72 && el > 0.4) || el > 1.8) { go('top'); begin(script === 'snaps' ? 'snap' : 'topTurn', t); } }
          else if (phase === 'top') { phi = -60; it.lean = 1; it.weight = script === 'snaps' ? -1 : -0.3; if (el > 0.8) { begin('', t); go('trim'); cycles++; } }
          break;
        }
        case 'cutback': {
          if (phase === 'start') go('out');
          if (phase === 'out') { if (el > 2.5 && lip > 4 && onFace) { go('cut'); begin('cutback', t); } }
          else if (phase === 'cut') { phi = 175; it.lean = 1; if (el > 1.6) { go('back'); } }
          else if (phase === 'back') { phi = 175; it.lean = 0.5; if (el > 0.8) { go('rebound'); } }
          else if (phase === 'rebound') { phi = 0; it.lean = 1; if (el > 1.4) { begin('', t); go('out'); cycles++; } }
          break;
        }
        case 'pump': {
          if (phase === 'start') { go('weave'); begin('pumping', t); }
          const ew = t - phaseT;
          const up = Math.floor(ew / 0.55) % 2 === 0;
          phi = trimPhi + (up ? 30 : -30);
          it.pump = up; // compress climbing, extend dropping
          if (phase === 'weave' && ew > 8) { begin('', t); go('trim'); }
          if (phase === 'trim') { it.pump = false; }
          break;
        }
        case 'kickout': if (t - rideT > 5) { it.kickOut = true; if (!open) begin('kickOut', t); } break;
        case 'tube': {
          // Stay high and just ahead of the curl: stall (back foot + hand drag) when the lip is far, go when close.
          phi = Math.max(-40, Math.min(30, -5 + 80 * (0.45 - fp))); it.grabRail = 1;
          if (lip > 3.5) { it.weight = -1; it.handDrag = true; } else if (lip < 1.5) it.weight = 1;
          break;
        }
        case 'floater': {
          if (phase === 'start') go('line');
          if (phase === 'line') { if (lip < 4 && el > 1.5) { go('up'); } }
          else if (phase === 'up') { phi = 70; it.lean = 0.8; if (el > 2.5) { go('line'); begin('', t); } }
          break;
        }
      }
      it.steerYaw = yawFor(phi);
      if (script === 'tube' && rec.live.inTube) { if (!open || open.kind !== 'tube') begin('tube', t); } else if (script === 'tube' && open?.kind === 'tube') begin('', t);
      if (script === 'floater' && rec.live.layer > 0 && open?.kind !== 'floater') begin('floater', t);
    } else {
      if (rideT >= 0) { begin('', t); break; } // one ride per session
      switch (cue.kind) {
        case 'goToPeak': it.steerYaw = cue.peakYaw; paddle(); break;
        case 'wait': it.steerYaw = seaward; if (s.state === 'paddling') it.sitToggle = true; break;
        case 'duckDive': it.steerYaw = cue.peakYaw; it.duckDive = true; break;
        case 'turn': case 'getReady': it.steerYaw = shore; break;
        case 'paddle': it.steerYaw = shore; paddle(); break;
        case 'popUp': it.steerYaw = shore; paddle(); if (popDelay < 0) popDelay = t; if (t - popDelay > 0.15) it.popUp = true; break;
        default: it.steerYaw = cue.peakYaw; if (s.state === 'paddling') paddle();
      }
      if (cue.kind !== 'popUp') popDelay = -1;
    }
    it.lookYaw = it.steerYaw;
    s.tick(DT, it, t);
    rec.tick(s, t, DT);
    if (TRACE && rideT >= 0 && Math.round(t * 120) % 12 === 0) {
      const f = rec.live, kh2 = s.body.wave.waveDirection;
      console.log(`  ${(t - rideT).toFixed(1)} ${s.state.padEnd(7)} ${phase.padEnd(7)} fp ${f.facePos.toFixed(2)} H ${f.faceHeight.toFixed(1)} th ${(f.theta*57.3).toFixed(0).padStart(4)} spd ${f.speed.toFixed(1)} vk ${(s.body.vel.x*kh2.x+s.body.vel.z*kh2.z).toFixed(1)} c ${s.body.wave.waveSpeed.toFixed(1)} yaw ${f.yawRate.toFixed(1)} ph ${f.phase.toFixed(2)} slope ${(s.body.faceAngle*57.3).toFixed(0)} lip ${f.distanceToLip.toFixed(1)} slip ${(f.slip*57.3).toFixed(0)}${f.sliding?'S':''} pump ${s.pumpAccel.toFixed(1)} c ${s.compress.toFixed(2)}`);
    }
  }
  if (rideT < 0) return null;
  // Let the recorder close the ride.
  const det = rec.detector.maneuvers.slice();
  const lr = s.lastRide;
  return { truth: truth.filter((x) => x.t1 - x.t0 > 0.1), det, summary: `ride ${lr.time.toFixed(1)} s (${lr.waveTime.toFixed(1)} on wave), ${lr.distance.toFixed(0)} m, end ${lr.end}; scripted ${truth.length}, detected ${det.map((d) => d.kind).join(',')}` };
}
