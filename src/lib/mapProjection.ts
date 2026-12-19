import type L from "leaflet";
import type {
  CustomMapCalibration,
  InteractiveMapViewConfig,
  MapConfigFileEntry,
  TaskObjective,
  Vec3,
} from "../types/models";
import rawMapsConfig from "../data/maps_config.json";

const FLOOR_LABELS_RU: Record<string, string> = {
  Ground_Level: "1-й этаж",
  Ground_Floor: "1-й этаж",
  "1st Floor": "1-й этаж",
  "2nd Floor": "2-й этаж",
  "3rd Floor": "3-й этаж",
  "4th Floor": "4-й этаж",
  "5th Floor": "5-й этаж",
  "Second Level": "2-й уровень",
  Underground: "Подвал / Подземный",
  Garage: "Гараж",
  Tunnels: "Туннели",
  Bunkers: "Бункеры",
  Technical: "Тех. этаж",
};

export function translateFloorNameRu(name: string | null | undefined): string {
  if (!name) return "1-й этаж";
  return FLOOR_LABELS_RU[name] ?? name;
}

export function getInteractiveMapConfig(
  normalizedName: string
): InteractiveMapViewConfig | null {
  const entries = rawMapsConfig as unknown as MapConfigFileEntry[];
  const entry = entries.find((m) => m.normalizedName === normalizedName);
  if (!entry || !entry.maps || entry.maps.length === 0) return null;
  return (
    entry.maps.find((m) => m.projection === "interactive") ?? entry.maps[0]
  );
}

