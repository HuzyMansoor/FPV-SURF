import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Shape,
  type Object3D,
} from 'three';
import { boardConfig } from '../config';
import { boardDims } from './boardPhysics';

/**
 * Procedural shortboard: a loft of rounded cross-sections along a planshape,
 * thickness and rocker curve, plus thruster fins. Board space: x right rail,
 * y up (bottom at 0 where the rocker is flat), −z nose, origin mid-board.
 */

const STATIONS = 56;
const AROUND = 24;

/** Smooth interpolation through (u, v) control points (Catmull-Rom). */
function curve(us: readonly number[], vs: readonly number[], u: number): number {
  if (u <= us[0]!) return vs[0]!;
  const n = us.length;
  if (u >= us[n - 1]!) return vs[n - 1]!;
  let i = 0;
  while (u > us[i + 1]!) i++;
  const t = (u - us[i]!) / (us[i + 1]! - us[i]!);
  const p0 = vs[Math.max(i - 1, 0)]!;
  const p1 = vs[i]!;
  const p2 = vs[i + 1]!;
  const p3 = vs[Math.min(i + 2, n - 1)]!;
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

// u = 0 tail … 1 nose
const PLAN_U = [0, 0.03, 0.12, 0.3, 0.46, 0.62, 0.78, 0.89, 0.96, 1];
const PLAN_W = [0.56, 0.66, 0.8, 0.96, 1, 0.95, 0.78, 0.56, 0.3, 0];
const THICK_U = [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1];
const THICK_T = [0.36, 0.52, 0.88, 1, 0.86, 0.5, 0.22];

export function boardOutline(u: number): { halfWidth: number; thickness: number; rocker: number; z: number } {
  const { length, width, thickness } = boardDims();
  const b = boardConfig.values;
  const hw = 0.5 * width * Math.max(curve(PLAN_U, PLAN_W, u), 0);
  const t = thickness * curve(THICK_U, THICK_T, u);
  const rocker = u < 0.4 ? b.tailRocker * ((0.4 - u) / 0.4) ** 2 : u > 0.45 ? b.noseRocker * ((u - 0.45) / 0.55) ** 2.3 : 0;
  return { halfWidth: hw, thickness: t, rocker, z: length * (0.5 - u) };
}

export function createBoardMesh(): Object3D {
  const b = boardConfig.values;
  const deck = new Color(b.deckColor);
  const rail = new Color(b.railColor);
  const bottom = deck.clone().multiplyScalar(0.92);
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= STATIONS; i++) {
    const u = i / STATIONS;
    const o = boardOutline(u);
    for (let j = 0; j < AROUND; j++) {
      const th = (j / AROUND) * Math.PI * 2;
      const c = Math.cos(th);
      const s = Math.sin(th);
      const x = o.halfWidth * Math.sign(c) * Math.abs(c) ** 0.45;
      const apex = o.rocker + 0.35 * o.thickness;
      const y = s >= 0 ? apex + 0.65 * o.thickness * Math.abs(s) ** 0.9 : apex - 0.35 * o.thickness * Math.abs(s) ** 0.45;
      pos.push(x, y, o.z);
      const k = s >= 0 ? (Math.abs(s) > 0.35 ? deck : rail) : Math.abs(s) > 0.35 ? bottom : rail;
      col.push(k.r, k.g, k.b);
    }
  }
  for (let i = 0; i < STATIONS; i++) {
    for (let j = 0; j < AROUND; j++) {
      const a = i * AROUND + j;
      const bq = i * AROUND + ((j + 1) % AROUND);
      const c = a + AROUND;
      const d = bq + AROUND;
      idx.push(a, c, bq, bq, c, d);
    }
  }
  // Squash-tail cap (fan around the first station's centre).
  const tailC = pos.length / 3;
  const t0 = boardOutline(0);
  pos.push(0, t0.rocker + 0.35 * t0.thickness, t0.z);
  col.push(rail.r, rail.g, rail.b);
  for (let j = 0; j < AROUND; j++) idx.push(tailC, j, (j + 1) % AROUND);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const group = new Group();
  group.name = 'board';
  group.add(new Mesh(geo, new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0 })));

  // Thruster fins under the tail.
  const finMat = new MeshStandardMaterial({ color: b.finColor, roughness: 0.4 });
  const fin = new Shape();
  fin.moveTo(0, 0);
  fin.lineTo(0.105, 0);
  fin.quadraticCurveTo(0.06, -0.05, 0.02, -0.11);
  fin.quadraticCurveTo(0.01, -0.05, 0, 0);
  const finGeo = new ExtrudeGeometry(fin, { depth: 0.006, bevelEnabled: false });
  finGeo.translate(-0.05, 0, -0.003);
  finGeo.rotateY(Math.PI / 2); // chord along z, depth across x
  const { length } = boardDims();
  const place = (x: number, z: number, cant: number): void => {
    const u = 0.5 - z / length;
    const f = new Mesh(finGeo, finMat);
    f.position.set(x, boardOutline(u).rocker + 0.002, z);
    f.rotation.z = cant;
    group.add(f);
  };
  const tz = length / 2;
  place(0, tz - 0.1, 0);
  const side = boardOutline(0.2).halfWidth - 0.03;
  place(-side, tz - 0.29, -0.1);
  place(side, tz - 0.29, 0.1);
  return group;
}
