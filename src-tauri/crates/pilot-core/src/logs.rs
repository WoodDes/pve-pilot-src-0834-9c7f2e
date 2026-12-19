use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "UPPERCASE")]
pub enum GameMode {
    Pve,
    Pvp,
    Season,
    Unknown,
}

impl Default for GameMode {
    fn default() -> Self {
        Self::Unknown
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum QuestEventStatus {
    Started,
    Completed,
    Failed,
    Other(String),
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum RaidSide {
    Pmc,
    Scav,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LogParsedEvent {
    ProfileChanged {
        profile_id: String,
    },
    GameModeChanged {
        game_mode: GameMode,
    },
    MapChanged {
        raw_map: String,
        normalized_map: String,
        source: String,
    },
    RaidSideChanged {
        side: RaidSide,
        source: String,
    },
    RaidEnded {
        reason: String,
    },
    QuestUpdated {
        quest_id: String,
        status: QuestEventStatus,
        raw_status: String,
        #[serde(default)]
        day: Option<u32>,
    },
}

#[derive(Debug, Deserialize)]
struct PushNotificationEnvelope {
    message: Option<PushNotificationMessage>,
}

#[derive(Debug, Deserialize)]
struct PushNotificationMessage {
    #[serde(rename = "type")]
    msg_type: Option<serde_json::Value>,
    #[serde(rename = "templateId")]
    template_id: Option<String>,
}

pub fn re_profile_id() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)(?:CompleteSelectedProfile\s+ProfileId:|profileStatus.*?Profileid:\s*)\s*([0-9a-f]{24})",
        )
        .expect("valid profile regex")
    })
}

pub fn re_main_pmc_profile_id() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)(?:CompleteSelectedProfile|PrepareSelectedProfileLocally|Selected?Profile)\s+ProfileId:\s*([0-9a-f]{24})",
        )
        .expect("valid main profile regex")
    })
}

pub fn re_raid_status_profile_id() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)profileStatus.*?Profileid:\s*([0-9a-f]{24})")
            .expect("valid raid status profile regex")
    })
}

pub fn re_inline_side() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\bside["']?\s*[:=]\s*["']?(savage|pmc|bear|usec)\b"#)
            .expect("valid inline side regex")
    })
}

pub fn re_game_mode() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)https://gw-(pvp-season|pve|pvp)(?:-\d+)?\.").expect("valid mode regex")
    })
}

pub fn re_session_mode() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)application\|Session mode:\s*(pve|regular|pvp|season)\b")
            .expect("valid session mode regex")
    })
}

pub fn re_local_raid_end() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)/client/match/(?:local|offline)/end(?:\b|\?)")
            .expect("valid local raid end regex")
    })
}

pub fn re_match_leave() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)/client/match/leave(?:\b|\?)").expect("valid match leave regex")
    })
}

pub fn re_network_raid_end() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)(?:Enter to the 'Disconnect(?:ing)?' state|Exit to the 'Initial' state|Connection closed)",
        )
        .expect("valid network raid end regex")
    })
}

pub fn re_app_raid_end() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\b(?:GameEnded|RaidEnded|StopGame)\b|Time of session:")
            .expect("valid app raid end regex")
    })
}

pub fn parse_game_mode_from_line(line: &str) -> Option<GameMode> {
    if let Some(cap) = re_game_mode().captures(line) {
        if let Some(m) = cap.get(1) {
            return Some(match m.as_str().to_ascii_lowercase().as_str() {
                "pve" => GameMode::Pve,
                "pvp-season" => GameMode::Season,
                _ => GameMode::Pvp,
            });
        }
    }
    if let Some(cap) = re_session_mode().captures(line) {
        if let Some(m) = cap.get(1) {
            return Some(match m.as_str().to_ascii_lowercase().as_str() {
                "pve" => GameMode::Pve,
                "season" => GameMode::Season,
                _ => GameMode::Pvp,
            });
        }
    }
    None
}

pub fn re_location() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)location:\s*(\S+),").expect("valid location regex"))
}

pub fn re_scene_preset() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)path:maps/(\w+)\.bundle").expect("valid scene preset regex"))
}

pub fn re_log_timestamp() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^\d{4}-\d{2}-\d{2} \d{1,2}:\d{1,2}:\d{1,2}\.\d{3}")
            .expect("valid timestamp regex")
    })
}

pub fn re_hex24() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[0-9a-f]{24}$").expect("valid hex24 regex"))
}

/// Maps EFT internal bundle/location identifiers to `tarkov.dev` `normalizedName`.
pub fn normalize_eft_map_id(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "bigmap" | "customs" => Some("customs"),
        "woods" => Some("woods"),
        "shoreline" => Some("shoreline"),
        "rezervbase" | "reserve" => Some("reserve"),
        "interchange" => Some("interchange"),
        "lighthouse" => Some("lighthouse"),
        "tarkovstreets" | "streets-of-tarkov" => Some("streets-of-tarkov"),
        "sandbox" | "sandbox_high" | "sandbox_start" | "ground-zero" => Some("ground-zero"),
        "factory4_day" | "factory4_night" | "factory" => Some("factory"),
        "laboratory" | "lab" | "the-lab" => Some("the-lab"),
        "labyrinth" | "the_labyrinth" | "the-labyrinth" => Some("the-labyrinth"),
        "terminal" => Some("terminal"),
        _ => None,
    }
}

pub fn status_value_to_string(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else if let Some(f) = n.as_f64() {
                format!("{}", f)
            } else {
                n.to_string()
            }
        }
        serde_json::Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

pub fn classify_quest_status(raw_status: &str) -> QuestEventStatus {
    match raw_status.trim() {
        "10" => QuestEventStatus::Started,
        "11" => QuestEventStatus::Failed,
        "12" => QuestEventStatus::Completed,
        other => QuestEventStatus::Other(other.to_string()),
    }
}

const MAX_LOG_LINE_BYTES: usize = 1024 * 1024;
pub const MAX_LOG_JSON_BYTES: usize = 256 * 1024;
const CHECK_BYTES: usize = 128;

pub(crate) fn append_json_line(buf: &mut String, line: &str) -> bool {
    let delimiter = usize::from(!buf.is_empty());
    if buf.len() + delimiter + line.len() > MAX_LOG_JSON_BYTES {
        *buf = String::new();
        return false;
    }
    if delimiter != 0 { buf.push('\n'); }
    buf.push_str(line);
    true
}

