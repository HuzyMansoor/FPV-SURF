// Beginner bot: sees only the lesson prompt (with a reaction delay) and does what it says.
import { initWaveModel, sampleWave, makeWaveSample } from '/src/ocean/waveField';
import { Surfer } from '/src/surfer/surfer';
import { makeIntent } from '/src/surfer/stateMachine';
import { insideSpawn, lineupSpawn } from '/src/world/spawn';
import { Coach } from '/src/surfer/coach';
import * as cfg from '/src/config';

const DT = 1 / 120;

export async function main(args: string[]) {
  const runs = Number(args[0] ?? 4);
  const verbose = args.includes('-v');
  const mode = args.includes('w') ? 'w' : 'ad';
  const reaction = Number(args.find((a) => a.startsWith('react:'))?.slice(6) ?? 0.5);
  const start = args.includes('peak') ? 'peak' : 'inside';
  for (const [k, v] of args.filter((a) => a.includes('=')).map((a) => a.split('='))) {
    const [sec, key] = k!.split('.'); (cfg as any)[sec + 'Config'].values[key!] = isNaN(Number(v)) ? v : Number(v);
  }
  const w = initWaveModel();
  const out: string[] = [];
  for (let r = 0; r < runs; r++) out.push(session(w, 60 + r * 173, 300, mode, reaction, start, verbose));
  console.log(out.join('\n'));
}

function session(w: any, t0: number, span: number, mode: string, reaction: number, start: string, verbose: boolean): string {
  const s = new Surfer();
  const sp = start === 'peak' ? lineupSpawn(w) : insideSpawn(w);
  s.spawn(sp.x, sp.z, sp.heading, t0);
  if (start === 'peak') s.enter('sitting');
  const coach = new Coach(w);
  const it = makeIntent();
  const probe = makeWaveSample();
  let seen = 'none', candidate = 'none', candSince = t0;
  let stroke = 0, popDelay = -1;
  let last = s.state;
  const log: string[] = [];
  let first10 = -1;
  let best = 0, rides = 0, catches = 0;
  const outcomes: Record<string, number> = {};
  for (let t = t0; t < t0 + span; t += DT) {
    const cue = coach.update(s, t);
    if (cue.kind !== candidate) { candidate = cue.kind; candSince = t; }
    if (t - candSince >= reaction) seen = candidate;
    const b = s.body;
    const kh = b.wave.waveDirection;
    const shore = Math.atan2(-kh.x, -kh.z);
    const seaward = Math.atan2(kh.x, kh.z);
    it.paddleLeft = it.paddleRight = it.popUp = it.duckDive = it.sitToggle = it.kickOut = false;
    it.autoPaddle = false; it.weight = 0; it.lean = 0;
    const paddle = () => {
      if (mode === 'w') { it.autoPaddle = true; return; }
      stroke += DT; if (stroke > 0.4) { stroke = 0; if (s.lastArm < 0) it.paddleRight = true; else it.paddleLeft = true; }
    };
    switch (seen) {
      case 'goToPeak': it.steerYaw = cue.peakYaw; paddle(); break;
      case 'wait': it.steerYaw = seaward; if (s.state === 'paddling') it.sitToggle = true; break;
      case 'duckDive': it.steerYaw = cue.peakYaw; it.duckDive = true; break;
      case 'turn': case 'getReady': it.steerYaw = shore; break;
      case 'paddle': it.steerYaw = shore; paddle(); break;
      case 'popUp': it.steerYaw = shore; paddle(); if (popDelay < 0) popDelay = t; if (t - popDelay > 0.15) it.popUp = true; break;
      case 'ride': case 'none': {
        if (s.state === 'riding' || s.state === 'popUp') {
          // Beginner line: 50° off straight-in, toward the peel side.
          const sA = sampleWave(b.pos.x - kh.z * 5, b.pos.z + kh.x * 5, t, probe).s;
          const sB = sampleWave(b.pos.x + kh.z * 5, b.pos.z - kh.x * 5, t, probe).s;
          const dl = sA >= sB ? { x: -kh.z, z: kh.x } : { x: kh.z, z: -kh.x };
          const th = 50 * Math.PI / 180;
          const hx = kh.x * Math.cos(th) + dl.x * Math.sin(th), hz = kh.z * Math.cos(th) + dl.z * Math.sin(th);
          it.steerYaw = Math.atan2(-hx, -hz);
        } else it.steerYaw = cue.peakYaw;
        break;
      }
      default: it.steerYaw = cue.peakYaw; if (s.state === 'paddling') paddle();
    }
    if (seen !== 'popUp') popDelay = -1;
    it.lookYaw = it.steerYaw;
    s.tick(DT, it, t);
    if (s.state !== last) {
      if (s.outcome && s.outcomeAt === t) outcomes[s.outcome] = (outcomes[s.outcome] ?? 0) + 1;
      if (s.state === 'riding') catches++;
      if (last === 'riding') {
        rides++;
        best = Math.max(best, s.lastRide.waveTime);
        if (s.lastRide.waveTime >= 10 && first10 < 0) first10 = t - t0;
        log.push(`   ride @${(t - t0).toFixed(0)}s: ${s.lastRide.waveTime.toFixed(1)} s on wave, ${s.lastRide.distance.toFixed(0)} m, end ${s.lastRide.end}`);
      }
      if (verbose) log.push(`   ${(t - t0).toFixed(1)} ${last} → ${s.state} [${s.outcome}] cue ${seen} tWave ${cue.tWave.toFixed(1)}`);
      last = s.state;
    }
  }
  return `t0=${t0} ${mode} react ${reaction}: first 10 s ride at ${first10 < 0 ? 'NEVER' : first10.toFixed(0) + ' s'}; catches ${catches}, best ${best.toFixed(1)} s; outcomes ${JSON.stringify(outcomes)}\n${log.join('\n')}`;
}
