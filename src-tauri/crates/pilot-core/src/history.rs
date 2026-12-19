use crate::logs::{
    classify_quest_status, parse_game_mode_from_line, re_hex24, re_log_timestamp, re_profile_id,
    status_value_to_string, GameMode, LogFileCursor, LogRecord, QuestEventStatus, MAX_LOG_JSON_BYTES,
};
use chrono::NaiveDateTime;
use regex::Regex;
use serde::{Deserialize, Serialize};
#[cfg(test)]
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
#[cfg(not(test))]
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PveQuestProfileSummary {
    pub profile_id: String,
    pub completed_quest_ids: Vec<String>,
    pub started_quest_ids: Vec<String>,
    #[serde(default)]
    pub failed_quest_ids: Vec<String>,
    pub first_event_at: String,
    pub last_event_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PveQuestScanResult {
    pub scanned_sessions: usize,
    pub pve_sessions: usize,
    pub completed_quest_ids: Vec<String>,
    pub started_quest_ids: Vec<String>,
    #[serde(default)]
    pub failed_quest_ids: Vec<String>,
    pub profiles: Vec<PveQuestProfileSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionQuestSnapshot {
    pub game_mode: GameMode,
    pub profile_id: Option<String>,
    pub completed_quest_ids: Vec<String>,
    pub started_quest_ids: Vec<String>,
    pub failed_quest_ids: Vec<String>,
}

#[derive(Debug, Clone)]
enum HistoryEventKind {
    GameMode(GameMode),
    Profile(String),
    PrestigeReset(GameMode),
    Quest(String, QuestEventStatus),
}

#[derive(Debug, Clone)]
struct HistoryEvent {
    at: NaiveDateTime,
    order: u8,
    kind: HistoryEventKind,
}

#[derive(Debug, Deserialize)]
struct PushMsgEnvelope {
    message: Option<PushMsgBody>,
}

#[derive(Debug, Deserialize)]
struct PushMsgBody {
    #[serde(rename = "type")]
    msg_type: Option<serde_json::Value>,
    #[serde(rename = "templateId")]
    template_id: Option<String>,
}

fn re_session_year() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^log_(\d{4})\.").expect("valid session year regex"))
}

fn re_prestige_obtain() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)<--- Response HTTPS,.*?URL:\s*https://gw-(pvp-season|pve|pvp)(?:-\d+)?\.[^/\s]+/client/prestige/obtain,.*?responseText:\s*(.*)$",
        )
        .expect("valid prestige regex")
    })
}

pub fn parse_log_time(line: &str) -> Option<NaiveDateTime> {
    #[cfg(test)]
    tests::PARSED_LINES.with(|count| count.set(count.get() + 1));
    let m = re_log_timestamp().find(line)?.as_str();
    NaiveDateTime::parse_from_str(m, "%Y-%m-%d %H:%M:%S%.3f")
        .or_else(|_| NaiveDateTime::parse_from_str(m, "%Y-%m-%d %k:%M:%S%.3f"))
        .ok()
}

fn prestige_response_succeeded(raw_json: &str) -> bool {
    let Ok(map) = serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(raw_json.trim()) else {
        return false;
    };
    for key in ["err", "error", "errmsg"] {
        if let Some(val) = map.get(key) {
            let is_empty_or_zero = match val {
                serde_json::Value::Null => true,
                serde_json::Value::Bool(false) => true,
                serde_json::Value::Number(n) => n.as_i64() == Some(0),
                serde_json::Value::String(s) => {
                    let t = s.trim();
                    t.is_empty() || t == "0"
                }
                _ => false,
            };
            if !is_empty_or_zero {
                return false;
            }
        }
    }
    true
}

const MAX_SESSION_EVENTS: usize = 100_000;

#[derive(Default)]
struct FileHistory {
    cursor: LogFileCursor,
    events: Vec<HistoryEvent>,
    state_time: Option<NaiveDateTime>,
    notification: Notification,
    exact: bool,
    compacted: bool,
    limit: usize,
    overflow: bool,
}

impl FileHistory {
    fn push_event(&mut self, event: HistoryEvent) {
        if let Some(last) = self.events.last() {
            let repeated = match (&last.kind, &event.kind) {
                (HistoryEventKind::GameMode(a), HistoryEventKind::GameMode(b)) => a == b,
                (HistoryEventKind::Profile(a), HistoryEventKind::Profile(b)) => a == b,
                _ => false,
            };
            // Stable sorting cannot split adjacent equal markers at the same instant.
            // Other repeats need a replay if a second mode or profile appears.
            if repeated && (last.at == event.at || !self.exact) {
                self.compacted |= last.at != event.at;
                return;
            }
        }
        if self.events.len() >= self.limit {
            self.overflow = true;
            return;
        }
        self.events.push(event);
    }

    fn state_line(&mut self, line: &str) {
        if let Some(ts) = parse_log_time(line) {
            self.state_time = Some(ts);
        }
        let Some(at) = self.state_time else {
            return;
        };

        if let Some(cap) = re_prestige_obtain().captures(line) {
            if let (Some(gm_m), Some(resp_m)) = (cap.get(1), cap.get(2)) {
                if resp_m.len() <= MAX_LOG_JSON_BYTES && prestige_response_succeeded(resp_m.as_str()) {
                    let gm = match gm_m.as_str().to_ascii_lowercase().as_str() {
                        "pve" => GameMode::Pve,
                        "pvp-season" => GameMode::Season,
                        _ => GameMode::Pvp,
                    };
                    self.push_event(HistoryEvent {
                        at,
                        order: 2,
                        kind: HistoryEventKind::PrestigeReset(gm),
                    });
                }
            }
        }

        if let Some(gm) = parse_game_mode_from_line(line) {
            self.push_event(HistoryEvent {
                at,
                order: 0,
                kind: HistoryEventKind::GameMode(gm),
            });
        }

        if let Some(cap) = re_profile_id().captures(line) {
            if let Some(m) = cap.get(1) {
                self.push_event(HistoryEvent {
                    at,
                    order: 1,
                    kind: HistoryEventKind::Profile(m.as_str().to_ascii_lowercase()),
                });
            }
        }
    }

}

