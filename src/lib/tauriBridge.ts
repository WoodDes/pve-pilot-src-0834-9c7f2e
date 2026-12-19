import {blockedBranches} from "../data/questForks";
import { safeExternalUrl } from "./externalUrl";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl as tauriOpenUrl } from "@tauri-apps/plugin-opener";
import type {
  ActiveExfilsPayload,
  AppSettings,
  BootstrapState,
  CatalogFreshness,
  CatalogMap,
  OcrMap,
  CatalogResult,
  CatalogPayload,
  GameModeSignals,
  CatalogSyncResults,
  CountEdit,
  CultistCircleState,
  CustomMapCalibration,
  ItemCount,
  ItemStock,
  LogEventMessage,
  MapHoldOriginRect,
  MapHoldStatePayload,
  MapLayerVisibility,
  MapPinButton,
  MarketCatalog,
  MarketItem,
  NeededPreferences,
  OcrConfidence,
  OcrLanguagesInfo,
  OcrOverride,
  OcrOverrideEdit,
  RecentOcrLine,
  PlayerPosition,
  ProgressSnapshotInfo,
  PveQuestScanResult,
  QuestPinOverride,
  QuestProgress,
  ProfileSlot,
  RaidRecord,
  RaidSide,
  SavedWeaponBuild,
  StockScope,
  TarkovCatalog,
  UserMarker,
  WatcherStatus,
  WeaponCatalog,
} from "../types/models";
import { matchExfilLinesTs } from "./exfilFilter";
import {
  clampMapHoldDelay,
  DEFAULT_MAP_HOLD_DELAY_MS,
  DEFAULT_MAP_HOLD_SCAN,
  normalizeMapPinButton,
  sanitizeMapHoldScan,
} from "./mapHold";
import { aliasKey, editOcrOverrides, MAX_OCR_BYTES, validateOcrOverrides } from "./ocrOverrides";
import type { ProgressQueue } from "./progressQueue";
import catalogUrl from "../data/seed_catalog_ru.json?url";
import marketUrl from "../data/seed_ammo_ru.json?url";
import weaponsUrl from "../data/seed_weapons_ru.json?url";

const LS_PREFIX = "tarkov_pve_pilot_";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function openMarkerTuning(): Promise<void> {
  if (isTauriRuntime()) return invoke<void>("open_marker_tuning");
  const panel = window.open("markers.html", "pilot-marker-tuning", "popup,width=400,height=640");
  if (!panel) throw new Error("Разрешите открытие окна настройки значков.");
  panel.focus();
}

export const DEFAULT_MAP_LAYERS: MapLayerVisibility = {
  extractsPmc: true,
  extractsScav: true,
  extractsShared: true,
  transits: true,
  btrStops: true,
  spawnsPmc: false, stashes: false, archivedGuns: false,
  spawnsScav: false,
  spawnsBossSniper: false,
  cultists: false,
  sniperPosts: false,
  locks: true,
  quests: true,
  userMarkers: true,
  playerTrail: true,
  showRoute: true,
};

export const DEFAULT_SCAV_LAYERS = { ...DEFAULT_MAP_LAYERS, quests: false, showRoute: false };

// Keep the original mapLayers key for PMC and pre-raid planning in older profiles.
export function mapLayerPreset(side: RaidSide | "all") {
  return side === "scav" ? "mapLayersScav" : "mapLayers";
}

const DEFAULT_SETTINGS: AppSettings = {
  eftLogsDir: "",
  screenshotsDir: "",
  autoCleanScreenshots: false,
  cleanupFolder: "",
  // v0.6.3: new installs send auto-cleaned F11 screenshots to the recycle bin (Rust default too).
  deleteToTrash: true,
  deleteDelayMs: 250,
  globalHotkey: "CommandOrControl+Shift+M",
  mapModeHotkey: "CommandOrControl+Shift+O",
  clickThroughHotkey: "CommandOrControl+Shift+L",
  spotlightHotkey: "CommandOrControl+Shift+K",
  ocrEnabled: false,
  ocrHotkey: "Alt+Q",
  alwaysOnTop: false,
  compactMode: false,
  mapMode: false,
  gameModeEnabled: false,
  autoGameModeOnMinimize: false,
  autoGameModeOnRaid: false,
  mapOpacity: 0.85,
  mapFadeMarkers: false,
  mapUseTiles: false,
  mapLayers: { ...DEFAULT_MAP_LAYERS },
  mapLayersScav: DEFAULT_SCAV_LAYERS,
  autoCenter: true,
  autoFloor: true,
  playerLevel: 1,
  autoMapModeOnRaid: true,
  autoClickThroughInMapMode: true,
  ocrToastDurationSec: 4,
  autoHideOnRaidEnd: true,
  autoOpenOnRaidStart: true,
  autoSyncQuestsFromLogs: true,
  syncQuestsOnScreenshot: true,
  autoFilterExtractsBySide: true,
  autoExfilOcrOnScreenshot: true,
  mapHoldEnabled: true,
  mapHoldKeyScan: DEFAULT_MAP_HOLD_SCAN,
  mapHoldDelayMs: DEFAULT_MAP_HOLD_DELAY_MS,
  mapPinButton: "left" as MapPinButton,
  traderLevels: {},
  normalWindowBounds: null,
  mapModeWindowBounds: null,
};

/** Fill preferences missing in older browser settings. */
export function withSettingsDefaults(raw: Partial<AppSettings> | null | undefined): AppSettings {
  const merged: AppSettings = { ...DEFAULT_SETTINGS, ...(raw ?? {}) };
  merged.mapLayers = { ...DEFAULT_MAP_LAYERS, ...raw?.mapLayers };
  merged.mapLayersScav = { ...DEFAULT_MAP_LAYERS, ...(raw?.mapLayersScav ?? DEFAULT_SCAV_LAYERS) };
  for (const key of ["mapLayers","mapLayersScav"] as const) {
    const layer = merged[key];
    layer.cultists = raw?.[key]?.cultists ?? layer.spawnsBossSniper;
    layer.sniperPosts = raw?.[key]?.sniperPosts ?? layer.spawnsBossSniper;
  }
  merged.gameModeEnabled = raw?.gameModeEnabled === true;
  merged.autoGameModeOnMinimize = raw?.autoGameModeOnMinimize === true;
  merged.autoGameModeOnRaid = raw?.autoGameModeOnRaid === true;
  if (!merged.cleanupFolder || merged.cleanupFolder !== merged.screenshotsDir) merged.autoCleanScreenshots = false;
  merged.mapHoldEnabled = raw?.mapHoldEnabled === undefined ? DEFAULT_SETTINGS.mapHoldEnabled : Boolean(raw.mapHoldEnabled);
  merged.mapHoldKeyScan = sanitizeMapHoldScan(merged.mapHoldKeyScan);
  merged.mapHoldDelayMs = clampMapHoldDelay(merged.mapHoldDelayMs);
  merged.mapPinButton = normalizeMapPinButton(merged.mapPinButton);
  const tl = merged.traderLevels;
  merged.traderLevels = tl && typeof tl === "object" && !Array.isArray(tl) ? { ...tl } : {};
  return merged;
}

// The bundled assets stay local in Tauri. Only the in-flight promise is shared:
// ESM JSON modules would keep every parsed row alive until the window closes.
function localSeed<T>(url: string, valid: (value: T | null) => boolean) {
  let pending: Promise<T> | undefined;
  return () => pending ??= fetch(url).then(async response => {
    if (!response.ok) throw new Error(`Ошибка загрузки встроенного каталога (HTTP ${response.status})`);
    const data: T = await response.json();
    if (!valid(data)) throw new Error("Неверный формат встроенного каталога");
    return data;
  }).finally(() => { pending = undefined; });
}

function hasRows(rows: unknown): boolean {
  return Array.isArray(rows) && rows.length > 0 && rows.every(row => typeof row?.id === "string" && row.id.length);
}

function validCatalog(value: TarkovCatalog | null) {
  return hasRows(value?.maps) && hasRows(value?.tasks);
}

// Older browser fixtures omit schemaVersion. Explicit disk versions follow Rust.
function compatible(version: number | undefined, minimum: number) {
  return version === undefined || (Number.isInteger(version) && version >= minimum);
}

function validWeapons(value: WeaponCatalog | null) {
  return compatible(value?.schemaVersion, 2) && hasRows(value?.weapons) &&
    (value?.schemaVersion === undefined || (Array.isArray(value.mods) && Array.isArray(value.ammos) && Array.isArray(value.presets)));
}

export const getSeedCatalog = localSeed<TarkovCatalog>(catalogUrl, validCatalog);
export const getSeedWeapons = localSeed<WeaponCatalog>(weaponsUrl, validWeapons);
// The compact offline ammo subset is schema 3, distinct from a full market cache.
export const getSeedMarket = localSeed<MarketCatalog>(marketUrl, data => hasRows(data?.items));

