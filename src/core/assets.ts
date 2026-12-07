import type { Object3D } from 'three';

/**
 * Asset-loader abstraction (spec §2): every visual is created through here,
 * by id. Today every factory is procedural; registering a GLTF-backed factory
 * under the same id later replaces it without gameplay code changes.
 */
export interface AssetTypes {
  /** Surfboard, in board space: x right rail, y up (bottom at 0 mid-board), −z nose. */
  board: Object3D;
}

type Factories = { [K in keyof AssetTypes]?: () => AssetTypes[K] };
const factories: Factories = {};

export function registerAsset<K extends keyof AssetTypes>(id: K, factory: () => AssetTypes[K]): void {
  factories[id] = factory as Factories[K];
}

export function createAsset<K extends keyof AssetTypes>(id: K): AssetTypes[K] {
  const f = factories[id] as (() => AssetTypes[K]) | undefined;
  if (!f) throw new Error(`no asset registered for "${id}"`);
  return f();
}
