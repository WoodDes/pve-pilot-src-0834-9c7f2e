/** Leaflet only sees changes in integer client dimensions. Read once per frame. */
export function observeMapResize(container: HTMLElement, onResize: () => void) {
  let width = container.clientWidth;
  let height = container.clientHeight;
  let frame: number | null = null;
  const observer = new ResizeObserver(() => {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      const { clientWidth, clientHeight } = container;
      if (width === clientWidth && height === clientHeight) return;
      width = clientWidth;
      height = clientHeight;
      onResize();
    });
  });
  observer.observe(container);
  return () => {
    observer.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
  };
}

export interface MapVisualScaleInput {
  zoom: number;
  baseFitZoom: number;
  containerWidth: number;
  mapMode: boolean;
}

export interface MapVisualScale {
  combined: number;
  spawnRadius: number;
  bossSpawnRadius: number;
  spawnWeight: number;
  spawnFillOpacity: number;
  lockRadius: number;
  lockWeight: number;
  questPinScale: number;
  extractPillScale: number;
  userPinScale: number;
  playerMarkerScale: number;
  routeWeight: number;
  routeDashArray: string;
  trailWeight: number;
  trailDashArray: string;
  rulerWeight: number;
  rulerDotRadius: number;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Computes responsive, sub-linear marker and polyline scales from the current
 * Leaflet zoom level, base fit zoom, viewport width, and Map Mode state.
 *
 * Ensures minimized Map Mode windows (~360x300) don't devolve into a cluttered
 * soup of overlapping circles, zoomed-in views stay crisp without giant blobs,
 * and zoomed-out overviews stay legible without markers vanishing.
 */
export function computeMapVisualScale(
  input: MapVisualScaleInput
): MapVisualScale {
  const width =
    Number.isFinite(input.containerWidth) && input.containerWidth > 0
      ? input.containerWidth
      : 900;
  const baseFit = Number.isFinite(input.baseFitZoom) ? input.baseFitZoom : 2;
  const zoom = Number.isFinite(input.zoom) ? input.zoom : baseFit;

  const vpFactor = clamp(width / 900, 0.56, 1.05);
  const dz = zoom - baseFit;
  const zoomFactor = clamp(1 + dz * 0.16, 0.72, 1.38);
  const combined = clamp(vpFactor * zoomFactor, 0.48, 1.28);

  const spawnCompact = input.mapMode ? 0.82 : 1.0;
  const spawnRadius = round2(
    clamp(4.2 * combined * spawnCompact, 1.8, 5.8)
  );
  const bossSpawnRadius = round2(
    clamp(4.8 * combined * spawnCompact, 2.2, 6.4)
  );
  const spawnWeight = round2(clamp(0.7 + combined * 0.65, 0.75, 1.55));
  const spawnFillOpacity = dz < 0.4 ? (input.mapMode ? 0.48 : 0.62) : 0.75;

  const lockRadius = round2(
    clamp(4.4 * combined * (input.mapMode ? 0.88 : 1.0), 2.2, 5.8)
  );
  const lockWeight = round2(clamp(0.9 + combined * 0.8, 1.0, 2.0));

  const questPinScale = round2(
    clamp(0.6 + (combined - 0.48) * 0.72, 0.6, 1.18)
  );
  const extractPillScale = round2(
    clamp(0.56 + (combined - 0.48) * 0.68, 0.56, 1.12)
  );
  const userPinScale = questPinScale;
  const playerMarkerScale = round2(
    clamp(0.66 + (combined - 0.48) * 0.68, 0.66, 1.22)
  );

  const routeWeight = round2(clamp(1.35 + combined * 1.35, 1.6, 3.2));
  const routeDashArray = `${Math.round(4 + combined * 2.5)} ${Math.round(
    3.5 + combined * 2.2
  )}`;
  const trailWeight = round2(clamp(1.3 + combined * 1.25, 1.5, 3.0));
  const trailDashArray = `${Math.round(3.5 + combined * 2.0)} ${Math.round(
    3.0 + combined * 1.8
  )}`;
  const rulerWeight = routeWeight;
  const rulerDotRadius = round2(clamp(3.6 * combined, 2.5, 5.0));

  return {
    combined: round2(combined),
    spawnRadius,
    bossSpawnRadius,
    spawnWeight,
    spawnFillOpacity,
    lockRadius,
    lockWeight,
    questPinScale,
    extractPillScale,
    userPinScale,
    playerMarkerScale,
    routeWeight,
    routeDashArray,
    trailWeight,
    trailDashArray,
    rulerWeight,
    rulerDotRadius,
  };
}