const DEFAULT_PROGRESS: QuestProgress = {
  playerLevel: 1,
  activeQuestIds: ["657315df034d76585f032e01", "5936d90786f7742b1420ba5b"],
  completedQuestIds: [],
  completedObjectiveIds: [],
  lockedOverrideIds: [],
  lastPveProfileId: null,
};

export const DEFAULT_CULTIST_STATE: CultistCircleState = {
  usedRecipeIds: [],
  amuletEnabled: false,
  hideoutManagementLevel: 0,
};

// Browser fixtures and bundled seeds have no desktop sync metadata.
function seedFreshness(): CatalogFreshness {
  const entry = {
    state: "offline" as const,
    lastSuccessAt: null,
    lastAttemptAt: null,
    lastAttemptFailed: false,
    lastError: null,
  };
  return { market: { ...entry }, weapons: { ...entry }, tasks: { ...entry } };
}

function readLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

class CacheWriteError extends Error {}
function writeLS<T>(key: string, value: T): void {
  try {
    localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
  } catch (error) {
    throw new CacheWriteError("Не удалось сохранить каталог. " + String(error));
  }
}

type UserCollections = { weapon_builds: SavedWeaponBuild[]; cultist_state: CultistCircleState; overrides: Record<string, QuestPinOverride>; markers: UserMarker[]; custom_maps: CustomMapCalibration[] };
type CollectionKey = keyof UserCollections;
const collectionTitles = { weapon_builds: "Сборки", cultist_state: "Круг Сектантов", overrides: "Точки квестов", markers: "Пользовательские метки", custom_maps: "Калибровки карт" };

function readBrowserCollection<K extends CollectionKey>(key: K, fallback: UserCollections[K]): UserCollections[K] {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (raw === null) return fallback;
    const value = JSON.parse(raw);
    const obj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
    const shape = (v: unknown, strings: string[], nums: string[]) => obj(v) &&
      strings.every(k => typeof v[k] === "string") && nums.every(k => Number.isFinite(v[k]));
    const optional = (v: Record<string,unknown>, k: string) => v[k] == null || typeof v[k] === "string";
    if (key === "cultist_state" && obj(value) && Object.keys(value).every(k => Object.hasOwn(DEFAULT_CULTIST_STATE, k))) {
      const state = { ...DEFAULT_CULTIST_STATE, ...value };
      if (Array.isArray(state.usedRecipeIds) && state.usedRecipeIds.every(id => typeof id === "string") &&
          typeof state.amuletEnabled === "boolean" && Number.isInteger(state.hideoutManagementLevel) &&
          state.hideoutManagementLevel >= 0 && state.hideoutManagementLevel <= 0xffffffff)
        return state as UserCollections[K];
    }
    const good = key === "cultist_state" ? false :
      key === "weapon_builds" ? Array.isArray(value) && value.every(v =>
        obj(v) && shape(v, ["id","name","weaponId","updatedAt"], []) && optional(v,"ammoId") &&
        (v.slots === undefined || (obj(v.slots) && Object.values(v.slots).every(id => typeof id === "string")))) :
      key === "overrides" ? obj(value) && Object.values(value).every(v => obj(v) && optional(v,"floorName") &&
      shape(v, ["taskId","objectiveId","mapKey"],["x","y","z"])) :
      Array.isArray(value) && value.every(v => key === "markers" ? obj(v) && optional(v,"floorName") &&
        (v.note === undefined || typeof v.note === "string") && shape(v,["id","mapKey","title","color","createdAt"],["x","y","z"]) :
        shape(v,["id","mapKey","title","imagePath"],["imageWidth","imageHeight","scaleX","offsetX","scaleY","offsetY","rotationDeg"]));
    if (!good) throw new Error("неверный формат");
    if (key === "weapon_builds") for (const build of value) build.slots ??= {};
    return value;
  } catch (e) { throw new Error(collectionTitles[key] + ": не удалось прочитать данные. Запись отключена; исходные данные сохранены. " + String(e)); }
}

function saveBrowserCollection<K extends CollectionKey>(key: K, next: UserCollections[K]): void {
  readBrowserCollection(key, next); // A missing collection is writable; an unreadable one is not.
  try { localStorage.setItem(LS_PREFIX + key, JSON.stringify(next)); }
  catch (e) { throw new Error(collectionTitles[key] + ": сохранить не удалось. " + String(e)); }
}

function cachedBrowserMarket() {
  const market = readLS<MarketCatalog | null>("market", null);
  return compatible(market?.schemaVersion, 4) && hasRows(market?.items) ? market : null;
}

function browserSettings() {
  return withSettingsDefaults(readLS<Partial<AppSettings>>("settings", DEFAULT_SETTINGS));
}

export async function getCachedMarket(): Promise<MarketCatalog | null> {
  if (isTauriRuntime()) return invoke<MarketCatalog | null>("get_cached_market");
  return cachedBrowserMarket();
}

export async function getBootstrapState(deferMarket = false): Promise<BootstrapState> {
  if (isTauriRuntime()) {
    return invoke<BootstrapState>("get_bootstrap_state", { deferMarket });
  }
  const catalog = readLS<TarkovCatalog | null>("catalog", null);
  const mapDataErrors: BootstrapState["mapDataErrors"] = {};
  function display<K extends CollectionKey>(key: K, fallback: UserCollections[K]): UserCollections[K] {
    try { return readBrowserCollection(key,fallback); }
    catch (error) { mapDataErrors[key] = String(error); return fallback; }
  }
  return {
    settings: browserSettings(),
    detectedPaths: {
      eftGameDir: null,
      eftLogsDir: null,
      screenshotsDir: null,
      newestSessionDir: null,
    },
    watcherStatus: {
      raidActive: browserRaidActive,
      logsWatching: false,
      logsPath: "",
      activeSession: null,
      screensWatching: false,
      screensPath: "",
      gameMode: "PVE",
      profileId: null,
      raidSide: "unknown",
    },
    questProgress: (() => { try { return currentBrowserProgress() ?? DEFAULT_PROGRESS; } catch { return DEFAULT_PROGRESS; } })(),
    mapDataErrors,
    pinOverrides: display("overrides", {}),
    userMarkers: display("markers", []),
    customMaps: display("custom_maps", []),
    cultistState: display("cultist_state", DEFAULT_CULTIST_STATE),
    weaponBuilds: display("weapon_builds", []),
    cachedCatalog: validCatalog(catalog) ? catalog : null,
    cachedMarket: deferMarket ? undefined : cachedBrowserMarket(),
    marketStale: false,
    weaponsStale: false,
    mapMiniRect: null,
    catalogFreshness: seedFreshness(),
  };
}

export type MarketDictionaryMetadata = {
  items: Pick<MarketItem, "id" | "name">[];
  updatedAt: string | null;
};

export async function getMarketDictionaryMetadata(): Promise<MarketDictionaryMetadata> {
  const native = isTauriRuntime();
  if (native) {
    const metadata = await invoke<MarketDictionaryMetadata | null>("get_market_dictionary_metadata");
    if (metadata?.items.length) return metadata;
  }
  const snapshot = (native ? null : cachedBrowserMarket()) ?? await getSeedMarket();
  return { items: snapshot.items.map(({ id, name }) => ({ id, name })), updatedAt: snapshot.updatedAt || null };
}

export async function getCatalogFreshness(): Promise<CatalogFreshness> {
  if (isTauriRuntime()) return invoke<CatalogFreshness>("get_catalog_freshness");
  return seedFreshness();
}

export async function annotateRaid(scope:StockScope,id:string,note:string,tags:string[]):Promise<void>{
  if([...note].length>1000 || tags.length>8 || tags.some(t=>!t.trim()||[...t].length>32))throw new Error("Заметка или теги слишком длинные");
  if(isTauriRuntime())return invoke("annotate_raid",{scope,id,note,tags});
  return journalTransaction(()=>{const scoped=browserScopeKey(scope,"raid_history"), key=scope.slot?scoped:LS_PREFIX+"raid_history";
    const rows=JSON.parse(localStorage.getItem(key)??"[]") as RaidRecord[];
    const row=rows.find(r=>r.id===id);if(!row)throw new Error("Рейд больше не в истории");row.note=note;row.tags=tags;localStorage.setItem(key,JSON.stringify(rows));});
}

export async function listRaidHistory(): Promise<RaidRecord[]> {
  if (isTauriRuntime()) return invoke<RaidRecord[]>("list_raid_history");
  const scope=stockScope(await readQuestProgress());
  return scope.slot? JSON.parse(localStorage.getItem(browserScopeKey(scope,"raid_history"))??"[]") as RaidRecord[] : readLS<RaidRecord[]>("raid_history", []);
}

