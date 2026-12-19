import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapWorkspace } from "./components/MapWorkspace";
import { QuickSearchModal } from "./components/QuickSearchModal";
import type { JournalBookmark } from "./components/QuestJournal";
import { TopBar } from "./components/TopBar";
import { blockedBranches } from "./data/questForks";
import { ProgressQueue } from "./lib/progressQueue";
import { useVisibleCatalog } from "./lib/useVisibleCatalog";
import { useGameMode } from "./lib/gameMode";
import { formatOcrConfidence } from "./lib/ocrOverrides";
import { raidClock } from "./lib/exfilFilter";
import { formatMapHoldKeyLabel } from "./lib/mapHold";
import { EventLog, PlayerTrack } from "./lib/liveSession";
import {
  computeQuestStatuses,
  setQuestStatus,
  taskBelongsToMap,
  toggleObjectiveCompleted,
} from "./lib/questEngine";
import {
  closeSpotlight,
  DEFAULT_CULTIST_STATE,
  DEFAULT_MAP_LAYERS,
  DEFAULT_SCAV_LAYERS,
  exitMapHold,
  exportQuestProgress,
  getBootstrapState,
  getCachedMarket,
  getCatalogFreshness,
  getSeedCatalog,
  getSeedMarket,
  getSeedWeapons,
  getWeaponCatalog,
  importQuestProgress,
  isTauriRuntime,
  listRaidHistory,
  mapLayerPreset,
  listenWindowClose,
  pinMapHold,
  restartWatchers,
  restoreProgressSnapshot,
  saveCultistState,
  saveCustomMaps,
  saveQuestPinOverrides,
  saveQuestProgress,
  selectQuestProfile,
  readProgressFile,
  readQuestProgress,
  saveSettings,
  saveUserMarkers,
  saveWeaponBuilds,
  scanPveQuestHistory,
  setActiveMap,
  setAlwaysOnTop,
  setClickThrough,
  setMapMiniDragging,
  setMapModeWindow,
  startWindowDrag,
  startWindowResize,
  stockScope,
  stockScopeKey,
  subscribePilotEvents,
  syncAllCatalogs,
  syncMarketPrices,
  syncTarkovDevCatalog,
  syncWeaponCatalog,
  takeQuestWarnings,
  type ResizeDir,
  updateHotkeys,
  updateMapMiniBounds,
  windowClose,
  windowMinimize,
  windowToggleMaximize,
} from "./lib/tauriBridge";
import type {
  ActiveExfilsPayload,
  AppSettings,
  AppTab,
  CatalogFreshness,
  CatalogTask,
  CultistCircleState,
  CustomMapCalibration,
  DetectedPaths,
  LogEventMessage,
  MapHoldOriginRect,
  MapHoldPhase,
  MapLayerVisibility,
  MarketCatalog,
  QuestPinOverride,
  QuestProgress,
  RaidRecord,
  RaidSide,
  SavedWeaponBuild,
  TarkovCatalog,
  UserMarker,
  Vec3,
  WatcherStatus,
  WeaponCatalog,
} from "./types/models";

const WeaponBuilderView = lazy(() => import("./components/WeaponBuilderView").then(m => ({ default: m.WeaponBuilderView })));
const CultistCircleView = lazy(() => import("./components/CultistCircleView").then(m => ({ default: m.CultistCircleView })));
const QuestJournal = lazy(() => import("./components/QuestJournal").then(m => ({ default: m.QuestJournal })));
const NeededItems = lazy(() => import("./components/NeededItems").then(m => ({ default: m.NeededItems })));
const SettingsView = lazy(() => import("./components/SettingsView").then(m => ({ default: m.SettingsView })));
const HideoutView = lazy(() => import("./components/HideoutView").then(m => ({ default:m.HideoutView })));
const PricesView = lazy(() => import("./components/PricesView").then(m => ({ default: m.PricesView })));
const RaidHistory = lazy(() => import("./components/RaidHistory").then(m => ({ default: m.RaidHistory })));
const AmmoView = lazy(() => import("./components/AmmoView").then(m => ({ default: m.AmmoView })));

const EMPTY_MARKET: MarketCatalog = { updatedAt: "", source: "seed", items: [] };
const readMarket = async () => ({ catalog: await getCachedMarket() });
const EMPTY_WEAPON_CATALOG: WeaponCatalog = {
  updatedAt: "",
  source: "seed",
  weapons: [],
  mods: [],
  ammos: [],
  presets: [],
};

type Boot = Awaited<ReturnType<typeof getBootstrapState>>;

// These fields are committed by dedicated window and hotkey commands.
function keepWindowSettings(next: AppSettings, current: AppSettings): AppSettings {
  return {
    ...next, mapMode: current.mapMode, alwaysOnTop: current.alwaysOnTop,
    globalHotkey: current.globalHotkey, mapModeHotkey: current.mapModeHotkey,
    clickThroughHotkey: current.clickThroughHotkey, spotlightHotkey: current.spotlightHotkey, ocrHotkey: current.ocrHotkey,
  };
}

async function loadInitialData() {
  const boot = await getBootstrapState(true);
  const cached = boot.cachedCatalog?.maps.length && boot.cachedCatalog.tasks.length ? boot.cachedCatalog : null;
  const catalog = cached ?? await getSeedCatalog();
  if (!catalog.maps.length) throw new Error("Каталог карт пуст");
  return { boot: { ...boot, cachedCatalog: null, cachedMarket: undefined }, catalog, usingSeed: !cached };
}

export function App() {
  const [initial, setInitial] = useState<Awaited<ReturnType<typeof loadInitialData>>>();
  const [failure, setFailure] = useState("");
  const [writes] = useState(() => new ProgressQueue());
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState("");
  const requestClose = useCallback(() => {
    if (!isTauriRuntime()) return;
    // Tray and Alt+F4 do not necessarily blur a partially edited counter.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    setClosing(true);
    void windowClose(writes).catch(error => {
      setClosing(false);
      setCloseError(error instanceof Error ? error.message : String(error));
    });
  }, [writes]);
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    async function start() {
      // Install the native close guard before any editable view is mounted.
      const unsubscribe = await listenWindowClose(writes, requestClose);
      if (!active) { unsubscribe(); return; }
      unlisten = unsubscribe;
      const result = await loadInitialData();
      if (active) setInitial(result);
    }
    void start().catch(error => { if (active) setFailure(String(error)); });
    return () => { active = false; unlisten?.(); };
  }, [writes, requestClose]);
  const setCatalog = useCallback((catalog: TarkovCatalog) => setInitial(prev => prev && ({...prev, catalog, usingSeed: false})), []);
  if (failure) return <div role="alert">Ошибка запуска: {failure} <button onClick={() => location.reload()}>Повторить</button></div>;
  if (!initial) return <div role="status">Загрузка…</div>;
  return <>
    <PilotShell {...initial} setCatalog={setCatalog} writes={writes} onClose={requestClose} />
    {(closing || closeError) && <div className="modal-backdrop">
      <div className="modal-box" style={{ padding: 16, gap: 12 }}>
        {closing ? <span role="status">Сохраняем изменения перед выходом…</span> : <>
          <span role="alert">Выход отменён. {closeError} Проверьте изменения перед повторным выходом.</span>
          <button type="button" className="btn" onClick={() => setCloseError("")}>Продолжить работу</button>
        </>}
      </div>
    </div>}
  </>;
}

