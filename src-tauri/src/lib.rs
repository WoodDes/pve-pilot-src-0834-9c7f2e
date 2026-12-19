mod ocr_service;
mod map_hold_service;
mod map_images;
mod hotkeys;
mod watcher_service;

use map_hold_service::{
    begin_animated_collapse, clamp_mini_bounds_to_monitor, collapse_window_if_expanded,
    compute_context_ok, compute_origin_rect, mini_hit_rect_on_screen, monitor_bounds_and_scale,
    pin_window_on_main, point_in_screen_rect, MapHoldOriginRect, MapHoldSavedWindow,
    MapHoldService,
};
use ocr_service::{
    capture_and_ocr_near_cursor, capture_foreground_hwnd, cycle_window_keyboard_layout,
    force_focus_window, get_active_keyboard_layout, get_cursor_screen_pos,
    list_available_ocr_languages, restore_foreground_window, OcrLanguagesInfo, OcrToastPayload,
};
use pilot_core::coords::CustomMapCalibration;
use pilot_core::detect::{detect_eft_paths, DetectedPaths};
#[cfg(debug_assertions)]
use pilot_core::exfil_ocr::{match_exfil_with_overrides, ExfilOcrMatchResult};
use pilot_core::history::PveQuestScanResult;
#[cfg(debug_assertions)]
use pilot_core::logs::{EftLogStreamParser, GameMode, LogParsedEvent};
use pilot_core::map_hold::{clamp_delay, sanitize_scan, HoldConfig};
use pilot_core::market::{
    best_bilingual_display_query, fetch_tarkov_dev_market, match_price_check,
    MarketCatalog, MarketDictionaryMetadata, MARKET_SCHEMA_VERSION,
};
use pilot_core::ocr_overrides::{OcrConfidence, OcrKind, OcrOverride, RecentOcrLine};
#[cfg(debug_assertions)]
use pilot_core::screenshot::{parse_eft_screenshot, PlayerPosition};
use pilot_core::storage::{
    AppSettings, AppStorage, CacheKind, CatalogFreshness, CultistCircleState, ProfileSlot, ProgressSnapshotInfo,
    CountEdit, CountField, ItemCount, ItemStock, QuestPinOverride, QuestProgress, RaidRecord, SavedWeaponBuild, StockScope,
    NeededPreferences, UserMarker, WindowBounds,
};
use pilot_core::tarkov_api::{
    fetch_and_cache_svg, CatalogMap, TarkovCatalog,
};
use pilot_core::weapons::{
    fetch_pve_weapon_catalog, WeaponCatalog, WEAPON_CATALOG_SCHEMA_VERSION,
};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};
use watcher_service::{emit_log, sync_quest_history, trigger_startup_quest_sync, LogEventMessage, WatcherManager, WatcherStatus};
#[cfg(debug_assertions)]
use watcher_service::{handle_parsed_log_event, ActiveExfilsPayload, RaidSidePayload, WatcherEventCtx};

/// Preserve poison for fail-closed checks (in particular screenshot cleanup).
trait SafeLock<T> {
    #[track_caller]
    fn lock_safe(&self) -> std::sync::MutexGuard<'_, T>;
}

impl<T> SafeLock<T> for Mutex<T> {
    fn lock_safe(&self) -> std::sync::MutexGuard<'_, T> {
        let caller = std::panic::Location::caller();
        self.lock().unwrap_or_else(|e| {
            tracing::warn!("Восстановление блокировки после паники в {caller}");
            e.into_inner()
        })
    }
}

struct SpotlightRestoreState {
    was_visible: bool,
    was_map_mode: bool,
    was_click_through: bool,
    was_always_on_top: bool,
    prev_bounds: Option<WindowBounds>,
    prev_foreground_hwnd: isize,
}

#[derive(Debug, Clone, Copy)]
struct MarketWarmToken {
    version: u64,
}

#[derive(Default)]
struct MarketCacheState {
    loading: bool,
    loaded: bool,
    value: Option<Arc<MarketCatalog>>,
    version: u64,
}

/// Lazily loaded market catalog shared between background startup warm-up,
/// commands and OCR scans without blocking `setup` on disk I/O.
struct MarketCache {
    state: Mutex<MarketCacheState>,
    ready: Condvar,
}

impl MarketCache {
    fn new() -> Self {
        Self {
            state: Mutex::new(MarketCacheState::default()),
            ready: Condvar::new(),
        }
    }

    fn begin_warm(&self) -> Option<MarketWarmToken> {
        let mut st = self.state.lock_safe();
        if st.loaded || st.loading {
            return None;
        }
        st.loading = true;
        Some(MarketWarmToken { version: st.version })
    }

    fn abort_warm(&self, token: MarketWarmToken) {
        let mut st = self.state.lock_safe();
        if st.version == token.version {
            st.loading = false;
        }
        drop(st);
        self.ready.notify_all();
    }

    fn finish_warm(
        &self,
        token: MarketWarmToken,
        loaded: Option<MarketCatalog>,
    ) -> Option<Arc<MarketCatalog>> {
        let mut st = self.state.lock_safe();
        st.loading = false;
        if st.version == token.version && st.value.is_none() {
            st.value = loaded.map(Arc::new);
        }
        st.loaded = true;
        let result = st.value.clone();
        drop(st);
        self.ready.notify_all();
        result
    }

    fn try_get(&self) -> Option<Option<Arc<MarketCatalog>>> {
        let st = self.state.lock_safe();
        if st.value.is_some() || st.loaded {
            Some(st.value.clone())
        } else {
            None
        }
    }

    fn publish(&self, catalog: Arc<MarketCatalog>) -> Arc<MarketCatalog> {
        let mut st = self.state.lock_safe();
        st.value = Some(Arc::clone(&catalog));
        st.loaded = true;
        st.loading = false;
        st.version = st.version.wrapping_add(1);
        drop(st);
        self.ready.notify_all();
        catalog
    }

    fn get_or_load(&self, storage: &AppStorage) -> Option<Arc<MarketCatalog>> {
        let token = {
            let mut st = self.state.lock_safe();
            loop {
                if st.value.is_some() || st.loaded {
                    return st.value.clone();
                }
                if !st.loading {
                    st.loading = true;
                    break MarketWarmToken { version: st.version };
                }
                st = self.ready.wait(st).unwrap_or_else(|e| e.into_inner());
            }
        };
        let mut guard = ScopedWarmGuard {
            cache: self,
            token: Some(token),
        };
        let loaded = storage.load_market_cache();
        let token = guard.token.take().expect("warm token present");
        self.finish_warm(token, loaded)
    }
}

struct ScopedWarmGuard<'a> {
    cache: &'a MarketCache,
    token: Option<MarketWarmToken>,
}

impl Drop for ScopedWarmGuard<'_> {
    fn drop(&mut self) {
        if let Some(token) = self.token.take() {
            self.cache.abort_warm(token);
        }
    }
}

fn start_market_cache_warm(cache: &Arc<MarketCache>, storage: &Arc<AppStorage>) {
    let Some(token) = cache.begin_warm() else { return; };
    let cache = Arc::clone(cache);
    let storage = Arc::clone(storage);
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = ScopedWarmGuard {
            cache: cache.as_ref(),
            token: Some(token),
        };
        let loaded = storage.load_market_cache();
        if let Some(token) = guard.token.take() {
            cache.finish_warm(token, loaded);
        }
    });
}