// At most one write in flight. Intermediate slider values can share the next write.
let pendingSettings: { settings: AppSettings; committed?: (value: AppSettings) => void } | undefined;
let saving: Promise<WatcherStatus> | undefined;
export function saveSettings(settings: AppSettings, committed?: (value: AppSettings) => void): Promise<WatcherStatus> {
  pendingSettings = { settings, committed };
  if (!saving) saving = Promise.resolve().then(drainSettings);
  return saving;
}

async function drainSettings(): Promise<WatcherStatus> {
  try {
    while (true) {
      const next = pendingSettings!;
      pendingSettings = undefined;
      try {
        const status = await writeSettings(next.settings);
        // A later coalesced write can still fail. Rollback must keep this success.
        next.committed?.(next.settings);
        if (!pendingSettings) return status;
      } catch (err) {
        if (!pendingSettings) throw err;
      }
    }
  } finally {
    saving = undefined;
  }
}

async function writeSettings(
  settings: AppSettings
): Promise<WatcherStatus> {
  if (isTauriRuntime()) {
    return invoke<WatcherStatus>("save_settings", { settings });
  }
  localStorage.setItem(LS_PREFIX + "settings", JSON.stringify(settings));
  return {
    raidActive: browserRaidActive,
    logsWatching: false,
    logsPath: settings.eftLogsDir,
    activeSession: null,
    screensWatching: false,
    screensPath: settings.screenshotsDir,
    gameMode: "PVE",
    profileId: null,
  };
}

export async function restartWatchers(): Promise<WatcherStatus> {
  if (isTauriRuntime()) {
    return invoke<WatcherStatus>("restart_watchers");
  }
  setBrowserRaidActive(false);
  return {
    raidActive: false,
    logsWatching: false,
    logsPath: "",
    activeSession: null,
    screensWatching: false,
    screensPath: "",
    gameMode: "PVE",
    profileId: null,
  };
}

export async function browseFolder(title: string): Promise<string | null> {
  if (isTauriRuntime()) {
    return invoke<string | null>("browse_folder", { title });
  }
  return null;
}

export async function chooseCleanupFolder(): Promise<string | null> {
  if (!isTauriRuntime()) throw new Error("Очистка доступна в настольном приложении");
  return invoke<string | null>("choose_cleanup_folder");
}

export async function browseImageFile(): Promise<string | null> {
  if (isTauriRuntime()) {
    return invoke<string | null>("browse_image_file");
  }
  return null;
}

export async function mapImageUrl(id: string): Promise<string> {
  if (isTauriRuntime()) {
    return convertFileSrc(await invoke<string>("resolve_map_image", { id }));
  }
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(id)) throw new Error("Выберите PNG, JPEG или WebP");
  return id;
}

export async function scanPveQuestHistory(
  sinceYear = 2024
): Promise<PveQuestScanResult> {
  if (isTauriRuntime()) {
    return invoke<PveQuestScanResult>("scan_pve_quest_history_cmd", {
      sinceYear,
    });
  }
  throw new Error("Сканирование локальных логов EFT доступно в настольном приложении Tauri.");
}

export async function syncTarkovDevCatalog(): Promise<TarkovCatalog> {
  if (isTauriRuntime()) {
    return invoke<TarkovCatalog>("sync_tarkov_dev_catalog");
  }
  throw new Error("Прямая синхронизация с tarkov.dev в веб-превью может блокироваться CORS — в Tauri работает напрямую из Rust.");
}

async function previewResult<T>(request: Promise<T>): Promise<CatalogResult<T>> {
  try {
    return { Ok: await request };
  } catch (err) {
    return { Err: err instanceof Error ? err.message : String(err) };
  }
}

export async function syncAllCatalogs({ deferMarket = false, deferWeapons = false } = {}): Promise<CatalogSyncResults> {
  if (isTauriRuntime()) return invoke<CatalogSyncResults>("sync_all_catalogs", { deferMarket, deferWeapons });
  const [market, weapons, catalog] = await Promise.all([
    previewResult(syncMarketPrices(deferMarket)),
    previewResult(previewWeapons(deferWeapons).then(data => deferWeapons ? { count: data.weapons.length } : data)),
    previewResult(syncTarkovDevCatalog()),
  ]);
  return { market, weapons, catalog };
}

export async function getMapSvg(
  mapKey: string,
  svgUrl: string,
  signal?: AbortSignal
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("get_map_svg", { mapKey });
  }
  const ghUrl = svgUrl.replace(
    "https://assets.tarkov.dev/maps/svg",
    "https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/main"
  );
  for (const url of [svgUrl, ghUrl]) {
    try {
      const resp = await fetch(url, { redirect: "error", signal });
      if (resp.ok && resp.body) {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let size = 0, text = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 16 * 1024 * 1024) { await reader.cancel(); throw new Error("Слишком большая карта"); }
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
        if (text.includes("<svg")) return text;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      // try fallback
    }
  }
  throw new Error(`Не удалось загрузить SVG-карту ${mapKey}`);
}

export async function takeQuestWarnings(): Promise<LogEventMessage[]> {
  if (isTauriRuntime()) return invoke<LogEventMessage[]>("take_quest_warnings");
  return [];
}

export function listQuestProfiles(): Promise<ProfileSlot[]> {
  if (!isTauriRuntime()) return Promise.resolve([]);
  return invoke<ProfileSlot[]>("list_quest_profiles");
}

export function selectQuestProfile(slot: ProfileSlot | null, copyLegacy: boolean): Promise<QuestProgress> {
  if (!isTauriRuntime()) return Promise.reject(new Error("Профили доступны в настольном приложении"));
  return invoke<QuestProgress>("select_quest_profile", { slot, copyLegacy });
}

export async function readQuestProgress(): Promise<QuestProgress> {
  if (isTauriRuntime()) return invoke<QuestProgress>("read_quest_progress");
  const raw = localStorage.getItem(LS_PREFIX + "progress");
  return raw === null ? DEFAULT_PROGRESS : normalizeJournal(JSON.parse(raw));
}

export function stockScope(progress: QuestProgress): StockScope {
  return {
    slot: progress.profileSlot ?? null,
    legacyProfileId: progress.profileSlot ? null : progress.lastPveProfileId ?? null,
  };
}

export function stockScopeKey(scope: StockScope): string {
  return JSON.stringify([scope.slot?.profileId, scope.slot?.wipe, scope.legacyProfileId]);
}

export const MAX_ITEM_COUNT = 0xffffffff; // u32 in pilot-core

function validCount(value: unknown): value is ItemCount {
  const pair = value as Partial<ItemCount> | null;
  return [pair?.fir, pair?.regular].every(n =>
    typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_ITEM_COUNT);
}

function browserScopeKey(scope: StockScope, name: string) {
  const raw = localStorage.getItem(LS_PREFIX + "progress");
  const current = raw === null ? DEFAULT_PROGRESS : JSON.parse(raw) as QuestProgress;
  if (stockScopeKey(stockScope(current)) !== stockScopeKey(scope)) {
    throw new Error("Сменился профиль или вайп. Откройте схрон заново.");
  }
  return LS_PREFIX + name + "_" + stockScopeKey(scope);
}

function browserStock(scope: StockScope): { key: string; stock: ItemStock } {
  const key = browserScopeKey(scope, "item_stock");
  const data = localStorage.getItem(key);
  const stock = data === null ? {} : JSON.parse(data);
  if (!stock || typeof stock !== "object" || Array.isArray(stock) || !Object.values(stock).every(validCount)) {
    throw new Error("Повреждены сохранённые счётчики схрона");
  }
  return { key, stock };
}

export async function readItemStock(scope: StockScope): Promise<ItemStock> {
  if (isTauriRuntime()) return invoke<ItemStock>("read_item_stock", { scope });
  return browserStock(scope).stock;
}

export function applyCountEdit(value: number, edit: CountEdit): number {
  if (edit === "+1") return Math.min(MAX_ITEM_COUNT, value + 1);
  if (edit === "-1") return Math.max(0, value - 1);
  if (!Number.isInteger(edit) || edit < 0 || edit > MAX_ITEM_COUNT) throw new Error("Некорректное количество");
  return edit;
}

const PROGRESS_LOCK = LS_PREFIX + "progress";

function validId(id: unknown): id is string {
  return typeof id === "string" && id.trim().length > 0 && [...id].length <= 128 &&
    !/[\x00-\x1f\x7f-\x9f]/.test(id) && !["__proto__", "prototype", "constructor"].includes(id);
}

function validatePreferences(prefs: NeededPreferences) {
  const object = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!object(prefs) || Object.keys(prefs).length !== 2 || !object(prefs.levels) || !object(prefs.choices) ||
    !Object.entries(prefs.levels).every(([key, n]) => validId(key) && Number.isInteger(n) && n >= 0 && n <= 3)) {
    throw new Error("Некорректные настройки Убежища");
  }
  for (const [key, choice] of Object.entries(prefs.choices)) {
    let ids: unknown;
    try { ids = JSON.parse(key); } catch { throw new Error("Некорректная цель"); }
    if (!Array.isArray(ids) || ids.length < 3 || !ids.every(validId) || (choice !== "" && !ids.includes(choice, 1))) {
      throw new Error("Некорректная альтернатива квеста");
    }
  }
  return prefs;
}