function PilotShell({ boot, catalog, usingSeed, setCatalog, writes, onClose }: {
  boot: Boot; catalog: TarkovCatalog; usingSeed: boolean;
  setCatalog: (catalog: TarkovCatalog) => void;
  writes: ProgressQueue;
  onClose: () => void;
}) {
  const [weaponBuilds, setWeaponBuilds] = useState<SavedWeaponBuild[]>(boot.weaponBuilds ?? []);
  const [settings, setSettings] = useState<AppSettings>(boot.settings);
  const detectedPaths: DetectedPaths = boot.detectedPaths;
  const [watcherStatus, setWatcherStatus] = useState<WatcherStatus>(boot.watcherStatus);
  const [progress, setProgress] = useState<QuestProgress>(boot.questProgress);
  const progressSeq = useRef(0);
  const decidingFork = useRef(false);
  const [forkDialog, setForkDialog] = useState<{ text: string; requiresSnapshot: boolean; done: (confirmed: boolean) => void } | null>(null);
  const [pinOverrides, setPinOverrides] = useState<Record<string, QuestPinOverride>>(boot.pinOverrides);
  const [userMarkers, setUserMarkers] = useState<UserMarker[]>(boot.userMarkers);
  const [customMaps, setCustomMaps] = useState<CustomMapCalibration[]>(boot.customMaps);
  const [cultistState, setCultistState] = useState<CultistCircleState>(() => ({
    ...DEFAULT_CULTIST_STATE, ...boot.cultistState,
  }));
  const [eventLog] = useState(() => new EventLog());
  const [track] = useState(() => new PlayerTrack());

  const [gunsmithTaskId,setGunsmithTaskId]=useState<string|null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>("map");
  const [selectedMapKey, setSelectedMapKey] = useState<string>("customs");
  const selectedMapRef = useRef(selectedMapKey);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(boot.settings.compactMode);
  const [showAllMapQuests, setShowAllMapQuests] = useState(false);
  const [clickThrough, setClickThroughState] = useState(false);
  const [mapMiniRect, setMapMiniRect] = useState<MapHoldOriginRect | null>(
    boot.mapMiniRect ?? null
  );
  const [mapHoldPhase, setMapHoldPhase] = useState<MapHoldPhase>("idle");
  const [mapHoldOriginRect, setMapHoldOriginRect] = useState<MapHoldOriginRect | null>(null);
  const mapHoldPrepareRectRef = useRef<MapHoldOriginRect | null>(null);
  const [spotlightOverlay, setSpotlightOverlay] = useState(false);

  const [focusTarget, setFocusTarget] = useState<{
    pos: Vec3;
    floorName?: string | null;
    nonce: number;
  } | null>(null);
  const [pickingPinFor, setPickingPinFor] = useState<{
    taskId: string;
    objectiveId: string;
  } | null>(null);
  const [checkedGearKeys, setCheckedGearKeys] = useState<
    Record<string, boolean>
  >({});
  useEffect(() => {
    setCheckedGearKeys(current => Object.keys(current).length ? {} : current);
  }, [progress.profileSlot?.profileId, progress.profileSlot?.wipe, progress.lastPveProfileId]);

  const settingsRef = useRef<AppSettings>(settings);
  const confirmedSettings = useRef(settings);
  const settingsRevision = useRef(0);
  const installSettings = useCallback((next: AppSettings) => {
    settingsRef.current = next;
    setSettings(next);
  }, []);

  const [searchOpen, setSearchOpen] = useState(false);
  const journalBookmark = useRef<JournalBookmark | null>(null);
  const [journalRequest, setJournalRequest] = useState<{ taskId: string | null; seq: number }>(
    { taskId: null, seq: 0 }
  );
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [syncingMarket, setSyncingMarket] = useState(false);
  const [syncingWeapons, setSyncingWeapons] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [scanningHistory, setScanningHistory] = useState(false);
  const [catalogFreshness, setCatalogFreshness] = useState<CatalogFreshness | undefined>(boot.catalogFreshness);
  const [raidHistory, setRaidHistory] = useState<RaidRecord[] | null>(null);
  const [loadingRaids, setLoadingRaids] = useState(false);
  const raidHistorySeq = useRef(0);
  const [raidSide, setRaidSide] = useState<RaidSide | "all">(boot.watcherStatus.raidSide === "pmc" || boot.watcherStatus.raidSide === "scav" ? boot.watcherStatus.raidSide : "all");
  const preset = mapLayerPreset(raidSide);
  const layers = settings[preset] ?? (raidSide === "scav" ? DEFAULT_SCAV_LAYERS : DEFAULT_MAP_LAYERS);
  const [activeRaidExfils, setActiveRaidExfils] =
    useState<ActiveExfilsPayload | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);
  const bannersHidden = useRef(false);
  const quiet = useRef(false);
  const showBanner = useCallback((text: string, isError = false, passive = false) => {
    if (!isError && (bannersHidden.current || (passive && quiet.current))) return;
    setBannerMsg(previous => previous?.isError && !isError ? previous : { text, isError });
  }, []);

  useEffect(() => {
    const errors = Object.values(boot.mapDataErrors ?? {});
    if (errors.length) showBanner(errors.join(" "), true);
  }, [boot.mapDataErrors, showBanner]);
  const collectionPending = useRef(new Set<string>());
  const persistCollection = useCallback(async (key: keyof Boot["mapDataErrors"], save: () => Promise<void>, done: () => void) => {
    const error = boot.mapDataErrors?.[key];
    if (error) { showBanner(error, true); return false; }
    if (collectionPending.current.has(key)) { showBanner("Предыдущее изменение ещё сохраняется. Повторите действие.", true); return false; }
    collectionPending.current.add(key);
    try {
      await save();
      done();
      return true;
    } catch (error) {
      showBanner("Не удалось сохранить изменения. " + String(error), true);
      return false;
    } finally {
      collectionPending.current.delete(key);
    }
  }, [boot.mapDataErrors, showBanner]);

  const game = useGameMode(settings, Boolean(boot.watcherStatus.raidActive), showBanner);
  const hideBanners = Boolean(settings.mapMode || spotlightOverlay || game.minimized);
  quiet.current = game.active;
  bannersHidden.current = hideBanners;
  useEffect(() => {
    if (!bannerMsg) return;
    if (hideBanners) {
      if (!bannerMsg.isError) setBannerMsg(null);
      return;
    }
    const timer = setTimeout(() => setBannerMsg(null), 4000);
    return () => clearTimeout(timer);
  }, [bannerMsg, hideBanners]);

  const refreshFreshness = useCallback(() => {
    void getCatalogFreshness().then(setCatalogFreshness).catch(() => undefined);
  }, []);

  const visibleTab = settings.mapMode || spotlightOverlay ? null : activeTab;
  const weaponsVisible = visibleTab === "weapons";
  const [searchWantsMarket, setSearchWantsMarket] = useState(false);
  const marketVisible = (searchOpen && searchWantsMarket) || (visibleTab !== null &&
    !["map", "weapons", "raids", "settings"].includes(visibleTab));
  const { data: market, publish: setMarket } = useVisibleCatalog(
    marketVisible, EMPTY_MARKET, readMarket, getSeedMarket, showBanner,
  );
  const { data: weaponCatalog, publish: setWeaponCatalog, stale: weaponsStale } = useVisibleCatalog(
    weaponsVisible, EMPTY_WEAPON_CATALOG, getWeaponCatalog, getSeedWeapons, showBanner,
  );
  const raidsVisible = useRef(false);

  const handleRefreshRaids = useCallback(async () => {
    const seq = ++raidHistorySeq.current;
    setLoadingRaids(true);
    try {
      const records = await listRaidHistory();
      if (seq === raidHistorySeq.current) setRaidHistory(records);
    } catch (err) {
      if (seq === raidHistorySeq.current) {
        setRaidHistory(prev => prev ?? []);
        showBanner(
          `История рейдов. ${err instanceof Error ? err.message : String(err)}`,
          true
        );
      }
    } finally {
      if (seq === raidHistorySeq.current) setLoadingRaids(false);
    }
  }, [showBanner]);

  const submitSettings = useCallback(async (next: AppSettings) => {
    const revision = ++settingsRevision.current;
    installSettings(next);
    try {
      const status = await saveSettings(next, saved => { confirmedSettings.current = saved; });
      if (revision === settingsRevision.current) setWatcherStatus(status);
    } catch (error) {
      if (revision !== settingsRevision.current) return;
      installSettings(keepWindowSettings(confirmedSettings.current, settingsRef.current));
      throw error;
    }
  }, [installSettings]);

  const updatePreferences = useCallback((patch: Partial<AppSettings>, preview = false) => {
    const next = { ...settingsRef.current, ...patch };
    if (preview) installSettings(next);
    else void submitSettings(next).catch(err => showBanner(String(err), true));
  }, [installSettings, showBanner, submitSettings]);

  const saveLayers = useCallback((next: MapLayerVisibility) => {
    updatePreferences({ [preset]: next });
  }, [preset, updatePreferences]);

  const triedMarket = useRef(false);
  const triedWeapons = useRef(false);
  const handleSyncMarket = useCallback(
    async (silent = false) => {
      triedMarket.current = true;
      setSyncingMarket(true);
      try {
        const updated = await syncMarketPrices(silent || !marketVisible);
        const count = "count" in updated ? updated.count : updated.items.length;
        if (count > 0) {
          setMarket(updated);
          if (!silent) {
            showBanner(`База цен обновлена: ${count} поз.`);
          }
        }
      } catch (err) {
        if (!silent) {
          showBanner(
            err instanceof Error ? err.message : "Ошибка загрузки PvE-цен",
            true
          );
        }
      } finally {
        setSyncingMarket(false);
        refreshFreshness();
      }
    },
    [showBanner, setMarket, refreshFreshness, marketVisible]
  );

  const handleSyncWeapons = useCallback(
    async (silent = false) => {
      triedWeapons.current = true;
      setSyncingWeapons(true);
      try {
        const updated = await syncWeaponCatalog();
        if (updated.weapons.length > 0) {
          setWeaponCatalog(updated);
          if (!silent) {
            showBanner(
              `База оружия обновлена: ${updated.weapons.length} стволов, ${updated.mods.length} модулей`
            );
          }
        }
      } catch (err) {
        if (!silent) {
          showBanner(
            err instanceof Error ? err.message : "Ошибка загрузки каталога оружия",
            true
          );
        }
      } finally {
        setSyncingWeapons(false);
        refreshFreshness();
      }
    },
    [showBanner, setWeaponCatalog, refreshFreshness]
  );

  const handleSyncAll = useCallback(async () => {
    if (syncingAll || syncingMarket || syncingWeapons || syncingCatalog) return;
    triedMarket.current = triedWeapons.current = true;
    setSyncingAll(true);
    setSyncingMarket(true);
    setSyncingWeapons(true);
    setSyncingCatalog(true);
    const doneParts: string[] = [];
    const errors: string[] = [];

    try {
      const { market, weapons, catalog } = await syncAllCatalogs({
        deferMarket: !marketVisible, deferWeapons: !weaponsVisible,
      });
      if ("Err" in market) {
        errors.push(`Цены. ${market.Err}`);
      } else {
        setMarket(market.Ok);
        doneParts.push(`цены: ${"count" in market.Ok ? market.Ok.count : market.Ok.items.length}`);
      }
      if ("Err" in weapons) {
        errors.push(`Каталог оружия. ${weapons.Err}`);
      } else {
        setWeaponCatalog(weapons.Ok);
        doneParts.push(`стволы: ${"count" in weapons.Ok ? weapons.Ok.count : weapons.Ok.weapons.length}`);
      }
      if ("Err" in catalog) {
        errors.push(`Карты и квесты. ${catalog.Err}`);
      } else {
        setCatalog(catalog.Ok);
        doneParts.push(`карты: ${catalog.Ok.maps.length}`);
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingMarket(false);
      setSyncingWeapons(false);
      setSyncingCatalog(false);
      refreshFreshness();
    }

    if (isTauriRuntime() && (settingsRef.current.eftLogsDir.trim() || detectedPaths.eftLogsDir)) {
      try {
        const res = await scanPveQuestHistory(2024);
        if (res.pveSessions > 0) {
          doneParts.push(`логи PvE: ${res.pveSessions} сес.`);
        }
      } catch (err) {
        errors.push(`Логи PvE. ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    setSyncingAll(false);
    if (doneParts.length && errors.length) {
      showBanner(`Обновлено: ${doneParts.join(" · ")}. Ошибки: ${errors.join(", ")}`, true);
    } else if (doneParts.length > 0) {
      showBanner(`Синхронизация завершена (${doneParts.join(" · ")})`, false);
    } else if (errors.length > 0) {
      showBanner(`Ошибка синхронизации: ${errors.join(", ")}`, true);
    }
  }, [syncingAll, syncingMarket, syncingWeapons, syncingCatalog, detectedPaths.eftLogsDir, showBanner, setCatalog, setMarket,
    setWeaponCatalog, refreshFreshness, marketVisible, weaponsVisible]);

  useEffect(() => {
    if (boot.marketStale && !game.deferSync && !triedMarket.current) void handleSyncMarket(true);
  }, [boot.marketStale, game.deferSync, handleSyncMarket]);

  useEffect(() => {
    if (game.deferSync || !weaponsVisible || !weaponsStale || syncingWeapons || triedWeapons.current) return;
    void handleSyncWeapons(true);
  }, [game.deferSync, weaponsVisible, weaponsStale, syncingWeapons, handleSyncWeapons]);

  useEffect(() => {
    raidsVisible.current = visibleTab === "raids";
    if (raidsVisible.current) void handleRefreshRaids();
    else {
      ++raidHistorySeq.current;
      setRaidHistory(null);
      setLoadingRaids(false);
    }
  }, [visibleTab, handleRefreshRaids]);

  // Global Ctrl+K quick search inside window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const applyMapMode = useCallback((enable: boolean) => {
    const previous = settingsRef.current.mapMode;
    installSettings({ ...settingsRef.current, mapMode: enable });
    if (enable) {
      setActiveTab("map");
    } else {
      mapHoldPrepareRectRef.current = null;
      setMapHoldOriginRect(null);
      setMapMiniRect(null);
      setMapHoldPhase("idle");
      setClickThroughState(false);
    }
    void setMapModeWindow(enable)
      .then((ct) => setClickThroughState(ct))
      .catch((err) => {
        if (settingsRef.current.mapMode === enable) installSettings({ ...settingsRef.current, mapMode: previous });
        showBanner(
          err instanceof Error ? err.message : String(err),
          true
        );
      });
  }, [installSettings, showBanner]);

  const applyMapModeRef = useRef(applyMapMode);
  useEffect(() => {
    applyMapModeRef.current = applyMapMode;
  }, [applyMapMode]);

  // Subscribe to Tauri real-time watcher and global shortcut events
  useEffect(() => {
    let cancelled = false;
    let unsub: (() => void) | null = null;
    // A delayed event may describe a different profile or predate a queued edit.
    // Read the committed snapshot behind outstanding writes, never install the event payload.
    const refreshProgress = () => {
      if (cancelled) return;
      const seq = ++progressSeq.current;
      void writes.run(readQuestProgress).then(latest => {
        if (!cancelled && seq === progressSeq.current) setProgress(latest);
      }).catch(err => { if (!cancelled) showBanner(String(err), true); });
    };
    const onLogEvent = (msg: LogEventMessage) => {
      if (cancelled) return;
      eventLog.append(msg);
      if (msg.progressWarning) showBanner(msg.text, true);
    };
    const notify = (text: string) => showBanner(text, false, true);
    subscribePilotEvents({
      onPlayerPosition: (pos) => {
        if (!cancelled) track.move(pos, selectedMapRef.current, settingsRef.current.autoFloor);
      },
      onMapChanged: (payload) => {
        selectedMapRef.current = payload.normalizedMap;
        setSelectedMapKey(payload.normalizedMap);
        setFocusTarget(null);
        setPickingPinFor(null);
        track.reset();
        setCheckedGearKeys({});
        setActiveRaidExfils(null);
        notify(`Автосмена карты: ${payload.normalizedMap}`);
        if (settingsRef.current.autoMapModeOnRaid && !settingsRef.current.mapMode) {
          applyMapModeRef.current(true);
        }
      },
      onQuestEvent: (payload) => {
        refreshProgress();
        notify(`Квест обновлён из лога EFT (код ${payload.rawStatus})`);
      },
      onRaidEnded: () => {
        setFocusTarget(null);
        track.reset();
        setCheckedGearKeys({});
        setActiveRaidExfils(null);
        setRaidSide("all");
        notify(
          settingsRef.current.autoHideOnRaidEnd
            ? "Рейд завершён — окно скрыто"
            : "Рейд завершён"
        );
      },
      onRaidRecorded: (records) => {
        if (raidsVisible.current) {
          ++raidHistorySeq.current;
          setRaidHistory(records);
          setLoadingRaids(false);
        }
        notify(`История рейдов обновлена: ${records.length} записей`);
      },
      onRaidSideChanged: ({ side, source }) => {
        setRaidSide(side);
        setWatcherStatus((prev) => ({ ...prev, raidSide: side }));
        if (source !== "ExfilOCR" && side !== "unknown") {
          notify(side === "scav" ? "Включены слои Дикого" : "Включены слои ЧВК");
        }
      },
      onActiveExfils: (payload) => {
        setActiveRaidExfils(payload);
        if (payload.inferredSide) {
          setRaidSide((cur) => (cur === "all" || cur === "unknown" ? payload.inferredSide! : cur));
        }
        const total = payload.extractIds.length + payload.transitIds.length;
        const confidence = payload.confidence ? " · Уверенность " + formatOcrConfidence(payload.confidence) : "";
        const clock = raidClock(payload.raidSecondsLeft);
        showBanner(`O+O · Найдено выходов и переходов ${total}${confidence}${clock ? " · " + clock.text : ""}`);
      },
      onQuestSynced: (payload) => {
        refreshProgress();
        if (payload.trigger !== "manual" && (payload.newlyCompleted > 0 || payload.newlyFailed > 0)) {
          notify(
            `Автосверка квестов: сдано +${payload.newlyCompleted}, снято ${payload.newlyFailed}`
          );
        }
      },
      onLogEvent,
      onToggleCompact: () => {
        const compactMode = !settingsRef.current.compactMode;
        setSidebarCollapsed(compactMode);
        updatePreferences({ compactMode });
      },
      onToggleMapMode: () => {
        applyMapModeRef.current(!settingsRef.current.mapMode);
      },
      onClickThroughChanged: (enabled) => {
        setClickThroughState(enabled);
      },
      onMapMiniRect: (rect) => {
        setMapMiniRect(rect);
      },
      onMapHoldPrepare: (rect) => {
        mapHoldPrepareRectRef.current = rect;
      },
      onMapHoldState: (payload) => {
        if (payload.phase === "idle") {
          mapHoldPrepareRectRef.current = null;
          setMapHoldOriginRect(null);
        } else {
          if (payload.originRect) {
            mapHoldPrepareRectRef.current = payload.originRect;
          }
          setMapHoldOriginRect(payload.originRect ?? mapHoldPrepareRectRef.current);
        }
        setMapHoldPhase(payload.phase);
      },
      onSpotlightState: (open) => {
        setSpotlightOverlay(open);
        if (open) {
          setSearchOpen(true);
        } else {
          setSearchOpen(false);
        }
      },
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unsub = fn;
        // The startup scan may finish between bootstrap and the last subscription.
        void takeQuestWarnings().then(messages => messages.forEach(onLogEvent))
          .catch(err => { if (!cancelled) showBanner(String(err), true); });
        refreshProgress();
      }
    }).catch(err => { if (!cancelled) showBanner(`Ошибка подписки: ${String(err)}`, true); });

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [showBanner, writes, track, eventLog, updatePreferences]);

  const statuses = useMemo(
    () => computeQuestStatuses(catalog.tasks, progress),
    [catalog.tasks, progress]
  );

  const activeQuestsCountByMap = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of catalog.maps) {
      counts[m.normalizedName] = 0;
    }
    for (const t of catalog.tasks) {
      if (statuses.get(t.id) !== "active") continue;
      for (const m of catalog.maps) {
        if (taskBelongsToMap(t, m.normalizedName)) {
          counts[m.normalizedName] = (counts[m.normalizedName] ?? 0) + 1;
        }
      }
    }
    return counts;
  }, [catalog.maps, catalog.tasks, statuses]);

  const currentMap = useMemo(
    () =>
      catalog.maps.find((m) => m.normalizedName === selectedMapKey) ??
      catalog.maps[0],
    [catalog.maps, selectedMapKey]
  );

  useEffect(() => {
    void setActiveMap(currentMap.normalizedName, usingSeed ? currentMap : undefined);
  }, [currentMap.normalizedName, usingSeed && currentMap]);

  const persistProgress = useCallback((edit: (live: QuestProgress) => QuestProgress) => {
    if(decidingFork.current){showBanner("Сначала подтвердите или отмените выбор ветки.");return;}
    const owner=stockScopeKey(stockScope(progress));
    const seq=++progressSeq.current;
    // Give ordinary edits immediate feedback; use the same ID intent again on
    // the latest authoritative state when its turn in the write queue arrives.
    const preview=edit(progress);
    if(!preview.completedQuestIds.some(id=>!progress.completedQuestIds.includes(id)) &&
       !preview.activeQuestIds.some(id=>blockedBranches(progress.forkChoices).has(id)&&!progress.activeQuestIds.includes(id)))setProgress(preview);
    void writes.write(async()=>{
      const live=await readQuestProgress();
      if(stockScopeKey(stockScope(live))!==owner) throw new Error("Профиль изменился. Правка отменена.");
      const next=edit(live);
      const {planFork}=await import("./lib/questForkGuard");
      const plan=planFork(live,next,catalog.tasks);
      if(plan.warnings.length){
        decidingFork.current=true;
        try{const ok=await new Promise<boolean>(resolve=>setForkDialog({text:plan.warnings.join("\n\n"),requiresSnapshot:plan.requiresSnapshot,done:v=>{setForkDialog(null);resolve(v)}}));
          if(!ok)return live;
        }finally{decidingFork.current=false}
      }
      return saveQuestProgress(live,plan.progress);
    }).then(saved=>{if(seq===progressSeq.current)setProgress(saved)},async error=>{
      showBanner(String(error),true);const live=await readQuestProgress().catch(()=>null);
      if(live&&seq===progressSeq.current)setProgress(live);
    });
  }, [progress,showBanner,writes,catalog.tasks]);
  const handleToggleObjective = useCallback((id:string)=>persistProgress(live=>toggleObjectiveCompleted(live,id)),[persistProgress]);

  const handleSelectMap = useCallback((mapKey: string) => {
    if (mapKey !== selectedMapRef.current) track.reset();
    else track.selectFloor(null);
    selectedMapRef.current = mapKey;
    setSelectedMapKey(mapKey);
    setFocusTarget(null);
    setPickingPinFor(null);
    setCheckedGearKeys({});
    setActiveRaidExfils(null);
  }, [track]);

  const handleFocusPoint = useCallback(
    (pos: Vec3, floorName?: string | null) => {
      if (floorName !== undefined) track.selectFloor(floorName);
      setFocusTarget({ pos, floorName, nonce: Date.now() });
    },
    [track]
  );

  const expandSidebar = useCallback(() => setSidebarCollapsed(false), []);
  const clearActiveExfils = useCallback(() => setActiveRaidExfils(null), []);
  const cancelPickPin = useCallback(() => setPickingPinFor(null), []);
  const commitMapMiniRect = useCallback((rect: MapHoldOriginRect) => {
    void updateMapMiniBounds(rect.left, rect.top, rect.width, rect.height)
      .then(clamped => { if (clamped) setMapMiniRect(clamped); })
      .catch(() => { void setMapMiniDragging(false); });
  }, []);
  const changeMapFadeMarkers = useCallback((mapFadeMarkers: boolean) => {
    updatePreferences({ mapFadeMarkers });
  }, [updatePreferences]);
  const changeTileMode = useCallback((mapUseTiles: boolean) => {
    updatePreferences({ mapUseTiles });
  }, [updatePreferences]);
  const changeMapOpacity = useCallback((mapOpacity: number, preview?: boolean) => {
    updatePreferences({ mapOpacity }, preview);
  }, [updatePreferences]);
  const exitMapMode = useCallback(() => applyMapMode(false), [applyMapMode]);
  const toggleClickThrough = useCallback(() => {
    const next = !clickThrough;
    setClickThroughState(next);
    void setClickThrough(next);
  }, [clickThrough]);

  const finishPickPin = useCallback((pos: Vec3, floorName: string | null) => {
    if (!pickingPinFor) return;
    const key = `${pickingPinFor.taskId}:${pickingPinFor.objectiveId}`;
    const next: Record<string, QuestPinOverride> = {
      ...pinOverrides,
      [key]: {
        ...pickingPinFor, mapKey: currentMap.normalizedName, floorName,
        x: pos.x, y: pos.y, z: pos.z,
      },
    };
    persistCollection("overrides", () => saveQuestPinOverrides(next), () => {
      setPinOverrides(next); setPickingPinFor(null);
      showBanner("Точка квеста сохранена локально");
    });
  }, [pickingPinFor, pinOverrides, currentMap.normalizedName, showBanner, persistCollection]);

  const addUserMarker = useCallback((marker: UserMarker) => {
    const next = [...userMarkers, marker];
    persistCollection("markers", () => saveUserMarkers(next), () => setUserMarkers(next));
  }, [userMarkers, persistCollection]);
  const deleteUserMarker = useCallback((id: string) => {
    const next = userMarkers.filter(marker => marker.id !== id);
    persistCollection("markers", () => saveUserMarkers(next), () => setUserMarkers(next));
  }, [userMarkers, persistCollection]);
  const saveCustomMap = useCallback((cal: CustomMapCalibration) => {
    const next = [...customMaps.filter(m => m.id !== cal.id), cal];
    persistCollection("custom_maps", () => saveCustomMaps(next), () => {
      setCustomMaps(next);
      showBanner(`Карта «${cal.title}» откалибрована`);
    });
  }, [customMaps, showBanner, persistCollection]);

  const handleCloseSearch = useCallback(
    (keepNormalWindow = false) => {
      setSearchOpen(false);
      if (spotlightOverlay) {
        setSpotlightOverlay(false);
        void closeSpotlight(Boolean(keepNormalWindow));
      }
    },
    [spotlightOverlay]
  );

  return (
    <div
      className={`app-shell${settings.mapMode ? " map-mode" : ""}${
        settings.mapMode && mapHoldPhase !== "idle" ? ` map-hold-${mapHoldPhase}` : ""
      }${spotlightOverlay ? " spotlight-only" : ""}${game.active ? " game-mode" : ""}`}
    >
      {!settings.mapMode && !spotlightOverlay && (
        <TopBar
          maps={catalog.maps}
          selectedMapKey={currentMap.normalizedName}
          onSelectMap={handleSelectMap}
          activeQuestsCountByMap={activeQuestsCountByMap}
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          compactMode={settings.compactMode}
          onToggleCompact={() => {
            const nextCompact = !settings.compactMode;
            setSidebarCollapsed(nextCompact);
            updatePreferences({ compactMode: nextCompact });
          }}
          mapMode={settings.mapMode}
          onToggleMapMode={() => applyMapMode(!settings.mapMode)}
          alwaysOnTop={settings.alwaysOnTop}
          onToggleAlwaysOnTop={() => {
            const nextVal = !settings.alwaysOnTop;
            void setAlwaysOnTop(nextVal).then(() => {
              installSettings({ ...settingsRef.current, alwaysOnTop: nextVal });
            }).catch(err => showBanner(String(err), true));
          }}
          globalHotkey={settings.globalHotkey}
          mapModeHotkey={settings.mapModeHotkey}
          watcherStatus={watcherStatus}
          catalogFreshness={catalogFreshness}
          syncingAll={syncingAll}
          onSyncAll={() => void handleSyncAll()}
          onOpenSearch={() => setSearchOpen(true)}
          onMinimize={() => void windowMinimize()}
          onToggleMaximize={() => void windowToggleMaximize()}
          onClose={onClose}
          onStartDrag={() => void startWindowDrag()}
        />
      )}

      {Object.entries(progress.forkConflictSources??{}).filter(([id])=>blockedBranches(progress.forkChoices).has(id)&&(progress.completedQuestIds.includes(id)||progress.activeQuestIds.includes(id))).map(([id,source])=><div role="status" className="app-banner" key={id}>Конфликт ветвей: {catalog.tasks.find(t=>t.id===id)?.name??id}. Источник: {source}. История сохранена.</div>)}
      {forkDialog && <dialog ref={el => { if (el && !el.open) el.showModal(); }}
        aria-labelledby="fork-title" onCancel={e => { e.preventDefault(); forkDialog.done(false); }}
        style={{ maxWidth: 560, background: "var(--bg-elevated)", color: "var(--text-primary)", border: "1px solid var(--text-secondary)", borderRadius: 8, padding: 24 }}>
        <h2 id="fork-title">{forkDialog.requiresSnapshot ? "Необратимая развилка" : "Последствия сдачи"}</h2>
        <p style={{ whiteSpace: "pre-line" }}>{forkDialog.text}</p>
        {forkDialog.requiresSnapshot && <p>Перед сдачей будет создан снимок прогресса. Если его не удастся сохранить, квест не будет сдан.</p>}
        <button className="btn" autoFocus onClick={() => forkDialog.done(false)}>Отмена</button>{" "}
        <button className="btn btn-primary" onClick={() => forkDialog.done(true)}>{forkDialog.requiresSnapshot ? "Создать снимок и сдать" : "Сдать квест"}</button>
      </dialog>}

      {!hideBanners && bannerMsg && (
        <div
          className="map-mode-banner"
          role={bannerMsg.isError ? "alert" : "status"}
          style={{
            top: 52,
            borderColor: bannerMsg.isError
              ? "var(--accent-danger)"
              : "var(--accent-pmc)",
          }}
        >
          <span>{bannerMsg.text}</span>
        </div>
      )}

      {!spotlightOverlay && (activeTab === "map" || settings.mapMode) && (
          <MapWorkspace
            track={track}
            activeCount={activeQuestsCountByMap[currentMap.normalizedName] ?? 0}
            onExpand={expandSidebar}
            mapData={currentMap} catalogRevision={catalog.updatedAt}
            tasks={catalog.tasks}
            statuses={statuses}
            progress={progress}
            pinOverrides={pinOverrides}
            userMarkers={userMarkers}
            customMaps={customMaps}
            layers={layers}
            onChangeLayers={saveLayers}
            raidSide={raidSide}
            onChangeRaidSide={setRaidSide}
            autoFilterExtractsBySide={settings.autoFilterExtractsBySide ?? true}
            activeExfils={activeRaidExfils}
            onClearActiveExfils={clearActiveExfils}
            showAllMapQuests={showAllMapQuests}
            autoCenter={settings.autoCenter}
            mapMode={settings.mapMode}
            mapOpacity={settings.mapOpacity}
            mapFadeMarkers={settings.mapFadeMarkers}
            preferTileMode={settings.mapUseTiles}
            clickThrough={clickThrough}
            clickThroughHotkey={settings.clickThroughHotkey}
            mapHoldPhase={mapHoldPhase}
            mapHoldKeyLabel={formatMapHoldKeyLabel(settings.mapHoldKeyScan)}
            mapPinButton={settings.mapPinButton}
            mapMiniRect={mapMiniRect}
            mapHoldOriginRect={mapHoldOriginRect}
            mapHoldPrepareRectRef={mapHoldPrepareRectRef}
            onChangeMapMiniRect={setMapMiniRect}
            onCommitMapMiniRect={commitMapMiniRect}
            onMapMiniDraggingChange={setMapMiniDragging}
            onPinMapHold={pinMapHold}
            onExitMapHold={exitMapHold}
            onChangeMapFadeMarkers={changeMapFadeMarkers}
            onChangePreferTileMode={changeTileMode}
            onChangeMapOpacity={changeMapOpacity}
            onExitMapMode={exitMapMode}
            onToggleClickThrough={toggleClickThrough}
            onStartWindowDrag={startWindowDrag}
            focusTarget={focusTarget}
            pickingPinFor={pickingPinFor}
            onFinishPickPin={finishPickPin}
            onCancelPickPin={cancelPickPin}
            onToggleObjective={handleToggleObjective}
            onAddUserMarker={addUserMarker}
            onDeleteUserMarker={deleteUserMarker}
            onSaveCustomMap={saveCustomMap}
            sidebar={settings.mapMode || sidebarCollapsed ? null : {
              onToggleShowAllMapQuests: setShowAllMapQuests,
              onCompleteQuest: tid => persistProgress(live=>setQuestStatus(live, tid, "completed")),
              onActivateQuest: tid => persistProgress(live=>setQuestStatus(live, tid, "active")),
              onFocusPoint: handleFocusPoint,
              onStartPickPin: (taskId, objectiveId) => setPickingPinFor({ taskId, objectiveId }),
              onCollapse: () => setSidebarCollapsed(true),
              onToggleShowRoute: showRoute => saveLayers({ ...layers, showRoute }),
              onShowBossSpawns: () => {
                if (!layers.spawnsBossSniper || !layers.cultists || !layers.sniperPosts) saveLayers({ ...layers, spawnsBossSniper: true, cultists: true, sniperPosts: true });
              },
              checkedGearKeys,
              onToggleGearKey: key => setCheckedGearKeys(prev => ({ ...prev, [key]: !prev[key] })),
              onResetGearKeys: () => setCheckedGearKeys({}),
            }}
          />
      )}

      {!settings.mapMode && !spotlightOverlay && activeTab === "quests" && (
        <Suspense fallback={<div role="status">Загрузка…</div>}>
          <QuestJournal onGunsmith={id=>{setGunsmithTaskId(id);setActiveTab("weapons")}}
            key={journalRequest.seq}
            bookmark={journalBookmark}
            advisor={{
              writes, market: market.items, traderLevels: settings.traderLevels,
              onMap: key => {
                if (key !== selectedMapKey) handleSelectMap(key);
                setActiveTab("map");
              },
            }}
            tasks={catalog.tasks}
            maps={catalog.maps}
            statuses={statuses}
            progress={progress}
            onUpdateProgress={persistProgress}
            onSelectProfile={isTauriRuntime() ? async (slot, copyLegacy) => {
              const selected = await writes.write(() => selectQuestProfile(slot, copyLegacy));
              ++progressSeq.current;
              ++raidHistorySeq.current;
              setProgress(selected);
              setRaidHistory(null);
              setLoadingRaids(false);
              setCheckedGearKeys({});
              showBanner(slot ? "Профиль открыт" : "Открыт исходный журнал");
            } : undefined}
            onScanPveHistory={async () => {
              setScanningHistory(true);
              try {
                const res = await scanPveQuestHistory(2024);
                // Changed progress arrives via eft:quest-synced.
                showBanner(
                  `Найдено PvE-сессий: ${res.pveSessions}, сдано квестов: ${res.completedQuestIds.length}`
                );
              } catch (err) {
                showBanner(
                  err instanceof Error ? err.message : String(err),
                  true
                );
              } finally {
                setScanningHistory(false);
              }
            }}
            onSyncCatalog={async () => {
              setSyncingCatalog(true);
              try {
                const updated = await syncTarkovDevCatalog();
                if (updated.maps.length > 0) {
                  setCatalog(updated);
                }
                showBanner(
                  `Каталог обновлён: ${updated.maps.length} карт, ${updated.tasks.length} квестов`
                );
              } catch (err) {
                showBanner(
                  err instanceof Error
                    ? err.message
                    : "Ошибка обновления tarkov.dev",
                  true
                );
              } finally {
                setSyncingCatalog(false);
                refreshFreshness();
              }
            }}
            onExportProgress={async () => {
              try {
                const json = await writes.exportJson(exportQuestProgress);
                const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
                try {
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `tarkov-pve-quests-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  showBanner("Начата загрузка прогресса в JSON");
                } finally {
                  URL.revokeObjectURL(url);
                }
              } catch (err) {
                showBanner(`Экспорт отменён. ${err instanceof Error ? err.message : String(err)}`, true);
              }
            }}
            onImportProgress={async (file) => {
              const seq = ++progressSeq.current;
              try {
                const imported = await writes.write(async () => importQuestProgress(await readProgressFile(file)));
                if (seq === progressSeq.current) setProgress(imported);
                setCheckedGearKeys({});
                showBanner("Прогресс квестов импортирован");
              } catch (err) {
                const latest = await writes.run(readQuestProgress).catch(() => null);
                if (latest && seq === progressSeq.current) setProgress(latest);
                showBanner(
                  err instanceof Error ? err.message : String(err),
                  true
                );
              }
            }}
            onRestoreProgress={async (snapshotId, confirmed) => {
              const seq = ++progressSeq.current;
              try {
                const restored = await writes.write(() => restoreProgressSnapshot(snapshotId, confirmed));
                if (seq === progressSeq.current) setProgress(restored);
                setCheckedGearKeys({});
                showBanner("Прогресс восстановлен из снимка");
                return restored;
              } catch (err) {
                const latest = await writes.run(readQuestProgress).catch(() => null);
                if (latest && seq === progressSeq.current) setProgress(latest);
                throw err;
              }
            }}
            onFocusTaskMap={(task: CatalogTask) => {
              if (task.map?.normalizedName) {
                if (task.map.normalizedName !== selectedMapKey) handleSelectMap(task.map.normalizedName);
                setActiveTab("map");
              }
            }}
            syncingCatalog={syncingCatalog}
            scanningHistory={scanningHistory}
            catalogSource={catalog.source}
            catalogUpdatedAt={catalog.updatedAt}
            highlightedTaskId={journalRequest.taskId}
          />
        </Suspense>
      )}

      {!settings.mapMode && !spotlightOverlay && activeTab === "needed" && (
        <Suspense fallback={<div className="page-container">Загрузка предметов…</div>}>
          <NeededItems
            key={stockScopeKey(stockScope(progress))}
            catalog={catalog}
            statuses={statuses}
            progress={progress}
            market={market.items}
            writes={writes}
          />
        </Suspense>
      )}

      {!settings.mapMode && !spotlightOverlay && activeTab === "raids" && (
        <Suspense fallback={<div role="status">Загрузка…</div>}>
          <RaidHistory scope={stockScope(progress)} key={stockScopeKey(stockScope(progress))}
            records={raidHistory ?? []}
            maps={catalog.maps}
            tasks={catalog.tasks}
            loading={loadingRaids}
            onRefresh={() => void handleRefreshRaids()}
          />
        </Suspense>
      )}

      {!settings.mapMode && !spotlightOverlay && activeTab === "hideout" && (
        <Suspense fallback={<div role="status">Загрузка Убежища…</div>}>
          <HideoutView key={stockScopeKey(stockScope(progress))} market={market} crafts={catalog.crafts??[]}
            progress={progress} traders={settings.traderLevels} freshness={catalogFreshness?.market}/>
        </Suspense>
      )}

      {!settings.mapMode && !spotlightOverlay && activeTab === "prices" && (
        <Suspense fallback={<div role="status">Загрузка…</div>}>
          <PricesView
            key={stockScopeKey(stockScope(progress))} progress={progress} traders={settings.traderLevels}
            market={market}
            playerLevel={progress.playerLevel}
            onUpdatePlayerLevel={(lvl) =>
              void persistProgress(live=>({ ...live, playerLevel: lvl }))
            }
            syncing={syncingMarket}
            onSyncMarket={() => handleSyncMarket(false)}
            freshness={catalogFreshness?.market}
          />
        </Suspense>
      )}

      {!settings.mapMode && !spotlightOverlay && activeTab === "ammo" && (
        <Suspense fallback={<div role="status">Загрузка…</div>}>
          <AmmoView
            market={market}
            playerLevel={progress.playerLevel}
            syncing={syncingMarket}
            onSyncMarket={() => handleSyncMarket(false)}
          />
        </Suspense>
      )}

      {!settings.mapMode && !spotlightOverlay && activeTab === "weapons" && (
        <Suspense fallback={<div role="status">Загрузка…</div>}>
          <WeaponBuilderView gunsmithTaskId={gunsmithTaskId} closeGunsmith={()=>setGunsmithTaskId(null)}
            catalog={weaponCatalog}
            savedBuilds={weaponBuilds}
            syncing={syncingWeapons}
            onSyncWeapons={() => handleSyncWeapons(false)}
            onSaveBuilds={next => persistCollection("weapon_builds", () => saveWeaponBuilds(next), () => setWeaponBuilds(next))}
            playerLevel={progress.playerLevel}
            onUpdatePlayerLevel={(lvl) =>
              void persistProgress(live=>({ ...live, playerLevel: lvl }))
            }
            traderLevels={settings.traderLevels ?? {}}
            onUpdateTraderLevels={(nextLevels) => {
              updatePreferences({ traderLevels: nextLevels });
            }}
          />
        </Suspense>
      )}

      {!settings.mapMode && !spotlightOverlay && activeTab === "cultist" && (
        <Suspense fallback={<div role="status">Загрузка…</div>}>
          <CultistCircleView
            market={market}
            playerLevel={progress.playerLevel}
            onUpdatePlayerLevel={(lvl) =>
              void persistProgress(live=>({ ...live, playerLevel: lvl }))
            }
            cultistState={cultistState}
            onSaveCultistState={(next) => {
              void persistCollection("cultist_state", () => saveCultistState(next), () => setCultistState(next));
            }}
            syncing={syncingMarket}
            onSyncMarket={() => handleSyncMarket(false)}
          />
        </Suspense>
      )}

      {!settings.mapMode && !spotlightOverlay && activeTab === "settings" && (
        <Suspense fallback={<div role="status">Загрузка…</div>}>
          <SettingsView
            settings={settings}
            maps={catalog.maps}
            detectedPaths={detectedPaths}
            watcherStatus={watcherStatus}
            customMaps={customMaps}
            eventLog={eventLog}
            writes={writes}
            catalogFreshness={catalogFreshness}
            marketSyncing={syncingMarket}
            onSyncMarket={() => handleSyncMarket(false)}
            onSaveSettings={(next) => {
              const current = settingsRef.current;
              return submitSettings(keepWindowSettings({
                ...next, mapLayers: current.mapLayers, mapLayersScav: current.mapLayersScav,
              }, current));
            }}
            onRestartWatchers={async () => {
              const st = await restartWatchers();
              setWatcherStatus(st);
              showBanner("Вотчеры перезапущены");
            }}
            onUpdateHotkeys={async (hk, mk, ck, sk, ok) => {
              try {
                await updateHotkeys(hk, mk, ck, sk, ok);
                installSettings({
                  ...settingsRef.current,
                  globalHotkey: hk,
                  mapModeHotkey: mk,
                  clickThroughHotkey: ck,
                  spotlightHotkey: sk,
                  ocrHotkey: ok,
                });
                showBanner("Горячие клавиши обновлены");
              } catch (err) {
                showBanner(
                  err instanceof Error ? err.message : String(err),
                  true
                );
              }
            }}
            onDeleteCustomMap={(id) => {
              const next = customMaps.filter((c) => c.id !== id);
              persistCollection("custom_maps", () => saveCustomMaps(next), () => setCustomMaps(next));
            }}
          />
        </Suspense>
      )}

      {searchOpen && <QuickSearchModal
        open={searchOpen}
        onClose={handleCloseSearch}
        tasks={catalog.tasks}
        maps={catalog.maps}
        statuses={statuses}
        userMarkers={userMarkers}
        marketItems={market.items}
        playerLevel={progress.playerLevel}
        activeMapKey={currentMap.normalizedName}
        onMarketDemand={setSearchWantsMarket}
        onOpenMap={key => { handleSelectMap(key); setActiveTab("map"); }}
        onCommand={tab => setActiveTab(tab)}
        standaloneOverlay={spotlightOverlay}
        onFocusMapPoint={(mapKey, pos, floorName) => {
          if (mapKey !== selectedMapKey) handleSelectMap(mapKey);
          setActiveTab("map");
          handleFocusPoint(pos, floorName);
        }}
        onOpenInJournal={(tid) => {
          journalBookmark.current = null;
          setJournalRequest(prev => ({ taskId: tid, seq: prev.seq + 1 }));
          setActiveTab("quests");
        }}
      />}

      {!clickThrough &&
        !spotlightOverlay &&
        mapHoldPhase === "idle" &&
        !(settings.mapMode && mapMiniRect) &&
        (["n", "s", "e", "w", "nw", "ne", "sw", "se"] as const).map(
          (dir: ResizeDir) => (
            <div
              key={dir}
              className={`resize-handle resize-${dir}`}
              onMouseDown={(e) => {
                if (e.button === 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  void startWindowResize(dir);
                }
              }}
            />
          )
        )}
    </div>
  );
}
