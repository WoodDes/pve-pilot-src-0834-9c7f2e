export type GameMode = "PVE" | "PVP" | "SEASON" | "UNKNOWN";

export type AppTab =
  | "map"
  | "quests"
  | "needed"
  | "hideout"
  | "prices"
  | "ammo"
  | "weapons"
  | "raids"
  | "cultist"
  | "settings";

export type RaidSide = "pmc" | "scav" | "unknown";

export type MapPinButton = "left" | "right" | "none";

export type MapHoldPhase = "idle" | "viewing" | "interactive" | "pinned" | "collapsing";

export interface MapHoldOriginRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
  targetWidth: number;
  targetHeight: number;
  dx: number;
  dy: number;
}

export interface MapHoldStatePayload {
  phase: MapHoldPhase;
  scanCode: number;
  pinButton: MapPinButton;
  originRect?: MapHoldOriginRect | null;
}

export type CatalogFreshnessState = "fresh" | "stale" | "offline" | "missing";

export interface CatalogFreshnessEntry {
  state: CatalogFreshnessState;
  lastSuccessAt?: string | null;
  lastAttemptAt?: string | null;
  lastAttemptFailed: boolean;
  lastError?: string | null;
}

export interface CatalogFreshness {
  market: CatalogFreshnessEntry;
  weapons: CatalogFreshnessEntry;
  tasks: CatalogFreshnessEntry;
}

export type RaidOutcome = "completed" | "cancelled" | "disconnected" | "unknown" | "incomplete";

export interface RaidRecord {
  id: string;
  mapKey: string;
  rawMap?: string | null;
  side: RaidSide;
  startedAt: string;
  endedAt: string;
  durationSecs: number;
  /** Backend labels known reasons; unknown future values stay readable. */
  outcome: RaidOutcome | (string & {});
  endReason?: string;
  questsCompleted: string[];
  questsStarted: string[];
  questsFailed: string[];
  note?: string;
  tags?: string[];
}

export interface MarketAmmoMeta {
  caliber: string;
  caliberLabel: string;
  rank: number;
  totalInCaliber: number;
  ammoType: string;
  tracer: boolean;
}

export interface MarketTraderBuyOffer {
  traderName: string;
  minTraderLevel: number;
  priceRub: number;
  currency: string;
  priceRaw: number;
  taskUnlock?: boolean;
}

export interface MarketItem {
  id: string;
  name: string;
  shortName: string;
  enSlug: string;
  width: number;
  height: number;
  fleaPrice?: number | null;
  avg24hPrice?: number | null;
  lastLowPrice?: number | null;
  lastOfferCount?: number | null;
  lastScan?: string | null;
  minFleaLevel?: number | null;
  noFlea: boolean;
  bestTraderName?: string | null;
  bestTraderPrice?: number | null;
  buyFromTrader?: MarketTraderBuyOffer | null;
  pricePerSlot: number;
  category: string;
  ammo?: MarketAmmoMeta | null;
  basePrice?: number;
  stackMaxSize?: number;
  isQuestItem?: boolean;
}

export interface MarketCatalog {
  schemaVersion?: number;
  updatedAt: string;
  source: string;
  items: MarketItem[];
}

export interface OcrConfidence {
  level: "high" | "medium" | "low";
  score: number;
}

export interface OcrOverride {
  kind: "item" | "extract" | "transit";
  alias: string;
  targetId: string;
  mapKey?: string | null;
}

/** Only the rows to replace or delete and their replacements cross IPC. */
export type OcrOverrideEdit = {
  previous: OcrOverride[];
  overrides: OcrOverride[];
};

export interface RecentOcrLine {
  kind: OcrOverride["kind"];
  alias: string;
  targetId: string | null;
  mapKey: string | null;
  score: number | null;
}

export interface OcrToastPayload {
  found: boolean;
  confidence: OcrConfidence | null;
  queryText: string;
  item?: MarketItem | null;
  hint?: string | null;
  cursorX: number;
  cursorY: number;
  playerLevel?: number;
  nonce: number;
  durationMs?: number;
}