function browserPreferences(scope: StockScope) {
  const key = browserScopeKey(scope, "needed_preferences");
  const raw = localStorage.getItem(key);
  const prefs = raw === null ? { levels: {}, choices: {} } : validatePreferences(JSON.parse(raw));
  return { key, prefs };
}

export async function readNeededPreferences(scope: StockScope): Promise<NeededPreferences> {
  if (isTauriRuntime()) return invoke<NeededPreferences>("read_needed_preferences", { scope });
  return browserPreferences(scope).prefs;
}

export async function saveNeededPreferences(scope: StockScope, patch: Partial<NeededPreferences>): Promise<NeededPreferences> {
  const edit = validatePreferences({ levels: {}, choices: {}, ...patch });
  if (isTauriRuntime()) return invoke<NeededPreferences>("save_needed_preferences", { scope, edit });
  const locks = globalThis.window?.navigator?.locks;
  if (!locks) throw new Error("Для записи откройте приложение на localhost или по HTTPS.");
  return locks.request(PROGRESS_LOCK, () => {
    const { key, prefs } = browserPreferences(scope);
    for (const [id, level] of Object.entries(edit.levels)) {
      if (level) prefs.levels[id] = level;
      else delete prefs.levels[id];
    }
    for (const [id, item] of Object.entries(edit.choices)) {
      if (item) prefs.choices[id] = item;
      else delete prefs.choices[id];
    }
    localStorage.setItem(key, JSON.stringify(prefs));
    return prefs;
  });
}

export async function saveItemCount(
  scope: StockScope, itemId: string, field: keyof ItemCount, edit: CountEdit,
): Promise<ItemCount> {
  if (!validId(itemId) || (field !== "fir" && field !== "regular")) throw new Error("Некорректный предмет или счётчик");
  if (isTauriRuntime()) return invoke<ItemCount>("save_item_count", { scope, itemId, field, edit });
  const locks = globalThis.window?.navigator?.locks;
  if (!locks) {
    throw new Error("Браузер не поддерживает блокировку записей. Откройте приложение на localhost или по HTTPS.");
  }
  return locks.request(PROGRESS_LOCK, () => {
    // Recheck the owner and read the latest pair only once this tab owns the lock.
    const { key, stock } = browserStock(scope);
    const current = Object.hasOwn(stock, itemId) ? stock[itemId] : { fir: 0, regular: 0 };
    const count = { ...current, [field]: applyCountEdit(current[field], edit) };
    const updated = { ...stock, [itemId]: count };
    if (!count.fir && !count.regular) delete updated[itemId];
    localStorage.setItem(key, JSON.stringify(updated));
    return count;
  });
}

function journalTransaction<T>(work: () => T): Promise<T> {
  const locks = globalThis.window?.navigator?.locks;
  if (!locks) return Promise.reject(new Error("Без блокировки запись журнала небезопасна. Откройте приложение на localhost или по HTTPS."));
  return locks.request(PROGRESS_LOCK, work);
}

// Missing lists in older exports/snapshots are empty; present but malformed
// fields must never silently turn into an empty journal.
function normalizeJournal(value: unknown): QuestProgress {
  const p = value as Partial<QuestProgress> | null;
  if (!p || !Number.isInteger(p.playerLevel) ||
      (["activeQuestIds", "completedQuestIds", "completedObjectiveIds", "lockedOverrideIds"] as const)
        .some(k => p[k] !== undefined && (!Array.isArray(p[k]) || !p[k]?.every(id => typeof id === "string"))) ||
      (p.lastPveProfileId != null && typeof p.lastPveProfileId !== "string") ||
      (p.profileSlot != null && (typeof p.profileSlot.profileId !== "string" || !Number.isInteger(p.profileSlot.wipe))) ||
      (p.forkChoices !== undefined && (!p.forkChoices || typeof p.forkChoices !== "object" || Array.isArray(p.forkChoices) ||
        !Object.entries(p.forkChoices).every(([key,id]) => validId(key) && validId(id))))) {
    throw new Error("Повреждён журнал квестов. Запись отменена.");
  }
  const blocked=blockedBranches(p.forkChoices);
  const conflicts=[...(p.completedQuestIds??[]),...(p.activeQuestIds??[])].filter(id=>blocked.has(id));
  const sources=Object.fromEntries(conflicts.map(id=>[id,typeof p.forkConflictSources?.[id]==="string"?p.forkConflictSources[id]:"ранее сохранённый прогресс"]));
  return {...p, ...(conflicts.length?{forkConflictSources:sources}:{}), playerLevel: p.playerLevel!, activeQuestIds: p.activeQuestIds ?? [], completedQuestIds: p.completedQuestIds ?? [],
    completedObjectiveIds: p.completedObjectiveIds ?? [], lockedOverrideIds: p.lockedOverrideIds ?? [], lastPveProfileId: p.lastPveProfileId ?? null};
}

function currentBrowserProgress(recovery = false): QuestProgress | null {
  const raw = localStorage.getItem(PROGRESS_LOCK); // I/O failure is not recoverable by replacing data.
  if (raw === null) return null;
  try { return normalizeJournal(JSON.parse(raw)); }
  catch (error) {
    if (!recovery) throw error;
    // Explicit restore/import only: preserve the exact original text before replacement.
    localStorage.setItem(LS_PREFIX + "progress_recovery_" + crypto.randomUUID(), raw);
    return null;
  }
}

// Identical quest IDs in different status lists are one logical edit. Untouched
// quests (and independent objectives/levels) belong to the current on-disk state.
function mergeJournal(base: QuestProgress, edit: QuestProgress, live: QuestProgress): QuestProgress {
  const scope = (p: QuestProgress) => stockScopeKey(stockScope(p));
  if (scope(base) !== scope(live) || scope(edit) !== scope(live)) throw new Error("Профиль изменился. Откройте журнал заново.");
  const previous = base.forkChoices ?? {}, choices = edit.forkChoices ?? {}, current = live.forkChoices ?? {};
  if (Object.keys(previous).some(k => previous[k] !== choices[k])) throw new Error("Нельзя изменить прежний выбор ветки.");
  const added = Object.keys(choices).filter(k => choices[k] !== previous[k]);
  if (added.length) {
    const sameMap = (a: Record<string,string> = {}, b: Record<string,string> = {}) =>
      Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => a[k] === b[k]);
    const matches = (p: QuestProgress) =>
      sameMap(current, p.forkChoices) && sameMap(live.forkConflictSources, p.forkConflictSources) &&
      live.playerLevel === p.playerLevel && live.lastPveProfileId === p.lastPveProfileId &&
      (["activeQuestIds", "completedQuestIds", "completedObjectiveIds", "lockedOverrideIds"] as const)
        .every(k => JSON.stringify(live[k]) === JSON.stringify(p[k]));
    if (matches(edit)) return live;
    if (!matches(base)) throw new Error("Прогресс изменился. Откройте журнал заново.");
  }
  const fields = ["activeQuestIds", "completedQuestIds", "lockedOverrideIds"] as const;
  const next = {...live};
  if (base.playerLevel !== edit.playerLevel) next.playerLevel = edit.playerLevel;
  if (added.length) next.forkChoices = {...current,...choices};
  for (const group of [fields, ["completedObjectiveIds"] as const]) {
    const changed = new Set<string>();
    for (const k of group) {
      const before = new Set(base[k]), after = new Set(edit[k]);
      for (const id of before) if (!after.has(id)) changed.add(id);
      for (const id of after) if (!before.has(id)) changed.add(id);
    }
    for (const k of group) if (changed.size) next[k] = [...live[k].filter(id => !changed.has(id)), ...edit[k].filter(id => changed.has(id))];
  }
  return next;
}

// Called only while holding the shared journal lock. Keep the exact previous
// history for rollback if the separate progress key cannot be published.
function publishJournal(next: QuestProgress, snapshot?: StoredProgressSnapshot): QuestProgress {
  const key = LS_PREFIX + "progress_snapshots";
  const earlier = snapshot ? localStorage.getItem(key) : null;
  if (snapshot) saveBrowserSnapshots([...readBrowserSnapshots(),snapshot]);
  try {
    localStorage.setItem(PROGRESS_LOCK, JSON.stringify(next));
  } catch (failure) {
    if (snapshot) {
      if (earlier === null) localStorage.removeItem(key);
      else localStorage.setItem(key,earlier);
    }
    throw failure;
  }
  return next;
}

