use crate::coords::CustomMapCalibration;
use crate::logs::RaidSide;
use crate::map_hold::{MapPinButton, DEFAULT_HOLD_DELAY_MS, DEFAULT_HOLD_SCAN};
use crate::market::{MarketCatalog, MarketDictionaryMetadata};
use crate::ocr_overrides::{validate_overrides, OcrOverride, MAX_OCR_BYTES};
use crate::tarkov_api::TarkovCatalog;
use crate::weapons::WeaponCatalog;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime};

fn default_true() -> bool {
    true
}

fn default_delete_delay_ms() -> u64 {
    250
}

fn default_global_hotkey() -> String {
    "CommandOrControl+Shift+M".into()
}

fn default_map_mode_hotkey() -> String {
    "CommandOrControl+Shift+O".into()
}

fn default_click_through_hotkey() -> String {
    "CommandOrControl+Shift+L".into()
}

fn default_spotlight_hotkey() -> String {
    "CommandOrControl+Shift+K".into()
}

fn default_ocr_hotkey() -> String {
    "Alt+Q".into()
}

fn default_map_opacity() -> f64 {
    0.85
}

fn default_player_level() -> i32 {
    1
}

fn default_ocr_toast_duration_sec() -> u32 {
    4
}

fn default_map_hold_key_scan() -> u16 {
    DEFAULT_HOLD_SCAN
}

fn default_map_hold_delay_ms() -> u32 {
    DEFAULT_HOLD_DELAY_MS
}

