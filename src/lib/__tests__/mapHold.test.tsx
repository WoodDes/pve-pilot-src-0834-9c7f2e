import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("leaflet", () => ({
  default: {},
}));

import { MapCanvas } from "../../components/MapCanvas";
import { observeMapResize } from "../mapScale";
import { SettingsView } from "../../components/SettingsView";
import type {
  AppSettings,
  CatalogMap,
  MapHoldOriginRect,
  MapHoldStatePayload,
  QuestProgress,
} from "../../types/models";
import { EventLog } from "../liveSession";
import {
  clampMapHoldDelay,
  computeContinuousMapTransform,
  DEFAULT_MAP_HOLD_DELAY_MS,
  DEFAULT_MAP_HOLD_SCAN,
  formatMapHoldKeyLabel,
  formatMapPinButtonLabel,
  isReservedMapHoldScan,
  keyboardCodeToScanCode,
  MAX_MAP_HOLD_DELAY_MS,
  MIN_MAP_HOLD_DELAY_MS,
  normalizeMapPinButton,
  sanitizeMapHoldScan,
} from "../mapHold";
import { ProgressQueue } from "../progressQueue";
import {
  DEFAULT_MAP_LAYERS,
  emitBrowserMapHoldPrepare,
  emitBrowserMapHoldState,
  emitBrowserMapMiniRect,
  exitMapHold,
  pinMapHold,
  setMapMiniDragging,
  subscribePilotEvents,
  updateMapMiniBounds,
  withSettingsDefaults,
} from "../tauriBridge";

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeSettings(patch: Partial<AppSettings> = {}): AppSettings {
  return withSettingsDefaults({ ...patch });
}

const TEST_MAP: CatalogMap = {
  id: "customs",
  normalizedName: "customs",
  name: "Таможня",
  locks: [],
  spawns: [],
  bosses: [],
  extracts: [{ id: "ex-1", name: "Блокпост ВС РФ", faction: "pmc" }],
  transits: [],
};

const EMPTY_PROGRESS: QuestProgress = {
  playerLevel: 10,
  activeQuestIds: [],
  completedQuestIds: [],
  completedObjectiveIds: [],
  lockedOverrideIds: [],
  lastPveProfileId: null,
};