function saveBrowserProgress(edit: QuestProgress, base: QuestProgress): Promise<QuestProgress> {
  return journalTransaction(() => {
    const live = currentBrowserProgress() ?? DEFAULT_PROGRESS;
    const next = mergeJournal(base, edit, live);
    const denied=blockedBranches(next.forkChoices);
    if(next.completedQuestIds.some(id=>denied.has(id)&&!live.completedQuestIds.includes(id)) || next.activeQuestIds.some(id=>denied.has(id)&&!live.activeQuestIds.includes(id))) throw new Error("Выбрана другая ветка.");
    if (next === live) return live;
    const fork = Object.keys(next.forkChoices ?? {}).some(k => next.forkChoices?.[k] !== live.forkChoices?.[k]);
    return publishJournal(next, fork ? makeBrowserSnapshot(live,"Перед необратимой развилкой") : undefined);
  });
}

export async function saveQuestProgress(
  base: QuestProgress, progress: QuestProgress
): Promise<QuestProgress> {
  if (isTauriRuntime()) return invoke<QuestProgress>("save_quest_progress", { base, progress });
  return saveBrowserProgress(progress, base);
}

export async function exportQuestProgress(): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("export_quest_progress");
  }
  return JSON.stringify(await readQuestProgress(), null, 2);
}

export async function readProgressFile(file: Pick<File, "size" | "text">): Promise<string> {
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("Размер файла прогресса превышает 2 МиБ");
  }
  return file.text();
}

export async function importQuestProgress(
  rawJson: string
): Promise<QuestProgress> {
  if (isTauriRuntime()) {
    return invoke<QuestProgress>("import_quest_progress", { rawJson });
  }
  const data = JSON.parse(rawJson);
  if (data?.profileSlot != null) throw new Error("Импорт профиля доступен в настольном приложении");
  const lists = ["activeQuestIds", "completedQuestIds", "completedObjectiveIds", "lockedOverrideIds"] as const;
  if (!Number.isInteger(data?.playerLevel) || data.playerLevel < -2147483648 || data.playerLevel > 2147483647 ||
      (data.lastPveProfileId != null && typeof data.lastPveProfileId !== "string") ||
      (data.forkChoices !== undefined && (!data.forkChoices || typeof data.forkChoices !== "object" || Array.isArray(data.forkChoices) ||
        Object.entries(data.forkChoices).some(([k,v]) => !k.length || k.length > 128 || typeof v !== "string" || !v.length || v.length > 128))) ||
      lists.some(key => data[key] !== undefined &&
        (!Array.isArray(data[key]) || data[key].some((id: unknown) => typeof id !== "string")))) {
    throw new Error("Файл не содержит корректный прогресс квестов");
  }
  const parsed = normalizeJournal({
    playerLevel: Math.max(1, data.playerLevel),
    ...(data.forkChoices ? { forkChoices: data.forkChoices } : {}),
    activeQuestIds: data.activeQuestIds ?? [],
    completedQuestIds: data.completedQuestIds ?? [],
    completedObjectiveIds: data.completedObjectiveIds ?? [],
    lockedOverrideIds: data.lockedOverrideIds ?? [],
    lastPveProfileId: data.lastPveProfileId ?? null,
  });
  return journalTransaction(() => {
    const current = currentBrowserProgress(true);
    const blocked=blockedBranches(parsed.forkChoices);
    const conflicts=[...parsed.completedQuestIds,...parsed.activeQuestIds].filter(id=>blocked.has(id));
    if(conflicts.length) parsed.forkConflictSources=Object.fromEntries(conflicts.map(id=>[id,"импорт"]));
    return publishJournal(parsed, current ? makeBrowserSnapshot(current,"Перед импортом JSON") : undefined);
  });
}

export const MAX_PROGRESS_SNAPSHOTS = 10;
const MAX_SNAPSHOT_REASON_CHARS = 120;

interface StoredProgressSnapshot extends ProgressSnapshotInfo {
  progress: QuestProgress;
}

function progressQuestCount(progress: QuestProgress): number {
  return new Set([...(progress.activeQuestIds ?? []), ...(progress.completedQuestIds ?? [])]).size;
}

function normalizeSnapshotReason(reason?: string): string {
  const cleaned = (reason ?? "").trim().slice(0, MAX_SNAPSHOT_REASON_CHARS);
  return cleaned || "Вручную";
}

function readBrowserSnapshots(): StoredProgressSnapshot[] {
  const stored = localStorage.getItem(LS_PREFIX + "progress_snapshots");
  if (stored === null) return [];
  const records = JSON.parse(stored);
  if (!Array.isArray(records) || !records.every(r => r && typeof r.id === "string" && typeof r.createdAt === "string" &&
    typeof r.reason === "string" && Number.isFinite(r.playerLevel) && Number.isFinite(r.questCount) && r.progress)) {
    throw new Error("Повреждена история снимков. Запись отменена.");
  }
  return records.map(r => ({ ...r, progress: normalizeJournal(r.progress) }));
}

function snapshotInfo(record: StoredProgressSnapshot): ProgressSnapshotInfo {
  return {
    id: record.id,
    createdAt: record.createdAt,
    playerLevel: record.playerLevel,
    questCount: record.questCount,
    reason: record.reason,
  };
}

function saveBrowserSnapshots(records: StoredProgressSnapshot[]): void {
  localStorage.setItem(
    LS_PREFIX + "progress_snapshots",
    JSON.stringify(records.slice(-MAX_PROGRESS_SNAPSHOTS))
  );
}

function makeBrowserSnapshot(progress: QuestProgress, reason?: string): StoredProgressSnapshot {
  return {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    playerLevel: Math.max(1, Number.isFinite(progress.playerLevel) ? progress.playerLevel : 1),
    questCount: progressQuestCount(progress),
    reason: normalizeSnapshotReason(reason),
    progress,
  };
}

export function listProgressSnapshots(): Promise<ProgressSnapshotInfo[]> {
  if (isTauriRuntime()) return invoke<ProgressSnapshotInfo[]>("list_progress_snapshots");
  return Promise.resolve(readBrowserSnapshots().reverse().map(snapshotInfo));
}

export async function createProgressSnapshot(
  reason?: string
): Promise<ProgressSnapshotInfo> {
  if (isTauriRuntime()) {
    return invoke<ProgressSnapshotInfo>("create_progress_snapshot", { reason: reason ?? null });
  }
  return journalTransaction(() => {
    const record = makeBrowserSnapshot(currentBrowserProgress() ?? DEFAULT_PROGRESS, reason);
    saveBrowserSnapshots([...readBrowserSnapshots(),record]);
    return snapshotInfo(record);
  });
}

export function restoreProgressSnapshot(
  snapshotId: string,
  confirmed: boolean
): Promise<QuestProgress> {
  if (isTauriRuntime()) {
    return invoke<QuestProgress>("restore_progress_snapshot", { snapshotId, confirmed });
  }
  if (!confirmed) {
    return Promise.reject(new Error("Откат прогресса требует подтверждения"));
  }
  return journalTransaction(() => {
    const records = readBrowserSnapshots();
    let index = -1;
    for (let i = records.length - 1; i >= 0; i--) {
      if (records[i].id === snapshotId) {
        index = i;
        break;
      }
    }
    if (index < 0) throw new Error("Снимок прогресса не найден");
    const current = currentBrowserProgress(true);
    return publishJournal(records[index].progress, current ? makeBrowserSnapshot(current,"Перед откатом") : undefined);
  });
}

export async function saveQuestPinOverrides(
  overrides: Record<string, QuestPinOverride>
): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("save_quest_pin_overrides", { overrides });
  }
  saveBrowserCollection("overrides", overrides);
}

export async function saveUserMarkers(markers: UserMarker[]): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("save_user_markers", { markers });
  }
  saveBrowserCollection("markers", markers);
}

export async function saveCustomMaps(
  maps: CustomMapCalibration[]
): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("save_custom_maps", { maps });
  }
  saveBrowserCollection("custom_maps", maps);
}

export async function saveCultistState(
  cultistState: CultistCircleState
): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("save_cultist_state", { cultistState });
  }
  saveBrowserCollection("cultist_state", cultistState);
}

export async function setAlwaysOnTop(enabled: boolean): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("set_always_on_top", { enabled });
  }
  await saveSettings({ ...browserSettings(), alwaysOnTop: enabled });
}

export async function updateGlobalHotkey(hotkey: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("update_global_hotkey", { hotkey });
  }
}

export async function updateHotkeys(
  globalHotkey: string,
  mapModeHotkey: string,
  clickThroughHotkey: string,
  spotlightHotkey: string,
  ocrHotkey: string
): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("update_hotkeys", {
      globalHotkey,
      mapModeHotkey,
      clickThroughHotkey,
      spotlightHotkey,
      ocrHotkey,
    });
  }
  const assigned = [globalHotkey, mapModeHotkey, clickThroughHotkey, spotlightHotkey, ocrHotkey]
    .map(k => k.trim().toLowerCase().replace("commandorcontrol", "ctrl").split("+").sort().join("+")).filter(Boolean);
  if (new Set(assigned).size !== assigned.length) throw new Error("Хоткей назначен дважды");
  await saveSettings({ ...browserSettings(), globalHotkey, mapModeHotkey, clickThroughHotkey, spotlightHotkey, ocrHotkey });
}