#[derive(Debug, PartialEq, Eq)]
pub enum LogRecord<'a> {
    Reset,
    Skipped,
    Line(&'a str),
}

#[cfg(windows)]
fn file_identity(file: &File, meta: &std::fs::Metadata) -> (u64, u128) {
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::fs::MetadataExt;
    #[repr(C)]
    struct FileIdInfo { volume: u64, id: [u8; 16] }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandleEx(handle: *mut std::ffi::c_void, class: i32, info: *mut FileIdInfo, size: u32) -> i32;
    }
    const FILE_ID_INFO: i32 = 18;
    let mut info = FileIdInfo { volume: 0, id: [0; 16] };
    // SAFETY: file owns the handle throughout the call, and the output matches FILE_ID_INFO.
    let ok = unsafe {
        GetFileInformationByHandleEx(file.as_raw_handle(), FILE_ID_INFO, &mut info, std::mem::size_of::<FileIdInfo>() as u32)
    };
    if ok != 0 { (info.volume, u128::from_le_bytes(info.id)) } else { (0, meta.creation_time().into()) }
}

#[cfg(unix)]
fn file_identity(_: &File, meta: &std::fs::Metadata) -> (u64, u128) {
    use std::os::unix::fs::MetadataExt;
    (meta.dev(), meta.ino().into())
}

#[cfg(not(any(unix, windows)))]
fn file_identity(_: &File, _: &std::fs::Metadata) -> (u64, u128) { (0, 0) }

/// Only bytes captured before checking the owner are eligible for delivery.
pub struct LogReadBoundary {
    identity: (u64, u128),
    reset: bool,
    start: u64,
    bytes: Vec<u8>,
    remaining: u64,
}

impl LogReadBoundary {
    pub fn capture(path: &Path, cursor: &LogFileCursor, budget: &mut usize) -> std::io::Result<Self> {
        let mut file = File::open(path)?;
        let meta = file.metadata()?;
        let identity = file_identity(&file, &meta);
        let reset = cursor.needs_reset(&mut file, meta.len(), identity)?;
        let start = if reset { 0 } else { cursor.offset };
        let unread = meta.len() - start;
        let size = unread.min(*budget as u64) as usize;
        let mut bytes = vec![0; size];
        if size != 0 {
            file.seek(SeekFrom::Start(start))?;
            file.read_exact(&mut bytes)?;
        }
        *budget -= size;
        Ok(Self { identity, reset, start, bytes, remaining: unread - size as u64 })
    }

    pub fn remaining(&self) -> u64 { self.remaining }

    fn matches(&self, file: &mut File, id: (u64, u128), reset: bool, offset: u64) -> std::io::Result<bool> {
        if self.identity != id || self.reset != reset || (!reset && self.start != offset) {
            return Ok(false);
        }
        if self.bytes.is_empty() { return Ok(true); }
        // Validate the entire unread batch before the first callback. A rewrite
        // can preserve both ends of the file and change just one quest ID.
        file.seek(SeekFrom::Start(self.start))?;
        let mut buf = vec![0; self.bytes.len().min(64 * 1024)];
        for part in self.bytes.chunks(buf.len()) {
            let slice = &mut buf[..part.len()];
            file.read_exact(slice)?;
            if slice != part { return Ok(false); }
        }
        Ok(true)
    }
}

/// Offset includes the unfinished line. Only complete records reach consumers.
#[derive(Debug, Default, Clone)]
pub struct LogFileCursor {
    pub offset: u64,
    identity: Option<(u64, u128)>,
    prefix: Vec<u8>,
    checkpoint: Vec<u8>,
    partial: Vec<u8>,
    skipping: bool,
}

impl LogFileCursor {
    /// A partial record must never supply identity, even if its first 24 digits
    /// already look valid. Other unfinished records do not block quest delivery.
    pub fn has_pending_identity(&self) -> bool {
        if self.partial.is_empty() { return false; }
        const MARKERS: &[&str] = &[
            "CompleteSelectedProfile", "profileStatus", "ProfileId:",
            "application|Session mode:", "Session mode:", "https://gw-",
        ];
        static MARKER: OnceLock<regex::bytes::Regex> = OnceLock::new();
        let complete = MARKER.get_or_init(|| {
            let alternatives = MARKERS.iter().map(|m| regex::escape(m)).collect::<Vec<_>>();
            regex::bytes::Regex::new(&format!("(?i-u){}", alternatives.join("|")))
                .expect("valid partial identity regex")
        });
        if complete.is_match(&self.partial) { return true; }
        // Only a suffix can grow into a marker. Check even one byte at the
        // start of a token, without matching the last letter of an unrelated word.
        MARKERS.iter().any(|marker| {
            let max = self.partial.len().min(marker.len() - 1);
            (1..=max).any(|len| {
                let start = self.partial.len() - len;
                (start == 0 || !self.partial[start - 1].is_ascii_alphanumeric())
                    && self.partial[start..].eq_ignore_ascii_case(&marker.as_bytes()[..len])
            })
        })
    }

    pub fn at_end(path: &Path) -> std::io::Result<Self> {
        let mut file = File::open(path)?;
        let meta = file.metadata()?;
        // Only the final (possibly split UTF-8) line is relevant on attachment.
        let offset = meta.len().saturating_sub((MAX_LOG_LINE_BYTES + 2) as u64);
        let mut cursor = Self {
            offset,
            identity: Some(file_identity(&file, &meta)),
            skipping: offset > 0,
            ..Self::default()
        };
        if offset > 0 {
            // The bounded tail scan skips the start of a large file.
            cursor.prefix.resize(CHECK_BYTES, 0);
            file.read_exact(&mut cursor.prefix)?;
        }
        file.seek(SeekFrom::Start(offset))?;
        cursor.consume(&mut file, meta.len(), |_| {})?;
        Ok(cursor)
    }