#[derive(Default)]
struct Notification {
    at: Option<NaiveDateTime>,
    json: String,
}

impl Notification {
    fn push(&mut self, line: &str) -> Option<HistoryEvent> {
        if let Some(ts) = parse_log_time(line) {
            self.json.clear();
            self.at = line.contains("Got notification | ChatMessageReceived").then_some(ts);
            return None;
        }
        let at = self.at?;
        if !crate::logs::append_json_line(&mut self.json, line) {
            self.at = None;
            return None;
        }
        if !line.trim_end().ends_with('}') { return None; }
        let env = serde_json::from_str::<PushMsgEnvelope>(&self.json).ok()?;
        self.at = None;
        self.json.clear();
        let msg = env.message?;
        let id = msg.template_id?.split_whitespace().next()?.to_ascii_lowercase();
        if !re_hex24().is_match(&id) { return None; }
        let status = classify_quest_status(&status_value_to_string(&msg.msg_type?));
        if matches!(status, QuestEventStatus::Other(_)) { return None; }
        Some(HistoryEvent { at, order: 3, kind: HistoryEventKind::Quest(id, status) })
    }
}

// Store file-level events only. Later profile/mode lines, wipe selection and prestige
// can all change the result of aggregating a previously scanned session.
#[derive(Default)]
struct HistoryRead {
    compacted: bool,
    pending_identity: bool,
}

type HistoryCache = VecDeque<(PathBuf, FileHistory)>;
const HISTORY_CACHE_FILES: usize = 256;
const HISTORY_CACHE_EVENTS: usize = 50_000;

#[cfg(not(test))]
fn with_history_cache<T>(f: impl FnOnce(&mut HistoryCache) -> T) -> T {
    static CACHE: OnceLock<Mutex<HistoryCache>> = OnceLock::new();
    // Concurrent scans can independently rebuild a missing entry. Never hold the
    // shared lock over filesystem I/O or parsing: callers only pass in-memory work.
    let mut entries = CACHE.get_or_init(Mutex::default).lock().unwrap_or_else(|e| e.into_inner());
    f(&mut entries)
}

// Unit tests run in parallel in one process. A per-thread cache keeps one
// test's sessions from evicting another's; production shares one cache.
#[cfg(test)]
fn with_history_cache<T>(f: impl FnOnce(&mut HistoryCache) -> T) -> T {
    thread_local! { static CACHE: RefCell<HistoryCache> = RefCell::new(HistoryCache::new()); }
    CACHE.with(|cache| f(&mut cache.borrow_mut()))
}

fn extend_cached_history(
    path: &Path, state: bool, out: &mut Vec<HistoryEvent>, exact: bool,
) -> std::io::Result<HistoryRead> {
    let mut entry = with_history_cache(|entries| {
        entries.iter().position(|(p, _)| p == path)
            .and_then(|i| entries.remove(i)).map(|(_, item)| item).unwrap_or_default()
    });
    let limit = MAX_SESSION_EVENTS - out.len();
    if exact && entry.compacted {
        entry = FileHistory::default();
    }
    entry.limit = limit;
    entry.exact = exact;
    let mut cursor = std::mem::take(&mut entry.cursor);
    cursor.visit_new(path, |record| match record {
        LogRecord::Reset => entry = FileHistory { limit, exact, ..FileHistory::default() },
        _ if entry.overflow || entry.events.len() > limit => {}
        LogRecord::Skipped => {
            entry.notification = Notification::default();
            entry.state_time = None;
        }
        LogRecord::Line(line) if state => entry.state_line(line),
        LogRecord::Line(line) => {
            if let Some(event) = entry.notification.push(line) {
                entry.push_event(event);
            }
        }
    })?;
    if entry.overflow || entry.events.len() > limit {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("Превышен лимит событий в одной сессии: {MAX_SESSION_EVENTS}"),
        ));
    }
    let pending_identity = state && cursor.has_pending_identity();
    entry.cursor = cursor;
    let compacted = entry.compacted;
    let cacheable = entry.events.len() <= HISTORY_CACHE_EVENTS;
    if cacheable {
        out.extend_from_slice(&entry.events);
    } else {
        out.append(&mut entry.events);
    }
    with_history_cache(|entries| {
        entries.retain(|(p, _)| p != path);
        if !cacheable { return; }
        let mut count = entries.iter().map(|(_, f)| f.events.len()).sum::<usize>() + entry.events.len();
        // Full scans visit session folders in ascending order. Admitting an old
        // miss at the expense of a later session can turn every next hit into
        // a miss. Prefer newer folders within one log root, LRU across roots.
        let session = path.parent();
        let root = session.and_then(Path::parent);
        let mut evict = 0;
        for (cached, item) in entries.iter() {
            if entries.len() - evict < HISTORY_CACHE_FILES && count <= HISTORY_CACHE_EVENTS { break; }
            let other = cached.parent();
            if other.and_then(Path::parent) == root && other > session { break; }
            count -= item.events.len();
            evict += 1;
        }
        if entries.len() - evict < HISTORY_CACHE_FILES && count <= HISTORY_CACHE_EVENTS {
            entries.drain(..evict);
            entries.push_back((path.to_owned(), entry));
        }
    });
    Ok(HistoryRead { compacted, pending_identity })
}