export function applyRotation(
  leaflet: typeof L,
  latLng: L.LatLng,
  rotationDeg: number
): L.LatLng {
  if (!latLng.lng && !latLng.lat) return leaflet.latLng(0, 0);
  if (!rotationDeg) return latLng;
  const rad = (rotationDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const x = latLng.lng;
  const y = latLng.lat;
  const rotatedX = x * cosA - y * sinA;
  const rotatedY = x * sinA + y * cosA;
  return leaflet.latLng(rotatedY, rotatedX);
}

export function getLeafletCRS(
  leaflet: typeof L,
  mapConfig: InteractiveMapViewConfig
): L.CRS {
  const t = mapConfig.transform ?? [1, 0, 1, 0];
  const scaleX = t[0];
  const marginX = t[1];
  const scaleY = t[2] * -1;
  const marginY = t[3];
  const rot = mapConfig.coordinateRotation ?? 0;

  return leaflet.extend({}, leaflet.CRS.Simple, {
    transformation: new leaflet.Transformation(scaleX, marginX, scaleY, marginY),
    projection: leaflet.extend({}, leaflet.Projection.LonLat, {
      project: (latLng: L.LatLng) =>
        leaflet.Projection.LonLat.project(applyRotation(leaflet, latLng, rot)),
      unproject: (point: L.Point) =>
        applyRotation(
          leaflet,
          leaflet.Projection.LonLat.unproject(point),
          -rot
        ),
    }),
  });
}

export function gameToLatLng(pos: { x: number; z: number }): L.LatLngExpression {
  return [pos.z, pos.x];
}

export function getLeafletBounds(
  bounds: [[number, number], [number, number]]
): [[number, number], [number, number]] {
  return [
    [bounds[0][1], bounds[0][0]],
    [bounds[1][1], bounds[1][0]],
  ];
}

export function getScaledBounds(
  bounds: [[number, number], [number, number]],
  scaleFactor = 1.4
): L.LatLngBoundsExpression {
  const centerX = (bounds[0][0] + bounds[1][0]) / 2;
  const centerY = (bounds[0][1] + bounds[1][1]) / 2;
  const newW = (bounds[1][0] - bounds[0][0]) * scaleFactor;
  const newH = (bounds[1][1] - bounds[0][1]) * scaleFactor;
  return [
    [centerY - newH / 2, centerX - newW / 2],
    [centerY + newH / 2, centerX + newW / 2],
  ];
}

export function computeScreenYawDeg(
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  coordinateRotationDeg: number
): number {
  const norm = Math.hypot(qx, qy, qz, qw);
  const [nx, ny, nz, nw] =
    norm > 1e-9 ? [qx / norm, qy / norm, qz / norm, qw / norm] : [0, 0, 0, 1];

  const fx = 2 * (nx * nz + nw * ny);
  const fz = 1 - 2 * (nx * nx + ny * ny);

  const rad = (coordinateRotationDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const rx = fx * cosA - fz * sinA;
  const rz = fx * sinA + fz * cosA;

  let deg = (Math.atan2(rx, rz) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return deg;
}

export function resolveFloorForPoint(
  mapConfig: InteractiveMapViewConfig | null,
  x: number,
  y: number,
  z: number
): string | null {
  if (!mapConfig?.layers) return null;
  for (const layer of mapConfig.layers) {
    for (const ext of layer.extents ?? []) {
      const minH = Math.min(ext.height[0], ext.height[1]);
      const maxH = Math.max(ext.height[0], ext.height[1]);
      if (y < minH || y > maxH) continue;
      if (!ext.bounds || ext.bounds.length === 0) {
        return layer.name;
      }
      for (const rect of ext.bounds) {
        const xmin = Math.min(rect[0][0], rect[1][0]);
        const xmax = Math.max(rect[0][0], rect[1][0]);
        const zmin = Math.min(rect[0][1], rect[1][1]);
        const zmax = Math.max(rect[0][1], rect[1][1]);
        if (x >= xmin && x <= xmax && z >= zmin && z <= zmax) {
          return layer.name;
        }
      }
    }
  }
  return null;
}

export function distanceMeters(
  a: { x: number; y?: number; z: number },
  b: { x: number; y?: number; z: number }
): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/**
 * Extracts a single representative point (position or zone outline centroid)
 * for an objective on `mapKey`, so the map displays clean compact pins without polygons.
 */
export function computeObjectivePoint(
  obj: TaskObjective,
  mapKey: string
): { pos: Vec3; floorName: string | null } | null {
  const mapConfig = getInteractiveMapConfig(mapKey);
  const zones = obj.zones ?? [];
  const matching = zones.filter(
    (z) => !z.map || z.map.normalizedName === mapKey
  );
  const targetZone = matching[0];
  if (!targetZone) return null;

  let pos: Vec3 | null = null;
  if (targetZone.position) {
    pos = { ...targetZone.position };
  } else if (targetZone.outline && targetZone.outline.length > 0) {
    const n = targetZone.outline.length;
    const sum = targetZone.outline.reduce(
      (acc, pt) => ({
        x: acc.x + pt.x,
        y: acc.y + pt.y,
        z: acc.z + pt.z,
      }),
      { x: 0, y: 0, z: 0 }
    );
    const yAvg =
      targetZone.top != null && targetZone.bottom != null
        ? (targetZone.top + targetZone.bottom) / 2
        : sum.y / n;
    pos = { x: sum.x / n, y: yAvg, z: sum.z / n };
  }

  if (!pos) return null;
  const floorName = resolveFloorForPoint(mapConfig, pos.x, pos.y, pos.z);
  return { pos, floorName };
}

export function calibrateCustomMapTwoPoints(
  id: string,
  mapKey: string,
  title: string,
  imagePath: string,
  imageWidth: number,
  imageHeight: number,
  rotationDeg: number,
  p1Game: { x: number; z: number },
  p1Pixel: { x: number; y: number },
  p2Game: { x: number; z: number },
  p2Pixel: { x: number; y: number }
): CustomMapCalibration | null {
  const rad = (rotationDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const rot = (g: { x: number; z: number }) => ({
    rx: g.x * cosA - g.z * sinA,
    rz: g.x * sinA + g.z * cosA,
  });

  const a = rot(p1Game);
  const b = rot(p2Game);
  const dx = b.rx - a.rx;
  const dz = b.rz - a.rz;
  if (Math.abs(dx) < 1e-4 || Math.abs(dz) < 1e-4) return null;

  const scaleX = (p2Pixel.x - p1Pixel.x) / dx;
  const scaleY = (p2Pixel.y - p1Pixel.y) / dz;
  return {
    id,
    mapKey,
    title,
    imagePath,
    imageWidth,
    imageHeight,
    scaleX,
    offsetX: p1Pixel.x - scaleX * a.rx,
    scaleY,
    offsetY: p1Pixel.y - scaleY * a.rz,
    rotationDeg,
  };
}

export function customMapProjectGameToLatLng(
  cal: CustomMapCalibration,
  pos: { x: number; z: number }
): L.LatLngExpression {
  const rad = (cal.rotationDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const rx = pos.x * cosA - pos.z * sinA;
  const rz = pos.x * sinA + pos.z * cosA;
  const px = cal.scaleX * rx + cal.offsetX;
  const py = cal.scaleY * rz + cal.offsetY;
  // In L.CRS.Simple with image bounds [[0, 0], [imageHeight, imageWidth]], lat = imageHeight - py, lng = px
  return [cal.imageHeight - py, px];
}