describe("mapHold pure rules & Rust parity", () => {
  it("exposes v0.7.6 defaults and rejects reserved scancodes including F11 and extended keys", () => {
    expect(DEFAULT_MAP_HOLD_SCAN).toBe(0x23);
    expect(DEFAULT_MAP_HOLD_DELAY_MS).toBe(800);
    expect(MIN_MAP_HOLD_DELAY_MS).toBe(700);
    expect(MAX_MAP_HOLD_DELAY_MS).toBe(1000);

    for (const scan of [0, 0x01, 0x1d, 0x2a, 0x36, 0x38, 0x57, 0xe01d, 0xe038, 0xe05b, 0xe05c]) {
      expect(isReservedMapHoldScan(scan)).toBe(true);
      expect(sanitizeMapHoldScan(scan)).toBe(DEFAULT_MAP_HOLD_SCAN);
    }

    expect(isReservedMapHoldScan(0x23)).toBe(false);
    expect(sanitizeMapHoldScan(0x32)).toBe(0x32);
    expect(clampMapHoldDelay(0)).toBe(800);
    expect(clampMapHoldDelay(200)).toBe(700);
    expect(clampMapHoldDelay(850)).toBe(850);
    expect(clampMapHoldDelay(5000)).toBe(1000);
  });

  it("maps physical KeyboardEvent codes and formats bilingual RU/EN labels", () => {
    expect(keyboardCodeToScanCode("KeyH")).toBe(0x23);
    expect(keyboardCodeToScanCode("KeyM")).toBe(0x32);
    expect(keyboardCodeToScanCode("CapsLock")).toBe(0x3a);
    expect(keyboardCodeToScanCode("F8")).toBe(0x42);
    expect(keyboardCodeToScanCode("F11")).toBeNull();
    expect(keyboardCodeToScanCode("Escape")).toBeNull();
    expect(keyboardCodeToScanCode("ShiftLeft")).toBeNull();
    expect(keyboardCodeToScanCode("ControlRight")).toBeNull();

    expect(formatMapHoldKeyLabel(0x23)).toBe("H (Р)");
    expect(formatMapHoldKeyLabel(0x32)).toBe("M (Ь)");
    expect(formatMapHoldKeyLabel(0x3a)).toBe("CapsLock");
    expect(formatMapHoldKeyLabel(0x42)).toBe("F8");
    expect(formatMapHoldKeyLabel(0x99)).toBe("0x99");
    expect(normalizeMapPinButton(undefined)).toBe("left");
    expect(normalizeMapPinButton("right")).toBe("right");
    expect(normalizeMapPinButton("left")).toBe("left");
    expect(normalizeMapPinButton("none")).toBe("none");
    expect(normalizeMapPinButton("middle")).toBe("left");
    expect(formatMapPinButtonLabel("none")).toBe("Отключено");
    expect(formatMapPinButtonLabel("right")).toBe("ПКМ");
    expect(formatMapPinButtonLabel("left")).toBe("ЛКМ");
  });

  it("fills and sanitizes mapHold fields in withSettingsDefaults", () => {
    const legacy = withSettingsDefaults({ playerLevel: 24 });
    expect(legacy.mapHoldEnabled).toBe(true);
    expect(legacy.mapHoldKeyScan).toBe(0x23);
    expect(legacy.mapHoldDelayMs).toBe(800);
    expect(legacy.mapPinButton).toBe("left");

    const sanitized = withSettingsDefaults({
      mapHoldEnabled: false,
      mapHoldKeyScan: 0x57,
      mapHoldDelayMs: 300,
      mapPinButton: "none",
    });
    expect(sanitized.mapHoldEnabled).toBe(false);
    expect(sanitized.mapHoldKeyScan).toBe(0x23);
    expect(sanitized.mapHoldDelayMs).toBe(700);
    expect(sanitized.mapPinButton).toBe("none");

    const rightConfigured = withSettingsDefaults({ mapPinButton: "right" });
    expect(rightConfigured.mapPinButton).toBe("right");

    const badPin = withSettingsDefaults({
      mapHoldDelayMs: 5000,
      mapPinButton: "middle" as never,
    });
    expect(badPin.mapHoldDelayMs).toBe(1000);
    expect(badPin.mapPinButton).toBe("left");
  });

  it("computes pixel-matched continuous FLIP transform so Frame 0 aligns mini-map center & zoom", () => {
    const rect: MapHoldOriginRect = {
      left: 1200,
      top: 700,
      width: 700,
      height: 400,
      right: 100,
      bottom: 100,
      targetWidth: 2000,
      targetHeight: 1200,
      dx: 550,
      dy: 300,
    };
    const res = computeContinuousMapTransform(rect, 2000, 1200, {
      miniZoom: 1.5,
      expandedZoom: 2.5,
      miniCenterInFull: { x: 1100, y: 650 },
    });
    expect(res.scale).toBeCloseTo(0.5, 6);
    expect(res.left).toBe(1200);
    expect(res.top).toBe(700);
    expect(res.right).toBe(100);
    expect(res.bottom).toBe(100);
    // Verify CSS transform (origin 50% 50%) places miniCenterInFull (1100, 650) onto card center (1550, 900)
    const screenX = 1000 + (1100 - 1000) * res.scale + res.dx;
    const screenY = 600 + (650 - 600) * res.scale + res.dy;
    expect(screenX).toBeCloseTo(1550, 6);
    expect(screenY).toBeCloseTo(900, 6);

    // Extreme zoom delta clamps safely
    const clampedHigh = computeContinuousMapTransform(rect, 2000, 1200, {
      miniZoom: 6,
      expandedZoom: 1,
      miniCenterInFull: { x: 1000, y: 600 },
    });
    expect(clampedHigh.scale).toBe(3.0);

    // Fallback without viewMatch uses card/stage ratio
    const fallback = computeContinuousMapTransform(rect, 2000, 1200, null);
    expect(fallback.scale).toBeCloseTo(Math.min(700 / 2000, 400 / 1200), 6);
    expect(fallback.dx).toBeCloseTo(550, 6);
    expect(fallback.dy).toBeCloseTo(300, 6);
  });
});

