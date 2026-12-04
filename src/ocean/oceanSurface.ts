import { DoubleSide, Mesh, MeshStandardMaterial, PlaneGeometry, type Camera, type Scene } from 'three';
import { oceanConfig, onConfigChange } from '../config';

/**
 * PHASE 0 PLACEHOLDER: a flat, reflective plane at sea level that follows the
 * camera so it always reaches the horizon. Phase 1 replaces this with the
 * displaced far-field ocean driven by the swell model.
 */
export class PlaceholderOcean {
  private readonly material = new MeshStandardMaterial({
    side: DoubleSide, // visible from underwater with the free cam
    // Push the surface back in depth so the debug grid drawn on it never z-fights.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  private readonly mesh: Mesh;

  constructor(scene: Scene) {
    this.mesh = new Mesh(new PlaneGeometry(1, 1), this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.name = 'placeholderOcean';
    scene.add(this.mesh);
    this.applyParams();
    onConfigChange(oceanConfig, () => this.applyParams());
  }

  /** Per rendered frame. Flat water: following the camera has no visible effect. */
  update(camera: Camera): void {
    this.mesh.position.set(camera.position.x, oceanConfig.values.seaLevel, camera.position.z);
  }

  private applyParams(): void {
    const c = oceanConfig.values;
    this.material.color.set(c.color);
    this.material.roughness = c.roughness;
    this.material.metalness = 0;
    this.material.envMapIntensity = c.envIntensity;
    this.mesh.scale.set(c.size, c.size, 1);
  }
}