export interface OcrLanguagesInfo {
  supported: boolean;
  languages: string[];
  hasRu: boolean;
  hasEn: boolean;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PlayerPosition {
  timestampStr: string;
  filename: string;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  yawDeg: number;
}

export interface MapExtentConfig {
  height: [number, number];
  bounds?: Array<[[number, number], [number, number], string?]>;
}

export interface MapFloorLayerConfig {
  name: string;
  svgLayer?: string | null;
  tilePath?: string | null;
  show?: boolean;
  extents?: MapExtentConfig[];
}

export interface InteractiveMapViewConfig {
  key: string;
  projection: string;
  minZoom: number;
  maxZoom: number;
  tileSize?: number;
  transform?: [number, number, number, number];
  coordinateRotation?: number;
  bounds: [[number, number], [number, number]];
  svgBounds?: [[number, number], [number, number]];
  svgPath?: string | null;
  svgLayer?: string | null;
  tilePath?: string | null;
  heightRange?: [number, number];
  layers?: MapFloorLayerConfig[];
}

export interface MapConfigFileEntry {
  normalizedName: string;
  primaryPath?: string;
  maps: InteractiveMapViewConfig[];
}

export interface NamedRef {
  id?: string | null;
  name: string;
}

export interface MapRef {
  id: string;
  name: string;
  normalizedName: string;
}

export interface MapExtract {
  id: string;
  name: string;
  nameEn?: string | null;
  faction: string;
  position?: Vec3 | null;
  switches?: NamedRef[];
}

export interface MapSpawn {
  zoneName?: string | null;
  categories: string[];
  sides: string[];
  position?: Vec3 | null;
}

export interface BtrStop {
  name: string;
  x: number;
  y: number;
  z: number;
}

export interface BossSpawnLocation {
  name: string;
  zoneKey?: string | null;
  chance: number;
}

export interface BossSpawn {
  boss: NamedRef;
  spawnChance: number;
  spawnLocations: BossSpawnLocation[];
}

export interface MapLock {
  lockType?: string | null;
  needsPower?: boolean | null;
  key?: NamedRef | null;
  position?: Vec3 | null;
}

export interface MapTransit {
  id: string;
  description?: string | null;
  descriptionEn?: string | null;
  toNameEn?: string | null;
  to?: MapRef | null;
  position?: Vec3 | null;
}

export interface CatalogMap {
  id: string;
  name: string;
  normalizedName: string;
  nameId?: string | null;
  wiki?: string | null;
  extracts: MapExtract[];
  btrStops?: BtrStop[] | null;
  spawns: MapSpawn[];
  bosses: BossSpawn[];
  locks: MapLock[];
  transits: MapTransit[];
}

/** Only the selected seed map's names and exit IDs are sent to set_active_map. */
export type OcrMap = Pick<CatalogMap, "id" | "name" | "normalizedName" | "extracts" | "transits">;

export interface TaskRequirement {
  task: { id: string; name: string };
  status: string[];
}

export interface ObjectiveZone {
  id?: string | null;
  map?: MapRef | null;
  position?: Vec3 | null;
  outline?: Vec3[];
  top?: number | null;
  bottom?: number | null;
}

export interface ItemRef {
  id: string;
  name: string;
}

export interface ItemProject {
  outputItemId?: string; stationId?: string;
  station?: string; stationLevel?: number; durationSecs?: number; outputCount?: number;
  id: string;
  name: string;
  requirements: { item: ItemRef; count: number; foundInRaid: boolean }[];
}

export interface TaskObjective {
  id: string;
  type: string;
  description: string;
  optional: boolean;
  count?: number | null;
  foundInRaid?: boolean | null;
  /** Alternative IDs for one quantity. Missing in older offline catalogs. */
  items?: ItemRef[];
  maps: MapRef[];
  zones?: ObjectiveZone[];
  requiredKeys?: NamedRef[][];
  markerItem?: NamedRef | null;
}

export interface CatalogTask {
  id: string;
  name: string;
  trader: NamedRef;
  map?: MapRef | null;
  minPlayerLevel: number;
  wikiLink?: string | null;
  kappaRequired: boolean;
  /** Missing in bundled and older offline catalogs. */
  lightkeeperRequired?: boolean;
  finishRewards?: { xp?: number | null; traderStanding: { trader: NamedRef; standing: number }[]; items: { item: ItemRef; count: number }[] };
  taskRequirements: TaskRequirement[];
  objectives: TaskObjective[];
}

export interface TarkovCatalog {
  updatedAt: string;
  source: string;
  maps: CatalogMap[];
  tasks: CatalogTask[];
  hideout?: ItemProject[];
  crafts?: ItemProject[];
}

/** One declarative tactic hint from src/data/quest_hints_ru.json (schema v1.0.0). */
export interface QuestHint {
  badge: string;
  bullets: string[];
  tags: string[];
  sourceUrls: string[];
  confidence?: "high" | "medium";
}

/** Only the active map slice is kept in memory; the full pack is released after slicing. */
export interface MapQuestHints {
  byTaskId: Record<string, QuestHint>;
  byObjectiveId: Record<string, QuestHint>;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AppSettings {
  eftLogsDir: string;
  screenshotsDir: string;
  autoCleanScreenshots: boolean;
  cleanupFolder: string;
  deleteToTrash: boolean;
  deleteDelayMs: number;
  globalHotkey: string;
  mapModeHotkey: string;
  clickThroughHotkey: string;
  spotlightHotkey: string;
  ocrEnabled: boolean;
  ocrHotkey: string;
  alwaysOnTop: boolean;
  compactMode: boolean;
  mapMode: boolean;
  gameModeEnabled: boolean;
  autoGameModeOnMinimize: boolean;
  autoGameModeOnRaid: boolean;
  mapOpacity: number;
  mapFadeMarkers: boolean;
  mapUseTiles: boolean;
  mapLayers: MapLayerVisibility;
  mapLayersScav: MapLayerVisibility;
  autoCenter: boolean;
  autoFloor: boolean;
  playerLevel: number;
  autoMapModeOnRaid: boolean;
  autoClickThroughInMapMode: boolean;
  ocrToastDurationSec: number;
  autoHideOnRaidEnd: boolean;
  autoOpenOnRaidStart: boolean;
  autoSyncQuestsFromLogs: boolean;
  syncQuestsOnScreenshot: boolean;
  autoFilterExtractsBySide: boolean;
  autoExfilOcrOnScreenshot: boolean;
  /** v0.7.6: temporary full-screen Map Mode by holding a physical key (default `H` / `Р`). */
  mapHoldEnabled: boolean;
  mapHoldKeyScan: number;
  mapHoldDelayMs: number;
  mapPinButton: MapPinButton;
  /**
   * v0.6.3: trader loyalty levels by RU trader name («Прапор» → 1..4) for the weapon auto-builder.
   * Optional / `#[serde(default)]` in Rust: missing traders are treated as LL4.
   */
  traderLevels?: Record<string, number>;
  normalWindowBounds?: WindowBounds | null;
  mapModeWindowBounds?: WindowBounds | null;
}

export interface DetectedPaths {
  eftGameDir: string | null;
  eftLogsDir: string | null;
  screenshotsDir: string | null;
  newestSessionDir: string | null;
}

export interface GameModeSignals {
  minimized: boolean;
  raidActive: boolean;
}

export interface WatcherStatus {
  raidActive?: boolean;
  logsWatching: boolean;
  logsPath: string;
  activeSession: string | null;
  screensWatching: boolean;
  screensPath: string;
  gameMode: GameMode;
  profileId: string | null;
  raidSide?: RaidSide;
}

export interface ActiveExfilsPayload {
  confidence: OcrConfidence | null;
  mapKey: string;
  extractIds: string[];
  transitIds: string[];
  inferredSide?: RaidSide | null;
  /** Snapshot from the O+O panel, null for missing or ambiguous clocks. */
  raidSecondsLeft?: number | null;
  rawLines?: string[];
}

export interface ProfileSlot {
  profileId: string;
  wipe: number;
}

export interface StockScope {
  slot: ProfileSlot | null;
  legacyProfileId: string | null;
}

export interface ItemCount {
  fir: number;
  regular: number;
}

export type CountEdit = number | "+1" | "-1";
export type ItemStock = Record<string, ItemCount>;

export interface NeededPreferences {
  levels: Record<string, number>;
  choices: Record<string, string>;
}

export interface QuestProgress {
  forkConflictSources?: Record<string, string>;
  forkChoices?: Record<string, string>;
  profileSlot?: ProfileSlot | null;
  playerLevel: number;
  activeQuestIds: string[];
  completedQuestIds: string[];
  completedObjectiveIds: string[];
  lockedOverrideIds: string[];
  lastPveProfileId: string | null;
}

export interface ProgressSnapshotInfo {
  id: string;
  createdAt: string;
  playerLevel: number;
  questCount: number;
  reason: string;
}

export interface QuestPinOverride {
  taskId: string;
  objectiveId: string;
  mapKey: string;
  floorName?: string | null;
  x: number;
  y: number;
  z: number;
}

export interface UserMarker {
  id: string;
  mapKey: string;
  floorName?: string | null;
  title: string;
  note: string;
  color: string;
  x: number;
  y: number;
  z: number;
  createdAt: string;
}

export interface CustomMapCalibration {
  id: string;
  mapKey: string;
  title: string;
  imagePath: string;
  imageWidth: number;
  imageHeight: number;
  scaleX: number;
  offsetX: number;
  scaleY: number;
  offsetY: number;
  rotationDeg: number;
}

export interface LogEventMessage {
  time: string;
  level: string;
  text: string;
  progressWarning?: boolean;
}

export interface PveQuestScanResult {
  scannedSessions: number;
  pveSessions: number;
  completedQuestIds: string[];
  startedQuestIds: string[];
  failedQuestIds?: string[];
}

export interface CultistCircleState {
  usedRecipeIds: string[];
  amuletEnabled: boolean;
  hideoutManagementLevel: number;
}

export interface ModPriceOption {
  priceRub: number;
  sourceType: "trader" | "barter" | "flea" | string;
  traderName?: string | null;
  traderLevel?: number | null;
  currency?: string | null;
  priceRaw?: number | null;
  taskUnlock?: boolean;
  minFleaLevel?: number | null;
  lastScan?: string | null;
  barterDesc?: string | null;
}

export interface WeaponSlotDef {
  id: string;
  name: string;
  nameId: string;
  required: boolean;
  allowedItemIds: string[];
}

export interface WeaponBase {
  id: string;
  name: string;
  shortName: string;
  enSlug: string;
  iconLink: string;
  imageLink: string;
  classKey: string;
  className: string;
  caliber: string;
  caliberLabel: string;
  weight: number;
  width: number;
  height: number;
  ergonomics: number;
  recoilVertical: number;
  recoilHorizontal: number;
  centerOfImpact: number;
  effectiveDistance: number;
  sightingRange: number;
  fireRate: number;
  fireModes: string[];
  defaultAmmoId?: string | null;
  allowedAmmoIds: string[];
  defaultPresetId?: string | null;
  presetIds: string[];
  slots: WeaponSlotDef[];
  bestPrice?: ModPriceOption | null;
  allPrices?: ModPriceOption[];
  fleaPrice?: number | null;
  minFleaLevel?: number | null;
}

export interface WeaponMod {
  id: string;
  name: string;
  shortName: string;
  enSlug: string;
  iconLink: string;
  weight: number;
  width: number;
  height: number;
  ergonomicsModifier: number;
  recoilModifier: number;
  accuracyModifier: number;
  velocityModifier: number;
  loudness: number;
  sightingRange: number;
  zoomLevels: number[][];
  centerOfImpact: number;
  capacity?: number | null;
  slots: WeaponSlotDef[];
  conflictingItemIds: string[];
  conflictingSlotIds: string[];
  bestPrice?: ModPriceOption | null;
  allPrices: ModPriceOption[];
  fleaPrice?: number | null;
  minFleaLevel?: number | null;
  lastScan?: string | null;
}

export interface WeaponAmmo {
  id: string;
  name: string;
  shortName: string;
  caliber: string;
  caliberLabel: string;
  initialSpeed: number;
  accuracyModifier: number;
  recoilModifier: number;
  damage: number;
  penetrationPower: number;
  weight: number;
  iconLink: string;
  bestPrice?: ModPriceOption | null;
}

export interface WeaponPreset {
  id: string;
  name: string;
  shortName: string;
  baseWeaponId: string;
  isDefault: boolean;
  imageLink: string;
  itemIds: string[];
  ergonomics: number;
  recoilVertical: number;
  recoilHorizontal: number;
  moa?: number | null;
  buyFromTrader?: ModPriceOption | null;
  fleaPrice?: number | null;
}

export interface WeaponCatalog {
  barters?: { id: string; trader: string; minTraderLevel?: number | null; taskUnlock?: string | null; offered: { item: string; count: number }; required: {item: string; count: number; minLevel?: number; attributes?: Record<string,unknown>}[] }[];
  itemDetails?: Record<string, { uses?: number; armorClass?: number; material?: string; zones?: string[]; stimTypes?: string[] }>;
  schemaVersion?: number;
  updatedAt: string;
  source: string;
  weapons: WeaponBase[];
  mods: WeaponMod[];
  ammos: WeaponAmmo[];
  presets: WeaponPreset[];
}

export interface SavedWeaponBuild {
  id: string;
  name: string;
  weaponId: string;
  ammoId?: string | null;
  slots: Record<string, string>;
  updatedAt: string;
}

// Nested Rust Result values keep their serde tags inside the aggregate IPC reply.
export type CatalogResult<T> = { Ok: T } | { Err: string };
export type CatalogPayload<T> = T | { count: number };

export interface CatalogSyncResults {
  market: CatalogResult<CatalogPayload<MarketCatalog>>;
  weapons: CatalogResult<CatalogPayload<WeaponCatalog>>;
  catalog: CatalogResult<TarkovCatalog>;
}

export interface BootstrapState {
  mapDataErrors: Partial<Record<"overrides" | "markers" | "custom_maps" | "weapon_builds" | "cultist_state", string>>;
  settings: AppSettings;
  detectedPaths: DetectedPaths;
  watcherStatus: WatcherStatus;
  questProgress: QuestProgress;
  pinOverrides: Record<string, QuestPinOverride>;
  userMarkers: UserMarker[];
  customMaps: CustomMapCalibration[];
  cultistState?: CultistCircleState;
  weaponBuilds?: SavedWeaponBuild[];
  cachedCatalog: TarkovCatalog | null;
  cachedMarket?: MarketCatalog | null;
  marketStale?: boolean;
  weaponsStale?: boolean;
  catalogFreshness?: CatalogFreshness;
  mapMiniRect?: MapHoldOriginRect | null;
}

export type QuestStatus = "locked" | "available" | "active" | "completed";

export interface MapLayerVisibility {
  extractsPmc: boolean;
  extractsScav: boolean;
  extractsShared: boolean;
  transits: boolean;
  btrStops: boolean;
  stashes?: boolean; archivedGuns?: boolean;
  spawnsPmc: boolean;
  spawnsScav: boolean;
  spawnsBossSniper: boolean; // Legacy field now controls bosses. Missing new switches inherit it.
  cultists?: boolean;
  sniperPosts?: boolean;
  locks: boolean;
  quests: boolean;
  userMarkers: boolean;
  playerTrail: boolean;
  showRoute: boolean;
}
