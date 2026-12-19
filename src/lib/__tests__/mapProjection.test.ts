import { describe, expect, it } from "vitest";
import {
  calibrateCustomMapTwoPoints,
  computeObjectivePoint,
  computeScreenYawDeg,
  customMapProjectGameToLatLng,
  distanceMeters,
  getInteractiveMapConfig,
  resolveFloorForPoint,
} from "../mapProjection";
import type { TaskObjective } from "../../types/models";

describe("mapProjection", () => {
  it("loads Customs interactive config and resolves 2nd floor inside dorm bounds", () => {
    const customs = getInteractiveMapConfig("customs");
    expect(customs).not.toBeNull();
    expect(customs?.coordinateRotation).toBe(180);

    const floor = resolveFloorForPoint(customs, 175, 4.0, 145);
    expect(floor).toBe("2nd Floor");
  });

  it("computes consistent screen yaw for 180-rotated maps", () => {
    // Identity quaternion faces +Z -> on 180-deg rotated map points Down (180 deg)
    const yaw = computeScreenYawDeg(0, 0, 0, 1, 180);
    expect(yaw).toBeCloseTo(180, 1);
  });

  it("extracts centroid from outline-only objective without rendering polygons", () => {
    const obj: TaskObjective = {
      id: "o1",
      type: "visit",
      description: "Осмотреть точку",
      optional: false,
      maps: [{ id: "m1", name: "Таможня", normalizedName: "customs" }],
      zones: [
        {
          map: { id: "m1", name: "Таможня", normalizedName: "customs" },
          outline: [
            { x: 0, y: 0, z: 0 },
            { x: 20, y: 0, z: 0 },
            { x: 20, y: 0, z: 10 },
            { x: 0, y: 0, z: 10 },
          ],
          top: 4,
          bottom: 0,
        },
      ],
    };
    const pt = computeObjectivePoint(obj, "customs");
    expect(pt).not.toBeNull();
    expect(pt?.pos.x).toBeCloseTo(10);
    expect(pt?.pos.z).toBeCloseTo(5);
    expect(pt?.pos.y).toBeCloseTo(2);
  });

  it("computes two-point calibration and 2D distances in meters", () => {
    const cal = calibrateCustomMapTwoPoints(
      "c1",
      "woods",
      "Мой Лес",
      "woods.png",
      2000,
      1000,
      180,
      { x: -100, z: -50 },
      { x: 1400, y: 700 },
      { x: 200, z: 100 },
      { x: 500, y: 250 }
    );
    expect(cal).not.toBeNull();
    const projected = customMapProjectGameToLatLng(cal!, { x: 50, z: 25 }) as [
      number,
      number,
    ];
    expect(projected[1]).toBeCloseTo(950);
    expect(projected[0]).toBeCloseTo(1000 - 475);

    expect(distanceMeters({ x: 0, z: 0 }, { x: 30, z: 40 })).toBeCloseTo(50);
  });
});
