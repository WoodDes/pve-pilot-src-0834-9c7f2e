use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedPaths {
    pub eft_game_dir: Option<String>,
    pub eft_logs_dir: Option<String>,
    pub screenshots_dir: Option<String>,
    pub newest_session_dir: Option<String>,
}

fn steam_vdf_path_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#""path"\s+"(.+?)""#).expect("valid vdf regex"))
}

/// Parses Steam's `libraryfolders.vdf` content and returns all Steam library paths.
pub fn parse_steam_library_folders_vdf(content: &str) -> Vec<PathBuf> {
    let mut libs = Vec::new();
    for cap in steam_vdf_path_regex().captures_iter(content) {
        if let Some(m) = cap.get(1) {
            let unescaped = m.as_str().replace(r"\\", r"\");
            let pb = PathBuf::from(unescaped);
            if !libs.contains(&pb) {
                libs.push(pb);
            }
        }
    }
    libs
}

pub fn is_valid_eft_game_dir(dir: &Path) -> bool {
    dir.is_dir() && dir.join("Logs").is_dir()
}

pub fn newest_session_folder(logs_dir: &Path) -> Option<PathBuf> {
    try_newest_session_folder(logs_dir).ok().flatten()
}

fn try_newest_session_folder(logs_dir: &Path) -> std::io::Result<Option<PathBuf>> {
    let entries = std::fs::read_dir(logs_dir)?;
    let mut best: Option<(SystemTime, PathBuf)> = None;

    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if !name_str.starts_with("log_") {
            continue;
        }
        let path = entry.path();
        let meta = path.metadata()?;
        if !meta.is_dir() { continue; }
        // Prefer creation time on Windows/supporting FS, fallback to modified time
        let ts = meta
            .created()
            .or_else(|_| meta.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH);
        match &best {
            None => best = Some((ts, path)),
            Some((best_ts, best_path)) => {
                if ts > *best_ts || (ts == *best_ts && path > *best_path) {
                    best = Some((ts, path));
                }
            }
        }
    }

    Ok(best.map(|(_, p)| p))
}

pub struct LogSessionTracker {
    next_scan: Instant,
    session: Option<PathBuf>,
}

impl LogSessionTracker {
    pub fn new(now: Instant) -> Self {
        Self { next_scan: now, session: None }
    }

    pub fn next_scan(&self) -> Instant {
        self.next_scan
    }

    pub fn session(&self) -> Option<&Path> {
        self.session.as_deref()
    }

    pub fn refresh(&mut self, root: &Path, now: Instant, watching: bool, changed: bool) -> bool {
        if !changed && now < self.next_scan {
            return false;
        }
        let Ok(session) = try_newest_session_folder(root) else {
            // An incomplete listing cannot establish that the active session ended.
            self.next_scan = now + Duration::from_secs(2);
            return false;
        };
        self.session = session;
        self.next_scan = now + if watching { Duration::from_secs(30) } else { Duration::from_secs(2) };
        true
    }
}

pub fn detect_eft_paths(
    custom_logs_dir: Option<&str>,
    custom_screenshots_dir: Option<&str>,
) -> DetectedPaths {
    let eft_game_dir = detect_game_folder_os();
    let eft_logs_dir = custom_logs_dir
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(|| eft_game_dir.as_ref().map(|g| g.join("Logs")).filter(|p| p.is_dir()));

    let screenshots_dir = match custom_screenshots_dir.filter(|s| !s.trim().is_empty()) {
        Some(path) => Some(PathBuf::from(path)).filter(|p| p.is_dir()),
        None => detect_default_screenshots_dir(),
    };

    let newest_session_dir = eft_logs_dir
        .as_ref()
        .and_then(|l| newest_session_folder(l))
        .map(|p| p.to_string_lossy().to_string());

    DetectedPaths {
        eft_game_dir: eft_game_dir.map(|p| p.to_string_lossy().to_string()),
        eft_logs_dir: eft_logs_dir.map(|p| p.to_string_lossy().to_string()),
        screenshots_dir: screenshots_dir.map(|p| p.to_string_lossy().to_string()),
        newest_session_dir,
    }
}

