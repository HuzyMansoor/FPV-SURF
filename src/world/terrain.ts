import { BufferAttribute, BufferGeometry, Color, Mesh, MeshStandardMaterial, type Scene } from 'three';
import { oceanConfig, onConfigChange, pointBreakConfig } from '../config';
import { valueNoise2 } from '../core/rng';
import { pointBreakPointness, pointBreakTerrainY } from './breaks/pointBreak';

/** How far the terrain extends beyond the refraction domain (m). */
const OUTER_EXTENT = 6000;
/** Cell growth factor outside the domain. */
const OUTER_GROWTH = 1.25;
const REBUILD_DELAY_MS = 300;

const SAND_WET = new Color('#8a7a5c');
const SAND_DRY = new Color('#d8c49a');
const COBBLE = new Color('#5b5248');
const SEABED_SAND = new Color('#b8a272');
const SEABED_DEEP = new Color('#3e4a44');
const GRASS = new Color('#6f7a45');
const ROCK = new Color('#7d746a');

/**
 * Coast + seabed mesh of the point break, generated from the same terrain
 * function the refraction solve uses. Dense inside the wave domain, coarse
 * outside (tensor grid, so no seams).
 */
export class Terrain {
  private mesh: Mesh;
  private readonly material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  private timer: number | undefined;

  constructor(private readonly scene: Scene) {
    this.mesh = new Mesh(buildTerrain(), this.material);
    this.mesh.name = 'terrain';
    scene.add(this.mesh);
    const rebuild = (): void => {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => {
        this.mesh.geometry.dispose();
        this.mesh.geometry = buildTerrain();
      }, REBUILD_DELAY_MS);
    };
    onConfigChange(pointBreakConfig, rebuild);
    onConfigChange(oceanConfig, (key) => key === 'seaLevel' && rebuild());
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
  }
}

function axis(min: number, max: number, cell: number): number[] {
  const out: number[] = [];
  let step = cell;
  for (let v = min - step; v > min - OUTER_EXTENT; v -= step, step *= OUTER_GROWTH) out.unshift(v);
  for (let v = min; v <= max + 1e-6; v += cell) out.push(v);
  step = cell;
  for (let v = out[out.length - 1]! + step; v < max + OUTER_EXTENT; v += step, step *= OUTER_GROWTH) out.push(v);
  return out;
}

function buildTerrain(): BufferGeometry {
  const b = pointBreakConfig.values;
  const sea = oceanConfig.values.seaLevel;
  const xs = axis(b.domainMinX, b.domainMaxX, b.fieldCell);
  const zs = axis(b.domainMinZ, b.domainMaxZ, b.fieldCell);
  const nx = xs.length;
  const nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  const c = new Color();
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = xs[ix]!;
      const z = zs[iz]!;
      const y = pointBreakTerrainY(x, z);
      const i = (iz * nx + ix) * 3;
      pos[i] = x;
      pos[i + 1] = y;
      pos[i + 2] = z;
      terrainColor(x, y - sea, z, pointBreakPointness(x), c);
      col[i] = c.r;
      col[i + 1] = c.g;
      col[i + 2] = c.b;
    }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let k = 0;
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix;
      idx[k++] = a;
      idx[k++] = a + nx;
      idx[k++] = a + 1;
      idx[k++] = a + 1;
      idx[k++] = a + nx;
      idx[k++] = a + nx + 1;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setIndex(new BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

/** `h` = height above sea level. */
function terrainColor(x: number, h: number, z: number, pointness: number, out: Color): void {
  const n = 0.5 + 0.5 * valueNoise2(x / 6, z / 6, 91);
  const cobble = pointness > 0.35;
  if (h < -0.3) {
    const base = cobble ? COBBLE : SEABED_SAND;
    out.copy(base).lerp(SEABED_DEEP, Math.min(1, -h / 25));
  } else if (h < 1.2) {
    out.copy(cobble ? COBBLE : SAND_WET).lerp(cobble ? ROCK : SAND_DRY, Math.max(0, h / 1.2));
  } else if (h < 3) {
    out.copy(cobble ? ROCK : SAND_DRY).lerp(GRASS, (h - 1.2) / 1.8);
  } else {
    out.copy(GRASS).lerp(ROCK, 0.25 * n);
  }
  out.multiplyScalar(0.85 + 0.3 * n);
}