export async function syncMarketPrices(deferMarket = false): Promise<CatalogPayload<MarketCatalog>> {
  if (isTauriRuntime()) {
    return invoke<CatalogPayload<MarketCatalog>>("sync_market_prices", { deferMarket });
  }
  try {
    const resp = await fetch("/e2e-live-market.json");
    if (resp.ok) {
      const data = (await resp.json()) as MarketCatalog;
      if (compatible(data?.schemaVersion, 4) && hasRows(data?.items)) {
        writeLS("market", data);
        return deferMarket ? { count: data.items.length } : data;
      }
    }
  } catch (error) {
    if (error instanceof CacheWriteError) throw error;
    // fallback to offline seed in plain browser preview
  }
  const cached = cachedBrowserMarket();
  if (!deferMarket) return cached ?? getSeedMarket();
  if (!cached) throw new Error("Нет локальных цен для обновления");
  return { count: cached.items.length };
}

export async function openSpotlight(): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("open_spotlight");
  }
}

export async function closeSpotlight(keepNormalWindow: boolean): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("close_spotlight", { keepNormalWindow });
  }
}

const OCR_KEY = LS_PREFIX + "ocr_overrides";

function readBrowserOverrides(): OcrOverride[] {
  // Quota and access failures must reach the editor. Only malformed data
  // may be moved aside, and only after the backup was written successfully.
  const raw = localStorage.getItem(OCR_KEY);
  if (raw === null) return [];
  try {
    if (raw.length > MAX_OCR_BYTES || new TextEncoder().encode(raw).length > MAX_OCR_BYTES) {
      throw new Error("Размер словаря превышает 256 КиБ");
    }
    const parsed: unknown = JSON.parse(raw);
    validateOcrOverrides(parsed);
    return parsed;
  } catch {
    let stamp = Date.now();
    const backup = () => OCR_KEY + ".corrupt-" + stamp + ".bak";
    while (localStorage.getItem(backup()) !== null) stamp++;
    localStorage.setItem(backup(), raw);
    localStorage.removeItem(OCR_KEY);
    return [];
  }
}

const browserRecent: RecentOcrLine[] = [];
const recentListeners = new Set<() => void>();

export async function getRecentOcr(): Promise<RecentOcrLine[]> {
  if (isTauriRuntime()) return invoke<RecentOcrLine[]>("get_recent_ocr");
  return browserRecent.slice();
}

export async function listenRecentOcr(refresh: () => void): Promise<UnlistenFn> {
  if (isTauriRuntime()) return getCurrentWindow().listen("pilot:recent-ocr", refresh);
  recentListeners.add(refresh);
  return () => { recentListeners.delete(refresh); };
}

export async function getOcrOverrides(): Promise<OcrOverride[]> {
  if (isTauriRuntime()) return invoke<OcrOverride[]>("get_ocr_overrides");
  const locks = globalThis.window?.navigator?.locks;
  return locks ? locks.request(OCR_KEY, readBrowserOverrides) : readBrowserOverrides();
}

export async function saveOcrOverrides(overrides: OcrOverride[], previous: OcrOverride[] = []): Promise<OcrOverride[]> {
  validateOcrOverrides(overrides);
  const edit: OcrOverrideEdit = { overrides, previous };
  if (isTauriRuntime()) return invoke<OcrOverride[]>("save_ocr_overrides", edit);
  const locks = globalThis.window?.navigator?.locks;
  if (!locks) throw new Error("Браузер не поддерживает блокировку записей. Откройте приложение на localhost или по HTTPS.");
  return locks.request(OCR_KEY, () => {
    const rules = editOcrOverrides(readBrowserOverrides(), edit);
    localStorage.setItem(OCR_KEY, JSON.stringify(rules));
    const count = browserRecent.length;
    if (count) {
      const saved = new Set(rules.map(rule => JSON.stringify([rule.mapKey, aliasKey(rule)])));
      for (let i = count - 1; i >= 0; i--) {
        const line = browserRecent[i];
        if (saved.has(JSON.stringify([line.mapKey, aliasKey(line)]))) browserRecent.splice(i, 1);
      }
      if (count !== browserRecent.length) recentListeners.forEach(refresh => refresh());
    }
    return rules;
  });
}

export async function testOcrToast(): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("test_ocr_toast");
  }
}

export async function getOcrLanguages(): Promise<OcrLanguagesInfo> {
  if (isTauriRuntime()) {
    return invoke<OcrLanguagesInfo>("get_ocr_languages");
  }
  return { supported: false, languages: [], hasRu: false, hasEn: false };
}

export async function getKeyboardLayout(): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("get_keyboard_layout");
  }
  return "RU";
}

export async function cycleKeyboardLayout(): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("cycle_keyboard_layout");
  }
  return "EN";
}

export async function setClickThrough(enabled: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>("set_click_through", { enabled });
  }
  return enabled;
}

export async function setMapModeWindow(enable: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>("set_map_mode_window", { enable });
  }
  return false;
}

export async function setMapMiniDragging(dragging: boolean): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("set_map_mini_dragging", { dragging });
  }
}

export async function updateMapMiniBounds(
  left: number,
  top: number,
  width: number,
  height: number
): Promise<MapHoldOriginRect | null> {
  if (isTauriRuntime()) {
    return invoke<MapHoldOriginRect | null>("update_map_mini_bounds", {
      left,
      top,
      width,
      height,
    });
  }
  const targetWidth = Math.max(280, typeof window !== "undefined" ? window.innerWidth : 1920);
  const targetHeight = Math.max(220, typeof window !== "undefined" ? window.innerHeight : 1080);
  const w = Math.max(280, Math.min(width, targetWidth));
  const h = Math.max(220, Math.min(height, targetHeight));
  const l = Math.max(0, Math.min(left, targetWidth - w));
  const t = Math.max(0, Math.min(top, targetHeight - h));
  const rect: MapHoldOriginRect = {
    top: t,
    right: Math.max(0, targetWidth - l - w),
    bottom: Math.max(0, targetHeight - t - h),
    left: l,
    width: w,
    height: h,
    targetWidth,
    targetHeight,
    dx: l + w * 0.5 - targetWidth * 0.5,
    dy: t + h * 0.5 - targetHeight * 0.5,
  };
  emitBrowserMapMiniRect(rect);
  return rect;
}

export function emitBrowserMapMiniRect(rect: MapHoldOriginRect | null): void {
  for (const h of browserListeners) {
    h.onMapMiniRect?.(rect);
  }
}

export async function pinMapHold(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("pin_map_hold");
    return;
  }
  const saved = readLS<Partial<AppSettings>>("settings", {});
  emitBrowserMapHoldState({
    phase: "pinned",
    scanCode: sanitizeMapHoldScan(saved.mapHoldKeyScan),
    pinButton: normalizeMapPinButton(saved.mapPinButton),
    originRect: null,
  });
}

export async function exitMapHold(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("exit_map_hold");
    return;
  }
  const saved = readLS<Partial<AppSettings>>("settings", {});
  emitBrowserMapHoldState({
    phase: "idle",
    scanCode: sanitizeMapHoldScan(saved.mapHoldKeyScan),
    pinButton: normalizeMapPinButton(saved.mapPinButton),
    originRect: null,
  });
}

export function emitBrowserMapHoldPrepare(rect: MapHoldOriginRect | null): void {
  for (const h of browserListeners) {
    h.onMapHoldPrepare?.(rect);
  }
}

export function emitBrowserMapHoldState(payload: MapHoldStatePayload): void {
  for (const h of browserListeners) {
    h.onMapHoldState?.(payload);
  }
}

export async function windowMinimize(): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("window_minimize");
  }
}

export async function windowToggleMaximize(): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("window_toggle_maximize");
  }
}

export async function listenWindowClose(queue: ProgressQueue, request: () => void): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return getCurrentWindow().onCloseRequested(event => {
      event.preventDefault();
      request();
    });
  }
  // A browser tab cannot await a Promise during unload. Ask the browser to
  // warn while a write is still waiting for the cross-tab lock.
  const warn = (event: BeforeUnloadEvent) => {
    if (!queue.hasPendingWrites) return;
    event.preventDefault();
    event.returnValue = true;
  };
  window.addEventListener("beforeunload", warn);
  return () => window.removeEventListener("beforeunload", warn);
}

export async function windowClose(queue: ProgressQueue): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await queue.close(() => invoke<void>("window_close"));
  } catch (error) {
    // A tray request can arrive while the main window is hidden.
    await invoke<void>("show_after_close_error").catch(() => {});
    throw error;
  }
}