fn default_eft_logs_dir() -> String {
    #[cfg(windows)]
    {
        r"D:\EFT\Logs".into()
    }
    #[cfg(not(windows))]
    {
        String::new()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MapLayerVisibility {
    #[serde(default = "default_true")]
    pub extracts_pmc: bool,
    #[serde(default = "default_true")]
    pub extracts_scav: bool,
    #[serde(default = "default_true")]
    pub extracts_shared: bool,
    #[serde(default = "default_true")]
    pub transits: bool,
    #[serde(default = "default_true")]
    pub btr_stops: bool,
    #[serde(default)]
    pub spawns_pmc: bool,
    #[serde(default)]
    pub stashes: bool,
    #[serde(default)]
    pub archived_guns: bool,
    #[serde(default)]
    pub spawns_scav: bool,
    #[serde(default)]
    pub spawns_boss_sniper: bool,
    // Absent means a pre-0.8.1 combined switch; the UI resolves it independently.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cultists: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sniper_posts: Option<bool>,
    #[serde(default = "default_true")]
    pub locks: bool,
    #[serde(default = "default_true")]
    pub quests: bool,
    #[serde(default = "default_true")]
    pub user_markers: bool,
    #[serde(default = "default_true")]
    pub player_trail: bool,
    #[serde(default = "default_true")]
    pub show_route: bool,
}

impl Default for MapLayerVisibility {
    fn default() -> Self {
        Self {
            extracts_pmc: true,
            extracts_scav: true,
            extracts_shared: true,
            transits: true,
            btr_stops: true,
            spawns_pmc: false, stashes: false, archived_guns: false,
            spawns_scav: false,
            spawns_boss_sniper: false,
            cultists: None,
            sniper_posts: None,
            locks: true,
            quests: true,
            user_markers: true,
            player_trail: true,
            show_route: true,
        }
    }
}

fn default_scav_layers() -> MapLayerVisibility {
    MapLayerVisibility { quests: false, show_route: false, ..Default::default() }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_eft_logs_dir")]
    pub eft_logs_dir: String,
    #[serde(default)]
    pub screenshots_dir: String,
    #[serde(default)]
    pub auto_clean_screenshots: bool,
    #[serde(default)]
    pub cleanup_folder: String,
    /// v0.6.3: `true` for new installs / profiles without the field (no forced migration of an
    /// explicit `false` from 0.6.2 settings.json).
    #[serde(default = "default_true")]
    pub delete_to_trash: bool,
    #[serde(default = "default_delete_delay_ms")]
    pub delete_delay_ms: u64,
    #[serde(default = "default_global_hotkey")]
    pub global_hotkey: String,
    #[serde(default = "default_map_mode_hotkey")]
    pub map_mode_hotkey: String,
    #[serde(default = "default_click_through_hotkey")]
    pub click_through_hotkey: String,
    #[serde(default = "default_spotlight_hotkey")]
    pub spotlight_hotkey: String,
    #[serde(default)]
    pub ocr_enabled: bool,
    #[serde(default = "default_ocr_hotkey")]
    pub ocr_hotkey: String,
    #[serde(default = "default_ocr_toast_duration_sec")]
    pub ocr_toast_duration_sec: u32,
    #[serde(default)]
    pub always_on_top: bool,
    #[serde(default)]
    pub compact_mode: bool,
    #[serde(default)]
    pub map_mode: bool,
    #[serde(default)]
    pub game_mode_enabled: bool,
    #[serde(default)]
    pub auto_game_mode_on_minimize: bool,
    #[serde(default)]
    pub auto_game_mode_on_raid: bool,
    #[serde(default = "default_map_opacity")]
    pub map_opacity: f64,
    #[serde(default)]
    pub map_fade_markers: bool,
    #[serde(default)]
    pub map_use_tiles: bool,
    #[serde(default)]
    pub map_layers: MapLayerVisibility,
    #[serde(default = "default_scav_layers")]
    pub map_layers_scav: MapLayerVisibility,
    #[serde(default = "default_true")]
    pub auto_center: bool,
    #[serde(default = "default_true")]
    pub auto_floor: bool,
    #[serde(default = "default_player_level")]
    pub player_level: i32,
    #[serde(default = "default_true")]
    pub auto_map_mode_on_raid: bool,
    #[serde(default = "default_true")]
    pub auto_click_through_in_map_mode: bool,
    #[serde(default = "default_true")]
    pub auto_hide_on_raid_end: bool,
    #[serde(default = "default_true")]
    pub auto_open_on_raid_start: bool,
    #[serde(default = "default_true")]
    pub auto_sync_quests_from_logs: bool,
    #[serde(default = "default_true")]
    pub sync_quests_on_screenshot: bool,
    #[serde(default = "default_true")]
    pub auto_filter_extracts_by_side: bool,
    #[serde(default = "default_true")]
    pub auto_exfil_ocr_on_screenshot: bool,
    /// v0.7.6: temporary full-screen Map Mode by holding a physical key (default `H` / `Р`).
    #[serde(default = "default_true")]
    pub map_hold_enabled: bool,
    #[serde(default = "default_map_hold_key_scan")]
    pub map_hold_key_scan: u16,
    #[serde(default = "default_map_hold_delay_ms")]
    pub map_hold_delay_ms: u32,
    #[serde(default)]
    pub map_pin_button: MapPinButton,
    #[serde(default)]
    pub normal_window_bounds: Option<WindowBounds>,
    #[serde(default)]
    pub map_mode_window_bounds: Option<WindowBounds>,
    /// v0.6.3: trader loyalty levels by RU trader name («Прапор» → 1..4) for the weapon
    /// auto-builder. Missing traders are treated as LL4 on the frontend.
    #[serde(default)]
    pub trader_levels: HashMap<String, u32>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            eft_logs_dir: default_eft_logs_dir(),
            screenshots_dir: String::new(),
            auto_clean_screenshots: false,
            cleanup_folder: String::new(),
            delete_to_trash: true,
            delete_delay_ms: default_delete_delay_ms(),
            global_hotkey: default_global_hotkey(),
            map_mode_hotkey: default_map_mode_hotkey(),
            click_through_hotkey: default_click_through_hotkey(),
            spotlight_hotkey: default_spotlight_hotkey(),
            ocr_enabled: false,
            ocr_hotkey: default_ocr_hotkey(),
            ocr_toast_duration_sec: default_ocr_toast_duration_sec(),
            always_on_top: false,
            compact_mode: false,
            map_mode: false,
            game_mode_enabled: false,
            auto_game_mode_on_minimize: false,
            auto_game_mode_on_raid: false,
            map_opacity: default_map_opacity(),
            map_fade_markers: false,
            map_use_tiles: false,
            map_layers: MapLayerVisibility::default(),
            map_layers_scav: default_scav_layers(),
            auto_center: true,
            auto_floor: true,
            player_level: default_player_level(),
            auto_map_mode_on_raid: true,
            auto_click_through_in_map_mode: true,
            auto_hide_on_raid_end: true,
            auto_open_on_raid_start: true,
            auto_sync_quests_from_logs: true,
            sync_quests_on_screenshot: true,
            auto_filter_extracts_by_side: true,
            auto_exfil_ocr_on_screenshot: true,
            map_hold_enabled: true,
            map_hold_key_scan: DEFAULT_HOLD_SCAN,
            map_hold_delay_ms: DEFAULT_HOLD_DELAY_MS,
            map_pin_button: MapPinButton::Left,
            normal_window_bounds: None,
            map_mode_window_bounds: None,
            trader_levels: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSlot {
    pub profile_id: String,
    pub wipe: u32,
}

impl ProfileSlot {
    fn dir(&self) -> std::io::Result<String> {
        if self.wipe < 20000101 || chrono::NaiveDate::parse_from_str(&self.wipe.to_string(), "%Y%m%d").is_err()
            || !crate::logs::re_hex24().is_match(&self.profile_id) {
            return Err(std::io::Error::other("Некорректный профиль PvE"));
        }
        Ok(format!("profiles/{}/{}", self.profile_id, self.wipe))
    }

    fn file(&self) -> std::io::Result<String> {
        Ok(format!("{}/quest_progress.json", self.dir()?))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuestProgress {
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub fork_choices: HashMap<String, String>,
    #[serde(default, skip_serializing_if="HashMap::is_empty")]
    pub fork_conflict_sources: HashMap<String,String>,
    pub player_level: i32,
    #[serde(default)]
    pub active_quest_ids: Vec<String>,
    #[serde(default)]
    pub completed_quest_ids: Vec<String>,
    #[serde(default)]
    pub completed_objective_ids: Vec<String>,
    #[serde(default)]
    pub locked_override_ids: Vec<String>,
    #[serde(default)]
    pub last_pve_profile_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile_slot: Option<ProfileSlot>,
}

/// The original profile has no slot, but an import can change its owner.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StockScope {
    pub slot: Option<ProfileSlot>,
    pub legacy_profile_id: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq)]
pub struct ItemCount {
    pub fir: u32,
    pub regular: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CountField {
    Fir,
    Regular,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub enum CountEdit {
    #[serde(rename = "+1")]
    Increment,
    #[serde(rename = "-1")]
    Decrement,
    #[serde(untagged)]
    Set(u32),
}

pub type ItemStock = HashMap<String, ItemCount>;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NeededPreferences {
    pub levels: HashMap<String, u8>,
    pub choices: HashMap<String, String>,
}

fn valid_id(id: &str) -> bool {
    !id.trim().is_empty()
        && id.chars().count() <= 128
        && !matches!(id, "__proto__" | "prototype" | "constructor")
        && !id.chars().any(char::is_control)
}

impl NeededPreferences {
    fn validate(&self) -> std::io::Result<()> {
        if self.levels.iter().any(|(key, level)| !valid_id(key) || *level > 3) {
            return Err(std::io::Error::other("Некорректный модуль или уровень Убежища"));
        }
        for (key, choice) in &self.choices {
            let ids: Vec<String> = serde_json::from_str(key).map_err(|_| std::io::Error::other("Некорректная цель"))?;
            if ids.len() < 3 || ids.iter().any(|id| !valid_id(id)) || (!choice.is_empty() && !ids[1..].contains(choice)) {
                return Err(std::io::Error::other("Некорректная альтернатива квеста"));
            }
        }
        Ok(())
    }
}

pub const MAX_PROGRESS_SNAPSHOTS: usize = 10;
const MAX_SNAPSHOT_REASON_CHARS: usize = 120;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProgressSnapshotInfo {
    pub id: String,
    pub created_at: String,
    pub player_level: i32,
    pub quest_count: usize,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ProgressSnapshotRecord {
    id: String,
    created_at: String,
    player_level: i32,
    quest_count: usize,
    reason: String,
    progress: QuestProgress,
}

impl ProgressSnapshotRecord {
    fn info(&self) -> ProgressSnapshotInfo {
        ProgressSnapshotInfo {
            id: self.id.clone(),
            created_at: self.created_at.clone(),
            player_level: self.player_level,
            quest_count: self.quest_count,
            reason: self.reason.clone(),
        }
    }
}

fn snapshot_quest_count(progress: &QuestProgress) -> usize {
    let mut ids: std::collections::HashSet<&str> = progress.active_quest_ids.iter().map(String::as_str).collect();
    ids.extend(progress.completed_quest_ids.iter().map(String::as_str));
    ids.len()
}

fn snapshot_reason(reason: &str) -> String {
    let cleaned: String = reason.trim().chars().take(MAX_SNAPSHOT_REASON_CHARS).collect();
    if cleaned.is_empty() { "Вручную".into() } else { cleaned }
}

fn next_snapshot_id() -> String {
    static SNAPSHOT_SEQ: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_nanos()).unwrap_or(0);
    let seq = SNAPSHOT_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{nanos:x}-{seq:x}")
}

fn preserve_corrupt_file(target: &Path) -> std::io::Result<()> {
    let file_name = target.file_name().and_then(|s| s.to_str()).unwrap_or("corrupt.json");
    let pid = std::process::id();
    let mut backup = target.with_file_name(format!("{file_name}.corrupt-{}-{pid}.bak", next_snapshot_id()));
    while backup.exists() {
        backup = target.with_file_name(format!("{file_name}.corrupt-{}-{pid}.bak", next_snapshot_id()));
    }
    match std::fs::rename(target, &backup) {
        Ok(()) => {
            tracing::warn!(
                target = %target.display(),
                backup = %backup.display(),
                "Повреждённый JSON перенесён в резервную копию"
            );
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

pub const MAX_RAID_HISTORY: usize = 100;

/// A compact local record of one finished PvE raid. Started/ended timestamps
/// are local RFC3339 strings; `outcome` is derived from the log end reason.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RaidRecord {
    pub id: String,
    pub map_key: String,
    #[serde(default)]
    pub raw_map: Option<String>,
    #[serde(default)]
    pub side: RaidSide,
    pub started_at: String,
    pub ended_at: String,
    pub duration_secs: u32,
    pub outcome: String,
    #[serde(default)]
    pub end_reason: String,
    #[serde(default)]
    pub quests_completed: Vec<String>,
    #[serde(default)]
    pub quests_started: Vec<String>,
    #[serde(default)]
    pub quests_failed: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CacheKind {
    Market,
    Weapons,
    Tasks,
}

impl CacheKind {
    fn file_name(self) -> &'static str {
        match self {
            Self::Market => "market_cache.json",
            Self::Weapons => "weapon_catalog.json",
            Self::Tasks => "catalog_cache.json",
        }
    }
}

/// Metadata of the last successful write and the last sync attempt for one
/// catalog cache. Kept in a separate file so existing cache schemas stay valid.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogFreshnessMeta {
    #[serde(default)]
    pub last_success_at: Option<String>,
    #[serde(default)]
    pub last_attempt_at: Option<String>,
    #[serde(default)]
    pub last_attempt_failed: bool,
    #[serde(default)]
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogMeta {
    #[serde(default)]
    pub market: CatalogFreshnessMeta,
    #[serde(default)]
    pub weapons: CatalogFreshnessMeta,
    #[serde(default)]
    pub tasks: CatalogFreshnessMeta,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogFreshnessEntry {
    /// `fresh` | `stale` | `offline` | `missing` (computed on the backend).
    pub state: String,
    #[serde(default)]
    pub last_success_at: Option<String>,
    #[serde(default)]
    pub last_attempt_at: Option<String>,
    #[serde(default)]
    pub last_attempt_failed: bool,
    #[serde(default)]
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogFreshness {
    pub market: CatalogFreshnessEntry,
    pub weapons: CatalogFreshnessEntry,
    pub tasks: CatalogFreshnessEntry,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuestPinOverride {
    pub task_id: String,
    pub objective_id: String,
    pub map_key: String,
    #[serde(default)]
    pub floor_name: Option<String>,
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UserMarker {
    pub id: String,
    pub map_key: String,
    #[serde(default)]
    pub floor_name: Option<String>,
    pub title: String,
    #[serde(default)]
    pub note: String,
    pub color: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CultistCircleState {
    #[serde(default)]
    pub used_recipe_ids: Vec<String>,
    #[serde(default)]
    pub amulet_enabled: bool,
    #[serde(default)]
    pub hideout_management_level: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedWeaponBuild {
    pub id: String,
    pub name: String,
    pub weapon_id: String,
    #[serde(default)]
    pub ammo_id: Option<String>,
    #[serde(default)]
    pub slots: HashMap<String, String>,
    pub updated_at: String,
}

// Several watchers may open separate AppStorage handles for the same root.
// The desktop application owns one active account store per process.
static RAID_WRITER: std::sync::Mutex<()> = std::sync::Mutex::new(());
static CATALOG_META_WRITER: std::sync::Mutex<()> = std::sync::Mutex::new(());
const OCR_DICTIONARY: &str = "ocr_overrides.json";

#[derive(Default)]
struct SettingsCache {
    version: u64,
    value: Option<Arc<AppSettings>>,
}

struct StockCache {
    rel: String,
    owner: String,
    token: String,
    stamp: (u64, SystemTime),
    owners: HashMap<String, ItemStock>,
}

pub struct AppStorage {
    root: PathBuf,
    progress_generation: AtomicU64,
    settings_writer: std::sync::Mutex<()>,
    settings_cache: RwLock<SettingsCache>,
    stock_cache: Mutex<Option<StockCache>>,
    #[cfg(test)]
    settings_reads: AtomicU64,
    #[cfg(test)]
    scoped_file_reads: AtomicU64,
}

impl AppStorage {
    pub fn new(root: impl Into<PathBuf>) -> std::io::Result<Self> {
        let root = root.into();
        std::fs::create_dir_all(&root)?;
        std::fs::create_dir_all(root.join("cache"))?;
        Ok(Self {
            root,
            progress_generation: AtomicU64::new(0),
            settings_writer: std::sync::Mutex::new(()),
            settings_cache: RwLock::new(SettingsCache::default()),
            stock_cache: Mutex::new(None),
            #[cfg(test)]
            settings_reads: AtomicU64::new(0),
            #[cfg(test)]
            scoped_file_reads: AtomicU64::new(0),
        })
    }

    #[cfg(test)]
    fn settings_reads_for_test(&self) -> u64 {
        self.settings_reads.load(Ordering::Relaxed)
    }

    #[cfg(test)]
    fn scoped_file_reads_for_test(&self) -> u64 {
        self.scoped_file_reads.load(Ordering::Relaxed)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn cache_dir(&self) -> PathBuf {
        self.root.join("cache")
    }

    fn write_json_atomic<T: Serialize>(&self, rel: &str, value: &T) -> std::io::Result<()> {
        let target = self.root.join(rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        use std::io::{BufWriter, Write};
        let mut tmp = tempfile::NamedTempFile::new_in(target.parent().unwrap_or(&self.root))?;
        {
            let mut out = BufWriter::new(tmp.as_file_mut());
            serde_json::to_writer_pretty(&mut out, value).map_err(std::io::Error::other)?;
            out.flush()?;
        }
        tmp.as_file().sync_all()?;
        // Same-volume replace; never remove the last valid file before committing.
        tmp.persist(&target).map_err(|err| err.error)?;
        Ok(())
    }

    pub fn load_settings(&self) -> AppSettings {
        self.settings_snapshot().as_ref().clone()
    }

    /// Shared read-only snapshot for hot paths such as resize and map-hold sync.
    pub fn settings_snapshot(&self) -> Arc<AppSettings> {
        let version = {
            let guard = self.settings_cache.read().unwrap_or_else(|e| e.into_inner());
            if let Some(settings) = guard.value.as_ref() {
                return Arc::clone(settings);
            }
            guard.version
        };
        let fresh = match self.read_settings() {
            Ok(settings) => Arc::new(settings),
            // Do not cache transient I/O or JSON parse errors as defaults; the next
            // read will recover once settings.json becomes readable again.
            Err(_) => return Arc::new(AppSettings::default()),
        };
        let mut guard = self.settings_cache.write().unwrap_or_else(|e| e.into_inner());
        if let Some(existing) = guard.value.as_ref() {
            return Arc::clone(existing);
        }
        if guard.version == version {
            guard.value = Some(Arc::clone(&fresh));
        }
        fresh
    }

    fn read_settings(&self) -> std::io::Result<AppSettings> {
        #[cfg(test)]
        self.settings_reads.fetch_add(1, Ordering::Relaxed);
        let mut s: AppSettings = match std::fs::read(self.root.join("settings.json")) {
            Ok(raw) => serde_json::from_slice(&raw).map_err(std::io::Error::other)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => AppSettings::default(),
            Err(e) => return Err(e),
        };
        s.auto_clean_screenshots &= !s.cleanup_folder.is_empty() && s.cleanup_folder == s.screenshots_dir;
        Ok(s)
    }

    pub fn change_settings<T>(&self, change: impl FnOnce(AppSettings) -> Result<T, String>) -> Result<T, String> {
        let _guard = self.settings_writer.lock().map_err(|_| "Блокировка настроек недоступна")?;
        change(self.read_settings().map_err(|e| format!("settings.json — {e}"))?)
    }

    pub fn update_settings(&self, change: impl FnOnce(&mut AppSettings)) -> Result<AppSettings, String> {
        self.change_settings(|mut s| {
            change(&mut s);
            self.save_settings(&s).map_err(|e| e.to_string())?;
            Ok(s)
        })
    }

    pub fn save_settings(&self, s: &AppSettings) -> std::io::Result<()> {
        match self.write_json_atomic("settings.json", s) {
            Ok(()) => {
                let mut normalized = s.clone();
                normalized.auto_clean_screenshots &=
                    !normalized.cleanup_folder.is_empty() && normalized.cleanup_folder == normalized.screenshots_dir;
                let mut guard = self.settings_cache.write().unwrap_or_else(|e| e.into_inner());
                guard.version = guard.version.wrapping_add(1);
                guard.value = Some(Arc::new(normalized));
                Ok(())
            }
            Err(err) => {
                let mut guard = self.settings_cache.write().unwrap_or_else(|e| e.into_inner());
                guard.version = guard.version.wrapping_add(1);
                guard.value = None;
                Err(err)
            }
        }
    }

    fn selected_slot(&self) -> std::io::Result<Option<ProfileSlot>> {
        match std::fs::read(self.root.join("quest_profile.json")) {
            Ok(raw) => serde_json::from_slice(&raw).map_err(std::io::Error::other),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    fn progress_file(slot: Option<&ProfileSlot>) -> std::io::Result<String> {
        slot.map_or_else(|| Ok("quest_progress.json".into()), ProfileSlot::file)
    }

    // Every handle and process uses this same file. Do not lock the JSON
    // itself: an atomic replacement would leave the lock on the old file.
    fn lock_progress(&self) -> std::io::Result<std::fs::File> {
        self.lock_file(".progress.guard")
    }

    fn lock_file(&self, name: &str) -> std::io::Result<std::fs::File> {
        let guard = Self::open_guard_with_retry(&self.root.join(name))?;
        guard.lock()?;
        Ok(guard)
    }

    fn open_guard_with_retry(path: &Path) -> std::io::Result<std::fs::File> {
        // On Windows, threads racing to create the same missing guard file
        // can transiently get ERROR_ACCESS_DENIED from OPEN_ALWAYS. The happy
        // path is still a single open; only that rare failure retries.
        const ATTEMPTS: u32 = 5;
        let mut delay = Duration::from_millis(1);
        let mut last = None;
        for attempt in 0..ATTEMPTS {
            let opened = std::fs::File::options().read(true).write(true).create(true).truncate(false)
                .open(path);
            match opened {
                Ok(file) => return Ok(file),
                Err(err) if Self::is_transient_guard_open_error(&err) => {
                    last = Some(err);
                    if attempt + 1 < ATTEMPTS {
                        std::thread::sleep(delay);
                        delay = (delay * 2).min(Duration::from_millis(16));
                    }
                }
                Err(err) => return Err(err),
            }
        }
        Err(last.unwrap_or_else(|| std::io::Error::other("guard file is unavailable")))
    }

    fn is_transient_guard_open_error(err: &std::io::Error) -> bool {
        cfg!(windows) && (err.kind() == std::io::ErrorKind::PermissionDenied
            || matches!(err.raw_os_error(), Some(5 | 32)))
    }

    fn read_locked_overrides(&self) -> std::io::Result<Vec<OcrOverride>> {
        use std::io::{ErrorKind, Read};
        let path = self.root.join(OCR_DICTIONARY);
        let file = match std::fs::File::open(&path) {
            Ok(file) => file,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(err) => return Err(err),
        };
        let mut bytes = Vec::new();
        file.take((MAX_OCR_BYTES + 1) as u64).read_to_end(&mut bytes)?;
        if bytes.len() <= MAX_OCR_BYTES {
            if let Ok(rules) = serde_json::from_slice::<Vec<OcrOverride>>(&bytes) {
                if validate_overrides(&rules).is_ok() {
                    return Ok(rules);
                }
            }
        }
        preserve_corrupt_file(&path)?;
        Ok(Vec::new())
    }

    pub fn read_ocr_overrides(&self) -> std::io::Result<Vec<OcrOverride>> {
        let _guard = self.lock_file(".ocr.guard")?;
        self.read_locked_overrides()
    }

    pub fn save_ocr_overrides(
        &self, overrides: &[OcrOverride], previous: &[OcrOverride],
    ) -> std::io::Result<Vec<OcrOverride>> {
        let _guard = self.lock_file(".ocr.guard")?;
        let mut rules = self.read_locked_overrides()?;
        // Compare only the rows being edited. Other windows may have inserted,
        // deleted or reordered unrelated rows since the editor opened.
        let mut insert = rules.len();
        for old in previous {
            let index = rules.iter().position(|row| row == old).ok_or_else(||
                std::io::Error::other("Правило OCR уже изменено. Откройте словарь заново."))?;
            rules.remove(index);
            insert = insert.min(index);
        }
        if overrides.len() > 500 - rules.len() {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput,
                "В словаре допускается до 500 исправлений"));
        }
        rules.splice(insert..insert, overrides.iter().cloned());
        validate_overrides(&rules)
            .map_err(|message| std::io::Error::new(std::io::ErrorKind::InvalidInput, message))?;
        self.write_json_atomic(OCR_DICTIONARY, &rules)?;
        Ok(rules)
    }

    // Hold lock_progress from the owner check through the atomic replacement.
    // A legacy owner comes from imported JSON and must never form a path.
    fn resolve_scoped(&self, scope: &StockScope, file: &str) -> std::io::Result<(String, String)> {
        let slot = self.selected_slot()?;
        let legacy = if slot.is_none() { self.read_slot(None)?.last_pve_profile_id } else { None };
        if scope.slot != slot || scope.legacy_profile_id != legacy {
            return Err(std::io::Error::other("Сменился профиль или вайп. Откройте схрон заново."));
        }
        let rel = match slot {
            Some(slot) => format!("{}/{file}", slot.dir()?),
            None => file.into(),
        };
        let owner = legacy.map(|id| format!("profile:{id}")).unwrap_or_default();
        Ok((rel, owner))
    }

    fn read_owners_file<T: serde::de::DeserializeOwned>(
        &self, rel: &str,
    ) -> std::io::Result<HashMap<String, T>> {
        #[cfg(test)]
        self.scoped_file_reads.fetch_add(1, Ordering::Relaxed);
        let path = self.root.join(rel);
        let bytes = match std::fs::read(&path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(HashMap::new()),
            Err(e) => return Err(e),
        };
        match serde_json::from_slice(&bytes) {
            Ok(owners) => Ok(owners),
            Err(_) => {
                preserve_corrupt_file(&path)?;
                let mut cache = self.stock_cache.lock().unwrap_or_else(|e| e.into_inner());
                *cache = None;
                Ok(HashMap::new())
            }
        }
    }

    fn load_scoped<T: serde::de::DeserializeOwned>(
        &self, scope: &StockScope, file: &str,
    ) -> std::io::Result<(String, String, HashMap<String, T>)> {
        let (rel, owner) = self.resolve_scoped(scope, file)?;
        let owners = self.read_owners_file(&rel)?;
        Ok((rel, owner, owners))
    }

    fn guard_token(guard: &std::fs::File) -> Option<String> {
        use std::io::{Read, Seek, SeekFrom};
        let mut file = guard;
        file.seek(SeekFrom::Start(0)).ok()?;
        let mut raw = Vec::with_capacity(64);
        file.take(128).read_to_end(&mut raw).ok()?;
        String::from_utf8(raw)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    }

    fn bump_guard_token(guard: &std::fs::File) -> std::io::Result<String> {
        use std::io::{Seek, SeekFrom, Write};
        let token = format!("{}-{}", next_snapshot_id(), std::process::id());
        let mut file = guard;
        file.seek(SeekFrom::Start(0))?;
        file.set_len(0)?;
        file.write_all(token.as_bytes())?;
        file.flush()?;
        Ok(token)
    }

    fn file_stamp(path: &Path) -> Option<(u64, SystemTime)> {
        let meta = std::fs::metadata(path).ok()?;
        Some((meta.len(), meta.modified().ok()?))
    }

    pub fn read_item_stock(&self, scope: &StockScope) -> std::io::Result<ItemStock> {
        let guard = self.lock_progress()?;
        let (rel, owner, mut owners) = self.load_scoped(scope, "item_stock.json")?;
        let path = self.root.join(&rel);
        let token = Self::guard_token(&guard);
        let stamp = Self::file_stamp(&path);
        let mut cache = self.stock_cache.lock().unwrap_or_else(|e| e.into_inner());
        if let (Some(token), Some(stamp)) = (token, stamp) {
            *cache = Some(StockCache {
                rel,
                owner: owner.clone(),
                token,
                stamp,
                owners: owners.clone(),
            });
        } else {
            *cache = None;
        }
        Ok(owners.remove(&owner).unwrap_or_default())
    }

    pub fn read_needed_preferences(&self, scope: &StockScope) -> std::io::Result<NeededPreferences> {
        let _guard = self.lock_progress()?;
        let (_, owner, mut owners) = self.load_scoped::<NeededPreferences>(scope, "needed_preferences.json")?;
        let prefs = owners.remove(&owner).unwrap_or_default();
        prefs.validate()?;
        Ok(prefs)
    }

    pub fn save_needed_preferences(
        &self, scope: &StockScope, edit: NeededPreferences,
    ) -> std::io::Result<NeededPreferences> {
        edit.validate()?;
        let _guard = self.lock_progress()?;
        let (rel, owner, mut owners) = self.load_scoped::<NeededPreferences>(scope, "needed_preferences.json")?;
        for prefs in owners.values() { prefs.validate()?; }
        // Apply only the changed fields to the latest data. A preset is one atomic edit.
        let prefs = owners.entry(owner.clone()).or_default();
        for (id, level) in edit.levels {
            if level == 0 { prefs.levels.remove(&id); } else { prefs.levels.insert(id, level); }
        }
        for (key, item) in edit.choices {
            if item.is_empty() { prefs.choices.remove(&key); } else { prefs.choices.insert(key, item); }
        }
        self.write_json_atomic(&rel, &owners)?;
        Ok(owners.remove(&owner).unwrap_or_default())
    }

    pub fn save_item_count(
        &self, scope: &StockScope, item_id: &str, field: CountField, edit: CountEdit,
    ) -> std::io::Result<ItemCount> {
        if item_id.trim().is_empty() {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "Не указан ID предмета"));
        }
        if !valid_id(item_id) {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "Некорректный ID предмета"));
        }
        let guard = self.lock_progress()?;
        let (rel, owner) = self.resolve_scoped(scope, "item_stock.json")?;
        let path = self.root.join(&rel);
        let token = Self::guard_token(&guard);
        let cached = {
            let mut cache = self.stock_cache.lock().unwrap_or_else(|e| e.into_inner());
            let hit = token.as_deref().is_some_and(|tok| {
                cache.as_ref().is_some_and(|entry| {
                    entry.rel == rel
                        && entry.owner == owner
                        && entry.token == tok
                        && Self::file_stamp(&path) == Some(entry.stamp)
                })
            });
            let entry = cache.take();
            if hit { entry } else { None }
        };
        let mut owners = match cached {
            Some(entry) => entry.owners,
            None => self.read_owners_file::<ItemStock>(&rel)?,
        };
        let stock = owners.entry(owner.clone()).or_default();
        let mut count = stock.get(item_id).copied().unwrap_or_default();
        let value = match field {
            CountField::Fir => &mut count.fir,
            CountField::Regular => &mut count.regular,
        };
        *value = match edit {
            CountEdit::Set(n) => n,
            CountEdit::Increment => value.saturating_add(1),
            CountEdit::Decrement => value.saturating_sub(1),
        };
        if count == ItemCount::default() {
            stock.remove(item_id);
        } else {
            stock.insert(item_id.to_string(), count);
        }
        // Bump the shared token before the atomic replace: a crash in between only
        // causes a cache miss for other handles, never a stale read.
        let next_token = Self::bump_guard_token(&guard)?;
        self.write_json_atomic(&rel, &owners)?;
        if let Some(stamp) = Self::file_stamp(&path) {
            let mut cache = self.stock_cache.lock().unwrap_or_else(|e| e.into_inner());
            *cache = Some(StockCache { rel, owner, token: next_token, stamp, owners });
        }
        Ok(count)
    }

    fn snapshots_file(slot: Option<&ProfileSlot>) -> std::io::Result<String> {
        match slot {
            Some(slot) => Ok(format!("{}/progress_snapshots.json", slot.dir()?)),
            None => Ok("progress_snapshots.json".into()),
        }
    }

    fn read_snapshots(&self, slot: Option<&ProfileSlot>) -> std::io::Result<Vec<ProgressSnapshotRecord>> {
        let rel = Self::snapshots_file(slot)?;
        let target = self.root.join(rel);
        let bytes = match std::fs::read(&target) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        match serde_json::from_slice(&bytes) {
            Ok(records) => Ok(records),
            Err(_) => {
                // Keep an unreadable history for manual recovery, but do not let it
                // block snapshots, imports, profile switches or log rescans forever.
                preserve_corrupt_file(&target)?;
                Ok(Vec::new())
            }
        }
    }

    /// Reads the progress to be backed up before a risky operation. A malformed
    /// file is copied aside byte-for-byte and skipped instead of blocking import,
    /// rollback or switching away from the damaged profile.
    fn current_for_snapshot(&self, slot: Option<&ProfileSlot>) -> std::io::Result<Option<QuestProgress>> {
        match self.read_slot(slot.cloned()) {
            Ok(progress) => Ok(Some(progress)),
            Err(err) if err.kind() == std::io::ErrorKind::InvalidData => {
                let target = self.root.join(Self::progress_file(slot)?);
                let bytes = std::fs::read(&target)?;
                let file_name = target.file_name().and_then(|s| s.to_str()).unwrap_or("quest_progress.json");
                let backup = target.with_file_name(format!("{file_name}.corrupt-{}.bak", next_snapshot_id()));
                std::fs::write(&backup, &bytes)?;
                Ok(None)
            }
            Err(err) => Err(err),
        }
    }

    /// Caller must hold the file returned by `lock_progress`.
    fn push_snapshot_locked(
        &self,
        slot: Option<&ProfileSlot>,
        progress: &QuestProgress,
        reason: &str,
    ) -> std::io::Result<ProgressSnapshotInfo> {
        let mut records = self.read_snapshots(slot)?;
        let record = ProgressSnapshotRecord {
            id: next_snapshot_id(),
            created_at: chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, false),
            player_level: progress.player_level.max(1),
            quest_count: snapshot_quest_count(progress),
            reason: snapshot_reason(reason),
            progress: progress.clone(),
        };
        let info = record.info();
        records.push(record);
        if records.len() > MAX_PROGRESS_SNAPSHOTS {
            let excess = records.len() - MAX_PROGRESS_SNAPSHOTS;
            records.drain(0..excess);
        }
        self.write_json_atomic(&Self::snapshots_file(slot)?, &records)?;
        Ok(info)
    }

    pub fn create_progress_snapshot(&self, reason: &str) -> std::io::Result<ProgressSnapshotInfo> {
        let _guard = self.lock_progress()?;
        let slot = self.selected_slot()?;
        let progress = self.read_slot(slot.clone())?;
        self.push_snapshot_locked(slot.as_ref(), &progress, reason)
    }

    pub fn list_progress_snapshots(&self) -> std::io::Result<Vec<ProgressSnapshotInfo>> {
        let _guard = self.lock_progress()?;
        let slot = self.selected_slot()?;
        let records = self.read_snapshots(slot.as_ref())?;
        Ok(records.into_iter().rev().map(|record| record.info()).collect())
    }

    pub fn restore_progress_snapshot(&self, snapshot_id: &str, confirmed: bool)
        -> std::io::Result<QuestProgress> {
        if !confirmed {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Откат прогресса требует подтверждения",
            ));
        }
        let _guard = self.lock_progress()?;
        let slot = self.selected_slot()?;
        let records = self.read_snapshots(slot.as_ref())?;
        let record = records.into_iter().rev().find(|r| r.id == snapshot_id)
            .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "Снимок прогресса не найден"))?;
        // Keep the state being replaced so the rollback itself can be undone.
        if let Some(current) = self.current_for_snapshot(slot.as_ref())? {
            self.push_snapshot_locked(slot.as_ref(), &current, "Перед откатом")?;
        }
        let mut restored = record.progress;
        restored.player_level = restored.player_level.max(1);
        restored.profile_slot = slot.clone();
        if let Some(owner) = &slot {
            restored.last_pve_profile_id = Some(owner.profile_id.clone());
        }
        self.write_json_atomic(&Self::progress_file(slot.as_ref())?, &restored)?;
        self.invalidate_scans();
        Ok(restored)
    }

    fn raid_history_file(slot: Option<&ProfileSlot>) -> std::io::Result<String> {
        match slot {
            Some(slot) => Ok(format!("{}/raid_history.json", slot.dir()?)),
            None => Ok("raid_history.json".into()),
        }
    }

    fn read_raid_records(&self, slot: Option<&ProfileSlot>) -> std::io::Result<Vec<RaidRecord>> {
        let target = self.root.join(Self::raid_history_file(slot)?);
        let bytes = match std::fs::read(&target) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        match serde_json::from_slice(&bytes) {
            Ok(records) => Ok(records),
            Err(_) => {
                // Keep an unreadable history for manual recovery without
                // blocking new raids from being recorded.
                let file_name = target.file_name().and_then(|s| s.to_str()).unwrap_or("raid_history.json");
                let backup = target.with_file_name(format!("{file_name}.corrupt-{}.bak", next_snapshot_id()));
                match std::fs::rename(&target, &backup) {
                    Ok(()) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(e),
                }
                Ok(Vec::new())
            }
        }
    }

    /// Newest first, limited to `MAX_RAID_HISTORY` records of the active profile.
    pub fn list_raid_history(&self) -> std::io::Result<Vec<RaidRecord>> {
        let slot = self.selected_slot()?;
        let mut records = self.read_raid_records(slot.as_ref())?;
        records.reverse();
        Ok(records)
    }

    pub fn annotate_raid(&self, scope: &StockScope, id: &str, note: String, tags: Vec<String>) -> std::io::Result<()> {
        if note.chars().count() > 1000 || tags.len() > 8 || tags.iter().any(|s| s.trim().is_empty() || s.chars().count() > 32) {
            return Err(std::io::Error::other("Заметка или теги слишком длинные"));
        }
        let _profile = self.lock_progress()?;
        let _raid = RAID_WRITER.lock().map_err(|_| std::io::Error::other("raid history lock"))?;
        self.resolve_scoped(scope, "raid_history.json")?;
        let mut records = self.read_raid_records(scope.slot.as_ref())?;
        let row = records.iter_mut().find(|r| r.id == id).ok_or_else(|| std::io::Error::other("Рейд больше не в истории"))?;
        row.note = note; row.tags = tags;
        self.write_json_atomic(&Self::raid_history_file(scope.slot.as_ref())?, &records)
    }

    /// Appends one finished raid to the active profile with rotation. Returns
    /// the updated history (newest first) so callers can publish it directly.
    pub fn append_raid_record(&self, record: &RaidRecord) -> std::io::Result<Vec<RaidRecord>> {
        let slot = self.selected_slot()?;
        self.append_raid_record_for(slot.as_ref(), record)
    }

    /// Appends a raid to an explicitly resolved profile slot. The selected
    /// slot is re-checked under the writer lock so a concurrent profile switch
    /// cannot route an old raid into the newly selected profile. `None` is the
    /// legacy root profile (`raid_history.json` in the data root).
    pub fn append_raid_record_for(
        &self,
        slot: Option<&ProfileSlot>,
        record: &RaidRecord,
    ) -> std::io::Result<Vec<RaidRecord>> {
        let _guard = RAID_WRITER.lock().map_err(|_| std::io::Error::other("raid history lock"))?;
        let selected = self.selected_slot()?;
        if selected.as_ref() != slot {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Профиль сменился до сохранения истории рейда",
            ));
        }
        let mut records = self.read_raid_records(slot)?;
        records.push(record.clone());
        if records.len() > MAX_RAID_HISTORY {
            let excess = records.len() - MAX_RAID_HISTORY;
            records.drain(0..excess);
        }
        self.write_json_atomic(&Self::raid_history_file(slot)?, &records)?;
        records.reverse();
        Ok(records)
    }

    fn read_slot(&self, slot: Option<ProfileSlot>) -> std::io::Result<QuestProgress> {
        let rel = Self::progress_file(slot.as_ref())?;
        let mut p: QuestProgress = match std::fs::read(self.root.join(rel)) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => QuestProgress::default(),
            Err(e) => return Err(e),
        };
        p.player_level = p.player_level.max(1);
        if let Some(ref owner) = slot {
            p.last_pve_profile_id = Some(owner.profile_id.clone());
        }
        p.profile_slot = slot;
        p.reconcile_forks("ранее сохранённый прогресс");
        Ok(p)
    }

    pub fn read_progress(&self) -> std::io::Result<QuestProgress> {
        self.read_slot(self.selected_slot()?)
    }

    pub fn generation(&self) -> u64 {
        self.progress_generation.load(Ordering::Acquire)
    }

    pub fn invalidate_scans(&self) {
        self.progress_generation.fetch_add(1, Ordering::AcqRel);
    }

    pub fn list_profile_slots(&self) -> std::io::Result<Vec<ProfileSlot>> {
        let mut slots = Vec::new();
        let root = self.root.join("profiles");
        if root.try_exists()? {
            for profile in std::fs::read_dir(root)? {
                let profile = profile?;
                let id = profile.file_name().to_string_lossy().into_owned();
                if !profile.file_type()?.is_dir() || !crate::logs::re_hex24().is_match(&id) { continue; }
                for folder in std::fs::read_dir(profile.path())? {
                    let folder = folder?;
                    let Ok(wipe) = folder.file_name().to_string_lossy().parse::<u32>() else { continue; };
                    let slot = ProfileSlot { profile_id: id.clone(), wipe };
                    if slot.file().is_ok() && (folder.path().join("quest_progress.json").is_file()
                        || folder.path().join("item_stock.json").is_file()
                        || folder.path().join("needed_preferences.json").is_file()) {
                        slots.push(slot);
                    }
                }
            }
        }
        if let Some(current) = self.selected_slot()? {
            if !slots.contains(&current) { slots.push(current); }
        }
        slots.sort_by(|a, b| a.profile_id.cmp(&b.profile_id).then(b.wipe.cmp(&a.wipe)));
        Ok(slots)
    }

    pub fn select_profile(&self, slot: Option<ProfileSlot>, copy_legacy: bool) -> std::io::Result<QuestProgress> {
        let _guard = self.lock_progress()?;
        let mut p = self.read_slot(slot.clone())?;
        let current_slot = self.selected_slot()?;
        let copy_target = if copy_legacy {
            let owner = slot.as_ref().ok_or_else(|| std::io::Error::other("Выберите профиль PvE"))?;
            let target = self.root.join(owner.file()?);
            if target.try_exists()? {
                return Err(std::io::Error::other("В профиле уже есть прогресс. Снимите флажок копирования."));
            }
            Some(target)
        } else {
            None
        };
        if copy_legacy || current_slot != slot {
            let reason = if copy_legacy { "Перед копированием профиля" } else { "Перед сменой профиля" };
            if let Some(current) = self.current_for_snapshot(current_slot.as_ref())? {
                self.push_snapshot_locked(current_slot.as_ref(), &current, reason)?;
            }
        }
        if let Some(target) = copy_target {
            let owner = slot.as_ref().ok_or_else(|| std::io::Error::other("Выберите профиль PvE"))?;
            let mut copy = self.read_slot(None)?;
            copy.profile_slot = slot.clone();
            copy.last_pve_profile_id = Some(owner.profile_id.clone());
            let dir = target.parent().unwrap();
            std::fs::create_dir_all(dir)?;
            let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
            serde_json::to_writer_pretty(tmp.as_file_mut(), &copy).map_err(std::io::Error::other)?;
            tmp.as_file().sync_all()?;
            tmp.persist_noclobber(&target).map_err(|e| {
                if e.error.kind() == std::io::ErrorKind::AlreadyExists {
                    std::io::Error::other("В профиле уже есть прогресс. Снимите флажок копирования.")
                } else { e.error }
            })?;
            p = copy;
        }
        self.write_json_atomic("quest_profile.json", &slot)?;
        self.invalidate_scans();
        Ok(p)
    }

    pub fn load_quest_progress(&self) -> QuestProgress {
        self.read_progress().unwrap_or_else(|err| {
            tracing::error!("quest_progress.json: {err}");
            QuestProgress { player_level: 1, ..Default::default() }
        })
    }

    pub fn save_quest_progress(&self, p: &QuestProgress) -> std::io::Result<()> {
        let _guard = self.lock_progress()?;
        self.save_quest_progress_locked(p)
    }

    fn save_quest_progress_locked(&self, p: &QuestProgress) -> std::io::Result<()> {
        if p.profile_slot != self.selected_slot()? {
            return Err(std::io::Error::other("Выбран другой профиль или вайп. Сохранение отменено."));
        }
        self.write_json_atomic(&Self::progress_file(p.profile_slot.as_ref())?, p)?;
        self.invalidate_scans();
        Ok(())
    }

    pub fn update_progress<T>(&self, change: impl FnOnce(&mut QuestProgress) -> T)
        -> std::io::Result<(QuestProgress, T)> {
        self.update_progress_with_status(change).map(|(p, result, _)| (p, result))
    }

    /// The flag is true only after an actual change was committed to disk.
    pub fn update_progress_with_status<T>(&self, change: impl FnOnce(&mut QuestProgress) -> T)
        -> std::io::Result<(QuestProgress, T, bool)> {
        self.try_update_progress(None, |p| Ok(change(p)))
    }

    pub fn try_update_progress<T>(&self, generation: Option<u64>,
        change: impl FnOnce(&mut QuestProgress) -> std::io::Result<T>)
        -> std::io::Result<(QuestProgress, T, bool)> {
        self.try_update_progress_inner(None, generation, change)
    }

    /// Like `try_update_progress`, but commits a snapshot of the previous state
    /// right before writing a changed progress (used by full log rescans).
    pub fn try_update_progress_with_snapshot<T>(&self, snapshot_reason: &str, generation: Option<u64>,
        change: impl FnOnce(&mut QuestProgress) -> std::io::Result<T>)
        -> std::io::Result<(QuestProgress, T, bool)> {
        self.try_update_progress_inner(Some(snapshot_reason), generation, change)
    }

    fn try_update_progress_inner<T>(&self, snapshot_reason: Option<&str>, generation: Option<u64>,
        change: impl FnOnce(&mut QuestProgress) -> std::io::Result<T>)
        -> std::io::Result<(QuestProgress, T, bool)> {
        let _guard = self.lock_progress()?;
        if generation.is_some_and(|v| v != self.generation()) {
            return Err(std::io::Error::other("Во время сканирования прогресс или сессия изменились. Повторите скан."));
        }
        let slot = self.selected_slot()?;
        let mut current = self.read_slot(slot.clone())?;
        let before = current.clone();
        let result = change(&mut current)?;
        let changed = before != current;
        if changed {
            if let Some(reason) = snapshot_reason {
                self.push_snapshot_locked(slot.as_ref(), &before, reason)?;
            }
            self.write_json_atomic(&Self::progress_file(slot.as_ref())?, &current)?;
        }
        if changed || generation.is_none() { self.invalidate_scans(); }
        Ok((current, result, changed))
    }

    /// Rebase only IDs actually edited by the UI. A quest's status lists form one unit.
    pub fn apply_progress_edit(&self, base: &QuestProgress, next: &QuestProgress)
        -> std::io::Result<QuestProgress> {
        use std::collections::HashSet;
        fn changed<'a>(a: &'a [String], b: &'a [String]) -> HashSet<&'a String> {
            let a: HashSet<_> = a.iter().collect();
            let b: HashSet<_> = b.iter().collect();
            a.symmetric_difference(&b).copied().collect()
        }
        fn apply(ids: &HashSet<&String>, current: &mut Vec<String>, next: &[String]) {
            current.retain(|id| !ids.contains(id));
            current.extend(next.iter().filter(|id| ids.contains(id)).cloned());
        }
        let mut quests = changed(&base.active_quest_ids, &next.active_quest_ids);
        quests.extend(changed(&base.completed_quest_ids, &next.completed_quest_ids));
        quests.extend(changed(&base.locked_override_ids, &next.locked_override_ids));
        let objectives = changed(&base.completed_objective_ids, &next.completed_objective_ids);
        let fork_edit = base.fork_choices != next.fork_choices;
        self.try_update_progress_inner(fork_edit.then_some("Перед необратимой развилкой"), None, |p| {
            if base.profile_slot != p.profile_slot || next.profile_slot != p.profile_slot ||
                (p.profile_slot.is_none() && (base.last_pve_profile_id != p.last_pve_profile_id || next.last_pve_profile_id != p.last_pve_profile_id)) {
                return Err(std::io::Error::other("Профиль изменился. Правка отменена."));
            }
            if fork_edit {
                if p == next {
                    return Ok(());
                }
                if p != base ||
                    base.fork_choices.iter().any(|(k,v)| next.fork_choices.get(k) != Some(v)) {
                    return Err(std::io::Error::other("Выбор ветки изменился. Откройте журнал заново."));
                }
                p.fork_choices.clone_from(&next.fork_choices);
            }
            let blocked=p.blocked_branches();
            if quests.iter().any(|id| blocked.contains(id.as_str()) && ((next.active_quest_ids.contains(id)&&!p.active_quest_ids.contains(id)) || (next.completed_quest_ids.contains(id)&&!p.completed_quest_ids.contains(id)))) {return Err(std::io::Error::other("Выбрана другая ветка."))}
            apply(&quests, &mut p.active_quest_ids, &next.active_quest_ids);
            apply(&quests, &mut p.completed_quest_ids, &next.completed_quest_ids);
            apply(&quests, &mut p.locked_override_ids, &next.locked_override_ids);
            apply(&objectives, &mut p.completed_objective_ids, &next.completed_objective_ids);
            if base.player_level != next.player_level { p.player_level = next.player_level.max(1); }
            Ok(())
        }).map(|(p, _, _)| p)
    }

    pub fn export_quest_progress_json(&self) -> Result<String, serde_json::Error> {
        let p = self.read_progress().map_err(serde_json::Error::io)?;
        serde_json::to_string_pretty(&p)
    }

    pub fn import_quest_progress_json(&self, raw_json: &str) -> std::io::Result<QuestProgress> {
        // Match the file picker limit even when the command is invoked directly.
        if raw_json.len() > 2 * 1024 * 1024 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "Размер файла прогресса превышает 2 МиБ",
            ));
        }
        let mut p: QuestProgress = serde_json::from_str(raw_json)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        p.reconcile_forks("импорт");
        if p.player_level <= 0 {
            p.player_level = 1;
        }
        if let Some(ref slot) = p.profile_slot {
            p.last_pve_profile_id = Some(slot.profile_id.clone());
        }
        let _guard = self.lock_progress()?;
        if p.profile_slot != self.selected_slot()? {
            return Err(std::io::Error::other("Выбран другой профиль или вайп. Сохранение отменено."));
        }
        if let Some(current) = self.current_for_snapshot(p.profile_slot.as_ref())? {
            self.push_snapshot_locked(p.profile_slot.as_ref(), &current, "Перед импортом JSON")?;
        }
        self.write_json_atomic(&Self::progress_file(p.profile_slot.as_ref())?, &p)?;
        self.invalidate_scans();
        Ok(p)
    }

    // Missing is the only case where empty user data is safe. Never heal a
    // malformed collection by writing the empty UI fallback over its bytes.
    fn read_collection<T: serde::de::DeserializeOwned + Default>(&self, file: &str) -> std::io::Result<T> {
        let bytes = match std::fs::read(self.root.join(file)) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(T::default()),
            Err(e) => return Err(std::io::Error::new(e.kind(),
                format!("Не удалось прочитать {file}. Исходные данные не изменены: {e}"))),
        };
        // Serde also accepts positional arrays for structs. With all fields
        // defaulted, even [] would deserialize as an empty circle.
        if file == "cultist_circle.json" && !bytes.trim_ascii_start().starts_with(b"{") {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData,
                format!("Ожидался объект в {file}. Запись запрещена до восстановления.")));
        }
        serde_json::from_slice(&bytes).map_err(|e| std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("Повреждён файл {file}. Запись запрещена до восстановления: {e}")))
    }

    fn save_collection<Stored: serde::de::DeserializeOwned + Default, View: Serialize + ?Sized>(
        &self, file: &str, value: &View,
    ) -> std::io::Result<()> {
        let _guard = self.lock_file(".map-data.guard")?;
        self.read_collection::<Stored>(file)?;
        self.write_json_atomic(file, &value)
    }

    pub fn load_pin_overrides(&self) -> std::io::Result<HashMap<String, QuestPinOverride>> {
        self.read_collection("quest_pin_overrides.json")
    }

    pub fn save_pin_overrides(&self, overrides: &HashMap<String, QuestPinOverride>) -> std::io::Result<()> {
        self.save_collection::<HashMap<String, QuestPinOverride>, _>("quest_pin_overrides.json", overrides)
    }

    pub fn load_user_markers(&self) -> std::io::Result<Vec<UserMarker>> {
        self.read_collection("user_markers.json")
    }

    pub fn save_user_markers(&self, markers: &[UserMarker]) -> std::io::Result<()> {
        self.save_collection::<Vec<UserMarker>, _>("user_markers.json", markers)
    }

    pub fn load_custom_maps(&self) -> std::io::Result<Vec<CustomMapCalibration>> {
        self.read_collection("custom_maps.json")
    }

    pub fn save_custom_maps(&self, maps: &[CustomMapCalibration]) -> std::io::Result<()> {
        self.save_collection::<Vec<CustomMapCalibration>, _>("custom_maps.json", maps)
    }

    fn catalog_meta_file(&self) -> PathBuf {
        self.cache_dir().join("catalog_freshness.json")
    }

    fn read_catalog_meta(&self) -> CatalogMeta {
        let Ok(raw) = std::fs::read(self.catalog_meta_file()) else {
            return CatalogMeta::default();
        };
        serde_json::from_slice(&raw).unwrap_or_default()
    }

    fn update_catalog_meta(&self, change: impl FnOnce(&mut CatalogMeta)) -> std::io::Result<()> {
        let _guard = CATALOG_META_WRITER.lock()
            .map_err(|_| std::io::Error::other("catalog freshness lock"))?;
        let mut meta = self.read_catalog_meta();
        change(&mut meta);
        self.write_json_atomic("cache/catalog_freshness.json", &meta)
    }

    fn meta_for<'a>(meta: &'a mut CatalogMeta, kind: CacheKind) -> &'a mut CatalogFreshnessMeta {
        match kind {
            CacheKind::Market => &mut meta.market,
            CacheKind::Weapons => &mut meta.weapons,
            CacheKind::Tasks => &mut meta.tasks,
        }
    }

    /// Records a successful cache write. A metadata failure is returned so the
    /// sync layer does not silently keep an outdated offline/failed status.
    fn touch_catalog_success(&self, kind: CacheKind) -> std::io::Result<()> {
        let now = chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
        self.update_catalog_meta(|meta| {
            let entry = Self::meta_for(meta, kind);
            entry.last_success_at = Some(now.clone());
            entry.last_attempt_at = Some(now);
            entry.last_attempt_failed = false;
            entry.last_error = None;
        })
    }

    pub fn mark_catalog_sync_failed(&self, kind: CacheKind, error: &str) -> std::io::Result<()> {
        let now = chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
        let error: String = error.trim().chars().take(200).collect();
        self.update_catalog_meta(|meta| {
            let entry = Self::meta_for(meta, kind);
            entry.last_attempt_at = Some(now);
            entry.last_attempt_failed = true;
            entry.last_error = (!error.is_empty()).then_some(error);
        })
    }

    pub fn catalog_freshness(&self) -> CatalogFreshness {
        self.catalog_freshness_at(SystemTime::now())
    }

    fn freshness_entry(&self, kind: CacheKind, meta: &CatalogFreshnessMeta, now: SystemTime)
        -> CatalogFreshnessEntry {
        const MAX_FRESH_AGE: Duration = Duration::from_secs(24 * 60 * 60);
        let file = self.cache_dir().join(kind.file_name());
        let exists = file.is_file();
        let fallback_success = if meta.last_success_at.is_none() {
            std::fs::metadata(&file).ok()
                .and_then(|m| m.modified().ok())
                .map(|t| chrono::DateTime::<chrono::Local>::from(t)
                    .to_rfc3339_opts(chrono::SecondsFormat::Secs, false))
        } else {
            None
        };
        let last_success_at = meta.last_success_at.clone().or(fallback_success);
        let state = if !exists {
            "missing"
        } else if meta.last_attempt_failed {
            "offline"
        } else {
            let fresh = last_success_at.as_deref()
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|t| SystemTime::from(t.with_timezone(&chrono::Utc)))
                .map_or(false, |t| now.duration_since(t).map_or(true, |age| age < MAX_FRESH_AGE));
            if fresh { "fresh" } else { "stale" }
        };
        CatalogFreshnessEntry {
            state: state.into(),
            last_success_at,
            last_attempt_at: meta.last_attempt_at.clone(),
            last_attempt_failed: meta.last_attempt_failed,
            last_error: meta.last_error.clone(),
        }
    }

    fn catalog_freshness_at(&self, now: SystemTime) -> CatalogFreshness {
        let meta = self.read_catalog_meta();
        CatalogFreshness {
            market: self.freshness_entry(CacheKind::Market, &meta.market, now),
            weapons: self.freshness_entry(CacheKind::Weapons, &meta.weapons, now),
            tasks: self.freshness_entry(CacheKind::Tasks, &meta.tasks, now),
        }
    }

    pub fn load_cached_catalog(&self) -> Option<TarkovCatalog> {
        let target = self.cache_dir().join("catalog_cache.json");
        let file = std::fs::File::open(target).ok()?;
        serde_json::from_reader(std::io::BufReader::new(file)).ok()
    }

    /// A failed optional feed must not erase an earlier offline copy. Return the
    /// merged payload so the live view and the next bootstrap are identical.
    pub fn save_catalog_update(&self, mut catalog: TarkovCatalog) -> std::io::Result<TarkovCatalog> {
        if catalog.hideout.is_empty() || catalog.crafts.is_empty() {
            if let Some(previous) = self.load_cached_catalog() {
                if catalog.hideout.is_empty() { catalog.hideout = previous.hideout; }
                if catalog.crafts.is_empty() { catalog.crafts = previous.crafts; }
            }
        }
        self.save_cached_catalog(&catalog)?;
        Ok(catalog)
    }

    pub fn save_cached_catalog(&self, catalog: &TarkovCatalog) -> std::io::Result<()> {
        if catalog.maps.is_empty() || catalog.tasks.is_empty() {
            return Err(empty_catalog("карты или квесты"));
        }
        self.write_json_atomic("cache/catalog_cache.json", catalog)?;
        self.touch_catalog_success(CacheKind::Tasks)?;
        Ok(())
    }

    pub fn load_market_cache(&self) -> Option<MarketCatalog> {
        let target = self.cache_dir().join("market_cache.json");
        let file = std::fs::File::open(target).ok()?;
        serde_json::from_reader(std::io::BufReader::new(file)).ok()
    }

    pub fn load_market_dictionary_metadata(&self) -> Option<MarketDictionaryMetadata> {
        let file = std::fs::File::open(self.cache_dir().join("market_cache.json")).ok()?;
        let metadata: MarketDictionaryMetadata = serde_json::from_reader(std::io::BufReader::new(file)).ok()?;
        metadata.compatible()
    }

    pub fn save_market_cache(&self, catalog: &MarketCatalog) -> std::io::Result<()> {
        if catalog.items.is_empty() {
            return Err(empty_catalog("предметы"));
        }
        self.write_json_atomic("cache/market_cache.json", catalog)?;
        self.touch_catalog_success(CacheKind::Market)?;
        Ok(())
    }

    pub fn is_market_cache_stale(&self, max_age_secs: u64) -> bool {
        let target = self.cache_dir().join("market_cache.json");
        let Ok(meta) = std::fs::metadata(target) else {
            return true;
        };
        let Ok(modified) = meta.modified() else {
            return true;
        };
        let Ok(elapsed) = SystemTime::now().duration_since(modified) else {
            return true;
        };
        elapsed >= Duration::from_secs(max_age_secs)
    }

    pub fn load_cultist_state(&self) -> std::io::Result<CultistCircleState> {
        self.read_collection("cultist_circle.json")
    }

    pub fn save_cultist_state(&self, state: &CultistCircleState) -> std::io::Result<()> {
        self.save_collection::<CultistCircleState, _>("cultist_circle.json", state)
    }

    pub fn load_cached_weapons(&self) -> Option<WeaponCatalog> {
        let target = self.cache_dir().join("weapon_catalog.json");
        let file = std::fs::File::open(target).ok()?;
        serde_json::from_reader(std::io::BufReader::new(file)).ok()
    }

    pub fn save_cached_weapons(&self, catalog: &WeaponCatalog) -> std::io::Result<()> {
        if catalog.weapons.is_empty() {
            return Err(empty_catalog("оружие"));
        }
        self.write_json_atomic("cache/weapon_catalog.json", catalog)?;
        self.touch_catalog_success(CacheKind::Weapons)?;
        Ok(())
    }

    pub fn is_weapons_cache_stale(&self, max_age_secs: u64) -> bool {
        let target = self.cache_dir().join("weapon_catalog.json");
        let Ok(meta) = std::fs::metadata(target) else {
            return true;
        };
        let Ok(modified) = meta.modified() else {
            return true;
        };
        let Ok(elapsed) = SystemTime::now().duration_since(modified) else {
            return true;
        };
        elapsed >= Duration::from_secs(max_age_secs)
    }

    pub fn load_weapon_builds(&self) -> std::io::Result<Vec<SavedWeaponBuild>> {
        self.read_collection("weapon_builds.json")
    }

    pub fn save_weapon_builds(&self, builds: &[SavedWeaponBuild]) -> std::io::Result<()> {
        self.save_collection::<Vec<SavedWeaponBuild>, _>("weapon_builds.json", builds)
    }
}