/// Порядок вложенных блокировок (пропуск звеньев допустим):
/// watchers → active_map_key → status → recent_ocr или storage → cleanup_choice,
/// map_hold_saved → click_through, toast_lifecycle → toast_payload.
/// raid_tracker отпускать до status и записи истории. Остальные мьютексы
/// брать по одному. Не держать std::sync::MutexGuard через await.
struct AppState {
    storage: Arc<AppStorage>,
    ocr_maps: Mutex<HashMap<String, Arc<CatalogMap>>>,
    cleanup_choice: Mutex<Option<String>>,
    watchers: Arc<Mutex<WatcherManager>>,
    quest_warnings: Mutex<Option<Vec<LogEventMessage>>>,
    click_through: Arc<Mutex<bool>>,
    market_cache: Arc<MarketCache>,
    resize_throttle: Mutex<map_hold_service::ResizeThrottle>,
    spotlight_saved: Arc<Mutex<Option<SpotlightRestoreState>>>,
    map_hold_saved: Arc<Mutex<Option<MapHoldSavedWindow>>>,
    map_mini_bounds: Mutex<Option<WindowBounds>>,
    map_mini_rect: Mutex<Option<MapHoldOriginRect>>,
    map_mini_dragging: AtomicBool,
    minimized: AtomicBool,
    map_hold: Arc<MapHoldService>,
    toast_seq: AtomicU64,
    toast_payload: Mutex<Option<OcrToastPayload>>,
    toast_lifecycle: tokio::sync::Mutex<()>,
    ocr_generation: AtomicU64,
    recent_ocr: Mutex<RecentOcr>,
    ocr_requests: tokio::sync::mpsc::Sender<()>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BootstrapState {
    settings: AppSettings,
    detected_paths: DetectedPaths,
    watcher_status: WatcherStatus,
    quest_progress: QuestProgress,
    map_data_errors: HashMap<String, String>,
    pin_overrides: HashMap<String, QuestPinOverride>,
    user_markers: Vec<UserMarker>,
    custom_maps: Vec<CustomMapCalibration>,
    cultist_state: CultistCircleState,
    weapon_builds: Vec<SavedWeaponBuild>,
    cached_catalog: Option<TarkovCatalog>,
    // Omitted on map startup. Explicit null means a requested cache miss.
    #[serde(skip_serializing_if = "Option::is_none")]
    cached_market: Option<Option<Arc<MarketCatalog>>>,
    market_stale: bool,
    weapons_stale: bool,
    catalog_freshness: CatalogFreshness,
    map_mini_rect: Option<MapHoldOriginRect>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WeaponCatalogResponse {
    catalog: Option<WeaponCatalog>,
    stale: bool,
}

#[derive(Serialize)]
#[serde(untagged)]
enum CatalogPayload<T> {
    Full(T),
    Summary { count: usize },
}

fn market_payload(data: Arc<MarketCatalog>, defer: bool) -> CatalogPayload<Arc<MarketCatalog>> {
    if defer { CatalogPayload::Summary { count: data.items.len() } } else { CatalogPayload::Full(data) }
}

fn weapon_payload(data: WeaponCatalog, defer: bool) -> CatalogPayload<WeaponCatalog> {
    if defer { CatalogPayload::Summary { count: data.weapons.len() } } else { CatalogPayload::Full(data) }
}

#[derive(Serialize)]
struct CatalogSyncResults {
    market: Result<CatalogPayload<Arc<MarketCatalog>>, String>,
    weapons: Result<CatalogPayload<WeaponCatalog>, String>,
    catalog: Result<TarkovCatalog, String>,
}

#[test]
fn deferred_catalogs_keep_current_schema_and_independent_errors() {
    let mut market: MarketCatalog = serde_json::from_value(serde_json::json!({
        "schemaVersion": MARKET_SCHEMA_VERSION, "updatedAt": "2000-01-01", "source": "test",
        "items": [{"id":"x","name":"X","shortName":"X","enSlug":"x","width":1,"height":1,
                   "noFlea":false,"pricePerSlot":1,"category":"test"}]
    })).unwrap();
    let cached = Arc::new(market.clone());
    assert!(Arc::ptr_eq(&cached, &market_for_ui(Some(&cached)).unwrap()));
    market.schema_version -= 1;
    assert!(market_for_ui(Some(&Arc::new(market.clone()))).is_none());
    market.schema_version += 1;
    market.items.clear();
    assert!(market_for_ui(Some(&Arc::new(market))).is_none());
    assert!(market_for_ui(None).is_none());
    let reply = CatalogSyncResults {
        market: Ok(market_payload(cached, true)),
        weapons: Ok(weapon_payload(WeaponCatalog::default(), true)),
        catalog: Err("offline".into()),
    };
    let json = serde_json::to_value(reply).unwrap();
    assert_eq!(json["market"]["Ok"], serde_json::json!({"count": 1}));
    assert_eq!(json["weapons"]["Ok"], serde_json::json!({"count": 0}));
    assert_eq!(json["catalog"]["Err"], "offline");
}

#[test]
fn toast_reuses_bursts_then_releases_the_hidden_webview() {
    assert_eq!(toast_delays(4_000), [(4_000, false), (20_000, true)]);
    assert_eq!(toast_delays(15_000)[0], (15_000, false));
}

#[test]
fn catalog_sync_ipc_keeps_successes_and_errors_separate() {
    let reply = CatalogSyncResults {
        market: Err("offline".into()),
        weapons: Ok(weapon_payload(WeaponCatalog::default(), false)),
        catalog: Err("JSON".into()),
    };
    let json = serde_json::to_value(reply).unwrap();
    assert_eq!(json["market"]["Err"], "offline");
    assert!(json["weapons"]["Ok"]["weapons"].is_array());
    assert_eq!(json["catalog"]["Err"], "JSON");
}

#[test]
fn seed_ocr_map_works_offline_and_never_overwrites_synchronized_exits() {
    let dir = tempfile::tempdir().unwrap();
    let storage = AppStorage::new(dir.path()).unwrap();
    let cached = storage.load_cached_catalog();
    let index = Mutex::new(cached.map_or_else(HashMap::new, |c| ocr_index(&c.maps)));
    assert!(index.lock_safe().is_empty());
    let map: CatalogMap = serde_json::from_value(serde_json::json!({
        "id": "m", "normalizedName": "customs", "name": "Таможня",
        "extracts": [{"id": "a", "name": "КПП Диких", "faction": "scav"}]
    })).unwrap();
    register_seed_map(&index, "woods", Some(map.clone()));
    assert!(index.lock_safe().is_empty());
    register_seed_map(&index, "customs", Some(map.clone()));
    let current = index.lock_safe()["customs"].clone();
    let result = pilot_core::exfil_ocr::match_exfil_ocr_lines(&["04:59".into(), "КПП Диких".into()], &current);
    assert_eq!(result.raid_seconds_left, Some(299));
    assert_eq!(result.inferred_side, Some(pilot_core::logs::RaidSide::Scav));
    let mut synced = map.clone();
    synced.extracts[0].id = "synced".into();
    *index.lock_safe() = ocr_index(&[synced]);
    register_seed_map(&index, "customs", Some(map));
    assert_eq!(index.lock_safe()["customs"].extracts[0].id, "synced");
}

#[test]
fn failed_sync_outcome_marks_only_that_catalog_offline_without_losing_success() {
    let dir = tempfile::tempdir().unwrap();
    let storage = AppStorage::new(dir.path()).unwrap();
    std::fs::write(dir.path().join("cache/market_cache.json"), b"{}").unwrap();
    std::fs::write(dir.path().join("cache/weapon_catalog.json"), b"{}").unwrap();
    let result: Result<(), String> = publish_sync_failure(
        &storage, CacheKind::Market, Err("нет сети".into()),
    );
    assert_eq!(result.unwrap_err(), "нет сети");
    let freshness = storage.catalog_freshness();
    assert_eq!(freshness.market.state, "offline");
    assert_eq!(freshness.market.last_error.as_deref(), Some("нет сети"));
    assert_eq!(freshness.weapons.state, "fresh");
    assert_eq!(freshness.tasks.state, "missing");

    assert!(publish_sync_failure(&storage, CacheKind::Market, Ok(())).is_ok());
    assert_eq!(storage.catalog_freshness().market.state, "offline");
}

#[test]
fn settings_snapshot_is_cached_in_memory_and_refreshed_on_save() {
    let dir = tempfile::tempdir().unwrap();
    let storage = AppStorage::new(dir.path()).unwrap();
    let mut initial = AppSettings::default();
    initial.ocr_enabled = true;
    storage.save_settings(&initial).unwrap();
    let first = storage.settings_snapshot();
    assert!(first.ocr_enabled);

    // Simulate an external edit of settings.json: cached hot paths must not reread it.
    let mut external = initial.clone();
    external.ocr_enabled = false;
    std::fs::write(
        dir.path().join("settings.json"),
        serde_json::to_vec(&external).unwrap(),
    )
    .unwrap();
    for _ in 0..10 {
        let snap = storage.settings_snapshot();
        assert!(snap.ocr_enabled);
        assert!(Arc::ptr_eq(&first, &snap));
    }

    storage.save_settings(&external).unwrap();
    let updated = storage.settings_snapshot();
    assert!(!updated.ocr_enabled);
    assert!(Arc::ptr_eq(&updated, &storage.settings_snapshot()));
}

#[cfg(test)]
fn test_market_catalog_with_id(id: &str) -> MarketCatalog {
    serde_json::from_value(serde_json::json!({
        "schemaVersion": MARKET_SCHEMA_VERSION,
        "updatedAt": "2000-01-01",
        "source": "test",
        "items": [{
            "id": id, "name": "X", "shortName": "X", "enSlug": "x",
            "width": 1, "height": 1, "noFlea": false, "pricePerSlot": 1, "category": "test"
        }]
    }))
    .unwrap()
}

#[test]
fn market_cache_waiters_block_until_warm_finishes() {
    let dir = tempfile::tempdir().unwrap();
    let storage = AppStorage::new(dir.path()).unwrap();
    let cache = Arc::new(MarketCache::new());
    let token = cache.begin_warm().expect("first warm starts");
    assert!(cache.begin_warm().is_none(), "second warm is deduplicated");

    let (result_tx, result_rx) = std::sync::mpsc::channel();
    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let thread_cache = Arc::clone(&cache);
    let handle = std::thread::spawn(move || {
        started_tx.send(()).unwrap();
        result_tx.send(thread_cache.get_or_load(&storage)).unwrap();
    });
    started_rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap();
    assert!(
        result_rx.recv_timeout(std::time::Duration::from_millis(100)).is_err(),
        "waiter must block while the background warm is running"
    );

    let loaded = cache
        .finish_warm(token, Some(test_market_catalog_with_id("warm")))
        .expect("warm result applied");
    assert_eq!(loaded.items[0].id, "warm");
    let from_waiter = result_rx
        .recv_timeout(std::time::Duration::from_secs(2))
        .unwrap()
        .expect("catalog returned to waiter");
    assert_eq!(from_waiter.items[0].id, "warm");
    assert!(Arc::ptr_eq(&loaded, &from_waiter));
    handle.join().unwrap();
    assert!(cache.begin_warm().is_none(), "loaded cache must not warm again");
}

#[test]
fn market_cache_publish_wakes_waiters_and_is_not_overwritten_by_stale_warm() {
    let dir = tempfile::tempdir().unwrap();
    let storage = Arc::new(AppStorage::new(dir.path()).unwrap());
    let cache = Arc::new(MarketCache::new());
    let token = cache.begin_warm().unwrap();
    let (result_tx, result_rx) = std::sync::mpsc::channel();
    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let thread_cache = Arc::clone(&cache);
    let thread_storage = Arc::clone(&storage);
    let handle = std::thread::spawn(move || {
        started_tx.send(()).unwrap();
        result_tx.send(thread_cache.get_or_load(&thread_storage)).unwrap();
    });
    started_rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap();
    assert!(result_rx.recv_timeout(std::time::Duration::from_millis(100)).is_err());

    let published = cache.publish(Arc::new(test_market_catalog_with_id("fresh")));
    let from_waiter = result_rx
        .recv_timeout(std::time::Duration::from_secs(2))
        .unwrap()
        .expect("published catalog wakes waiter");
    assert!(Arc::ptr_eq(&published, &from_waiter));
    assert_eq!(from_waiter.items[0].id, "fresh");

    let after_stale = cache
        .finish_warm(token, Some(test_market_catalog_with_id("stale")))
        .expect("current value returned");
    assert!(
        Arc::ptr_eq(&published, &after_stale),
        "stale warm result must not overwrite the published catalog"
    );
    assert_eq!(after_stale.items[0].id, "fresh");
    let current = cache.get_or_load(&storage).expect("published catalog stays");
    assert!(Arc::ptr_eq(&published, &current));
    handle.join().unwrap();
}

#[test]
fn dictionary_projection_reads_legacy_disk_without_prices_and_rejects_old_schema() {
    let root = tempfile::tempdir().unwrap();
    let storage = AppStorage::new(root.path()).unwrap();
    let mut old = test_market_catalog_with_id("game-item");
    old.updated_at = "2021-01-01T00:00:00Z".into(); // stale but still usable offline
    storage.save_market_cache(&old).unwrap();
    let disk = storage.load_market_dictionary_metadata().unwrap();
    let warm = MarketDictionaryMetadata::from_catalog(&old).unwrap();
    assert_eq!(disk, warm);
    assert_eq!(serde_json::to_value(disk).unwrap(), serde_json::json!({
        "updatedAt": old.updated_at,
        "items": [{"id": old.items[0].id, "name": old.items[0].name}],
    }));
    old.schema_version = MARKET_SCHEMA_VERSION - 1;
    storage.save_market_cache(&old).unwrap();
    assert!(storage.load_market_dictionary_metadata().is_none());
}

#[test]
fn market_cache_fallback_reads_disk_when_started_without_warm() {
    let dir = tempfile::tempdir().unwrap();
    let storage = AppStorage::new(dir.path()).unwrap();
    storage
        .save_market_cache(&test_market_catalog_with_id("disk"))
        .unwrap();
    let cache = MarketCache::new();
    let first = cache.get_or_load(&storage).expect("loads cache/market_cache.json");
    assert_eq!(first.items[0].id, "disk");
    let second = cache.get_or_load(&storage).expect("served from memory");
    assert!(Arc::ptr_eq(&first, &second));
    assert!(cache.begin_warm().is_none());

    let empty_dir = tempfile::tempdir().unwrap();
    let empty_storage = AppStorage::new(empty_dir.path()).unwrap();
    let empty_cache = MarketCache::new();
    assert!(empty_cache.get_or_load(&empty_storage).is_none());
    assert!(empty_cache.begin_warm().is_none());
}

#[tokio::test]
async fn ocr_job_timeout_releases_slot_and_stays_reusable() {
    let slot = tokio::sync::Semaphore::new(1);
    let cancel = Arc::new(AtomicBool::new(false));
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let (done_tx, done_rx) = std::sync::mpsc::channel::<bool>();
    let cancel_for_job = Arc::clone(&cancel);
    let result = run_ocr_job(
        &slot,
        std::time::Duration::from_millis(50),
        Arc::clone(&cancel),
        move |job_cancel| {
            let _ = release_rx.recv_timeout(std::time::Duration::from_secs(5));
            let _ = done_tx.send(job_cancel.load(Ordering::Acquire));
            cancel_for_job.load(Ordering::Acquire)
        },
    )
    .await;
    let err = result.expect_err("hung OCR job must time out");
    assert!(err.contains("таймаут"), "unexpected error: {err}");
    assert!(cancel.load(Ordering::Acquire), "timeout must signal cancellation");
    assert_eq!(slot.available_permits(), 1, "slot must be released after timeout");

    // The slot is reusable even while the timed-out blocking thread is still stuck.
    let quick = run_ocr_job(
        &slot,
        std::time::Duration::from_secs(1),
        Arc::new(AtomicBool::new(false)),
        |_| 42u32,
    )
    .await;
    assert_eq!(quick.expect("slot reusable"), 42);
    assert_eq!(slot.available_permits(), 1);

    release_tx.send(()).unwrap();
    assert!(
        done_rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap(),
        "job must observe the cancellation flag after timeout"
    );
}

#[test]
fn market_cache_recovers_after_warm_panic_and_try_get_is_nonblocking() {
    let dir = tempfile::tempdir().unwrap();
    let storage = AppStorage::new(dir.path()).unwrap();
    storage
        .save_market_cache(&test_market_catalog_with_id("disk_after_panic"))
        .unwrap();
    let cache = MarketCache::new();
    let token = cache.begin_warm().unwrap();
    assert!(cache.try_get().is_none(), "in-flight warm must stay nonblocking");

    let panic_res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _guard = ScopedWarmGuard {
            cache: &cache,
            token: Some(token),
        };
        panic!("simulated warm panic");
    }));
    assert!(panic_res.is_err());

    let loaded = cache
        .get_or_load(&storage)
        .expect("cache must recover and load after warm unwind");
    assert_eq!(loaded.items[0].id, "disk_after_panic");
    assert!(cache.try_get().flatten().is_some());
}

fn sync_map_hold(app: &AppHandle, state: &AppState) {
    let settings = state.storage.settings_snapshot();
    let spotlight_open = state.spotlight_saved.lock_safe().is_some();
    state.map_hold.sync_from_app(app, &settings, spotlight_open);
    sync_map_mode_hit_test_with_settings(app, state, &settings);
}

fn collapse_map_hold_if_active(
    app: &AppHandle,
    state: &AppState,
    restore_focus: bool,
) -> Option<WindowBounds> {
    let settings = state.storage.settings_snapshot();
    let cfg = HoldConfig::from(settings.as_ref());
    state.map_hold.request_exit();
    collapse_window_if_expanded(app, restore_focus, cfg)
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let state = app.state::<AppState>();
        let visible = win.is_visible().unwrap_or(true);
        if visible {
            let _ = collapse_map_hold_if_active(app, state.inner(), false);
            let _ = win.hide();
        } else {
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
        sync_map_hold(app, state.inner());
    }
}