    fn needs_reset(&self, file: &mut File, len: u64, id: (u64, u128)) -> std::io::Result<bool> {
        let mut reset = len < self.offset || self.identity.is_some_and(|old| old != id);
        // For short files the checkpoint already covers the entire consumed prefix.
        if !reset && self.offset > CHECK_BYTES as u64 {
            let mut bytes = [0; CHECK_BYTES];
            file.rewind()?;
            file.read_exact(&mut bytes)?;
            reset = bytes[..] != self.prefix;
        }
        if !reset && !self.checkpoint.is_empty() {
            // Truncate-and-regrow on the same handle may cross the old offset between polls.
            let len = self.checkpoint.len();
            let mut bytes = [0; CHECK_BYTES];
            file.seek(SeekFrom::Start(self.offset - len as u64))?;
            file.read_exact(&mut bytes[..len])?;
            reset = bytes[..len] != self.checkpoint;
        }
        Ok(reset)
    }

    /// Check the same rotation and rewrite boundaries as visit_new, without
    /// advancing the notification cursor while the owner is uncertain.
    pub fn has_unread(&self, path: &Path) -> std::io::Result<bool> {
        let mut file = File::open(path)?;
        let meta = file.metadata()?;
        if meta.len() == 0 { return Ok(false); }
        if meta.len() != self.offset { return Ok(true); }
        let id = file_identity(&file, &meta);
        self.needs_reset(&mut file, meta.len(), id)
    }

    pub fn visit_new(&mut self, path: &Path, visit: impl FnMut(LogRecord<'_>)) -> std::io::Result<()> {
        self.visit_through(path, None, visit)
    }

    pub fn visit_through(&mut self, path: &Path, boundary: Option<LogReadBoundary>,
        mut visit: impl FnMut(LogRecord<'_>)) -> std::io::Result<()> {
        let mut file = File::open(path)?;
        let meta = file.metadata()?;
        let id = file_identity(&file, &meta);
        let reset = self.needs_reset(&mut file, meta.len(), id)?;
        if let Some(batch) = &boundary {
            if !batch.matches(&mut file, id, reset, self.offset)? {
                return Err(std::io::Error::new(std::io::ErrorKind::WouldBlock,
                    "Файл уведомлений сменился во время проверки профиля"));
            }
        }
        if reset {
            *self = Self::default();
            visit(LogRecord::Reset);
        }
        self.identity = Some(id);
        if let Some(batch) = boundary {
            // Callbacks may themselves race another write. Parse the snapshot.
            let end = self.offset + batch.bytes.len() as u64;
            return self.consume(&mut batch.bytes.as_slice(), end, visit);
        }
        file.seek(SeekFrom::Start(self.offset))?;
        self.consume(&mut file, meta.len(), visit)
    }

    fn consume(&mut self, file: &mut impl Read, end: u64, mut visit: impl FnMut(LogRecord<'_>)) -> std::io::Result<()> {
        if self.offset == end { return Ok(()); }
        let mut buf = vec![0; 64 * 1024];
        while self.offset < end {
            let count = (end - self.offset).min(buf.len() as u64) as usize;
            let n = file.read(&mut buf[..count])?;
            if n == 0 {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    "Лог усечён во время чтения",
                ));
            }
            let add = (CHECK_BYTES - self.prefix.len()).min(n);
            self.prefix.extend_from_slice(&buf[..add]);
            let keep = CHECK_BYTES.saturating_sub(n).min(self.checkpoint.len());
            self.checkpoint.drain(..self.checkpoint.len() - keep);
            self.checkpoint.extend_from_slice(&buf[n.saturating_sub(CHECK_BYTES)..n]);
            self.offset += n as u64;
            for chunk in buf[..n].split_inclusive(|&byte| byte == b'\n') {
                let line = chunk.strip_suffix(b"\n");
                let bytes = line.unwrap_or(chunk);
                if !self.skipping {
                    if self.partial.len() + bytes.len() > MAX_LOG_LINE_BYTES + 1 {
                        self.partial.clear();
                        self.skipping = true;
                    } else {
                        self.partial.extend_from_slice(bytes);
                    }
                }
                if line.is_some() {
                    let raw = self.partial.strip_suffix(b"\r").unwrap_or(&self.partial);
                    if self.skipping || raw.len() > MAX_LOG_LINE_BYTES {
                        visit(LogRecord::Skipped);
                    } else {
                        visit(LogRecord::Line(&String::from_utf8_lossy(raw)));
                    }
                    self.partial.clear();
                    self.skipping = false;
                }
            }
        }
        // A single large record should not leave every idle cursor holding a MiB.
        if self.partial.capacity() > 8192 { self.partial.shrink_to_fit(); }
        Ok(())
    }
}

fn parse_log_timestamp_ms(line: &str) -> Option<i64> {
    let prefix = re_log_timestamp().find(line)?.as_str();
    chrono::NaiveDateTime::parse_from_str(prefix, "%Y-%m-%d %H:%M:%S%.3f")
        .ok()
        .map(|dt| dt.and_utc().timestamp_millis())
}

fn find_side_in_json(val: &serde_json::Value) -> Option<RaidSide> {
    if let Some(obj) = val.as_object() {
        if let Some(rs) = obj.get("raidSettings") {
            if let Some(side) = find_side_in_json(rs) {
                return Some(side);
            }
        }
        if let Some(s) = obj.get("side").and_then(|v| v.as_str()) {
            let low = s.trim().to_ascii_lowercase();
            if low == "savage" || low == "scav" {
                return Some(RaidSide::Scav);
            }
            if matches!(low.as_str(), "pmc" | "bear" | "usec") {
                return Some(RaidSide::Pmc);
            }
        }
        for v in obj.values() {
            if let Some(found) = find_side_in_json(v) {
                return Some(found);
            }
        }
    } else if let Some(arr) = val.as_array() {
        for v in arr {
            if let Some(found) = find_side_in_json(v) {
                return Some(found);
            }
        }
    }
    None
}

pub fn re_local_raid_start() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)/client/match/(?:local|offline)/start(?:\b|\?)")
            .expect("valid local raid start regex")
    })
}

/// Stateful line parser supporting multi-line `ChatMessageReceived` and `GroupMatchRaidSettings` JSON payloads.
#[derive(Debug, Default, Clone)]
pub struct EftLogStreamParser {
    discarding_payload: bool,
    collecting_quest_json: bool,
    quest_json_buf: String,
    quest_day: Option<u32>,
    collecting_group_settings_json: bool,
    group_settings_buf: String,
    main_pmc_profile_id: Option<String>,
    last_game_starting_ms: Option<i64>,
    current_raid_side: RaidSide,
}

impl EftLogStreamParser {
    pub fn has_pending_quest(&self) -> bool {
        self.collecting_quest_json
    }