describe("mapHold bridge IPC and browser fallback", () => {
  it("invokes map hold & mini-card IPC commands and receives 5-phase events in Tauri runtime", async () => {
    const listeners = new Map<string, (ev: { payload: unknown }) => void>();
    const invoke = vi.fn(async (cmd: string, args?: { event?: string; handler?: { fn?: (ev: { payload: unknown }) => void } }) => {
      if (cmd === "plugin:event|listen" && args?.event) {
        listeners.set(args.event, args.handler as unknown as (ev: { payload: unknown }) => void);
        return 1;
      }
      if (cmd === "plugin:event|unlisten") return undefined;
      if (cmd === "update_map_mini_bounds") {
        return {
          top: 760,
          right: 20,
          bottom: 20,
          left: 1540,
          width: 360,
          height: 300,
          targetWidth: 1920,
          targetHeight: 1080,
          dx: 760,
          dy: 370,
        };
      }
      return undefined;
    });
    vi.stubGlobal("window", {
      __TAURI_INTERNALS__: {
        invoke,
        transformCallback: (fn: (ev: { payload: unknown }) => void) => fn,
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: vi.fn() },
    });

    const received: MapHoldStatePayload[] = [];
    const prepared: Array<MapHoldOriginRect | null> = [];
    const miniRects: Array<MapHoldOriginRect | null> = [];
    const noop = vi.fn();
    const unsub = await subscribePilotEvents({
      onPlayerPosition: noop,
      onMapChanged: noop,
      onQuestEvent: noop,
      onLogEvent: noop,
      onToggleCompact: noop,
      onToggleMapMode: noop,
      onClickThroughChanged: noop,
      onMapMiniRect: (rect) => miniRects.push(rect),
      onMapHoldPrepare: (rect) => prepared.push(rect),
      onMapHoldState: (payload) => received.push(payload),
    });

    const sampleRect: MapHoldOriginRect = {
      top: 760,
      right: 20,
      bottom: 20,
      left: 1540,
      width: 360,
      height: 300,
      targetWidth: 1920,
      targetHeight: 1080,
      dx: 760,
      dy: 370,
    };
    const miniHandler = listeners.get("ui:map-mini-rect");
    expect(miniHandler).toBeTypeOf("function");
    miniHandler?.({ payload: sampleRect });

    const prepHandler = listeners.get("ui:map-hold-prepare");
    expect(prepHandler).toBeTypeOf("function");
    prepHandler?.({ payload: sampleRect });

    const handler = listeners.get("ui:map-hold-state");
    expect(handler).toBeTypeOf("function");
    handler?.({ payload: { phase: "viewing", scanCode: 0x23, pinButton: "left", originRect: sampleRect } });
    handler?.({ payload: { phase: "interactive", scanCode: 0x23, pinButton: "left", originRect: sampleRect } });
    await pinMapHold();
    handler?.({ payload: { phase: "pinned", scanCode: 0x23, pinButton: "left", originRect: sampleRect } });
    handler?.({ payload: { phase: "collapsing", scanCode: 0x23, pinButton: "left", originRect: sampleRect } });
    await exitMapHold();
    await setMapMiniDragging(true);
    const updatedRect = await updateMapMiniBounds(1540, 760, 360, 300);
    await setMapMiniDragging(false);

    expect(miniRects).toEqual([sampleRect]);
    expect(prepared).toEqual([sampleRect]);
    expect(updatedRect).toEqual(sampleRect);
    expect(received).toEqual([
      { phase: "viewing", scanCode: 0x23, pinButton: "left", originRect: sampleRect },
      { phase: "interactive", scanCode: 0x23, pinButton: "left", originRect: sampleRect },
      { phase: "pinned", scanCode: 0x23, pinButton: "left", originRect: sampleRect },
      { phase: "collapsing", scanCode: 0x23, pinButton: "left", originRect: sampleRect },
    ]);
    expect(invoke.mock.calls.some(([cmd]) => cmd === "pin_map_hold")).toBe(true);
    expect(invoke.mock.calls.some(([cmd]) => cmd === "exit_map_hold")).toBe(true);
    expect(invoke.mock.calls.some(([cmd]) => cmd === "set_map_mini_dragging")).toBe(true);
    expect(invoke.mock.calls.some(([cmd]) => cmd === "update_map_mini_bounds")).toBe(true);
    unsub();
  });

  it("supports browser fallback events, mini-card clamp, pinMapHold, onMapHoldPrepare and exitMapHold", async () => {
    vi.stubGlobal("window", { innerWidth: 1920, innerHeight: 1080 });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === "tarkov_pve_pilot_settings"
          ? JSON.stringify({ mapPinButton: "left", mapHoldKeyScan: 0x23 })
          : null,
    });
    const received: MapHoldStatePayload[] = [];
    const prepared: Array<MapHoldOriginRect | null> = [];
    const miniRects: Array<MapHoldOriginRect | null> = [];
    const noop = vi.fn();
    const unsub = await subscribePilotEvents({
      onPlayerPosition: noop,
      onMapChanged: noop,
      onQuestEvent: noop,
      onLogEvent: noop,
      onToggleCompact: noop,
      onToggleMapMode: noop,
      onClickThroughChanged: noop,
      onMapMiniRect: (rect) => miniRects.push(rect),
      onMapHoldPrepare: (rect) => prepared.push(rect),
      onMapHoldState: (payload) => received.push(payload),
    });

    const sampleRect: MapHoldOriginRect = {
      top: 10,
      right: 10,
      bottom: 770,
      left: 1550,
      width: 360,
      height: 300,
      targetWidth: 1920,
      targetHeight: 1080,
      dx: 770,
      dy: -380,
    };
    emitBrowserMapMiniRect(sampleRect);
    const clamped = await updateMapMiniBounds(1800, 900, 400, 320);
    expect(clamped?.left).toBe(1520);
    expect(clamped?.top).toBe(760);
    expect(clamped?.right).toBe(0);
    expect(clamped?.bottom).toBe(0);

    emitBrowserMapHoldPrepare(sampleRect);
    emitBrowserMapHoldPrepare(null);
    emitBrowserMapHoldState({ phase: "viewing", scanCode: 0x23, pinButton: "left", originRect: sampleRect });
    emitBrowserMapHoldState({ phase: "interactive", scanCode: 0x23, pinButton: "left", originRect: sampleRect });
    await pinMapHold();
    await exitMapHold();

    expect(miniRects).toHaveLength(2);
    expect(prepared).toEqual([sampleRect, null]);
    expect(received).toEqual([
      { phase: "viewing", scanCode: 0x23, pinButton: "left", originRect: sampleRect },
      { phase: "interactive", scanCode: 0x23, pinButton: "left", originRect: sampleRect },
      { phase: "pinned", scanCode: 0x23, pinButton: "left", originRect: null },
      { phase: "idle", scanCode: 0x23, pinButton: "left", originRect: null },
    ]);
    unsub();
  });
});