fn collect_session_events(sess_dir: &Path, archived: bool) -> std::io::Result<Vec<HistoryEvent>> {
    let mut session_events = Vec::new();
    let mut state_files = Vec::new();
    for f in std::fs::read_dir(sess_dir)? {
        let f = f?;
        let fname = f.file_name().to_string_lossy().to_ascii_lowercase();
        if !fname.ends_with(".log") {
            continue;
        }
        let state = fname.contains("application_") || fname.contains("backend_");
        if !state && !fname.contains("notifications_") {
            continue;
        }
        let fp = f.path();
        if !fp.metadata()?.is_file() {
            continue;
        }
        if state {
            state_files.push(fp);
        } else {
            extend_cached_history(&fp, false, &mut session_events, true)?;
        }
    }

    let state_start = session_events.len();
    let mut read = HistoryRead::default();
    for path in &state_files {
        let file = extend_cached_history(path, true, &mut session_events, false)?;
        read.compacted |= file.compacted;
        read.pending_identity |= file.pending_identity;
    }
    // A different file (or a later append) can switch the mode/profile between
    // two identical markers. Recover their exact times before the stable merge.
    if read.compacted && has_state_switch(&session_events[state_start..]) {
        session_events.truncate(state_start);
        for path in &state_files {
            read.pending_identity |= extend_cached_history(path, true, &mut session_events, true)?.pending_identity;
        }
    }
    if read.pending_identity {
        // Ownership never carries over between sessions. Abandoned state-only
        // folders cannot affect the journal, but even one reset must fail closed.
        if archived && !session_events.iter().any(|e| matches!(e.kind,
            HistoryEventKind::Quest(..) | HistoryEventKind::PrestigeReset(_))) {
            return Ok(Vec::new());
        }
        return Err(std::io::Error::new(std::io::ErrorKind::WouldBlock,
            "Запись профиля или режима ещё не завершена. Повторите скан."));
    }
    session_events.sort_by(|a, b| a.at.cmp(&b.at).then_with(|| a.order.cmp(&b.order)));
    Ok(session_events)
}

fn has_state_switch(events: &[HistoryEvent]) -> bool {
    let mut mode = None;
    let mut profile = None;
    events.iter().any(|event| match &event.kind {
        HistoryEventKind::GameMode(gm) => mode.replace(gm).is_some_and(|old| old != gm),
        HistoryEventKind::Profile(id) => profile.replace(id).is_some_and(|old| old != id),
        _ => false,
    })
}

/// Fast single-session quest scanner used for lightweight background reconciliation
/// on startup, raid transitions, and screenshots without rescanning historical folders.
pub fn scan_single_session_quests(
    session_dir: &Path,
    fallback_mode: GameMode,
) -> std::io::Result<SessionQuestSnapshot> {
    scan_session_since(session_dir, fallback_mode, 0)
}

pub fn scan_session_since(session_dir: &Path, fallback_mode: GameMode, wipe: u32) -> std::io::Result<SessionQuestSnapshot> {
    let session_events = collect_session_events(session_dir, false)?;
    let mut distinct_profiles = BTreeSet::new();
    let mut distinct_modes = BTreeSet::new();
    for ev in &session_events {
        match &ev.kind {
            HistoryEventKind::Profile(p) => {
                distinct_profiles.insert(p.clone());
            }
            HistoryEventKind::GameMode(gm) => {
                distinct_modes.insert(*gm);
            }
            _ => {}
        }
    }

    let sole_profile = if distinct_profiles.len() == 1 {
        distinct_profiles.iter().next().cloned()
    } else {
        None
    };
    if distinct_profiles.len() > 1 || distinct_modes.len() > 1 {
        return Err(std::io::Error::other("В сессии несколько профилей или режимов. Используйте полный скан журнала."));
    }
    let sole_mode = if distinct_modes.len() == 1 {
        distinct_modes.iter().next().copied()
    } else {
        None
    };

    let mut cur_profile = sole_profile.clone();
    let mut cur_mode = sole_mode.unwrap_or(fallback_mode);

    let mut completed = BTreeSet::new();
    let mut started = BTreeSet::new();
    let mut failed = BTreeSet::new();

    for ev in session_events {
        match ev.kind {
            HistoryEventKind::Profile(p) => cur_profile = Some(p),
            HistoryEventKind::GameMode(gm) => cur_mode = gm,
            HistoryEventKind::PrestigeReset(gm) => {
                if gm == GameMode::Pve {
                    completed.clear();
                    started.clear();
                    failed.clear();
                }
            }
            HistoryEventKind::Quest(qid, status) => {
                if cur_mode != GameMode::Pve || date_key(ev.at) < wipe {
                    continue;
                }
                match status {
                    QuestEventStatus::Completed => {
                        completed.insert(qid.clone());
                        started.remove(&qid);
                        failed.remove(&qid);
                    }
                    QuestEventStatus::Started => {
                        if !completed.contains(&qid) {
                            started.insert(qid.clone());
                            failed.remove(&qid);
                        }
                    }
                    QuestEventStatus::Failed => {
                        started.remove(&qid);
                        if !completed.contains(&qid) {
                            failed.insert(qid);
                        }
                    }
                    QuestEventStatus::Other(_) => {}
                }
            }
        }
    }

    Ok(SessionQuestSnapshot {
        game_mode: cur_mode,
        profile_id: cur_profile,
        completed_quest_ids: completed.into_iter().collect(),
        started_quest_ids: started.into_iter().collect(),
        failed_quest_ids: failed.into_iter().collect(),
    })
}

pub(crate) fn date_key(at: NaiveDateTime) -> u32 {
    use chrono::Datelike;
    at.year() as u32 * 10000 + at.month() * 100 + at.day()
}

/// Scans EFT `Logs\log_*` directories for PvE quest completions (`type == 12`), active (`type == 10`),
/// and failed quests (`type == 11`), correlating events with `ProfileId` and `GameMode == PVE`
/// and honoring prestige resets if any.
pub fn scan_pve_quest_history(logs_dir: &Path, since_year: i32) -> std::io::Result<PveQuestScanResult> {
    scan_pve_quests_since(logs_dir, since_year, 0)
}