fn detect_default_screenshots_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let mut candidates = Vec::new();
        if let Ok(userprofile) = std::env::var("USERPROFILE") {
            let up = PathBuf::from(userprofile);
            candidates.push(
                up.join("OneDrive")
                    .join("Документы")
                    .join("Escape from Tarkov")
                    .join("Screenshots"),
            );
            candidates.push(
                up.join("OneDrive")
                    .join("Documents")
                    .join("Escape from Tarkov")
                    .join("Screenshots"),
            );
            candidates.push(
                up.join("Документы")
                    .join("Escape from Tarkov")
                    .join("Screenshots"),
            );
            candidates.push(
                up.join("Documents")
                    .join("Escape from Tarkov")
                    .join("Screenshots"),
            );
        }
        for p in candidates {
            if p.is_dir() {
                return Some(p);
            }
        }
    }
    #[cfg(not(windows))]
    {
        if let Ok(home) = std::env::var("HOME") {
            let p = PathBuf::from(home)
                .join("Documents")
                .join("Escape from Tarkov")
                .join("Screenshots");
            if p.is_dir() {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(windows)]
fn detect_game_folder_os() -> Option<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    // 0. Canonical user install location first
    let canonical = PathBuf::from(r"D:\EFT");
    if is_valid_eft_game_dir(&canonical) {
        return Some(canonical);
    }

    // 1. BSG Launcher Uninstall registry key
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    if let Ok(key) = hklm.open_subkey(
        r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\EscapeFromTarkov",
    ) {
        if let Ok(loc) = key.get_value::<String, _>("InstallLocation") {
            let pb = PathBuf::from(loc.trim());
            if is_valid_eft_game_dir(&pb) {
                return Some(pb);
            }
        }
    }

    // 2. Steam registry + libraryfolders.vdf
    let mut steam_roots = Vec::new();
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(k) = hkcu.open_subkey(r"Software\Valve\Steam") {
        if let Ok(p) = k.get_value::<String, _>("SteamPath") {
            steam_roots.push(PathBuf::from(p));
        }
    }
    if let Ok(k) = hklm.open_subkey(r"SOFTWARE\WOW6432Node\Valve\Steam") {
        if let Ok(p) = k.get_value::<String, _>("InstallPath") {
            steam_roots.push(PathBuf::from(p));
        }
    }

    for root in steam_roots {
        let vdf = root.join("steamapps").join("libraryfolders.vdf");
        if let Ok(content) = std::fs::read_to_string(&vdf) {
            for lib in parse_steam_library_folders_vdf(&content) {
                let candidate = lib
                    .join("steamapps")
                    .join("common")
                    .join("Escape from Tarkov")
                    .join("build");
                if is_valid_eft_game_dir(&candidate) {
                    return Some(candidate);
                }
            }
        }
    }

    // 3. Common fallback locations
    for fallback in [
        r"C:\Battlestate Games\EFT",
        r"D:\Battlestate Games\EFT",
        r"C:\Games\Escape from Tarkov",
        r"D:\Games\Escape from Tarkov",
    ] {
        let pb = PathBuf::from(fallback);
        if is_valid_eft_game_dir(&pb) {
            return Some(pb);
        }
    }

    None
}

#[cfg(not(windows))]
fn detect_game_folder_os() -> Option<PathBuf> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn parses_steam_vdf_libraries() {
        let vdf = r#"
"libraryfolders"
{
	"0"
	{
		"path"		"C:\\Program Files (x86)\\Steam"
		"label"		""
	}
	"1"
	{
		"path"		"D:\\SteamLibrary"
	}
}
"#;
        let libs = parse_steam_library_folders_vdf(vdf);
        assert_eq!(libs.len(), 2);
        assert_eq!(libs[0], PathBuf::from(r"C:\Program Files (x86)\Steam"));
        assert_eq!(libs[1], PathBuf::from(r"D:\SteamLibrary"));
    }

    #[test]
    fn session_events_and_periodic_recovery_share_the_newest_folder_rule() {
        let root = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let mut tracker = LogSessionTracker::new(now);
        assert!(tracker.refresh(root.path(), now, true, false));
        assert_eq!(tracker.session(), None);
        let first = root.path().join("log_a");
        std::fs::create_dir(&first).unwrap();
        assert!(tracker.refresh(root.path(), now, true, true));
        assert_eq!(tracker.session(), Some(first.as_path()));

        let missed = root.path().join("log_b");
        std::fs::create_dir(&missed).unwrap();
        let control = tracker.next_scan();
        for second in 1..=10 {
            assert!(!tracker.refresh(root.path(), now + Duration::from_secs(second), true, false));
            assert_eq!(tracker.session(), Some(first.as_path()));
            assert_eq!(tracker.next_scan(), control);
        }
        assert!(tracker.refresh(root.path(), control, true, false));
        assert_eq!(tracker.session(), Some(missed.as_path()));
        std::fs::remove_dir(&missed).unwrap();
        assert!(tracker.refresh(root.path(), control, true, true));
        assert_eq!(tracker.session(), Some(first.as_path()));
    }

    #[test]
    fn root_read_error_keeps_the_active_session_until_a_successful_scan() {
        let root = tempfile::tempdir().unwrap();
        let logs = root.path().join("Logs");
        let current = logs.join("log_a");
        std::fs::create_dir_all(&current).unwrap();
        let now = Instant::now();
        let mut tracker = LogSessionTracker::new(now);
        assert!(tracker.refresh(&logs, now, true, false));
        assert_eq!(tracker.session(), Some(current.as_path()));

        // Simulate a failed directory enumeration, distinct from an empty listing.
        let offline = root.path().join("offline");
        std::fs::rename(&logs, &offline).unwrap();
        std::fs::write(&logs, []).unwrap();
        assert!(!tracker.refresh(&logs, now, true, true));
        assert_eq!(tracker.session(), Some(current.as_path()));
        std::fs::remove_file(&logs).unwrap();
        std::fs::rename(&offline, &logs).unwrap();
        std::fs::remove_dir(&current).unwrap();
        assert!(tracker.refresh(&logs, now + Duration::from_secs(2), true, false));
        assert_eq!(tracker.session(), None);
    }

    #[test]
    fn failed_watcher_switches_to_short_polling_then_recovers() {
        let root = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let mut tracker = LogSessionTracker::new(now);
        assert!(tracker.refresh(root.path(), now, true, false));
        let control = tracker.next_scan();
        assert!(tracker.refresh(root.path(), now, false, true));
        let poll = tracker.next_scan();
        assert!(now < poll && poll < control);
        assert!(!tracker.refresh(root.path(), now, false, false));
        let folder = root.path().join("log_new");
        std::fs::create_dir(&folder).unwrap();
        assert!(tracker.refresh(root.path(), poll, true, false));
        assert_eq!(tracker.session(), Some(folder.as_path()));
        assert!(tracker.next_scan() > control);
    }

    #[test]
    fn selects_newest_log_session_folder() {
        let tmp = TempDir::new().unwrap();
        let d1 = tmp.path().join("log_2026.12.01_10-00-00_1.0");
        let d2 = tmp.path().join("log_2026.12.07_20-00-00_1.0");
        let other = tmp.path().join("random_dir");
        std::fs::create_dir(&d1).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::create_dir(&d2).unwrap();
        std::fs::create_dir(&other).unwrap();

        let newest = newest_session_folder(tmp.path()).expect("should find newest");
        assert_eq!(newest, d2);
    }
}
