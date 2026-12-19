import type { Vec3 } from "../types/models";

/** Pixel cells anchored to the map origin, not the camera; one pass, no pairwise distances. */
export function cellSize(zoom: number, max: number) {
  return zoom >= max ? 0 : zoom >= max - 1 ? 46 : zoom >= max - 2 ? 80 : 120;
}
export function groupPoints<T extends {position: Vec3}>(rows: readonly T[], size: number,
  project: (p: Vec3) => {x: number; y: number}, floor: (p: Vec3) => string | null): T[][] {
  if (!size) return rows.map(r => [r]); // even coincident independent records
  const cells = new Map<string, T[]>();
  for (const r of rows) {
    const p = project(r.position);
    const key = (floor(r.position) ?? "") + ":" + Math.floor(p.x / size) + ":" + Math.floor(p.y / size);
    const bucket = cells.get(key);
    if (bucket) bucket.push(r); else cells.set(key, [r]);
  }
  return [...cells.values()];
}