pub(crate) fn show_main_window_no_focus(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let visible = win.is_visible().unwrap_or(true);
    let minimized = win.is_minimized().unwrap_or(false);
    if visible && !minimized {
        let state = app.state::<AppState>();
        sync_map_hold(app, state.inner());
        return;
    }
    let prev_fg = capture_foreground_hwnd();
    #[cfg(target_os = "windows")]
    {
        if minimized {
            let _ = win.unminimize();
        }
        if let Ok(hwnd) = win.hwnd() {
            ocr_service::show_window_no_activate(hwnd.0 as isize);
        } else {
            let _ = win.show();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = win.show();
        if minimized {
            let _ = win.unminimize();
        }
    }
    if prev_fg != 0 {
        restore_foreground_window(prev_fg);
    }
    let state = app.state::<AppState>();
    sync_map_hold(app, state.inner());
    emit_log(app, "info", "Автооткрытие окна карты при старте рейда");
}

pub(crate) fn hide_main_window_on_raid_end(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.spotlight_saved.lock_safe().is_some() {
        return;
    }
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    if !win.is_visible().unwrap_or(false) {
        return;
    }
    let collapsed_bounds = collapse_map_hold_if_active(app, state.inner(), false);
    let settings = state.storage.load_settings();
    let bounds_to_save = if settings.map_mode {
        collapsed_bounds.or_else(|| state.map_mini_bounds.lock_safe().clone())
    } else {
        collapsed_bounds.or_else(|| capture_window_bounds(&win))
    };
    if let Some(bounds) = bounds_to_save {
        save_bounds(&state.storage, bounds);
    }
    let _ = win.hide();
    sync_map_hold(app, state.inner());
    emit_log(
        app,
        "info",
        "Окно карты скрыто после рейда (вернуть: хоткей или трей)",
    );
}

pub(crate) fn sync_map_mode_hit_test(app: &AppHandle, state: &AppState) {
    let settings = state.storage.settings_snapshot();
    sync_map_mode_hit_test_with_settings(app, state, &settings);
}

fn sync_map_mode_hit_test_with_settings(
    app: &AppHandle,
    state: &AppState,
    settings: &AppSettings,
) {
    let Some(win) = app.get_webview_window("main") else {
        state.map_hold.sync_mini_hit_test(None);
        return;
    };
    #[cfg(target_os = "windows")]
    let own_hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let own_hwnd = 0isize;

    let spotlight_open = state.spotlight_saved.lock_safe().is_some();
    let hold_active = state.map_hold_saved.lock_safe().is_some();
    let click_through = *state.click_through.lock_safe();
    let dragging = state.map_mini_dragging.load(Ordering::Acquire);
    let visible = win.is_visible().unwrap_or(false) && !win.is_minimized().unwrap_or(false);

    if !settings.map_mode || !visible || spotlight_open || hold_active || click_through || dragging
    {
        state.map_hold.sync_mini_hit_test(None);
        #[cfg(target_os = "windows")]
        if own_hwnd != 0 {
            ocr_service::set_overlay_click_through(own_hwnd, click_through, click_through);
        }
        return;
    }

    if let Some((full, _)) = monitor_bounds_and_scale(&win) {
        let mini = state
            .map_mini_bounds
            .lock_safe()
            .clone()
            .or_else(|| settings.map_mode_window_bounds.clone())
            .unwrap_or_else(|| default_map_mode_bounds(&win));
        let rect = mini_hit_rect_on_screen(&mini, &full);
        state.map_hold.sync_mini_hit_test(Some(rect));
        #[cfg(target_os = "windows")]
        if own_hwnd != 0 {
            let (cx, cy) = ocr_service::get_cursor_screen_pos();
            let inside = point_in_screen_rect(cx, cy, rect);
            ocr_service::set_overlay_click_through(own_hwnd, !inside, !inside);
        }
    } else {
        state.map_hold.sync_mini_hit_test(None);
        #[cfg(target_os = "windows")]
        if own_hwnd != 0 {
            ocr_service::set_overlay_click_through(own_hwnd, false, false);
        }
    }
}

fn enter_fullscreen_map_mode_surface(
    app: &AppHandle,
    state: &AppState,
    win: &tauri::WebviewWindow,
    settings: &AppSettings,
) -> Option<MapHoldOriginRect> {
    if win.is_maximized().unwrap_or(false) {
        let _ = win.unmaximize();
    }
    let raw_mini = state
        .map_mini_bounds
        .lock_safe()
        .clone()
        .or_else(|| settings.map_mode_window_bounds.clone())
        .unwrap_or_else(|| default_map_mode_bounds(win));
    let Some((full, scale)) = monitor_bounds_and_scale(win) else {
        apply_physical_bounds(win, &raw_mini);
        let _ = win.set_always_on_top(true);
        return None;
    };
    let clamped = clamp_mini_bounds_to_monitor(&raw_mini, &full);
    let origin = compute_origin_rect(&clamped, &full, scale);
    *state.map_mini_bounds.lock_safe() = Some(clamped.clone());
    *state.map_mini_rect.lock_safe() = Some(origin);
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = win.hwnd() {
        ocr_service::set_window_borderless_dwm(hwnd.0 as isize, true);
        ocr_service::set_window_bounds_no_activate(
            hwnd.0 as isize,
            full.x,
            full.y,
            full.width,
            full.height,
            true,
            false,
        );
    } else {
        apply_physical_bounds(win, &full);
        let _ = win.set_always_on_top(true);
    }
    #[cfg(not(target_os = "windows"))]
    {
        apply_physical_bounds(win, &full);
        let _ = win.set_always_on_top(true);
    }
    let _ = app.emit("ui:map-mini-rect", Some(origin));
    Some(origin)
}

fn set_click_through_internal(app: &AppHandle, state: &AppState, enabled: bool) -> Result<bool, String> {
    #[cfg(not(target_os = "windows"))]
    if let Some(win) = app.get_webview_window("main") {
        win.set_ignore_cursor_events(enabled)
            .map_err(|e| e.to_string())?;
    }
    *state.click_through.lock_safe() = enabled;
    sync_map_mode_hit_test(app, state);
    let _ = app.emit("ui:click-through-changed", enabled);
    Ok(enabled)
}

fn save_bounds(storage: &AppStorage, bounds: WindowBounds) {
    if let Err(err) = storage.update_settings(|st| {
        if st.map_mode { st.map_mode_window_bounds = Some(bounds); }
        else { st.normal_window_bounds = Some(bounds); }
    }) { tracing::warn!("Сохранение положения окна — {err}"); }
}

fn change_hotkeys(app: &AppHandle, storage: &AppStorage, change: impl FnOnce(&mut AppSettings)) -> Result<(), String> {
    storage.change_settings(|prev| {
        let mut next = prev.clone();
        change(&mut next);
        hotkeys::apply(app, Some(&prev), &next, || storage.save_settings(&next).map_err(|e| e.to_string()))
    })
}

fn resolve_effective_paths(settings: &AppSettings) -> (Option<PathBuf>, Option<PathBuf>, DetectedPaths) {
    let detected = detect_eft_paths(
        if settings.eft_logs_dir.trim().is_empty() {
            None
        } else {
            Some(settings.eft_logs_dir.as_str())
        },
        if settings.screenshots_dir.trim().is_empty() {
            None
        } else {
            Some(settings.screenshots_dir.as_str())
        },
    );
    let logs_dir = detected.eft_logs_dir.as_ref().map(PathBuf::from);
    let screens_dir = detected.screenshots_dir.as_ref().map(PathBuf::from);
    (logs_dir, screens_dir, detected)
}

#[tauri::command]
async fn open_marker_tuning(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("marker-tuning") {
        window.unminimize().map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    WebviewWindowBuilder::new(&app, "marker-tuning", WebviewUrl::App("markers.html".into()))
        .title("Pilot · Отладка значков карты")
        .inner_size(400.0, 640.0)
        .min_inner_size(340.0, 360.0)
        .always_on_top(true)
        .build().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_game_mode_signals(window: tauri::WebviewWindow, state: State<'_, AppState>) -> Result<GameModeSignals, String> {
    let minimized = window.is_minimized().map_err(|e| e.to_string())?;
    let raid_active = state.watchers.lock_safe().raid_active();
    Ok(GameModeSignals { minimized, raid_active })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GameModeSignals {
    minimized: bool,
    raid_active: bool,
}

#[tauri::command]
async fn get_bootstrap_state(app: AppHandle, defer_market: Option<bool>) -> Result<BootstrapState, String> {
    tauri::async_runtime::spawn_blocking(move || load_bootstrap(app.state::<AppState>().inner(), defer_market.unwrap_or(false)))
        .await.map_err(|e| e.to_string())
}

fn market_for_ui(cached: Option<&Arc<MarketCatalog>>) -> Option<Arc<MarketCatalog>> {
    cached.filter(|c| c.schema_version >= MARKET_SCHEMA_VERSION && !c.items.is_empty()).cloned()
}

#[tauri::command]
async fn get_cached_market(state: State<'_, AppState>) -> Result<Option<Arc<MarketCatalog>>, String> {
    let cache = Arc::clone(&state.market_cache);
    let storage = Arc::clone(&state.storage);
    let cached = tauri::async_runtime::spawn_blocking(move || cache.get_or_load(&storage))
        .await
        .map_err(|e| e.to_string())?;
    Ok(market_for_ui(cached.as_ref()))
}

#[tauri::command]
async fn get_market_dictionary_metadata(
    state: State<'_, AppState>,
) -> Result<Option<MarketDictionaryMetadata>, String> {
    let cache = Arc::clone(&state.market_cache);
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        // An explicit request for the dictionary never warms the full market on its own.
        if let Some(catalog) = cache.try_get().flatten() {
            if let Some(metadata) = MarketDictionaryMetadata::from_catalog(&catalog) {
                return Some(metadata);
            }
        }
        storage.load_market_dictionary_metadata()
    }).await.map_err(|e| e.to_string())
}

fn load_bootstrap(state: &AppState, defer_market: bool) -> BootstrapState {
    let settings = state.storage.load_settings();
    let (_, _, detected_paths) = resolve_effective_paths(&settings);
    let watcher_status = state.watchers.lock_safe().status();
    let quest_progress = state.storage.load_quest_progress();
    fn for_display<T: Default>(r: std::io::Result<T>, key: &str, errors: &mut HashMap<String, String>) -> T {
        r.unwrap_or_else(|e| { errors.insert(key.to_owned(), e.to_string()); T::default() })
    }
    let mut map_data_errors = HashMap::new();
    let pin_overrides = for_display(state.storage.load_pin_overrides(), "overrides", &mut map_data_errors);
    let user_markers = for_display(state.storage.load_user_markers(), "markers", &mut map_data_errors);
    let custom_maps = for_display(state.storage.load_custom_maps(), "custom_maps", &mut map_data_errors);
    let cultist_state = for_display(state.storage.load_cultist_state(), "cultist_state", &mut map_data_errors);
    let weapon_builds = for_display(state.storage.load_weapon_builds(), "weapon_builds", &mut map_data_errors);
    let cached_catalog = state.storage.load_cached_catalog()
        .filter(|c| !c.maps.is_empty() && !c.tasks.is_empty());
    if let Some(catalog) = &cached_catalog {
        let mut maps = state.ocr_maps.lock_safe();
        if maps.is_empty() { *maps = ocr_index(&catalog.maps); }
    }
    let (cached_market, market_stale) = if defer_market {
        let stale = match state.market_cache.try_get() {
            Some(cached) => {
                market_for_ui(cached.as_ref()).is_none()
                    || state.storage.is_market_cache_stale(3600)
            }
            None => state.storage.is_market_cache_stale(3600),
        };
        (None, stale)
    } else {
        let cached = state.market_cache.get_or_load(&state.storage);
        let market = market_for_ui(cached.as_ref());
        let stale = market.is_none() || state.storage.is_market_cache_stale(3600);
        (Some(market), stale)
    };
    // Metadata only: check the schema when the tab actually opens.
    let weapons_stale = state.storage.is_weapons_cache_stale(43200);
    let catalog_freshness = state.storage.catalog_freshness();
    let map_mini_rect = if settings.map_mode {
        *state.map_mini_rect.lock_safe()
    } else {
        None
    };

    BootstrapState {
        settings,
        detected_paths,
        watcher_status,
        quest_progress,
        map_data_errors,
        pin_overrides,
        user_markers,
        custom_maps,
        cultist_state,
        weapon_builds,
        cached_catalog,
        cached_market,
        market_stale,
        weapons_stale,
        catalog_freshness,
        map_mini_rect,
    }
}

#[tauri::command]
fn save_cultist_state(
    state: State<'_, AppState>,
    cultist_state: CultistCircleState,
) -> Result<(), String> {
    state
        .storage
        .save_cultist_state(&cultist_state)
        .map_err(|e| e.to_string())
}

// Deserialize just the barter slice; serde skips the other (large) arrays in the disk cache.
#[derive(serde::Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct BarterSlice {
    #[serde(default)] updated_at: String,
    #[serde(default)] barters: Vec<pilot_core::weapons::CatalogBarter>,
}
#[tauri::command]
async fn read_barter_slice(state: State<'_, AppState>) -> Result<BarterSlice, String> {
    let path = state.storage.cache_dir().join("weapon_catalog.json");
    tauri::async_runtime::spawn_blocking(move || {
        match std::fs::File::open(path) {
            Ok(f) => serde_json::from_reader(std::io::BufReader::new(f)).map_err(|e| e.to_string()),
            Err(e) if e.kind()==std::io::ErrorKind::NotFound => Ok(BarterSlice::default()),
            Err(e) => Err(e.to_string()),
        }
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_weapon_catalog(state: State<'_, AppState>) -> Result<WeaponCatalogResponse, String> {
    let storage = Arc::clone(&state.storage);
    let valid = tauri::async_runtime::spawn_blocking(move || storage.load_cached_weapons())
        .await.map_err(|e| e.to_string())?
        .filter(|c| c.schema_version >= WEAPON_CATALOG_SCHEMA_VERSION && !c.weapons.is_empty());
    let stale = valid.is_none() || state.storage.is_weapons_cache_stale(43200);
    Ok(WeaponCatalogResponse { catalog: valid, stale })
}

fn mark_sync_failed(storage: &AppStorage, kind: CacheKind, err: &str) {
    if let Err(e) = storage.mark_catalog_sync_failed(kind, err) {
        tracing::warn!("Не удалось сохранить метаданные кэша: {e}");
    }
}

fn publish_sync_failure<T>(
    storage: &AppStorage,
    kind: CacheKind,
    result: Result<T, String>,
) -> Result<T, String> {
    result.map_err(|err| {
        mark_sync_failed(storage, kind, &err);
        err
    })
}

#[tauri::command]
async fn sync_weapon_catalog(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<WeaponCatalog, String> {
    emit_log(
        &app,
        "info",
        "Обновление каталога оружия, обвесов и бартеров (json.tarkov.dev)...",
    );
    let data = fetch_pve_weapon_catalog().await.map_err(|e| {
        let err = e.to_string();
        mark_sync_failed(&state.storage, CacheKind::Weapons, &err);
        err
    })?;
    publish_sync_failure(
        &state.storage,
        CacheKind::Weapons,
        publish_weapons(&app, &state, data),
    )
}

fn publish_weapons(app: &AppHandle, state: &AppState, catalog: WeaponCatalog) -> Result<WeaponCatalog, String> {
    state
        .storage
        .save_cached_weapons(&catalog)
        .map_err(|e| e.to_string())?;
    emit_log(
        &app,
        "info",
        format!(
            "База оружия обновлена: {} стволов, {} модулей",
            catalog.weapons.len(),
            catalog.mods.len()
        ),
    );
    Ok(catalog)
}

#[tauri::command]
fn get_weapon_builds(state: State<'_, AppState>) -> Result<Vec<SavedWeaponBuild>, String> {
    state.storage.load_weapon_builds().map_err(|e| e.to_string())
}

#[tauri::command]
fn save_weapon_builds(
    state: State<'_, AppState>,
    builds: Vec<SavedWeaponBuild>,
) -> Result<(), String> {
    state
        .storage
        .save_weapon_builds(&builds)
        .map_err(|e| e.to_string())
}

fn register_seed_map(index: &Mutex<HashMap<String, Arc<CatalogMap>>>, key: &str, fallback: Option<CatalogMap>) {
    if let Some(map) = fallback.filter(|m| !key.is_empty() && m.normalized_name == key) {
        index.lock_safe().entry(key.into()).or_insert_with(|| Arc::new(map));
    }
}

#[tauri::command]
fn set_active_map(state: State<'_, AppState>, map_key: String, fallback_map: Option<CatalogMap>) {
    register_seed_map(&state.ocr_maps, &map_key, fallback_map);
    state.watchers.lock_safe().set_active_map(&map_key);
}

#[cfg(debug_assertions)]
#[tauri::command]
fn simulate_exfil_ocr(
    app: AppHandle,
    state: State<'_, AppState>,
    lines: Vec<String>,
    map_key: String,
    fallback_map: Option<CatalogMap>,
) -> ExfilOcrMatchResult {
    let resolved_map = state
        .storage
        .load_cached_catalog()
        .and_then(|c| c.maps.into_iter().find(|m| m.normalized_name == map_key))
        .or_else(|| fallback_map.filter(|m| m.normalized_name == map_key));

    let Some(map) = resolved_map else {
        return ExfilOcrMatchResult {
            recent: VecDeque::new(),
            confidence: None,
            matched_extract_ids: vec![],
            matched_transit_ids: vec![],
            inferred_side: None,
            raid_seconds_left: None,
            raw_lines: lines,
        };
    };

    let (revision, rules) = overrides_for_scan(&app, &state);
    let mut matched = match_exfil_with_overrides(&lines, &map, &rules);
    if remember_exfils(&state.recent_ocr, revision, std::mem::take(&mut matched.recent)) {
        notify_recent_ocr(&app);
    }
    if !matched.matched_extract_ids.is_empty() || !matched.matched_transit_ids.is_empty() {
        let _ = app.emit(
            "eft:active-exfils",
            ActiveExfilsPayload {
                confidence: matched.confidence,
                map_key: map_key.clone(),
                extract_ids: matched.matched_extract_ids.clone(),
                transit_ids: matched.matched_transit_ids.clone(),
                inferred_side: matched.inferred_side,
                raid_seconds_left: matched.raid_seconds_left,
                raw_lines: matched.raw_lines.clone(),
            },
        );
        emit_log(
            &app,
            "info",
            format!(
                "[Симуляция O+O] {} -> найдено выходов: {}",
                map_key,
                matched.matched_extract_ids.len() + matched.matched_transit_ids.len()
            ),
        );
        if let Some(inf) = matched.inferred_side {
            let _ = app.emit(
                "eft:raid-side-changed",
                RaidSidePayload {
                    side: inf,
                    source: "ExfilOCR".into(),
                },
            );
        }
    }
    matched
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    mut settings: AppSettings,
) -> Result<WatcherStatus, String> {
    let prev = state.storage.change_settings(|prev| {
        // Slow UI snapshots never own the native window state or shortcut assignments.
        settings.normal_window_bounds.clone_from(&prev.normal_window_bounds);
        settings.map_mode_window_bounds.clone_from(&prev.map_mode_window_bounds);
        settings.map_mode = prev.map_mode;
        settings.always_on_top = prev.always_on_top;
        settings.global_hotkey.clone_from(&prev.global_hotkey);
        settings.map_mode_hotkey.clone_from(&prev.map_mode_hotkey);
        settings.click_through_hotkey.clone_from(&prev.click_through_hotkey);
        settings.spotlight_hotkey.clone_from(&prev.spotlight_hotkey);
        settings.ocr_hotkey.clone_from(&prev.ocr_hotkey);
        settings.map_hold_key_scan = sanitize_scan(settings.map_hold_key_scan);
        settings.map_hold_delay_ms = clamp_delay(settings.map_hold_delay_ms);
        if settings.auto_clean_screenshots {
            let existing = prev.auto_clean_screenshots && prev.cleanup_folder == settings.cleanup_folder;
            let picked = state.cleanup_choice.lock()
                .is_ok_and(|choice| choice.as_ref() == Some(&settings.cleanup_folder));
            if settings.cleanup_folder != settings.screenshots_dir || (!existing && !picked)
                || (!existing && !std::path::Path::new(&settings.cleanup_folder).is_dir()) {
                return Err("Подтвердите папку очистки скриншотов".into());
            }
        } else {
            settings.cleanup_folder.clear();
        }
        let save = || state.storage.save_settings(&settings).map_err(|e| e.to_string());
        if prev.ocr_enabled != settings.ocr_enabled {
            hotkeys::apply(&app, Some(&prev), &settings, save)?;
        } else { save()?; }
        if prev.auto_clean_screenshots != settings.auto_clean_screenshots || prev.cleanup_folder != settings.cleanup_folder {
            state.cleanup_choice.lock_safe().take();
        }
        Ok(prev)
    })?;
    if prev.auto_sync_quests_from_logs && !settings.auto_sync_quests_from_logs { state.storage.invalidate_scans(); }
    if prev.ocr_enabled && !settings.ocr_enabled { state.ocr_generation.fetch_add(1, Ordering::AcqRel); }
    state.map_hold.update_config(HoldConfig::from(&settings));
    sync_map_hold(&app, state.inner());

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(if settings.map_mode {
            true
        } else {
            settings.always_on_top
        });
    }

    let watchers_changed = prev.eft_logs_dir != settings.eft_logs_dir
        || prev.screenshots_dir != settings.screenshots_dir
        || prev.auto_clean_screenshots != settings.auto_clean_screenshots
        || prev.delete_to_trash != settings.delete_to_trash
        || prev.delete_delay_ms != settings.delete_delay_ms;

    let mut wm = state.watchers.lock_safe();
    if watchers_changed {
        let (logs_dir, screens_dir, _) = resolve_effective_paths(&settings);
        wm.start(app, Arc::clone(&state.storage), &settings, logs_dir, screens_dir);
    } else if !prev.auto_sync_quests_from_logs && settings.auto_sync_quests_from_logs {
        let (logs_dir, _, _) = resolve_effective_paths(&settings);
        if let Some(ld) = logs_dir {
            trigger_startup_quest_sync(app, Arc::clone(&state.storage), ld);
        }
    }
    Ok(wm.status())
}

#[tauri::command]
fn restart_watchers(app: AppHandle, state: State<'_, AppState>) -> WatcherStatus {
    let settings = state.storage.load_settings();
    let (logs_dir, screens_dir, _) = resolve_effective_paths(&settings);
    let mut wm = state.watchers.lock_safe();
    wm.start(app, Arc::clone(&state.storage), &settings, logs_dir, screens_dir);
    wm.status()
}

#[tauri::command]
async fn browse_folder(app: AppHandle, title: String) -> Result<Option<String>, String> {
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog().file().set_title(&title).blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(picked.map(|p| p.to_string()))
}

#[tauri::command]
async fn choose_cleanup_folder(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let folder = browse_folder(app, "Подтвердите папку для автоудаления скриншотов с координатами".into()).await?;
    *state.cleanup_choice.lock_safe() = folder.clone();
    Ok(folder)
}

#[tauri::command]
async fn browse_image_file(app: AppHandle) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || {
        let picked = app.dialog()
            .file()
            .set_title("Выберите карту до 32 МиБ")
            .add_filter("Изображения", &["png", "jpg", "jpeg", "webp"])
            .blocking_pick_file();
        let Some(file) = picked else { return Ok(None); };
        let path = file.into_path().map_err(|e| e.to_string())?;
        map_images::import(app.state::<AppState>().storage.root(), &path).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn resolve_map_image(state: State<'_, AppState>, id: String) -> Result<PathBuf, String> {
    let storage = Arc::clone(&state.storage);
    tokio::task::spawn_blocking(move || map_images::resolve(storage.root(), &id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn scan_pve_quest_history_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    since_year: Option<i32>,
) -> Result<PveQuestScanResult, String> {
    let settings = state.storage.load_settings();
    let (logs_dir, _, _) = resolve_effective_paths(&settings);
    let Some(logs_dir) = logs_dir else {
        return Err("Папка логов EFT (Logs) не найдена. Укажите её в настройках.".into());
    };
    let year = since_year.unwrap_or(2024);
    static SCAN: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let _permit = SCAN.try_acquire().map_err(|_| "Сканирование уже выполняется".to_string())?;
    let storage = Arc::clone(&state.storage);
    let handle = app.clone();
    let generation = storage.generation();
    let res = tauri::async_runtime::spawn_blocking(move || {
        sync_quest_history(&storage, generation, &logs_dir, year, "manual", |payload| {
            let _ = handle.emit("eft:quest-synced", payload);
        })
    }).await.map_err(|e| e.to_string())??;

    emit_log(
        &app,
        "info",
        format!(
            "Скан PvE-истории: сессий={}, PvE={}, сдано квестов={}, активных={}",
            res.scanned_sessions,
            res.pve_sessions,
            res.completed_quest_ids.len(),
            res.started_quest_ids.len()
        ),
    );
    Ok(res)
}

fn ocr_index(maps: &[CatalogMap]) -> HashMap<String, Arc<CatalogMap>> {
    maps.iter().map(|m| (m.normalized_name.clone(), Arc::new(CatalogMap {
        id: m.id.clone(), name: m.name.clone(), normalized_name: m.normalized_name.clone(),
        name_id: None, wiki: None, extracts: m.extracts.clone(), transits: m.transits.clone(),
        locks: Vec::new(), bosses: Vec::new(), spawns: Vec::new(), btr_stops: Vec::new(),
    }))).collect()
}

#[tauri::command]
async fn sync_tarkov_dev_catalog(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<TarkovCatalog, String> {
    emit_log(&app, "info", "Обновление каталога json.tarkov.dev (RU / PvE)...");
    let data = pilot_core::refresh::catalog_at(Some(&state.storage.cache_dir())).await.map_err(|e| {
        let err = e.to_string();
        mark_sync_failed(&state.storage, CacheKind::Tasks, &err);
        err
    })?;
    publish_sync_failure(
        &state.storage,
        CacheKind::Tasks,
        publish_catalog(&app, &state, data),
    )
}

fn publish_catalog(app: &AppHandle, state: &AppState, catalog: TarkovCatalog) -> Result<TarkovCatalog, String> {
    let catalog = state.storage.save_catalog_update(catalog).map_err(|e| e.to_string())?;
    *state.ocr_maps.lock_safe() = ocr_index(&catalog.maps);
    emit_log(
        &app,
        "info",
        format!(
            "Каталог обновлён: карт={}, квестов={}",
            catalog.maps.len(),
            catalog.tasks.len()
        ),
    );
    Ok(catalog)
}

#[tauri::command]
fn get_map_stashes(state: State<'_, AppState>, map_id: String, data_revision: Option<String>) -> Result<pilot_core::stashes::Shard,String> {
    pilot_core::stashes::read_at(&state.storage.cache_dir(), &map_id, data_revision.as_deref()).map_err(|e|e.to_string())
}

#[tauri::command]
async fn get_map_svg(
    state: State<'_, AppState>,
    map_key: String,
) -> Result<String, String> {
    fetch_and_cache_svg(&state.storage.cache_dir(), &map_key)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn take_quest_warnings(state: State<'_, AppState>) -> Vec<LogEventMessage> {
    state.quest_warnings.lock_safe().take().unwrap_or_default()
}

#[tauri::command]
async fn list_quest_profiles(state: State<'_, AppState>) -> Result<Vec<ProfileSlot>, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        let mut slots = storage.list_profile_slots().map_err(|e| e.to_string())?;
        let (dir, _, _) = resolve_effective_paths(&storage.load_settings());
        if let Some(dir) = dir {
            let scan = pilot_core::history::scan_pve_quest_history(&dir, 2024).map_err(|e| e.to_string())?;
            for p in scan.profiles {
                if pilot_core::logs::re_hex24().is_match(&p.profile_id) && !slots.iter().any(|s| s.profile_id == p.profile_id) {
                    slots.push(ProfileSlot { profile_id: p.profile_id, wipe: 20240101 });
                }
            }
        }
        Ok(slots)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn select_quest_profile(state: State<'_, AppState>, slot: Option<ProfileSlot>, copy_legacy: bool) -> Result<QuestProgress, String> {
    state.storage.select_profile(slot, copy_legacy).map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_item_stock(state: State<'_, AppState>, scope: StockScope) -> Result<ItemStock, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || storage.read_item_stock(&scope))
        .await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_item_count(
    state: State<'_, AppState>, scope: StockScope, item_id: String, field: CountField, edit: CountEdit,
) -> Result<ItemCount, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || storage.save_item_count(&scope, &item_id, field, edit))
        .await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_needed_preferences(state: State<'_, AppState>, scope: StockScope) -> Result<NeededPreferences, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || storage.read_needed_preferences(&scope))
        .await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_needed_preferences(
    state: State<'_, AppState>, scope: StockScope, edit: NeededPreferences,
) -> Result<NeededPreferences, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || storage.save_needed_preferences(&scope, edit))
        .await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

#[tauri::command]
fn read_quest_progress(state: State<'_, AppState>) -> Result<QuestProgress, String> {
    state.storage.read_progress().map_err(|e| format!("quest_progress.json: {e}"))
}

#[tauri::command]
fn save_quest_progress(
    state: State<'_, AppState>,
    base: QuestProgress,
    progress: QuestProgress,
) -> Result<QuestProgress, String> {
    state
        .storage
        .apply_progress_edit(&base, &progress)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn export_quest_progress(state: State<'_, AppState>) -> Result<String, String> {
    state
        .storage
        .export_quest_progress_json()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn import_quest_progress(
    state: State<'_, AppState>,
    raw_json: String,
) -> Result<QuestProgress, String> {
    state
        .storage
        .import_quest_progress_json(&raw_json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_progress_snapshots(
    state: State<'_, AppState>,
) -> Result<Vec<ProgressSnapshotInfo>, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        storage.list_progress_snapshots().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_progress_snapshot(
    state: State<'_, AppState>,
    reason: Option<String>,
) -> Result<ProgressSnapshotInfo, String> {
    let storage = Arc::clone(&state.storage);
    let reason = reason.unwrap_or_else(|| "Вручную".into());
    tauri::async_runtime::spawn_blocking(move || {
        storage.create_progress_snapshot(&reason).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn restore_progress_snapshot(
    state: State<'_, AppState>,
    snapshot_id: String,
    confirmed: bool,
) -> Result<QuestProgress, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        storage.restore_progress_snapshot(&snapshot_id, confirmed).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_catalog_freshness(state: State<'_, AppState>) -> CatalogFreshness {
    state.storage.catalog_freshness()
}

#[tauri::command]
async fn annotate_raid(state:State<'_, AppState>,scope:StockScope,id:String,note:String,tags:Vec<String>) -> Result<(),String>{
    let storage=Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move||storage.annotate_raid(&scope,&id,note,tags).map_err(|e|e.to_string())).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn list_raid_history(
    state: State<'_, AppState>,
) -> Result<Vec<RaidRecord>, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        storage.list_raid_history().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn save_quest_pin_overrides(
    state: State<'_, AppState>,
    overrides: HashMap<String, QuestPinOverride>,
) -> Result<(), String> {
    state
        .storage
        .save_pin_overrides(&overrides)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn save_user_markers(
    state: State<'_, AppState>,
    markers: Vec<UserMarker>,
) -> Result<(), String> {
    state
        .storage
        .save_user_markers(&markers)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn save_custom_maps(
    state: State<'_, AppState>,
    maps: Vec<CustomMapCalibration>,
) -> Result<(), String> {
    state
        .storage
        .save_custom_maps(&maps)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_always_on_top(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    let res = state.storage.change_settings(|mut s| {
        let win = app.get_webview_window("main").ok_or("Окно не найдено")?;
        win.set_always_on_top(s.map_mode || enabled).map_err(|e| e.to_string())?;
        let previous = s.always_on_top;
        s.always_on_top = enabled;
        state.storage.save_settings(&s).map_err(|e| {
            let _ = win.set_always_on_top(s.map_mode || previous);
            e.to_string()
        })
    });
    if res.is_ok() {
        sync_map_mode_hit_test(&app, state.inner());
    }
    res
}

#[tauri::command]
fn set_click_through(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    set_click_through_internal(&app, state.inner(), enabled)
}

#[tauri::command]
fn update_global_hotkey(
    app: AppHandle,
    state: State<'_, AppState>,
    hotkey: String,
) -> Result<(), String> {
    change_hotkeys(&app, &state.storage, |s| s.global_hotkey = hotkey)
}

#[tauri::command]
fn update_hotkeys(
    app: AppHandle,
    state: State<'_, AppState>,
    global_hotkey: String,
    map_mode_hotkey: String,
    click_through_hotkey: String,
    spotlight_hotkey: String,
    ocr_hotkey: String,
) -> Result<(), String> {
    change_hotkeys(&app, &state.storage, |s| {
        s.global_hotkey = global_hotkey;
        s.map_mode_hotkey = map_mode_hotkey;
        s.click_through_hotkey = click_through_hotkey;
        s.spotlight_hotkey = spotlight_hotkey;
        s.ocr_hotkey = ocr_hotkey;
    })
}

#[tauri::command]
fn window_minimize(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let _ = collapse_map_hold_if_active(&app, state.inner(), false);
    if let Some(win) = app.get_webview_window("main") {
        win.minimize().map_err(|e| e.to_string())?;
    }
    sync_map_hold(&app, state.inner());
    Ok(())
}

#[tauri::command]
fn window_toggle_maximize(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_maximized().unwrap_or(false) {
            win.unmaximize().map_err(|e| e.to_string())?;
        } else {
            win.maximize().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn window_close(app: AppHandle, state: State<'_, AppState>) {
    // Only the main webview calls this after draining its progress queue.
    // Another close() here would trigger the close-requested listener again.
    let collapsed_bounds = collapse_map_hold_if_active(&app, state.inner(), false);
    let settings = state.storage.load_settings();
    if let Some(win) = app.get_webview_window("main") {
        let bounds_to_save = if settings.map_mode {
            collapsed_bounds.or_else(|| state.map_mini_bounds.lock_safe().clone())
        } else {
            collapsed_bounds.or_else(|| capture_window_bounds(&win))
        };
        if let Some(bounds) = bounds_to_save {
            save_bounds(&state.storage, bounds);
        }
    }
    state.map_hold.stop();
    app.exit(0);
}

#[tauri::command]
fn show_after_close_error(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = set_click_through_internal(&app, state.inner(), false);
        win.show().map_err(|e| e.to_string())?;
        win.unminimize().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn start_window_drag(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        win.start_dragging().map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn capture_window_bounds(win: &tauri::WebviewWindow) -> Option<WindowBounds> {
    if win.is_minimized().unwrap_or(false) || win.is_maximized().unwrap_or(false) {
        return None;
    }
    let pos = win.outer_position().ok()?;
    let size = win.outer_size().ok()?;
    if size.width < 240 || size.height < 180 {
        return None;
    }
    Some(WindowBounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    })
}

fn default_map_mode_bounds(win: &tauri::WebviewWindow) -> WindowBounds {
    if let Ok(Some(mon)) = win
        .current_monitor()
        .or_else(|_| win.primary_monitor())
    {
        let scale = mon.scale_factor().max(1.0);
        let mon_pos = mon.position();
        let mon_size = mon.size();
        let w = (360.0 * scale) as u32;
        let h = (300.0 * scale) as u32;
        let margin = (20.0 * scale) as i32;
        let x = mon_pos.x + mon_size.width as i32 - w as i32 - margin;
        let y = mon_pos.y + mon_size.height as i32 - h as i32 - (margin * 2);
        return WindowBounds {
            x: x.max(mon_pos.x),
            y: y.max(mon_pos.y),
            width: w,
            height: h,
        };
    }
    WindowBounds {
        x: 1520,
        y: 720,
        width: 360,
        height: 300,
    }
}

fn apply_physical_bounds(win: &tauri::WebviewWindow, b: &WindowBounds) {
    let _ = win.set_size(PhysicalSize::new(b.width.max(280), b.height.max(220)));
    let _ = win.set_position(PhysicalPosition::new(b.x, b.y));
}

#[tauri::command]
fn set_map_mode_window(
    app: AppHandle,
    state: State<'_, AppState>,
    enable: bool,
) -> Result<bool, String> {
    let collapsed_bounds = collapse_map_hold_if_active(&app, state.inner(), false);
    state.map_mini_dragging.store(false, Ordering::Release);
    let win = app.get_webview_window("main");
    let current = if enable {
        win.as_ref().and_then(capture_window_bounds)
    } else {
        collapsed_bounds
            .or_else(|| state.map_mini_bounds.lock_safe().clone())
    };
    let settings = state.storage.update_settings(|settings| {
        if settings.map_mode != enable && current.is_some() {
            if enable { settings.normal_window_bounds = current; }
            else { settings.map_mode_window_bounds = current; }
        }
        settings.map_mode = enable;
    })?;
    if let Some(win) = app.get_webview_window("main") {
        if enable {
            let _ = enter_fullscreen_map_mode_surface(&app, state.inner(), &win, &settings);
        } else {
            #[cfg(target_os = "windows")]
            if let Ok(hwnd) = win.hwnd() {
                ocr_service::set_window_borderless_dwm(hwnd.0 as isize, false);
            }
            *state.map_mini_rect.lock_safe() = None;
            let _ = app.emit("ui:map-mini-rect", Option::<MapHoldOriginRect>::None);
            if let Some(ref norm) = settings.normal_window_bounds {
                apply_physical_bounds(&win, norm);
            } else {
                let _ = win.set_size(LogicalSize::new(1280.0, 840.0));
                let _ = win.center();
            }
            let _ = win.set_always_on_top(settings.always_on_top);
        }
    }

    if enable {
        if settings.auto_click_through_in_map_mode {
            set_click_through_internal(&app, state.inner(), true)?;
        } else {
            sync_map_mode_hit_test(&app, state.inner());
        }
    } else {
        set_click_through_internal(&app, state.inner(), false)?;
    }
    sync_map_hold(&app, state.inner());

    let active_ct = *state.click_through.lock_safe();
    Ok(active_ct)
}

#[tauri::command]
fn set_map_mini_dragging(app: AppHandle, state: State<'_, AppState>, dragging: bool) {
    state.map_mini_dragging.store(dragging, Ordering::Release);
    sync_map_mode_hit_test(&app, state.inner());
}

#[tauri::command]
fn update_map_mini_bounds(
    app: AppHandle,
    state: State<'_, AppState>,
    left: f64,
    top: f64,
    width: f64,
    height: f64,
) -> Result<Option<MapHoldOriginRect>, String> {
    state.map_mini_dragging.store(false, Ordering::Release);
    let Some(win) = app.get_webview_window("main") else {
        return Ok(None);
    };
    let Some((full, scale)) = monitor_bounds_and_scale(&win) else {
        return Ok(None);
    };
    if !left.is_finite() || !top.is_finite() || !width.is_finite() || !height.is_finite() {
        sync_map_mode_hit_test(&app, state.inner());
        return Ok(*state.map_mini_rect.lock_safe());
    }
    let raw = WindowBounds {
        x: full.x + (left * scale).round() as i32,
        y: full.y + (top * scale).round() as i32,
        width: (width * scale).round().max(280.0) as u32,
        height: (height * scale).round().max(220.0) as u32,
    };
    let clamped = clamp_mini_bounds_to_monitor(&raw, &full);
    let origin = compute_origin_rect(&clamped, &full, scale);
    *state.map_mini_bounds.lock_safe() = Some(clamped.clone());
    *state.map_mini_rect.lock_safe() = Some(origin);
    save_bounds(&state.storage, clamped);
    sync_map_mode_hit_test(&app, state.inner());
    let _ = app.emit("ui:map-mini-rect", Some(origin));
    Ok(Some(origin))
}

#[tauri::command]
fn pin_map_hold(app: AppHandle, state: State<'_, AppState>) {
    if state.map_hold.is_running() {
        state.map_hold.request_pin();
    } else {
        let cfg = HoldConfig::from(&state.storage.load_settings());
        let epoch = state.map_hold.current_epoch();
        pin_window_on_main(&app, epoch, cfg);
    }
}

#[tauri::command]
fn exit_map_hold(app: AppHandle, state: State<'_, AppState>) {
    if state.map_hold.is_running() {
        state.map_hold.request_exit();
    } else {
        let cfg = HoldConfig::from(&state.storage.load_settings());
        let epoch = state.map_hold.invalidate_pending();
        begin_animated_collapse(&app, epoch, true, cfg);
    }
}

fn default_spotlight_bounds(win: &tauri::WebviewWindow) -> WindowBounds {
    if let Ok(Some(mon)) = win
        .current_monitor()
        .or_else(|_| win.primary_monitor())
    {
        let scale = mon.scale_factor().max(1.0);
        let mon_pos = mon.position();
        let mon_size = mon.size();
        let w = (620.0 * scale) as u32;
        let h = (520.0 * scale) as u32;
        let x = mon_pos.x + (mon_size.width as i32 - w as i32) / 2;
        let y = mon_pos.y + (mon_size.height as i32 / 6);
        return WindowBounds {
            x: x.max(mon_pos.x),
            y: y.max(mon_pos.y),
            width: w,
            height: h,
        };
    }
    WindowBounds {
        x: 420,
        y: 140,
        width: 620,
        height: 520,
    }
}

fn open_spotlight_internal(app: &AppHandle, state: &AppState) {
    let settings = state.storage.load_settings();
    let Some(win) = app.get_webview_window("main") else {
        return;
    };

    let hold_fg = state
        .map_hold_saved
        .lock_safe()
        .as_ref()
        .map(|sv| sv.prev_foreground_hwnd)
        .unwrap_or(0);
    let collapsed_bounds = collapse_map_hold_if_active(app, state, false);
    state.map_hold.sync_context(false);

    if state.spotlight_saved.lock_safe().is_none() {
        #[cfg(target_os = "windows")]
        let own_hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
        #[cfg(not(target_os = "windows"))]
        let own_hwnd = 0isize;
        let raw_fg = capture_foreground_hwnd();
        let prev_foreground_hwnd = if hold_fg != 0 && (raw_fg == 0 || raw_fg == own_hwnd) {
            hold_fg
        } else {
            raw_fg
        };
        let was_visible = win.is_visible().unwrap_or(true);
        let was_click_through = *state.click_through.lock_safe();
        let was_always_on_top = if settings.map_mode {
            true
        } else {
            settings.always_on_top
        };
        let prev_bounds = collapsed_bounds.or_else(|| capture_window_bounds(&win));
        *state.spotlight_saved.lock_safe() = Some(SpotlightRestoreState {
            was_visible,
            was_map_mode: settings.map_mode,
            was_click_through,
            was_always_on_top,
            prev_bounds,
            prev_foreground_hwnd,
        });
    }

    let _ = set_click_through_internal(app, state, false);
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = win.hwnd() {
        ocr_service::set_window_borderless_dwm(hwnd.0 as isize, true);
    }
    if win.is_maximized().unwrap_or(false) {
        let _ = win.unmaximize();
    }
    let bounds = default_spotlight_bounds(&win);
    let _ = win.set_always_on_top(true);
    apply_physical_bounds(&win, &bounds);
    let _ = win.show();
    let _ = win.unminimize();
    let _ = win.set_focus();
    #[cfg(windows)]
    {
        if let Ok(hwnd) = win.hwnd() {
            force_focus_window(hwnd.0 as isize);
        }
    }
    #[cfg(not(windows))]
    force_focus_window(0);
    let _ = app.emit("ui:spotlight-state", true);
}

fn close_spotlight_internal(app: &AppHandle, state: &AppState, keep_normal_window: bool) {
    let _ = app.emit("ui:spotlight-state", false);
    let saved = state.spotlight_saved.lock_safe().take();
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let mut settings = state.storage.load_settings();

    if keep_normal_window {
        match state.storage.update_settings(|s| s.map_mode = false) {
            Ok(saved) => settings = saved,
            Err(err) => watcher_service::warn_progress(app, err),
        }
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = win.hwnd() {
            ocr_service::set_window_borderless_dwm(hwnd.0 as isize, false);
        }
        *state.map_mini_rect.lock_safe() = None;
        let _ = app.emit("ui:map-mini-rect", Option::<MapHoldOriginRect>::None);
        if let Some(ref b) = settings.normal_window_bounds {
            apply_physical_bounds(&win, b);
        } else {
            let _ = win.set_size(LogicalSize::new(1280.0, 840.0));
            let _ = win.center();
        }
        let _ = win.set_always_on_top(settings.always_on_top);
        let _ = set_click_through_internal(app, state, false);
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        sync_map_hold(app, state);
        return;
    }

    if let Some(sv) = saved {
        if sv.was_map_mode {
            let _ = enter_fullscreen_map_mode_surface(app, state, &win, &settings);
        } else {
            #[cfg(target_os = "windows")]
            if let Ok(hwnd) = win.hwnd() {
                ocr_service::set_window_borderless_dwm(hwnd.0 as isize, false);
            }
            if let Some(ref b) = sv.prev_bounds {
                apply_physical_bounds(&win, b);
            }
        }
        let _ = win.set_always_on_top(sv.was_always_on_top);
        let _ = set_click_through_internal(app, state, sv.was_click_through);
        if !sv.was_visible {
            let _ = win.hide();
        }
        if sv.prev_foreground_hwnd != 0 {
            restore_foreground_window(sv.prev_foreground_hwnd);
        }
    }
    sync_map_hold(app, state);
}

#[tauri::command]
fn open_spotlight(app: AppHandle, state: State<'_, AppState>) {
    open_spotlight_internal(&app, state.inner());
}

#[tauri::command]
fn close_spotlight(app: AppHandle, state: State<'_, AppState>, keep_normal_window: bool) {
    close_spotlight_internal(&app, state.inner(), keep_normal_window);
}

#[tauri::command]
async fn sync_market_prices(
    app: AppHandle,
    state: State<'_, AppState>,
    defer_market: Option<bool>,
) -> Result<CatalogPayload<Arc<MarketCatalog>>, String> {
    emit_log(
        &app,
        "info",
        "Обновление цен PvE-барахолки и рейтинга патронов (json.tarkov.dev)...",
    );
    let data = fetch_tarkov_dev_market().await.map_err(|e| {
        let err = e.to_string();
        mark_sync_failed(&state.storage, CacheKind::Market, &err);
        err
    })?;
    publish_sync_failure(
        &state.storage,
        CacheKind::Market,
        publish_market(&app, &state, data),
    ).map(|market| market_payload(market, defer_market.unwrap_or(false)))
}

fn publish_market(app: &AppHandle, state: &AppState, catalog: MarketCatalog) -> Result<Arc<MarketCatalog>, String> {
    state
        .storage
        .save_market_cache(&catalog)
        .map_err(|e| e.to_string())?;
    let catalog = state.market_cache.publish(Arc::new(catalog));
    emit_log(
        &app,
        "info",
        format!("База PvE-цен обновлена: {} предметов", catalog.items.len()),
    );
    Ok(catalog)
}

#[tauri::command]
async fn sync_all_catalogs(
    app: AppHandle,
    state: State<'_, AppState>,
    defer_market: Option<bool>,
    defer_weapons: Option<bool>,
) -> Result<CatalogSyncResults, String> {
    emit_log(&app, "info", "Обновление цен и каталогов PvE (json.tarkov.dev)...");
    let batch = match pilot_core::refresh::fetch_all(&state.storage.cache_dir()).await {
        Ok(batch) => batch,
        Err(err) => {
            let err = err.to_string();
            for kind in [CacheKind::Market, CacheKind::Weapons, CacheKind::Tasks] {
                mark_sync_failed(&state.storage, kind, &err);
            }
            return Err(err);
        }
    };
    let market = publish_sync_failure(
        &state.storage,
        CacheKind::Market,
        batch.market.map_err(|e| e.to_string())
            .and_then(|data| publish_market(&app, &state, data))
            .map(|market| market_payload(market, defer_market.unwrap_or(false))),
    );
    let weapons = publish_sync_failure(
        &state.storage,
        CacheKind::Weapons,
        batch.weapons.map_err(|e| e.to_string())
            .and_then(|data| publish_weapons(&app, &state, data))
            .map(|weapons| weapon_payload(weapons, defer_weapons.unwrap_or(false))),
    );
    let catalog = publish_sync_failure(
        &state.storage,
        CacheKind::Tasks,
        batch.catalog.map_err(|e| e.to_string())
            .and_then(|data| publish_catalog(&app, &state, data)),
    );
    Ok(CatalogSyncResults { market, weapons, catalog })
}

#[derive(Default)]
struct RecentOcr {
    revision: u64,
    lines: VecDeque<RecentOcrLine>,
}

impl RecentOcr {
    fn saved(&mut self, rules: &[OcrOverride]) -> bool {
        // An in-flight scan can still be using old rules even for an empty ring.
        self.revision = self.revision.wrapping_add(1);
        let before = self.lines.len();
        RecentOcrLine::discard_saved(&mut self.lines, rules);
        before != self.lines.len()
    }
}

fn remember_price(
    recent: &Mutex<RecentOcr>, revision: u64, generation: &AtomicU64, id: u64, tooltip: bool,
    query: Option<&str>, suggestion: Option<(&str, f64)>,
) -> bool {
    if !tooltip || suggestion.is_some_and(|(_, score)| score >= 0.8) { return false; }
    let Some(query) = query else { return false; };
    if pilot_core::exfil_ocr::is_noise_ocr_line(query) { return false; }
    let Some(line) = RecentOcrLine::new(OcrKind::Item, query, None, suggestion) else { return false; };
    let mut ring = recent.lock_safe();
    if revision != ring.revision || generation.load(Ordering::Acquire) != id { return false; }
    line.remember(&mut ring.lines);
    true
}

fn remember_exfils(recent: &Mutex<RecentOcr>, revision: u64, lines: VecDeque<RecentOcrLine>) -> bool {
    if lines.is_empty() { return false; }
    let mut ring = recent.lock_safe();
    if revision != ring.revision { return false; }
    for line in lines.into_iter().rev() { line.remember(&mut ring.lines); }
    true
}

fn notify_recent_ocr(app: &AppHandle) {
    let _ = app.emit_to("main", "pilot:recent-ocr", ());
}

#[tauri::command]
fn get_recent_ocr(state: State<'_, AppState>) -> VecDeque<RecentOcrLine> {
    state.recent_ocr.lock_safe().lines.clone()
}

#[cfg(test)]
#[test]
fn saving_a_rule_rejects_in_flight_scans_even_when_the_ring_was_empty() {
    let recent = Mutex::new(RecentOcr::default());
    let revision = recent.lock_safe().revision;
    let generation = AtomicU64::new(1);
    let rule = OcrOverride {
        kind: OcrKind::Item, alias: "Кабель".into(), target_id: "cable".into(), map_key: None,
    };
    let exfil = OcrOverride {
        kind: OcrKind::Extract, alias: "Причал".into(), target_id: "pier".into(), map_key: Some("woods".into()),
    };
    let line = RecentOcrLine::new(exfil.kind, &exfil.alias, exfil.map_key.as_deref(), None).unwrap();
    assert!(!recent.lock_safe().saved(&[rule.clone(), exfil]));
    assert!(!remember_price(&recent, revision, &generation, 1, true, Some(&rule.alias), None));
    assert!(!remember_exfils(&recent, revision, VecDeque::from([line])));
    assert!(recent.lock_safe().lines.is_empty());
    let fresh = recent.lock_safe().revision;
    assert!(remember_price(&recent, fresh, &generation, 1, true, Some("Другой предмет"), None));
}

#[cfg(test)]
#[test]
fn recent_price_checks_reject_stale_missing_tooltip_and_good_matches_and_evict_oldest() {
    let recent = Mutex::new(RecentOcr::default());
    let generation = AtomicU64::new(5);
    let record = |id, tooltip, line: &str, suggestion| {
        remember_price(&recent, 0, &generation, id, tooltip, Some(line), suggestion)
    };
    assert!(!record(4, true, "Старая строка", None));
    assert!(!record(5, false, "Без подсказки", None));
    assert!(!record(5, true, "", None));
    assert!(!record(5, true, "FPS 92", None));
    assert!(!record(5, true, &"я".repeat(129), None));
    assert!(!record(5, true, "Хорошее совпадение", Some(("item", 0.8))));
    for i in 0..12 {
        assert!(record(5, true, &format!("Товар {i}"), None));
    }
    assert!(record(5, true, "товар 5", Some(("item", 0.75))));
    let mut ring = recent.lock_safe();
    let lines = &ring.lines;
    assert_eq!(lines.len(), 10);
    assert_eq!(lines[0].alias, "товар 5");
    assert_eq!(lines[0].target_id.as_deref(), Some("item"));
    assert_eq!(lines[9].alias, "Товар 2");
    let rule = OcrOverride {
        kind: pilot_core::ocr_overrides::OcrKind::Item,
        alias: "ТОВАР 5".into(), target_id: "item".into(), map_key: None,
    };
    assert!(ring.saved(&[rule]));
    assert_eq!(ring.lines.len(), 9);
}

#[tauri::command]
async fn get_ocr_overrides(state: State<'_, AppState>) -> Result<Vec<OcrOverride>, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || storage.read_ocr_overrides())
        .await.map_err(|e| e.to_string())?.map_err(|e| format!("Не удалось прочитать словарь OCR. {e}"))
}

#[tauri::command]
async fn save_ocr_overrides(
    app: AppHandle, state: State<'_, AppState>, overrides: Vec<OcrOverride>, previous: Vec<OcrOverride>,
) -> Result<Vec<OcrOverride>, String> {
    let storage = Arc::clone(&state.storage);
    let saved = tauri::async_runtime::spawn_blocking(move || storage.save_ocr_overrides(&overrides, &previous))
        .await.map_err(|e| e.to_string())?.map_err(|e| format!("Не удалось сохранить словарь OCR. {e}"))?;
    let changed = state.recent_ocr.lock_safe().saved(&saved);
    if changed { notify_recent_ocr(&app); }
    Ok(saved)
}

fn overrides_for_scan(app: &AppHandle, state: &AppState) -> (u64, Vec<OcrOverride>) {
    let revision = state.recent_ocr.lock_safe().revision;
    let rules = state.storage.read_ocr_overrides().unwrap_or_else(|err| {
        emit_log(app, "warn", format!("OCR без исправлений. Не удалось прочитать словарь. {err}"));
        Vec::new()
    });
    (revision, rules)
}

#[tauri::command]
fn get_ocr_toast_payload(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Option<OcrToastPayload> {
    if window.label() != "ocr-toast" { return None; }
    state.toast_payload.lock_safe().clone()
}

// Window creation is blocking on Windows; never do it in a synchronous IPC handler.
fn queue_toast(app: &AppHandle, request: Option<u64>, payload: OcrToastPayload) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _guard = state.toast_lifecycle.blocking_lock();
        if request.is_some_and(|id| id != state.ocr_generation.load(Ordering::Acquire)) { return; }
        show_ocr_toast(&app, state.inner(), payload, request);
    });
}

fn toast_axis(cursor: i32, start: i32, extent: u32, size: i32) -> i32 {
    let low = start + 8;
    let high = (start + extent as i32 - size - 8).max(low);
    let preferred = if cursor + 18 > high { cursor - size - 16 } else { cursor + 18 };
    preferred.clamp(low, high)
}

#[test]
fn toast_stays_on_the_cursor_display_with_negative_coordinates_and_scaled_bounds() {
    assert_eq!(toast_axis(-10, -1920, 1920, 518), -544);
    assert_eq!(toast_axis(-1920, -1920, 1920, 518), -1902);
    assert_eq!(toast_axis(1100, 0, 1040, 261), 771);
    assert_eq!(toast_axis(400, 0, 320, 345), 8);
}

fn toast_delays(duration_ms: u64) -> [(u64, bool); 2] {
    // Keep rapid requests warm, release the second WebView after 20 s hidden.
    [(duration_ms, false), (20_000, true)]
}

fn show_ocr_toast(app: &AppHandle, state: &AppState, mut payload: OcrToastPayload, request: Option<u64>) {
    let seq = state.toast_seq.fetch_add(1, Ordering::Relaxed) + 1;
    payload.nonce = seq;
    let duration_ms = if payload.duration_ms == 0 {
        (state.storage.load_settings().ocr_toast_duration_sec.clamp(2, 15) as u64) * 1000
    } else {
        payload.duration_ms.clamp(1500, 20000)
    };
    payload.duration_ms = duration_ms;

    let toast_win = match app.get_webview_window("ocr-toast") {
        Some(w) => w,
        None => {
            match WebviewWindowBuilder::new(
                app,
                "ocr-toast",
                WebviewUrl::App("toast.html".into()),
            )
            .title("Tarkov PvE Pilot Price")
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .resizable(false)
            .inner_size(345.0, 174.0)
            .visible(false)
            .build()
            {
                Ok(w) => w,
                Err(err) => {
                    emit_log(app, "warn", format!("Не удалось создать окно OCR-тоста: {}", err));
                    return;
                }
            }
        }
    };

    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = toast_win.hwnd() {
        ocr_service::set_window_borderless_dwm(hwnd.0 as isize, true);
    }
    let _ = toast_win.set_ignore_cursor_events(true);

    let (tw, th) = (345i32, 174i32);
    let mut tx = payload.cursor_x + 18;
    let mut ty = payload.cursor_y + 18;

    let monitor_ref = app.monitor_from_point(payload.cursor_x as f64, payload.cursor_y as f64)
        .ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
    if let Some(mon) = monitor_ref {
        let area = mon.work_area();
        let scale = mon.scale_factor().max(1.0);
        tx = toast_axis(payload.cursor_x, area.position.x, area.size.width, (tw as f64 * scale).ceil() as i32);
        ty = toast_axis(payload.cursor_y, area.position.y, area.size.height, (th as f64 * scale).ceil() as i32);
    }

    let _ = toast_win.set_position(PhysicalPosition::new(tx, ty));
    let _ = toast_win.set_size(LogicalSize::new(tw as f64, th as f64));
    let current = request.is_none_or(|id| id == state.ocr_generation.load(Ordering::Acquire));
    if current {
        *state.toast_payload.lock_safe() = Some(payload.clone());
        let _ = toast_win.show();
        let _ = toast_win.emit("ocr:toast-payload", &payload);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for (delay, destroy) in toast_delays(duration_ms) {
            tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
            let state = app.state::<AppState>();
            let _guard = state.toast_lifecycle.lock().await;
            if state.toast_seq.load(Ordering::Relaxed) != seq { return; }
            *state.toast_payload.lock_safe() = None;
            if let Some(w) = app.get_webview_window("ocr-toast") {
                if destroy { let _ = w.destroy(); } else { let _ = w.hide(); }
            }
        }
    });
}

fn trigger_ocr_price_check(app: AppHandle) {
    let state = app.state::<AppState>();
    state.ocr_generation.fetch_add(1, Ordering::AcqRel);
    // A full channel already contains a wakeup for the latest generation.
    let _ = state.ocr_requests.try_send(());
}

async fn run_ocr_job<T, F>(
    slot: &tokio::sync::Semaphore,
    timeout: std::time::Duration,
    cancel: Arc<AtomicBool>,
    job: F,
) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&AtomicBool) -> T + Send + 'static,
{
    // Keep the permit in the async scope so a hung WinRT call cannot pin OCR_SLOT
    // after the timeout: dropping it on return frees the slot for the next scan.
    let Ok(_permit) = slot.acquire().await else {
        return Err("Очередь OCR остановлена".into());
    };
    let job_cancel = Arc::clone(&cancel);
    let handle = tokio::task::spawn_blocking(move || job(job_cancel.as_ref()));
    match tokio::time::timeout(timeout, handle).await {
        Ok(joined) => joined.map_err(|err| format!("OCR: {err}")),
        Err(_) => {
            cancel.store(true, Ordering::Release);
            Err(format!(
                "Превышен таймаут OCR ({:.0} с)",
                timeout.as_secs_f32()
            ))
        }
    }
}

fn is_current_ocr(state: &AppState, id: u64, cancel: &AtomicBool) -> bool {
    !cancel.load(Ordering::Acquire) && state.ocr_generation.load(Ordering::Acquire) == id
}

fn start_ocr_queue(app: AppHandle, mut rx: tokio::sync::mpsc::Receiver<()>) {
    tauri::async_runtime::spawn(async move {
        let mut last = 0;
        while rx.recv().await.is_some() {
            let id = app.state::<AppState>().ocr_generation.load(Ordering::Acquire);
            if id == last { continue; }
            last = id;
            let cancel = Arc::new(AtomicBool::new(false));
            let handle = app.clone();
            let result = run_ocr_job(
                &ocr_service::OCR_SLOT,
                ocr_service::OCR_JOB_TIMEOUT,
                Arc::clone(&cancel),
                move |job_cancel| run_price_check(handle, id, job_cancel),
            )
            .await;
            if let Err(err) = result {
                if err.contains("таймаут") {
                    ocr_service::invalidate_ocr_engine_cache();
                }
                emit_log(&app, "warn", format!("OCR: {err}"));
                let state = app.state::<AppState>();
                let (cx, cy) = get_cursor_screen_pos();
                let settings = state.storage.settings_snapshot();
                let storage = Arc::clone(&state.storage);
                let player_level = tokio::task::spawn_blocking(move || {
                    storage.load_quest_progress().player_level.max(1) as u32
                })
                .await
                .unwrap_or(1);
                let duration_ms = settings.ocr_toast_duration_sec.clamp(2, 15) as u64 * 1000;
                queue_toast(
                    &app,
                    Some(id),
                    OcrToastPayload {
                        found: false,
                        confidence: None,
                        query_text: "OCR-сканер".into(),
                        item: None,
                        hint: Some(err),
                        cursor_x: cx,
                        cursor_y: cy,
                        player_level,
                        nonce: 0,
                        duration_ms,
                    },
                );
            }
        }
    });
}

fn run_price_check(app: AppHandle, id: u64, cancel: &AtomicBool) {
    let state = app.state::<AppState>();
    let settings = state.storage.settings_snapshot();
    if !settings.ocr_enabled || !is_current_ocr(&state, id, cancel) { return; }
    if let Some(w) = app.get_webview_window("ocr-toast") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
            std::thread::sleep(std::time::Duration::from_millis(55));
        }
    }

    let cached = state.market_cache.get_or_load(&state.storage);
    let player_level = state.storage.load_quest_progress().player_level.max(1) as u32;
    let duration_ms = (settings.ocr_toast_duration_sec.clamp(2, 15) as u64) * 1000;
    let (revision, rules) = overrides_for_scan(&app, &state);

    match capture_and_ocr_near_cursor(cached.as_deref(), &rules, cancel) {
        Ok(res) => {
            if !is_current_ocr(&state, id, cancel) { return; }
            let clean_line = best_bilingual_display_query(&res.bilingual);

            if res.bilingual.ru_lines.is_empty() && res.bilingual.en_lines.is_empty() {
                queue_toast(
                    &app,
                    Some(id),
                    OcrToastPayload {
                        found: false,
                        confidence: None,
                        query_text: "Предмет не распознан".into(),
                        item: None,
                        hint: Some(
                            "Наведите на предмет до появления чёрного тултипа EFT и нажмите Alt+Q"
                                .into(),
                        ),
                        cursor_x: res.cursor_x,
                        cursor_y: res.cursor_y,
                        player_level,
                        nonce: 0,
                        duration_ms,
                    },
                );
                return;
            }

            let Some(ref catalog) = cached else {
                queue_toast(
                    &app,
                    Some(id),
                    OcrToastPayload {
                        found: false,
                        confidence: None,
                        query_text: clean_line.unwrap_or_else(|| "База цен пуста".into()),
                        item: None,
                        hint: Some("База PvE-цен пуста — нажмите «Обновить цены»".into()),
                        cursor_x: res.cursor_x,
                        cursor_y: res.cursor_y,
                        player_level,
                        nonce: 0,
                        duration_ms,
                    },
                );
                return;
            };

            let result = if let Some((ref matched, confidence)) = res.prematched {
                Some((matched, confidence))
            } else {
                match_price_check(catalog, &res.bilingual, res.tooltip_detected, &rules)
            };
            if !is_current_ocr(&state, id, cancel) { return; }
            let suggestion = result.as_ref().map(|(item, confidence)| (item.id.as_str(), confidence.score));
            if remember_price(&state.recent_ocr, revision, &state.ocr_generation, id,
                res.tooltip_detected, clean_line.as_deref(), suggestion) {
                notify_recent_ocr(&app);
            }
            if let Some((matched, confidence)) = result {
                queue_toast(
                    &app,
                    Some(id),
                    OcrToastPayload {
                        found: true,
                        confidence: Some(confidence),
                        query_text: clean_line.unwrap_or_else(|| matched.name.clone()),
                        item: Some(matched.clone()),
                        hint: None,
                        cursor_x: res.cursor_x,
                        cursor_y: res.cursor_y,
                        player_level,
                        nonce: 0,
                        duration_ms,
                    },
                );
            } else if !res.tooltip_detected || clean_line.is_none() {
                queue_toast(
                    &app,
                    Some(id),
                    OcrToastPayload {
                        found: false,
                        confidence: None,
                        query_text: "Предмет не распознан".into(),
                        item: None,
                        hint: Some(
                            "Наведите на предмет до появления чёрного тултипа EFT и нажмите Alt+Q"
                                .into(),
                        ),
                        cursor_x: res.cursor_x,
                        cursor_y: res.cursor_y,
                        player_level,
                        nonce: 0,
                        duration_ms,
                    },
                );
            } else {
                queue_toast(
                    &app,
                    Some(id),
                    OcrToastPayload {
                        found: false,
                        confidence: None,
                        query_text: "Предмет не найден в базе".into(),
                        item: None,
                        hint: Some(format!(
                            "«{}» · откройте Spotlight (Ctrl+Shift+K)",
                            clean_line.unwrap()
                        )),
                        cursor_x: res.cursor_x,
                        cursor_y: res.cursor_y,
                        player_level,
                        nonce: 0,
                        duration_ms,
                    },
                );
            }
        }
        Err(err) => {
            if !is_current_ocr(&state, id, cancel) { return; }
            let (cx, cy) = get_cursor_screen_pos();
            emit_log(&app, "warn", format!("OCR: {}", err));
            queue_toast(
                &app,
                Some(id),
                OcrToastPayload {
                    found: false,
                    confidence: None,
                    query_text: "OCR-сканер".into(),
                    item: None,
                    hint: Some(err),
                    cursor_x: cx,
                    cursor_y: cy,
                    player_level,
                    nonce: 0,
                    duration_ms,
                },
            );
        }
    }
}

#[tauri::command]
fn trigger_ocr_check(app: AppHandle) {
    trigger_ocr_price_check(app);
}

#[tauri::command]
async fn test_ocr_toast(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let (cx, cy) = get_cursor_screen_pos();
    let dur_sec = state.storage.settings_snapshot().ocr_toast_duration_sec.clamp(2, 15);
    let duration_ms = (dur_sec as u64) * 1000;
    let cache = Arc::clone(&state.market_cache);
    let storage = Arc::clone(&state.storage);
    let (market, player_level) = tauri::async_runtime::spawn_blocking(move || {
        let level = storage.load_quest_progress().player_level.max(1) as u32;
        (cache.get_or_load(&storage), level)
    })
    .await
    .unwrap_or((None, 1));
    let sample = market.as_ref().and_then(|c| {
        c.items
            .iter()
            .find(|i| i.id == "5c0530ee86f774697952d952")
            .or_else(|| c.items.first())
            .cloned()
    });
    queue_toast(
        &app,
        None,
        OcrToastPayload {
            found: sample.is_some(),
            confidence: sample.as_ref().map(|_| OcrConfidence::new(0.95)),
            query_text: "Тестовая OCR-карточка".into(),
            item: sample,
            hint: Some(format!("Так выглядит карточка у курсора на {} сек", dur_sec)),
            cursor_x: cx,
            cursor_y: cy,
            player_level,
            nonce: 0,
            duration_ms,
        },
    );
    Ok(())
}

#[tauri::command]
async fn get_ocr_languages() -> Result<OcrLanguagesInfo, String> {
    #[cfg(windows)] ocr_service::runtime_status()?;
    tauri::async_runtime::spawn_blocking(list_available_ocr_languages)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_keyboard_layout() -> String {
    get_active_keyboard_layout()
}

#[tauri::command]
fn cycle_keyboard_layout(app: AppHandle) -> String {
    #[cfg(windows)]
    let raw_hwnd = app
        .get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize)
        .unwrap_or(0);
    #[cfg(not(windows))]
    let raw_hwnd: isize = {
        let _ = &app;
        0
    };
    cycle_window_keyboard_layout(raw_hwnd)
}

#[cfg(debug_assertions)]
#[tauri::command]
fn simulate_screenshot(app: AppHandle, filename: String) -> Result<PlayerPosition, String> {
    let pos = parse_eft_screenshot(&filename)
        .ok_or_else(|| "Имя скриншота не соответствует формату координат EFT".to_string())?;
    let _ = app.emit("eft:player-position", &pos);
    emit_log(
        &app,
        "info",
        format!("[Симуляция] Позиция: X={:.1}, Y={:.1}, Z={:.1}", pos.x, pos.y, pos.z),
    );
    Ok(pos)
}

#[cfg(debug_assertions)]
#[tauri::command]
fn simulate_log_lines(
    app: AppHandle,
    state: State<'_, AppState>,
    lines: Vec<String>,
) -> Vec<LogParsedEvent> {
    let mut parser = EftLogStreamParser::default();
    let mut events = parser.push_lines(&lines);
    events.extend(parser.flush());
    let wm = state.watchers.lock_safe();
    let sim_status = Arc::new(Mutex::new({
        let mut s = wm.status();
        s.game_mode = GameMode::Pve;
        s
    }));
    let active_map_arc = wm.active_map_arc();
    drop(wm);
    let ctx = WatcherEventCtx {
        active_map_key: Some(&active_map_arc),
        ..Default::default()
    };
    for ev in &events {
        // The simulator is for UI events only; never pass profile/progress writes through.
        if matches!(ev, LogParsedEvent::ProfileChanged { .. } | LogParsedEvent::QuestUpdated { .. }) {
            continue;
        }
        handle_parsed_log_event(&app, &state.storage, &sim_status, ev.clone(), &ctx);
    }
    events
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    let _ocr_runtime = ocr_service::keep_ocr_runtime();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let state = app.state::<AppState>();
                    let settings = state.storage.load_settings();

                    let match_hotkey = |raw: &str| -> bool {
                        let t = raw.trim();
                        !t.is_empty()
                            && Shortcut::from_str(t)
                                .map(|parsed| parsed == *shortcut)
                                .unwrap_or(false)
                    };

                    if match_hotkey(&settings.global_hotkey) {
                        toggle_main_window(app);
                    } else if match_hotkey(&settings.map_mode_hotkey) {
                        let is_ct = *state.click_through.lock_safe();
                        if is_ct {
                            let _ = set_click_through_internal(app, state.inner(), false);
                        }
                        let _ = app.emit("ui:toggle-map-mode", ());
                    } else if match_hotkey(&settings.click_through_hotkey) {
                        let next = !*state.click_through.lock_safe();
                        let _ = set_click_through_internal(app, state.inner(), next);
                    } else if match_hotkey(&settings.spotlight_hotkey) {
                        if state.spotlight_saved.lock_safe().is_some() {
                            close_spotlight_internal(app, state.inner(), false);
                        } else {
                            open_spotlight_internal(app, state.inner());
                        }
                    } else if settings.ocr_enabled && match_hotkey(&settings.ocr_hotkey) {
                        trigger_ocr_price_check(app.clone());
                    }
                })
                .build(),
        )
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("./tarkov-pve-pilot-data"));
            let storage = Arc::new(AppStorage::new(app_data_dir)?);
            let settings = storage.load_settings();
            let watchers = Arc::new(Mutex::new(WatcherManager::default()));
            let click_through = Arc::new(Mutex::new(false));
            let market_cache = Arc::new(MarketCache::new());
            let spotlight_saved = Arc::new(Mutex::new(None));
            let map_hold_saved = Arc::new(Mutex::new(None));
            let mut initial_mini_bounds: Option<WindowBounds> = None;
            let mut initial_mini_rect: Option<MapHoldOriginRect> = None;
            let (ocr_requests, ocr_receiver) = tokio::sync::mpsc::channel(1);

            #[cfg(target_os = "windows")]
            let main_hwnd = app
                .get_webview_window("main")
                .and_then(|w| w.hwnd().ok())
                .map(|h| h.0 as isize)
                .unwrap_or(0);
            #[cfg(not(target_os = "windows"))]
            let main_hwnd = 0isize;

            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_always_on_top(if settings.map_mode {
                    true
                } else {
                    settings.always_on_top
                });
                if settings.map_mode {
                    #[cfg(target_os = "windows")]
                    if let Ok(hwnd) = win.hwnd() {
                        ocr_service::set_window_borderless_dwm(hwnd.0 as isize, true);
                    }
                    let raw = settings
                        .map_mode_window_bounds
                        .clone()
                        .unwrap_or_else(|| default_map_mode_bounds(&win));
                    if let Some((full, scale)) = monitor_bounds_and_scale(&win) {
                        let clamped = clamp_mini_bounds_to_monitor(&raw, &full);
                        initial_mini_rect = Some(compute_origin_rect(&clamped, &full, scale));
                        initial_mini_bounds = Some(clamped);
                        apply_physical_bounds(&win, &full);
                    } else {
                        initial_mini_bounds = Some(raw.clone());
                        apply_physical_bounds(&win, &raw);
                    }
                } else if let Some(ref b) = settings.normal_window_bounds {
                    apply_physical_bounds(&win, b);
                }
            }

            let show_item = MenuItem::with_id(app, "toggle", "Показать / Скрыть карту", true, None::<&str>)?;
            let spotlight_item = MenuItem::with_id(app, "spotlight", "Quick-Spotlight (цены / поиск)", true, None::<&str>)?;
            let map_mode_item = MenuItem::with_id(app, "map_mode", "Режим карты (Map Mode)", true, None::<&str>)?;
            let unlock_item = MenuItem::with_id(app, "unlock_click", "Снять замок кликов (Click-through)", true, None::<&str>)?;
            let compact_item = MenuItem::with_id(app, "compact", "Компактный режим", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &show_item,
                    &spotlight_item,
                    &map_mode_item,
                    &unlock_item,
                    &compact_item,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Tarkov PvE Pilot")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "toggle" => toggle_main_window(app),
                    "spotlight" => {
                        let state = app.state::<AppState>();
                        open_spotlight_internal(app, state.inner());
                    }
                    "map_mode" => {
                        let state = app.state::<AppState>();
                        let _ = set_click_through_internal(app, state.inner(), false);
                        let _ = app.emit("ui:toggle-map-mode", ());
                    }
                    "unlock_click" => {
                        let state = app.state::<AppState>();
                        let _ = set_click_through_internal(app, state.inner(), false);
                    }
                    "compact" => {
                        let _ = app.emit("ui:toggle-compact", ());
                    }
                    "quit" => {
                        // Follow the same close-requested path as Alt+F4.
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.close();
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder.build(app)?;

            let map_hold = MapHoldService::start(
                app.handle().clone(),
                HoldConfig::from(&settings),
                compute_context_ok(app.handle(), &settings, false),
                main_hwnd,
            );

            app.manage(AppState {
                storage: Arc::clone(&storage),
                ocr_maps: Mutex::new(HashMap::new()),
                cleanup_choice: Mutex::new(None),
                watchers: Arc::clone(&watchers),
                quest_warnings: Mutex::new(Some(Vec::new())),
                click_through,
                market_cache: Arc::clone(&market_cache),
                resize_throttle: Mutex::new(map_hold_service::ResizeThrottle::default()),
                spotlight_saved,
                map_hold_saved,
                map_mini_bounds: Mutex::new(initial_mini_bounds),
                map_mini_rect: Mutex::new(initial_mini_rect),
                map_mini_dragging: AtomicBool::new(false),
                minimized: AtomicBool::new(false),
                map_hold,
                toast_seq: AtomicU64::new(0),
                toast_payload: Mutex::new(None),
                toast_lifecycle: tokio::sync::Mutex::new(()),
                ocr_generation: AtomicU64::new(0),
                recent_ocr: Mutex::new(RecentOcr::default()),
                ocr_requests,
            });
            start_market_cache_warm(&market_cache, &storage);
            if settings.map_mode {
                let state = app.state::<AppState>();
                if settings.auto_click_through_in_map_mode {
                    let _ = set_click_through_internal(app.handle(), state.inner(), true);
                } else {
                    sync_map_mode_hit_test(app.handle(), state.inner());
                }
            }
            start_ocr_queue(app.handle().clone(), ocr_receiver);

            if let Err(err) = hotkeys::apply(app.handle(), None, &settings, || Ok(())) {
                watcher_service::warn_progress(app.handle(), format!("Горячие клавиши не активированы. {err}"));
            }

            let (logs_dir, screens_dir, _) = resolve_effective_paths(&settings);
            watchers.lock_safe().start(
                app.handle().clone(),
                Arc::clone(&storage),
                &settings,
                logs_dir,
                screens_dir,
            );

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                tauri::WindowEvent::Resized(size) => {
                    let app = window.app_handle();
                    let state = app.state::<AppState>();
                    let mut minimized_changed = false;
                    if let Ok(minimized) = window.is_minimized() {
                        if state.minimized.swap(minimized, Ordering::Relaxed) != minimized {
                            minimized_changed = true;
                            let _ = window.emit("ui:game-mode-changed", ());
                        }
                    }
                    let decision = {
                        let now = std::time::Instant::now();
                        let mut throttle = state
                            .resize_throttle
                            .lock_safe();
                        if minimized_changed {
                            throttle.reset();
                        }
                        throttle.on_resized(size.width, size.height, now)
                    };
                    match decision {
                        map_hold_service::ResizeDecision::Immediate => {
                            sync_map_hold(app, state.inner());
                        }
                        map_hold_service::ResizeDecision::Scheduled { remaining, token } => {
                            let app = app.clone();
                            tauri::async_runtime::spawn(async move {
                                tokio::time::sleep(remaining).await;
                                let state = app.state::<AppState>();
                                let should_sync = {
                                    let mut throttle = state
                                        .resize_throttle
                                        .lock_safe();
                                    throttle.complete_trailing(
                                        token,
                                        std::time::Instant::now(),
                                    )
                                };
                                if should_sync {
                                    let app_main = app.clone();
                                    let _ = app.run_on_main_thread(move || {
                                        let st = app_main.state::<AppState>();
                                        sync_map_hold(&app_main, st.inner());
                                    });
                                }
                            });
                        }
                        map_hold_service::ResizeDecision::Ignore => {}
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    if let Some(panel) = window.app_handle().get_webview_window("marker-tuning") {
                        let _ = panel.close();
                    }
                    window.app_handle().state::<AppState>().map_hold.stop();
                }
                _ => {}
            }
        })
        .invoke_handler(main_commands(tauri::generate_handler![
            get_bootstrap_state,
            get_game_mode_signals,
            open_marker_tuning,
            save_settings,
            restart_watchers,
            browse_folder,
            choose_cleanup_folder,
            browse_image_file,
            scan_pve_quest_history_cmd,
            sync_tarkov_dev_catalog,
            sync_all_catalogs,
            sync_market_prices,
            get_weapon_catalog,
            read_barter_slice,
            get_cached_market,
            get_market_dictionary_metadata,
            sync_weapon_catalog,
            get_catalog_freshness,
            list_raid_history,
            annotate_raid,
            read_item_stock,
            save_item_count,
            read_needed_preferences,
            save_needed_preferences,
            get_weapon_builds,
            save_weapon_builds,
            set_active_map,
            #[cfg(debug_assertions)] simulate_exfil_ocr,
            get_map_stashes, get_map_svg,
            take_quest_warnings,
            list_quest_profiles,
            select_quest_profile,
            read_quest_progress,
            save_quest_progress,
            export_quest_progress,
            import_quest_progress,
            list_progress_snapshots,
            create_progress_snapshot,
            restore_progress_snapshot,
            save_quest_pin_overrides,
            save_user_markers,
            save_custom_maps,
            save_cultist_state,
            resolve_map_image,
            set_always_on_top,
            set_click_through,
            set_map_mode_window,
            set_map_mini_dragging,
            update_map_mini_bounds,
            pin_map_hold,
            exit_map_hold,
            open_spotlight,
            close_spotlight,
            trigger_ocr_check,
            test_ocr_toast,
            get_ocr_overrides,
            get_recent_ocr,
            save_ocr_overrides,
            get_ocr_toast_payload,
            get_ocr_languages,
            get_keyboard_layout,
            cycle_keyboard_layout,
            update_global_hotkey,
            update_hotkeys,
            window_minimize,
            window_toggle_maximize,
            window_close,
            show_after_close_error,
            start_window_drag,
            #[cfg(debug_assertions)] simulate_screenshot,
            #[cfg(debug_assertions)] simulate_log_lines,
        ]))
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn main_commands(handler: impl Fn(tauri::ipc::Invoke) -> bool) -> impl Fn(tauri::ipc::Invoke) -> bool {
    move |invoke| {
        let webview = invoke.message.webview();
        match webview.label() {
            "main" => handler(invoke),
            "ocr-toast" if invoke.message.command() == "get_ocr_toast_payload" => handler(invoke),
            _ => false,
        }
    }
}
