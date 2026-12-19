use pilot_core::storage::AppSettings;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

fn keys(s: &AppSettings) -> Result<Vec<Shortcut>, String> {
    let mut keys = Vec::new();
    for raw in [&s.global_hotkey, &s.map_mode_hotkey, &s.click_through_hotkey, &s.spotlight_hotkey, &s.ocr_hotkey] {
        let raw = raw.trim();
        if raw.is_empty() { continue; }
        let key = raw.parse::<Shortcut>().map_err(|e| format!("Некорректный хоткей «{raw}». {e}"))?;
        if keys.contains(&key) { return Err(format!("Хоткей «{raw}» назначен дважды")); }
        keys.push(key);
    }
    if !s.ocr_enabled && !s.ocr_hotkey.trim().is_empty() { keys.pop(); }
    Ok(keys)
}

fn replace(
    old: &[Shortcut], next: &[Shortcut], mut toggle: impl FnMut(Shortcut, bool) -> Result<(), String>,
    persist: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    // Keep the old shortcuts registered until all new combinations are available.
    let mut undo = Vec::new();
    let changes = next.iter().filter(|k| !old.contains(k)).map(|k| (*k, true))
        .chain(old.iter().filter(|k| !next.contains(k)).map(|k| (*k, false)));
    let result = (|| {
        for (key, enable) in changes {
            toggle(key, enable)?;
            undo.push((key, !enable));
        }
        persist()
    })();
    if let Err(mut err) = result {
        for (key, enable) in undo.into_iter().rev() {
            if let Err(reason) = toggle(key, enable) {
                err.push_str(&format!(". Ошибка восстановления хоткея — {reason}"));
            }
        }
        return Err(err);
    }
    Ok(())
}

pub fn apply(app: &tauri::AppHandle, prev: Option<&AppSettings>, next: &AppSettings,
    persist: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    let gs = app.global_shortcut();
    let old = prev.and_then(|s| keys(s).ok()).unwrap_or_default().into_iter()
        .filter(|key| gs.is_registered(*key)).collect::<Vec<_>>();
    replace(&old, &keys(next)?, |key, enable| {
        let result = if enable { gs.register(key) } else { gs.unregister(key) };
        result.map_err(|e| format!("Не удалось изменить хоткей {key}. {e}"))
    }, persist)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn equivalent_bindings_are_rejected_before_registration() {
        let mut settings = AppSettings::default();
        settings.global_hotkey = "Alt+Shift+L".into();
        settings.map_mode_hotkey = "Shift+Alt+L".into();
        assert!(keys(&settings).unwrap_err().contains("дважды"));
    }

    #[test]
    fn restores_bindings_on_os_conflict_and_disk_error() {
        let old = keys(&AppSettings::default()).unwrap();
        let mut next = old.clone();
        next[0] = "Alt+F6".parse().unwrap();
        next[1] = "Alt+F7".parse().unwrap();
        for conflict in [true, false] {
            let mut active = old.clone();
            let mut persisted = false;
            let result = replace(&old, &next, |key, enabled| {
                if conflict && key == next[1] { return Err("occupied".into()); }
                if enabled { active.push(key); } else { active.retain(|item| *item != key); }
                Ok(())
            }, || { persisted = true; Err("disk".into()) });
            assert!(result.is_err());
            assert_eq!(persisted, !conflict);
            assert_eq!(active.len(), old.len());
            assert!(old.iter().all(|item| active.contains(item)));
        }
    }
}