pub fn scan_pve_quests_since(logs_dir: &Path, since_year: i32, wipe: u32) -> std::io::Result<PveQuestScanResult> {
    let incomplete = |err: std::io::Error| {
        std::io::Error::new(err.kind(), format!("Неполный скан журнала: {err}"))
    };
    let entries = std::fs::read_dir(logs_dir).map_err(incomplete)?;
    let mut scanned_sessions = 0usize;
    let mut pve_sessions = 0usize;

    #[derive(Default)]
    struct ProfileAcc {
        completed: BTreeSet<String>,
        started: BTreeSet<String>,
        failed: BTreeSet<String>,
        first: Option<NaiveDateTime>,
        last: Option<NaiveDateTime>,
    }

    let mut per_profile: BTreeMap<String, ProfileAcc> = BTreeMap::new();
    let mut all_completed = BTreeSet::new();
    let mut all_started = BTreeSet::new();
    let mut all_failed = BTreeSet::new();

    let mut session_dirs = Vec::new();
    for entry in entries {
        let entry = entry.map_err(incomplete)?;
        let name = entry.file_name().to_string_lossy().to_string();
        if let Some(cap) = re_session_year().captures(&name) {
            if let Ok(year) = cap[1].parse::<i32>() {
                if year >= since_year && entry.path().metadata().map_err(incomplete)?.is_dir() {
                    session_dirs.push(entry.path());
                }
            }
        }
    }
    session_dirs.sort();

    let mut sessions = session_dirs.into_iter().peekable();
    while let Some(sess_dir) = sessions.next() {
        scanned_sessions += 1;
        let session_events = collect_session_events(&sess_dir, sessions.peek().is_some()).map_err(incomplete)?;

        if session_events.is_empty() {
            continue;
        }

        // Sole-profile heuristic from TarkovPilot history.go:
        // if a session mentions only one distinct ProfileId, attribute earlier events to it too.
        let mut distinct_profiles = BTreeSet::new();
        let mut distinct_modes = BTreeSet::new();
        for ev in &session_events {
            match &ev.kind {
                HistoryEventKind::Profile(p) => {
                    distinct_profiles.insert(p.clone());
                }
                HistoryEventKind::GameMode(gm) => {
                    distinct_modes.insert(*gm);
                }
                _ => {}
            }
        }
        let sole_profile = if distinct_profiles.len() == 1 && distinct_modes.len() == 1 {
            distinct_profiles.iter().next().cloned()
        } else {
            None
        };
        let sole_mode = if distinct_modes.len() == 1 {
            distinct_modes.iter().next().copied()
        } else {
            None
        };

        if distinct_modes.contains(&GameMode::Pve) {
            pve_sessions += 1;
        }

        let mut cur_profile = sole_profile;
        let mut cur_mode = sole_mode.unwrap_or(GameMode::Unknown);

        for ev in session_events {
            let date = date_key(ev.at);
            match ev.kind {
                HistoryEventKind::Profile(p) => cur_profile = Some(p),
                HistoryEventKind::GameMode(gm) => {
                    if cur_mode != GameMode::Unknown && cur_mode != gm && distinct_modes.len() > 1 {
                        cur_profile = None;
                    }
                    cur_mode = gm;
                }
                HistoryEventKind::PrestigeReset(gm) => {
                    if gm == GameMode::Pve {
                        if let Some(pid) = &cur_profile {
                            if let Some(acc) = per_profile.get_mut(pid) {
                                acc.completed.clear();
                                acc.started.clear();
                                acc.failed.clear();
                            }
                        }
                    }
                }
                HistoryEventKind::Quest(qid, status) => {
                    if cur_mode != GameMode::Pve || date < wipe {
                        continue;
                    }
                    let pid = cur_profile
                        .clone()
                        .unwrap_or_else(|| "default_pve_profile".to_string());
                    let acc = per_profile.entry(pid).or_default();
                    acc.first = Some(acc.first.map_or(ev.at, |f| f.min(ev.at)));
                    acc.last = Some(acc.last.map_or(ev.at, |l| l.max(ev.at)));

                    match status {
                        QuestEventStatus::Completed => {
                            acc.completed.insert(qid.clone());
                            acc.started.remove(&qid);
                            acc.failed.remove(&qid);
                        }
                        QuestEventStatus::Started => {
                            if !acc.completed.contains(&qid) {
                                acc.started.insert(qid.clone());
                                acc.failed.remove(&qid);
                            }
                        }
                        QuestEventStatus::Failed => {
                            acc.started.remove(&qid);
                            if !acc.completed.contains(&qid) {
                                acc.failed.insert(qid);
                            }
                        }
                        QuestEventStatus::Other(_) => {}
                    }
                }
            }
        }
    }

    let mut profiles = Vec::new();
    for (pid, acc) in per_profile {
        for q in &acc.completed {
            all_completed.insert(q.clone());
        }
        for q in &acc.started {
            if !all_completed.contains(q) {
                all_started.insert(q.clone());
            }
        }
        for q in &acc.failed {
            if !all_completed.contains(q) && !all_started.contains(q) {
                all_failed.insert(q.clone());
            }
        }
        profiles.push(PveQuestProfileSummary {
            profile_id: pid,
            completed_quest_ids: acc.completed.into_iter().collect(),
            started_quest_ids: acc.started.into_iter().collect(),
            failed_quest_ids: acc.failed.into_iter().collect(),
            first_event_at: acc
                .first
                .map(|d| d.format("%Y-%m-%d %H:%M:%S").to_string())
                .unwrap_or_default(),
            last_event_at: acc
                .last
                .map(|d| d.format("%Y-%m-%d %H:%M:%S").to_string())
                .unwrap_or_default(),
        });
    }

    Ok(PveQuestScanResult {
        scanned_sessions,
        pve_sessions,
        completed_quest_ids: all_completed.into_iter().collect(),
        started_quest_ids: all_started.into_iter().collect(),
        failed_quest_ids: all_failed.into_iter().collect(),
        profiles,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::TempDir;

    thread_local! {
        pub(super) static PARSED_LINES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    }

    const MODE: &str = "2026-12-09 14:00:00.000|application|Session mode: Pve\n";
    const PROFILE: &str = "CompleteSelectedProfile ProfileId: aaaaaaaaaaaaaaaaaaaaaaaa\n";
    const HEADER: &str = "2026-12-09 14:01:00.000|Got notification | ChatMessageReceived\n";
    const START: &str = "{\n\"message\":{\"type\":10,\"templateId\":\"bbbbbbbbbbbbbbbbbbbbbbbb начало\"}\n}\n";
    const DONE: &str = concat!(
        "2026-12-09 14:02:00.000|Got notification | ChatMessageReceived\n",
        "{\"message\":{\"type\":12,\"templateId\":\"cccccccccccccccccccccccc\"}}\n",
    );

    fn append(path: &Path, data: &[u8]) {
        std::fs::OpenOptions::new()
            .append(true)
            .open(path)
            .unwrap()
            .write_all(data)
            .unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn locked_prestige_log_aborts_full_scan_until_retry() {
        use std::os::windows::fs::OpenOptionsExt;

        let root = tempfile::tempdir().unwrap();
        let first = root.path().join("log_2026.12.09_14-00-00");
        let second = root.path().join("log_2026.12.09_15-00-00");
        std::fs::create_dir(&first).unwrap();
        std::fs::create_dir(&second).unwrap();
        std::fs::write(first.join("application_000.log"), format!("{MODE}{PROFILE}")).unwrap();
        std::fs::write(first.join("notifications_000.log"), DONE).unwrap();
        let scan = || scan_pve_quests_since(root.path(), 2026, 0);
        assert_eq!(scan().unwrap().completed_quest_ids, ["cccccccccccccccccccccccc"]);

        let backend = second.join("backend_000.log");
        std::fs::write(&backend, format!(
            "{MODE}{PROFILE}2026-12-09 15:01:00.000|<--- Response HTTPS, URL: https://gw-pve.example/client/prestige/obtain, responseText: {{\"err\":0}}\n"
        )).unwrap();
        let locked = std::fs::OpenOptions::new().read(true).share_mode(0).open(&backend).unwrap();
        assert!(scan().is_err());
        drop(locked);
        let retry = scan().unwrap();
        assert_eq!(retry.scanned_sessions, 2);
        assert!(retry.completed_quest_ids.is_empty());
    }

    #[test]
    fn repeated_state_is_compact_but_interleaved_switches_survive_warm_scans() {
        let root = tempfile::tempdir().unwrap();
        let session = root.path().join("log_2026.12.09_14-00-00");
        std::fs::create_dir(&session).unwrap();
        let state = session.join("application_000.log");
        std::fs::write(&state, MODE.repeat(4096)).unwrap();
        append(&state, b"2026-12-09 14:01:30.000|application|Session mode: Pve\n");
        append(&state, b"2026-12-09 14:03:00.000|application|Session mode: Pve\n");
        assert_eq!(collect_session_events(&session, false).unwrap().len(), 1);

        let backend = session.join("backend_000.log");
        std::fs::write(&backend, "2026-12-09 14:00:30.000|application|Session mode: Pvp\n").unwrap();
        std::fs::write(session.join("notifications_000.log"), format!("{HEADER}{START}{DONE}")).unwrap();
        let scan = || scan_pve_quests_since(root.path(), 2026, 0).unwrap();
        let switched = scan();
        assert!(switched.started_quest_ids.is_empty());
        assert_eq!(switched.completed_quest_ids, ["cccccccccccccccccccccccc"]);
        assert_eq!(scan(), switched);
    }

    #[test]
    fn event_limit_applies_across_files_and_never_publishes_a_partial_scan() {
        let root = tempfile::tempdir().unwrap();
        let session = root.path().join("log_2026.12.09_14-00-00");
        std::fs::create_dir(&session).unwrap();
        let pair = format!("{MODE}application|Session mode: Pvp\n");
        for file in ["application_000.log", "backend_000.log"] {
            std::fs::write(session.join(file), pair.repeat(25_000)).unwrap();
        }
        let scan = || scan_pve_quests_since(root.path(), 2026, 0);
        assert!(scan().is_ok());
        std::fs::write(session.join("notifications_000.log"), DONE).unwrap();
        let err = scan().unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
        assert!(err.to_string().contains("100000"));
    }

    #[test]
    fn warm_scan_above_cache_capacity_does_not_evict_the_entire_history() {
        let tmp = tempfile::tempdir().unwrap();
        for i in 0..129 {
            let dir = tmp.path().join(format!("log_2026.12.09_{i:03}"));
            std::fs::create_dir(&dir).unwrap();
            std::fs::write(dir.join("application_000.log"), format!("{MODE}{PROFILE}")).unwrap();
            std::fs::write(dir.join("notifications_000.log"), DONE).unwrap();
        }
        let scan = || scan_pve_quest_history(tmp.path(), 2026).unwrap();
        PARSED_LINES.set(0);
        let cold = scan();
        assert_eq!(cold.scanned_sessions, 129);
        let cold_lines = PARSED_LINES.get();
        assert_eq!(cold_lines, 516);
        // 129 sessions = 258 files, two over the cache capacity: only those two
        // oldest files may be reparsed. The test cache is thread-local, so
        // parallel tests can no longer evict this history.
        for _ in 0..2 {
            PARSED_LINES.set(0);
            assert_eq!(scan(), cold);
            let parsed = PARSED_LINES.get();
            assert!(parsed <= 4, "reparsed {parsed} of {cold_lines} lines");
        }
    }

    #[test]
    fn incremental_history_matches_full_reference_and_only_parses_new_lines() {
        let tmp = tempfile::tempdir().unwrap();
        let sess = tmp.path().join("log_2026.12.09_14-00-00");
        std::fs::create_dir(&sess).unwrap();
        let state = sess.join("application_000.log");
        let push = sess.join("notifications_000.log");
        std::fs::write(&state, MODE).unwrap();
        let split = START.find('н').unwrap() + 1;
        std::fs::write(&push, HEADER).unwrap();
        append(&push, &START.as_bytes()[..split]);
        let snapshot = || scan_single_session_quests(&sess, GameMode::Unknown).unwrap();
        assert!(snapshot().started_quest_ids.is_empty());
        append(&state, PROFILE.as_bytes());
        append(&push, &START.as_bytes()[split..]);
        let started = snapshot();
        assert_eq!(started.started_quest_ids, ["bbbbbbbbbbbbbbbbbbbbbbbb"]);
        assert_eq!(started.profile_id.as_deref(), Some("aaaaaaaaaaaaaaaaaaaaaaaa"));

        PARSED_LINES.set(0);
        assert_eq!(snapshot(), started);
        assert_eq!(PARSED_LINES.get(), 0);
        append(&push, DONE.as_bytes());
        let incremental = scan_pve_quest_history(tmp.path(), 2026).unwrap();
        assert_eq!(PARSED_LINES.get(), 2);

        // Expected output of the original full pass over the complete UTF-8 fixture.
        let expected = PveQuestProfileSummary {
            profile_id: "aaaaaaaaaaaaaaaaaaaaaaaa".into(),
            completed_quest_ids: vec!["cccccccccccccccccccccccc".into()],
            started_quest_ids: vec!["bbbbbbbbbbbbbbbbbbbbbbbb".into()],
            failed_quest_ids: vec![],
            first_event_at: "2026-12-09 14:01:00".into(),
            last_event_at: "2026-12-09 14:02:00".into(),
        };
        assert_eq!(incremental.profiles, [expected]);
        let cold = tempfile::tempdir().unwrap();
        let copy = cold.path().join("log_2026.12.09_14-00-00");
        std::fs::create_dir(&copy).unwrap();
        std::fs::copy(state, copy.join("application_000.log")).unwrap();
        std::fs::copy(push, copy.join("notifications_000.log")).unwrap();
        assert_eq!(scan_pve_quest_history(cold.path(), 2026).unwrap(), incremental);
    }

    #[test]
    fn only_publishes_complete_lines_and_forgets_rotated_or_removed_logs() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("notifications_000.log");
        let scan = || scan_session_since(tmp.path(), GameMode::Pve, 0).unwrap();
        std::fs::write(&path, DONE.trim_end()).unwrap();
        assert!(scan().completed_quest_ids.is_empty());
        append(&path, b"\n");
        assert_eq!(scan().completed_quest_ids, ["cccccccccccccccccccccccc"]);
        std::fs::rename(&path, tmp.path().join("old.bak")).unwrap();
        std::fs::write(&path, format!("{HEADER}{START}")).unwrap();
        let rotated = scan();
        assert!(rotated.completed_quest_ids.is_empty());
        assert_eq!(rotated.started_quest_ids, ["bbbbbbbbbbbbbbbbbbbbbbbb"]);
        std::fs::write(&path, "").unwrap();
        assert!(scan().started_quest_ids.is_empty());
        append(&path, DONE.as_bytes());
        assert_eq!(scan().completed_quest_ids.len(), 1);
        std::fs::remove_file(path).unwrap();
        assert!(scan().completed_quest_ids.is_empty());
    }

    #[test]
    fn bad_utf8_does_not_lose_surrounding_events() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("notifications_000.log");
        std::fs::write(&path, format!("{HEADER}{START}2026-12-09 14:01:01.000|noise\n")).unwrap();
        append(&path, b"\xff\n");
        append(&path, DONE.as_bytes());
        let snap = scan_session_since(tmp.path(), GameMode::Pve, 0).unwrap();
        assert_eq!(snap.started_quest_ids, ["bbbbbbbbbbbbbbbbbbbbbbbb"]);
        assert_eq!(snap.completed_quest_ids, ["cccccccccccccccccccccccc"]);
    }

    #[test]
    fn split_identity_does_not_publish_another_profiles_quest_during_a_scan() {
        let root = tempfile::tempdir().unwrap();
        let session = root.path().join("log_2026.12.09_14-00-00");
        std::fs::create_dir(&session).unwrap();
        let state = session.join("application_000.log");
        std::fs::write(&state, format!("{MODE}{PROFILE}")).unwrap();
        let scan = || scan_pve_quests_since(root.path(), 2026, 0);
        assert!(scan().unwrap().profiles.is_empty());
        append(&state, b"2026-12-09 14:01:00.000|CompleteSelectedProfile ProfileId: dddddddddddd");
        std::fs::write(session.join("notifications_000.log"), DONE).unwrap();
        assert!(scan().is_err());
        assert!(scan_session_since(&session, GameMode::Unknown, 0).is_err());
        append(&state, b"dddddddddddd\n");
        let profiles = scan().unwrap().profiles;
        assert_eq!(profiles.len(), 1);
        assert_eq!(profiles[0].profile_id, "dddddddddddddddddddddddd");
        assert_eq!(profiles[0].completed_quest_ids, ["cccccccccccccccccccccccc"]);
    }

    #[test]
    fn archived_partial_identity_only_blocks_history_with_progress_events() {
        let tmp = tempfile::tempdir().unwrap();
        let archive = tmp.path().join("log_2026.12.08_14-00-00");
        let current = tmp.path().join("log_2026.12.09_14-00-00");
        std::fs::create_dir(&archive).unwrap();
        std::fs::create_dir(&current).unwrap();
        let state = archive.join("backend_000.log");
        let broken = "CompleteSelectedProfile ProfileId: abc";
        std::fs::write(&state, format!("{MODE}{PROFILE}{broken}")).unwrap();
        std::fs::write(current.join("application_000.log"), format!("{MODE}{PROFILE}")).unwrap();
        std::fs::write(current.join("notifications_000.log"), DONE).unwrap();
        let scan = || scan_pve_quest_history(tmp.path(), 2026);
        assert_eq!(scan().unwrap().completed_quest_ids, ["cccccccccccccccccccccccc"]);
        assert!(scan_session_since(&archive, GameMode::Unknown, 0).is_err());
        let push = archive.join("notifications_000.log");
        std::fs::write(&push, DONE).unwrap();
        assert_eq!(scan().unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
        std::fs::remove_file(push).unwrap();
        std::fs::write(&state, format!("{MODE}{PROFILE}2026-12-09 15:01:00.000|<--- Response HTTPS, URL: https://gw-pve.example/client/prestige/obtain, responseText: {{\"err\":0}}\n{broken}")).unwrap();
        assert_eq!(scan().unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
    }

    #[test]
    fn history_waits_at_every_identity_marker_split() {
        for (line, pve) in [
            ("CompleteSelectedProfile ProfileId: dddddddddddddddddddddddd", true),
            ("application|Session mode: regular", false),
        ] {
            let root = tempfile::tempdir().unwrap();
            let session = root.path().join("log_2026.12.09_14-00-00");
            std::fs::create_dir(&session).unwrap();
            let state = session.join("application_000.log");
            std::fs::write(&state, format!("{MODE}{PROFILE}")).unwrap();
            let scan = || scan_pve_quests_since(root.path(), 2026, 0);
            assert!(scan().unwrap().profiles.is_empty());
            std::fs::write(session.join("notifications_000.log"), DONE).unwrap();
            append(&state, b"2026-12-09 14:01:00.000|Info|");
            for split in 1..=line.len() {
                append(&state, &line.as_bytes()[split - 1..split]);
                assert_eq!(scan().unwrap_err().kind(), std::io::ErrorKind::WouldBlock,
                    "{}", &line[..split]);
                assert_eq!(scan_session_since(&session, GameMode::Unknown, 0).unwrap_err().kind(),
                    std::io::ErrorKind::WouldBlock, "{}", &line[..split]);
            }
            append(&state, b"\n");
            let result = scan().unwrap();
            if pve {
                assert_eq!(result.profiles.len(), 1);
                assert_eq!(result.profiles[0].profile_id, "dddddddddddddddddddddddd");
                assert_eq!(result.profiles[0].completed_quest_ids, ["cccccccccccccccccccccccc"]);
            } else {
                assert!(result.profiles.is_empty());
                assert!(result.completed_quest_ids.is_empty());
            }
        }
    }

    #[test]
    fn warm_scan_regroups_events_when_profile_or_wipe_changes() {
        let root = tempfile::tempdir().unwrap();
        let session = root.path().join("log_2026.12.09_14-00-00");
        std::fs::create_dir(&session).unwrap();
        let state = session.join("application_000.log");
        let push = session.join("notifications_000.log");
        std::fs::write(&state, format!("{MODE}{PROFILE}")).unwrap();
        std::fs::write(&push, format!("{HEADER}{START}{DONE}")).unwrap();
        let scan = |wipe| scan_pve_quests_since(root.path(), 2026, wipe).unwrap();
        assert_eq!(scan(20261209).profiles.len(), 1);
        assert!(scan(20261210).profiles.is_empty());
        append(&state, b"2026-12-09 14:01:30.000|CompleteSelectedProfile ProfileId: dddddddddddddddddddddddd\n");
        let changed = scan(20261209);
        assert_eq!(changed.profiles.len(), 2);
        let original = changed.profiles.iter().find(|p| p.profile_id == "aaaaaaaaaaaaaaaaaaaaaaaa").unwrap();
        assert_eq!(original.started_quest_ids, ["bbbbbbbbbbbbbbbbbbbbbbbb"]);
        assert!(original.completed_quest_ids.is_empty());
        let later = changed.profiles.iter().find(|p| p.profile_id == "dddddddddddddddddddddddd").unwrap();
        assert_eq!(later.completed_quest_ids, ["cccccccccccccccccccccccc"]);
        assert!(later.started_quest_ids.is_empty());
        assert!(scan_session_since(&session, GameMode::Pve, 0).is_err());
    }

    #[test]
    fn scans_pve_quest_history_and_filters_out_pvp() {
        let tmp = TempDir::new().unwrap();

        // PvE session
        let pve_dir = tmp.path().join("log_2026.12.01_10-00-00_1.0");
        std::fs::create_dir(&pve_dir).unwrap();
        std::fs::write(
            pve_dir.join("2026.12.01_10-00-00_backend_000.log"),
            concat!(
                "2026-12-01 10:00:01.000|Info|backend|URL: https://gw-pve.eft-store.com/client/game/start\n",
                "2026-12-01 10:00:02.000|Info|application|CompleteSelectedProfile ProfileId: aaaaaaaaaaaaaaaaaaaaaaaa\n",
            ),
        )
        .unwrap();
        std::fs::write(
            pve_dir.join("2026.12.01_10-00-00_push-notifications_000.log"),
            concat!(
                "2026-12-01 10:05:00.123|Info|push-notifications|Got notification | ChatMessageReceived\n",
                "{\n  \"message\": { \"type\": 10, \"templateId\": \"5936d90786f7742b1420ba5b start\" }\n}\n",
                "2026-12-01 10:25:00.456|Info|push-notifications|Got notification | ChatMessageReceived\n",
                "{\n  \"message\": { \"type\": 12, \"templateId\": \"5936d90786f7742b1420ba5b done\" }\n}\n",
                "2026-12-01 10:30:00.789|Info|push-notifications|Got notification | ChatMessageReceived\n",
                "{\n  \"message\": { \"type\": 10, \"templateId\": \"5936da9e86f77427654bc54e active\" }\n}\n",
            ),
        )
        .unwrap();

        // PvP session (must be ignored for PvE scan)
        let pvp_dir = tmp.path().join("log_2026.12.02_10-00-00_1.0");
        std::fs::create_dir(&pvp_dir).unwrap();
        std::fs::write(
            pvp_dir.join("2026.12.02_10-00-00_backend_000.log"),
            "2026-12-02 10:00:01.000|Info|backend|URL: https://gw-pvp.eft-store.com/client/game/start\n",
        )
        .unwrap();
        std::fs::write(
            pvp_dir.join("2026.12.02_10-00-00_push-notifications_000.log"),
            "2026-12-02 10:15:00.000|Info|push-notifications|Got notification | ChatMessageReceived\n{\"message\":{\"type\":12,\"templateId\":\"bbbbbbbbbbbbbbbbbbbbbbbb\"}}\n",
        )
        .unwrap();

        let res = scan_pve_quest_history(tmp.path(), 2025).unwrap();
        assert_eq!(res.scanned_sessions, 2);
        assert_eq!(res.pve_sessions, 1);
        assert_eq!(res.completed_quest_ids, vec!["5936d90786f7742b1420ba5b"]);
        assert_eq!(res.started_quest_ids, vec!["5936da9e86f77427654bc54e"]);
    }

    #[test]
    fn sole_profile_heuristic_attributes_earlier_events_and_respects_prestige_reset() {
        let tmp = TempDir::new().unwrap();
        let sess = tmp.path().join("log_2026.12.05_12-00-00_1.0");
        std::fs::create_dir(&sess).unwrap();

        // Quest completed BEFORE profileId log line, then prestige reset, then new quest completed
        std::fs::write(
            sess.join("2026.12.05_12-00-00_push-notifications_000.log"),
            concat!(
                "2026-12-05 12:01:00.000|Info|push-notifications|Got notification | ChatMessageReceived\n",
                "{\"message\":{\"type\":12,\"templateId\":\"111111111111111111111111\"}}\n",
                "2026-12-05 12:10:00.000|Info|push-notifications|Got notification | ChatMessageReceived\n",
                "{\"message\":{\"type\":12,\"templateId\":\"222222222222222222222222\"}}\n",
            ),
        )
        .unwrap();

        std::fs::write(
            sess.join("2026.12.05_12-00-00_backend_000.log"),
            concat!(
                "2026-12-05 12:02:00.000|Info|backend|URL: https://gw-pve.eft-store.com/client/items\n",
                "2026-12-05 12:03:00.000|Info|application|CompleteSelectedProfile ProfileId: cccccccccccccccccccccccc\n",
                "2026-12-05 12:05:00.000|Info|backend|<--- Response HTTPS, URL: https://gw-pve.eft-store.com/client/prestige/obtain, responseText: {\"err\":0}\n",
            ),
        )
        .unwrap();

        let res = scan_pve_quest_history(tmp.path(), 2025).unwrap();
        assert_eq!(res.completed_quest_ids, vec!["222222222222222222222222"]);
        assert_eq!(res.profiles[0].profile_id, "cccccccccccccccccccccccc");
        assert!(scan_pve_quests_since(tmp.path(), 2024, 20261206).unwrap().completed_quest_ids.is_empty());
        assert!(scan_session_since(&sess, GameMode::Unknown, 20261206).unwrap().completed_quest_ids.is_empty());
    }

    #[test]
    fn scans_single_session_with_session_mode_pve_and_failed_cleanup() {
        let tmp = TempDir::new().unwrap();
        let sess = tmp.path().join("log_2026.12.09_14-00-00_1.3.5");
        std::fs::create_dir(&sess).unwrap();

        std::fs::write(
            sess.join("2026.12.09_14-00-00_application_000.log"),
            "2026-12-09 14:00:01.000|1.3.5|Info|application|Session mode: Pve\n",
        )
        .unwrap();
        std::fs::write(
            sess.join("2026.12.09_14-00-00_backend_000.log"),
            "2026-12-09 14:00:02.000|1.3.5|Info|backend|URL: https://gw-pve-04.escapefromtarkov.com/client/items\n",
        )
        .unwrap();
        std::fs::write(
            sess.join("2026.12.09_14-00-00_notifications_000.log"),
            concat!(
                "2026-12-09 14:01:00.000|1.3.5|Info|push-notifications|Got notification | ChatMessageReceived\n",
                "{\"message\":{\"type\":10,\"templateId\":\"aaaaaaaaaaaaaaaaaaaaaaaa\"}}\n",
                "2026-12-09 14:02:00.000|1.3.5|Info|push-notifications|Got notification | ChatMessageReceived\n",
                "{\"message\":{\"type\":11,\"templateId\":\"aaaaaaaaaaaaaaaaaaaaaaaa\"}}\n",
                "2026-12-09 14:03:00.000|1.3.5|Info|push-notifications|Got notification | ChatMessageReceived\n",
                "{\"message\":{\"type\":12,\"templateId\":\"bbbbbbbbbbbbbbbbbbbbbbbb\"}}\n",
                "2026-12-09 14:04:00.000|1.3.5|Info|push-notifications|Got notification | ChatMessageReceived\n",
                "{\"message\":{\"type\":10,\"templateId\":\"cccccccccccccccccccccccc\"}}\n",
            ),
        )
        .unwrap();

        let snap = scan_single_session_quests(&sess, GameMode::Unknown).unwrap();
        assert_eq!(snap.game_mode, GameMode::Pve);
        assert_eq!(snap.completed_quest_ids, vec!["bbbbbbbbbbbbbbbbbbbbbbbb"]);
        assert_eq!(snap.started_quest_ids, vec!["cccccccccccccccccccccccc"]);
        assert_eq!(snap.failed_quest_ids, vec!["aaaaaaaaaaaaaaaaaaaaaaaa"]);
    }
}