fn empty_catalog(section: &str) -> std::io::Error {
    std::io::Error::new(
        std::io::ErrorKind::InvalidData,
        format!("Пустой ответ ({section}). Локальный кэш сохранён."),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn empty_updates_cannot_replace_any_catalog_cache() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let files = ["catalog_cache.json", "market_cache.json", "weapon_catalog.json"];
        for file in files {
            std::fs::write(store.cache_dir().join(file), b"previous").unwrap();
        }
        let empty = r#"{"data":{}}"#;
        let maps = r#"{"data":{"maps":{"m":{"id":"m","name":"m","normalizedName":"customs"}}}}"#;
        let catalog = crate::tarkov_api::parse_json_tarkov_dev_catalog(
            maps, empty, empty, empty, empty, empty, empty,
        ).unwrap();
        assert_eq!(catalog.maps.len(), 1);
        assert!(store.save_cached_catalog(&catalog).is_err());
        let market = crate::market::parse_json_tarkov_dev_market(empty, empty, empty, empty).unwrap();
        assert!(store.save_market_cache(&market).is_err());
        assert!(store.save_cached_weapons(&WeaponCatalog::default()).is_err());
        for file in files {
            assert_eq!(std::fs::read(store.cache_dir().join(file)).unwrap(), b"previous");
        }
    }

    #[test]
    fn stale_ui_keeps_independent_background_changes() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let unowned = store.read_progress().unwrap();
        store.update_progress(|p| p.last_pve_profile_id = Some("profile".into())).unwrap();
        assert!(store.apply_progress_edit(&unowned, &unowned).is_err());
        let base = store.read_progress().unwrap();
        store.update_progress(|p| {
            p.completed_quest_ids.push("background".into());
            p.active_quest_ids.push("ui".into());
        }).unwrap();
        let mut next = base.clone();
        next.completed_quest_ids.push("ui".into());
        let result = store.apply_progress_edit(&base, &next).unwrap();
        assert_eq!(result.completed_quest_ids, ["background", "ui"]);
        assert!(result.active_quest_ids.is_empty());
        assert_eq!(result.last_pve_profile_id.as_deref(), Some("profile"));
    }

    fn set_pair(
        store: &AppStorage, scope: &StockScope, item_id: &str, count: ItemCount,
    ) -> std::io::Result<ItemCount> {
        store.save_item_count(scope, item_id, CountField::Fir, CountEdit::Set(count.fir))?;
        store.save_item_count(scope, item_id, CountField::Regular, CountEdit::Set(count.regular))
    }

    #[test]
    fn field_edits_read_the_current_pair_and_return_the_committed_stock() {
        let dir = tempfile::tempdir().unwrap();
        let one = AppStorage::new(dir.path()).unwrap();
        let two = AppStorage::new(dir.path()).unwrap();
        let scope = StockScope::default();
        assert_eq!(one.read_item_stock(&scope).unwrap(), two.read_item_stock(&scope).unwrap());
        let edit = |store: &AppStorage, field: &str, value: &str| {
            store.save_item_count(&scope, "a", serde_json::from_str(field).unwrap(),
                serde_json::from_str(value).unwrap()).unwrap()
        };
        assert_eq!(edit(&one, r#""fir""#, "5"), ItemCount { fir: 5, regular: 0 });
        assert_eq!(edit(&two, r#""regular""#, "2"), ItemCount { fir: 5, regular: 2 });
        assert_eq!(edit(&one, r#""regular""#, r#""+1""#), ItemCount { fir: 5, regular: 3 });
        assert_eq!(edit(&two, r#""fir""#, r#""-1""#), ItemCount { fir: 4, regular: 3 });
        assert_eq!(one.read_item_stock(&scope).unwrap()["a"], ItemCount { fir: 4, regular: 3 });
        edit(&one, r#""fir""#, "0");
        assert_eq!(edit(&two, r#""fir""#, r#""-1""#).fir, 0);
        edit(&one, r#""regular""#, "4294967295");
        assert_eq!(edit(&two, r#""regular""#, r#""+1""#).regular, u32::MAX);
        for invalid in ["-1", "1.5", "4294967296", r#""+2""#, r#"{"fir":5,"regular":2}"#] {
            assert!(serde_json::from_str::<CountEdit>(invalid).is_err());
        }
    }

    #[test]
    fn item_stock_waits_for_the_shared_profile_file_lock() {
        use std::sync::mpsc::{channel, RecvTimeoutError};
        let dir = tempfile::tempdir().unwrap();
        let other = AppStorage::new(dir.path()).unwrap();
        let file = std::fs::File::create(dir.path().join(".progress.guard")).unwrap();
        file.lock().unwrap();
        let (started, ready) = channel();
        let (done, result) = channel();
        let writer = std::thread::spawn(move || {
            started.send(()).unwrap();
            let write = other.save_item_count(&StockScope::default(), "a", CountField::Fir, CountEdit::Increment);
            done.send(write).unwrap();
        });
        ready.recv().unwrap();
        let blocked = result.recv_timeout(Duration::from_millis(150));
        drop(file);
        writer.join().unwrap();
        assert!(matches!(blocked, Err(RecvTimeoutError::Timeout)));
        assert_eq!(result.recv().unwrap().unwrap(), ItemCount { fir: 1, regular: 0 });
    }

    #[test]
    fn stale_ocr_editors_keep_other_rules_and_reject_conflicting_changes() {
        let dir = tempfile::tempdir().unwrap();
        let one = AppStorage::new(dir.path()).unwrap();
        let two = AppStorage::new(dir.path()).unwrap();
        let rules: Vec<OcrOverride> = serde_json::from_str(r#"[
            {"kind":"item","alias":"Кабель","targetId":"cable"},
            {"kind":"extract","alias":"Причал","mapKey":"woods","targetId":"a"},
            {"kind":"transit","alias":"Причал","mapKey":"customs","targetId":"t"}
        ]"#).unwrap();
        one.save_ocr_overrides(&rules[..1], &[]).unwrap();
        let first = one.read_ocr_overrides().unwrap();
        let second = two.read_ocr_overrides().unwrap();
        assert_eq!(first, second);
        one.save_ocr_overrides(&rules[1..2], &[]).unwrap();
        assert_eq!(two.save_ocr_overrides(&rules[2..], &[]).unwrap(), rules);
        assert_eq!(one.read_ocr_overrides().unwrap(), rules);
        let mut renamed = rules.clone();
        renamed[0].target_id = "wire".into();
        assert_eq!(one.save_ocr_overrides(&renamed[..1], &first).unwrap(), renamed);
        assert!(two.save_ocr_overrides(&[], &second).is_err());
        let conflict = OcrOverride { alias: "ВЫХОД01: Причал".into(), ..rules[1].clone() };
        assert!(two.save_ocr_overrides(&[conflict], &[]).is_err());
        assert_eq!(two.read_ocr_overrides().unwrap(), renamed);
        assert_eq!(two.save_ocr_overrides(&[], &rules[2..]).unwrap(), renamed[..2]);
    }

    #[test]
    fn ocr_dictionary_is_atomic_bounded_and_rejects_normalized_collisions() {
        use crate::ocr_overrides::OcrOverride;
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let path = dir.path().join("ocr_overrides.json");
        let rules: Vec<OcrOverride> = serde_json::from_str(r#"[
            {"kind":"item","alias":"Kaбeль 1","targetId":"cable"},
            {"kind":"item","alias":"Кабель 2","targetId":"other"},
            {"kind":"extract","alias":"Ворота","mapKey":"woods","targetId":"w"},
            {"kind":"transit","alias":"Ворота","mapKey":"customs","targetId":"c"}
        ]"#).unwrap();
        assert!(store.read_ocr_overrides().unwrap().is_empty());
        store.save_ocr_overrides(&rules, &[]).unwrap();
        let prior = std::fs::read(&path).unwrap();
        assert_eq!(AppStorage::new(dir.path()).unwrap().read_ocr_overrides().unwrap(), rules);
        for (idx, alias) in [(1, "КАБЕЛЬ-1"), (2, "???"), (0, "  ")] {
            let mut invalid = rules.clone();
            invalid[idx].alias = alias.to_string();
            assert!(store.save_ocr_overrides(&invalid, &rules).is_err());
        }
        let mut invalid = rules.clone();
        invalid[3].map_key = Some("woods".into());
        invalid[3].alias = "ВЫХОД02: Bopoта".into();
        assert!(store.save_ocr_overrides(&invalid, &rules).is_err());
        invalid[3].map_key = None;
        assert!(store.save_ocr_overrides(&invalid, &rules).is_err());
        let many = (0..501).map(|i| OcrOverride {
            alias: format!("Товар {i}"), ..rules[0].clone()
        }).collect::<Vec<_>>();
        assert!(store.save_ocr_overrides(&many, &rules).is_err());
        let large = (0..500).map(|i| OcrOverride {
            alias: format!("{}{i}", "Я".repeat(120)), target_id: "Ю".repeat(128),
            map_key: Some("Э".repeat(128)), ..rules[2].clone()
        }).collect::<Vec<_>>();
        assert!(store.save_ocr_overrides(&large, &rules).is_err());
        let broken = HashMap::from([(vec![1u32, 2], 0)]);
        assert!(store.write_json_atomic("ocr_overrides.json", &broken).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), prior);
        store.save_ocr_overrides(&rules[1..], &rules).unwrap();
        assert_eq!(store.read_ocr_overrides().unwrap(), rules[1..]);
    }

    #[test]
    fn ocr_dictionary_preserves_corrupt_bytes_even_when_saving_before_load() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let path = dir.path().join("ocr_overrides.json");
        for bytes in [b"{bad".to_vec(), vec![b' '; 256 * 1024 + 1], b"[{}]".to_vec()] {
            std::fs::write(&path, &bytes).unwrap();
            if bytes.starts_with(b"{") {
                store.save_ocr_overrides(&[], &[]).unwrap();
            }
            assert!(store.read_ocr_overrides().unwrap().is_empty());
            assert!(corrupt_backup_paths(dir.path()).iter().any(|p|
                p.extension().is_some_and(|ext| ext == "bak") && std::fs::read(p).unwrap() == bytes));
        }
        assert_eq!(corrupt_backup_paths(dir.path()).len(), 3);
        std::fs::create_dir(&path).unwrap();
        assert!(store.read_ocr_overrides().is_err());
        assert!(store.save_ocr_overrides(&[], &[]).is_err());
    }

    #[test]
    fn needed_preferences_wait_for_profile_lock_and_recheck_the_owner() {
        use std::sync::mpsc::{channel, RecvTimeoutError};
        let dir = tempfile::tempdir().unwrap();
        let peer = AppStorage::new(dir.path()).unwrap();
        let file = std::fs::File::create(dir.path().join(".progress.guard")).unwrap();
        file.lock().unwrap();
        let (started, ready) = channel();
        let (done, result) = channel();
        let writer = std::thread::spawn(move || {
            let edit = NeededPreferences {
                levels: HashMap::from([("bench".into(), 2)]), ..Default::default()
            };
            started.send(()).unwrap();
            done.send(peer.save_needed_preferences(&StockScope::default(), edit)).unwrap();
        });
        ready.recv().unwrap();
        let blocked = result.recv_timeout(Duration::from_millis(150));
        std::fs::write(dir.path().join("quest_progress.json"),
            r#"{"playerLevel":5,"lastPveProfileId":"aaaaaaaaaaaaaaaaaaaaaaaa"}"#).unwrap();
        drop(file);
        writer.join().unwrap();
        assert!(matches!(blocked, Err(RecvTimeoutError::Timeout)));
        assert!(result.recv().unwrap().unwrap_err().to_string().contains("профиль"));
        assert!(!dir.path().join("needed_preferences.json").exists());
    }

    #[test]
    fn needed_preferences_are_scoped_atomic_and_preserve_invalid_files() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let peer = AppStorage::new(dir.path()).unwrap();
        let root = StockScope::default();
        let edit: NeededPreferences = serde_json::from_str(r#"{"levels":{"bench":2,"light":3},"choices":{}}"#).unwrap();
        let choice = NeededPreferences {
            choices: HashMap::from([(r#"["q","a","b"]"#.into(), "b".into())]),
            ..Default::default()
        };
        assert_eq!(store.read_needed_preferences(&root).unwrap(), NeededPreferences::default());
        store.save_needed_preferences(&root, edit.clone()).unwrap();
        peer.save_needed_preferences(&root, choice.clone()).unwrap();
        let prefs = store.read_needed_preferences(&root).unwrap();
        assert_eq!(prefs.levels, edit.levels);
        assert_eq!(prefs.choices, choice.choices);
        let slot = StockScope { slot: Some(ProfileSlot { profile_id: "a".repeat(24), wipe: 20260101 }), legacy_profile_id: None };
        store.select_profile(slot.slot.clone(), false).unwrap();
        assert!(peer.save_needed_preferences(&root, edit.clone()).is_err());
        assert_eq!(peer.read_needed_preferences(&slot).unwrap(), NeededPreferences::default());
        peer.save_needed_preferences(&slot, choice.clone()).unwrap();
        assert_eq!(store.list_profile_slots().unwrap().len(), 1);
        store.select_profile(Some(ProfileSlot { profile_id: "a".repeat(24), wipe: 20260102 }), false).unwrap();
        assert!(peer.read_needed_preferences(&slot).is_err());
        let available = peer.list_profile_slots().unwrap();
        assert_eq!(available.len(), 2);
        assert!(available.contains(slot.slot.as_ref().unwrap()));
        store.select_profile(slot.slot.clone(), false).unwrap();
        assert_eq!(peer.read_needed_preferences(&slot).unwrap(), choice);
        store.select_profile(None, false).unwrap();
        store.import_quest_progress_json(r#"{"playerLevel":5,"lastPveProfileId":"aaaaaaaaaaaaaaaaaaaaaaaa"}"#).unwrap();
        assert!(peer.save_needed_preferences(&root, edit.clone()).is_err());
        store.import_quest_progress_json(r#"{"playerLevel":5}"#).unwrap();
        assert_eq!(peer.read_needed_preferences(&root).unwrap(), prefs);
        let path = dir.path().join("needed_preferences.json");
        std::fs::write(&path, "{").unwrap();
        // Corrupt JSON is preserved and replaced by clean state instead of blocking edits.
        store.save_needed_preferences(&root, edit.clone()).unwrap();
        assert!(corrupt_backup_paths(dir.path()).iter().any(|p| {
            let name = p.file_name().unwrap().to_string_lossy();
            name.starts_with("needed_preferences.json.corrupt-") && std::fs::read(p).unwrap() == b"{"
        }));
        let invalid = r#"{"":{"levels":{"bench":4},"choices":{}}}"#;
        std::fs::write(&path, invalid).unwrap();
        assert!(store.save_needed_preferences(&root, edit.clone()).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), invalid);
    }

    #[test]
    fn item_stock_is_atomic_and_does_not_overwrite_invalid_data() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let scope = StockScope::default();
        let count = ItemCount { fir: 3, regular: 1 };
        assert!(store.read_item_stock(&scope).unwrap().is_empty());
        assert_eq!(set_pair(&store, &scope, "a", count).unwrap(), count);
        let path = dir.path().join("item_stock.json");
        let prior = std::fs::read(&path).unwrap();
        assert!(set_pair(&store, &scope, "", count).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), prior);
        // Fail serialization after the temporary file has been opened.
        let invalid = HashMap::from([(vec![0u32, 1], 1)]);
        assert!(store.write_json_atomic("item_stock.json", &invalid).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), prior);
        let other = AppStorage::new(dir.path()).unwrap();
        set_pair(&other, &scope, "b", count).unwrap();
        set_pair(&store, &scope, "a", ItemCount::default()).unwrap();
        assert_eq!(other.read_item_stock(&scope).unwrap(), HashMap::from([("b".to_string(), count)]));
        std::fs::write(&path, "{").unwrap();
        assert!(store.read_item_stock(&scope).unwrap().is_empty());
        assert!(corrupt_backup_paths(dir.path()).iter().any(|p| {
            let name = p.file_name().unwrap().to_string_lossy();
            name.starts_with("item_stock.json.corrupt-") && std::fs::read(p).unwrap() == b"{"
        }));
        assert!(!path.exists());
        assert_eq!(set_pair(&store, &scope, "c", count).unwrap(), count);
        assert_eq!(store.read_item_stock(&scope).unwrap(), HashMap::from([("c".to_string(), count)]));
        assert!(serde_json::from_str::<ItemCount>(r#"{"fir":-1,"regular":1}"#).is_err());
    }

    #[test]
    fn corrupt_scoped_files_are_backed_up_for_profile_slots_and_clean_state_allows_writes() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let slot = ProfileSlot { profile_id: "b".repeat(24), wipe: 20260202 };
        let scope = StockScope { slot: Some(slot.clone()), legacy_profile_id: None };
        store.select_profile(Some(slot.clone()), false).unwrap();
        let folder = dir.path().join(slot.dir().unwrap());
        std::fs::create_dir_all(&folder).unwrap();
        let stock = folder.join("item_stock.json");
        let prefs = folder.join("needed_preferences.json");
        std::fs::write(&stock, b"{bad stock").unwrap();
        std::fs::write(&prefs, b"{bad prefs").unwrap();
        assert!(store.read_item_stock(&scope).unwrap().is_empty());
        assert_eq!(store.read_needed_preferences(&scope).unwrap(), NeededPreferences::default());
        assert!(!stock.exists() && !prefs.exists());
        let backups: Vec<_> = std::fs::read_dir(&folder).unwrap()
            .filter_map(|e| e.ok()).map(|e| e.path())
            .filter(|p| p.file_name().unwrap().to_string_lossy().contains(".corrupt-")).collect();
        assert_eq!(backups.len(), 2);
        assert!(backups.iter().any(|p| std::fs::read(p).unwrap() == b"{bad stock"));
        assert!(backups.iter().any(|p| std::fs::read(p).unwrap() == b"{bad prefs"));
        let edit = NeededPreferences { levels: HashMap::from([("bench".into(), 1)]), ..Default::default() };
        store.save_needed_preferences(&scope, edit.clone()).unwrap();
        assert_eq!(store.read_needed_preferences(&scope).unwrap(), edit);
        let pair = ItemCount { fir: 1, regular: 2 };
        assert_eq!(set_pair(&store, &scope, "a", pair).unwrap(), pair);
        assert_eq!(store.read_item_stock(&scope).unwrap()["a"], pair);
    }

    #[test]
    fn item_ids_reject_empty_long_control_and_prototype_names() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let scope = StockScope::default();
        let bad = [
            "".to_string(), "   ".to_string(), "__proto__".into(), "prototype".into(), "constructor".into(),
            "a\0b".into(), "a\nb".into(), "a\rb".into(), "\u{7f}".into(), "a\u{85}b".into(),
            "a".repeat(129), "😀".repeat(129), "Я".repeat(129),
        ];
        for id in &bad {
            assert!(store.save_item_count(&scope, id, CountField::Fir, CountEdit::Set(1)).is_err(), "id={id:?}");
        }
        assert!(!dir.path().join("item_stock.json").exists());
        for id in ["a".repeat(128), "😀".repeat(128), "Я".repeat(128)] {
            assert_eq!(
                store.save_item_count(&scope, &id, CountField::Fir, CountEdit::Set(2)).unwrap(),
                ItemCount { fir: 2, regular: 0 },
            );
        }
    }

    #[test]
    fn incremental_stock_saves_reuse_memory_cache_but_respect_lock_and_peer_writes() {
        use std::sync::mpsc::{channel, RecvTimeoutError};
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let peer = AppStorage::new(dir.path()).unwrap();
        let scope = StockScope::default();
        assert_eq!(store.save_item_count(&scope, "a", CountField::Fir, CountEdit::Set(1)).unwrap().fir, 1);
        let reads_after_seed = store.scoped_file_reads_for_test();
        for _ in 0..5 {
            store.save_item_count(&scope, "a", CountField::Fir, CountEdit::Increment).unwrap();
        }
        assert_eq!(
            store.scoped_file_reads_for_test(), reads_after_seed,
            "повторные +1 не должны перечитывать item_stock.json с диска",
        );
        assert_eq!(store.read_item_stock(&scope).unwrap()["a"], ItemCount { fir: 6, regular: 0 });
        // Другой дескриптор меняет файл: токен в .progress.guard инвалидирует кэш.
        assert_eq!(peer.save_item_count(&scope, "a", CountField::Fir, CountEdit::Set(10)).unwrap().fir, 10);
        let before_peer_read = store.scoped_file_reads_for_test();
        assert_eq!(store.save_item_count(&scope, "a", CountField::Fir, CountEdit::Increment).unwrap().fir, 11);
        assert_eq!(store.scoped_file_reads_for_test(), before_peer_read + 1);
        // Тёплый кэш не обходит межпроцессную блокировку.
        let lock = std::fs::File::options().read(true).write(true)
            .open(dir.path().join(".progress.guard")).unwrap();
        lock.lock().unwrap();
        let (started, ready) = channel();
        let (done, result) = channel();
        let writer = std::thread::spawn(move || {
            started.send(()).unwrap();
            done.send(store.save_item_count(&scope, "a", CountField::Fir, CountEdit::Increment)).unwrap();
        });
        ready.recv().unwrap();
        assert!(matches!(result.recv_timeout(Duration::from_millis(120)), Err(RecvTimeoutError::Timeout)));
        drop(lock);
        writer.join().unwrap();
        assert_eq!(result.recv().unwrap().unwrap().fir, 12);
    }

    #[test]
    fn settings_are_cached_in_memory_and_updated_on_save() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let file = dir.path().join("settings.json");
        std::fs::write(&file, br#"{"screenshotsDir":"a","compactMode":false}"#).unwrap();
        assert!(!store.load_settings().compact_mode);
        let reads_after_first = store.settings_reads_for_test();
        for _ in 0..5 {
            assert!(!store.load_settings().compact_mode);
        }
        assert_eq!(store.settings_reads_for_test(), reads_after_first, "настройки должны читаться из памяти");
        let first_snapshot = store.settings_snapshot();
        let second_snapshot = store.settings_snapshot();
        assert!(std::sync::Arc::ptr_eq(&first_snapshot, &second_snapshot));
        // Внешнее изменение файла не читается, пока кэш тёплый.
        std::fs::write(&file, br#"{"screenshotsDir":"a","compactMode":true}"#).unwrap();
        assert!(!store.load_settings().compact_mode);
        let mut next = store.load_settings();
        next.compact_mode = true;
        next.screenshots_dir = "b".into();
        next.cleanup_folder = "a".into();
        next.auto_clean_screenshots = true;
        store.save_settings(&next).unwrap();
        let cached = store.load_settings();
        assert!(cached.compact_mode);
        assert!(!cached.auto_clean_screenshots, "кэш хранит нормализованные настройки");
        // change_settings обязан читать диск: битый settings.json не перезаписывается.
        std::fs::write(&file, b"{").unwrap();
        assert!(store.update_settings(|s| s.compact_mode = false).is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"{");
    }

    #[test]
    fn corrupt_settings_read_does_not_poison_settings_snapshot_cache() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let file = dir.path().join("settings.json");
        std::fs::write(&file, b"{").unwrap();

        // Cold cache hit on unreadable settings.json falls back without poisoning cache.
        assert!(!store.settings_snapshot().compact_mode);
        assert!(store.settings_reads_for_test() >= 1);

        std::fs::write(&file, br#"{"screenshotsDir":"c","compactMode":true}"#).unwrap();
        let recovered = store.settings_snapshot();
        assert!(recovered.compact_mode);
        assert_eq!(recovered.screenshots_dir, "c");
    }

    #[test]
    fn load_scoped_returns_io_error_without_backup_and_recovers_from_bad_guard_bytes() {
        use std::io::Write;
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let scope = StockScope::default();

        // A directory at needed_preferences.json is an I/O error, never corrupt JSON backup.
        std::fs::create_dir_all(dir.path().join("needed_preferences.json")).unwrap();
        assert!(store.read_needed_preferences(&scope).is_err());
        let backups: Vec<_> = std::fs::read_dir(dir.path()).unwrap()
            .filter_map(|e| e.ok()).map(|e| e.path())
            .filter(|p| p.file_name().unwrap().to_string_lossy().contains(".corrupt-")).collect();
        assert!(backups.is_empty());

        // Non-UTF-8 bytes in .progress.guard must not break save_item_count.
        assert_eq!(store.save_item_count(&scope, "a", CountField::Fir, CountEdit::Set(3)).unwrap().fir, 3);
        let guard_path = dir.path().join(".progress.guard");
        {
            let mut f = std::fs::OpenOptions::new().write(true).truncate(true).open(&guard_path).unwrap();
            f.write_all(&[0xff, 0xfe, 0x00, 0x80]).unwrap();
        }
        assert_eq!(store.save_item_count(&scope, "a", CountField::Fir, CountEdit::Increment).unwrap().fir, 4);
        let repaired = std::fs::read_to_string(&guard_path).unwrap();
        assert!(!repaired.trim().is_empty());

        // External write + read_item_stock refreshes stock_cache so increment does not clobber it.
        std::fs::write(dir.path().join("item_stock.json"), br#"{"":{"a":{"fir":99,"regular":0}}}"#).unwrap();
        assert_eq!(store.read_item_stock(&scope).unwrap()["a"].fir, 99);
        assert_eq!(store.save_item_count(&scope, "a", CountField::Fir, CountEdit::Increment).unwrap().fir, 100);
    }

    #[test]
    fn item_stock_is_bound_to_selected_profile_wipe_and_legacy_owner_across_imports() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let other = AppStorage::new(dir.path()).unwrap();
        let root = StockScope::default();
        let count = ItemCount { fir: 2, regular: 4 };
        set_pair(&store, &root, "a", count).unwrap();
        let scope = StockScope {
            slot: Some(ProfileSlot { profile_id: "a".repeat(24), wipe: 20260101 }),
            legacy_profile_id: None,
        };
        store.select_profile(scope.slot.clone(), true).unwrap();
        assert!(other.read_item_stock(&scope).unwrap().is_empty());
        assert!(set_pair(&other, &root, "old", count).is_err());
        set_pair(&store, &scope, "b", count).unwrap();
        let mut imported: serde_json::Value = serde_json::from_str(&store.export_quest_progress_json().unwrap()).unwrap();
        assert!(imported.get("itemStock").is_none());
        imported["itemStock"] = serde_json::json!({"injected": count});
        store.import_quest_progress_json(&imported.to_string()).unwrap();
        for (id, wipe) in [("b", 20260101), ("a", 20260301)] {
            let next = StockScope {
                slot: Some(ProfileSlot { profile_id: id.repeat(24), wipe }),
                legacy_profile_id: None,
            };
            store.select_profile(next.slot.clone(), false).unwrap();
            assert!(other.read_item_stock(&next).unwrap().is_empty());
            assert!(other.read_item_stock(&scope).is_err());
            assert!(set_pair(&other, &scope, "late", count).is_err());
            assert!(store.import_quest_progress_json(&imported.to_string()).is_err());
            assert!(store.read_item_stock(&next).unwrap().is_empty());
            set_pair(&store, &next, "new", count).unwrap();
        }
        store.select_profile(scope.slot.clone(), false).unwrap();
        // A profile with stock but no quest edits must still appear in the picker.
        assert_eq!(store.list_profile_slots().unwrap().len(), 3);
        assert_eq!(store.read_item_stock(&scope).unwrap(), HashMap::from([("b".to_string(), count)]));
        store.select_profile(None, false).unwrap();
        store.import_quest_progress_json(r#"{"playerLevel":5,"lastPveProfileId":"aaaaaaaaaaaaaaaaaaaaaaaa"}"#).unwrap();
        let owner = StockScope { slot: None, legacy_profile_id: Some("a".repeat(24)) };
        assert!(store.read_item_stock(&owner).unwrap().is_empty());
        assert!(set_pair(&other, &root, "late", count).is_err());
        set_pair(&store, &owner, "owner", count).unwrap();
        store.import_quest_progress_json(r#"{"playerLevel":5}"#).unwrap();
        assert_eq!(store.read_item_stock(&root).unwrap(), HashMap::from([("a".to_string(), count)]));
    }

    #[test]
    fn profiles_and_wipes_are_independent_and_the_original_remains_available() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let legacy = store.update_progress(|p| p.player_level = 32).unwrap().0;
        let original = std::fs::read(dir.path().join("quest_progress.json")).unwrap();
        let a = ProfileSlot { profile_id: "a".repeat(24), wipe: 20240101 };
        let b = ProfileSlot { profile_id: "b".repeat(24), wipe: 20240101 };
        let copy = store.select_profile(Some(a.clone()), true).unwrap();
        assert_eq!(copy.player_level, 32);
        store.update_progress(|p| p.player_level = 33).unwrap();
        let exported = store.export_quest_progress_json().unwrap();
        assert_eq!(store.select_profile(Some(b), false).unwrap().player_level, 1);
        assert!(store.apply_progress_edit(&copy, &copy).is_err());
        assert!(store.import_quest_progress_json(&exported).is_err());
        store.update_progress(|p| p.player_level = 9).unwrap();
        assert!(store.select_profile(Some(a.clone()), true).is_err());
        assert_eq!(store.read_progress().unwrap().player_level, 9);
        let fresh = ProfileSlot { wipe: 20261001, ..a.clone() };
        assert_eq!(store.select_profile(Some(fresh), false).unwrap().player_level, 1);
        assert_eq!(store.select_profile(Some(a), false).unwrap().player_level, 33);
        assert_eq!(AppStorage::new(dir.path()).unwrap().read_progress().unwrap().player_level, 33);
        assert_eq!(store.select_profile(None, false).unwrap(), legacy);
        assert_eq!(std::fs::read(dir.path().join("quest_progress.json")).unwrap(), original);
    }

    #[test]
    fn concurrent_watcher_updates_are_not_lost() {
        let dir = TempDir::new().unwrap();
        // Release all threads together so they also race to create the missing
        // guard file, not only to take the lock.
        let start = std::sync::Barrier::new(12);
        std::thread::scope(|scope| {
            for i in 0..12 {
                let s = AppStorage::new(dir.path()).unwrap();
                let start = &start;
                scope.spawn(move || {
                    start.wait();
                    s.update_progress(|p| p.active_quest_ids.push(i.to_string())).unwrap();
                });
            }
        });
        let s = AppStorage::new(dir.path()).unwrap();
        assert_eq!(s.read_progress().unwrap().active_quest_ids.len(), 12);
    }

    #[test]
    fn malformed_progress_is_not_overwritten_by_watchers() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let path = dir.path().join("quest_progress.json");
        std::fs::write(&path, b"broken").unwrap();
        assert!(store.update_progress(|p| p.player_level = 42).is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"broken");
    }

    #[test]
    fn serialization_failure_does_not_remove_old_data() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        store.write_json_atomic("data.json", &7).unwrap();
        let bad = HashMap::from([((1,2), 3)]);
        assert!(store.write_json_atomic("data.json", &bad).is_err());
        assert_eq!(std::fs::read_to_string(dir.path().join("data.json")).unwrap(), "7");
    }

    #[test]
    fn settings_default_requires_confirmed_screenshot_folder() {
        let s = AppSettings::default();
        assert!(s.screenshots_dir.is_empty());
        assert!(!s.auto_clean_screenshots);
        assert_eq!(s.player_level, 1);
        assert_eq!(s.map_opacity, 0.85);
        assert_eq!(s.map_mode_hotkey, "CommandOrControl+Shift+O");
        assert_eq!(s.click_through_hotkey, "CommandOrControl+Shift+L");
        assert_eq!(s.spotlight_hotkey, "CommandOrControl+Shift+K");
        assert!(!s.ocr_enabled);
        assert_eq!(s.ocr_hotkey, "Alt+Q");
        assert_eq!(s.ocr_toast_duration_sec, 4);
        assert!(s.auto_hide_on_raid_end);
        assert!(s.auto_open_on_raid_start);
        assert!(s.auto_sync_quests_from_logs);
        assert!(s.sync_quests_on_screenshot);
        // v0.6.3 defaults
        assert!(s.delete_to_trash);
        assert!(s.trader_levels.is_empty());
    }

    #[test]
    fn cleanup_is_opt_in_for_each_folder_and_invalid_settings_survive_an_edit() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let file = dir.path().join("settings.json");
        std::fs::write(&file, br#"{"screenshotsDir":"old","autoCleanScreenshots":true}"#).unwrap();
        assert!(!store.load_settings().auto_clean_screenshots);
        store.update_settings(|s| { s.cleanup_folder = "old".into(); s.auto_clean_screenshots = true; }).unwrap();
        assert!(store.load_settings().auto_clean_screenshots);
        store.update_settings(|s| s.screenshots_dir = "new".into()).unwrap();
        assert!(!store.load_settings().auto_clean_screenshots);
        std::fs::write(&file, b"{").unwrap();
        assert!(store.update_settings(|s| s.compact_mode = true).is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"{");
    }

    #[test]
    fn v062_settings_without_new_fields_get_v063_defaults() {
        // 0.6.2 profile without `deleteToTrash` / `traderLevels` → new defaults.
        let v062 = r#"{"eftLogsDir":"","screenshotsDir":"","autoCleanScreenshots":true,"deleteDelayMs":250,"playerLevel":20}"#;
        let parsed: AppSettings = serde_json::from_str(v062).unwrap();
        assert!(parsed.delete_to_trash);
        assert!(parsed.trader_levels.is_empty());
        assert_eq!(parsed.player_level, 20);
    }

    #[test]
    fn game_mode_preferences_default_off_and_only_preferences_persist() {
        let dir = tempfile::tempdir().unwrap();
        let storage = AppStorage::new(dir.path()).unwrap();
        let mut old: AppSettings = serde_json::from_str(r#"{"mapMode":true}"#).unwrap();
        assert!(!old.game_mode_enabled && !old.auto_game_mode_on_minimize && !old.auto_game_mode_on_raid);
        old.game_mode_enabled = true;
        old.auto_game_mode_on_minimize = true;
        old.auto_game_mode_on_raid = true;
        storage.save_settings(&old).unwrap();
        let saved = serde_json::to_value(storage.load_settings()).unwrap();
        for key in ["gameModeEnabled", "autoGameModeOnMinimize", "autoGameModeOnRaid", "mapMode"] {
            assert_eq!(saved[key], true);
        }
        assert!(saved.get("raidActive").is_none() && saved.get("minimized").is_none());
    }

    #[test]
    fn v075_settings_without_map_hold_fields_get_v076_defaults_and_camel_case() {
        let v075 = r#"{"eftLogsDir":"","screenshotsDir":"","autoCleanScreenshots":false,"deleteDelayMs":250,"playerLevel":30}"#;
        let parsed: AppSettings = serde_json::from_str(v075).unwrap();
        assert!(parsed.map_hold_enabled);
        assert_eq!(parsed.map_hold_key_scan, 0x23);
        assert_eq!(parsed.map_hold_delay_ms, 800);
        assert_eq!(parsed.map_pin_button, crate::map_hold::MapPinButton::Left);

        let json = serde_json::to_string(&parsed).unwrap();
        assert!(json.contains("\"mapHoldEnabled\":true"));
        assert!(json.contains("\"mapHoldKeyScan\":35"));
        assert!(json.contains("\"mapHoldDelayMs\":800"));
        assert!(json.contains("\"mapPinButton\":\"left\""));

        let legacy_right: AppSettings = serde_json::from_str(r#"{"mapPinButton":"right"}"#).unwrap();
        assert_eq!(legacy_right.map_pin_button, crate::map_hold::MapPinButton::Right);
        let legacy_none: AppSettings = serde_json::from_str(r#"{"mapPinButton":"none"}"#).unwrap();
        assert_eq!(legacy_none.map_pin_button, crate::map_hold::MapPinButton::None);
    }

    #[test]
    fn trader_levels_roundtrip_camel_case() {
        let mut s = AppSettings::default();
        s.trader_levels.insert("Прапор".into(), 2);
        s.trader_levels.insert("Механик".into(), 3);
        let json = serde_json::to_string(&s).unwrap();
        assert!(json.contains("\"traderLevels\""));
        let back: AppSettings = serde_json::from_str(&json).unwrap();
        assert_eq!(back.trader_levels.get("Прапор"), Some(&2));
        assert_eq!(back.trader_levels.get("Механик"), Some(&3));
        assert_eq!(back, s);
    }

    #[test]
    fn deserializes_legacy_v010_settings_with_defaults() {
        let legacy = r#"{"eftLogsDir":"D:\\EFT\\Logs","screenshotsDir":"","autoCleanScreenshots":true,"deleteToTrash":false,"deleteDelayMs":300,"globalHotkey":"CommandOrControl+Shift+M","alwaysOnTop":true,"compactMode":false,"autoCenter":true,"autoFloor":true,"playerLevel":12}"#;
        let parsed: AppSettings = serde_json::from_str(legacy).unwrap();
        assert_eq!(parsed.eft_logs_dir, r"D:\EFT\Logs");
        assert_eq!(parsed.player_level, 12);
        assert!(parsed.always_on_top);
        assert!(!parsed.map_mode);
        assert_eq!(parsed.map_opacity, 0.85);
        assert_eq!(parsed.map_mode_hotkey, "CommandOrControl+Shift+O");
        assert_eq!(parsed.click_through_hotkey, "CommandOrControl+Shift+L");
        assert_eq!(parsed.spotlight_hotkey, "CommandOrControl+Shift+K");
        assert!(!parsed.ocr_enabled);
        assert_eq!(parsed.ocr_hotkey, "Alt+Q");
        assert_eq!(parsed.ocr_toast_duration_sec, 4);
        assert!(parsed.auto_map_mode_on_raid);
        assert!(parsed.auto_click_through_in_map_mode);
        assert!(parsed.auto_hide_on_raid_end);
        assert!(parsed.auto_open_on_raid_start);
        assert!(parsed.auto_sync_quests_from_logs);
        assert!(parsed.sync_quests_on_screenshot);
        assert!(parsed.normal_window_bounds.is_none());
        assert!(parsed.map_mode_window_bounds.is_none());
        assert!(!parsed.map_fade_markers);
        assert!(!parsed.map_use_tiles);
        assert_eq!(parsed.map_layers, MapLayerVisibility::default());
        // Explicit `"deleteToTrash":false` from an old profile is preserved (no forced migration).
        assert!(!parsed.delete_to_trash);
        assert!(parsed.trader_levels.is_empty());
    }

    #[test]
    fn map_layer_presets_preserve_legacy_pmc_and_save_scav_independently() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let legacy: AppSettings = serde_json::from_str(
            r#"{"mapLayers":{"locks":false,"spawnsPmc":true}}"#,
        ).unwrap();
        let mut settings = serde_json::to_value(legacy).unwrap();
        assert_eq!(settings["mapLayers"]["quests"], true);
        assert_eq!(settings["mapLayersScav"]["quests"], false);
        assert_eq!(settings["mapLayersScav"]["showRoute"], false);
        assert_eq!(settings["mapLayersScav"]["locks"], true);
        assert_eq!(settings["mapLayers"]["btrStops"], true);
        assert_eq!(settings["mapLayersScav"]["btrStops"], true);
        settings["mapLayersScav"]["btrStops"] = false.into();
        settings["mapLayersScav"]["quests"] = true.into();
        settings["mapLayersScav"]["spawnsScav"] = true.into();
        store.save_settings(&serde_json::from_value(settings).unwrap()).unwrap();
        let saved = serde_json::to_value(store.load_settings()).unwrap();
        assert_eq!(saved["mapLayersScav"]["quests"], true);
        assert_eq!(saved["mapLayersScav"]["spawnsScav"], true);
        assert_eq!(saved["mapLayersScav"]["spawnsPmc"], false);
        assert_eq!(saved["mapLayersScav"]["btrStops"], false);
        assert_eq!(saved["mapLayers"]["btrStops"], true);
        assert_eq!(saved["mapLayers"]["spawnsScav"], false);
        assert_eq!(saved["mapLayers"]["locks"], false);
    }

    #[test]
    fn saves_and_loads_map_layers_fade_and_tile_preference() {
        let tmp = TempDir::new().unwrap();
        let store = AppStorage::new(tmp.path()).unwrap();
        let mut s = AppSettings::default();
        s.map_fade_markers = true;
        s.map_use_tiles = true;
        s.map_layers.spawns_pmc = true;
        s.map_layers.locks = false;
        store.save_settings(&s).unwrap();

        let loaded = store.load_settings();
        assert!(loaded.map_fade_markers);
        assert!(loaded.map_use_tiles);
        assert!(loaded.map_layers.spawns_pmc);
        assert!(!loaded.map_layers.locks);
    }

    #[test]
    fn oversized_import_leaves_saved_progress_intact() {
        let dir = tempfile::tempdir().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        store.update_progress(|p| p.player_level = 23).unwrap();
        let raw = format!(r#"{{"playerLevel":1,"padding":"{}"}}"#, "я".repeat(1024 * 1024));
        let err = store.import_quest_progress_json(&raw).unwrap_err();
        assert!(err.to_string().contains("2 МиБ"));
        assert_eq!(store.read_progress().unwrap().player_level, 23);
    }

    #[test]
    fn fork_snapshots_before_progress_and_refuses_stale_owners() {
        let tmp = TempDir::new().unwrap();
        let store = AppStorage::new(tmp.path()).unwrap();
        let base = store.read_progress().unwrap();
        let mut next = base.clone();
        next.fork_choices.insert("chemical4".into(), "skier".into());
        next.completed_quest_ids.push("chosen".into());
        let bad = tmp.path().join("progress_snapshots.json");
        std::fs::create_dir(&bad).unwrap();
        assert!(store.apply_progress_edit(&base, &next).is_err());
        assert_eq!(store.read_progress().unwrap(), base);
        std::fs::remove_dir(bad).unwrap();
        assert_eq!(store.apply_progress_edit(&base, &next).unwrap(), next);
        assert_eq!(store.apply_progress_edit(&base, &next).unwrap(), next);
        let mut independent = base.clone();
        independent.completed_objective_ids.push("peer".into());
        let merged = store.apply_progress_edit(&base, &independent).unwrap();
        assert_eq!(merged.fork_choices, next.fork_choices);
        assert_eq!(merged.completed_objective_ids, independent.completed_objective_ids);
        assert!(store.apply_progress_edit(&base, &next).is_err());
        assert_eq!(store.read_progress().unwrap(), merged);
        let snaps = store.list_progress_snapshots().unwrap();
        assert_eq!(snaps.len(), 1);
        let mut foreign = base.clone();
        foreign.last_pve_profile_id = Some("foreign".into());
        assert!(store.apply_progress_edit(&foreign, &next).is_err());
        assert_eq!(store.restore_progress_snapshot(&snaps[0].id, true).unwrap(), base);
    }

    #[test]
    fn quest_progress_export_import_roundtrips() {
        let tmp = TempDir::new().unwrap();
        let store = AppStorage::new(tmp.path()).unwrap();
        let progress = QuestProgress {
            player_level: 15,
            active_quest_ids: vec!["q2".into()],
            completed_quest_ids: vec!["q1".into()],
            completed_objective_ids: vec!["obj1".into()],
            locked_override_ids: vec![],
            fork_conflict_sources: Default::default(),
            fork_choices: HashMap::from([("test".into(), "left".into())]),
            last_pve_profile_id: Some("abc".into()),
            profile_slot: None,
        };
        store.save_quest_progress(&progress).unwrap();
        let exported = store.export_quest_progress_json().unwrap();

        let tmp2 = TempDir::new().unwrap();
        let store2 = AppStorage::new(tmp2.path()).unwrap();
        let imported = store2.import_quest_progress_json(&exported).unwrap();
        assert_eq!(imported, progress);
        assert_eq!(store2.load_quest_progress(), progress);
    }

    #[test]
    fn hotfix_legacy_owner_guard_applies_to_ordinary_edits() {
        let d = TempDir::new().unwrap();
        let db = AppStorage::new(d.path()).unwrap();
        let a = QuestProgress { player_level: 2, last_pve_profile_id: Some("old".into()), ..Default::default() };
        let b = QuestProgress { player_level: 9, last_pve_profile_id: Some("new".into()), ..Default::default() };
        db.save_quest_progress(&a).unwrap();
        db.import_quest_progress_json(&serde_json::to_string(&b).unwrap()).unwrap();
        let file = d.path().join("quest_progress.json");
        let before = std::fs::read(&file).unwrap();
        let delayed = QuestProgress { completed_quest_ids: vec!["qa".into()], ..a.clone() };
        assert!(db.apply_progress_edit(&a,&delayed).is_err());
        assert!(db.apply_progress_edit(&b,&delayed).is_err());
        assert_eq!(std::fs::read(file).unwrap(), before);
        let peer = QuestProgress { completed_objective_ids: vec!["qb:o".into()], ..b.clone() };
        db.apply_progress_edit(&b,&peer).unwrap();
        let actual = db.apply_progress_edit(&b,&QuestProgress {player_level: 10, ..b.clone()}).unwrap();
        assert_eq!(actual.completed_objective_ids, peer.completed_objective_ids);
        assert_eq!(actual.last_pve_profile_id, b.last_pve_profile_id);
    }

    #[test]
    fn hotfix_map_collections_preserve_unreadable_bytes() {
        let d = TempDir::new().unwrap();
        let db = AppStorage::new(d.path()).unwrap();
        for (n, name) in ["quest_pin_overrides.json","user_markers.json","custom_maps.json"].iter().enumerate() {
            let path = d.path().join(name);
            let save = || match n { 0 => db.save_pin_overrides(&HashMap::new()), 1 => db.save_user_markers(&[]), _ => db.save_custom_maps(&[]) };
            save().unwrap(); // Missing file is writable.
            for raw in [b"{bad".as_slice(), &[0xff,0xfe], b"null"] {
                std::fs::write(&path, raw).unwrap();
                assert!(save().is_err(), "{name} must refuse a destructive overwrite");
                assert_eq!(std::fs::read(&path).unwrap(), raw);
            }
            std::fs::remove_file(&path).unwrap();
            std::fs::create_dir(&path).unwrap(); // real non-NotFound I/O error, even as admin
            assert!(save().is_err());
            assert!(path.is_dir());
        }
    }

    #[test]
    fn saves_and_loads_markers_overrides_and_custom_maps() {
        let tmp = TempDir::new().unwrap();
        let store = AppStorage::new(tmp.path()).unwrap();

        let mut overrides = HashMap::new();
        overrides.insert(
            "q1:obj1".into(),
            QuestPinOverride {
                task_id: "q1".into(),
                objective_id: "obj1".into(),
                map_key: "customs".into(),
                floor_name: None,
                x: 10.5,
                y: 2.0,
                z: -15.0,
            },
        );
        store.save_pin_overrides(&overrides).unwrap();
        assert_eq!(store.load_pin_overrides().unwrap().len(), 1);

        let markers = vec![UserMarker {
            id: "m1".into(),
            map_key: "woods".into(),
            floor_name: None,
            title: "Тайник в камнях".into(),
            note: "Проверять в тумане".into(),
            color: "#d9a441".into(),
            x: 120.0,
            y: 1.0,
            z: -30.0,
            created_at: "2026-12-07".into(),
        }];
        store.save_user_markers(&markers).unwrap();
        assert_eq!(store.load_user_markers().unwrap(), markers);

        let cal = vec![CustomMapCalibration {
            id: "cm1".into(),
            map_key: "customs".into(),
            title: "Кастомная Таможня".into(),
            image_path: "customs.png".into(),
            image_width: 1920.0,
            image_height: 1080.0,
            scale_x: 1.0,
            offset_x: 0.0,
            scale_y: 1.0,
            offset_y: 0.0,
            rotation_deg: 180.0,
        }];
        store.save_custom_maps(&cal).unwrap();
        assert_eq!(store.load_custom_maps().unwrap(), cal);
    }

    #[test]
    fn unreadable_user_data_is_never_replaced() {
        let tmp = TempDir::new().unwrap();
        let store = AppStorage::new(tmp.path()).unwrap();
        assert!(store.load_weapon_builds().unwrap().is_empty());
        store.save_weapon_builds(&[SavedWeaponBuild::default()]).unwrap();
        assert_eq!(store.load_weapon_builds().unwrap().len(), 1);
        let builds = tmp.path().join("weapon_builds.json");
        let circle = tmp.path().join("cultist_circle.json");
        for bytes in [b"{".as_slice(), &[0xff], b"null", b"42"] {
            for path in [&builds, &circle] { std::fs::write(path, bytes).unwrap(); }
            assert!(store.load_weapon_builds().is_err());
            assert!(store.load_cultist_state().is_err());
            assert!(store.save_weapon_builds(&[]).is_err());
            assert!(store.save_cultist_state(&Default::default()).is_err());
            for path in [&builds, &circle] { assert_eq!(std::fs::read(path).unwrap(), bytes); }
        }
        for bytes in [b"[]".as_slice(), br#"{"other":true}"#] {
            std::fs::write(&circle, bytes).unwrap();
            assert!(store.save_cultist_state(&Default::default()).is_err());
            assert_eq!(std::fs::read(&circle).unwrap(), bytes);
        }
        for path in [&builds, &circle] {
            std::fs::remove_file(path).unwrap();
            std::fs::create_dir(path).unwrap();
        }
        assert!(store.load_weapon_builds().is_err());
        assert!(store.load_cultist_state().is_err());
        assert!(store.save_weapon_builds(&[]).is_err());
        assert!(store.save_cultist_state(&Default::default()).is_err());
        assert!(builds.is_dir() && circle.is_dir());
    }

    #[test]
    fn concurrent_changes_invalidate_fork_confirmation() {
        for field in 0..5 {
            let tmp = TempDir::new().unwrap();
            let store = AppStorage::new(tmp.path()).unwrap();
            let base = store.read_progress().unwrap();
            let mut next = base.clone();
            next.fork_choices.insert("chemical4".into(), "skier".into());
            next.completed_quest_ids.push("chosen".into());
            let mut peer = base.clone();
            match field {
                0 => peer.player_level += 1,
                1 => peer.active_quest_ids.push("other".into()),
                2 => peer.completed_objective_ids.push("other".into()),
                3 => peer.locked_override_ids.push("other".into()),
                _ => peer.completed_quest_ids.push("other".into()),
            }
            store.apply_progress_edit(&base, &peer).unwrap();
            assert!(store.apply_progress_edit(&base, &next).is_err());
            assert_eq!(store.read_progress().unwrap(), peer);
            assert!(store.list_progress_snapshots().unwrap().is_empty());
        }
    }

    #[test]
    fn saves_and_loads_cultist_circle_state() {
        let tmp = TempDir::new().unwrap();
        let store = AppStorage::new(tmp.path()).unwrap();
        assert_eq!(store.load_cultist_state().unwrap(), CultistCircleState::default());

        let state = CultistCircleState {
            used_recipe_ids: vec!["fig_killa".into(), "fig_lightkeeper".into()],
            amulet_enabled: true,
            hideout_management_level: 25,
        };
        store.save_cultist_state(&state).unwrap();
        assert_eq!(store.load_cultist_state().unwrap(), state);
    }

    fn corrupt_backup_paths(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
        let mut paths: Vec<_> = std::fs::read_dir(dir).unwrap()
            .filter_map(|entry| {
                let path = entry.ok()?.path();
                path.file_name()?.to_string_lossy().contains(".corrupt-").then_some(path)
            })
            .collect();
        paths.sort();
        paths
    }

    #[test]
    fn progress_snapshots_rotate_to_the_last_ten_per_profile() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        for level in 1..=12 {
            store.update_progress(|p| p.player_level = level).unwrap();
            store.create_progress_snapshot(&format!("Снимок {level}")).unwrap();
        }
        let list = store.list_progress_snapshots().unwrap();
        assert_eq!(list.len(), MAX_PROGRESS_SNAPSHOTS);
        assert_eq!(list[0].reason, "Снимок 12");
        assert_eq!(list[0].player_level, 12);
        assert_eq!(list[9].reason, "Снимок 3");
        assert!(list.iter().all(|s| s.reason != "Снимок 1" && s.reason != "Снимок 2"));
        assert_eq!(AppStorage::new(dir.path()).unwrap().list_progress_snapshots().unwrap(), list);

        let restored = store.restore_progress_snapshot(&list[9].id, true).unwrap();
        assert_eq!(restored.player_level, 3);
        let after = store.list_progress_snapshots().unwrap();
        assert_eq!(after.len(), MAX_PROGRESS_SNAPSHOTS);
        assert_eq!(after[0].reason, "Перед откатом");
        assert_eq!(after[0].player_level, 12);
        assert!(after.iter().all(|s| s.reason != "Снимок 3"));
    }

    #[test]
    fn restore_requires_confirmation_and_backs_up_current_progress_first() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        store.update_progress(|p| {
            p.player_level = 20;
            p.active_quest_ids.push("q1".into());
        }).unwrap();
        let snap = store.create_progress_snapshot("Точка").unwrap();
        assert!(chrono::DateTime::parse_from_rfc3339(&snap.created_at).is_ok());
        assert_eq!(snap.quest_count, 1);
        store.update_progress(|p| {
            p.player_level = 45;
            p.active_quest_ids.clear();
            p.completed_quest_ids.push("q1".into());
        }).unwrap();
        let before = std::fs::read(dir.path().join("quest_progress.json")).unwrap();
        assert!(store.restore_progress_snapshot(&snap.id, false).is_err());
        assert_eq!(std::fs::read(dir.path().join("quest_progress.json")).unwrap(), before);
        assert_eq!(store.list_progress_snapshots().unwrap().len(), 1);

        let restored = store.restore_progress_snapshot(&snap.id, true).unwrap();
        assert_eq!(restored.player_level, 20);
        assert_eq!(restored.active_quest_ids, ["q1"]);
        assert!(restored.completed_quest_ids.is_empty());
        assert_eq!(store.read_progress().unwrap(), restored);
        let list = store.list_progress_snapshots().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].reason, "Перед откатом");
        assert_eq!(list[0].player_level, 45);
        assert_eq!(list[0].quest_count, 1);
        // The automatic pre-restore backup can itself be restored.
        let back = store.restore_progress_snapshot(&list[0].id, true).unwrap();
        assert_eq!(back.player_level, 45);
        assert_eq!(back.completed_quest_ids, ["q1"]);
        assert!(store.restore_progress_snapshot("missing", true).is_err());
    }

    #[test]
    fn import_creates_snapshot_before_overwriting_current_progress() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let slot = ProfileSlot { profile_id: "c".repeat(24), wipe: 20240101 };
        store.select_profile(Some(slot.clone()), false).unwrap();
        store.update_progress(|p| {
            p.player_level = 23;
            p.active_quest_ids.push("before".into());
        }).unwrap();
        let raw = format!(
            r#"{{"profileSlot":{{"profileId":"{}","wipe":20240101}},"playerLevel":7,"activeQuestIds":["after"],"completedQuestIds":[]}}"#,
            slot.profile_id
        );
        let imported = store.import_quest_progress_json(&raw).unwrap();
        assert_eq!(imported.player_level, 7);
        assert_eq!(imported.last_pve_profile_id.as_deref(), Some(slot.profile_id.as_str()));
        let list = store.list_progress_snapshots().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].reason, "Перед импортом JSON");
        assert_eq!(list[0].player_level, 23);
        assert_eq!(list[0].quest_count, 1);

        let restored = store.restore_progress_snapshot(&list[0].id, true).unwrap();
        assert_eq!(restored.player_level, 23);
        assert_eq!(restored.active_quest_ids, ["before"]);
        assert_eq!(restored.profile_slot, Some(slot.clone()));
        assert_eq!(restored.last_pve_profile_id.as_deref(), Some(slot.profile_id.as_str()));

        let count = store.list_progress_snapshots().unwrap().len();
        assert!(store.import_quest_progress_json("{").is_err());
        assert!(store.import_quest_progress_json(r#"{"playerLevel":1}"#).is_err());
        assert_eq!(store.list_progress_snapshots().unwrap().len(), count);
        assert_eq!(store.read_progress().unwrap().player_level, 23);
    }

    #[test]
    fn profile_switches_and_copy_create_snapshots_for_the_previous_profile() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        store.update_progress(|p| {
            p.player_level = 32;
            p.active_quest_ids.push("legacy-q".into());
        }).unwrap();
        let a = ProfileSlot { profile_id: "a".repeat(24), wipe: 20240101 };
        let b = ProfileSlot { profile_id: "b".repeat(24), wipe: 20240101 };
        let copied = store.select_profile(Some(a.clone()), true).unwrap();
        assert_eq!(copied.player_level, 32);
        assert!(store.list_progress_snapshots().unwrap().is_empty());
        store.update_progress(|p| p.player_level = 33).unwrap();

        store.select_profile(None, false).unwrap();
        let legacy_list = store.list_progress_snapshots().unwrap();
        assert_eq!(legacy_list.len(), 1);
        assert_eq!(legacy_list[0].reason, "Перед копированием профиля");
        assert_eq!(legacy_list[0].player_level, 32);
        assert_eq!(legacy_list[0].quest_count, 1);

        store.select_profile(Some(a.clone()), false).unwrap();
        let a_list = store.list_progress_snapshots().unwrap();
        assert_eq!(a_list.len(), 1);
        assert_eq!(a_list[0].reason, "Перед сменой профиля");
        assert_eq!(a_list[0].player_level, 33);
        // Selecting the already active profile is not a risky change.
        store.select_profile(Some(a.clone()), false).unwrap();
        assert_eq!(store.list_progress_snapshots().unwrap().len(), 1);
        // A rejected copy must not add a snapshot either.
        assert!(store.select_profile(Some(a.clone()), true).is_err());
        assert_eq!(store.list_progress_snapshots().unwrap().len(), 1);

        store.select_profile(Some(b.clone()), false).unwrap();
        assert!(store.list_progress_snapshots().unwrap().is_empty());
        store.select_profile(Some(a), false).unwrap();
        let a_list = store.list_progress_snapshots().unwrap();
        assert_eq!(a_list.len(), 2);
        assert!(a_list.iter().all(|s| s.reason == "Перед сменой профиля" && s.player_level == 33));

        store.select_profile(Some(b), false).unwrap();
        let b_list = store.list_progress_snapshots().unwrap();
        assert_eq!(b_list.len(), 1);
        assert_eq!(b_list[0].player_level, 1);
        assert_eq!(b_list[0].reason, "Перед сменой профиля");
    }

    #[test]
    fn corrupt_current_progress_does_not_block_import_restore_or_profile_switch() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let slot = ProfileSlot { profile_id: "d".repeat(24), wipe: 20240101 };
        let corrupt = b"{broken progress";
        std::fs::write(dir.path().join("quest_progress.json"), corrupt).unwrap();

        let imported = store.import_quest_progress_json(r#"{"playerLevel":5,"activeQuestIds":["x"]}"#).unwrap();
        assert_eq!(imported.player_level, 5);
        let backups = corrupt_backup_paths(dir.path());
        assert_eq!(backups.len(), 1);
        assert_eq!(std::fs::read(&backups[0]).unwrap(), corrupt);

        store.select_profile(Some(slot.clone()), false).unwrap();
        store.update_progress(|p| {
            p.player_level = 12;
            p.active_quest_ids.push("snap".into());
        }).unwrap();
        let snap = store.create_progress_snapshot("До порчи").unwrap();
        let progress_file = dir.path().join(format!(
            "profiles/{}/20240101/quest_progress.json", slot.profile_id
        ));
        let slot_dir = progress_file.parent().unwrap();
        std::fs::write(&progress_file, b"not json").unwrap();

        let restored = store.restore_progress_snapshot(&snap.id, true).unwrap();
        assert_eq!(restored.player_level, 12);
        assert_eq!(restored.active_quest_ids, ["snap"]);
        let slot_backups = corrupt_backup_paths(slot_dir);
        assert_eq!(slot_backups.len(), 1);
        assert_eq!(std::fs::read(&slot_backups[0]).unwrap(), b"not json");
        assert_eq!(store.list_progress_snapshots().unwrap().len(), 1);

        // Switching away from a corrupt profile also preserves its bytes.
        std::fs::write(&progress_file, b"[broken").unwrap();
        let other = ProfileSlot { profile_id: "e".repeat(24), wipe: 20240101 };
        assert_eq!(store.select_profile(Some(other), false).unwrap().player_level, 1);
        assert_eq!(corrupt_backup_paths(slot_dir).len(), 2);
    }

    #[test]
    fn corrupt_snapshots_file_is_preserved_and_does_not_block_snapshot_operations() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        store.update_progress(|p| p.player_level = 8).unwrap();
        let corrupted = b"{not an array";
        std::fs::write(dir.path().join("progress_snapshots.json"), corrupted).unwrap();

        assert!(store.list_progress_snapshots().unwrap().is_empty());
        let backups = corrupt_backup_paths(dir.path());
        assert_eq!(backups.len(), 1);
        assert_eq!(std::fs::read(&backups[0]).unwrap(), corrupted);

        let snap = store.create_progress_snapshot("После порчи").unwrap();
        assert_eq!(snap.player_level, 8);
        let list = store.list_progress_snapshots().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].reason, "После порчи");

        std::fs::write(dir.path().join("progress_snapshots.json"), b"").unwrap();
        assert!(store.list_progress_snapshots().unwrap().is_empty());
        assert_eq!(corrupt_backup_paths(dir.path()).len(), 2);
        let imported = store.import_quest_progress_json(r#"{"playerLevel":6}"#).unwrap();
        assert_eq!(imported.player_level, 6);
        let list = store.list_progress_snapshots().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].reason, "Перед импортом JSON");
    }

    fn raid(id: &str, map: &str) -> RaidRecord {
        RaidRecord {
            id: id.into(),
            map_key: map.into(),
            raw_map: Some(map.into()),
            side: RaidSide::Pmc,
            started_at: "2026-12-15T10:00:00+03:00".into(),
            ended_at: "2026-12-15T10:35:00+03:00".into(),
            duration_secs: 2100,
            outcome: "completed".into(),
            end_reason: "LocalRaidEnd".into(),
            quests_completed: vec!["q1".into()],
            quests_started: vec![],
            quests_failed: vec![],
            note: String::new(), tags: vec![],
        }
    }

    #[test]
    fn raid_annotations_round_trip_and_reject_switching_owners() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let root = StockScope::default();
        store.append_raid_record(&raid("same", "customs")).unwrap();
        store.append_raid_record(&raid("newer", "woods")).unwrap();
        store.annotate_raid(&root, "same", "Личная заметка".into(), vec!["квест".into()]).unwrap();
        let rows = store.list_raid_history().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].id, "newer");
        assert_eq!(rows[1].note, "Личная заметка");
        let slot = ProfileSlot { profile_id:"a".repeat(24), wipe:20260101 };
        store.select_profile(Some(slot), false).unwrap();
        store.append_raid_record(&raid("same", "woods")).unwrap();
        assert!(store.annotate_raid(&root, "same", "Старый текст".into(), vec![]).is_err());
        assert!(store.list_raid_history().unwrap()[0].note.is_empty());
    }

    #[test]
    fn raid_history_rotates_isolated_per_profile_and_preserves_corrupt_files() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        store.append_raid_record(&raid("root-1", "customs")).unwrap();
        store.append_raid_record(&raid("root-2", "woods")).unwrap();
        let root = store.list_raid_history().unwrap();
        assert_eq!(root.len(), 2);
        assert_eq!(root[0].id, "root-2");
        assert_eq!(root[1].id, "root-1");
        assert!(std::fs::read_dir(dir.path()).unwrap()
            .any(|e| e.unwrap().file_name().to_string_lossy() == "raid_history.json"));

        let a = ProfileSlot { profile_id: "a".repeat(24), wipe: 20240101 };
        let b = ProfileSlot { profile_id: "b".repeat(24), wipe: 20240101 };
        store.select_profile(Some(a.clone()), false).unwrap();
        assert!(store.list_raid_history().unwrap().is_empty());
        for i in 0..(MAX_RAID_HISTORY + 5) {
            store.append_raid_record(&raid(&format!("a-{i}"), "customs")).unwrap();
        }
        let list = store.list_raid_history().unwrap();
        assert_eq!(list.len(), MAX_RAID_HISTORY);
        assert_eq!(list[0].id, "a-104");
        assert_eq!(list[MAX_RAID_HISTORY - 1].id, "a-5");
        assert_eq!(AppStorage::new(dir.path()).unwrap().list_raid_history().unwrap(), list);

        store.select_profile(Some(b), false).unwrap();
        assert!(store.list_raid_history().unwrap().is_empty());
        store.append_raid_record(&raid("b-1", "streets-of-tarkov")).unwrap();
        store.select_profile(Some(a.clone()), false).unwrap();
        assert_eq!(store.list_raid_history().unwrap(), list);

        let slot_dir = dir.path().join("profiles").join(&a.profile_id).join("20240101");
        std::fs::write(slot_dir.join("raid_history.json"), b"{broken").unwrap();
        assert!(store.list_raid_history().unwrap().is_empty());
        let backups = corrupt_backup_paths(&slot_dir);
        assert_eq!(backups.len(), 1);
        assert_eq!(std::fs::read(&backups[0]).unwrap(), b"{broken");
        assert_eq!(store.append_raid_record(&raid("a-new", "lighthouse")).unwrap().len(), 1);
    }

    #[test]
    fn targeted_raid_append_rejects_profile_switch_and_keeps_explicit_legacy_slot() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let a = ProfileSlot { profile_id: "a".repeat(24), wipe: 20240101 };
        let b = ProfileSlot { profile_id: "b".repeat(24), wipe: 20240101 };
        store.select_profile(Some(a.clone()), false).unwrap();
        store.append_raid_record_for(Some(&a), &raid("a-1", "customs")).unwrap();

        // A raid resolved for A must not leak into B after a concurrent switch.
        store.select_profile(Some(b.clone()), false).unwrap();
        let err = store.append_raid_record_for(Some(&a), &raid("a-2", "woods")).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput);
        assert!(store.list_raid_history().unwrap().is_empty());
        let b_records = store.append_raid_record_for(Some(&b), &raid("b-1", "factory")).unwrap();
        assert_eq!(b_records.len(), 1);

        // The legacy root profile is an explicit `None` target.
        store.select_profile(None, false).unwrap();
        let legacy = store.append_raid_record_for(None, &raid("legacy-1", "lighthouse")).unwrap();
        assert_eq!(legacy.len(), 1);
        assert_eq!(legacy[0].id, "legacy-1");
    }

    #[test]
    fn catalog_freshness_tracks_success_failure_and_legacy_mtime() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        let missing = store.catalog_freshness();
        for entry in [&missing.market, &missing.weapons, &missing.tasks] {
            assert_eq!(entry.state, "missing");
            assert!(!entry.last_attempt_failed);
        }

        // Legacy caches without the metadata file fall back to the file mtime.
        for file in ["market_cache.json", "weapon_catalog.json", "catalog_cache.json"] {
            std::fs::write(store.cache_dir().join(file), b"{}").unwrap();
        }
        let legacy = store.catalog_freshness();
        for entry in [&legacy.market, &legacy.weapons, &legacy.tasks] {
            assert_eq!(entry.state, "fresh");
            assert!(chrono::DateTime::parse_from_rfc3339(entry.last_success_at.as_deref().unwrap()).is_ok());
        }

        let old = (chrono::Local::now() - chrono::Duration::days(2))
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
        let now = chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false);
        let meta = serde_json::json!({
            "market": { "lastSuccessAt": old, "lastAttemptAt": old, "lastAttemptFailed": false },
            "weapons": { "lastSuccessAt": now, "lastAttemptAt": now, "lastAttemptFailed": false },
            "tasks": { "lastSuccessAt": now, "lastAttemptAt": now, "lastAttemptFailed": true, "lastError": "сеть" }
        });
        std::fs::write(store.catalog_meta_file(), serde_json::to_vec(&meta).unwrap()).unwrap();
        let reported = store.catalog_freshness();
        assert_eq!(reported.market.state, "stale");
        assert_eq!(reported.market.last_success_at.as_deref(), Some(old.as_str()));
        assert_eq!(reported.weapons.state, "fresh");
        assert_eq!(reported.tasks.state, "offline");
        assert_eq!(reported.tasks.last_error.as_deref(), Some("сеть"));

        store.mark_catalog_sync_failed(CacheKind::Market, "нет сети").unwrap();
        let failed = store.catalog_freshness();
        assert_eq!(failed.market.state, "offline");
        assert!(failed.market.last_attempt_failed);
        assert_eq!(failed.market.last_success_at.as_deref(), Some(old.as_str()));
        assert_eq!(failed.market.last_error.as_deref(), Some("нет сети"));

        store.touch_catalog_success(CacheKind::Market).unwrap();
        let recovered = store.catalog_freshness();
        assert_eq!(recovered.market.state, "fresh");
        assert!(!recovered.market.last_attempt_failed);
        assert!(recovered.market.last_error.is_none());

        std::fs::remove_file(store.cache_dir().join("market_cache.json")).unwrap();
        store.mark_catalog_sync_failed(CacheKind::Market, "нет сети").unwrap();
        assert_eq!(store.catalog_freshness().market.state, "missing");
    }

    #[test]
    fn failed_cache_writes_do_not_touch_freshness_metadata() {
        let dir = TempDir::new().unwrap();
        let store = AppStorage::new(dir.path()).unwrap();
        assert!(!store.catalog_meta_file().exists());
        assert!(store.save_cached_weapons(&WeaponCatalog::default()).is_err());
        assert!(!store.catalog_meta_file().exists());
        let market = crate::market::MarketCatalog {
            schema_version: 1,
            updated_at: String::new(),
            source: "test".into(),
            items: vec![],
        };
        assert!(store.save_market_cache(&market).is_err());
        assert!(!store.catalog_meta_file().exists());
        let catalog = TarkovCatalog {
            updated_at: String::new(),
            source: "test".into(),
            maps: vec![],
            tasks: vec![],
            hideout: vec![],
            crafts: vec![],
        };
        assert!(store.save_cached_catalog(&catalog).is_err());
        assert!(!store.catalog_meta_file().exists());
    }
}


