import { AxesHelper, GridHelper, type Camera, type Material, type Scene } from 'three';
import { debugConfig, oceanConfig, onConfigChange } from '../config';

const GRID_CELLS = 60;

/** World-space references for judging speed and scale over the featureless placeholder ocean. */
export class DebugHelpers {
  private grid: GridHelper;
  private readonly axes = new AxesHelper(5);

  constructor(private readonly scene: Scene) {
    this.grid = this.makeGrid();
    this.axes.position.y = 0.05;
    scene.add(this.grid, this.axes);
    onConfigChange(debugConfig, (key) => {
      if (key === 'gridCell') {
        this.scene.remove(this.grid);
        this.grid.dispose();
        this.grid = this.makeGrid();
        this.scene.add(this.grid);
      }
    });
  }

  /** Per rendered frame. Grid snaps to whole cells so it reads as fixed in the world. */
  update(camera: Camera): void {
    const c = debugConfig.values;
    this.grid.visible = c.showGrid;
    this.axes.visible = c.showAxes;
    const cell = c.gridCell;
    this.grid.position.set(
      Math.round(camera.position.x / cell) * cell,
      oceanConfig.values.seaLevel + 0.02,
      Math.round(camera.position.z / cell) * cell,
    );
  }

  private makeGrid(): GridHelper {
    const cell = debugConfig.values.gridCell;
    const grid = new GridHelper(cell * GRID_CELLS, GRID_CELLS, 0x9fe8ff, 0x5aa8c0);
    const mat = grid.material as Material;
    mat.transparent = true;
    mat.opacity = 0.3;
    mat.depthWrite = false;
    return grid;
  }
}
