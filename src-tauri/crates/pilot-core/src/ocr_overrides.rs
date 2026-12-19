use serde::{Deserialize, Serialize};
use std::collections::{HashSet, VecDeque};

pub const MAX_OCR_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OcrLevel {
    High,
    Medium,
    Low,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct OcrConfidence {
    pub level: OcrLevel,
    pub score: f64,
}

impl OcrConfidence {
    pub fn new(score: f64) -> Self {
        let score = if score.is_nan() { 0.0 } else { score.clamp(0.0, 1.0) };
        let level = if score >= 0.90 {
            OcrLevel::High
        } else if score >= 0.80 {
            OcrLevel::Medium
        } else {
            OcrLevel::Low
        };
        Self { level, score }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OcrKind {
    Item,
    Extract,
    Transit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OcrOverride {
    pub kind: OcrKind,
    pub alias: String,
    pub target_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map_key: Option<String>,
}

impl OcrOverride {
    pub(crate) fn key(&self) -> String {
        alias_key(self.kind, &self.alias)
    }
}

fn alias_key(kind: OcrKind, alias: &str) -> String {
    match kind {
        OcrKind::Item => normalize_for_match(alias, true),
        _ => normalize_for_match(&strip_exfil_line_noise(alias), true),
    }
}

/// Session-only correction candidates. The normalized key never crosses IPC.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentOcrLine {
    pub kind: OcrKind,
    pub alias: String,
    pub target_id: Option<String>,
    pub map_key: Option<String>,
    pub score: Option<f64>,
    #[serde(skip)]
    key: String,
}

impl RecentOcrLine {
    pub fn new(kind: OcrKind, alias: &str, map: Option<&str>, suggestion: Option<(&str, f64)>) -> Option<Self> {
        Self::with_key(kind, alias, alias_key(kind, alias), map, suggestion)
    }

    // Reuse the key already matched against the dictionary. Keep the original
    // alias so a later save does not strip a second prefix from the name.
    pub(crate) fn from_exfil(
        kind: OcrKind, alias: &str, key: String, map: &str, suggestion: Option<(&str, f64)>,
    ) -> Option<Self> {
        Self::with_key(kind, alias, key, Some(map), suggestion)
    }

    fn with_key(
        kind: OcrKind, alias: &str, key: String, map: Option<&str>, suggestion: Option<(&str, f64)>,
    ) -> Option<Self> {
        let alias = alias.trim();
        if suggestion.is_some_and(|(id, score)| !valid_field(id) || !score.is_finite() || score >= 0.8)
            || !valid_field(alias) || map.is_some_and(|key| !valid_field(key)) {
            return None;
        }
        if !key.chars().any(char::is_alphabetic) || key.chars().filter(|c| c.is_alphanumeric()).count() < 2 {
            return None;
        }
        Some(Self {
            kind, alias: alias.to_string(), map_key: map.map(str::to_string),
            target_id: suggestion.map(|(id, _)| id.to_string()), score: suggestion.map(|(_, score)| score), key,
        })
    }

    pub fn remember(self, lines: &mut VecDeque<Self>) {
        if let Some(i) = lines.iter().position(|line| line.map_key == self.map_key && line.key == self.key) {
            lines.remove(i);
        } else if lines.len() == 10 {
            lines.pop_back();
        }
        lines.push_front(self);
    }

    pub fn discard_saved(lines: &mut VecDeque<Self>, rules: &[OcrOverride]) {
        for rule in rules {
            if lines.is_empty() { break; }
            let key = rule.key();
            lines.retain(|line| line.map_key != rule.map_key || line.key != key);
        }
    }
}

fn valid_field(s: &str) -> bool {
    !s.is_empty() && s.trim() == s && s.chars().count() <= 128 && !s.chars().any(char::is_control)
}

pub fn validate_overrides(rules: &[OcrOverride]) -> Result<(), &'static str> {
    if rules.len() > 500 {
        return Err("В словаре допускается до 500 исправлений");
    }
    let mut seen = HashSet::new();
    for rule in rules {
        if !valid_field(&rule.alias) || !valid_field(&rule.target_id) {
            return Err("Заполните текст OCR и цель, до 128 символов в каждом поле");
        }
        match (rule.kind, &rule.map_key) {
            (OcrKind::Item, None) => {}
            (OcrKind::Extract | OcrKind::Transit, Some(key)) if valid_field(key) => {}
            _ => return Err("Карта нужна только для выхода или перехода"),
        }
        let key = rule.key();
        if !key.chars().any(char::is_alphabetic) || key.chars().filter(|c| c.is_alphanumeric()).count() < 2 {
            return Err("Введите хотя бы два знака OCR, включая букву");
        }
        // Extracts and transits compete for the same line on one map.
        if !seen.insert((&rule.map_key, key)) {
            return Err("Для такого текста OCR уже есть исправление");
        }
    }
    if serde_json::to_vec_pretty(rules).map_err(|_| "Ошибка кодирования словаря")?.len() > MAX_OCR_BYTES {
        return Err("Размер словаря превышает 256 КиБ");
    }
    Ok(())
}

fn fold_confusables(ch: char) -> char {
    match ch {
        'ё' => 'е',
        // Latin lookalikes that Windows OCR sometimes emits inside Cyrillic words
        'a' => 'а',
        'e' => 'е',
        'o' => 'о',
        'p' => 'р',
        'c' => 'с',
        'x' => 'х',
        'y' => 'у',
        'k' => 'к',
        'm' => 'м',
        't' => 'т',
        'h' => 'н',
        'b' => 'в',
        other => other,
    }
}

pub(crate) fn normalize_for_match(input: &str, fold_cyr_lat: bool) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_space = true;
    for raw in input.chars() {
        let low = raw.to_lowercase().next().unwrap_or(raw);
        let c = if fold_cyr_lat {
            fold_confusables(low)
        } else if low == 'ё' {
            'е'
        } else {
            low
        };
        if c.is_alphanumeric() {
            out.push(c);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

pub(crate) fn strip_exfil_line_noise(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    // Strip leading bullets / markers
    s = s
        .trim_start_matches(|c: char| !c.is_alphanumeric() && c != '(' && c != '"')
        .trim()
        .to_string();

    // Strip leading slot labels like EXFIL01 / EXIT02 / ВЫХОД01 / ПЕРЕХОД / TRANSIT / E01
    let upper = s.to_uppercase();
    for prefix in [
        "EXFIL",
        "EXIT",
        "ВЫХОД",
        "ВЫХ0Д",
        "ПЕРЕХОД НА ",
        "ПЕРЕХОД ",
        "TRANSIT TO ",
        "TRANSIT ",
    ] {
        if upper.starts_with(prefix) {
            let byte_idx = s
                .char_indices()
                .nth(prefix.chars().count())
                .map(|(i, _)| i)
                .unwrap_or(s.len());
            let rest = s[byte_idx..].trim_start();
            // Remove at most one slot number. Keep the leading 3 in "ВЫХОД01: 3Б-1011"
            // and in names like "ПЕРЕХОД НА 3Б-1011".
            let suffix = rest.trim_start_matches(|c: char| c.is_ascii_digit());
            let after_slot = if !suffix.starts_with(char::is_alphabetic) { suffix } else { rest };
            let trimmed = after_slot.trim_start_matches([':', '-', '.', ')', ' ']);
            if !trimmed.is_empty() {
                s = trimmed.to_string();
            }
            break;
        }
    }

    // Strip trailing timecodes or ??? status hints
    let mut tokens: Vec<&str> = s.split_whitespace().collect();
    while let Some(&last) = tokens.last() {
        let clean_last = last.trim_matches(|c: char| c == '?' || c == '(' || c == ')');
        let is_timer = clean_last.contains(':')
            && clean_last
                .chars()
                .all(|c| c.is_ascii_digit() || c == ':');
        let is_qmarks = last.chars().all(|c| c == '?');
        if is_timer || is_qmarks {
            tokens.pop();
        } else {
            break;
        }
    }
    let joined = tokens.join(" ");
    // Handle OCR `3Б-1011` / `3B-1011` where `3` replaces Cyrillic `З`
    joined
        .replace("3Б-", "ЗБ-")
        .replace("3б-", "ЗБ-")
        .replace("3Б ", "ЗБ ")
        .replace("3б ", "ЗБ ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confidence_clamps_scores_and_handles_non_finite_values() {
        assert_eq!(OcrConfidence::new(-0.5), OcrConfidence { level: OcrLevel::Low, score: 0.0 });
        assert_eq!(OcrConfidence::new(1.5), OcrConfidence { level: OcrLevel::High, score: 1.0 });
        assert_eq!(OcrConfidence::new(0.9).level, OcrLevel::High);
        assert_eq!(OcrConfidence::new(0.8999).level, OcrLevel::Medium);
        assert_eq!(OcrConfidence::new(0.8).level, OcrLevel::Medium);
        assert_eq!(OcrConfidence::new(0.7999).level, OcrLevel::Low);
        assert_eq!(OcrConfidence::new(f64::NAN), OcrConfidence { level: OcrLevel::Low, score: 0.0 });
        assert_eq!(OcrConfidence::new(f64::INFINITY).score, 1.0);
    }
}
