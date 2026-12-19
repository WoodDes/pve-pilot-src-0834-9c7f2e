import { describe, expect, it } from "vitest";
import { computeMapVisualScale } from "../mapScale";

describe("computeMapVisualScale", () => {
  it("keeps minimized Map Mode markers compact so spawns and pins do not form visual soup", () => {
    const mini = computeMapVisualScale({
      zoom: 1,
      baseFitZoom: 1,
      containerWidth: 360,
      mapMode: true,
    });

    expect(mini.spawnRadius).toBeLessThanOrEqual(2.3);
    expect(mini.spawnRadius).toBeGreaterThanOrEqual(1.8);
    expect(mini.questPinScale).toBeLessThan(0.75);
    expect(mini.extractPillScale).toBeLessThan(0.7);
    expect(mini.routeWeight).toBeLessThanOrEqual(2.3);
    expect(mini.spawnFillOpacity).toBe(0.48);
  });

  it("grows monotonically when zooming in and caps below upper limits", () => {
    const base = computeMapVisualScale({
      zoom: 2,
      baseFitZoom: 2,
      containerWidth: 1000,
      mapMode: false,
    });
    const zoomed = computeMapVisualScale({
      zoom: 4,
      baseFitZoom: 2,
      containerWidth: 1000,
      mapMode: false,
    });
    const extreme = computeMapVisualScale({
      zoom: 12,
      baseFitZoom: 2,
      containerWidth: 1600,
      mapMode: false,
    });

    expect(zoomed.spawnRadius).toBeGreaterThan(base.spawnRadius);
    expect(zoomed.questPinScale).toBeGreaterThan(base.questPinScale);
    expect(zoomed.routeWeight).toBeGreaterThan(base.routeWeight);

    expect(extreme.spawnRadius).toBeLessThanOrEqual(5.8);
    expect(extreme.bossSpawnRadius).toBeLessThanOrEqual(6.4);
    expect(extreme.questPinScale).toBeLessThanOrEqual(1.18);
    expect(extreme.extractPillScale).toBeLessThanOrEqual(1.12);
    expect(extreme.routeWeight).toBeLessThanOrEqual(3.2);
  });

  it("never collapses below legible minimum floors when zoomed far out", () => {
    const farOut = computeMapVisualScale({
      zoom: 0,
      baseFitZoom: 2.5,
      containerWidth: 320,
      mapMode: true,
    });

    expect(farOut.spawnRadius).toBeGreaterThanOrEqual(1.8);
    expect(farOut.bossSpawnRadius).toBeGreaterThanOrEqual(2.2);
    expect(farOut.lockRadius).toBeGreaterThanOrEqual(2.2);
    expect(farOut.questPinScale).toBeGreaterThanOrEqual(0.6);
    expect(farOut.extractPillScale).toBeGreaterThanOrEqual(0.56);
    expect(farOut.routeWeight).toBeGreaterThanOrEqual(1.6);
  });

  it("renders normal desktop noticeably larger than minimized Map Mode", () => {
    const desktop = computeMapVisualScale({
      zoom: 2,
      baseFitZoom: 2,
      containerWidth: 1000,
      mapMode: false,
    });
    const mini = computeMapVisualScale({
      zoom: 2,
      baseFitZoom: 2,
      containerWidth: 360,
      mapMode: true,
    });

    expect(desktop.spawnRadius).toBeGreaterThan(mini.spawnRadius * 1.4);
    expect(desktop.questPinScale).toBeGreaterThan(mini.questPinScale);
    expect(desktop.extractPillScale).toBeGreaterThan(mini.extractPillScale);
  });
});