    fn emit_raid_side(&mut self, out: &mut Vec<LogParsedEvent>, side: RaidSide, source: &str) {
        if side != RaidSide::Unknown && self.current_raid_side != side {
            self.current_raid_side = side;
            out.push(LogParsedEvent::RaidSideChanged {
                side,
                source: source.to_string(),
            });
        }
    }

    pub fn push_lines(&mut self, lines: &[String]) -> Vec<LogParsedEvent> {
        self.parse_lines(lines.iter().map(String::as_str))
    }

    pub fn push_record(&mut self, record: LogRecord<'_>) -> Vec<LogParsedEvent> {
        match record {
            LogRecord::Line(line) => return self.parse_lines(std::iter::once(line)),
            LogRecord::Reset => *self = Self::default(),
            LogRecord::Skipped => {
                self.discarding_payload |= self.collecting_quest_json || self.collecting_group_settings_json;
                self.collecting_group_settings_json = false;
                self.group_settings_buf.clear();
                self.collecting_quest_json = false;
                self.quest_json_buf.clear();
            }
        }
        Vec::new()
    }

    fn parse_lines<'a>(&mut self, lines: impl Iterator<Item = &'a str>) -> Vec<LogParsedEvent> {
        let mut out = Vec::new();

        for line in lines {
            if self.discarding_payload {
                if !re_log_timestamp().is_match(line) && !line.starts_with("Got notification |")
                    && !line.starts_with("application|") && !line.starts_with("backend|") {
                    continue;
                }
                self.discarding_payload = false;
            }
            if self.collecting_quest_json {
                if re_log_timestamp().is_match(line) {
                    self.flush_quest_json(&mut out);
                } else {
                    if !append_json_line(&mut self.quest_json_buf, line) {
                        self.collecting_quest_json = false;
                        self.discarding_payload = true;
                    } else if line.trim_end().ends_with('}') {
                        self.try_complete_quest_json(&mut out);
                    }
                    continue;
                }
            }

            if self.collecting_group_settings_json {
                if re_log_timestamp().is_match(line) {
                    self.flush_group_settings_json(&mut out);
                } else {
                    if !append_json_line(&mut self.group_settings_buf, line) {
                        self.collecting_group_settings_json = false;
                        self.discarding_payload = true;
                    } else if line.trim_end().ends_with('}') {
                        self.try_complete_group_settings_json(&mut out);
                    }
                    continue;
                }
            }

            if line.is_empty() {
                continue;
            }

            if let Some(cap) = re_main_pmc_profile_id().captures(line) {
                if let Some(m) = cap.get(1) {
                    self.main_pmc_profile_id = Some(m.as_str().to_ascii_lowercase());
                }
            }

            if let Some(cap) = re_profile_id().captures(line) {
                if let Some(m) = cap.get(1) {
                    out.push(LogParsedEvent::ProfileChanged {
                        profile_id: m.as_str().to_ascii_lowercase(),
                    });
                }
            }

            if let Some(gm) = parse_game_mode_from_line(line) {
                out.push(LogParsedEvent::GameModeChanged { game_mode: gm });
            }

            if line.contains("Got notification | GroupMatchRaidSettings") {
                self.collecting_group_settings_json = true;
                self.group_settings_buf.clear();
                if let Some(pos) = line.find('{') {
                    if append_json_line(&mut self.group_settings_buf, &line[pos..]) {
                        self.try_complete_group_settings_json(&mut out);
                    } else {
                        self.collecting_group_settings_json = false;
                        self.discarding_payload = true;
                    }
                }
                continue;
            }

            if line.contains("application|TRACE-NetworkGameCreate profileStatus") {
                if let (Some(main_id), Some(cap)) = (
                    self.main_pmc_profile_id.clone(),
                    re_raid_status_profile_id().captures(line),
                ) {
                    if let Some(m) = cap.get(1) {
                        let raid_pid = m.as_str().to_ascii_lowercase();
                        let detected = if raid_pid == main_id {
                            RaidSide::Pmc
                        } else {
                            RaidSide::Scav
                        };
                        self.emit_raid_side(&mut out, detected, "ProfileIdCompare");
                    }
                }
                if let Some(cap) = re_location().captures(line) {
                    if let Some(m) = cap.get(1) {
                        let raw = m.as_str().to_ascii_lowercase();
                        if let Some(norm) = normalize_eft_map_id(&raw) {
                            out.push(LogParsedEvent::MapChanged {
                                raw_map: raw,
                                normalized_map: norm.to_string(),
                                source: "NetworkGameCreate".into(),
                            });
                        }
                    }
                }
                continue;
            }

            if line.contains("application|scene preset") {
                if let Some(cap) = re_scene_preset().captures(line) {
                    if let Some(m) = cap.get(1) {
                        let raw = m.as_str().to_ascii_lowercase();
                        if let Some(norm) = normalize_eft_map_id(&raw) {
                            out.push(LogParsedEvent::MapChanged {
                                raw_map: raw,
                                normalized_map: norm.to_string(),
                                source: "ScenePreset".into(),
                            });
                        }
                    }
                }
                continue;
            }

            if line.contains("application|GameStarting") {
                self.last_game_starting_ms = parse_log_timestamp_ms(line);
                continue;
            }

            if line.contains("application|GameStarted") {
                if self.current_raid_side == RaidSide::Unknown {
                    let started_ms = parse_log_timestamp_ms(line);
                    let detected = match (self.last_game_starting_ms, started_ms) {
                        (Some(t0), Some(t1)) if t1.saturating_sub(t0) > 3000 => RaidSide::Pmc,
                        _ => RaidSide::Scav,
                    };
                    self.emit_raid_side(&mut out, detected, "StartCountdownTiming");
                }
                continue;
            }

            if line.contains("backend|") && line.contains("Request HTTPS") {
                if re_local_raid_start().is_match(line) {
                    self.emit_raid_side(&mut out, RaidSide::Pmc, "LocalPvEStart");
                    continue;
                }
                if re_local_raid_end().is_match(line) {
                    self.current_raid_side = RaidSide::Unknown;
                    self.last_game_starting_ms = None;
                    out.push(LogParsedEvent::RaidEnded {
                        reason: "LocalRaidEnd".into(),
                    });
                    continue;
                }
                if re_match_leave().is_match(line) {
                    self.current_raid_side = RaidSide::Unknown;
                    self.last_game_starting_ms = None;
                    out.push(LogParsedEvent::RaidEnded {
                        reason: "MatchCancelled".into(),
                    });
                    continue;
                }
            }

            if line.contains("network-connection|") && re_network_raid_end().is_match(line) {
                self.current_raid_side = RaidSide::Unknown;
                self.last_game_starting_ms = None;
                out.push(LogParsedEvent::RaidEnded {
                    reason: "NetworkDisconnect".into(),
                });
                continue;
            }

            if line.contains("application|") && re_app_raid_end().is_match(line) {
                self.current_raid_side = RaidSide::Unknown;
                self.last_game_starting_ms = None;
                out.push(LogParsedEvent::RaidEnded {
                    reason: "ApplicationRaidEnd".into(),
                });
                continue;
            }

            if line.contains("Got notification | ChatMessageReceived") {
                self.collecting_quest_json = true;
                self.quest_day = crate::history::parse_log_time(line).map(crate::history::date_key);
                self.quest_json_buf.clear();
                continue;
            }

            if self.current_raid_side == RaidSide::Unknown {
                if let Some(cap) = re_inline_side().captures(line) {
                    if let Some(m) = cap.get(1) {
                        let s = m.as_str().to_ascii_lowercase();
                        let side = if s == "savage" {
                            RaidSide::Scav
                        } else {
                            RaidSide::Pmc
                        };
                        self.emit_raid_side(&mut out, side, "InlineSide");
                    }
                }
            }
        }

        out
    }

    pub fn flush(&mut self) -> Vec<LogParsedEvent> {
        let mut out = Vec::new();
        if self.collecting_quest_json {
            self.flush_quest_json(&mut out);
        }
        if self.collecting_group_settings_json {
            self.flush_group_settings_json(&mut out);
        }
        out
    }

    fn try_complete_group_settings_json(&mut self, out: &mut Vec<LogParsedEvent>) -> bool {
        let trimmed = self.group_settings_buf.trim();
        if trimmed.is_empty() {
            return false;
        }
        if serde_json::from_str::<serde_json::Value>(trimmed).is_ok() {
            self.flush_group_settings_json(out);
            return true;
        }
        false
    }

    fn flush_group_settings_json(&mut self, out: &mut Vec<LogParsedEvent>) {
        self.collecting_group_settings_json = false;
        let trimmed = self.group_settings_buf.trim().to_string();
        self.group_settings_buf.clear();
        if trimmed.is_empty() {
            return;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&trimmed) else {
            return;
        };
        if let Some(side) = find_side_in_json(&val) {
            self.emit_raid_side(out, side, "GroupMatchRaidSettings");
        }
    }

    fn try_complete_quest_json(&mut self, out: &mut Vec<LogParsedEvent>) -> bool {
        let trimmed = self.quest_json_buf.trim();
        if trimmed.is_empty() {
            return false;
        }
        if serde_json::from_str::<PushNotificationEnvelope>(trimmed).is_ok() {
            self.flush_quest_json(out);
            return true;
        }
        false
    }

    fn flush_quest_json(&mut self, out: &mut Vec<LogParsedEvent>) {
        self.collecting_quest_json = false;
        let trimmed = self.quest_json_buf.trim().to_string();
        self.quest_json_buf.clear();

        if trimmed.is_empty() {
            return;
        }
        let Ok(env) = serde_json::from_str::<PushNotificationEnvelope>(&trimmed) else {
            return;
        };
        let Some(msg) = env.message else {
            return;
        };
        let (Some(msg_type), Some(template_id)) = (msg.msg_type, msg.template_id) else {
            return;
        };

        let first_token = template_id
            .split_whitespace()
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();

        if first_token.is_empty() || !re_hex24().is_match(&first_token) {
            return;
        }

        let raw_status = status_value_to_string(&msg_type);
        let status = classify_quest_status(&raw_status);
        out.push(LogParsedEvent::QuestUpdated {
            quest_id: first_token,
            status,
            raw_status,
            day: self.quest_day,
        });
    }
}

