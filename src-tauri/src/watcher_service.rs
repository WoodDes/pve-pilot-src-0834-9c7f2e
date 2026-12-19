use crate::SafeLock;
use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use pilot_core::detect::LogSessionTracker;
use pilot_core::exfil_ocr::{match_exfil_panel, ExfilOcrMatchResult};
use pilot_core::history::{scan_pve_quests_since, scan_session_since, PveQuestScanResult};
use pilot_core::logs::{
    read_initial_profile, EftLogStreamParser, GameMode, LogFileCursor, LogParsedEvent, LogReadBoundary, LogRecord,
    QuestEventStatus, RaidSide,
};
use pilot_core::raids::RaidTracker;
use pilot_core::screenshot::{is_eft_coordinate_screenshot, parse_eft_screenshot};
use pilot_core::storage::{AppSettings, AppStorage, ProfileSlot, QuestProgress, RaidRecord};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapChangedPayload {
    pub raw_map: String,
    pub normalized_map: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RaidSidePayload {
    pub side: RaidSide,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveExfilsPayload {
    pub confidence: Option<pilot_core::ocr_overrides::OcrConfidence>,
    pub map_key: String,
    pub extract_ids: Vec<String>,
    pub transit_ids: Vec<String>,
    pub inferred_side: Option<RaidSide>,
    pub raid_seconds_left: Option<u16>,
    pub raw_lines: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RaidEndedPayload {
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestEventPayload {
    pub quest_id: String,
    pub status: QuestEventStatus,
    pub raw_status: String,
    pub progress: QuestProgress,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RaidHistoryPayload {
    pub records: Vec<RaidRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestSyncPayload {
    pub progress: QuestProgress,
    pub newly_completed: usize,
    pub newly_started: usize,
    pub newly_failed: usize,
    pub trigger: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatcherStatus {
    #[serde(skip)]
    capture_epoch: u64,
    #[serde(skip)]
    capture_seq: u64,
    #[serde(skip)]
    published_seq: u64,
    #[serde(skip)]
    mixed_session: bool,
    #[serde(skip)]
    log_side: Option<RaidSide>,
    pub logs_watching: bool,
    pub logs_path: String,
    pub active_session: Option<String>,
    pub raid_active: bool,
    pub screens_watching: bool,
    pub screens_path: String,
    pub game_mode: GameMode,
    pub profile_id: Option<String>,
    pub raid_side: RaidSide,
}

impl WatcherStatus {
    // Only live map events start a raid. A log directory or PvE profile alone is insufficient.
    fn observe_raid(&mut self, event: &LogParsedEvent) -> bool {
        let next = match event {
            LogParsedEvent::MapChanged { .. } => matches!(self.game_mode, GameMode::Pve | GameMode::Unknown),
            LogParsedEvent::RaidEnded { .. } => false,
            LogParsedEvent::ProfileChanged { profile_id }
                if self.profile_id.as_ref().is_some_and(|old| old != profile_id) => false,
            LogParsedEvent::GameModeChanged { game_mode }
                if !matches!(game_mode, GameMode::Pve | GameMode::Unknown) => false,
            _ => return false,
        };
        std::mem::replace(&mut self.raid_active, next) != next
    }

    fn observe_profile(&mut self, profile: String) {
        if self.profile_id.as_ref().is_some_and(|id| id != &profile) { self.mixed_session = true; }
        self.profile_id = Some(profile);
    }

    fn observe_mode(&mut self, mode: GameMode) {
        if mode == GameMode::Unknown { return; }
        if mode != GameMode::Pve { self.raid_active = false; }
        if self.game_mode != GameMode::Unknown && self.game_mode != mode {
            self.profile_id = None;
            self.mixed_session = true;
        }
        self.game_mode = mode;
    }

    fn accepts_capture(&self, epoch: u64) -> bool {
        self.screens_watching && self.capture_epoch == epoch
    }

    fn reserve_capture(&mut self) -> CaptureTicket {
        self.capture_seq = self.capture_seq.wrapping_add(1);
        CaptureTicket { epoch: self.capture_epoch, seq: self.capture_seq }
    }

    fn accepts_ticket(&self, ticket: CaptureTicket) -> bool {
        self.accepts_capture(ticket.epoch) && ticket.seq > self.published_seq
    }

    fn observe_ocr_side(&mut self, side: Option<RaidSide>) -> Option<RaidSide> {
        let side = side?;
        if self.log_side.is_some() { return None; }
        self.raid_side = side;
        Some(side)
    }

    fn observe_log_side(&mut self, side: RaidSide) {
        self.raid_side = side;
        self.log_side = Some(side);
    }

    fn reset_raid(&mut self) {
        self.capture_epoch = self.capture_epoch.wrapping_add(1);
        self.raid_side = RaidSide::Unknown;
        self.log_side = None;
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct CaptureTicket {
    epoch: u64,
    seq: u64,
}

fn publish_if_current(
    status: &Mutex<WatcherStatus>,
    ticket: CaptureTicket,
    publish: impl FnOnce(&mut WatcherStatus),
) {
    let mut st = status.lock_safe();
    if !st.accepts_ticket(ticket) { return; }
    st.published_seq = ticket.seq;
    publish(&mut st);
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEventMessage {
    pub time: String,
    pub level: String,
    pub text: String,
    pub progress_warning: bool,
}

#[derive(Default)]
pub struct WatcherEventCtx<'a> {
    pub last_raid_end: Option<&'a Arc<Mutex<Option<Instant>>>>,
    pub logs_dir: Option<&'a Path>,
    pub last_quest_sync: Option<&'a Arc<Mutex<Option<Instant>>>>,
    pub active_map_key: Option<&'a Arc<Mutex<String>>>,
    pub raid_tracker: Option<&'a Arc<Mutex<RaidTracker>>>,
}

pub fn emit_log(app: &AppHandle, level: &str, text: impl Into<String>) {
    let msg = LogEventMessage {
        time: chrono::Local::now().format("%H:%M:%S").to_string(),
        level: level.to_string(),
        text: text.into(),
        progress_warning: false,
    };
    let _ = app.emit("eft:log-event", msg);
}

pub(crate) fn warn_progress(app: &AppHandle, text: String) {
    tracing::warn!("{text}");
    let msg = LogEventMessage {
        time: chrono::Local::now().format("%H:%M:%S").to_string(),
        level: "warn".into(),
        text,
        progress_warning: true,
    };
    // Watchers start before the first WebView subscription. Hand off early warnings once.
    let state = app.state::<crate::AppState>();
    if let Some(pending) = state.quest_warnings.lock_safe().as_mut() {
        if pending.len() == 16 {
            pending.remove(0);
        }
        pending.push(msg);
        return;
    }
    let _ = app.emit("eft:log-event", msg);
}

fn progress_error(err: std::io::Error) -> String {
    format!("Не удалось обновить quest_progress.json. {err}")
}

/// Resolves which history file may receive a finished raid. Only a confirmed
/// PvE session whose profile matches the selected slot (or, for the legacy
/// root profile, its saved PvE profile ID) is accepted.
fn matching_raid_target(
    progress: &QuestProgress,
    status: &WatcherStatus,
) -> Option<Option<ProfileSlot>> {
    if status.game_mode != GameMode::Pve {
        return None;
    }
    let owner = status.profile_id.as_deref()?;
    if !pilot_core::logs::re_hex24().is_match(owner) {
        return None;
    }
    match &progress.profile_slot {
        Some(slot) => (slot.profile_id == owner).then(|| Some(slot.clone())),
        None => (progress.last_pve_profile_id.as_deref() == Some(owner)).then_some(None),
    }
}

/// A recovered status is still usable for history: the target is re-validated
/// against the selected profile below, so a panic must not drop the record.
fn raid_target_snapshot(status: &Mutex<WatcherStatus>) -> WatcherStatus {
    status.lock_safe().clone()
}

/// Persists a finished raid only for the profile that is both selected in the
/// journal and confirmed by the active PvE log session. The explicit slot is
/// re-checked under the raid writer lock so a concurrent profile switch cannot
/// route an old raid into the newly selected profile.
fn persist_raid_record(
    app: &AppHandle,
    storage: &AppStorage,
    status: &Mutex<WatcherStatus>,
    record: RaidRecord,
) {
    let status_snapshot = raid_target_snapshot(status);
    let progress = match storage.read_progress() {
        Ok(progress) => progress,
        Err(err) => {
            tracing::warn!("История рейдов: прогресс недоступен: {err}");
            return;
        }
    };
    let Some(target) = matching_raid_target(&progress, &status_snapshot) else {
        tracing::warn!("История рейдов: пропуск записи — нет подтверждённого PvE-профиля");
        return;
    };
    match storage.append_raid_record_for(target.as_ref(), &record) {
        Ok(records) => {
            // A switch that landed while writing keeps A's file but must not
            // publish A's list to the UI that already shows profile B.
            if storage.read_progress().ok().and_then(|p| p.profile_slot) == target {
                let _ = app.emit("eft:raid-recorded", RaidHistoryPayload { records });
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::InvalidInput => {
            tracing::warn!("История рейдов: {err}");
        }
        Err(err) => warn_progress(app, format!("Не удалось сохранить историю рейдов. {err}")),
    }
}

/// A map can arrive before the session mode. Keep that start only in memory
/// until PvE is confirmed. Never hold status and raid_tracker together.
fn track_raid_boundary(
    status: &Mutex<WatcherStatus>,
    tracker: Option<&Mutex<RaidTracker>>,
    event: &LogParsedEvent,
    now: chrono::DateTime<chrono::Local>,
) -> (bool, Option<RaidRecord>) {
    let (changed, active, mode, side, new_owner) = {
        let mut st = status.lock_safe();
        let changed = st.observe_raid(event);
        let new_owner = matches!(event, LogParsedEvent::ProfileChanged { profile_id }
            if st.profile_id.as_ref().is_some_and(|old| old != profile_id));
        (changed, st.raid_active, st.game_mode, st.raid_side, new_owner)
    };
    let Some(tracker) = tracker else { return (changed, None); };
    let record = match event {
        LogParsedEvent::MapChanged { raw_map, normalized_map, .. } if active => {
            tracker.lock_safe().start(normalized_map, Some(raw_map), side, now)
        }
        LogParsedEvent::RaidEnded { reason } if mode == GameMode::Pve => {
            tracker.lock_safe().finish(reason, now)
        }
        LogParsedEvent::ProfileChanged { .. } if new_owner && mode == GameMode::Pve => {
            tracker.lock_safe().finish_incomplete(now, "Смена профиля в логах")
        }
        _ if !active => {
            tracker.lock_safe().clear();
            None
        }
        _ => None,
    };
    (changed, record.filter(|_| mode == GameMode::Pve))
}

fn apply_raid_snapshot(
    storage: &AppStorage,
    status: &Mutex<WatcherStatus>,
    tracker: &Mutex<RaidTracker>,
    pid: Option<String>,
    mode: GameMode,
    mixed: bool,
) -> bool {
    let mut st = status.lock_safe();
    let was_active = st.raid_active;
    if (st.profile_id.is_some() && st.profile_id != pid)
        || (st.game_mode != GameMode::Unknown && st.game_mode != mode)
        || (mixed && !st.mixed_session)
    {
        storage.invalidate_scans();
        st.raid_active = false;
    }
    st.observe_mode(mode);
    st.game_mode = mode;
    if let Some(p) = pid { st.observe_profile(p); } else { st.profile_id = None; }
    st.mixed_session |= mixed;
    let ended = was_active && !st.raid_active;
    if ended { st.reset_raid(); }
    drop(st);
    if ended { tracker.lock_safe().clear(); }
    ended
}

fn verify_owner(progress: &QuestProgress, profile: Option<&str>) -> std::io::Result<()> {
    let Some(id) = profile.filter(|id| pilot_core::logs::re_hex24().is_match(id)) else {
        return Err(std::io::Error::other("Профиль PvE не определён. События без ID пропущены."));
    };
    match &progress.profile_slot {
        Some(slot) if slot.profile_id == id => Ok(()),
        Some(_) => Err(std::io::Error::other("В логах другой профиль. Выберите нужный профиль в журнале.")),
        None => Err(std::io::Error::other("Для сверки с логами выберите профиль PvE в журнале квестов.")),
    }
}

fn apply_quest_event_to_progress(
    storage: &AppStorage,
    profile: Option<&str>,
    day: Option<u32>,
    quest_id: &str,
    status: &QuestEventStatus,
) -> Result<Option<QuestProgress>, String> {
    let (progress, (), changed) = storage.try_update_progress(None, |progress| {
        verify_owner(progress, profile)?;
        if progress.profile_slot.as_ref().is_some_and(|slot| day.is_none_or(|date| date < slot.wipe)) {
            return Err(std::io::Error::other("Дата события неизвестна или предшествует выбранному вайпу."));
        }
        match status {
            QuestEventStatus::Completed => {
                if !progress.completed_quest_ids.iter().any(|x| x == quest_id) {
                    progress.completed_quest_ids.push(quest_id.to_string());
                }
                progress.active_quest_ids.retain(|x| x != quest_id);
                progress.locked_override_ids.retain(|x| x != quest_id);
            }
            QuestEventStatus::Started => {
                if !progress.completed_quest_ids.iter().any(|x| x == quest_id)
                    && !progress.active_quest_ids.iter().any(|x| x == quest_id) {
                    progress.active_quest_ids.push(quest_id.to_string());
                }
                progress.locked_override_ids.retain(|x| x != quest_id);
            }
            QuestEventStatus::Failed => progress.active_quest_ids.retain(|x| x != quest_id),
            QuestEventStatus::Other(_) => {}
        }
        progress.reconcile_forks("журнал EFT");
        Ok(())
    }).map_err(progress_error)?;
    Ok(changed.then_some(progress))
}

fn merge_quest_scan_into_progress(
    storage: &AppStorage,
    generation: u64,
    completed: &[String],
    started: &[String],
    failed: &[String],
    profile_id: Option<&str>,
    trigger: &str,
    snapshot_reason: Option<&str>,
) -> Result<Option<QuestSyncPayload>, String> {
    let apply = |progress: &mut QuestProgress| -> std::io::Result<(usize, usize, usize)> {
        verify_owner(progress, profile_id)?;
        let mut newly_completed = 0usize;
        let mut newly_started = 0usize;
        let mut newly_failed = 0usize;

        for qid in completed {
            if !progress.completed_quest_ids.iter().any(|x| x == qid) {
                progress.completed_quest_ids.push(qid.clone());
                newly_completed += 1;
            }
            progress.active_quest_ids.retain(|x| x != qid);
            progress.locked_override_ids.retain(|x| x != qid);
        }

        for qid in failed {
            if progress.completed_quest_ids.iter().any(|x| x == qid) {
                continue;
            }
            let before_act = progress.active_quest_ids.len();
            progress.active_quest_ids.retain(|x| x != qid);
            if progress.active_quest_ids.len() != before_act {
                newly_failed += 1;
            }
        }

        for qid in started {
            if !progress.completed_quest_ids.iter().any(|x| x == qid)
                && !progress.active_quest_ids.iter().any(|x| x == qid)
            {
                progress.active_quest_ids.push(qid.clone());
                newly_started += 1;
            }
            progress.locked_override_ids.retain(|x| x != qid);
        }

        progress.reconcile_forks("скан журнала EFT");
        Ok((newly_completed, newly_started, newly_failed))
    };
    let (progress, (nc, ns, nf), changed) = match snapshot_reason {
        Some(reason) => storage.try_update_progress_with_snapshot(reason, Some(generation), apply),
        None => storage.try_update_progress(Some(generation), apply),
    }.map_err(progress_error)?;
    Ok(changed.then(|| QuestSyncPayload {
        progress,
        newly_completed: nc,
        newly_started: ns,
        newly_failed: nf,
        trigger: trigger.into(),
    }))
}

pub fn sync_quest_history(
    storage: &AppStorage,
    generation: u64,
    logs_dir: &Path,
    year: i32,
    trigger: &str,
    publish: impl FnOnce(QuestSyncPayload),
) -> Result<PveQuestScanResult, String> {
    let selected = storage.read_progress().map_err(progress_error)?.profile_slot;
    let mut scan = scan_pve_quests_since(logs_dir, year, selected.as_ref().map_or(0, |s| s.wipe))
        .map_err(|e| format!("Не удалось прочитать историю PvE. {e}"))?;
    if scan.profiles.is_empty() { return Ok(scan); }
    if selected.is_none() && scan.profiles.len() > 1 {
        return Err("Найдено несколько профилей PvE. Выберите профиль в журнале квестов.".into());
    }
    if let Some(slot) = &selected {
        scan.profiles.retain(|p| p.profile_id == slot.profile_id);
    }
    let Some(owner) = scan.profiles.first() else {
        return Err("В логах нет квестов выбранного профиля за этот период.".into());
    };
    scan.completed_quest_ids.clone_from(&owner.completed_quest_ids);
    scan.started_quest_ids.clone_from(&owner.started_quest_ids);
    scan.failed_quest_ids.clone_from(&owner.failed_quest_ids);
    if let Some(payload) = merge_quest_scan_into_progress(
        storage,
        generation,
        &scan.completed_quest_ids,
        &scan.started_quest_ids,
        &scan.failed_quest_ids,
        scan.profiles.first().map(|p| p.profile_id.as_str()),
        trigger,
        Some("Перед полной сверкой логов"),
    )? {
        publish(payload);
    }
    Ok(scan)
}

fn publish_auto_sync(app: &AppHandle, payload: QuestSyncPayload) {
    let (nc, ns, nf) = (payload.newly_completed, payload.newly_started, payload.newly_failed);
    let _ = app.emit("eft:quest-synced", &payload);
    if nc > 0 || ns > 0 || nf > 0 {
        emit_log(app, "info", format!(
            "Автосверка квестов ({}): сдано +{nc}, активно +{ns}, снято {nf}", payload.trigger
        ));
    }
}

fn run_background_sync(
    app: AppHandle,
    sync: impl FnOnce(&AppHandle) -> Result<(), String> + Send + 'static,
) {
    tauri::async_runtime::spawn(async move {
        let handle = app.clone();
        let result = tauri::async_runtime::spawn_blocking(move || sync(&handle)).await;
        let err = match result {
            Ok(Ok(())) => return,
            Ok(Err(err)) => err,
            Err(err) => err.to_string(),
        };
        warn_progress(&app, format!("Автосверка квестов. {err}"));
    });
}

pub fn trigger_startup_quest_sync(app: AppHandle, storage: Arc<AppStorage>, logs_dir: PathBuf) {
    if !logs_dir.is_dir() || !storage.load_settings().auto_sync_quests_from_logs {
        return;
    }
    let generation = storage.generation();
    run_background_sync(app, move |app| {
        sync_quest_history(&storage, generation, &logs_dir, 2024, "startup", |p| publish_auto_sync(app, p))?;
        Ok(())
    });
}

pub fn trigger_throttled_session_quest_sync(
    app: AppHandle,
    storage: Arc<AppStorage>,
    status: Arc<Mutex<WatcherStatus>>,
    logs_dir: PathBuf,
    last_sync: Arc<Mutex<Option<Instant>>>,
    trigger: &'static str,
    min_interval_secs: u64,
) {
    if !logs_dir.is_dir() || !storage.load_settings().auto_sync_quests_from_logs {
        return;
    }

    {
        let mut guard = last_sync.lock_safe();
        let now = Instant::now();
        if min_interval_secs > 0 {
            if let Some(prev) = *guard {
                if now.duration_since(prev) < Duration::from_secs(min_interval_secs) {
                    return;
                }
            }
        }
        *guard = Some(now);
    }

    let generation = storage.generation();
    run_background_sync(app, move |app| {
        let Some(name) = status.lock_safe().active_session.clone() else {
            return Ok(());
        };
        let sess = logs_dir.join(name);
        let selected = storage.read_progress().map_err(progress_error)?.profile_slot;
        let snap = scan_session_since(&sess, GameMode::Unknown, selected.as_ref().map_or(0, |s| s.wipe))
            .map_err(|e| format!("Не удалось прочитать сессию PvE. {e}"))?;
        if snap.game_mode != GameMode::Pve || (snap.completed_quest_ids.is_empty()
            && snap.started_quest_ids.is_empty() && snap.failed_quest_ids.is_empty()) {
            return Ok(());
        }
        let st = status.lock_safe();
        if !st.logs_watching || st.active_session.as_deref() != sess.file_name().and_then(|s| s.to_str()) {
            return Ok(());
        }
        if let Some(payload) = merge_quest_scan_into_progress(
            &storage,
            generation,
            &snap.completed_quest_ids,
            &snap.started_quest_ids,
            &snap.failed_quest_ids,
            snap.profile_id.as_deref(),
            trigger,
            None,
        )? {
            drop(st);
            publish_auto_sync(app, payload);
        }
        Ok(())
    });
}

pub struct WatcherManager {
    status: Arc<Mutex<WatcherStatus>>,
    logs_task: Option<JoinHandle<()>>,
    screens_watcher: Option<RecommendedWatcher>,
    last_quest_sync: Arc<Mutex<Option<Instant>>>,
    last_raid_end: Arc<Mutex<Option<Instant>>>,
    active_map_key: Arc<Mutex<String>>,
}

impl Default for WatcherManager {
    fn default() -> Self {
        Self {
            status: Arc::new(Mutex::new(WatcherStatus {
                capture_epoch: 0,
                capture_seq: 0,
                published_seq: 0,
                mixed_session: false,
                log_side: None,
                logs_watching: false,
                logs_path: String::new(),
                active_session: None,
                raid_active: false,
                screens_watching: false,
                screens_path: String::new(),
                game_mode: GameMode::Unknown,
                profile_id: None,
                raid_side: RaidSide::Unknown,
            })),
            logs_task: None,
            screens_watcher: None,
            last_quest_sync: Arc::new(Mutex::new(None)),
            last_raid_end: Arc::new(Mutex::new(None)),
            active_map_key: Arc::new(Mutex::new("customs".into())),
        }
    }
}

impl WatcherManager {
    pub fn raid_active(&self) -> bool {
        self.status.lock_safe().raid_active
    }

    pub fn status(&self) -> WatcherStatus {
        self.status.lock_safe().clone()
    }

    pub fn set_active_map(&self, map_key: &str) {
        if !map_key.trim().is_empty() {
            let mut g = self.active_map_key.lock_safe();
            if *g != map_key.trim() {
                *g = map_key.trim().to_string();
                self.status.lock_safe().capture_epoch += 1;
            }
        }
    }

    #[cfg(debug_assertions)]
    pub fn active_map_arc(&self) -> Arc<Mutex<String>> {
        Arc::clone(&self.active_map_key)
    }

    pub fn stop(&mut self) {
        if let Some(handle) = self.logs_task.take() {
            handle.abort();
        }
        self.screens_watcher.take();
        {
            let mut st = self.status.lock_safe();
            st.logs_watching = false;
            st.raid_active = false;
            st.screens_watching = false;
        }
    }

    pub fn start(
        &mut self,
        app: AppHandle,
        storage: Arc<AppStorage>,
        settings: &AppSettings,
        logs_dir: Option<PathBuf>,
        screens_dir: Option<PathBuf>,
    ) {
        let was_active = self.raid_active();
        self.stop();
        if was_active { let _ = app.emit("ui:game-mode-changed", ()); }
        storage.invalidate_scans();
        self.status = Self::default().status;
        self.last_quest_sync = Arc::new(Mutex::new(None));

        if let Some(ref ld) = logs_dir {
            if ld.is_dir() {
                let path_str = ld.to_string_lossy().to_string();
                {
                    let mut st = self.status.lock_safe();
                    st.logs_watching = true;
                    st.logs_path = path_str.clone();
                }
                let st_arc = Arc::clone(&self.status);
                let app_clone = app.clone();
                let store_clone = Arc::clone(&storage);
                let lqs = Arc::clone(&self.last_quest_sync);
                let lre = Arc::clone(&self.last_raid_end);
                let amk = Arc::clone(&self.active_map_key);
                let ld_loop = ld.clone();
                self.logs_task = Some(tauri::async_runtime::spawn(async move {
                    run_logs_loop(app_clone, store_clone, st_arc, ld_loop, lqs, lre, amk).await;
                }));
                emit_log(&app, "info", format!("Наблюдение за логами: {}", path_str));

                if settings.auto_sync_quests_from_logs {
                    trigger_startup_quest_sync(app.clone(), Arc::clone(&storage), ld.clone());
                }
            }
        }

        if let Some(sd) = screens_dir {
            if sd.is_dir() {
                let path_str = sd.to_string_lossy().to_string();
                match start_screens_watcher(
                    app.clone(),
                    sd,
                    Arc::clone(&storage),
                    Arc::clone(&self.status),
                    logs_dir,
                    Arc::clone(&self.last_quest_sync),
                    Arc::clone(&self.active_map_key),
                ) {
                    Ok(w) => {
                        self.screens_watcher = Some(w);
                        let mut st = self.status.lock_safe();
                        st.screens_watching = true;
                        st.screens_path = path_str.clone();
                        emit_log(
                            &app,
                            "info",
                            format!("Наблюдение за скриншотами: {}", path_str),
                        );
                    }
                    Err(e) => {
                        emit_log(
                            &app,
                            "warn",
                            format!("Не удалось запустить мониторинг скриншотов: {}", e),
                        );
                    }
                }
            }
        }
    }
}

static SCREEN_OCR: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
static SCREEN_CLEANUP: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(64);

fn can_clean(settings: &AppSettings, path: &Path) -> bool {
    settings.auto_clean_screenshots && !settings.cleanup_folder.is_empty()
        && settings.cleanup_folder == settings.screenshots_dir
        && path.parent() == Some(Path::new(&settings.cleanup_folder))
        && path.file_name().and_then(|s| s.to_str()).is_some_and(is_eft_coordinate_screenshot)
        && path.symlink_metadata().is_ok_and(|m| m.is_file())
}

async fn run_exfil_ocr_attempts<F, Fut>(
    slot: &tokio::sync::Semaphore,
    timeout: Duration,
    first_delay: Duration,
    retry_delay: Duration,
    mut attempt_fn: F,
) -> Result<crate::ocr_service::ExfilScan, String>
where
    F: FnMut(Arc<AtomicBool>) -> Fut,
    Fut: std::future::Future<Output = Result<crate::ocr_service::ExfilScan, String>> + Send + 'static,
{
    enum AttemptError {
        Timeout(String),
        Other(String),
    }

    async fn run_one<F, Fut>(
        slot: &tokio::sync::Semaphore,
        timeout: Duration,
        attempt_fn: &mut F,
    ) -> Result<crate::ocr_service::ExfilScan, AttemptError>
    where
        F: FnMut(Arc<AtomicBool>) -> Fut,
        Fut: std::future::Future<Output = Result<crate::ocr_service::ExfilScan, String>> + Send + 'static,
    {
        // Hold the permit in the async scope: if WinRT hangs, the timeout below
        // returns and drops it, freeing OCR_SLOT instead of leaking it.
        let _slot = slot
            .acquire()
            .await
            .map_err(|e| AttemptError::Other(e.to_string()))?;
        let cancel = Arc::new(AtomicBool::new(false));
        let fut = attempt_fn(Arc::clone(&cancel));
        match tokio::time::timeout(timeout, fut).await {
            Ok(result) => result.map_err(AttemptError::Other),
            Err(_) => {
                cancel.store(true, Ordering::Release);
                Err(AttemptError::Timeout(format!(
                    "Превышен таймаут OCR O+O ({:.0} с)",
                    timeout.as_secs_f32()
                )))
            }
        }
    }

    tokio::time::sleep(first_delay).await;
    match run_one(slot, timeout, &mut attempt_fn).await {
        Ok(scan) => return Ok(scan),
        Err(AttemptError::Timeout(err)) => return Err(err),
        Err(AttemptError::Other(_)) => {}
    }
    tokio::time::sleep(retry_delay).await;
    run_one(slot, timeout, &mut attempt_fn).await.map_err(|err| match err {
        AttemptError::Timeout(msg) | AttemptError::Other(msg) => msg,
    })
}

async fn read_exfils(path: &Path) -> Result<crate::ocr_service::ExfilScan, String> {
    let path = path.to_path_buf();
    let res = run_exfil_ocr_attempts(
        &crate::ocr_service::OCR_SLOT,
        crate::ocr_service::OCR_JOB_TIMEOUT,
        Duration::from_millis(120),
        Duration::from_millis(150),
        move |cancel| {
            let file = path.clone();
            async move {
                tokio::task::spawn_blocking(move || {
                    crate::ocr_service::ocr_exfil_quadrant_from_file(&file, cancel.as_ref())
                })
                .await
                .map_err(|e| e.to_string())?
            }
        },
    )
    .await;
    if let Err(ref err) = res {
        if err.contains("таймаут") {
            crate::ocr_service::invalidate_ocr_engine_cache();
        }
    }
    res
}

fn publish_exfils(
    app: &AppHandle, status: &Mutex<WatcherStatus>, ticket: CaptureTicket, active_map: &Mutex<String>,
    key: &str, scan: &crate::ocr_service::ExfilScan,
) {
    let state = app.state::<crate::AppState>();
    let map = state.ocr_maps.lock_safe().get(key).cloned();
    let Some(map) = map else { return; };
    if !state.storage.load_settings().auto_exfil_ocr_on_screenshot { return; }
    let (revision, rules) = crate::overrides_for_scan(app, &state);
    let current = active_map.lock_safe();
    if current.as_str() != key { return; }
    let mut outcome: Option<(bool, Option<RaidSide>, ExfilOcrMatchResult)> = None;
    publish_if_current(status, ticket, |st| {
        let mut matched = match_exfil_panel(&scan.lines, &map, &rules, st.log_side, &scan.bounds);
        let count = matched.matched_extract_ids.len() + matched.matched_transit_ids.len();
        if count == 0 && matched.recent.is_empty() { return; }
        let recent = std::mem::take(&mut matched.recent);
        let changed = crate::remember_exfils(&state.recent_ocr, revision, recent);
        let accepted = st.observe_ocr_side(matched.inferred_side);
        outcome = Some((changed, accepted, matched));
    });
    drop(current);
    let Some((changed, accepted, matched)) = outcome else { return; };
    if changed { crate::notify_recent_ocr(app); }
    let count = matched.matched_extract_ids.len() + matched.matched_transit_ids.len();
    if count == 0 { return; }
    let _ = app.emit("eft:active-exfils", ActiveExfilsPayload {
        confidence: matched.confidence,
        map_key: key.into(), extract_ids: matched.matched_extract_ids, transit_ids: matched.matched_transit_ids,
        inferred_side: accepted, raid_seconds_left: matched.raid_seconds_left, raw_lines: matched.raw_lines,
    });
    emit_log(app, "info", format!("O+O OCR ({key}) — распознано выходов и переходов {count}"));
    if let Some(side) = accepted {
        let _ = app.emit("eft:raid-side-changed", RaidSidePayload { side, source: "ExfilOCR".into() });
    }
}

// A recovered status is usable for display but cannot authorize file deletion.
fn cleanup_allowed(status: &Mutex<WatcherStatus>) -> bool {
    status.lock().is_ok_and(|s| s.screens_watching)
}

enum QuestEventGate {
    Apply(Option<String>),
    Ignore,
    Warn(&'static str),
}

/// Unlike cleanup, progress from a recovered status stays usable after a panic.
fn quest_event_gate(st: &WatcherStatus, auto_sync: bool) -> QuestEventGate {
    if !st.logs_watching || !auto_sync {
        return QuestEventGate::Ignore;
    }
    if st.game_mode == GameMode::Unknown {
        return QuestEventGate::Warn("Режим сессии ещё не определён. Событие квеста пропущено.");
    }
    if st.game_mode != GameMode::Pve {
        return QuestEventGate::Ignore;
    }
    if st.mixed_session {
        return QuestEventGate::Warn("В сессии менялся профиль или режим. Выполните полный скан по выбранному профилю.");
    }
    QuestEventGate::Apply(st.profile_id.clone())
}

fn start_screens_watcher(
    app: AppHandle,
    folder: PathBuf,
    storage: Arc<AppStorage>,
    status: Arc<Mutex<WatcherStatus>>,
    logs_dir: Option<PathBuf>,
    last_quest_sync: Arc<Mutex<Option<Instant>>>,
    active_map_key: Arc<Mutex<String>>,
) -> notify::Result<RecommendedWatcher> {
    let recent: Arc<Mutex<HashMap<String, Instant>>> = Arc::new(Mutex::new(HashMap::new()));

    let mut watcher = RecommendedWatcher::new(
        move |res: notify::Result<notify::Event>| {
            let Ok(ev) = res else {
                return;
            };
            let is_create_or_rename = matches!(
                ev.kind,
                EventKind::Create(_) | EventKind::Modify(notify::event::ModifyKind::Name(_))
            );
            if !is_create_or_rename {
                return;
            }

            let settings = storage.load_settings();

            for path in ev.paths {
                let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
                    continue;
                };
                if !ext.eq_ignore_ascii_case("png") {
                    continue;
                }
                let fname = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default()
                    .to_string();
                if fname.is_empty() {
                    continue;
                }

                // Deduplicate rapid OS notifications for the same screenshot
                {
                    let mut map = recent.lock_safe();
                    let now = Instant::now();
                    map.retain(|_, t| now.duration_since(*t) < Duration::from_secs(5));
                    if map.contains_key(&fname) {
                        continue;
                    }
                    map.insert(fname.clone(), now);
                }

                let Some(pos) = parse_eft_screenshot(&fname) else {
                    continue;
                };

                let _ = app.emit("eft:player-position", &pos);
                emit_log(
                    &app,
                    "info",
                    format!(
                        "Позиция: X={:.1}, Y={:.1}, Z={:.1}",
                        pos.x, pos.y, pos.z
                    ),
                );

                if settings.auto_sync_quests_from_logs && settings.sync_quests_on_screenshot {
                    if let Some(ref ld) = logs_dir {
                        trigger_throttled_session_quest_sync(
                            app.clone(),
                            Arc::clone(&storage),
                            Arc::clone(&status),
                            ld.clone(),
                            Arc::clone(&last_quest_sync),
                            "screenshot",
                            15,
                        );
                    }
                }

                // Reserve before spawning. A saturated OCR queue must not suppress cleanup.
                let ocr = settings.auto_exfil_ocr_on_screenshot.then(|| SCREEN_OCR.try_acquire().ok()).flatten();
                let needs_clean = can_clean(&settings, &path);
                let clean = needs_clean.then(|| SCREEN_CLEANUP.try_acquire().ok()).flatten();
                if clean.is_none() && needs_clean {
                    emit_log(&app, "warn", "Очередь очистки заполнена. Скриншот сохранён.");
                }
                if ocr.is_some() || clean.is_some() {
                    let file_path = path.clone();
                    let delay_ms = settings.delete_delay_ms.clamp(150, 3000);
                    let to_trash = settings.delete_to_trash;
                    let cur_map = active_map_key.lock_safe().clone();
                    let ticket = ocr.as_ref().map(|_| status.lock_safe().reserve_capture());
                    let app_task = app.clone();
                    let fname_task = fname.clone();
                    let storage_task = Arc::clone(&storage);
                    let status_task = Arc::clone(&status);
                    let amk_task = Arc::clone(&active_map_key);
                    tauri::async_runtime::spawn(async move {
                        let started = Instant::now();
                        if let (Some(_pending), Some(ticket)) = (ocr, ticket) {
                            match read_exfils(&file_path).await {
                                Ok(scan) => {
                                    if !scan.lines.is_empty() && *amk_task.lock_safe() == cur_map
                                        && storage_task.load_settings().auto_exfil_ocr_on_screenshot {
                                        let app = app_task.clone();
                                        let status = Arc::clone(&status_task);
                                        if let Err(error) = tokio::task::spawn_blocking(move || {
                                            publish_exfils(&app, &status, ticket, &amk_task, &cur_map, &scan);
                                        }).await {
                                            emit_log(&app_task, "warn", format!("Сбой сопоставления выходов. {error}"));
                                        }
                                    }
                                }
                                Err(err) => {
                                    emit_log(&app_task, "warn", format!("OCR O+O: {err}"));
                                }
                            }
                        }

                        if let Some(_pending) = clean {
                            let elapsed_ms = started.elapsed().as_millis() as u64;
                            if elapsed_ms < delay_ms {
                                tokio::time::sleep(Duration::from_millis(delay_ms - elapsed_ms))
                                    .await;
                            }
                            for attempt in 0..3 {
                                let latest = storage_task.load_settings();
                                if !cleanup_allowed(&status_task) || !can_clean(&latest, &file_path) { return; }
                                let to_trash = to_trash || latest.delete_to_trash;
                                let res = if to_trash {
                                    trash::delete(&file_path).map_err(|e| e.to_string())
                                } else {
                                    std::fs::remove_file(&file_path).map_err(|e| e.to_string())
                                };
                                match res {
                                    Ok(()) => {
                                        emit_log(
                                            &app_task,
                                            "info",
                                            format!("Скриншот обработан и удалён: {}", fname_task),
                                        );
                                        return;
                                    }
                                    Err(err) => {
                                        if attempt == 2 {
                                            emit_log(
                                                &app_task,
                                                "warn",
                                                format!(
                                                    "Не удалось удалить скриншот {}: {}",
                                                    fname_task, err
                                                ),
                                            );
                                        } else {
                                            tokio::time::sleep(Duration::from_millis(150)).await;
                                        }
                                    }
                                }
                            }
                        }
                    });
                }
            }
        },
        Config::default(),
    )?;

    watcher.watch(&folder, RecursiveMode::NonRecursive)?;
    Ok(watcher)
}

fn is_supported_log_file(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
        return false;
    };
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".log")
        && (lower.contains("application_")
            || lower.contains("backend_")
            || lower.contains("push-notifications_")
            || lower.contains("notifications_")
            || lower.contains("network-connection_"))
}

fn is_identity_log(path: &Path) -> bool {
    let name = path.file_name().unwrap_or_default().to_string_lossy().to_ascii_lowercase();
    name.contains("application_") || name.contains("backend_")
}

fn is_notification_log(path: &Path) -> bool {
    path.file_name().unwrap_or_default().to_string_lossy().to_ascii_lowercase().contains("notifications_")
}

#[derive(Default)]
struct LogChanges {
    rescan: bool,
    failed: bool,
    files: HashSet<PathBuf>,
}

impl LogChanges {
    fn record(&mut self, root: &Path, result: notify::Result<notify::Event>) {
        let Ok(event) = result else {
            self.failed = true;
            self.rescan = true;
            return;
        };
        if event.need_rescan() || event.paths.is_empty() {
            self.rescan = true;
        }
        if matches!(event.kind, EventKind::Access(_)) { return; }
        for path in event.paths {
            if path == root {
                self.failed |= matches!(event.kind, EventKind::Remove(_));
                self.rescan = true;
            } else if path.parent() == Some(root) {
                if !matches!(event.kind, EventKind::Modify(notify::event::ModifyKind::Data(_) | notify::event::ModifyKind::Metadata(_))) {
                    self.rescan = true;
                }
            } else if is_supported_log_file(&path) {
                // The next full pass covers all paths even if the callback queue overflowed.
                if self.files.len() < 256 {
                    self.files.insert(path);
                } else {
                    self.rescan = true;
                }
            }
        }
    }
}

const LOG_TICK: Duration = Duration::from_millis(250);

#[derive(Default)]
struct PendingLogs {
    changes: Mutex<LogChanges>,
    wake: tokio::sync::Notify,
}

impl PendingLogs {
    fn record(&self, root: &Path, result: notify::Result<notify::Event>) {
        let mut changes = self.changes.lock_safe();
        let was_empty = !changes.rescan && changes.files.is_empty();
        changes.record(root, result);
        if was_empty && (changes.rescan || !changes.files.is_empty()) {
            // notify_one stores a permit even between taking the batch and awaiting.
            self.wake.notify_one();
        }
    }
}

fn watch_logs(root: &Path, pending: Arc<PendingLogs>) -> notify::Result<RecommendedWatcher> {
    let dir = root.to_owned();
    let mut watcher = RecommendedWatcher::new(move |result| {
        pending.record(&dir, result);
    }, Config::default())?;
    watcher.watch(root, RecursiveMode::Recursive)?;
    Ok(watcher)
}

async fn run_logs_loop(
    app: AppHandle,
    storage: Arc<AppStorage>,
    status: Arc<Mutex<WatcherStatus>>,
    logs_dir: PathBuf,
    last_quest_sync: Arc<Mutex<Option<Instant>>>,
    last_raid_end: Arc<Mutex<Option<Instant>>>,
    active_map_key: Arc<Mutex<String>>,
) {
    let mut tracker = LogSessionTracker::new(Instant::now());
    let pending = Arc::new(PendingLogs::default());
    let mut watcher = None;
    let mut retry_at = Instant::now();
    let mut tail = LogTail::default();
    let raid_tracker = Arc::new(Mutex::new(RaidTracker::new()));

    loop {
        let now = Instant::now();
        let changes = std::mem::take(&mut *pending.changes.lock_safe());
        if changes.failed {
            watcher = None;
            retry_at = now + Duration::from_secs(30);
        }
        if watcher.is_none() && now >= retry_at {
            watcher = watch_logs(&logs_dir, Arc::clone(&pending)).ok();
            retry_at = now + Duration::from_secs(30);
        }
        let full = tracker.refresh(&logs_dir, now, watcher.is_some(), changes.rescan);
        let ctx = WatcherEventCtx {
            last_raid_end: Some(&last_raid_end),
            logs_dir: Some(&logs_dir),
            last_quest_sync: Some(&last_quest_sync),
            active_map_key: Some(&active_map_key),
            raid_tracker: Some(&raid_tracker),
        };
        tail.poll(tracker.session(), full, changes.files, |event| match event {
            TailEvent::Session(name, switched) => {
                // A session switch without RaidEnded means the previous attempt
                // ended outside the parsed log flow (crash, alt-f4, restart).
                let previous = raid_tracker.lock_safe()
                    .finish_incomplete(chrono::Local::now(), "Смена сессии логов");
                if let Some(record) = previous {
                    persist_raid_record(&app, &storage, &status, record);
                }
                if switched { storage.invalidate_scans(); }
                {
                    let mut st = status.lock_safe();
                    let was_active = std::mem::take(&mut st.raid_active);
                    st.active_session = name.clone();
                    st.reset_raid();
                    st.mixed_session = false;
                    st.profile_id = None;
                    st.game_mode = GameMode::Unknown;
                    drop(st);
                    if was_active { let _ = app.emit("ui:game-mode-changed", ()); }
                }
                let Some(name) = name else { return; };
                emit_log(&app, "info", format!("Активная сессия логов: {name}"));
                if switched {
                    trigger_throttled_session_quest_sync(
                        app.clone(), Arc::clone(&storage), Arc::clone(&status), logs_dir.clone(),
                        Arc::clone(&last_quest_sync), "session-attach", 0,
                    );
                }
            }
            TailEvent::Snapshot(pid, gm, mixed) => {
                if apply_raid_snapshot(&storage, &status, &raid_tracker, pid, gm, mixed) {
                    let _ = app.emit("ui:game-mode-changed", ());
                }
            }
            TailEvent::DrainIncomplete => warn_progress(&app,
                "Не удалось дочитать логи предыдущей сессии. Часть квестов могла быть пропущена. Повторите сверку, когда логи станут доступны.".into()),
            TailEvent::Parsed(ev) => handle_parsed_log_event(&app, &storage, &status, ev, &ctx),
        });

        let scan = if watcher.is_some() { tracker.next_scan() } else { tracker.next_scan().min(retry_at) };
        let deadline = tail.wait_until(now, scan, status.lock_safe().raid_active);
        // Never poll faster on bursts, or spend a drain retry early. Old folders
        // alone are idle: sleep until the control scan or the first useful change.
        let next_tick = now + LOG_TICK;
        if deadline <= next_tick {
            tokio::time::sleep_until(deadline.into()).await;
        } else if tokio::time::timeout_at(deadline.into(), pending.wake.notified()).await.is_ok()
            && Instant::now() < next_tick
        {
            tokio::time::sleep_until(next_tick.into()).await;
        }
    }
}

#[derive(Debug)]
enum TailEvent {
    Session(Option<String>, bool),
    DrainIncomplete,
    Snapshot(Option<String>, GameMode, bool),
    Parsed(LogParsedEvent),
}

#[derive(Default)]
struct LogTail {
    session: Option<PathBuf>,
    previous: std::collections::VecDeque<PathBuf>,
    reattaching: bool,
    streams: HashMap<PathBuf, LogStream>,
    attaching: HashSet<PathBuf>,
    refresh_identity: bool,
    pending_notifications: bool,
    drain_retries: u8,
    started: bool,
    retry: bool,
}

#[derive(Default)]
struct LogStream {
    cursor: LogFileCursor,
    parser: EftLogStreamParser,
    profile: Option<String>,
    mode: GameMode,
    mixed: bool,
}

impl LogTail {
    fn has_pending(&self) -> bool {
        self.retry || self.pending_notifications
    }

    fn wait_until(&self, now: Instant, next_scan: Instant, raid_active: bool) -> Instant {
        if self.has_pending() || raid_active { now + LOG_TICK } else { next_scan }
    }

    fn poll(&mut self, newest: Option<&Path>, full: bool, files: HashSet<PathBuf>, mut emit: impl FnMut(TailEvent)) {
        if !full && !self.retry && files.is_empty() { return; }
        let switching = self.session.as_deref() != newest;
        if switching {
            // Drain with A's cursors and owner, before invalidating scans and publishing B.
            if let Some(old) = self.session.clone() {
                // Map/side events from the outgoing session are not replayed, but an
                // unread RaidEnded is its real outcome and must reach the tracker
                // before Session finishes an otherwise active raid as incomplete.
                let mut forward = |event| match event {
                    TailEvent::Parsed(LogParsedEvent::MapChanged { .. }
                        | LogParsedEvent::RaidSideChanged { .. }) => {}
                    _ => emit(event),
                };
                // Read available batches before switching, checking ownership each
                // time. Only an actual stall or concurrent writer costs a retry.
                let mut previous = u64::MAX;
                let drain = loop {
                    match self.read_session(&old, None, &mut forward) {
                        Ok(0) => break Ok(()),
                        Ok(left) if left < previous => previous = left,
                        Ok(_) => break Err(std::io::ErrorKind::WouldBlock.into()),
                        Err(err) => break Err(err),
                    }
                };
                if drain.is_err() || self.pending_notifications {
                    // Eight 250 ms ticks cover short sharing violations and split
                    // writes. An abandoned session must not starve the new one.
                    const MAX_DRAIN_RETRIES: u8 = 8;
                    if self.drain_retries < MAX_DRAIN_RETRIES && !matches!(old.try_exists(), Ok(false)) {
                        self.drain_retries += 1;
                        self.retry = true;
                        return;
                    }
                    if !self.streams.is_empty() || !self.attaching.is_empty() || self.pending_notifications
                        || !matches!(old.try_exists(), Ok(false)) {
                        emit(TailEvent::DrainIncomplete);
                    }
                }
                if self.previous.len() == 32 { self.previous.pop_front(); }
                self.previous.push_back(old);
            }
            self.reattaching = newest.is_some_and(|dir| self.previous.iter().any(|p| p == dir));
            self.previous.retain(|p| Some(p.as_path()) != newest);
            self.session = newest.map(Path::to_owned);
            self.streams.clear();
            self.attaching.clear();
            self.refresh_identity = false;
            self.pending_notifications = false;
            let name = newest.and_then(Path::file_name).map(|s| s.to_string_lossy().into_owned());
            emit(TailEvent::Session(name, self.started));
        }
        self.drain_retries = 0;
        let Some(newest) = newest else {
            self.started = true;
            self.retry = false;
            return;
        };
        let changed = (!full && !self.retry && !switching && !self.pending_notifications).then_some(&files);
        if changed.is_some() && !files.iter().any(|p| p.parent() == Some(newest)) { return; }
        self.retry = !matches!(self.read_session(newest, changed, &mut emit), Ok(0));
    }

    /// Return the known unread bytes beyond this batch. Later writes require
    /// another poll, even if Windows does not send a corresponding event.
    fn read_session(&mut self, dir: &Path, changed: Option<&HashSet<PathBuf>>,
        emit: &mut impl FnMut(TailEvent)) -> std::io::Result<u64> {
        // notify can deliver a quest before the creation event for its identity file.
        // Enumerate just this session. A partial directory listing is never authoritative.
        let mut paths = HashSet::new();
        for entry in std::fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if is_supported_log_file(&path) && entry.file_type()?.is_file() {
                paths.insert(path);
            }
        }
        if !self.started || self.reattaching {
            self.attaching.clone_from(&paths);
            self.started = true;
            self.reattaching = false;
        }
        self.attaching.retain(|path| paths.contains(path));
        // Snapshot notifications first. Re-enumerate identity paths afterwards
        // in case the game created a new backend file during the first listing.
        let mut boundaries = HashMap::new();
        let mut budget = 1024 * 1024;
        let mut notifications: Vec<_> = paths.iter().filter(|p| is_notification_log(p)
            && !self.attaching.contains(*p) && changed.is_none_or(|set| set.contains(*p))).collect();
        notifications.sort_unstable();
        for path in notifications {
            let cursor = &self.streams.entry(path.clone()).or_default().cursor;
            boundaries.insert(path.clone(), LogReadBoundary::capture(path, cursor, &mut budget)?);
        }
        if !boundaries.is_empty() {
            paths.retain(|p| !is_identity_log(p));
            for entry in std::fs::read_dir(dir)? {
                let entry = entry?;
                let path = entry.path();
                if is_supported_log_file(&path) && is_identity_log(&path) && entry.file_type()?.is_file() {
                    paths.insert(path);
                }
            }
        }
        let mut log_files: Vec<_> = paths.iter().filter(|p| is_identity_log(p)
            || changed.is_none_or(|set| set.contains(*p))).cloned().collect();
        log_files.sort_by_cached_key(|path| {
            let name = path.file_name().unwrap_or_default().to_string_lossy().to_ascii_lowercase();
            (!is_identity_log(path), name.contains("notifications_"), name)
        });

        self.streams.retain(|path, _| {
            let keep = paths.contains(path);
            self.refresh_identity |= !keep && is_identity_log(path);
            keep
        });
        let split = log_files.partition_point(|p| is_identity_log(p));
        let (identity, other) = log_files.split_at(split);
        let mut error = None;
        for path in identity {
            if let Err(err) = self.read_file(path, true, None, emit) { error = Some(err); }
        }
        // Establish the startup baseline even if an unrelated file is locked. This
        // never visits live notifications and a failed attachment stays pending.
        for path in other {
            if self.attaching.contains(path) {
                if let Err(err) = self.read_file(path, false, None, emit) { error = Some(err); }
            }
        }
        if let Some(err) = error { return Err(err); }
        // Rebuild missing fields only from files still present after rotation. Never
        // clear the session-wide mixed flag just because an older file disappeared.
        if self.refresh_identity {
            let mut profile = None;
            let mut mode = GameMode::Unknown;
            let mut mixed = false;
            for path in identity {
                let stream = &self.streams[path];
                if let Some(id) = &stream.profile {
                    mixed |= profile.as_ref().is_some_and(|prev| prev != id);
                    profile = Some(id.clone());
                }
                if stream.mode != GameMode::Unknown {
                    mixed |= mode != GameMode::Unknown && mode != stream.mode;
                    mode = stream.mode;
                }
                mixed |= stream.mixed;
            }
            emit(TailEvent::Snapshot(profile, mode, mixed));
            self.refresh_identity = false;
        }
        // A write can stop halfway through a new profile ID. Keep the notification
        // cursors in place until a later write completes the identity record.
        let unfinished = identity.iter().any(|path| self.streams[path].cursor.has_pending_identity());
        self.pending_notifications = false;
        let mut remaining = 0u64;
        for path in other {
            if unfinished && is_notification_log(path) {
                let stream = self.streams.entry(path.clone()).or_default();
                self.pending_notifications |= stream.parser.has_pending_quest() || stream.cursor.has_unread(path)?;
                continue;
            }
            let boundary = boundaries.remove(path);
            // Existing notifications were positioned at EOF during attachment.
            if is_notification_log(path) && boundary.is_none() { continue; }
            let left = boundary.as_ref().map_or(0, LogReadBoundary::remaining);
            if let Err(err) = self.read_file(path, false, boundary, emit) {
                error = Some(err);
            } else if is_notification_log(path) {
                let stream = &self.streams[path];
                self.pending_notifications |= stream.parser.has_pending_quest();
                if left > 0 {
                    remaining = remaining.saturating_add(left);
                } else if stream.cursor.has_unread(path)? {
                    // Growth after the cutoff needs another owner check even if
                    // the corresponding filesystem notification was lost.
                    error = Some(std::io::ErrorKind::WouldBlock.into());
                }
            }
        }
        error.map_or(Ok(remaining), Err)
    }

    fn read_file(&mut self, path: &Path, identity: bool, boundary: Option<LogReadBoundary>,
        emit: &mut impl FnMut(TailEvent)) -> std::io::Result<()> {
        if self.attaching.contains(path) {
            let mut stream = LogStream::default();
            if identity {
                let (cursor, (profile, mode, mixed)) = read_initial_profile(path)?;
                stream.cursor = cursor;
                stream.profile = profile;
                stream.mode = mode;
                stream.mixed = mixed;
                self.refresh_identity = true;
            } else {
                stream.cursor = LogFileCursor::at_end(path)?;
            }
            self.streams.insert(path.to_owned(), stream);
            self.attaching.remove(path);
            return Ok(());
        }

        let stream = self.streams.entry(path.to_owned()).or_default();
        stream.cursor.visit_through(path, boundary, |record| {
            if identity && matches!(record, LogRecord::Reset) {
                stream.profile = None;
                stream.mode = GameMode::Unknown;
                stream.mixed = false;
                self.refresh_identity = true;
            }
            for event in stream.parser.push_record(record) {
                match &event {
                    LogParsedEvent::ProfileChanged { profile_id } if identity => {
                        stream.profile = Some(profile_id.clone());
                    }
                    LogParsedEvent::GameModeChanged { game_mode } if identity => stream.mode = *game_mode,
                    _ => {}
                }
                emit(TailEvent::Parsed(event));
            }
        })
    }
}

pub fn handle_parsed_log_event(
    app: &AppHandle,
    storage: &Arc<AppStorage>,
    status: &Arc<Mutex<WatcherStatus>>,
    ev: LogParsedEvent,
    ctx: &WatcherEventCtx<'_>,
) {
    if matches!(&ev, LogParsedEvent::MapChanged { .. } | LogParsedEvent::RaidEnded { .. }
        | LogParsedEvent::ProfileChanged { .. } | LogParsedEvent::GameModeChanged { .. })
    {
        let (changed, record) = track_raid_boundary(
            status, ctx.raid_tracker.map(Arc::as_ref), &ev, chrono::Local::now(),
        );
        if let Some(record) = record {
            persist_raid_record(app, storage, status, record);
        }
        if changed { let _ = app.emit("ui:game-mode-changed", ()); }
    }
    match ev {
        LogParsedEvent::ProfileChanged { profile_id } => {
            let mut st = status.lock_safe();
            if st.profile_id.as_ref() != Some(&profile_id) { storage.invalidate_scans(); }
            st.observe_profile(profile_id);
        }
        LogParsedEvent::GameModeChanged { game_mode } => {
            {
                let mut st = status.lock_safe();
                if st.game_mode != GameMode::Unknown && st.game_mode != game_mode {
                    storage.invalidate_scans();
                }
                st.observe_mode(game_mode);
            }
            emit_log(&app, "info", format!("Обнаружен режим EFT: {:?}", game_mode));
        }
        LogParsedEvent::RaidSideChanged { side, source } => {
            if let Some(tracker) = ctx.raid_tracker {
                tracker.lock_safe().set_side(side);
            }
            status.lock_safe().observe_log_side(side);
            let _ = app.emit(
                "eft:raid-side-changed",
                RaidSidePayload {
                    side,
                    source: source.clone(),
                },
            );
            let label = match side {
                RaidSide::Pmc => "ЧВК",
                RaidSide::Scav => "Дикий",
                RaidSide::Unknown => "Неизвестно",
            };
            emit_log(&app, "info", format!("Сторона рейда: {} ({})", label, source));
        }
        LogParsedEvent::MapChanged {
            raw_map,
            normalized_map,
            source,
        } => {
            let gm = status.lock_safe().game_mode;
            if gm != GameMode::Unknown && gm != GameMode::Pve {
                emit_log(
                    app,
                    "warn",
                    format!(
                        "Событие карты '{}' пропущено (текущий режим {:?}, ожидается PvE)",
                        normalized_map, gm
                    ),
                );
                return;
            }
            if let Some(amk) = ctx.active_map_key {
                let mut g = amk.lock_safe();
                *g = normalized_map.clone();
                status.lock_safe().capture_epoch += 1;
            }
            let payload = MapChangedPayload {
                raw_map,
                normalized_map: normalized_map.clone(),
                source: source.clone(),
            };
            let _ = app.emit("eft:map-changed", payload);
            emit_log(
                app,
                "info",
                format!("Локация: {} ({})", normalized_map, source),
            );

            let settings = storage.load_settings();
            if settings.auto_open_on_raid_start {
                crate::show_main_window_no_focus(app);
            }
            if settings.auto_sync_quests_from_logs {
                if let (Some(ld), Some(lqs)) = (ctx.logs_dir, ctx.last_quest_sync) {
                    trigger_throttled_session_quest_sync(
                        app.clone(),
                        Arc::clone(storage),
                        Arc::clone(status),
                        ld.to_path_buf(),
                        Arc::clone(lqs),
                        "raid-start",
                        15,
                    );
                }
            }
        }
        LogParsedEvent::RaidEnded { reason } => {
            let gm = status.lock_safe().game_mode;
            if gm != GameMode::Unknown && gm != GameMode::Pve {
                return;
            }
            if let Some(lre) = ctx.last_raid_end {
                let mut guard = lre.lock_safe();
                let now = Instant::now();
                if let Some(prev) = *guard {
                    if now.duration_since(prev) < Duration::from_secs(3) {
                        return;
                    }
                }
                *guard = Some(now);
            }
            status.lock_safe().reset_raid();

            let _ = app.emit(
                "eft:raid-ended",
                RaidEndedPayload {
                    reason: reason.clone(),
                },
            );
            emit_log(app, "info", format!("Рейд завершён ({})", reason));

            let settings = storage.load_settings();
            if settings.auto_hide_on_raid_end {
                crate::hide_main_window_on_raid_end(app);
            }
            if settings.auto_sync_quests_from_logs {
                if let (Some(ld), Some(lqs)) = (ctx.logs_dir, ctx.last_quest_sync) {
                    trigger_throttled_session_quest_sync(
                        app.clone(),
                        Arc::clone(storage),
                        Arc::clone(status),
                        ld.to_path_buf(),
                        Arc::clone(lqs),
                        "raid-end",
                        10,
                    );
                }
            }
        }
        LogParsedEvent::QuestUpdated {
            quest_id,
            status: qstatus,
            raw_status,
            day,
        } => {
            if matches!(qstatus, QuestEventStatus::Other(_)) { return; }
            let st = status.lock_safe();
            let auto_sync = st.logs_watching && storage.load_settings().auto_sync_quests_from_logs;
            let profile_id = match quest_event_gate(&st, auto_sync) {
                QuestEventGate::Ignore => return,
                QuestEventGate::Warn(text) => {
                    drop(st);
                    warn_progress(app, text.into());
                    return;
                }
                QuestEventGate::Apply(profile_id) => profile_id,
            };
            let result = apply_quest_event_to_progress(storage, profile_id.as_deref(), day, &quest_id, &qstatus);
            drop(st);
            let changed = match result {
                Ok(changed) => changed,
                Err(err) => {
                    warn_progress(app, format!("Событие квеста из лога. {err}"));
                    return;
                }
            };
            // Duplicate log events do not change progress but still belong to
            // the raid; the tracker de-duplicates quest IDs itself.
            if let Some(tracker) = ctx.raid_tracker {
                tracker.lock_safe().note_quest(&quest_id, &qstatus);
            }
            let Some(progress) = changed else { return; };
            emit_log(app, "info", format!("Квест {} -> статус {}", quest_id, raw_status));
            let _ = app.emit(
                "eft:quest-event",
                QuestEventPayload { quest_id, status: qstatus, raw_status, progress },
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    const QUEST: &str = "111111111111111111111111";
    const PROFILE: &str = "aaaaaaaaaaaaaaaaaaaaaaaa";
    const OTHER: &str = "bbbbbbbbbbbbbbbbbbbbbbbb";

    fn tail_fixture() -> (TempDir, PathBuf, PathBuf, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        session(root.path(), PROFILE);
        let dir = root.path().join(format!("log_2026.12.01_{PROFILE}"));
        let id = dir.join("backend_test.log");
        let notifications = dir.join("push-notifications_test.log");
        (root, dir, id, notifications)
    }

    fn append(path: &Path, data: &[u8]) {
        use std::io::Write;
        fs::OpenOptions::new().append(true).open(path).unwrap().write_all(data).unwrap();
    }

    fn poll(tail: &mut LogTail, dir: &Path, changed: Option<&Path>) -> Vec<TailEvent> {
        let mut events = Vec::new();
        tail.poll(Some(dir), changed.is_none(), changed.into_iter().map(Path::to_owned).collect(),
            |ev| events.push(ev));
        events
    }

    fn quest(ev: &TailEvent) -> bool {
        matches!(ev, TailEvent::Parsed(LogParsedEvent::QuestUpdated { quest_id, .. }) if quest_id == QUEST)
    }

    #[test]
    fn notification_first_discovers_new_identity_before_quest() {
        let (_root, dir, _, file) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        fs::write(dir.join("application_001.log"), format!("CompleteSelectedProfile ProfileId: {OTHER}\n")).unwrap();
        append(&file, &fs::read(&file).unwrap());
        let events = poll(&mut tail, &dir, Some(&file));
        let before = &events[..events.iter().position(quest).unwrap()];
        assert!(before.iter().any(|ev| matches!(ev,
            TailEvent::Parsed(LogParsedEvent::ProfileChanged { profile_id }) if profile_id == OTHER
        )), "{events:?}");
    }

    #[test]
    fn incomplete_identity_defers_quest_until_the_record_is_complete() {
        for new_file in [false, true] {
            let (_root, dir, backend, file) = tail_fixture();
            let mut tail = LogTail::default();
            poll(&mut tail, &dir, None);
            let identity = if new_file {
                let path = dir.join("application_001.log");
                fs::write(&path, []).unwrap();
                path
            } else {
                backend
            };
            append(&identity, format!("CompleteSelectedProfile ProfileId: {}", &OTHER[..12]).as_bytes());
            append(&file, &fs::read(&file).unwrap());
            let early = poll(&mut tail, &dir, Some(&file));
            assert!(!early.iter().any(quest), "{early:?}");
            append(&identity, format!("{}\n", &OTHER[12..]).as_bytes());
            let events = poll(&mut tail, &dir, Some(&identity));
            let before = &events[..events.iter().position(quest).unwrap()];
            assert!(before.iter().any(|event| matches!(event,
                TailEvent::Parsed(LogParsedEvent::ProfileChanged { profile_id }) if profile_id == OTHER
            )), "{events:?}");
            assert!(poll(&mut tail, &dir, None).is_empty());
        }
    }

    #[test]
    fn quest_appended_after_identity_read_waits_for_next_owner_check() {
        for switching in [false, true] {
            let (root, dir, id, file) = tail_fixture();
            let next = root.path().join("log_next");
            fs::create_dir(&next).unwrap();
            let target = if switching { &next } else { &dir };
            let mut tail = LogTail::default();
            poll(&mut tail, &dir, None);
            append(&id, b"application|Session mode: Pve\n");
            let mut early = Vec::new();
            tail.poll(Some(target), true, HashSet::new(), |event| {
                // The cursor already fixed the end of the identity read.
                if matches!(event, TailEvent::Parsed(LogParsedEvent::GameModeChanged { .. })) {
                    append(&id, format!("CompleteSelectedProfile ProfileId: {OTHER}\n").as_bytes());
                    append(&file, &fs::read(&file).unwrap());
                }
                early.push(event);
            });
            assert_eq!(early.len(), 1, "{early:?}");
            // Growth was visible during the previous tick, even if notify loses the event.
            let mut events = Vec::new();
            tail.poll(Some(target), false, HashSet::new(), |ev| events.push(ev));
            assert!(events.len() >= 2, "{events:?}");
            assert!(matches!(&events[0], TailEvent::Parsed(LogParsedEvent::ProfileChanged { profile_id })
                if profile_id == OTHER), "{events:?}");
            assert!(quest(&events[1]), "{events:?}");
            assert_eq!(tail.session.as_ref(), Some(target));
            assert!(poll(&mut tail, target, None).is_empty());
        }
    }

    #[test]
    fn same_length_notification_rewrite_after_owner_check_requires_a_retry() {
        let (_root, dir, id, file) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        append(&id, b"application|Session mode: Pve\n");
        let mut early = Vec::new();
        tail.poll(Some(&dir), true, HashSet::new(), |event| {
            if matches!(event, TailEvent::Parsed(LogParsedEvent::GameModeChanged { .. })) {
                append(&id, format!("CompleteSelectedProfile ProfileId: {OTHER}\n").as_bytes());
                let rewritten = fs::read_to_string(&file).unwrap().replace("\"type\":12", "\"type\":10");
                fs::write(&file, rewritten).unwrap();
            }
            early.push(event);
        });
        assert!(!early.iter().any(quest), "{early:?}");
        let mut events = Vec::new();
        tail.poll(Some(&dir), false, HashSet::new(), |ev| events.push(ev));
        assert!(matches!(events.as_slice(), [TailEvent::Parsed(LogParsedEvent::ProfileChanged { profile_id }), q]
            if profile_id == OTHER && quest(q)), "{events:?}");
    }

    #[test]
    fn rewritten_middle_of_unread_notifications_waits_for_the_new_owner() {
        use std::io::{Seek, SeekFrom, Write};
        let (_root, dir, id, file) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        let record = fs::read_to_string(&file).unwrap();
        let unread = format!("{}\n{record}{}\n", "x".repeat(256), "y".repeat(256));
        let offset = (record.len() + unread.find(QUEST).unwrap()) as u64;
        append(&file, unread.as_bytes());
        append(&id, b"application|Session mode: Pve\n");
        let replacement = "222222222222222222222222";
        let mut early = Vec::new();
        tail.poll(Some(&dir), true, HashSet::new(), |event| {
            if matches!(event, TailEvent::Parsed(LogParsedEvent::GameModeChanged { .. })) {
                append(&id, format!("CompleteSelectedProfile ProfileId: {OTHER}\n").as_bytes());
                let mut writer = fs::OpenOptions::new().write(true).open(&file).unwrap();
                writer.seek(SeekFrom::Start(offset)).unwrap();
                writer.write_all(replacement.as_bytes()).unwrap();
            }
            early.push(event);
        });
        assert!(matches!(early.as_slice(), [TailEvent::Parsed(LogParsedEvent::GameModeChanged { .. })]),
            "{early:?}");
        let mut events = Vec::new();
        tail.poll(Some(&dir), false, HashSet::new(), |ev| events.push(ev));
        assert!(matches!(events.as_slice(), [TailEvent::Parsed(LogParsedEvent::ProfileChanged { profile_id }),
            TailEvent::Parsed(LogParsedEvent::QuestUpdated { quest_id, .. })]
            if profile_id == OTHER && quest_id == replacement), "{events:?}");
        assert!(poll(&mut tail, &dir, None).is_empty());
    }

    #[test]
    fn large_notification_batch_rechecks_owner_without_another_file_event() {
        let (_root, dir, id, file) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        let record = fs::read(&file).unwrap();
        // The header and the payload straddle the 1 MiB snapshot limit.
        let header = record.iter().position(|&b| b == b'\n').unwrap() + 1;
        append(&file, &vec![b'x'; 1024 * 1024 - header - 1]);
        append(&file, b"\n");
        append(&file, &record);
        let early = poll(&mut tail, &dir, Some(&file));
        assert!(early.is_empty(), "{early:?}");
        append(&id, format!("CompleteSelectedProfile ProfileId: {OTHER}\n").as_bytes());
        let mut events = Vec::new();
        tail.poll(Some(&dir), false, HashSet::new(), |ev| events.push(ev));
        assert!(matches!(events.as_slice(), [TailEvent::Parsed(LogParsedEvent::ProfileChanged { profile_id }), q]
            if profile_id == OTHER && quest(q)), "{events:?}");
        assert!(poll(&mut tail, &dir, None).is_empty());
    }

    #[test]
    fn large_drain_does_not_spend_retries_on_available_notifications() {
        let (root, dir, _, file) = tail_fixture();
        let next = root.path().join("log_next");
        fs::create_dir(&next).unwrap();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        let record = fs::read(&file).unwrap();
        let block = vec![b'x'; 1024 * 1024];
        for _ in 0..10 { append(&file, &block); }
        append(&file, b"\n");
        append(&file, &record);
        let events = poll(&mut tail, &next, None);
        assert!(matches!(events.as_slice(), [q, TailEvent::Session(Some(_), true)] if quest(q)),
            "{events:?}");
    }

    #[test]
    fn switch_waits_for_split_quest_payload_or_warns_once() {
        for finished in [false, true] {
            let (root, dir, _, file) = tail_fixture();
            let mut tail = LogTail::default();
            poll(&mut tail, &dir, None);
            let record = fs::read(&file).unwrap();
            let split = record.len() - 12;
            append(&file, &record[..split]);
            let next = root.path().join("log_next");
            fs::create_dir(&next).unwrap();
            assert!(poll(&mut tail, &next, None).is_empty());
            if finished { append(&file, &record[split..]); }
            let mut events = Vec::new();
            for _ in 0..12 {
                tail.poll(Some(&next), false, HashSet::new(), |ev| events.push(ev));
            }
            assert_eq!(events.len(), 2, "{events:?}");
            if finished { assert!(quest(&events[0])); }
            else { assert!(matches!(events[0], TailEvent::DrainIncomplete)); }
            assert!(matches!(events[1], TailEvent::Session(Some(_), true)));
        }
    }

    #[test]
    fn falling_back_to_previous_folder_restores_owner_without_replaying_raid() {
        let (root, dir, id, _) = tail_fixture();
        append(&id, b"application|scene preset path:maps/bigmap.bundle loaded\napplication|GameEnded\n");
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        let next = root.path().join("log_next");
        fs::create_dir(&next).unwrap();
        poll(&mut tail, &next, None);
        fs::remove_dir(&next).unwrap();
        let events = poll(&mut tail, &dir, None);
        assert!(matches!(events.as_slice(), [TailEvent::Session(Some(_), true),
            TailEvent::Snapshot(Some(owner), GameMode::Pve, false)] if owner == PROFILE), "{events:?}");
        append(&id, b"application|GameEnded\n");
        assert!(matches!(poll(&mut tail, &dir, Some(&id)).as_slice(),
            [TailEvent::Parsed(LogParsedEvent::RaidEnded { .. })]));
    }

    #[test]
    fn live_quest_waits_at_every_identity_marker_split() {
        for (line, expected) in [
            (format!("application|CompleteSelectedProfile ProfileId: {OTHER}\n"),
                LogParsedEvent::ProfileChanged { profile_id: OTHER.into() }),
            ("application|Session mode: regular\n".into(),
                LogParsedEvent::GameModeChanged { game_mode: GameMode::Pvp }),
        ] {
            let (_root, dir, id, file) = tail_fixture();
            let mut tail = LogTail::default();
            poll(&mut tail, &dir, None);
            append(&file, &fs::read(&file).unwrap());
            append(&id, b"2026-12-01 10:00:30.000|Info|");
            for split in 1..line.len() {
                append(&id, &line.as_bytes()[split - 1..split]);
                let early = poll(&mut tail, &dir, Some(&file));
                assert!(!early.iter().any(quest), "{}: {early:?}", &line[..split]);
            }
            append(&id, b"\n");
            let events = poll(&mut tail, &dir, Some(&id));
            assert!(matches!(events.as_slice(), [TailEvent::Parsed(change), q]
                if *change == expected && quest(q)), "{events:?}");
            assert!(poll(&mut tail, &dir, None).is_empty());
        }
    }

    #[test]
    fn switch_with_unfinished_identity_and_no_unread_notifications_is_immediate() {
        let (root, dir, id, _) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        append(&id, b"CompleteSelectedProfile ProfileId: abc");
        let next = root.path().join("log_next");
        fs::create_dir(&next).unwrap();
        let events = poll(&mut tail, &next, None);
        assert!(matches!(events.as_slice(), [TailEvent::Session(Some(name), true)]
            if name == "log_next"), "{events:?}");
    }

    #[test]
    fn switch_detects_same_length_rotation_and_drains_after_a_short_delay() {
        let (root, dir, id, file) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        append(&id, b"application|Session mode: Pv");
        let old = dir.join("old.bak");
        fs::rename(&file, &old).unwrap();
        fs::copy(&old, &file).unwrap();
        let next = root.path().join("log_next");
        fs::create_dir(&next).unwrap();
        assert!(poll(&mut tail, &next, None).is_empty());
        append(&id, b"e\n");
        let mut events = Vec::new();
        tail.poll(Some(&next), false, HashSet::new(), |ev| events.push(ev));
        assert!(matches!(events.as_slice(), [TailEvent::Parsed(LogParsedEvent::GameModeChanged { .. }),
            q, TailEvent::Session(Some(_), true)] if quest(q)), "{events:?}");
    }

    #[test]
    fn switch_retries_unread_quests_but_abandons_an_unfinished_identity() {
        let (root, dir, id, file) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        append(&id, b"CompleteSelectedProfile ProfileId: abc");
        append(&file, &fs::read(&file).unwrap());
        let next = root.path().join("log_next");
        fs::create_dir(&next).unwrap();
        assert!(poll(&mut tail, &next, None).is_empty());
        assert_eq!(tail.session.as_deref(), Some(dir.as_path()));
        let mut events = Vec::new();
        for _ in 0..12 {
            tail.poll(Some(&next), false, HashSet::new(), |ev| events.push(ev));
        }
        assert_eq!(tail.session.as_deref(), Some(next.as_path()));
        assert!(matches!(events.as_slice(), [TailEvent::DrainIncomplete,
            TailEvent::Session(Some(name), true)] if name == "log_next"), "{events:?}");
        append(&file, &fs::read(&file).unwrap());
        assert!(poll(&mut tail, &next, Some(&file)).is_empty());
    }

    #[test]
    fn unrelated_unfinished_line_does_not_hide_the_last_quest_on_switch() {
        let (root, dir, id, file) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        append(&id, b"2026-12-01 10:15:00.000|Info|application|GameEnded");
        append(&file, &fs::read(&file).unwrap());
        let next = root.path().join("log_next");
        fs::create_dir(&next).unwrap();
        let events = poll(&mut tail, &next, None);
        assert_eq!(events.iter().filter(|ev| quest(ev)).count(), 1, "{events:?}");
        assert_eq!(tail.session.as_deref(), Some(next.as_path()));
    }

    #[test]
    fn switching_drains_only_unread_records_before_attaching_next_session() {
        let (root, dir, id, file) = tail_fixture();
        append(&id, b"application|GameEnded\n");
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        append(&file, &fs::read(&file).unwrap());
        let next = root.path().join("log_next");
        fs::create_dir(&next).unwrap();
        fs::write(next.join("application_001.log"), format!("CompleteSelectedProfile ProfileId: {OTHER}\n")).unwrap();
        let events = poll(&mut tail, &next, None);
        assert_eq!(events.iter().filter(|ev| quest(ev)).count(), 1, "{events:?}");
        assert!(quest(&events[0]));
        assert!(matches!(&events[1], TailEvent::Session(Some(name), true) if name == "log_next"));
        assert!(matches!(&events[2], TailEvent::Parsed(LogParsedEvent::ProfileChanged { profile_id }) if profile_id == OTHER));
        assert!(poll(&mut tail, &next, None).is_empty());
    }

    #[test]
    fn switching_drains_unread_raid_end_before_ending_the_session() {
        let (root, dir, id, _) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        append(&id, b"2026-12-01 10:00:05.000|Info|application|scene preset path:maps/bigmap.bundle loaded\n");
        append(&id, b"2026-12-01 10:30:00.000|Info|backend|---> Request HTTPS, id [9]: URL: https://gw-pve-01.escapefromtarkov.com/client/match/local/end\n");
        let next = root.path().join("log_next");
        fs::create_dir(&next).unwrap();
        let events = poll(&mut tail, &next, None);
        let end = events.iter().position(|ev| matches!(ev,
            TailEvent::Parsed(LogParsedEvent::RaidEnded { reason }) if reason == "LocalRaidEnd"))
            .unwrap_or_else(|| panic!("raid end was dropped from drain: {events:?}"));
        let session = events.iter().position(|ev| matches!(ev,
            TailEvent::Session(Some(name), true) if name == "log_next"))
            .unwrap_or_else(|| panic!("session switch missing: {events:?}"));
        assert!(end < session, "raid end must reach tracker before session end: {events:?}");
        assert!(!events.iter().any(|ev| matches!(ev, TailEvent::Parsed(LogParsedEvent::MapChanged { .. }))));
    }

    #[test]
    fn game_mode_unconfirmed_map_stops_when_snapshot_identifies_pvp() {
        let mut status = WatcherManager::default().status();
        status.observe_raid(&LogParsedEvent::MapChanged {
            normalized_map: "customs".into(), raw_map: "bigmap".into(), source: "test".into(),
        });
        assert!(status.raid_active);
        status.observe_mode(GameMode::Pvp);
        assert!(!status.raid_active);
    }

    #[test]
    fn poisoned_manager_recovers_for_updates_and_shutdown_but_cleanup_stays_closed() {
        let mut manager = WatcherManager::default();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _map = manager.active_map_key.lock().expect("fresh map");
            let mut status = manager.status.lock().expect("fresh status");
            status.screens_watching = true;
            status.raid_active = true;
            panic!("synthetic poisoned watcher");
        }));
        assert!(result.is_err());
        manager.set_active_map("woods");
        let recovered = manager.status();
        assert_eq!(recovered.capture_epoch, 1);
        assert!(recovered.raid_active);
        assert!(!cleanup_allowed(&manager.status));
        manager.stop();
        assert!(!manager.raid_active());
        assert!(!manager.status().screens_watching);
    }

    #[test]
    fn recovered_status_still_persists_raid_targets_and_quest_events() {
        let status = WatcherManager::default().status;
        let poisoned = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut st = status.lock().expect("fresh status");
            st.logs_watching = true;
            st.game_mode = GameMode::Pve;
            st.profile_id = Some(PROFILE.into());
            panic!("synthetic poisoned status");
        }));
        assert!(poisoned.is_err());
        let snapshot = raid_target_snapshot(&status);
        assert_eq!(snapshot.profile_id.as_deref(), Some(PROFILE));
        assert_eq!(snapshot.game_mode, GameMode::Pve);
        assert!(matches!(
            quest_event_gate(&snapshot, true),
            QuestEventGate::Apply(Some(id)) if id == PROFILE
        ));
        assert!(matches!(quest_event_gate(&snapshot, false), QuestEventGate::Ignore));
        let mut mixed = snapshot;
        mixed.mixed_session = true;
        assert!(matches!(quest_event_gate(&mixed, true), QuestEventGate::Warn(_)));
        let mut unknown = WatcherManager::default().status();
        unknown.logs_watching = true;
        assert!(matches!(quest_event_gate(&unknown, true), QuestEventGate::Warn(_)));
    }

    #[test]
    fn log_wait_uses_scan_deadline_for_idle_folders_and_fast_ticks_for_live_work() {
        let now = Instant::now();
        let scan = now + Duration::from_secs(30);
        let mut tail = LogTail { session: Some("log_old".into()), ..Default::default() };
        assert!(!tail.has_pending());
        assert_eq!(tail.wait_until(now, scan, false), scan);
        assert_eq!(tail.wait_until(now, now + Duration::from_secs(2), false), now + Duration::from_secs(2));
        let fast = now + Duration::from_millis(250);
        assert_eq!(tail.wait_until(now, scan, true), fast);
        tail.retry = true;
        assert_eq!(tail.wait_until(now, scan, false), fast);
        tail.retry = false;
        tail.pending_notifications = true;
        assert_eq!(tail.wait_until(now, scan, false), fast);
    }

    #[tokio::test]
    async fn log_notify_wakes_idle_wait_even_when_change_precedes_waiter() {
        let pending = PendingLogs::default();
        let path = Path::new("logs").join("log_live").join("backend_test.log");
        pending.record(Path::new("logs"), Ok(notify::Event::new(EventKind::Any).add_path(path.clone())));
        tokio::time::timeout(Duration::from_secs(1), pending.wake.notified()).await.unwrap();
        assert!(pending.changes.lock_safe().files.contains(&path));
    }

    #[test]
    fn live_raid_retains_unknown_start_only_with_confirmed_pve() {
        let start = chrono::Local::now();
        let end = start + chrono::Duration::minutes(17);
        let map = LogParsedEvent::MapChanged {
            raw_map: "bigmap".into(), normalized_map: "customs".into(), source: "test".into(),
        };
        let finish = LogParsedEvent::RaidEnded { reason: "LocalRaidEnd".into() };
        for mode in [GameMode::Unknown, GameMode::Pve, GameMode::Pvp] {
            let status = WatcherManager::default().status;
            status.lock_safe().observe_profile(PROFILE.into());
            let tracker = Mutex::new(RaidTracker::new());
            let apply = |event, now| track_raid_boundary(&status, Some(&tracker), event, now);
            assert!(apply(&map, start).0);
            assert_eq!(tracker.lock_safe().active_map(), Some("customs"));
            let mode_event = LogParsedEvent::GameModeChanged { game_mode: mode };
            apply(&mode_event, start + chrono::Duration::minutes(2));
            status.lock_safe().observe_mode(mode);
            if mode == GameMode::Pvp { assert!(!tracker.lock_safe().has_active()); }
            let (_, record) = apply(&finish, end);
            if mode == GameMode::Pve {
                assert_eq!(record.unwrap().duration_secs, 17 * 60);
            } else {
                assert!(record.is_none());
            }
            assert!(!tracker.lock_safe().has_active());
            assert!(!status.lock_safe().raid_active);
        }
    }

    #[test]
    fn unknown_start_cannot_follow_a_changed_owner_or_pvp_snapshot() {
        let root = tempfile::tempdir().unwrap();
        let storage = AppStorage::new(root.path()).unwrap();
        let map = LogParsedEvent::MapChanged {
            raw_map: "bigmap".into(), normalized_map: "customs".into(), source: "test".into(),
        };
        for (owner, mode, live) in [(OTHER, GameMode::Pve, true), (OTHER, GameMode::Pve, false),
            (PROFILE, GameMode::Pvp, false)] {
            let status = WatcherManager::default().status;
            status.lock_safe().observe_profile(PROFILE.into());
            let tracker = Mutex::new(RaidTracker::new());
            let now = chrono::Local::now();
            track_raid_boundary(&status, Some(&tracker), &map, now);
            if live {
                let event = LogParsedEvent::ProfileChanged { profile_id: owner.into() };
                assert!(track_raid_boundary(&status, Some(&tracker), &event, now).1.is_none());
            } else {
                assert!(apply_raid_snapshot(&storage, &status, &tracker, Some(owner.into()), mode, false));
            }
            assert!(!status.lock_safe().raid_active);
            assert!(!tracker.lock_safe().has_active());
        }
    }

    #[test]
    fn game_mode_raid_activity_tracks_live_boundaries_and_resets() {
        let mut manager = WatcherManager::default();
        let map = LogParsedEvent::MapChanged {
            normalized_map: "customs".into(), raw_map: "bigmap".into(), source: "test".into(),
        };
        {
            let mut status = manager.status.lock_safe();
            status.active_session = Some("session".into());
            status.observe_mode(GameMode::Pve);
            status.observe_profile("old".into());
            assert!(!status.raid_active);
            assert!(status.observe_raid(&map));
            assert!(!status.observe_raid(&map));
            assert!(status.raid_active);
            assert!(status.observe_raid(&LogParsedEvent::RaidEnded { reason: "end".into() }));
            assert!(!status.raid_active);
            assert!(status.observe_raid(&map));
            assert!(status.observe_raid(&LogParsedEvent::ProfileChanged { profile_id: "new".into() }));
            assert!(!status.raid_active);
            assert!(status.observe_raid(&map));
            assert!(status.observe_raid(&LogParsedEvent::GameModeChanged { game_mode: GameMode::Pvp }));
            status.observe_mode(GameMode::Pvp);
            assert!(!status.observe_raid(&map));
            assert!(!status.raid_active);
            status.observe_mode(GameMode::Pve);
            assert!(status.observe_raid(&map));
        }
        assert!(manager.raid_active());
        manager.stop();
        assert!(!manager.raid_active());
    }

    #[test]
    fn raid_target_requires_confirmed_pve_and_matching_owner() {
        let slot = ProfileSlot { profile_id: PROFILE.into(), wipe: 20240101 };
        let mut progress = QuestProgress {
            player_level: 1,
            active_quest_ids: vec![],
            completed_quest_ids: vec![],
            completed_objective_ids: vec![],
            locked_override_ids: vec![],
            fork_choices: Default::default(), fork_conflict_sources: Default::default(),
            last_pve_profile_id: Some(PROFILE.into()),
            profile_slot: Some(slot.clone()),
        };
        let mut status = WatcherStatus {
            capture_epoch: 0,
            capture_seq: 0,
            published_seq: 0,
            mixed_session: false,
            log_side: None,
            logs_watching: true,
            logs_path: String::new(),
            active_session: Some("log_test".into()),
            raid_active: false,
            screens_watching: false,
            screens_path: String::new(),
            game_mode: GameMode::Pve,
            profile_id: Some(PROFILE.into()),
            raid_side: RaidSide::Unknown,
        };
        assert_eq!(matching_raid_target(&progress, &status), Some(Some(slot.clone())));

        // Unconfirmed mode and mismatching/unsafe owners never persist raids.
        status.game_mode = GameMode::Unknown;
        assert_eq!(matching_raid_target(&progress, &status), None);
        status.game_mode = GameMode::Pvp;
        assert_eq!(matching_raid_target(&progress, &status), None);
        status.game_mode = GameMode::Pve;
        status.profile_id = Some(OTHER.into());
        assert_eq!(matching_raid_target(&progress, &status), None);
        status.profile_id = Some("abc".into());
        assert_eq!(matching_raid_target(&progress, &status), None);

        // The legacy root profile accepts only its saved PvE owner ID.
        progress.profile_slot = None;
        status.profile_id = Some(PROFILE.into());
        assert_eq!(matching_raid_target(&progress, &status), Some(None));
        progress.last_pve_profile_id = None;
        assert_eq!(matching_raid_target(&progress, &status), None);
    }

    #[test]
    fn synthetic_log_session_replays_into_a_compact_raid_record() {
        let (_root, dir, id, file) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        let start = chrono::Local::now();
        let mut tracker = RaidTracker::new();
        let mut finished = None;
        // Feed three realistic ticks: map, quest notification, raid end. Identity
        // files are always read before notifications within a single tick.
        let apply = |events: Vec<TailEvent>, tracker: &mut RaidTracker, finished: &mut Option<_>| {
            for event in events {
                let TailEvent::Parsed(parsed) = event else { continue };
                match parsed {
                    LogParsedEvent::MapChanged { raw_map, normalized_map, .. } => {
                        let previous = tracker.start(&normalized_map, Some(&raw_map), RaidSide::Pmc, start);
                        assert!(previous.is_none());
                    }
                    LogParsedEvent::QuestUpdated { quest_id, status, .. } => {
                        tracker.note_quest(&quest_id, &status);
                    }
                    LogParsedEvent::RaidEnded { reason } => {
                        *finished = tracker.finish(&reason, start + chrono::Duration::minutes(30));
                    }
                    _ => {}
                }
            }
        };
        append(&id, b"2026-12-01 10:00:05.000|Info|application|scene preset path:maps/bigmap.bundle loaded\n");
        apply(poll(&mut tail, &dir, Some(&id)), &mut tracker, &mut finished);
        append(&file, &fs::read(&file).unwrap());
        apply(poll(&mut tail, &dir, Some(&file)), &mut tracker, &mut finished);
        append(&id, b"2026-12-01 10:30:00.000|Info|backend|---> Request HTTPS, id [9]: URL: https://gw-pve-01.escapefromtarkov.com/client/match/local/end\n");
        apply(poll(&mut tail, &dir, Some(&id)), &mut tracker, &mut finished);
        let record = finished.expect("raid end without a record");
        assert_eq!(record.map_key, "customs");
        assert_eq!(record.raw_map.as_deref(), Some("bigmap"));
        assert_eq!(record.quests_completed, [QUEST]);
        assert_eq!(record.outcome, "completed");
        assert_eq!(record.end_reason, "LocalRaidEnd");
        assert_eq!(record.duration_secs, 30 * 60);
    }

    #[cfg(windows)]
    fn exclusive(path: &Path) -> fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        fs::OpenOptions::new().read(true).share_mode(0).open(path).unwrap()
    }

    #[cfg(windows)]
    #[test]
    fn unreadable_identity_preserves_notification_offset_until_retry() {
        let (_root, dir, id, file) = tail_fixture();
        let mut tail = LogTail::default();
        poll(&mut tail, &dir, None);
        let offset = tail.streams[&file].cursor.offset;
        append(&file, &fs::read(&file).unwrap());
        let lock = exclusive(&id);
        let events = poll(&mut tail, &dir, Some(&file));
        assert!(!events.iter().any(quest), "{events:?}");
        assert_eq!(tail.streams[&file].cursor.offset, offset);
        drop(lock);
        let mut retries = Vec::new();
        tail.poll(Some(&dir), false, HashSet::new(), |ev| retries.push(ev));
        assert_eq!(retries.iter().filter(|ev| quest(ev)).count(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn initial_lock_retry_does_not_replay_historical_raid_or_notifications() {
        let (_root, dir, id, file) = tail_fixture();
        append(&id, b"application|GameEnded\n");
        let mut tail = LogTail::default();
        let locks = (exclusive(&id), exclusive(&file));
        poll(&mut tail, &dir, None);
        drop(locks);
        let events = poll(&mut tail, &dir, None);
        assert!(!events.iter().any(|ev| matches!(ev, TailEvent::Parsed(_))), "{events:?}");
        append(&id, b"application|GameEnded\n");
        assert!(matches!(poll(&mut tail, &dir, Some(&id)).as_slice(),
            [TailEvent::Parsed(LogParsedEvent::RaidEnded { .. })]));
    }

    #[test]
    fn lost_identity_cannot_forward_a_quest_as_previous_owner() {
        for removed in [false, true] {
            let (_root, dir, id, file) = tail_fixture();
            let mut tail = LogTail::default();
            poll(&mut tail, &dir, None);
            if removed { fs::remove_file(&id).unwrap(); } else { fs::write(&id, b"").unwrap(); }
            append(&file, &fs::read(&file).unwrap());
            let events = poll(&mut tail, &dir, Some(&file));
            let i = events.iter().position(quest).unwrap();
            assert!(events[..i].iter().any(|e| matches!(e,
                TailEvent::Snapshot(None, GameMode::Unknown, _)
            )), "{events:?}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn switch_waits_for_blocked_identity_and_tolerates_disappearing_session() {
        for vanished in [false, true] {
            let (root, dir, id, file) = tail_fixture();
            let mut tail = LogTail::default();
            poll(&mut tail, &dir, None);
            append(&file, &fs::read(&file).unwrap());
            let next = root.path().join("log_next");
            fs::create_dir(&next).unwrap();
            let lock = exclusive(&id);
            let events = poll(&mut tail, &next, None);
            assert!(!events.iter().any(|e| quest(e) || matches!(e, TailEvent::Session(..))), "{events:?}");
            drop(lock);
            if vanished { fs::remove_dir_all(&dir).unwrap(); }
            let mut events = Vec::new();
            tail.poll(Some(&next), false, HashSet::new(), |ev| events.push(ev));
            assert_eq!(events.iter().filter(|ev| quest(ev)).count(), usize::from(!vanished));
            assert_eq!(tail.session.as_deref(), Some(next.as_path()));
        }
    }

    #[test]
    fn log_events_coalesce_without_rescanning_the_root_on_append() {
        use notify::event::{CreateKind, DataChange, ModifyKind};
        let root = Path::new("Logs");
        let session = root.join("log_1");
        let file = session.join("application_1.log");
        let mut changes = LogChanges::default();
        let append = notify::Event::new(EventKind::Modify(ModifyKind::Data(DataChange::Any)))
            .add_path(file.clone());
        changes.record(root, Ok(append.clone()));
        changes.record(root, Ok(append));
        assert!(!changes.rescan && !changes.failed);
        assert_eq!(changes.files.len(), 1);
        assert!(changes.files.contains(&file));
        let created = notify::Event::new(EventKind::Create(CreateKind::Folder))
            .add_path(root.join("log_2"));
        changes.record(root, Ok(created));
        assert!(changes.rescan);
        changes.record(root, Err(notify::Error::generic("watcher unavailable")));
        assert!(changes.failed);
    }

    #[test]
    fn only_ordered_captures_publish_before_raid_reset() {
        let manager = WatcherManager::default();
        let status = &manager.status;
        status.lock_safe().screens_watching = true;
        let first = status.lock_safe().reserve_capture();
        let second = status.lock_safe().reserve_capture();
        let mut clocks = Vec::new();
        publish_if_current(status, second, |_| {
            assert!(status.try_lock().is_err(), "RaidEnded must wait for dispatch");
            clocks.push(299);
        });
        publish_if_current(status, first, |_| clocks.push(300));
        let pending = status.lock_safe().reserve_capture();
        status.lock_safe().reset_raid();
        publish_if_current(status, pending, |_| clocks.push(120));
        assert_eq!(clocks, [299]);
        let next = status.lock_safe().reserve_capture();
        publish_if_current(status, next, |_| clocks.push(1800));
        assert_eq!(clocks, [299, 1800]);
    }

    #[test]
    fn new_panel_can_correct_ocr_side_but_never_the_log() {
        let manager = WatcherManager::default();
        let mut st = manager.status.lock_safe();
        assert_eq!(st.observe_ocr_side(Some(RaidSide::Scav)), Some(RaidSide::Scav));
        assert_eq!(st.observe_ocr_side(Some(RaidSide::Pmc)), Some(RaidSide::Pmc));
        assert_eq!(st.raid_side, RaidSide::Pmc);
        st.observe_log_side(RaidSide::Pmc);
        assert_eq!(st.observe_ocr_side(Some(RaidSide::Scav)), None);
        assert_eq!(st.raid_side, RaidSide::Pmc);
        st.reset_raid();
        assert_eq!(st.observe_ocr_side(Some(RaidSide::Scav)), Some(RaidSide::Scav));
        assert_eq!(st.raid_side, RaidSide::Scav);
    }

    #[test]
    fn mixed_session_stays_ambiguous_and_map_changes_invalidate_pending_ocr() {
        let manager = WatcherManager::default();
        let mut st = manager.status.lock_safe();
        st.observe_mode(GameMode::Pve);
        st.observe_profile(PROFILE.into());
        assert!(!st.mixed_session);
        st.observe_profile(OTHER.into());
        st.observe_profile(PROFILE.into());
        assert!(st.mixed_session);
        st.screens_watching = true;
        let epoch = st.capture_epoch;
        assert!(st.accepts_capture(epoch));
        drop(st);
        manager.set_active_map("woods");
        manager.set_active_map("customs");
        assert!(!manager.status().accepts_capture(epoch));
    }

    #[test]
    fn screenshot_burst_keeps_cleanup_separate_and_requires_the_confirmed_folder() {
        let root = TempDir::new().unwrap();
        let name = "2026-12-07[14-22]_123.45, 2.10, -45.67_0.00, 0.00, 0.00, 1.00_0.0 (0).png";
        let path = root.path().join(name);
        fs::write(&path, []).unwrap();
        let mut s = AppSettings::default();
        s.auto_clean_screenshots = true;
        s.screenshots_dir = root.path().to_string_lossy().into_owned();
        assert!(!can_clean(&s, &path));
        s.cleanup_folder = s.screenshots_dir.clone();
        assert!(can_clean(&s, &path));
        let pending: Vec<_> = (0..100).filter_map(|_| SCREEN_OCR.try_acquire().ok()).collect();
        assert_eq!(pending.len(), 2);
        assert!(SCREEN_CLEANUP.try_acquire().is_ok());
        s.screenshots_dir.clear();
        assert!(!can_clean(&s, &path));
        assert!(path.exists());
    }

    fn select(store: &AppStorage) -> PathBuf {
        store.select_profile(Some(pilot_core::storage::ProfileSlot {
            profile_id: PROFILE.into(), wipe: 20240101,
        }), false).unwrap();
        store.root().join("profiles").join(PROFILE).join("20240101/quest_progress.json")
    }

    fn session(root: &Path, profile: &str) {
        let dir = root.join(format!("log_2026.12.01_{profile}"));
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("backend_test.log"), format!(
            "2026-12-01 10:00:01.000|Info|backend|URL: https://gw-pve.eft-store.com/client/game/start\n\
             2026-12-01 10:00:02.000|Info|application|CompleteSelectedProfile ProfileId: {profile}\n"
        )).unwrap();
        fs::write(dir.join("push-notifications_test.log"), format!(
            "2026-12-01 10:01:00.000|Info|Got notification | ChatMessageReceived\n\
             {{\"message\":{{\"type\":12,\"templateId\":\"{QUEST}\"}}}}\n"
        )).unwrap();
    }

    #[test]
    fn only_committed_changes_publish_a_snapshot() {
        let root = TempDir::new().unwrap();
        let store = AppStorage::new(root.path()).unwrap();
        sync_quest_history(&store, store.generation(), root.path(), 2024, "startup", |_| panic!("empty scan")).unwrap();
        assert!(!root.path().join("quest_progress.json").exists());

        session(root.path(), "aaaaaaaaaaaaaaaaaaaaaaaa");
        assert!(sync_quest_history(&store, store.generation(), root.path(), 2024, "startup", |_| panic!("unassigned")).is_err());
        select(&store);
        let mut events = Vec::new();
        for _ in 0..2 {
            sync_quest_history(&store, store.generation(), root.path(), 2024, "manual", |p| {
                assert_eq!(p.progress, store.read_progress().unwrap());
                events.push(p);
            }).unwrap();
        }
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].newly_completed, 1);
        assert_eq!(events[0].progress.completed_quest_ids, [QUEST]);
        assert_eq!(events[0].trigger, "manual");
    }

    #[test]
    fn full_scan_snapshots_previous_progress_only_when_it_commits_changes() {
        let root = TempDir::new().unwrap();
        let store = AppStorage::new(root.path()).unwrap();
        session(root.path(), PROFILE);
        select(&store);
        store.update_progress(|p| {
            p.player_level = 21;
            p.active_quest_ids.push("active-before".into());
        }).unwrap();
        assert!(store.list_progress_snapshots().unwrap().is_empty());

        let result = sync_quest_history(&store, store.generation(), root.path(), 2024, "manual", |_| {})
            .unwrap();
        assert_eq!(result.completed_quest_ids, [QUEST]);
        let list = store.list_progress_snapshots().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].reason, "Перед полной сверкой логов");
        assert_eq!(list[0].player_level, 21);
        assert_eq!(list[0].quest_count, 1);

        sync_quest_history(&store, store.generation(), root.path(), 2024, "manual", |_| panic!("unchanged"))
            .unwrap();
        assert_eq!(store.list_progress_snapshots().unwrap().len(), 1);

        let stale = store.generation();
        store.invalidate_scans();
        assert!(sync_quest_history(&store, stale, root.path(), 2024, "startup", |_| panic!("stale")).is_err());
        assert_eq!(store.list_progress_snapshots().unwrap().len(), 1);

        let restored = store.restore_progress_snapshot(&list[0].id, true).unwrap();
        assert_eq!(restored.player_level, 21);
        assert_eq!(restored.active_quest_ids, ["active-before"]);
        assert!(restored.completed_quest_ids.is_empty());
    }

    #[test]
    fn full_scans_reject_multiple_profiles_before_writing() {
        let root = TempDir::new().unwrap();
        let store = AppStorage::new(root.path()).unwrap();
        session(root.path(), "aaaaaaaaaaaaaaaaaaaaaaaa");
        session(root.path(), "bbbbbbbbbbbbbbbbbbbbbbbb");
        for trigger in ["startup", "manual"] {
            let err = sync_quest_history(&store, store.generation(), root.path(), 2024, trigger, |_| panic!("merged profiles"))
                .unwrap_err();
            assert!(err.contains("несколько профилей"));
        }
        assert!(!root.path().join("quest_progress.json").exists());
        select(&store);
        let other_log = root.path().join(format!("log_2026.12.01_{OTHER}/push-notifications_test.log"));
        fs::write(&other_log, fs::read_to_string(&other_log).unwrap().replace(QUEST, "222222222222222222222222")).unwrap();
        let result = sync_quest_history(&store, store.generation(), root.path(), 2024, "manual", |_| {}).unwrap();
        assert_eq!(result.completed_quest_ids, [QUEST]);
        assert_eq!(store.read_progress().unwrap().completed_quest_ids, [QUEST]);
    }

    #[test]
    fn foreign_or_unknown_live_events_and_late_scans_cannot_change_progress() {
        let root = TempDir::new().unwrap();
        let store = AppStorage::new(root.path()).unwrap();
        let path = select(&store);
        let event = |id, status| apply_quest_event_to_progress(&store, id, Some(20261201), QUEST, &status);
        assert!(apply_quest_event_to_progress(&store, Some(PROFILE), Some(20231231), QUEST, &QuestEventStatus::Started).is_err());
        let scan = |generation| merge_quest_scan_into_progress(&store, generation, &[], &[QUEST.into()], &[], Some(PROFILE), "test", None);
        assert!(event(None, QuestEventStatus::Started).is_err());
        assert!(event(Some(OTHER), QuestEventStatus::Completed).is_err());
        assert!(!path.exists());
        event(Some(PROFILE), QuestEventStatus::Started).unwrap();
        let old = store.generation();
        event(Some(PROFILE), QuestEventStatus::Failed).unwrap();
        assert!(scan(old).is_err());
        assert!(store.read_progress().unwrap().active_quest_ids.is_empty());
        let before_import = store.generation();
        let json = store.export_quest_progress_json().unwrap();
        store.import_quest_progress_json(&json).unwrap();
        assert!(scan(before_import).is_err());
        event(Some(PROFILE), QuestEventStatus::Completed).unwrap();
        event(Some(PROFILE), QuestEventStatus::Started).unwrap();
        let p = store.read_progress().unwrap();
        assert!(p.active_quest_ids.is_empty());
        assert_eq!(p.completed_quest_ids, [QUEST]);
    }

    #[test]
    fn live_event_distinguishes_change_duplicate_and_read_error() {
        let root = TempDir::new().unwrap();
        let store = AppStorage::new(root.path()).unwrap();
        let path = select(&store);
        let started = || apply_quest_event_to_progress(&store, Some(PROFILE), Some(20261201), QUEST, &QuestEventStatus::Started);
        assert_eq!(started().unwrap().unwrap().active_quest_ids, [QUEST]);
        assert!(started().unwrap().is_none());
        fs::write(&path, b"{").unwrap();
        assert!(started().unwrap_err().contains("quest_progress.json"));
        assert!(sync_quest_history(&store, store.generation(), root.path(), 2024, "manual", |_| panic!("bad JSON")).is_err());
        assert_eq!(fs::read(path).unwrap(), b"{");
    }

    #[cfg(windows)]
    #[test]
    fn blocked_persist_preserves_json_and_reports_failure_without_publishing() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = TempDir::new().unwrap();
        let store = AppStorage::new(root.path()).unwrap();
        session(root.path(), "aaaaaaaaaaaaaaaaaaaaaaaa");
        let path = select(&store);
        store.update_progress(|p| p.player_level = 21).unwrap();
        let before = fs::read(&path).unwrap();
        // Allow reads but deny FILE_SHARE_DELETE so the real tempfile.persist fails.
        let lock = fs::OpenOptions::new().read(true).share_mode(1).open(&path).unwrap();
        assert_eq!(store.read_progress().unwrap().player_level, 21);
        for trigger in ["manual", "startup"] {
            let err = sync_quest_history(&store, store.generation(), root.path(), 2024, trigger, |_| panic!("false success"))
                .unwrap_err();
            assert!(err.contains("quest_progress.json") && err.contains("os error"), "{err}");
        }
        assert!(apply_quest_event_to_progress(&store, Some(PROFILE), Some(20261201), QUEST, &QuestEventStatus::Completed).is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
        drop(lock);
        let mut published = false;
        sync_quest_history(&store, store.generation(), root.path(), 2024, "manual", |_| published = true).unwrap();
        assert!(published);
        let saved = store.read_progress().unwrap();
        assert_eq!(saved.player_level, 21);
        assert_eq!(saved.completed_quest_ids, [QUEST]);
    }

    #[tokio::test]
    async fn read_exfils_timeout_skips_retry_and_frees_slot() {
        use std::sync::atomic::AtomicUsize;
        let slot = tokio::sync::Semaphore::new(1);
        let attempts = Arc::new(AtomicUsize::new(0));
        let last_cancel: Arc<Mutex<Option<Arc<AtomicBool>>>> = Arc::new(Mutex::new(None));

        let attempts_c = Arc::clone(&attempts);
        let last_cancel_c = Arc::clone(&last_cancel);
        let err = run_exfil_ocr_attempts(
            &slot,
            Duration::from_millis(40),
            Duration::from_millis(1),
            Duration::from_millis(1),
            move |cancel| {
                attempts_c.fetch_add(1, Ordering::Relaxed);
                *last_cancel_c.lock_safe() = Some(cancel);
                async move {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    Ok(crate::ocr_service::ExfilScan::default())
                }
            },
        )
        .await
        .err()
        .expect("timed out O+O attempt must fail");

        assert!(err.contains("таймаут"), "err={err}");
        assert_eq!(attempts.load(Ordering::Relaxed), 1, "timeout must not trigger a retry");
        assert!(
            last_cancel.lock_safe().as_ref().unwrap().load(Ordering::Acquire),
            "timeout must cancel the running attempt"
        );
        assert_eq!(slot.available_permits(), 1, "semaphore slot must be freed after timeout");

        let ok = run_exfil_ocr_attempts(
            &slot,
            Duration::from_millis(200),
            Duration::from_millis(1),
            Duration::from_millis(1),
            |_| async move {
                Ok(crate::ocr_service::ExfilScan {
                    lines: vec!["ЗБ-1011".into()],
                    bounds: vec![(10.0, 20.0)],
                })
            },
        )
        .await
        .expect("slot must remain reusable");
        assert_eq!(ok.lines, ["ЗБ-1011"]);
        assert_eq!(slot.available_permits(), 1);
    }
}