export async function startWindowDrag(): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("start_window_drag");
  }
}

export type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const RESIZE_DIR_MAP: Record<
  ResizeDir,
  Parameters<ReturnType<typeof getCurrentWindow>["startResizeDragging"]>[0]
> = {
  n: "North",
  s: "South",
  e: "East",
  w: "West",
  ne: "NorthEast",
  nw: "NorthWest",
  se: "SouthEast",
  sw: "SouthWest",
};

export async function startWindowResize(direction: ResizeDir): Promise<void> {
  if (isTauriRuntime()) {
    await getCurrentWindow().startResizeDragging(RESIZE_DIR_MAP[direction]);
  }
}

const browserListeners = new Set<PilotEventHandlers>();
let browserRaidActive = false;
let browserLogSide: RaidSide | null = null;
const browserGameModeListeners = new Set<() => void>();

function setBrowserRaidActive(active: boolean) {
  if (active === browserRaidActive) return;
  browserRaidActive = active;
  for (const listener of browserGameModeListeners) listener();
}

export async function getGameModeSignals(): Promise<GameModeSignals> {
  if (isTauriRuntime()) return invoke<GameModeSignals>("get_game_mode_signals");
  return { minimized: document.hidden, raidActive: browserRaidActive };
}

export async function listenGameModeChanges(refresh: () => void): Promise<UnlistenFn> {
  if (isTauriRuntime()) return listen("ui:game-mode-changed", refresh);
  browserGameModeListeners.add(refresh);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    browserGameModeListeners.delete(refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
}

function emitBrowserLog(level: string, text: string): void {
  const msg: LogEventMessage = {
    time: new Date().toTimeString().slice(0, 8),
    level,
    text,
  };
  for (const h of browserListeners) {
    h.onLogEvent(msg);
  }
}

function normalizeEftMapIdBrowser(raw: string): string | null {
  switch (raw.trim().toLowerCase()) {
    case "bigmap":
    case "customs":
      return "customs";
    case "woods":
      return "woods";
    case "shoreline":
      return "shoreline";
    case "rezervbase":
    case "reserve":
      return "reserve";
    case "interchange":
      return "interchange";
    case "lighthouse":
      return "lighthouse";
    case "tarkovstreets":
    case "streets-of-tarkov":
      return "streets-of-tarkov";
    case "sandbox":
    case "sandbox_high":
    case "sandbox_start":
    case "ground-zero":
      return "ground-zero";
    case "factory4_day":
    case "factory4_night":
    case "factory":
      return "factory";
    case "laboratory":
    case "lab":
    case "the-lab":
      return "the-lab";
    case "labyrinth":
    case "the_labyrinth":
    case "the-labyrinth":
      return "the-labyrinth";
    case "terminal":
      return "terminal";
    default:
      return null;
  }
}

export async function simulateScreenshot(
  filename: string
): Promise<PlayerPosition> {
  if (isTauriRuntime()) {
    return invoke<PlayerPosition>("simulate_screenshot", { filename });
  }
  const base = filename.split(/[/\\]/).pop() ?? filename;
  const m = base.match(
    /^(\d{4}-\d{2}-\d{2}\[\d{2}-\d{2}\])_(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:_.+)?\.png$/i
  );
  if (!m) {
    throw new Error("Имя скриншота не соответствует формату координат EFT");
  }
  const pos: PlayerPosition = {
    timestampStr: m[1],
    filename: base,
    x: Number(m[2]),
    y: Number(m[3]),
    z: Number(m[4]),
    qx: Number(m[5]),
    qy: Number(m[6]),
    qz: Number(m[7]),
    qw: Number(m[8]),
    yawDeg: 0,
  };
  for (const h of browserListeners) {
    h.onPlayerPosition(pos);
  }
  emitBrowserLog(
    "info",
    `[Симуляция] Позиция: X=${pos.x.toFixed(1)}, Y=${pos.y.toFixed(1)}, Z=${pos.z.toFixed(1)}`
  );
  return pos;
}

export async function readBarterSlice(): Promise<{updatedAt:string;barters:NonNullable<WeaponCatalog["barters"]>}> {
  if(isTauriRuntime()) return invoke("read_barter_slice");
  const cache=readLS<WeaponCatalog|null>("weapon_catalog",null);
  return {updatedAt:cache?.updatedAt??"",barters:cache?.barters??[]}; // No seed fetch or automatic sync.
}

export async function getWeaponCatalog(): Promise<{
  catalog: WeaponCatalog | null;
  stale: boolean;
}> {
  if (isTauriRuntime()) {
    return invoke<{ catalog: WeaponCatalog | null; stale: boolean }>(
      "get_weapon_catalog"
    );
  }
  const ls = readLS<WeaponCatalog | null>("weapon_catalog", null);
  return { catalog: validWeapons(ls) ? ls : await syncWeaponCatalog(), stale: false };
}

export async function syncWeaponCatalog(): Promise<WeaponCatalog> {
  if (isTauriRuntime()) {
    return invoke<WeaponCatalog>("sync_weapon_catalog");
  }
  return previewWeapons(false);
}

async function previewWeapons(deferWeapons: boolean): Promise<WeaponCatalog> {
  try {
    const resp = await fetch("/e2e-live-weapons.json");
    if (resp.ok) {
      const data = (await resp.json()) as WeaponCatalog;
      if (validWeapons(data)) {
        writeLS("weapon_catalog", data);
        return data;
      }
    }
  } catch (error) {
    if (error instanceof CacheWriteError) throw error;
    // fallback to embedded compact seed
  }
  const cached = readLS<WeaponCatalog | null>("weapon_catalog", null);
  if (cached && validWeapons(cached)) return cached;
  if (deferWeapons) throw new Error("Нет локального каталога для обновления");
  return getSeedWeapons();
}

export async function getWeaponBuilds(): Promise<SavedWeaponBuild[]> {
  if (isTauriRuntime()) {
    return invoke<SavedWeaponBuild[]>("get_weapon_builds");
  }
  return readBrowserCollection("weapon_builds", []);
}

export async function saveWeaponBuilds(
  builds: SavedWeaponBuild[]
): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("save_weapon_builds", { builds });
  }
  saveBrowserCollection("weapon_builds", builds);
}

let browserSeedMap: OcrMap | undefined;

export async function setActiveMap(mapKey: string, seed?: CatalogMap): Promise<void> {
  const fallbackMap: OcrMap | undefined = seed?.normalizedName === mapKey ? {
    id: seed.id, name: seed.name, normalizedName: mapKey,
    extracts: seed.extracts.map(({ id, name, nameEn, faction }) => ({ id, name, nameEn, faction })),
    transits: seed.transits.map(({ id, description, descriptionEn, toNameEn, to }) =>
      ({ id, description, descriptionEn, toNameEn, to })),
  } : undefined;
  if (isTauriRuntime()) {
    await invoke<void>("set_active_map", { mapKey, fallbackMap });
  } else browserSeedMap = fallbackMap;
}

export async function simulateExfilOcr(
  lines: string[],
  mapKey: string,
  fallbackMap?: CatalogMap
): Promise<ActiveExfilsPayload> {
  if (isTauriRuntime()) {
    const res = await invoke<{
      matchedExtractIds: string[];
      matchedTransitIds: string[];
      confidence: OcrConfidence | null;
      inferredSide?: RaidSide | null;
      raidSecondsLeft: number | null;
      rawLines?: string[];
    }>("simulate_exfil_ocr", { lines, mapKey, fallbackMap });
    return {
      mapKey,
      extractIds: res.matchedExtractIds,
      transitIds: res.matchedTransitIds,
      confidence: res.confidence ?? null,
      inferredSide: res.inferredSide ?? null,
      raidSecondsLeft: res.raidSecondsLeft ?? null,
      rawLines: res.rawLines ?? lines,
    };
  }
  const map = fallbackMap ?? browserSeedMap;
  if (!map || map.normalizedName !== mapKey) {
    return { mapKey, extractIds: [], transitIds: [], inferredSide: null, raidSecondsLeft: null, rawLines: lines, confidence: null };
  }
  let changed = false;
  const matched = matchExfilLinesTs(lines, map, await getOcrOverrides(), line => {
    const key = aliasKey(line);
    const existing = browserRecent.findIndex(row => row.mapKey === line.mapKey && aliasKey(row) === key);
    if (existing >= 0) browserRecent.splice(existing, 1);
    if (browserRecent.length === 10) browserRecent.pop();
    browserRecent.unshift(line);
    changed = true;
  }, browserLogSide ?? undefined);
  if (changed) recentListeners.forEach(refresh => refresh());
  const acceptedInferred = browserLogSide ? null : matched.inferredSide;
  const payload: ActiveExfilsPayload = { ...matched, inferredSide: acceptedInferred };
  if (payload.extractIds.length > 0 || payload.transitIds.length > 0) {
    for (const h of browserListeners) {
      h.onActiveExfils?.(payload);
      if (acceptedInferred) {
        h.onRaidSideChanged?.({ side: acceptedInferred, source: "ExfilOCR" });
      }
    }
    emitBrowserLog(
      "info",
      `[Симуляция O+O] ${mapKey} -> найдено выходов: ${
        payload.extractIds.length + payload.transitIds.length
      }`
    );
  }
  return payload;
}