describe("SettingsView and MapCanvas v0.7.6 UI", () => {
  it("использует стандартное поверхностное сравнение свойств карты", () => {
    expect(Reflect.get(MapCanvas, "$$typeof")).toBe(Symbol.for("react.memo"));
    expect(Reflect.get(MapCanvas, "compare")).toBeNull();
  });

  it("сворачивает уведомления о размере в один кадр и отменяет отложенную работу", ({ onTestFinished }) => {
    let notify!: () => void;
    let frame!: () => void;
    const disconnect = vi.fn();
    const cancel = vi.fn();
    const schedule = vi.fn((fn: () => void) => { frame = fn; return 21; });
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { notify = callback; }
      observe() {}
      disconnect = disconnect;
    });
    vi.stubGlobal("requestAnimationFrame", schedule);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const size = { clientWidth: 360, clientHeight: 300 };
    const resize = vi.fn();
    const stop = observeMapResize(size as HTMLElement, resize);
    notify();
    notify();
    notify();
    expect(schedule).toHaveBeenCalledTimes(1);
    frame();
    expect(resize).not.toHaveBeenCalled();
    notify();
    size.clientWidth = 900;
    notify();
    frame();
    expect(resize).toHaveBeenCalledTimes(1);
    size.clientHeight = 500;
    notify();
    frame();
    notify();
    frame();
    expect(resize).toHaveBeenCalledTimes(2);
    notify();
    stop();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledWith(21);
  });

  it("renders hold settings with LMB-swallow default and accurate 3-stage Russian hints", () => {
    const noop = vi.fn();
    const common = {
      maps: [TEST_MAP],
      detectedPaths: { eftGameDir: null, eftLogsDir: null, screenshotsDir: null, newestSessionDir: null },
      watcherStatus: { logsWatching: false, logsPath: "", activeSession: null, screensWatching: false, screensPath: "", gameMode: "PVE" as const, profileId: null },
      customMaps: [],
      eventLog: new EventLog(),
      marketItems: [],
      writes: new ProgressQueue(),
      marketUpdatedAt: "",
      marketSyncing: false,
      onSyncMarket: vi.fn(async () => {}),
      onSaveSettings: vi.fn(async () => {}),
      onRestartWatchers: vi.fn(async () => {}),
      onUpdateHotkeys: vi.fn(async () => {}),
      onDeleteCustomMap: noop,
    };

    const htmlDefault = renderToStaticMarkup(<SettingsView {...common} settings={makeSettings()} />);
    expect(htmlDefault).toContain("Полноэкранный Map Mode по удержанию");
    expect(htmlDefault).toContain("H (Р)");
    expect(htmlDefault).toContain("800 мс");
    expect(htmlDefault).toContain("Активация управления при развёрнутой карте");
    expect(htmlDefault).toContain("ЛКМ (по умолчанию)");
    expect(htmlDefault).toContain("Только просмотр");
    expect(htmlDefault).toContain('data-testid="map-pin-button-left"');
    expect(htmlDefault).toContain('data-testid="map-pin-button-right"');
    expect(htmlDefault).toContain('data-testid="map-pin-button-none"');
    expect(htmlDefault).toContain("~80–85% экрана");
    expect(htmlDefault).toContain("click-through, фокус и F11 сохраняются в игре");
    expect(htmlDefault).toContain("Одиночный клик ЛКМ при зажатой клавише поглощается");
    expect(htmlDefault).toContain("нажмите «Закрепить»");
    expect(htmlDefault).not.toContain("может произвести выстрел");

    const htmlRmb = renderToStaticMarkup(
      <SettingsView
        {...common}
        settings={makeSettings({ mapPinButton: "right" })}
      />
    );
    expect(htmlRmb).toContain("Одиночный клик ПКМ при зажатой клавише поглощается");
    expect(htmlRmb).toContain("Копировать/Вставить");

    const htmlNoneM = renderToStaticMarkup(
      <SettingsView
        {...common}
        settings={makeSettings({ mapHoldKeyScan: 0x32, mapHoldDelayMs: 950, mapPinButton: "none" })}
      />
    );
    expect(htmlNoneM).toContain("M (Ь)");
    expect(htmlNoneM).toContain("950 мс");
    expect(htmlNoneM).toContain("Активация кликом отключена");
    expect(htmlNoneM).toContain("внутриигровую карту");
    expect(htmlNoneM).not.toContain("может произвести выстрел");
  });

  it("renders passive viewing hint, interactive bar with pin, pinned bar, collapsing cleanup and mini-card handles", () => {
    const noop = vi.fn();
    const miniRect: MapHoldOriginRect = {
      top: 760,
      right: 20,
      bottom: 20,
      left: 1540,
      width: 360,
      height: 300,
      targetWidth: 1920,
      targetHeight: 1080,
      dx: 760,
      dy: 370,
    };
    const baseProps = {
      mapData: TEST_MAP,
      tasks: [],
      statuses: new Map(),
      progress: EMPTY_PROGRESS,
      pinOverrides: {},
      userMarkers: [],
      customMaps: [],
      playerPos: null,
      playerTrail: [],
      activeFloor: null,
      onChangeFloor: noop,
      layers: { ...DEFAULT_MAP_LAYERS },
      onChangeLayers: noop,
      raidSide: "all" as const,
      onChangeRaidSide: noop,
      autoFilterExtractsBySide: true,
      activeExfils: {
        mapKey: "customs",
        extractIds: ["ex-1"],
        transitIds: [],
        confidence: { level: "high" as const, score: 1 },
      },
      onClearActiveExfils: noop,
      showAllMapQuests: false,
      autoCenter: true,
      focusTarget: null,
      pickingPinFor: null,
      raidRoute: {
        stops: [],
        polylinePoints: [],
        nextStop: null,
        nextStopDistMeters: null,
        extract: {
          id: "ex-1",
          name: "Блокпост ВС РФ",
          faction: "pmc",
          pos: { x: 0, y: 0, z: 0 },
          needsSwitch: false,
          switchNames: [],
        },
        extractDistMeters: 120,
        totalMeters: 120,
      },
      mapMode: true,
      mapOpacity: 0.85,
      mapFadeMarkers: false,
      preferTileMode: false,
      clickThrough: true,
      clickThroughHotkey: "CommandOrControl+Shift+L",
      onFinishPickPin: noop,
      onCancelPickPin: noop,
      onToggleObjective: noop,
      onAddUserMarker: noop,
      onDeleteUserMarker: noop,
      onClearTrail: noop,
      onSaveCustomMap: noop,
      onChangeMapOpacity: noop,
      onChangeMapFadeMarkers: noop,
      onChangePreferTileMode: noop,
      onExitMapMode: noop,
      onToggleClickThrough: noop,
      onStartWindowDrag: noop,
      mapMiniRect: miniRect,
      mapHoldKeyLabel: "H (Р)",
      mapPinButton: "left" as const,
      onPinMapHold: noop,
      onExitMapHold: noop,
    };

    const idleUnlockedHtml = renderToStaticMarkup(
      <MapCanvas {...baseProps} clickThrough={false} mapHoldPhase="idle" />
    );
    expect(idleUnlockedHtml).toContain("is-fullscreen-overlay");
    expect(idleUnlockedHtml).toContain("is-mini-card");
    expect(idleUnlockedHtml).toContain("left:1540px;top:760px;width:360px;height:300px");
    expect(idleUnlockedHtml).toContain("card-resize-handle resize-se");

    const idleLockedHtml = renderToStaticMarkup(
      <MapCanvas {...baseProps} clickThrough={true} mapHoldPhase="idle" />
    );
    expect(idleLockedHtml).toContain("map-mode-lock-hint");
    expect(idleLockedHtml).not.toContain("card-resize-handle");

    const viewingHtml = renderToStaticMarkup(<MapCanvas {...baseProps} mapHoldPhase="viewing" />);
    expect(viewingHtml).toContain('data-testid="map-hold-viewing-hint"');
    expect(viewingHtml).toContain("Просмотр карты");
    expect(viewingHtml).toContain("<b>ЛКМ</b> — управление");
    expect(viewingHtml).toContain("F11 — скриншот");
    expect(viewingHtml).toContain("O+O: 1");
    expect(viewingHtml).toContain("Блокпост ВС РФ");
    expect(viewingHtml).not.toContain('data-testid="map-hold-interactive-bar"');
    expect(viewingHtml).not.toContain('data-testid="map-hold-pinned-bar"');
    expect(viewingHtml).not.toContain('data-testid="map-hold-pin-btn"');
    expect(viewingHtml).not.toContain('data-testid="map-hold-collapse-btn"');
    expect(viewingHtml).not.toContain("map-hold-floors-pinned");
    expect(viewingHtml).not.toContain("map-mode-lock-hint");
    expect(viewingHtml).not.toContain("card-resize-handle");

    const viewingRmbHtml = renderToStaticMarkup(
      <MapCanvas {...baseProps} mapPinButton="right" mapHoldPhase="viewing" />
    );
    expect(viewingRmbHtml).toContain("<b>ПКМ</b> — управление");

    const viewingNoneHtml = renderToStaticMarkup(
      <MapCanvas {...baseProps} mapPinButton="none" mapHoldPhase="viewing" />
    );
    expect(viewingNoneHtml).toContain("Отпустите <b>H (Р)</b> — свернуть");

    const interactiveHtml = renderToStaticMarkup(
      <MapCanvas {...baseProps} clickThrough={false} mapHoldPhase="interactive" />
    );
    expect(interactiveHtml).toContain('data-testid="map-hold-interactive-bar"');
    expect(interactiveHtml).toContain('data-testid="map-hold-pin-btn"');
    expect(interactiveHtml).toContain("Закрепить");
    expect(interactiveHtml).toContain("Управление картой");
    expect(interactiveHtml).toContain("Колесо — зум");
    expect(interactiveHtml).toContain("1-й этаж");
    expect(interactiveHtml).toContain("2-й этаж");
    expect(interactiveHtml).toContain("3-й этаж");
    expect(interactiveHtml).toContain("O+O: 1");
    expect(interactiveHtml).not.toContain('data-testid="map-hold-viewing-hint"');
    expect(interactiveHtml).not.toContain('data-testid="map-hold-collapse-btn"');

    const pinnedHtml = renderToStaticMarkup(
      <MapCanvas {...baseProps} clickThrough={false} mapHoldPhase="pinned" />
    );
    expect(pinnedHtml).toContain('data-testid="map-hold-pinned-bar"');
    expect(pinnedHtml).toContain('data-testid="map-hold-collapse-btn"');
    expect(pinnedHtml).toContain("Свернуть");
    expect(pinnedHtml).toContain("1-й этаж");
    expect(pinnedHtml).toContain("O+O: 1");

    const collapsingHtml = renderToStaticMarkup(
      <MapCanvas {...baseProps} clickThrough={true} mapHoldPhase="collapsing" />
    );
    expect(collapsingHtml).not.toContain('data-testid="map-hold-interactive-bar"');
    expect(collapsingHtml).not.toContain('data-testid="map-hold-pinned-bar"');
    expect(collapsingHtml).not.toContain('data-testid="map-hold-viewing-hint"');
    expect(collapsingHtml).not.toContain("map-hold-floors-pinned");
    expect(collapsingHtml).not.toContain("map-hold-viewing-hint");
    expect(collapsingHtml).not.toContain("map-mode-lock-hint");
  });
});
