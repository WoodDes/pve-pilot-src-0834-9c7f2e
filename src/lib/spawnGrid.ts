import type { InteractiveMapViewConfig, MapSpawn, Vec3 } from "../types/models";
import { resolveFloorForPoint } from "./mapProjection";
import { classifySpawn, isRawSpawn, type SpawnGroup } from "./spawnLabels";
import { cellSize, groupPoints } from "./pointGrid";

export interface SpawnPoint {
  position: Vec3;
  source: MapSpawn;
}

export function eligibleSpawns(
  rows: readonly MapSpawn[], side: SpawnGroup, config: InteractiveMapViewConfig | null, floor: string | null,
) {
  const points: SpawnPoint[] = [];
  const floors = new Map<Vec3, string | null>();
  for (const source of rows) {
    const p = source.position;
    if (!p || !isRawSpawn(source) || classifySpawn(source) !== side) continue;
    const here = resolveFloorForPoint(config, p.x, p.y, p.z);
    // The UI names null the base/first floor, not an all-floors overlay.
    if (floor !== here) continue;
    floors.set(p, here);
    points.push({ position: p, source });
  }
  return { points, floorOf: (p: Vec3) => floors.get(p) ?? null };
}

export function spawnCells(
  points: SpawnPoint[], zoom: number, maxZoom: number,
  pixel: (p: Vec3) => { x: number; y: number }, floorOf: (p: Vec3) => string | null,
) {
  return groupPoints(points, cellSize(zoom, maxZoom), pixel, floorOf);
}