export async function simulateLogLines(lines: string[]): Promise<unknown> {
  if (isTauriRuntime()) {
    return invoke("simulate_log_lines", { lines });
  }
  const emitted: Array<{ rawMap: string; normalizedMap: string; source: string }> = [];
  for (const line of lines) {
    const sideMatch = line.match(/"side"\s*:\s*"?(Savage|Pmc|Bear|Usec)"?/i) ??
      line.match(/\bside\s*[:=]\s*"?(Savage|Pmc|Bear|Usec)"?/i);
    if (sideMatch) {
      const side: RaidSide =
        sideMatch[1].toLowerCase() === "savage" ? "scav" : "pmc";
      browserLogSide = side;
      for (const h of browserListeners) {
        h.onRaidSideChanged?.({ side, source: "GroupMatchRaidSettings" });
      }
      emitBrowserLog(
        "info",
        `Сторона рейда: ${side === "scav" ? "Дикий" : "ЧВК"} (Симуляция)`
      );
      if (line.includes("GroupMatchRaidSettings")) continue;
    }
    if (/\/client\/match\/(?:local|offline)\/start/i.test(line)) {
      browserLogSide = "pmc";
      for (const h of browserListeners) {
        h.onRaidSideChanged?.({ side: "pmc", source: "LocalPvEStart" });
      }
      emitBrowserLog("info", "Сторона рейда: ЧВК (LocalPvEStart)");
      continue;
    }
    if (
      /\/client\/match\/(?:local|offline)\/end|\/client\/match\/leave|\bGameEnded\b|Exit to the 'Initial' state/i.test(
        line
      ) &&
      !/exit_from_menu/i.test(line)
    ) {
      const reason = /\/client\/match\/leave/i.test(line)
        ? "MatchCancelled"
        : /Exit to the 'Initial'|GameEnded/i.test(line)
          ? "ApplicationRaidEnd"
          : "LocalRaidEnd";
      browserLogSide = null;
      setBrowserRaidActive(false);
      for (const h of browserListeners) {
        h.onRaidEnded?.({ reason });
      }
      emitBrowserLog("info", "Рейд завершён (Симуляция)");
      continue;
    }
    const presetMatch = line.match(/path:maps\/(\w+)\.bundle/i);
    const locMatch = line.match(/location:\s*(\S+),/i);
    const raw = (presetMatch?.[1] ?? locMatch?.[1] ?? "").toLowerCase();
    if (!raw) continue;
    const normalized = normalizeEftMapIdBrowser(raw);
    if (!normalized) continue;
    const source = presetMatch ? "ScenePreset" : "NetworkGameCreate";
    const payload = { rawMap: raw, normalizedMap: normalized, source };
    setBrowserRaidActive(true);
    emitted.push(payload);
    for (const h of browserListeners) {
      h.onMapChanged(payload);
    }
    emitBrowserLog("info", `Локация: ${normalized} (Симуляция)`);
  }
  return emitted;
}

export async function openExternalUrl(raw: string): Promise<void> {
  const url = safeExternalUrl(raw);
  if (!url) throw new Error("Ссылка не открыта: нужен абсолютный адрес HTTPS.");
  if (isTauriRuntime()) {
    await tauriOpenUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export interface PilotEventHandlers {
  onPlayerPosition: (pos: PlayerPosition) => void;
  onMapChanged: (payload: {
    rawMap: string;
    normalizedMap: string;
    source: string;
  }) => void;
  onRaidSideChanged?: (payload: { side: RaidSide; source: string }) => void;
  onActiveExfils?: (payload: ActiveExfilsPayload) => void;
  onQuestEvent: (payload: {
    questId: string;
    rawStatus: string;
    progress: QuestProgress;
  }) => void;
  onRaidEnded?: (payload: { reason: string }) => void;
  onRaidRecorded?: (records: RaidRecord[]) => void;
  onQuestSynced?: (payload: {
    progress: QuestProgress;
    newlyCompleted: number;
    newlyStarted: number;
    newlyFailed: number;
    trigger: string;
  }) => void;
  onLogEvent: (msg: LogEventMessage) => void;
  onToggleCompact: () => void;
  onToggleMapMode: () => void;
  onClickThroughChanged: (enabled: boolean) => void;
  onMapMiniRect?: (rect: MapHoldOriginRect | null) => void;
  onMapHoldPrepare?: (rect: MapHoldOriginRect | null) => void;
  onMapHoldState?: (payload: MapHoldStatePayload) => void;
  onSpotlightState?: (open: boolean) => void;
}

export async function subscribePilotEvents(
  handlers: PilotEventHandlers
): Promise<() => void> {
  if (!isTauriRuntime()) {
    browserListeners.add(handlers);
    return () => {
      browserListeners.delete(handlers);
    };
  }
  const unlisteners: UnlistenFn[] = [];
  try {
    unlisteners.push(
      await listen<PlayerPosition>("eft:player-position", (e) =>
        handlers.onPlayerPosition(e.payload)
      )
    );
    unlisteners.push(
      await listen<{ rawMap: string; normalizedMap: string; source: string }>(
        "eft:map-changed",
        (e) => handlers.onMapChanged(e.payload)
      )
    );
    unlisteners.push(
      await listen<{ side: RaidSide; source: string }>(
        "eft:raid-side-changed",
        (e) => handlers.onRaidSideChanged?.(e.payload)
      )
    );
    unlisteners.push(
      await listen<ActiveExfilsPayload>("eft:active-exfils", (e) =>
        handlers.onActiveExfils?.(e.payload)
      )
    );
    unlisteners.push(
      await listen<{
        questId: string;
        rawStatus: string;
        progress: QuestProgress;
      }>("eft:quest-event", (e) => handlers.onQuestEvent(e.payload))
    );
    unlisteners.push(
      await listen<{ reason: string }>("eft:raid-ended", (e) =>
        handlers.onRaidEnded?.(e.payload)
      )
    );
    unlisteners.push(
      await listen<{ records: RaidRecord[] }>("eft:raid-recorded", (e) =>
        handlers.onRaidRecorded?.(e.payload.records)
      )
    );
    unlisteners.push(
      await listen<{
        progress: QuestProgress;
        newlyCompleted: number;
        newlyStarted: number;
        newlyFailed: number;
        trigger: string;
      }>("eft:quest-synced", (e) => handlers.onQuestSynced?.(e.payload))
    );
    unlisteners.push(
      await listen<LogEventMessage>("eft:log-event", (e) =>
        handlers.onLogEvent(e.payload)
      )
    );
    unlisteners.push(
      await listen("ui:toggle-compact", () => handlers.onToggleCompact())
    );
    unlisteners.push(
      await listen("ui:toggle-map-mode", () => handlers.onToggleMapMode())
    );
    unlisteners.push(
      await listen<boolean>("ui:click-through-changed", (e) =>
        handlers.onClickThroughChanged(Boolean(e.payload))
      )
    );
    unlisteners.push(
      await listen<MapHoldOriginRect | null>("ui:map-mini-rect", (e) =>
        handlers.onMapMiniRect?.(e.payload ?? null)
      )
    );
    unlisteners.push(
      await listen<MapHoldOriginRect | null>("ui:map-hold-prepare", (e) =>
        handlers.onMapHoldPrepare?.(e.payload ?? null)
      )
    );
    unlisteners.push(
      await listen<MapHoldStatePayload>("ui:map-hold-state", (e) =>
        handlers.onMapHoldState?.(e.payload)
      )
    );
    unlisteners.push(
      await listen<boolean>("ui:spotlight-state", (e) =>
        handlers.onSpotlightState?.(Boolean(e.payload))
      )
    );
  } catch (error) {
    for (const off of unlisteners) off();
    throw error;
  }
  return () => {
    for (const u of unlisteners) {
      u();
    }
  };
}

/** No HTTP: a desktop IPC or a single local browser snapshot, never an eager all-map catalog. */
export async function getMapStashes(mapId:string,dataRevision?:string):Promise<import("./stashData").StashShard>{
 if(!/^[a-f0-9]{24}$/i.test(mapId))throw Error("Нет локальных данных этой карты");
 if(isTauriRuntime())return invoke("get_map_stashes",{mapId,dataRevision:dataRevision??null});
 const local=localStorage.getItem(LS_PREFIX+"stashes_v1_"+mapId);
 if(local===null)throw Error("Нет локальных данных до следующего обычного обновления");
 return JSON.parse(local);
}