pub fn scan_profile_state_from_file(path: &Path) -> (Option<String>, GameMode, bool) {
    read_initial_profile(path).map(|(_, state)| state).unwrap_or((None, GameMode::Unknown, true))
}

/// Use the exact position scanned for identity so concurrent appends remain visible.
pub fn read_initial_profile(path: &Path) -> std::io::Result<(LogFileCursor, (Option<String>, GameMode, bool))> {
    let mut cursor = LogFileCursor::default();
    let mut profile_id = None;
    let mut mode = GameMode::Unknown;
    let mut mixed = false;
    cursor.visit_new(path, |record| {
        let LogRecord::Line(line) = record else { return };
        if let Some(cap) = re_profile_id().captures(line) {
            if let Some(m) = cap.get(1) {
                let id = m.as_str().to_ascii_lowercase();
                mixed |= profile_id.as_ref().is_some_and(|prior| prior != &id);
                profile_id = Some(id);
            }
        }
        if let Some(gm) = parse_game_mode_from_line(line) {
            mixed |= mode != GameMode::Unknown && mode != gm;
            mode = gm;
        }
    })?;
    Ok((cursor, (profile_id, mode, mixed)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn parses_pve_game_mode_and_both_map_triggers() {
        let mut parser = EftLogStreamParser::default();
        let lines = vec![
            "2026-12-07 18:00:01.100|0.16.0|Info|backend|---> Request HTTPS, URL: https://gw-pve.eft-store.com/client/items".into(),
            "2026-12-07 18:00:02.200|0.16.0|Info|application|CompleteSelectedProfile ProfileId: 660123456789abcdef012345".into(),
            "2026-12-07 18:01:00.000|0.16.0|Info|application|scene preset path:maps/bigmap.bundle loaded".into(),
            "2026-12-07 18:10:00.000|0.16.0|Info|application|TRACE-NetworkGameCreate profileStatus Profileid: 660123456789abcdef012345, location: tarkovstreets, status: Matching".into(),
            "2026-12-07 18:15:00.000|0.16.0|Info|application|scene preset path:maps/hideout.bundle".into(),
        ];

        let events = parser.push_lines(&lines);
        assert!(events.contains(&LogParsedEvent::GameModeChanged {
            game_mode: GameMode::Pve
        }));
        assert!(events.contains(&LogParsedEvent::ProfileChanged {
            profile_id: "660123456789abcdef012345".into()
        }));
        assert!(events.contains(&LogParsedEvent::MapChanged {
            raw_map: "bigmap".into(),
            normalized_map: "customs".into(),
            source: "ScenePreset".into(),
        }));
        assert!(events.contains(&LogParsedEvent::MapChanged {
            raw_map: "tarkovstreets".into(),
            normalized_map: "streets-of-tarkov".into(),
            source: "NetworkGameCreate".into(),
        }));
        // hideout is intentionally not mapped to a raid map
        assert!(!events.iter().any(|e| matches!(e, LogParsedEvent::MapChanged { raw_map, .. } if raw_map == "hideout")));
    }

    #[test]
    fn parses_sharded_pve_gateway_session_mode_and_raid_end_lines() {
        let mut parser = EftLogStreamParser::default();
        let lines = vec![
            "2026-12-09 10:00:00.000|1.3.5|Info|application|Session mode: Pve".into(),
            "2026-12-09 10:15:00.000|1.3.5|Info|backend|---> Request HTTPS, id [178]: URL: https://gw-pve-04.escapefromtarkov.com/client/match/local/end?retry=1".into(),
            "2026-12-09 10:16:00.000|1.3.5|Info|backend|---> Request HTTPS, id [179]: URL: https://gw-pve-03.escapefromtarkov.com/client/match/offline/end".into(),
            "2026-12-09 10:17:00.000|1.3.5|Info|network-connection|Exit to the 'Initial' state".into(),
            "2026-12-09 10:18:00.000|1.3.5|Info|application|GameEnded".into(),
            // Menu requests must NOT trigger RaidEnded:
            "2026-12-09 10:19:00.000|1.3.5|Info|backend|---> Request HTTPS, id [180]: URL: https://gw-pve-04.escapefromtarkov.com/client/match/group/exit_from_menu".into(),
            "2026-12-09 10:20:00.000|1.3.5|Info|backend|---> Request HTTPS, id [181]: URL: https://gw-pve-04.escapefromtarkov.com/client/game/profile/list".into(),
        ];

        let events = parser.push_lines(&lines);
        let pve_modes = events
            .iter()
            .filter(|e| matches!(e, LogParsedEvent::GameModeChanged { game_mode: GameMode::Pve }))
            .count();
        assert!(pve_modes >= 4, "expected Session mode + gw-pve-04 + gw-pve-03 to detect Pve");

        let raid_ends: Vec<&str> = events
            .iter()
            .filter_map(|e| match e {
                LogParsedEvent::RaidEnded { reason } => Some(reason.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(
            raid_ends,
            vec![
                "LocalRaidEnd",
                "LocalRaidEnd",
                "NetworkDisconnect",
                "ApplicationRaidEnd"
            ]
        );
    }

    #[test]
    fn parses_multiline_quest_notification_across_ticks() {
        let mut parser = EftLogStreamParser::default();
        let tick1 = vec![
            "2026-12-07 18:20:00.123|0.16.0|Info|push-notifications|Got notification | ChatMessageReceived".into(),
            "{".into(),
            "  \"message\": {".into(),
        ];
        let tick2 = vec![
            "    \"type\": 12,".into(),
            "    \"templateId\": \"5936d90786f7742b1420ba5b successMessageText\"".into(),
            "  }".into(),
            "}".into(),
        ];

        let e1 = parser.push_lines(&tick1);
        assert!(e1.is_empty(), "incomplete JSON must wait for next tick");

        let e2 = parser.push_lines(&tick2);
        assert_eq!(
            e2,
            vec![LogParsedEvent::QuestUpdated {
                quest_id: "5936d90786f7742b1420ba5b".into(),
                status: QuestEventStatus::Completed,
                raw_status: "12".into(),
                day: Some(20261207),
            }]
        );
    }

    fn assert_records(cursor: &mut LogFileCursor, path: &Path, expected: &[LogRecord<'_>]) {
        let mut records = expected.iter();
        cursor
            .visit_new(path, |record| assert_eq!(Some(&record), records.next()))
            .unwrap();
        assert_eq!(records.next(), None);
    }

    #[test]
    fn cursor_waits_for_newline_and_handles_truncation() {
        use LogRecord::{Line, Reset};
        let dir = tempdir().unwrap();
        let path = dir.path().join("application.log");
        let mut tmp = File::create(&path).unwrap();
        tmp.write_all(b"line1\r\n\npartial\xd0").unwrap();

        let mut cursor = LogFileCursor::default();
        let mut tail = LogFileCursor::at_end(&path).unwrap();
        assert_records(&mut cursor, &path, &[Line("line1"), Line("")]);
        assert_records(&mut tail, &path, &[]);
        tmp.write_all(b"\x96\r").unwrap();
        assert_records(&mut cursor, &path, &[]);
        tmp.write_all(b"\ninvalid\xff\nunfinished").unwrap();
        for reader in [&mut cursor, &mut tail] {
            assert_records(reader, &path, &[Line("partialЖ"), Line("invalid�")]);
            assert_records(reader, &path, &[]);
        }
        std::fs::write(&path, "fresh\n").unwrap();
        assert_records(&mut cursor, &path, &[Reset, Line("fresh")]);
        std::fs::write(&path, "").unwrap();
        assert_records(&mut cursor, &path, &[Reset]);
    }

    #[test]
    fn cursor_replays_same_length_rewrite() {
        use LogRecord::{Line, Reset};
        let dir = tempdir().unwrap();
        let path = dir.path().join("application.log");
        std::fs::write(&path, "old\n").unwrap();
        let mut cursor = LogFileCursor::at_end(&path).unwrap();
        std::fs::write(&path, "new\n").unwrap();
        assert_records(&mut cursor, &path, &[Reset, Line("new")]);
        std::fs::write(&path, "larger\n").unwrap();
        assert_records(&mut cursor, &path, &[Reset, Line("larger")]);

        // Only file identity distinguishes this rotation from a normal append.
        let next = dir.path().join("next.log");
        std::fs::write(&next, "larger\nextra\n").unwrap();
        std::fs::rename(&path, dir.path().join("old.log")).unwrap();
        std::fs::rename(next, &path).unwrap();
        assert_records(&mut cursor, &path, &[Reset, Line("larger"), Line("extra")]);
    }

    #[test]
    fn cursor_replays_profile_rewrite_with_identical_tail() {
        use LogRecord::{Line, Reset};
        let dir = tempdir().unwrap();
        let path = dir.path().join("application.log");
        let mut file = File::create(&path).unwrap();
        let old = "CompleteSelectedProfile ProfileId: aaaaaaaaaaaaaaaaaaaaaaaa";
        let new = "CompleteSelectedProfile ProfileId: bbbbbbbbbbbbbbbbbbbbbbbb";
        // Force at_end to start beyond the first line.
        let tail = "x".repeat(MAX_LOG_LINE_BYTES);
        writeln!(file, "{old}\n{tail}\nend").unwrap();
        let mut cursor = LogFileCursor::default();
        assert_records(&mut cursor, &path, &[Line(old), Line(&tail), Line("end")]);
        let mut attached = LogFileCursor::at_end(&path).unwrap();

        file.rewind().unwrap();
        writeln!(file, "{new}\n{tail}\nend").unwrap();
        assert_eq!(file.metadata().unwrap().len(), cursor.offset);
        for reader in [&mut cursor, &mut attached] {
            assert_records(reader, &path, &[Reset, Line(new), Line(&tail), Line("end")]);
            assert_records(reader, &path, &[]);
        }
    }

    #[test]
    fn cursor_ignores_touch_and_emits_only_new_lines_across_checkpoint_boundary() {
        use LogRecord::Line;
        let dir = tempdir().unwrap();
        let path = dir.path().join("application.log");
        let mut file = File::create(&path).unwrap();
        writeln!(file, "one").unwrap();
        let mut cursor = LogFileCursor::at_end(&path).unwrap();
        writeln!(file, "two").unwrap();
        assert_records(&mut cursor, &path, &[Line("two")]);
        let line = "x".repeat(CHECK_BYTES);
        writeln!(file, "{line}").unwrap();
        assert_records(&mut cursor, &path, &[Line(&line)]);
        file.set_modified(std::time::SystemTime::UNIX_EPOCH).unwrap();
        assert_records(&mut cursor, &path, &[]);
        writeln!(file, "three").unwrap();
        assert_records(&mut cursor, &path, &[Line("three")]);
    }

    #[test]
    fn cursor_reports_unexpected_eof_and_resets_after_mid_read_truncation() {
        use LogRecord::{Line, Reset};
        let dir = tempdir().unwrap();
        let path = dir.path().join("application.log");
        std::fs::write(&path, format!("old\n{}\n", "x".repeat(64 * 1024))).unwrap();
        let mut cursor = LogFileCursor::default();
        let err = cursor.visit_new(&path, |record| {
            assert_eq!(record, Line("old"));
            std::fs::write(&path, "new\n").unwrap();
        }).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::UnexpectedEof);
        assert_records(&mut cursor, &path, &[Reset, Line("new")]);
        assert_records(&mut cursor, &path, &[]);
    }

    #[test]
    fn cursor_stops_at_initial_eof_even_if_callback_appends() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("application.log");
        let mut tmp = File::create(&path).unwrap();
        writeln!(tmp, "one").unwrap();
        let mut cursor = LogFileCursor::default();
        let mut seen = 0;
        cursor.visit_new(&path, |record| {
            assert_eq!(record, LogRecord::Line("one"));
            seen += 1;
            writeln!(tmp, "two").unwrap();
        }).unwrap();
        assert_eq!(seen, 1);
        assert_records(&mut cursor, &path, &[LogRecord::Line("two")]);
    }

    #[test]
    fn oversized_tail_advances_without_growing_or_emitting_a_suffix() {
        use LogRecord::{Line, Skipped};
        let dir = tempdir().unwrap();
        let path = dir.path().join("application.log");
        let mut tmp = File::create(&path).unwrap();
        let limit = "x".repeat(MAX_LOG_LINE_BYTES);
        write!(tmp, "{limit}\r\n{limit}{limit}").unwrap();
        let mut cursor = LogFileCursor::default();
        assert_records(&mut cursor, &path, &[Line(&limit)]);
        let mut tail = LogFileCursor::at_end(&path).unwrap();
        for reader in [&mut cursor, &mut tail] {
            assert_eq!(reader.offset, tmp.metadata().unwrap().len());
            assert!(reader.partial.is_empty());
            assert_records(reader, &path, &[]);
        }
        write!(tmp, "suffix\nnext\n").unwrap();
        for reader in [&mut cursor, &mut tail] {
            assert_records(reader, &path, &[Skipped, Line("next")]);
        }
    }

    #[test]
    fn oversized_quest_payload_is_discarded_before_next_event() {
        let mut parser = EftLogStreamParser::default();
        let events = parser.push_lines(&[
            "Got notification | ChatMessageReceived".into(),
            "{".into(),
            " ".repeat(MAX_LOG_JSON_BYTES),
            r#""message":{"type":12,"templateId":"5936d90786f7742b1420ba5b"}}"#.into(),
            "application|Session mode: Pve".into(),
        ]);
        assert_eq!(events, [LogParsedEvent::GameModeChanged { game_mode: GameMode::Pve }]);
    }

    #[test]
    fn consecutive_skipped_lines_cannot_resume_a_discarded_payload() {
        use LogRecord::{Line, Skipped};
        let mut parser = EftLogStreamParser::default();
        let mut events = Vec::new();
        for record in [
            Line("Got notification | GroupMatchRaidSettings"),
            Line("{"),
            Skipped,
            Skipped,
            Line(r#""side":"Savage"}"#),
            Line(r#"Got notification | GroupMatchRaidSettings {"side":"Usec"}"#),
        ] {
            events.extend(parser.push_record(record));
        }
        assert_eq!(events, [LogParsedEvent::RaidSideChanged {
            side: RaidSide::Pmc, source: "GroupMatchRaidSettings".into(),
        }]);
    }

    #[test]
    fn oversized_group_payload_is_discarded_inline_and_across_lines() {
        let header = "Got notification | GroupMatchRaidSettings";
        let large = " ".repeat(MAX_LOG_JSON_BYTES);
        for input in [
            vec![format!(r#"{header} {{{large}"side":"Savage"}}"#)],
            vec![header.into(), "{".into(), large, r#""side":"Savage"}"#.into()],
        ] {
            let mut parser = EftLogStreamParser::default();
            assert!(parser.push_lines(&input).is_empty());
            assert_eq!(parser.push_lines(&[format!(r#"{header} {{"side":"Usec"}}"#)]), [
                LogParsedEvent::RaidSideChanged { side: RaidSide::Pmc, source: "GroupMatchRaidSettings".into() },
            ]);
        }
    }

    #[test]
    fn normalizes_all_known_eft_map_names() {
        assert_eq!(normalize_eft_map_id("bigmap"), Some("customs"));
        assert_eq!(normalize_eft_map_id("Sandbox_high"), Some("ground-zero"));
        assert_eq!(normalize_eft_map_id("factory4_night"), Some("factory"));
        assert_eq!(normalize_eft_map_id("rezervbase"), Some("reserve"));
        assert_eq!(normalize_eft_map_id("laboratory"), Some("the-lab"));
        assert_eq!(normalize_eft_map_id("Labyrinth"), Some("the-labyrinth"));
        assert_eq!(normalize_eft_map_id("terminal"), Some("terminal"));
        assert_eq!(normalize_eft_map_id("hideout"), None);
    }

    #[test]
    fn classifies_quest_status_codes_and_string_types() {
        assert_eq!(classify_quest_status("10"), QuestEventStatus::Started);
        assert_eq!(classify_quest_status("11"), QuestEventStatus::Failed);
        assert_eq!(classify_quest_status("12"), QuestEventStatus::Completed);
        assert_eq!(
            classify_quest_status("99"),
            QuestEventStatus::Other("99".into())
        );
        assert_eq!(status_value_to_string(&serde_json::json!(12)), "12");
        assert_eq!(status_value_to_string(&serde_json::json!("12")), "12");
    }

    #[test]
    fn scans_initial_profile_and_mode_from_file() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("application.log");
        let mut tmp = File::create(&path).unwrap();
        writeln!(tmp, "2026-12-07 10:00:00.000|Info|backend|URL: https://gw-pve-04.escapefromtarkov.com/client/items").unwrap();
        writeln!(tmp, "2026-12-07 10:00:01.000|Info|application|profileStatus Profileid: 1234567890abcdef12345678").unwrap();
        let (pid, gm, mixed) = scan_profile_state_from_file(&path);
        assert!(!mixed);
        writeln!(tmp, "2026-12-07 11:00:00.000|Info|application|profileStatus Profileid: aaaaaaaaaaaaaaaaaaaaaaaa").unwrap();
        assert!(scan_profile_state_from_file(&path).2);
        assert_eq!(pid.as_deref(), Some("1234567890abcdef12345678"));
        assert_eq!(gm, GameMode::Pve);
    }

    #[test]
    fn profile_scan_survives_bad_utf8_and_ignores_unfinished_lines() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("application.log");
        std::fs::write(&path, b"\xff\napplication|Session mode: Pve\napplication|Session mode: regular").unwrap();
        assert_eq!(scan_profile_state_from_file(&path), (None, GameMode::Pve, false));
    }

    #[test]
    fn detects_pmc_vs_scav_across_all_signals_and_resets_on_raid_end() {
        let mut parser = EftLogStreamParser::default();

        // 1. Multiline GroupMatchRaidSettings Savage -> Scav
        let e1 = parser.push_lines(&[
            "2026-12-10 10:00:00.000|1.3.5|Info|push-notifications|Got notification | GroupMatchRaidSettings".into(),
            "{ \"raidSettings\": { \"location\": \"bigmap\", \"side\": \"Savage\" } }".into(),
        ]);
        assert!(e1.contains(&LogParsedEvent::RaidSideChanged {
            side: RaidSide::Scav,
            source: "GroupMatchRaidSettings".into(),
        }));

        // Reset on RaidEnded (note: gw-pve URL also emits GameModeChanged)
        let e_end = parser.push_lines(&[
            "2026-12-10 10:20:00.000|1.3.5|Info|backend|---> Request HTTPS, URL: https://gw-pve.eft-store.com/client/match/local/end".into(),
        ]);
        assert!(e_end
            .iter()
            .any(|e| matches!(e, LogParsedEvent::RaidEnded { .. })));

        // 2. ProfileId comparison on TRACE-NetworkGameCreate
        let e2 = parser.push_lines(&[
            "2026-12-10 10:25:00.000|1.3.5|Info|application|CompleteSelectedProfile ProfileId: aaaaaaaaaaaaaaaaaaaaaaaa".into(),
            "2026-12-10 10:26:00.000|1.3.5|Info|application|TRACE-NetworkGameCreate profileStatus Profileid: bbbbbbbbbbbbbbbbbbbbbbbb, location: customs, status: Matching".into(),
        ]);
        assert!(e2.contains(&LogParsedEvent::RaidSideChanged {
            side: RaidSide::Scav,
            source: "ProfileIdCompare".into(),
        }));

        // 3. Countdown timing fallback after reset (GameStarting + >3s -> PMC)
        parser.push_lines(&["2026-12-10 10:40:00.000|1.3.5|Info|application|GameEnded".into()]);
        let e3 = parser.push_lines(&[
            "2026-12-10 10:41:00.000|1.3.5|Info|application|GameStarting".into(),
            "2026-12-10 10:41:12.000|1.3.5|Info|application|GameStarted".into(),
        ]);
        assert!(e3.contains(&LogParsedEvent::RaidSideChanged {
            side: RaidSide::Pmc,
            source: "StartCountdownTiming".into(),
        }));

        // 4. Local PvE start -> PMC
        parser.push_lines(&["2026-12-10 10:50:00.000|1.3.5|Info|application|GameEnded".into()]);
        let e4 = parser.push_lines(&[
            "2026-12-10 10:51:00.000|1.3.5|Info|backend|---> Request HTTPS, URL: https://gw-pve.eft-store.com/client/match/local/start".into(),
        ]);
        assert!(e4.contains(&LogParsedEvent::RaidSideChanged {
            side: RaidSide::Pmc,
            source: "LocalPvEStart".into(),
        }));

        // 5. Inline side fallback -> Scav
        parser.push_lines(&["2026-12-10 10:55:00.000|1.3.5|Info|application|GameEnded".into()]);
        let e5 = parser.push_lines(&[
            "2026-12-10 10:56:00.000|1.3.5|Info|application|Spawn player side=Savage".into(),
        ]);
        assert!(e5.contains(&LogParsedEvent::RaidSideChanged {
            side: RaidSide::Scav,
            source: "InlineSide".into(),
        }));
    }
}