#[derive(Deserialize)] struct ForkDef {id:String, branches:Vec<ForkBranch>}
#[derive(Deserialize)] struct ForkBranch {key:String,ids:Vec<String>}
impl QuestProgress {
 pub fn blocked_branches(&self)->std::collections::HashSet<&'static str>{
    static DEFS:std::sync::OnceLock<Vec<ForkDef>>=std::sync::OnceLock::new();
    let mut out=std::collections::HashSet::new();
    if self.fork_choices.is_empty(){return out}
    let defs=DEFS.get_or_init(||serde_json::from_str(include_str!("../../../../src/data/questForks.json")).expect("bundled quest fork schema"));
    for f in defs { if let Some(c)=self.fork_choices.get(&f.id){if f.branches.iter().any(|b|&b.key==c){for b in &f.branches {if &b.key!=c {out.extend(b.ids.iter().map(String::as_str));}}}}} out
 }
 pub fn reconcile_forks(&mut self,source:&str){let blocked=self.blocked_branches();
   self.fork_conflict_sources.retain(|id,_|blocked.contains(id.as_str())&&(self.completed_quest_ids.contains(id)||self.active_quest_ids.contains(id)));
   for id in self.completed_quest_ids.iter().chain(&self.active_quest_ids){if blocked.contains(id.as_str()){self.fork_conflict_sources.entry(id.clone()).or_insert_with(||source.to_owned());}}
 }
}

#[cfg(test)]#[test]fn blocked_branch_marks_import_and_log_evidence_without_erasure(){
 let q="597a160786f77477531d39d2".to_owned();
 let mut p=QuestProgress::default();p.fork_choices.insert("chemical4".into(),"skier".into());p.completed_quest_ids.push(q.clone());
 p.reconcile_forks("импорт");p.reconcile_forks("скан журнала EFT");
 assert!(p.blocked_branches().contains(q.as_str()));assert!(p.completed_quest_ids.contains(&q));assert_eq!(p.fork_conflict_sources.get(&q).map(String::as_str),Some("импорт"));
 p.fork_choices.clear();p.reconcile_forks("откат");assert!(p.fork_conflict_sources.is_empty());assert!(p.completed_quest_ids.contains(&q));
}
