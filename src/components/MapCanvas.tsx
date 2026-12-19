import { LayerPanel } from "./LayerPanel";
import { installLabelLayout, clusterQuestPins } from "../lib/mapLayout";
import sprite from "../assets/tactical-icons.svg?raw";
import { glyph, type Glyph } from "../lib/tacticalGlyph";
import archived from "../data/lighthouseArchive.json";
import L from "leaflet";
import {
  Crosshair,
  Eraser,
  ImagePlus,
  Layers,
  Lock,
  MapPinPlus,
  Move,
  Ruler,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
import type {
  CatalogMap,
  CatalogTask,
  CustomMapCalibration,
  InteractiveMapViewConfig,
  MapHoldOriginRect,
  MapHoldPhase,
  MapLayerVisibility,
  MapPinButton,
  MapQuestHints,
  PlayerPosition,
  QuestPinOverride,
  QuestProgress,
  QuestStatus,
  RaidSide,
  ActiveExfilsPayload,
  UserMarker,
  Vec3,
} from "../types/models";
import {
  isExtractVisible,
  raidClock,
  isTransitVisible,
} from "../lib/exfilFilter";
import { formatOcrConfidence } from "../lib/ocrOverrides";
import { computeContinuousMapTransform, formatMapPinButtonLabel } from "../lib/mapHold";
import {
  calibrateCustomMapTwoPoints,
  computeObjectivePoint,
  computeScreenYawDeg,
  customMapProjectGameToLatLng,
  distanceMeters,
  gameToLatLng,
  getInteractiveMapConfig,
  getLeafletBounds,
  getLeafletCRS,
  getScaledBounds,
  translateFloorNameRu,
} from "../lib/mapProjection";
import { computeMapVisualScale, observeMapResize } from "../lib/mapScale";
import {
  btrStopsFor,
  btrTooltip,
  escapeHtml,
  hintChipHtml,
  hintDetailsHtml,
  safeExternalUrl,
  spawnDetails,
} from "../lib/mapLabels";
import { hintForPin } from "../lib/questHints";
import { parseMapSvg } from "../lib/mapSvg";
import { useDeferredSave } from "../lib/useDeferredSave";
import {
  extractObjectiveKeys,
  objectiveBelongsToMap,
  taskBelongsToMap,
} from "../lib/questEngine";
import type { RaidRoute } from "../lib/raidPlanner";
import { mountLockLayer } from "../lib/lockLayer";
import { mountSpawnLayer } from "../lib/spawnLayer";
import { bossHabitats, habitatCategory } from "../lib/bossHabitats";
import { applyMarkerStyles, markerKey, readMarkerStyles, type MarkerStyles } from "../lib/markerTuning";
import { sniperSites } from "../lib/sniperSites";
import {
  browseImageFile,
  getMapSvg, getMapStashes,
  isTauriRuntime,
  mapImageUrl,
  openExternalUrl,
} from "../lib/tauriBridge";

interface MapCanvasProps {
  mapData: CatalogMap;
  catalogRevision?: string;
  tasks: CatalogTask[];
  statuses: Map<string, QuestStatus>;
  progress: QuestProgress;
  pinOverrides: Record<string, QuestPinOverride>;
  userMarkers: UserMarker[];
  customMaps: CustomMapCalibration[];
  playerPos: PlayerPosition | null;
  playerTrail: PlayerPosition[];
  activeFloor: string | null;
  onChangeFloor: (floor: string | null) => void;
  layers: MapLayerVisibility;
  onChangeLayers: (next: MapLayerVisibility) => void;
  raidSide: RaidSide | "all";
  onChangeRaidSide: (side: RaidSide | "all") => void;
  autoFilterExtractsBySide: boolean;
  activeExfils: ActiveExfilsPayload | null;
  onClearActiveExfils: () => void;
  showAllMapQuests: boolean;
  autoCenter: boolean;
  focusTarget: { pos: Vec3; floorName?: string | null; nonce: number } | null;
  pickingPinFor: { taskId: string; objectiveId: string } | null;
  raidRoute: RaidRoute | null;
  hints?: MapQuestHints;
  mapMode: boolean;
  mapOpacity: number;
  mapFadeMarkers: boolean;
  preferTileMode: boolean;
  clickThrough: boolean;
  clickThroughHotkey: string;
  mapHoldPhase?: MapHoldPhase;
  mapHoldKeyLabel?: string;
  mapPinButton?: MapPinButton;
  mapMiniRect?: MapHoldOriginRect | null;
  mapHoldOriginRect?: MapHoldOriginRect | null;
  mapHoldPrepareRectRef?: MutableRefObject<MapHoldOriginRect | null>;
  onChangeMapMiniRect?: (rect: MapHoldOriginRect) => void;
  onCommitMapMiniRect?: (rect: MapHoldOriginRect) => void;
  onMapMiniDraggingChange?: (dragging: boolean) => void;
  onPinMapHold?: () => void;
  onExitMapHold?: () => void;
  onFinishPickPin: (pos: Vec3, floorName: string | null) => void;
  onCancelPickPin: () => void;
  onToggleObjective: (objectiveId: string) => void;
  onAddUserMarker: (marker: UserMarker) => void;
  onDeleteUserMarker: (id: string) => void;
  onClearTrail: () => void;
  onSaveCustomMap: (cal: CustomMapCalibration) => void;
  onChangeMapOpacity: (opacity: number, preview?: boolean) => void;
  onChangeMapFadeMarkers: (fade: boolean) => void;
  onChangePreferTileMode: (useTiles: boolean) => void;
  onExitMapMode: () => void;
  onToggleClickThrough: () => void;
  onStartWindowDrag: () => void;
}

function ExfilBadge({ payload, onClear }: { payload: ActiveExfilsPayload; onClear: () => void }) {
  const clock = raidClock(payload.raidSecondsLeft);
  return (
    <div className="exfil-filter-chip" data-testid="active-exfils-badge">
      <span>
        O+O: {payload.extractIds.length + payload.transitIds.length} вых.
        {payload.confidence && " · OCR " + formatOcrConfidence(payload.confidence)}
        {!payload.extractIds.length && payload.transitIds.length>0 && " · Только транзиты, выход не подтверждён"}
        {clock && <span className={clock.low ? "raid-clock low" : "raid-clock"} role="status">{clock.text}</span>}
      </span>
      <button type="button" data-testid="clear-active-exfils" onClick={onClear}
        title="Сбросить фильтр O+O и показать все выходы">
        Сбросить ✕
      </button>
    </div>
  );
}

function floorShortBadge(floorName: string | null): string {
  if (!floorName) return "";
  const lower = floorName.toLowerCase();
  if (lower.includes("2nd") || lower.includes("second")) return "2Э";
  if (lower.includes("3rd")) return "3Э";
  if (lower.includes("4th")) return "4Э";
  if (lower.includes("5th")) return "5Э";
  if (
    lower.includes("under") ||
    lower.includes("basement") ||
    lower.includes("tunnel") ||
    lower.includes("bunker") ||
    lower.includes("garage")
  ) {
    return "П";
  }
  return "Э";
}

function applySvgFloorClasses(
  svgRoot: SVGElement,
  baseSvgLayer: string | null | undefined,
  activeFloorSvgLayer: string | null
) {
  const isBaseActive = !activeFloorSvgLayer || activeFloorSvgLayer === baseSvgLayer;

  for (const g of svgRoot.children) {
    if (g.localName !== "g" || !g.id) continue;
    g.classList.remove("floor-active", "floor-dimmed", "floor-hidden");
    const keepWithBase =
      g.id === baseSvgLayer ||
      g.getAttribute("data-keep-with-group") === baseSvgLayer;

    if (isBaseActive) {
      if (keepWithBase || !baseSvgLayer) {
        g.classList.add("floor-active");
      } else {
        g.classList.add("floor-hidden");
      }
    } else if (g.id === activeFloorSvgLayer) {
      g.classList.add("floor-active");
    } else if (keepWithBase) {
      g.classList.add("floor-dimmed");
    } else {
      g.classList.add("floor-hidden");
    }
  }
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function computeMapHoldTransform(
  rect: MapHoldOriginRect,
  stageW: number,
  stageH: number,
  map: L.Map | null,
  miniView: { center: L.LatLng; zoom: number } | null
) {
  if (map && miniView) {
    try {
      const pt = map.latLngToContainerPoint(miniView.center);
      return computeContinuousMapTransform(rect, stageW, stageH, {
        miniZoom: miniView.zoom,
        expandedZoom: map.getZoom(),
        miniCenterInFull: { x: pt.x, y: pt.y },
      });
    } catch {
      // fall through to box ratio fallback
    }
  }
  return computeContinuousMapTransform(rect, stageW, stageH, null);
}

function clampCardRect(
  left: number,
  top: number,
  width: number,
  height: number,
  targetWidth: number,
  targetHeight: number
): MapHoldOriginRect {
  const tw = Math.max(280, targetWidth);
  const th = Math.max(220, targetHeight);
  const w = Math.max(280, Math.min(width, tw));
  const h = Math.max(220, Math.min(height, th));
  const l = Math.max(0, Math.min(left, tw - w));
  const t = Math.max(0, Math.min(top, th - h));
  return {
    left: l,
    top: t,
    width: w,
    height: h,
    right: Math.max(0, tw - l - w),
    bottom: Math.max(0, th - t - h),
    targetWidth: tw,
    targetHeight: th,
    dx: l + w * 0.5 - tw * 0.5,
    dy: t + h * 0.5 - th * 0.5,
  };
}

type MiniResizeDir = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

export const MapCanvas = memo(function MapCanvas({
  mapData, catalogRevision,
  tasks,
  statuses,
  progress,
  pinOverrides,
  userMarkers,
  customMaps,
  playerPos,
  playerTrail,
  activeFloor,
  onChangeFloor,
  layers,
  onChangeLayers,
  raidSide,
  onChangeRaidSide,
  autoFilterExtractsBySide,
  activeExfils,
  onClearActiveExfils,
  showAllMapQuests,
  autoCenter,
  focusTarget,
  pickingPinFor,
  raidRoute,
  hints,
  mapMode,
  mapOpacity,
  mapFadeMarkers,
  preferTileMode,
  clickThrough,
  clickThroughHotkey,
  mapHoldPhase = "idle",
  mapHoldKeyLabel = "H (Р)",
  mapPinButton = "left",
  mapMiniRect = null,
  mapHoldOriginRect = null,
  mapHoldPrepareRectRef,
  onChangeMapMiniRect,
  onCommitMapMiniRect,
  onMapMiniDraggingChange,
  onPinMapHold,
  onExitMapHold,
  onFinishPickPin,
  onCancelPickPin,
  onToggleObjective,
  onAddUserMarker,
  onDeleteUserMarker,
  onClearTrail,
  onSaveCustomMap,
  onChangeMapOpacity,
  onChangeMapFadeMarkers,
  onChangePreferTileMode,
  onExitMapMode,
  onToggleClickThrough,
  onStartWindowDrag,
}: MapCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stashError,setStashError]=useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseOverlayRef = useRef<L.Layer | null>(null);
  const latestFloor = useRef(activeFloor);
  const latestPlayer = useRef(playerPos);
  const spawnBosses = useMemo(
    () => bossHabitats(mapData.normalizedName, mapData.bosses),
    [mapData.normalizedName, mapData.bosses]
  );
  const showCult = layers.cultists ?? layers.spawnsBossSniper;
  const showSnipers = layers.sniperPosts ?? layers.spawnsBossSniper;

  const openDynamicTooltips = useRef(new Set<L.Tooltip>());
  const finishPickPin = useRef(onFinishPickPin);
  const deleteUserMarker = useRef(onDeleteUserMarker);
  const toggleObjective = useRef(onToggleObjective);
  useIsoLayoutEffect(() => { latestFloor.current = activeFloor; }, [activeFloor]);
  useIsoLayoutEffect(() => {
    finishPickPin.current = onFinishPickPin;
    deleteUserMarker.current = onDeleteUserMarker;
    toggleObjective.current = onToggleObjective;
  }, [onFinishPickPin, onDeleteUserMarker, onToggleObjective]);
  useIsoLayoutEffect(() => {
    latestPlayer.current = playerPos;
    // Leaflet evaluates bound functions on open. Refresh only visible distances while hovering.
    for (const tooltip of openDynamicTooltips.current) tooltip.update();
  }, [playerPos]);
  const svgRootRef = useRef<SVGElement | null>(null);
  const extractsGroupRef = useRef<L.LayerGroup | null>(null);
  const markersGroupRef = useRef<L.LayerGroup | null>(null);
  const pinsGroupRef = useRef<L.LayerGroup | null>(null);
  const playerGroupRef = useRef<L.LayerGroup | null>(null);
  const rulerGroupRef = useRef<L.LayerGroup | null>(null);
  const zoomControlRef = useRef<L.Control.Zoom | null>(null);

  const activeBoundsRef = useRef<L.LatLngBoundsExpression | null>(null);
  const baseFitZoomRef = useRef<number>(2);
  const mapModeRef = useRef<boolean>(mapMode);
  const deferredOpacity = useDeferredSave();
  useIsoLayoutEffect(() => { mapModeRef.current = mapMode; }, [mapMode]);

  const playerMarkerRef = useRef<L.Marker | null>(null);
  const routeRef = useRef<L.Polyline | null>(null);
  const trailRef = useRef<L.Polyline | null>(null);
  const rulerVectorsRef = useRef<{
    line: L.Polyline | null;
    dots: L.CircleMarker[];
  }>({ line: null, dots: [] });

  const lastScale = useRef<{
    zoom: number; baseFitZoom: number; containerWidth: number; mapMode: boolean;
    value: ReturnType<typeof computeMapVisualScale>;
  }>();
  const appliedScale = useRef<ReturnType<typeof computeMapVisualScale>>();
  const getCurrentVisualScale = useCallback(() => {
    const map = mapRef.current;
    const containerWidth =
      map?.getContainer().clientWidth || stageRef.current?.clientWidth || 900;
    const baseFitZoom = baseFitZoomRef.current;
    const zoom = map ? map.getZoom() : baseFitZoom;
    const mapMode = mapModeRef.current;
    const last = lastScale.current;
    if (last && last.zoom === zoom && last.baseFitZoom === baseFitZoom &&
        last.containerWidth === containerWidth && last.mapMode === mapMode) return last.value;
    const value = computeMapVisualScale({ zoom, baseFitZoom, containerWidth, mapMode });
    lastScale.current = { zoom, baseFitZoom, containerWidth, mapMode, value };
    return value;
  }, []);

  const markerStyles = useRef<MarkerStyles>();
  useEffect(() => {
    const refresh = (event?: StorageEvent) => {
      if (event?.key && event.key !== markerKey) return;
      markerStyles.current = readMarkerStyles();
      const stage = stageRef.current;
      if (stage) applyMarkerStyles(stage, markerStyles.current,
        (mapRef.current?.getZoom() ?? baseFitZoomRef.current) - baseFitZoomRef.current);
    };
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);

  const applyVisualScale = useCallback(() => {
    const sc = getCurrentVisualScale();
    // Every new layer is already created with getCurrentVisualScale().
    if (appliedScale.current === sc) return;
    appliedScale.current = sc;
    const stage = stageRef.current;
    if (stage) {
      if (markerStyles.current && lastScale.current) {
        applyMarkerStyles(stage, markerStyles.current, lastScale.current.zoom - lastScale.current.baseFitZoom);
      }
      stage.style.setProperty("--quest-pin-scale", String(sc.questPinScale));
      stage.style.setProperty(
        "--extract-pill-scale",
        String(sc.extractPillScale)
      );
      stage.style.setProperty("--user-pin-scale", String(sc.userPinScale));
      stage.style.setProperty(
        "--player-marker-scale",
        String(sc.playerMarkerScale)
      );
      stage.dataset.mapScale = String(sc.combined);
      stage.dataset.spawnRadius = String(sc.spawnRadius);
      stage.dataset.questScale = String(sc.questPinScale);
      stage.dataset.routeWeight = String(sc.routeWeight);
    }

    routeRef.current?.setStyle({ weight: sc.routeWeight, dashArray: sc.routeDashArray });
    trailRef.current?.setStyle({ weight: sc.trailWeight, dashArray: sc.trailDashArray });

    if (rulerVectorsRef.current.line) {
      rulerVectorsRef.current.line.setStyle({ weight: sc.rulerWeight });
    }
    for (const dot of rulerVectorsRef.current.dots) {
      dot.setRadius(sc.rulerDotRadius);
      dot.setStyle({ weight: Math.max(1.2, sc.rulerWeight * 0.75) });
    }
  }, [getCurrentVisualScale]);

  const scaleFrame = useRef<number | null>(null);
  const scheduleVisualScale = useCallback(() => {
    if (scaleFrame.current !== null) return;
    scaleFrame.current = requestAnimationFrame(() => {
      scaleFrame.current = null;
      applyVisualScale();
    });
  }, [applyVisualScale]);

  const holdPhaseRef = useRef<MapHoldPhase>(mapHoldPhase);
  holdPhaseRef.current = mapHoldPhase;
  const mapKeyRef = useRef<string>(mapData.normalizedName);
  mapKeyRef.current = mapData.normalizedName;
  const mapMiniRectRef = useRef<MapHoldOriginRect | null>(mapMiniRect ?? null);
  mapMiniRectRef.current = mapMiniRect ?? null;
  const holdOriginRectRef = useRef<MapHoldOriginRect | null>(
    mapHoldOriginRect ?? mapMiniRect ?? null
  );
  holdOriginRectRef.current =
    mapHoldOriginRect ?? mapMiniRect ?? mapHoldPrepareRectRef?.current ?? null;
  const miniViewRef = useRef<{ mapKey: string; center: L.LatLng; zoom: number } | null>(null);
  const expandedViewByMapRef = useRef<Map<string, { center: L.LatLng; zoom: number }>>(new Map());
  const programmaticViewRef = useRef(false);
  const expandStartedRef = useRef(false);
  const animTimerRef = useRef<number | null>(null);
  const animRafRef = useRef<number | null>(null);
  const animRaf2Ref = useRef<number | null>(null);
  const animCleanupRef = useRef<(() => void) | null>(null);
  const [liveMiniRect, setLiveMiniRect] = useState<MapHoldOriginRect | null>(null);

  const cancelPendingHoldAnim = useCallback(() => {
    if (animTimerRef.current !== null) {
      window.clearTimeout(animTimerRef.current);
      animTimerRef.current = null;
    }
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    if (animRaf2Ref.current !== null) {
      cancelAnimationFrame(animRaf2Ref.current);
      animRaf2Ref.current = null;
    }
    if (animCleanupRef.current) {
      animCleanupRef.current();
      animCleanupRef.current = null;
    }
  }, []);

  const clearHoldAnimStyles = useCallback(() => {
    cancelPendingHoldAnim();
    const viewport = viewportRef.current;
    const stage = stageRef.current;
    if (viewport) {
      viewport.classList.remove("is-hold-animating");
      viewport.style.transition = "";
      viewport.style.clipPath = "";
    }
    if (stage) {
      stage.style.transition = "";
      stage.style.transform = "";
      stage.style.transformOrigin = "";
    }
  }, [cancelPendingHoldAnim]);

  const syncMapAfterResize = useCallback((map: L.Map, pan = true) => {
    map.invalidateSize({ pan, animate: false });
    if (activeBoundsRef.current) {
      try {
        const fit = map.getBoundsZoom(activeBoundsRef.current, false);
        if (Number.isFinite(fit)) {
          const minZ = map.getMinZoom();
          const maxZ = map.getMaxZoom();
          baseFitZoomRef.current = Math.max(minZ, Math.min(maxZ, fit));
        }
      } catch {
        // keep previous baseFitZoom
      }
    }
    scheduleVisualScale();
  }, [scheduleVisualScale]);

  const applyExpandedMapView = useCallback((map: L.Map) => {
    const mapKey = mapKeyRef.current;
    const saved = expandedViewByMapRef.current.get(mapKey);
    programmaticViewRef.current = true;
    try {
      if (saved) {
        map.setView(saved.center, saved.zoom, { animate: false });
      } else if (activeBoundsRef.current) {
        const rawBounds = activeBoundsRef.current;
        const bounds = rawBounds instanceof L.LatLngBounds ? rawBounds : L.latLngBounds(rawBounds);
        const stage = stageRef.current;
        const w = stage?.clientWidth || window.innerWidth || 1920;
        const h = stage?.clientHeight || window.innerHeight || 1080;
        // Total horizontal/vertical margin ~14%/16% -> map fills ~80-85% of screen cleanly.
        const padX = Math.round(w * 0.14);
        const padY = Math.round(h * 0.16);
        const rawZoom = map.getBoundsZoom(bounds, false, L.point(padX, padY));
        const minZ = map.getMinZoom();
        const maxZ = map.getMaxZoom();
        const targetZoom = Number.isFinite(rawZoom)
          ? Math.max(minZ, Math.min(maxZ, Math.floor(rawZoom * 4) / 4))
          : baseFitZoomRef.current;
        map.setView(bounds.getCenter(), targetZoom, { animate: false });
      }
    } finally {
      programmaticViewRef.current = false;
    }
  }, []);

  const startExpandAnimation = useCallback((rect: MapHoldOriginRect) => {
    const viewport = viewportRef.current;
    const stage = stageRef.current;
    const map = mapRef.current;
    if (!viewport || !stage || !map) return;

    // Prevent Chromium/WebView2 focus outline on `.leaflet-container` after prior clicks + KeyH.
    if (containerRef.current && document.activeElement === containerRef.current) {
      containerRef.current.blur();
    }

    syncMapAfterResize(map, false);
    applyExpandedMapView(map);
    applyVisualScale();

    if (prefersReducedMotion()) {
      clearHoldAnimStyles();
      return;
    }
    cancelPendingHoldAnim();
    const miniMatch =
      miniViewRef.current && miniViewRef.current.mapKey === mapKeyRef.current
        ? miniViewRef.current
        : null;
    const { top, right, bottom, left, dx, dy, scale } = computeMapHoldTransform(
      rect,
      viewport.clientWidth,
      viewport.clientHeight,
      map,
      miniMatch
    );
    viewport.classList.add("is-hold-animating");
    viewport.style.transition = "none";
    viewport.style.clipPath = `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px)`;
    stage.style.transition = "none";
    stage.style.transformOrigin = "50% 50%";
    stage.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px) scale(${scale.toFixed(4)})`;
    void viewport.offsetWidth;

    // Double-rAF commits the resized SVG frame (pixel-matched to mini-map) to the GPU
    // compositor before starting the 400 ms glide, avoiding frame-0 stutter.
    animRafRef.current = requestAnimationFrame(() => {
      animRafRef.current = null;
      if (holdPhaseRef.current === "collapsing" || holdPhaseRef.current === "idle") return;
      animRaf2Ref.current = requestAnimationFrame(() => {
        animRaf2Ref.current = null;
        if (holdPhaseRef.current === "collapsing" || holdPhaseRef.current === "idle") return;
        const finish = () => {
          if (holdPhaseRef.current === "collapsing") return;
          clearHoldAnimStyles();
        };
        const onEnd = (ev: TransitionEvent) => {
          if (ev.target === viewport && ev.propertyName === "clip-path") {
            finish();
          }
        };
        viewport.addEventListener("transitionend", onEnd);
        animCleanupRef.current = () => viewport.removeEventListener("transitionend", onEnd);
        animTimerRef.current = window.setTimeout(finish, 460);
        viewport.style.transition = "clip-path 400ms cubic-bezier(0.4, 0, 0.2, 1)";
        stage.style.transition = "transform 400ms cubic-bezier(0.4, 0, 0.2, 1)";
        viewport.style.clipPath = "inset(0px 0px 0px 0px)";
        stage.style.transform = "translate3d(0px, 0px, 0px) scale(1)";
      });
    });
  }, [applyExpandedMapView, applyVisualScale, cancelPendingHoldAnim, clearHoldAnimStyles, syncMapAfterResize]);

  const startCollapseAnimation = useCallback((rect: MapHoldOriginRect) => {
    const viewport = viewportRef.current;
    const stage = stageRef.current;
    if (!viewport || !stage) return;
    if (containerRef.current && document.activeElement === containerRef.current) {
      containerRef.current.blur();
    }
    if (prefersReducedMotion()) {
      clearHoldAnimStyles();
      return;
    }
    cancelPendingHoldAnim();
    const miniMatch =
      miniViewRef.current && miniViewRef.current.mapKey === mapKeyRef.current
        ? miniViewRef.current
        : null;
    const { top, right, bottom, left, dx, dy, scale } = computeMapHoldTransform(
      rect,
      viewport.clientWidth,
      viewport.clientHeight,
      mapRef.current,
      miniMatch
    );
    viewport.classList.add("is-hold-animating");
    stage.style.transformOrigin = "50% 50%";
    if (!viewport.style.clipPath) {
      viewport.style.transition = "none";
      viewport.style.clipPath = "inset(0px 0px 0px 0px)";
      stage.style.transition = "none";
      stage.style.transform = "translate3d(0px, 0px, 0px) scale(1)";
      void viewport.offsetWidth;
    }
    viewport.style.transition = "clip-path 340ms cubic-bezier(0.4, 0, 0.2, 1)";
    stage.style.transition = "transform 340ms cubic-bezier(0.4, 0, 0.2, 1)";
    viewport.style.clipPath = `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px)`;
    stage.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px) scale(${scale.toFixed(4)})`;
  }, [cancelPendingHoldAnim, clearHoldAnimStyles]);

  const startExpandAnimationRef = useRef(startExpandAnimation);
  startExpandAnimationRef.current = startExpandAnimation;
  const clearHoldAnimStylesRef = useRef(clearHoldAnimStyles);
  clearHoldAnimStylesRef.current = clearHoldAnimStyles;
  const syncMapAfterResizeRef = useRef(syncMapAfterResize);
  syncMapAfterResizeRef.current = syncMapAfterResize;

  const beginMiniCardPointer = useCallback(
    (mode: "move" | MiniResizeDir, e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !mapMode || !mapMiniRect) return;
      e.preventDefault();
      e.stopPropagation();
      const targetEl = e.currentTarget;
      const startX = e.clientX;
      const startY = e.clientY;
      const startRect = liveMiniRect ?? mapMiniRect;
      const vp = viewportRef.current;
      const boundW = vp?.clientWidth || startRect.targetWidth || window.innerWidth || 1920;
      const boundH = vp?.clientHeight || startRect.targetHeight || window.innerHeight || 1080;
      let latest = startRect;

      onMapMiniDraggingChange?.(true);
      try {
        targetEl.setPointerCapture(e.pointerId);
      } catch {
        // synthetic events in tests may not support pointer capture
      }

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        let left = startRect.left;
        let top = startRect.top;
        let width = startRect.width;
        let height = startRect.height;

        if (mode === "move") {
          left = startRect.left + dx;
          top = startRect.top + dy;
        } else {
          if (mode.includes("e")) width = startRect.width + dx;
          if (mode.includes("s")) height = startRect.height + dy;
          if (mode.includes("w")) {
            const nextW = Math.max(280, Math.min(startRect.left + startRect.width, startRect.width - dx));
            left = startRect.left + (startRect.width - nextW);
            width = nextW;
          }
          if (mode.includes("n")) {
            const nextH = Math.max(220, Math.min(startRect.top + startRect.height, startRect.height - dy));
            top = startRect.top + (startRect.height - nextH);
            height = nextH;
          }
        }
        latest = clampCardRect(left, top, width, height, boundW, boundH);
        setLiveMiniRect(latest);
      };

      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        window.removeEventListener("blur", finish);
        try {
          targetEl.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        setLiveMiniRect(null);
        onChangeMapMiniRect?.(latest);
        if (onCommitMapMiniRect) {
          onCommitMapMiniRect(latest);
        } else {
          onMapMiniDraggingChange?.(false);
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
      window.addEventListener("blur", finish);
    },
    [liveMiniRect, mapMiniRect, mapMode, onChangeMapMiniRect, onCommitMapMiniRect, onMapMiniDraggingChange]
  );

  const [layersOpen, setLayersOpen] = useState(false);
  const [mapModeMenuOpen, setMapModeMenuOpen] = useState(false);
  const [toolMode, setToolMode] = useState<"none" | "ruler" | "addMarker">("none");
  const [rulerPoints, setRulerPoints] = useState<Vec3[]>([]);
  const [selectedCustomMapId, setSelectedCustomMapId] = useState<string | null>(null);
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);
  const [cursorCoords, setCursorCoords] = useState<{ x: number; z: number } | null>(
    null
  );

  // User marker creation prompt state
  const [pendingMarkerPos, setPendingMarkerPos] = useState<Vec3 | null>(null);
  const [markerTitle, setMarkerTitle] = useState("");
  const [markerNote, setMarkerNote] = useState("");
  const [markerColor, setMarkerColor] = useState("#d9a441");

  // Two-point custom map calibration wizard state
  const [calModalOpen, setCalModalOpen] = useState(false);
  const [calImageUrl, setCalImageUrl] = useState<string>("");
  const [calError, setCalError] = useState("");
  useEffect(() => {
    if (!calModalOpen && calImageUrl) setCalImageUrl("");
  }, [calModalOpen, calImageUrl]);
  const [calImagePath, setCalImagePath] = useState<string>("");
  const [calTitle, setCalTitle] = useState<string>("");
  const [calDims, setCalDims] = useState<{ w: number; h: number } | null>(null);
  const [calStep, setCalStep] = useState<0 | 1 | 2>(0);
  const [calP1Px, setCalP1Px] = useState<{ x: number; y: number } | null>(null);
  const [calP2Px, setCalP2Px] = useState<{ x: number; y: number } | null>(null);
  const [calP1Game, setCalP1Game] = useState<{ x: string; z: string }>({
    x: "0",
    z: "0",
  });
  const [calP2Game, setCalP2Game] = useState<{ x: string; z: string }>({
    x: "100",
    z: "100",
  });
  const calPreviewImgRef = useRef<HTMLImageElement>(null);

  const mapConfig: InteractiveMapViewConfig | null = useMemo(
    () => getInteractiveMapConfig(mapData.normalizedName),
    [mapData.normalizedName]
  );

  const useTileMode = useMemo(() => {
    if (!mapConfig) return false;
    if (!mapConfig.svgPath && mapConfig.tilePath) return true;
    if (preferTileMode && mapConfig.tilePath) return true;
    return false;
  }, [mapConfig, preferTileMode]);

  const mapCustomOptions = useMemo(
    () => customMaps.filter((c) => c.mapKey === mapData.normalizedName),
    [customMaps, mapData.normalizedName]
  );

  const activeCustomMap = useMemo(
    () =>
      mapCustomOptions.find((c) => c.id === selectedCustomMapId) ?? null,
    [mapCustomOptions, selectedCustomMapId]
  );

  const projectPos = useCallback((pos: { x: number; z: number }): L.LatLngExpression => {
    if (activeCustomMap) {
      return customMapProjectGameToLatLng(activeCustomMap, pos);
    }
    return gameToLatLng(pos);
  }, [activeCustomMap]);

  // Reset per-map view mode when switching maps
  useEffect(() => {
    setSelectedCustomMapId(null);
    setRulerPoints([]);
    setToolMode("none");
    setMapLoadError(null);
  }, [mapData.normalizedName, mapConfig]);

  // Initialize Leaflet map instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90,
      attributionControl: false,
      zoomControl: false,
      trackResize: false,
      crs: L.CRS.Simple,
      minZoom: 0,
      maxZoom: 6,
      center: [0, 0],
      zoom: 2,
    });

    map.createPane("mapBasePane").style.zIndex = "250";
    for(const [name,z] of Object.entries({vectorMarkersPane:410,stashPane:430,habitatsPane:460,routePane:475,extractsPane:490,questsPane:520,playerPane:520}))map.createPane(name).style.zIndex=String(z);

    const zoomCtrl = L.control.zoom({ position: "bottomright" });
    zoomControlRef.current = zoomCtrl;
    extractsGroupRef.current = L.layerGroup().addTo(map);
    markersGroupRef.current = L.layerGroup().addTo(map);
    pinsGroupRef.current = L.layerGroup().addTo(map);
    playerGroupRef.current = L.layerGroup().addTo(map);
    rulerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const tooltips = openDynamicTooltips.current;
    const onOpen = ({ tooltip }: L.TooltipEvent) => {
      if (typeof tooltip.getContent() === "function") tooltips.add(tooltip);
    };
    const onClose = ({ tooltip }: L.TooltipEvent) => { tooltips.delete(tooltip); };
    const onUserViewChange = () => {
      if (programmaticViewRef.current) return;
      const ph = holdPhaseRef.current;
      if (ph === "interactive" || ph === "pinned") {
        expandedViewByMapRef.current.set(mapKeyRef.current, {
          center: map.getCenter(),
          zoom: map.getZoom(),
        });
      }
    };
    map.on("tooltipopen", onOpen).on("tooltipclose", onClose);
    map.on("zoom zoomend", scheduleVisualScale);
    map.on("zoomend moveend", onUserViewChange);

    const stopResize = observeMapResize(map.getContainer(), () => {
      const stage = stageRef.current;
      const rect = holdOriginRectRef.current ?? mapHoldPrepareRectRef?.current ?? null;
      const phase = holdPhaseRef.current;
      // Legacy non-fullscreen fallback (when mapMiniRect isn't driving card geometry)
      if (!mapMiniRectRef.current && rect && stage) {
        if (
          (stage.clientWidth >= rect.width + 64 || stage.clientHeight >= rect.height + 64) &&
          phase !== "collapsing" &&
          !expandStartedRef.current
        ) {
          expandStartedRef.current = true;
          startExpandAnimationRef.current(rect);
          return;
        }
        if (
          stage.clientWidth <= rect.width + 24 &&
          stage.clientHeight <= rect.height + 24 &&
          (phase === "collapsing" || phase === "idle")
        ) {
          clearHoldAnimStylesRef.current();
          syncMapAfterResizeRef.current(map, phase === "idle");
          return;
        }
      }
      syncMapAfterResizeRef.current(map, phase === "idle");
    });

    return () => {
      cancelPendingHoldAnim();
      map.off("zoomend moveend", onUserViewChange);
      map.off("tooltipopen", onOpen).off("tooltipclose", onClose);
      tooltips.clear();
      map.off("zoom zoomend", scheduleVisualScale);
      if (scaleFrame.current !== null) cancelAnimationFrame(scaleFrame.current);
      scaleFrame.current = null;
      stopResize();
      zoomControlRef.current = null;
      map.remove();
      extractsGroupRef.current = markersGroupRef.current = pinsGroupRef.current = null;
      playerGroupRef.current = rulerGroupRef.current = null;
      rulerVectorsRef.current = { line: null, dots: [] };
      appliedScale.current = undefined;
      playerMarkerRef.current = null;
      routeRef.current = null;
      trailRef.current = null;
      baseOverlayRef.current = null;
      svgRootRef.current = null;
      mapRef.current = null;
    };
  }, [scheduleVisualScale]);

  // Reconfigure CRS, bounds, and base SVG/Tile/Custom overlay when map/mode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    let cancelled = false;
    setMapLoadError(null);
    let request: AbortController | undefined;
    if (!mapConfig) { activeBoundsRef.current = null; return; }

    const syncFitZoom = (targetBounds: L.LatLngBoundsExpression) => {
      activeBoundsRef.current = targetBounds;
      map.fitBounds(targetBounds, { animate: false });
      baseFitZoomRef.current = map.getZoom();
      scheduleVisualScale();
    };

    const loadBase = async () => {
      map.setMaxBounds(null as unknown as L.LatLngBoundsExpression);

      if (activeCustomMap) {
        const imgBounds: L.LatLngBoundsExpression = [
          [0, 0],
          [activeCustomMap.imageHeight, activeCustomMap.imageWidth],
        ];
        map.options.crs = L.CRS.Simple;
        map.options.minZoom = -2;
        map.options.maxZoom = 4;
        syncFitZoom(imgBounds);
        map.setMaxBounds([
          [-activeCustomMap.imageHeight * 0.25, -activeCustomMap.imageWidth * 0.25],
          [activeCustomMap.imageHeight * 1.25, activeCustomMap.imageWidth * 1.25],
        ]);
        const url = await mapImageUrl(activeCustomMap.imagePath);
        if (cancelled) return;
        const overlay = L.imageOverlay(url, imgBounds, {
          pane: "mapBasePane",
          className: "custom-map-overlay",
        }).on("error", () => {
          if (!cancelled) setMapLoadError("Изображение карты не загрузилось");
        }).addTo(map);
        baseOverlayRef.current = overlay;
        return;
      }

      map.options.crs = getLeafletCRS(L, mapConfig);
      map.options.minZoom = Math.max(0, (mapConfig.minZoom ?? 1) - 1);
      map.options.maxZoom = (mapConfig.maxZoom ?? 5) + 1;
      const bounds = getLeafletBounds(mapConfig.bounds);
      const maxBounds = getScaledBounds(mapConfig.bounds, 1.4);

      const floorObj = mapConfig.layers?.find((l) => l.name === latestFloor.current);
      const tileTemplate =
        floorObj?.tilePath && useTileMode
          ? floorObj.tilePath
          : mapConfig.tilePath;

      if ((useTileMode || !mapConfig.svgPath) && tileTemplate) {
        const tl = L.tileLayer(tileTemplate, {
          tileSize: mapConfig.tileSize ?? 256,
          bounds,
          minZoom: mapConfig.minZoom ?? 1,
          maxZoom: mapConfig.maxZoom ?? 6,
          noWrap: true,
        }).addTo(map);
        baseOverlayRef.current = tl;
        syncFitZoom(bounds);
        map.setMaxBounds(maxBounds);
        return;
      }

      if (mapConfig.svgPath) {
        // Establish the projection before any pins, player updates or Spotlight focus.
        // A slow SVG response must not recenter the map after the user has moved it.
        const svgBounds = mapConfig.svgBounds ? getLeafletBounds(mapConfig.svgBounds) : bounds;
        syncFitZoom(svgBounds);
        map.setMaxBounds(maxBounds);
        try {
          if (!isTauriRuntime()) request = new AbortController();
          const svgText = await getMapSvg(mapData.normalizedName, mapConfig.svgPath, request?.signal);
          if (cancelled) return;
          const svgEl = parseMapSvg(svgText);

          applySvgFloorClasses(
            svgEl,
            mapConfig.svgLayer,
            mapConfig.layers?.find(l => l.name === latestFloor.current)?.svgLayer ?? null
          );
          svgRootRef.current = svgEl;

          const overlay = L.svgOverlay(svgEl, svgBounds, {
            className: "eft-svg-overlay",
            pane: "mapBasePane",
          }).addTo(map);
          baseOverlayRef.current = overlay;
        } catch (err) {
          if (!cancelled) {
            setMapLoadError(
              err instanceof Error
                ? err.message
                : "Не удалось загрузить карту локации"
            );
          }
        }
      } else {
        syncFitZoom(bounds);
        map.setMaxBounds(maxBounds);
      }
    };

    void loadBase().catch(err => { if (!cancelled) setMapLoadError(String(err)); });

    return () => {
      cancelled = true;
      request?.abort();
      baseOverlayRef.current?.remove();
      baseOverlayRef.current = null;
      svgRootRef.current = null;
    };
  }, [mapData.normalizedName, mapConfig, useTileMode, activeCustomMap, scheduleVisualScale]);

  // Update SVG floor layer visibility without reloading the SVG (and swap tile URLs in tile mode)
  useEffect(() => {
    if (!mapConfig) return;
    const floorObj = mapConfig.layers?.find((l) => l.name === activeFloor);
    if (useTileMode && baseOverlayRef.current instanceof L.TileLayer) {
      const nextTileUrl = floorObj?.tilePath ?? mapConfig.tilePath;
      if (nextTileUrl) {
        baseOverlayRef.current.setUrl(nextTileUrl);
      }
      return;
    }
    if (!svgRootRef.current) return;
    applySvgFloorClasses(
      svgRootRef.current,
      mapConfig.svgLayer,
      floorObj?.svgLayer ?? null
    );
  }, [activeFloor, mapConfig, useTileMode]);

  useEffect(() => {
    if (mapMode) {
      setLayersOpen(false);
      setToolMode("none");
    } else {
      setMapModeMenuOpen(false);
    }
    const map = mapRef.current;
    if (!map) return;
    const ctrl = zoomControlRef.current;
    if (ctrl) {
      if (!ctrl.getContainer()?.isConnected) ctrl.addTo(map);
    }
    scheduleVisualScale();
  }, [mapMode, scheduleVisualScale]);

  const prevHoldPhaseRef = useRef<MapHoldPhase>(mapHoldPhase);
  useIsoLayoutEffect(() => {
    const prev = prevHoldPhaseRef.current;
    prevHoldPhaseRef.current = mapHoldPhase;
    const stage = stageRef.current;
    const map = mapRef.current;
    const rect = mapHoldOriginRect ?? mapMiniRect ?? mapHoldPrepareRectRef?.current ?? null;

    if (mapHoldPhase === "viewing") {
      if (prev === "idle" && map) {
        miniViewRef.current = {
          mapKey: mapKeyRef.current,
          center: map.getCenter(),
          zoom: map.getZoom(),
        };
      }
      if (
        !expandStartedRef.current &&
        rect &&
        stage &&
        (mapMiniRect !== null ||
          stage.clientWidth >= rect.width + 64 ||
          stage.clientHeight >= rect.height + 64)
      ) {
        expandStartedRef.current = true;
        startExpandAnimation(rect);
      }
      return;
    }

    if (mapHoldPhase === "collapsing") {
      if ((prev === "interactive" || prev === "pinned") && map) {
        expandedViewByMapRef.current.set(mapKeyRef.current, {
          center: map.getCenter(),
          zoom: map.getZoom(),
        });
      }
      expandStartedRef.current = false;
      if (rect) {
        startCollapseAnimation(rect);
      }
      return;
    }

    if (mapHoldPhase === "idle" && prev !== "idle") {
      expandStartedRef.current = false;
      clearHoldAnimStyles();
      if (containerRef.current && document.activeElement === containerRef.current) {
        containerRef.current.blur();
      }
      if (map) {
        syncMapAfterResize(map, false);
        const savedMini = miniViewRef.current;
        if (savedMini && savedMini.mapKey === mapKeyRef.current) {
          programmaticViewRef.current = true;
          try {
            map.setView(savedMini.center, savedMini.zoom, { animate: false });
          } finally {
            programmaticViewRef.current = false;
          }
        }
        applyVisualScale();
      }
    }
  }, [
    mapHoldPhase,
    mapHoldOriginRect,
    mapMiniRect,
    mapHoldPrepareRectRef,
    startExpandAnimation,
    startCollapseAnimation,
    clearHoldAnimStyles,
    syncMapAfterResize,
    applyVisualScale,
  ]);

  // Directly synchronize Leaflet pane opacity so SVG, tile, and custom maps honor Map Mode opacity reliably
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const baseOpacity = mapMode ? String(mapOpacity) : "1";
    const markerOpacity = mapMode && mapFadeMarkers ? String(mapOpacity) : "1";
    for (const pName of ["mapBasePane", "tilePane"]) {
      const p = map.getPane(pName);
      if (p) p.style.opacity = baseOpacity;
    }
    for (const pName of [
      "vectorMarkersPane",
      "extractsPane",
      "routePane",
      "questsPane",
      "habitatsPane",
      "playerPane",
    ]) {
      const p = map.getPane(pName);
      if (p) p.style.opacity = markerOpacity;
    }
  }, [
    mapMode,
    mapOpacity,
    mapFadeMarkers,
    mapData.normalizedName,
    useTileMode,
    activeCustomMap,
  ]);

  // Handle mouse move coordinates & map click tools (ruler, addMarker, pickPin)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    let frame: number | undefined;
    let pending: L.LatLng;
    const onMouseMove = (e: L.LeafletMouseEvent) => {
      if (activeCustomMap || mapModeRef.current) return;
      pending = e.latlng;
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (!mapModeRef.current) setCursorCoords({ x: pending.lng, z: pending.lat });
      });
    };

    const onClick = (e: L.LeafletMouseEvent) => {
      if (activeCustomMap) return;
      const clickedPos: Vec3 = {
        x: Math.round(e.latlng.lng * 10) / 10,
        y: 0,
        z: Math.round(e.latlng.lat * 10) / 10,
      };

      if (pickingPinFor) {
        finishPickPin.current(clickedPos, latestFloor.current);
        return;
      }

      if (toolMode === "ruler") {
        setRulerPoints((prev) => [...prev, clickedPos]);
        return;
      }

      if (toolMode === "addMarker") {
        setPendingMarkerPos(clickedPos);
        setMarkerTitle("");
        setMarkerNote("");
      }
    };

    map.on("mousemove", onMouseMove);
    map.on("click", onClick);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      map.off("mousemove", onMouseMove);
      map.off("click", onClick);
    };
  }, [toolMode, pickingPinFor, activeCustomMap]);

  useEffect(()=>{
    setStashError("");
    const map=mapRef.current;if(!map||!layers.stashes)return;
    let alive=true,unmount:(()=>void)|undefined;
    void import("../lib/stashLayer").then(({mountStashes})=>{if(alive)unmount=mountStashes(map,mapData.id,()=>getMapStashes(mapData.id,catalogRevision),projectPos,mapConfig,()=>latestFloor.current,setStashError)}).catch(()=>{if(alive)setStashError("Нет данных о схронах")});
    return ()=>{alive=false;unmount?.()};
  },[layers.stashes,mapData.id,catalogRevision,projectPos,mapConfig]);
  useEffect(()=>{mapRef.current?.fire("moveend")},[activeFloor]);
  useEffect(()=>{
    if(!layers.archivedGuns || mapData.normalizedName!=="lighthouse" || !mapRef.current)return;
    const group=L.layerGroup().addTo(mapRef.current);
    for(const p of archived){const title="Архив · "+(p.briefBuilding?"Корпус "+p.briefBuilding+" / ":"КПП / ")+p.pilotMapLabel;
      L.marker(projectPos(p.position),{pane:"habitatsPane",title,alt:title,icon:L.divIcon({className:"tactical-marker archive-gun "+p.id,html:glyph("gun"),iconSize:[24,24],iconAnchor:[12,12]})})
       .bindTooltip(title).bindPopup(title+"<br/>Геометрия установки из каталога. Патч 1.1.5: установки убраны; патруль здесь не подтверждён.<br/>XYZ: "+[p.position.x,p.position.y,p.position.z].join(", ")).addTo(group);
    }return ()=>{group.clearLayers();group.remove()};
  },[layers.archivedGuns,mapData.normalizedName,projectPos]);

  useEffect(()=>{
    const map=mapRef.current;if(!map)return;
    return installLabelLayout(map, stageRef.current);
  },[mapData,layers,projectPos]);
  // Filtered exits and transits are independent of the player, floor and quest status.
  useEffect(() => {
    const group = extractsGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const exfilFilteredHere = Boolean(
      activeExfils &&
        activeExfils.mapKey === mapData.normalizedName &&
        (activeExfils.extractIds.length > 0 || activeExfils.transitIds.length > 0)
    );

    // 1. Extracts
    for (const ex of mapData.extracts) {
      if (!ex.position) continue;
      if (
        !isExtractVisible(
          ex,
          layers,
          raidSide,
          autoFilterExtractsBySide,
          activeExfils,
          mapData.normalizedName
        )
      ) {
        continue;
      }
      const f = ex.faction.toLowerCase();
      const cls = f === "pmc" ? "pmc" : f === "scav" ? "scav" : "shared";
      const activeCls = exfilFilteredHere ? " active-exfil" : "";
      const atHabitat = (layers.spawnsBossSniper || showCult || showSnipers) && spawnBosses.markers.some(
        site => Math.abs(site.x - ex.position!.x) < 0.5 && Math.abs(site.z - ex.position!.z) < 0.5
      );
      // Keep the world anchor unchanged; move the entire hit area of the
      // exit label away from the habitat's interactive circle.
      const icon = L.divIcon({
        className:atHabitat?"offset-extract-icon":"",iconSize:[0,0],iconAnchor:[0,0],
        html: `<div data-priority="${ex.id===raidRoute?.extract?.id?2:exfilFilteredHere?1:0}" class="extract-pill ${cls}${activeCls}">${glyph("exit")}<span class="map-nav-label">${escapeHtml(ex.name)}</span></div>`,
      });
      const marker = L.marker(projectPos(ex.position), {
        icon, title:ex.name, alt:ex.name,
        pane: "extractsPane",
        zIndexOffset: -50,
      });
      const position = ex.position;
      marker.bindTooltip(() => {
        const player = latestPlayer.current;
        if (!player) return escapeHtml(ex.name);
        return `<b>${escapeHtml(ex.name)}</b><br/>Дистанция: ${Math.round(distanceMeters(player, position))} м`;
      }, { className: "tactical-tooltip" });
      marker.addTo(group);
    }

    // 2. Transits
    for (const tr of mapData.transits) {
      if (!tr.position) continue;
      if (!isTransitVisible(tr, layers, activeExfils, mapData.normalizedName)) {
        continue;
      }
      const label = tr.to?.name ? `→ ${tr.to.name}` : tr.description ?? "Транзит";
      const activeCls = exfilFilteredHere ? " active-exfil" : "";
      const icon = L.divIcon({
        className: "",iconSize:[0,0],iconAnchor:[0,0],
        html: `<div class="extract-pill transit${activeCls}">${glyph("exit")}<span class="map-nav-label">${escapeHtml(label)}</span></div>`,
      });
      L.marker(projectPos(tr.position), {
        icon,
        pane: "extractsPane",
      }).bindTooltip(escapeHtml(label),{className:"tactical-tooltip"}).addTo(group);
    }

  }, [mapData, projectPos, layers.extractsPmc, layers.extractsScav, layers.extractsShared,
    layers.transits, layers.spawnsBossSniper, showCult, showSnipers, spawnBosses, raidSide, autoFilterExtractsBySide, activeExfils,raidRoute?.extract?.id]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !layers.btrStops) return;
    const stops = btrStopsFor(mapData);
    if (!stops.length) return;
    const group = L.layerGroup().addTo(map);
    for (const stop of stops) {
      const icon = L.divIcon({
        className: "",iconSize:[0,0],iconAnchor:[0,0],
        html: `<div class="extract-pill btr-stop">${glyph("btr")}<span class="map-nav-label"><b>БТР</b> ${escapeHtml(stop.name)}</span></div>`,
      });
      L.marker(projectPos(stop), { icon, pane: "extractsPane" })
        .bindTooltip(() => btrTooltip(stop, latestPlayer.current), { className: "tactical-tooltip" })
        .addTo(group);
    }
    return () => { group.remove(); };
  }, [mapData, projectPos, layers.btrStops]);

  useEffect(() => {
    const map = mapRef.current;
    if (layers.locks && map) return mountLockLayer(map, mapData.locks, projectPos, mapConfig, activeFloor);
  }, [layers.locks, mapData, projectPos, mapConfig, activeFloor]);

  // Separate owners: a side switch never removes the other side, keys or threats.
  const mountSpawns = useCallback((side: "pmc" | "scav") => {
    const map = mapRef.current;
    if (map) return mountSpawnLayer(map, mapData, side, projectPos, mapConfig, activeFloor);
  }, [mapData, projectPos, mapConfig, activeFloor]);
  useEffect(() => layers.spawnsPmc ? mountSpawns("pmc") : undefined, [mountSpawns, layers.spawnsPmc]);
  useEffect(() => layers.spawnsScav ? mountSpawns("scav") : undefined, [mountSpawns, layers.spawnsScav]);

  useEffect(() => {
    const group = markersGroupRef.current;
    if (!group) return;
    group.clearLayers();
    function addSpawn(pos: { x: number; z: number }, name: Glyph, details: string,
      css: string, pane="vectorMarkersPane", secondary?: Glyph) {
      const opts = {pane, className:css, title: "", icon:L.divIcon({className:"tactical-marker "+css,html:glyph(name,"",secondary),iconSize:L.point(22,22),iconAnchor:L.point(11,11)})};
      const cm=L.marker(projectPos(pos),opts).bindTooltip(details,{className:"tactical-tooltip"}).bindPopup(details).addTo(group!);
      // Leaflet otherwise leaves a fading tooltip over the popup for 200 ms.
      const hideTip = () => {
        const element = cm.getTooltip()?.getElement();
        if (element) element.hidden = true;
        cm.closeTooltip();
      };
      cm.on("popupopen", ()=>{hideTip();mapRef.current?.getContainer().classList.add("threat-popup-open")});
      cm.on("popupclose", ()=>mapRef.current?.getContainer().classList.remove("threat-popup-open"));
      cm.on("tooltipopen", () => {
        if (cm.isPopupOpen()) return hideTip();
        const element = cm.getTooltip()?.getElement();
        if (element) element.hidden = false;
      });

    }

    // Coordinates for boss habitats never come from raw PMC/Scav spawns.
    if (showSnipers) for (const [key,label,x,z] of sniperSites(mapData.normalizedName)) {
      addSpawn({x,z}, "sniper", spawnDetails("Снайпер Диких", label, []), "sniper-post sniper-" + key, "habitatsPane");
    }
    if (layers.spawnsBossSniper || showCult || showSnipers) for (const site of spawnBosses.markers) {
      const visible = site.bosses.filter(b => { const cat=habitatCategory(b); return cat==="cultist" ? showCult : cat==="sniper" ? showSnipers : layers.spawnsBossSniper; });
      if (!visible.length) continue;
      const cult = visible.some(b=>habitatCategory(b)==="cultist");
      const guard = visible.some(b=>habitatCategory(b)==="sniper");
      const boss = visible.some(b=>habitatCategory(b)==="boss");

      const type = guard ? "Военные · пулемётчики" : boss ? (cult ? "Боссы и сектанты" : "Зона босса") : "Сектанты";
      const note = cult ? "<br/>Сектанты: только ночью, 22:00–07:00." : guard ? "<br/>Осторожно: охрана у ворот сразу открывает огонь из крупнокалиберного пулемёта." : "";
      const level = mapData.normalizedName === "reserve" && (site.id === "depots" || site.id === "command")
        ? "habitat-reserve-bunker " : mapData.normalizedName === "interchange" && site.id === "basement"
          ? "habitat-interchange-garage " : "";
      addSpawn(site, boss ? "boss" : cult ? "cult" : "sniper", spawnDetails(type, site.label, visible) + note,
        level + "boss-habitat boss-habitat-" + site.id, "habitatsPane", boss && cult ? "cult" : undefined);
    }

  }, [mapData, projectPos, getCurrentVisualScale,
    layers.spawnsBossSniper, showCult, showSnipers, layers.locks, spawnBosses]);

  useEffect(() => {
    const group = pinsGroupRef.current;
    if (!group) return;
    group.clearLayers();

    // 5. User notes/markers
    if (layers.userMarkers) {
      for (const um of userMarkers) {
        if (um.mapKey !== mapData.normalizedName) continue;
        const otherFloor =
          um.floorName && um.floorName !== activeFloor ? "opacity:0.45;" : "";
        const icon = L.divIcon({
          className: "",
          iconSize: [22, 22],
          iconAnchor: [11, 11],
          html: `<div class="user-pin-badge" style="border-color:${escapeHtml(
            um.color
          )};${otherFloor}">★</div>`,
        });
        const m = L.marker(projectPos(um), { icon, pane: "questsPane" });
        m.bindTooltip(
          `<b>${escapeHtml(um.title)}</b>${um.note ? `<br/>${escapeHtml(um.note)}` : ""}`,
          { className: "tactical-tooltip" }
        );
        const popEl = document.createElement("div");
        popEl.innerHTML = `<div style="font-weight:600;margin-bottom:4px">${escapeHtml(
          um.title
        )}</div><div style="font-size:12px;margin-bottom:8px;color:#a5a298">${escapeHtml(
          um.note || "Без описания"
        )}</div>`;
        const delBtn = document.createElement("button");
        delBtn.className = "btn btn-sm btn-danger";
        delBtn.textContent = "Удалить метку";
        delBtn.onclick = () => deleteUserMarker.current(um.id);
        popEl.appendChild(delBtn);
        m.bindPopup(popEl);
        m.addTo(group);
      }
    }

    const pins: {m:L.Marker;floor:string|null;selected:boolean;name:string}[]=[];
    // 6. Compact Quest Pins (ONLY pins, NO polygons!)
    if (layers.quests) {
      const completedObj = new Set(progress.completedObjectiveIds);
      const mapTasks = tasks.filter((t) => {
        if (!taskBelongsToMap(t, mapData.normalizedName)) return false;
        const st = statuses.get(t.id);
        return showAllMapQuests ? st !== "completed" : st === "active";
      });

      let pinIndex = 0;
      for (const task of mapTasks) {
        const st = statuses.get(task.id) ?? "available";
        for (const obj of task.objectives) {
          if (completedObj.has(obj.id)) continue;
          if (!objectiveBelongsToMap(obj, task, mapData.normalizedName)) continue;

          const ov = pinOverrides[`${task.id}:${obj.id}`];
          let pos: Vec3 | null = null;
          let pinFloor: string | null = null;
          if (ov && ov.mapKey === mapData.normalizedName) {
            pos = { x: ov.x, y: ov.y, z: ov.z };
            pinFloor = ov.floorName ?? null;
          } else {
            const pt = computeObjectivePoint(obj, mapData.normalizedName);
            if (pt) {
              pos = pt.pos;
              pinFloor = pt.floorName;
            }
          }
          if (!pos) continue;

          pinIndex += 1;
          const isOtherFloor =
            (pinFloor ?? null) !== (activeFloor ?? null);
          const fBadge = floorShortBadge(pinFloor);
          const cls = [
            "quest-pin-badge",
            isOtherFloor ? "other-floor" : "",
            st !== "active" ? "all-mode" : "",
          ]
            .filter(Boolean)
            .join(" ");

          const icon = L.divIcon({
            className: "",
            iconSize: [24, 24],
            iconAnchor: [12, 12],
            html: `<div class="${cls}">${glyph("quest",String(pinIndex).padStart(2,"0"))}${
              fBadge
                ? `<span class="quest-pin-floor-tag">${escapeHtml(fBadge)}</span>`
                : ""
            }</div>`,
          });

          const keys = extractObjectiveKeys(obj);
          const keysStr =
            keys.length > 0
              ? `<br/>Ключ: <span style="color:#f0c975">${escapeHtml(keys.join(", "))}</span>`
              : "";
          const markerStr = obj.markerItem
            ? `<br/>Предмет: ${escapeHtml(obj.markerItem.name)}`
            : "";
          const hint = hintForPin(hints, task.id, obj.id);
          const hintChip = hint ? hintChipHtml(hint) : "";

          const qm = L.marker(projectPos(pos), { icon, pane: "questsPane" });
          const details = `<b>${escapeHtml(task.name)}</b> (${escapeHtml(task.trader.name)})<br/>${escapeHtml(
            obj.description
          )}<br/><span style="color:#a5a298">Этаж: ${escapeHtml(
            translateFloorNameRu(pinFloor)
          )}</span>${keysStr}${markerStr}${hintChip}`;
          const position = pos;
          qm.bindTooltip(() => {
            const player = latestPlayer.current;
            return player ? `${details}<br/>Дистанция: <b>${Math.round(distanceMeters(player, position))} м</b>` : details;
          }, { className: "tactical-tooltip" });

          const pop = document.createElement("div");
          pop.innerHTML = `<div style="font-weight:600">${escapeHtml(
            task.name
          )}</div><div style="font-size:12px;margin:4px 0 8px;color:#e6e1d5">${escapeHtml(
            obj.description
          )}</div>${hint ? hintDetailsHtml(hint) : ""}`;
          for (const sourceBtn of pop.querySelectorAll<HTMLButtonElement>("button.quest-hint-src")) {
            sourceBtn.addEventListener("click", (event) => {
              event.preventDefault();
              event.stopPropagation();
              const url = safeExternalUrl(sourceBtn.dataset.url);
              if (url) void openExternalUrl(url).catch(() => undefined);
            });
          }
          const doneBtn = document.createElement("button");
          doneBtn.className = "btn btn-sm btn-primary";
          doneBtn.textContent = "Отметить подзадачу выполненной";
          doneBtn.onclick = () => {
            toggleObjective.current(obj.id);
            qm.closePopup();
          };
          pop.appendChild(doneBtn);
          qm.bindPopup(pop);
          pins.push({m:qm,floor:pinFloor,selected:obj.id===raidRoute?.nextStop?.objectiveId || !!(focusTarget && pos.x===focusTarget.pos.x && pos.z===focusTarget.pos.z && (pinFloor??null)===(focusTarget.floorName??null)),name:task.name+" · "+obj.description});
        }
      }
    }
    const map=mapRef.current;if(!map||!pins.length)return;
    const questGroup=L.layerGroup().addTo(group);
    const draw=()=>{questGroup.clearLayers();const z=map.getZoom();const packs=clusterQuestPins(pins,p=>map.project(p.m.getLatLng(),z));
      for(const pack of packs){if(pack.length===1){pack[0].m.addTo(questGroup);continue;}
        const label="Квестовые цели: "+pack.length;const m=L.marker(pack[0].m.getLatLng(),{pane:"questsPane",title:label,alt:label,icon:L.divIcon({className:"",iconSize:[24,24],iconAnchor:[12,12],html:'<div class="quest-pin-badge quest-cluster">'+glyph("quest","×"+pack.length)+'</div>'})});
        m.bindPopup(()=>{const box=document.createElement("div");box.className="quest-cluster-list";for(const p of pack){const b=document.createElement("button");b.type="button";b.className="btn btn-sm";b.textContent=p.name+" · "+translateFloorNameRu(p.floor);b.onclick=()=>{const original=p.m.getPopup();if(original)original.setLatLng(p.m.getLatLng()).openOn(map)};box.appendChild(b)}return box}).addTo(questGroup);
      }};draw();map.on("zoomend",draw);return()=>{map.off("zoomend",draw);questGroup.clearLayers();group.removeLayer(questGroup)};
  }, [
    raidRoute?.nextStop?.objectiveId,focusTarget,
    mapData,
    tasks,
    statuses,
    progress.completedObjectiveIds,
    pinOverrides,
    userMarkers,
    layers.userMarkers,
    layers.quests,
    showAllMapQuests,
    activeFloor,
    hints,
    projectPos,
  ]);

  // Keep the route and trail alive for as long as they have geometry to display.
  useEffect(() => {
    const group = playerGroupRef.current;
    if (!group) return;
    if (!layers.showRoute || !raidRoute || raidRoute.polylinePoints.length < 2) {
      if (routeRef.current) group.removeLayer(routeRef.current);
      routeRef.current = null;
      return;
    }
    const points = raidRoute.polylinePoints.map(projectPos);
    if (routeRef.current) {
      routeRef.current.setLatLngs(points);
    } else {
      const sc = getCurrentVisualScale();
      routeRef.current = L.polyline(points, {
        pane: "routePane", interactive: false,
        color: "#e0b44b",
        weight: sc.routeWeight,
        opacity: 0.88,
        dashArray: sc.routeDashArray,
      }).addTo(group);
    }
  }, [layers.showRoute, raidRoute, projectPos, getCurrentVisualScale]);

  useEffect(() => {
    const group = playerGroupRef.current;
    if (!group) return;
    if (!layers.playerTrail || playerTrail.length < 2) {
      if (trailRef.current) group.removeLayer(trailRef.current);
      trailRef.current = null;
      return;
    }
    const points = playerTrail.map(projectPos);
    if (trailRef.current) {
      trailRef.current.setLatLngs(points);
    } else {
      const sc = getCurrentVisualScale();
      trailRef.current = L.polyline(points, {
        pane: "routePane", interactive: false,
        color: "#5aa869",
        weight: sc.trailWeight,
        opacity: 0.82,
        dashArray: sc.trailDashArray,
      }).addTo(group);
    }
  }, [layers.playerTrail, playerTrail, projectPos, getCurrentVisualScale]);

  const rotation = activeCustomMap?.rotationDeg ?? mapConfig?.coordinateRotation ?? 0;
  useEffect(() => {
    const group = playerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    if (!playerPos) {
      if (playerMarkerRef.current) group.removeLayer(playerMarkerRef.current);
      playerMarkerRef.current = null;
      return;
    }
    const ll = projectPos(playerPos);
    const { qx, qy, qz, qw } = playerPos;
    const yaw = computeScreenYawDeg(qx, qy, qz, qw, rotation);
    if (playerMarkerRef.current) {
      playerMarkerRef.current.setLatLng(ll);
    } else {
      const icon = L.divIcon({
        className: "",
        iconSize: [64, 64],
        iconAnchor: [32, 32],
        html: `
          <div class="player-fov-wrap">
            <svg width="64" height="64" viewBox="0 0 64 64">
              <defs>
                <linearGradient id="fovGradPlayer" x1="0" y1="1" x2="0" y2="0">
                  <stop offset="0%" stop-color="#8ee09e" stop-opacity="0.72"/>
                  <stop offset="100%" stop-color="#5aa869" stop-opacity="0.08"/>
                </linearGradient>
              </defs>
              <path d="M32 32 L13 4 A32 32 0 0 1 51 4 Z" fill="url(#fovGradPlayer)" stroke="#8ee09e" stroke-opacity="0.45" stroke-width="1"/>
              <circle cx="32" cy="32" r="11" fill="#18282C" stroke="#F2F8F5"/><svg x="21" y="21" width="22" height="22" viewBox="0 0 24 24" color="#F2F8F5"><use href="#icon-player"/></svg>
            </svg>
          </div>
        `,
      });
      playerMarkerRef.current = L.marker(ll, { icon, pane: "playerPane", zIndexOffset: 1500 })
        .bindTooltip(() => {
          const pos = latestPlayer.current;
          return pos ? `<b>Вы</b><br/>X: ${pos.x.toFixed(1)}, Y: ${pos.y.toFixed(1)}, Z: ${pos.z.toFixed(1)}` : "";
        }, { className: "tactical-tooltip" })
        .addTo(group);
    }
    const cone = playerMarkerRef.current.getElement()?.querySelector("svg");
    if (cone) cone.style.transform = `rotate(${yaw.toFixed(1)}deg)`;
    if (autoCenter) map.panTo(ll, { animate: true });
  }, [playerPos, projectPos, rotation, autoCenter]);

  // Render ruler measurements
  useEffect(() => {
    const group = rulerGroupRef.current;
    if (!group) return;
    group.clearLayers();
    rulerVectorsRef.current = { line: null, dots: [] };
    if (rulerPoints.length === 0) return;

    const sc = getCurrentVisualScale();
    const latlngs = rulerPoints.map((p) => projectPos(p));
    if (latlngs.length >= 2) {
      const line = L.polyline(latlngs, {
        pane: "vectorMarkersPane",
        color: "#d9a441",
        weight: sc.rulerWeight,
      }).addTo(group);
      rulerVectorsRef.current.line = line;
    }

    let total = 0;
    rulerPoints.forEach((p, idx) => {
      if (idx > 0) {
        total += distanceMeters(rulerPoints[idx - 1], p);
      }
      const dot = L.circleMarker(projectPos(p), {
        pane: "vectorMarkersPane",
        radius: sc.rulerDotRadius,
        color: "#d9a441",
        fillColor: "#0f1210",
        fillOpacity: 1,
        weight: Math.max(1.2, sc.rulerWeight * 0.75),
      })
        .bindTooltip(idx === 0 ? "Старт (0 м)" : `${Math.round(total)} м`, {
          permanent: true,
          className: "tactical-tooltip",
          direction: "top",
        })
        .addTo(group);
      rulerVectorsRef.current.dots.push(dot);
    });
  }, [rulerPoints, projectPos, getCurrentVisualScale]);

  // Fly to focused quest/extract point
  useEffect(() => {
    if (!focusTarget || !mapRef.current) return;
    const ll = projectPos(focusTarget.pos);
    mapRef.current.flyTo(ll, Math.max(mapRef.current.getZoom(), 3), {
      duration: 0.45,
    });
  }, [focusTarget]);

  const totalRulerMeters = useMemo(() => {
    let sum = 0;
    for (let i = 1; i < rulerPoints.length; i++) {
      sum += distanceMeters(rulerPoints[i - 1], rulerPoints[i]);
    }
    return Math.round(sum);
  }, [rulerPoints]);

  const floorOptions = useMemo(() => {
    const base = { name: null as string | null, label: "1-й этаж" };
    const extra = (mapConfig?.layers ?? []).map((l) => ({
      name: l.name,
      label: translateFloorNameRu(l.name),
    }));
    return [base, ...extra];
  }, [mapConfig]);

  const isTileBase =
    !activeCustomMap &&
    Boolean(
      (useTileMode || !mapConfig?.svgPath) &&
        (mapConfig?.tilePath || mapConfig?.layers?.some((l) => l.tilePath))
    );

  const fitMapButton = (
    <button className="fit-all-map" type="button" title="Вписать карту, не меняя этаж и слои" onClick={()=>{if(mapRef.current&&activeBoundsRef.current)mapRef.current.fitBounds(activeBoundsRef.current,{animate:false})}}>Вся карта</button>
  );
  const activeMiniCard = liveMiniRect ?? mapMiniRect;
  const exfilBadge = activeExfils?.mapKey === mapData.normalizedName &&
    activeExfils.extractIds.length + activeExfils.transitIds.length > 0 && (
      <ExfilBadge payload={activeExfils} onClear={onClearActiveExfils} />
    );
  const questToggle = raidSide === "scav" && (
    <button type="button" className={`btn btn-sm scav-quests${layers.quests ? " btn-active" : ""}`}
      aria-pressed={layers.quests} onClick={() => onChangeLayers({ ...layers, quests: !layers.quests })}>
      Показать квесты ЧВК
    </button>
  );
  const isFullscreenOverlayCard = Boolean(mapMode && activeMiniCard);
  const stageStyle: React.CSSProperties = {
    "--map-overlay-opacity": mapMode ? String(mapOpacity) : "1",
    ...(isFullscreenOverlayCard
      ? mapHoldPhase === "idle" && activeMiniCard
        ? {
            position: "absolute",
            left: `${activeMiniCard.left}px`,
            top: `${activeMiniCard.top}px`,
            width: `${activeMiniCard.width}px`,
            height: `${activeMiniCard.height}px`,
          }
        : {
            position: "absolute",
            left: "0px",
            top: "0px",
            width: "100%",
            height: "100%",
          }
      : {}),
  } as React.CSSProperties;

  return (
    <div
      ref={viewportRef}
      className={`map-hold-viewport${isFullscreenOverlayCard ? " is-fullscreen-overlay" : ""}`}
    >
      <span className="map-sprite-definitions" aria-hidden="true" dangerouslySetInnerHTML={{__html:sprite}}/>

    <div
      ref={stageRef}
      onContextMenu={(e) => {
        if (mapMode) e.preventDefault();
      }}
      data-habitat-floor={activeFloor ?? "base"}
      className={`map-stage${mapMode ? " is-map-mode" : ""}${
        isFullscreenOverlayCard && mapHoldPhase === "idle" ? " is-mini-card" : ""
      }${
        isTileBase ? " is-tile-mode" : ""
      }${mapMode && mapFadeMarkers ? " fade-markers" : ""}`}
      style={stageStyle}
    >
      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: "100%",
          cursor:
            pickingPinFor || toolMode !== "none" ? "crosshair" : "grab",
        }}
      />

      {layers.stashes && stashError && <div className="stash-status" role="status">{stashError}</div>}
      {!mapMode && fitMapButton}
      {/* Top-left floating tactical toolbar + floors */}
      {!mapMode && (
        <div className="map-overlay-top-left">
        <div className="map-toolbar">
          <button
            type="button"
            className={`btn btn-sm${layersOpen ? " btn-active" : ""}`}
            onClick={() => setLayersOpen((v) => !v)}
          >
            <Layers size={13} />
            Слои
          </button>
          {questToggle}

          <button
            type="button"
            className={`btn btn-sm${toolMode === "ruler" ? " btn-active" : ""}`}
            onClick={() => {
              setToolMode((m) => (m === "ruler" ? "none" : "ruler"));
              setRulerPoints([]);
            }}
            title="Линейка дистанций в метрах"
          >
            <Ruler size={13} />
            {toolMode === "ruler" ? `Линейка (${totalRulerMeters} м)` : "Линейка"}
          </button>

          <button
            type="button"
            className={`btn btn-sm${toolMode === "addMarker" ? " btn-active" : ""}`}
            onClick={() =>
              setToolMode((m) => (m === "addMarker" ? "none" : "addMarker"))
            }
            title="Поставить свою заметку/метку на карту"
          >
            <MapPinPlus size={13} />
            Метка
          </button>

          {playerPos && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                mapRef.current?.flyTo(
                  projectPos(playerPos),
                  Math.max(mapRef.current.getZoom(), 3)
                )
              }
            >
              <Crosshair size={13} />
              На мне
            </button>
          )}

          {playerTrail.length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={onClearTrail}
              title="Очистить след перемещений"
            >
              <Eraser size={13} />
            </button>
          )}

          {mapConfig?.svgPath && mapConfig?.tilePath && !activeCustomMap && (
            <button
              type="button"
              className={`btn btn-sm${useTileMode ? " btn-active" : ""}`}
              onClick={() => onChangePreferTileMode(!useTileMode)}
            >
              {useTileMode ? "Спутник" : "Вектор"}
            </button>
          )}

          {mapCustomOptions.length > 0 && (
            <select
              className="input"
              style={{ padding: "2px 6px", fontSize: 12 }}
              value={selectedCustomMapId ?? ""}
              onChange={(e) =>
                setSelectedCustomMapId(e.target.value || null)
              }
            >
              <option value="">Стандартная карта</option>
              {mapCustomOptions.map((cm) => (
                <option key={cm.id} value={cm.id}>
                  Своя: {cm.title}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setCalTitle(`Моя карта: ${mapData.name}`);
              setCalError("");
              setCalImageUrl("");
              setCalImagePath("");
              setCalDims(null);
              setCalStep(0);
              setCalP1Px(null);
              setCalP2Px(null);
              setCalModalOpen(true);
            }}
            title="Загрузить и откалибровать свою картинку карты по 2 точкам"
          >
            <ImagePlus size={13} />
            Своя карта
          </button>
        </div>

        {floorOptions.length > 1 && !activeCustomMap && (
          <div className="map-floors-bar">
            {floorOptions.map((fl) => (
              <button
                key={fl.name ?? "__base"}
                type="button"
                className={`btn btn-sm${
                  (activeFloor ?? null) === fl.name ? " btn-active" : ""
                }`}
                onClick={() => onChangeFloor(fl.name)}
              >
                {fl.label}
              </button>
            ))}
          </div>
        )}

        {exfilBadge}
        </div>
      )}

      {/* Layers dropdown */}
      {!mapMode && layersOpen && (
        <div className="map-layers-popover"><LayerPanel layers={layers} onChange={onChangeLayers} side={raidSide} onSide={onChangeRaidSide} onClose={()=>{setLayersOpen(false);setMapModeMenuOpen(false)}} hasBtr={!!btrStopsFor(mapData).length} hasArchive={mapData.normalizedName==="lighthouse"}/></div>
      )}

      {/* Active mode banners */}
      {pickingPinFor && (
        <div className="map-mode-banner">
          <span>Кликните по карте, чтобы указать точку квеста</span>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            onClick={onCancelPickPin}
          >
            Отмена
          </button>
        </div>
      )}

      {!pickingPinFor && toolMode === "addMarker" && (
        <div className="map-mode-banner">
          <span>Кликните по карте, чтобы поставить свою метку</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setToolMode("none")}
          >
            Готово
          </button>
        </div>
      )}

      {mapLoadError && (
        <div className="map-mode-banner" style={{ borderColor: "#c94d4d" }}>
          <span>{mapLoadError}</span>
          {activeCustomMap && isTauriRuntime() && <button className="btn btn-sm" onClick={async () => {
            try {
              const id = await browseImageFile();
              if (!id) return;
              const img = new Image();
              img.src = await mapImageUrl(id);
              await img.decode();
              if (img.naturalWidth !== activeCustomMap.imageWidth || img.naturalHeight !== activeCustomMap.imageHeight) {
                throw new Error(`Нужна карта ${activeCustomMap.imageWidth} × ${activeCustomMap.imageHeight} пикселей`);
              }
              onSaveCustomMap({ ...activeCustomMap, imagePath: id });
            } catch (err) { setMapLoadError(String(err)); }
          }}>Выбрать файл заново</button>}
        </div>
      )}

      {/* Telemetry & Boss summary HUD */}
      {!mapMode && (
        <div className="map-telemetry-hud">
          {cursorCoords && (
            <span>
              Курсор: {cursorCoords.x.toFixed(0)}, {cursorCoords.z.toFixed(0)}
            </span>
          )}
          {playerPos && (
            <span style={{ color: "#8ee09e" }}>
              Игрок: X={playerPos.x.toFixed(1)} Y={playerPos.y.toFixed(1)} Z=
              {playerPos.z.toFixed(1)}
            </span>
          )}
          {spawnBosses.displayed.length > 0 && (
            <span>
              Боссы:{" "}
              {spawnBosses.displayed
                .map(
                  (b) =>
                    `${b.boss.name} (${Math.round((b.spawnChance ?? 0) * 100)}%)`
                )
                .join(", ")}
            </span>
          )}
        </div>
      )}

      {/* Compact Map Mode corner controls (only in idle mini-map) */}
      {mapMode && mapHoldPhase === "idle" && (
        <div className={`map-mode-corner${mapModeMenuOpen ? " is-open" : ""}`}>
          <button type="button" aria-label="Управление Map Mode" aria-expanded={mapModeMenuOpen} onClick={()=>setMapModeMenuOpen(v=>!v)}
            className="map-mode-trigger"
            title="Управление Map Mode (наведите курсор)"
          >
            <SlidersHorizontal size={17} />
          </button>
          <div className="map-mode-pill">
            <button
              type="button"
              className="btn btn-sm"
              onMouseDown={isFullscreenOverlayCard ? undefined : onStartWindowDrag}
              onPointerDown={
                isFullscreenOverlayCard
                  ? (e) => beginMiniCardPointer("move", e)
                  : undefined
              }
              title="Перетащить мини-карту"
            >
              <Move size={13} />
            </button>
            <label className="map-mode-opacity" title="Прозрачность карты">
              <span>{Math.round(mapOpacity * 100)}%</span>
              <input
                type="range"
                {...deferredOpacity.handlers}
                min={15}
                max={100}
                step={5}
                value={Math.round(mapOpacity * 100)}
                onChange={(e) => {
                  const opacity = Number(e.target.value) / 100;
                  onChangeMapOpacity(opacity, true);
                  deferredOpacity.schedule(() => onChangeMapOpacity(opacity));
                }}
              />
            </label>
            <button
              type="button"
              className={`btn btn-sm${mapModeMenuOpen ? " btn-active" : ""}`}
              onClick={() => setMapModeMenuOpen((v) => !v)}
              title="Слои и настройки Map Mode"
            >
              <Layers size={13} />
            </button>
            <button
              type="button"
              className={`btn btn-sm${clickThrough ? " btn-active" : ""}`}
              onClick={onToggleClickThrough}
              title={`Клик-сквозь (${clickThroughHotkey})`}
            >
              {clickThrough ? <Lock size={13} /> : <Unlock size={13} />}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onExitMapMode}
              title="Выйти из Map Mode"
            >
              <X size={13} />
            </button>
          </div>
          {mapModeMenuOpen && (
            <div
              className="map-mode-layers-popover"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="section-label" style={{ marginTop: 0 }}>
                Слои и прозрачность
              </div>
              <label
                className="layer-check"
                title="Если выключено — пунктир маршрута, игрок и квесты остаются 100% чёткими"
              >
                <span className="layer-check-label">
                  Приглушать метки и маршрут
                </span>
                <input
                  type="checkbox"
                  checked={mapFadeMarkers}
                  onChange={(e) => onChangeMapFadeMarkers(e.target.checked)}
                />
              </label>
              <div
                style={{
                  height: 1,
                  background: "var(--border-subtle)",
                  margin: "4px 0",
                }}
              />
              <LayerPanel layers={layers} onChange={onChangeLayers} side={raidSide} onSide={onChangeRaidSide} onClose={()=>{setLayersOpen(false);setMapModeMenuOpen(false)}} hasBtr={!!btrStopsFor(mapData).length} hasArchive={mapData.normalizedName==="lighthouse"}/>
            </div>
          )}
        </div>
      )}

      {mapMode && mapHoldPhase === "interactive" && (
        <div className="map-hold-viewing-bar" data-testid="map-hold-interactive-bar">
          <span className="map-hold-viewing-status">
            Управление картой · Отпустите {mapHoldKeyLabel} — свернуть
          </span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="map-hold-pin-btn"
            onClick={() => onPinMapHold?.()}
          >
            Закрепить
          </button>
        </div>
      )}

      {mapMode && mapHoldPhase === "pinned" && (
        <div className="map-hold-pinned-bar" data-testid="map-hold-pinned-bar">
          <span className="map-hold-pinned-status">
            Карта закреплена · Esc / {mapHoldKeyLabel}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="map-hold-collapse-btn"
            onClick={() => onExitMapHold?.()}
          >
            Свернуть
          </button>
        </div>
      )}

      {mapMode && (
        <div className="map-mode-footer">
          <div className="map-mode-footer-tools">
            {(mapHoldPhase === "interactive" || mapHoldPhase === "pinned") &&
              floorOptions.length > 1 &&
              !activeCustomMap && (
              <div className="map-floors-bar map-hold-floors-pinned">
                {floorOptions.map((fl) => (
                  <button
                    key={fl.name ?? "__base"}
                    type="button"
                    className={`btn btn-sm${(activeFloor ?? null) === fl.name ? " btn-active" : ""}`}
                    onClick={() => onChangeFloor(fl.name)}
                  >
                    {fl.label}
                  </button>
                ))}
              </div>
            )}

            {mapHoldPhase === "viewing" && (
              <div className="map-hold-viewing-hint" data-testid="map-hold-viewing-hint">
                Просмотр карты ·{" "}
                {mapPinButton !== "none" ? (
                  <>
                    <b>{formatMapPinButtonLabel(mapPinButton)}</b> — управление ·{" "}
                  </>
                ) : (
                  <>
                    Отпустите <b>{mapHoldKeyLabel}</b> — свернуть ·{" "}
                  </>
                )}
                F11 — скриншот
              </div>
            )}

            {mapHoldPhase === "interactive" && (
              <div className="map-hold-viewing-hint">
                Колесо — зум · ЛКМ — карта · Esc — свернуть
              </div>
            )}

            {clickThrough && mapHoldPhase === "idle" && (
              <div className="map-mode-lock-hint">
                Клик-сквозь активен · Разблокировать: <b>{clickThroughHotkey}</b>
              </div>
            )}
            {(mapHoldPhase === "interactive" || mapHoldPhase === "pinned" ||
              (mapHoldPhase === "idle" && !clickThrough)) && questToggle}
          </div>
          <div className="map-mode-footer-row">
            <div className="pilot-mode-hud">
              <div className="pilot-hud-strip" aria-label="Сводка рейда">
                <b>{mapData.name}</b>
                <span>{translateFloorNameRu(activeFloor)}</span>
                {exfilBadge || <small>O+O: нет данных</small>}
              </div>
              {raidRoute && (raidRoute.nextStop || raidRoute.extract) && <div className="map-mode-nav-bar" aria-label="Следующая цель и выход">
              {raidRoute.nextStop && (
                <span>
                  → №{raidRoute.nextStop.order} {raidRoute.nextStop.taskName}
                  {raidRoute.nextStopDistMeters !== null
                    ? ` · ${raidRoute.nextStopDistMeters} м`
                    : ""}
                </span>
              )}
              {raidRoute.nextStop && raidRoute.extract && <span> | </span>}
              {raidRoute.extract && (
                <span>
                  Выход: {raidRoute.extract.name}
                  {raidRoute.extractDistMeters !== null
                    ? ` · ${raidRoute.extractDistMeters} м`
                    : ""}
                  {raidRoute.extract.needsSwitch ? " ⚡" : ""}
                </span>
              )}
              </div>}
            </div>
            {fitMapButton}
          </div>
        </div>
      )}

      {/* Add User Marker Modal */}
      {pendingMarkerPos && (
        <div
          className="modal-backdrop"
          onClick={() => setPendingMarkerPos(null)}
        >
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <b>Новая личная метка ({mapData.name})</b>
            </div>
            <div className="modal-body">
              <div className="field-row">
                <span className="field-label">Название</span>
                <input
                  className="input"
                  autoFocus
                  placeholder="Например: Сейф / Снайпер / Ориентир"
                  value={markerTitle}
                  onChange={(e) => setMarkerTitle(e.target.value)}
                />
              </div>
              <div className="field-row">
                <span className="field-label">Заметка</span>
                <textarea
                  className="input"
                  rows={3}
                  placeholder="Необязательное описание..."
                  value={markerNote}
                  onChange={(e) => setMarkerNote(e.target.value)}
                />
              </div>
              <div className="field-row-inline">
                <span className="field-label">Цвет метки</span>
                <input
                  type="color"
                  value={markerColor}
                  onChange={(e) => setMarkerColor(e.target.value)}
                />
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    onAddUserMarker({
                      id: `um-${Date.now()}`,
                      mapKey: mapData.normalizedName,
                      floorName: activeFloor,
                      title: markerTitle.trim() || "Метка",
                      note: markerNote.trim(),
                      color: markerColor,
                      x: pendingMarkerPos.x,
                      y: pendingMarkerPos.y,
                      z: pendingMarkerPos.z,
                      createdAt: new Date().toISOString(),
                    });
                    setPendingMarkerPos(null);
                    setToolMode("none");
                  }}
                >
                  Сохранить метку
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setPendingMarkerPos(null)}
                >
                  Отмена
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Two-Point Custom Map Calibration Modal */}
      {calModalOpen && (
        <div className="modal-backdrop" onClick={() => setCalModalOpen(false)}>
          <div
            className="modal-box"
            style={{ width: "min(720px, 95vw)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <b>Калибровка своей картинки карты — {mapData.name}</b>
            </div>
            <div className="modal-body" style={{ gap: 10 }}>
              <div className="field-row">
                <span className="field-label">Название варианта карты</span>
                <input
                  className="input"
                  value={calTitle}
                  onChange={(e) => setCalTitle(e.target.value)}
                />
              </div>

              <div className="input-group">
                {isTauriRuntime() ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={async () => {
                      try {
                        const id = await browseImageFile();
                        if (!id) return;
                        const url = await mapImageUrl(id);
                        setCalDims(null);
                        setCalP1Px(null);
                        setCalP2Px(null);
                        setCalError("");
                        setCalImagePath(id);
                        setCalImageUrl(url);
                        setCalStep(1);
                      } catch (err) { setCalError(String(err)); }
                    }}
                  >
                    Выбрать файл карты...
                  </button>
                ) : (
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      if (f.size > 32 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(f.type)) {
                        setCalError("Выберите PNG, JPEG или WebP до 32 МиБ");
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () => {
                        const res = String(reader.result);
                        setCalDims(null);
                        setCalP1Px(null);
                        setCalP2Px(null);
                        setCalError("");
                        setCalImagePath(res);
                        setCalImageUrl(res);
                        setCalStep(1);
                      };
                      reader.readAsDataURL(f);
                    }}
                  />
                )}
              </div>

              {calError && <span role="alert">{calError}</span>}
              {calImageUrl && (
                <>
                  <div style={{ fontSize: 12, color: "var(--accent-amber)" }}>
                    {calStep === 1 &&
                      "Шаг 1 из 2: Кликните на картинке первую известную точку (например, выход) и введите её игровые (X, Z)"}
                    {calStep === 2 &&
                      "Шаг 2 из 2: Кликните на картинке вторую точку по диагонали и введите её игровые (X, Z)"}
                    {calStep === 0 && "Обе точки выбраны — проверьте координаты и сохраните"}
                  </div>

                  <div
                    style={{
                      position: "relative",
                      maxHeight: "36vh",
                      overflow: "auto",
                      border: "1px solid var(--border-strong)",
                    }}
                  >
                    <img
                      ref={calPreviewImgRef}
                      src={calImageUrl}
                      onError={() => setCalError("Не удалось открыть изображение")}
                      alt="Предпросмотр калибруемой карты"
                      style={{
                        display: "block",
                        maxWidth: "100%",
                        cursor: "crosshair",
                      }}
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        if (img.naturalWidth > 8192 || img.naturalHeight > 8192 || img.naturalWidth * img.naturalHeight > 32 * 1024 * 1024) {
                          setCalError("Карта слишком большая");
                          setCalImageUrl("");
                          return;
                        }
                        setCalDims({
                          w: img.naturalWidth,
                          h: img.naturalHeight,
                        });
                      }}
                      onClick={(e) => {
                        const img = e.currentTarget;
                        const rect = img.getBoundingClientRect();
                        const px =
                          ((e.clientX - rect.left) / rect.width) *
                          img.naturalWidth;
                        const py =
                          ((e.clientY - rect.top) / rect.height) *
                          img.naturalHeight;
                        if (calStep === 1) {
                          setCalP1Px({ x: px, y: py });
                          setCalStep(2);
                        } else if (calStep === 2) {
                          setCalP2Px({ x: px, y: py });
                          setCalStep(0);
                        }
                      }}
                    />
                  </div>

                  <div className="settings-grid" style={{ gap: 8 }}>
                    <div className="panel-card" style={{ padding: 8 }}>
                      <div className="field-label">
                        Точка 1 (px:{" "}
                        {calP1Px
                          ? `${Math.round(calP1Px.x)}, ${Math.round(calP1Px.y)}`
                          : "не выбрана"}
                        )
                      </div>
                      <div className="input-group">
                        <input
                          className="input"
                          placeholder="X"
                          value={calP1Game.x}
                          onChange={(e) =>
                            setCalP1Game({ ...calP1Game, x: e.target.value })
                          }
                        />
                        <input
                          className="input"
                          placeholder="Z"
                          value={calP1Game.z}
                          onChange={(e) =>
                            setCalP1Game({ ...calP1Game, z: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    <div className="panel-card" style={{ padding: 8 }}>
                      <div className="field-label">
                        Точка 2 (px:{" "}
                        {calP2Px
                          ? `${Math.round(calP2Px.x)}, ${Math.round(calP2Px.y)}`
                          : "не выбрана"}
                        )
                      </div>
                      <div className="input-group">
                        <input
                          className="input"
                          placeholder="X"
                          value={calP2Game.x}
                          onChange={(e) =>
                            setCalP2Game({ ...calP2Game, x: e.target.value })
                          }
                        />
                        <input
                          className="input"
                          placeholder="Z"
                          value={calP2Game.z}
                          onChange={(e) =>
                            setCalP2Game({ ...calP2Game, z: e.target.value })
                          }
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}

              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!calDims || !calP1Px || !calP2Px}
                  onClick={() => {
                    if (!calDims || !calP1Px || !calP2Px) return;
                    const cal = calibrateCustomMapTwoPoints(
                      `cm-${Date.now()}`,
                      mapData.normalizedName,
                      calTitle.trim() || mapData.name,
                      calImagePath,
                      calDims.w,
                      calDims.h,
                      mapConfig?.coordinateRotation ?? 180,
                      { x: Number(calP1Game.x), z: Number(calP1Game.z) },
                      calP1Px,
                      { x: Number(calP2Game.x), z: Number(calP2Game.z) },
                      calP2Px
                    );
                    if (cal) {
                      onSaveCustomMap(cal);
                      setSelectedCustomMapId(cal.id);
                      setCalModalOpen(false);
                    }
                  }}
                >
                  Сохранить калибровку
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setCalModalOpen(false)}
                >
                  <Trash2 size={13} />
                  Закрыть
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {isFullscreenOverlayCard &&
        !clickThrough &&
        mapHoldPhase === "idle" &&
        (["n", "s", "e", "w", "nw", "ne", "sw", "se"] as const).map((dir) => (
          <div
            key={dir}
            className={`resize-handle card-resize-handle resize-${dir}`}
            onPointerDown={(e) => beginMiniCardPointer(dir, e)}
          />
        ))}
    </div>
    </div>
  );
});
