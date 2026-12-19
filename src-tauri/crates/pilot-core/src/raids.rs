//! In-memory accumulation of one live raid from parsed log events.
//!
//! The watcher owns a [`RaidTracker`] and feeds it `MapChanged`, quest and
//! `RaidEnded` events. A finished raid is returned as a compact record that
//! `AppStorage` persists per profile. Parsing itself stays in `logs.rs`.

use crate::logs::{QuestEventStatus, RaidSide};
use crate::storage::RaidRecord;
use chrono::{DateTime, Local, SecondsFormat};
use std::sync::atomic::{AtomicU64, Ordering};

/// Bound the number of quest IDs attached to a single raid. A raid cannot
/// realistically update more quests; the cap protects against a damaged log.
const MAX_QUESTS_PER_RAID: usize = 200;

#[derive(Debug)]
struct ActiveRaid {
    map_key: String,
    raw_map: Option<String>,
    side: RaidSide,
    started_at: DateTime<Local>,
    quests_completed: Vec<String>,
    quests_started: Vec<String>,
    quests_failed: Vec<String>,
}

#[derive(Debug, Default)]
pub struct RaidTracker {
    active: Option<ActiveRaid>,
}

impl RaidTracker {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn active_map(&self) -> Option<&str> {
        self.active.as_ref().map(|raid| raid.map_key.as_str())
    }

    pub fn has_active(&self) -> bool {
        self.active.is_some()
    }

    /// Starts a new raid. If a previous raid was still active (the logs never
    /// reported its end), it is returned as an `incomplete` record so the user
    /// still sees the attempt in the local history.
    pub fn start(
        &mut self,
        map_key: &str,
        raw_map: Option<&str>,
        side: RaidSide,
        now: DateTime<Local>,
    ) -> Option<RaidRecord> {
        let map_key = map_key.trim();
        if map_key.is_empty() {
            return None;
        }
        let raw_map = raw_map.map(str::trim).filter(|raw| !raw.is_empty()).map(str::to_owned);
        // ScenePreset and NetworkGameCreate both report the same raid start.
        if let Some(active) = self.active.as_mut() {
            if active.map_key == map_key {
                if active.raw_map.is_none() {
                    active.raw_map = raw_map;
                }
                return None;
            }
        }
        let previous = self.finish_incomplete(now, "Новый рейд без события завершения");
        self.active = Some(ActiveRaid {
            map_key: map_key.to_string(),
            raw_map,
            side,
            started_at: now,
            quests_completed: Vec::new(),
            quests_started: Vec::new(),
            quests_failed: Vec::new(),
        });
        previous
    }

    /// Side detection often arrives after the map event; fill only the unknown
    /// value and keep the first known side for the whole raid.
    pub fn set_side(&mut self, side: RaidSide) {
        if side == RaidSide::Unknown {
            return;
        }
        if let Some(raid) = self.active.as_mut() {
            if raid.side == RaidSide::Unknown {
                raid.side = side;
            }
        }
    }

    pub fn note_quest(&mut self, quest_id: &str, status: &QuestEventStatus) {
        let Some(raid) = self.active.as_mut() else {
            return;
        };
        let quest_id = quest_id.trim();
        if quest_id.is_empty() {
            return;
        }
        match status {
            QuestEventStatus::Completed => {
                push_unique(&mut raid.quests_completed, quest_id);
                raid.quests_started.retain(|id| id != quest_id);
                raid.quests_failed.retain(|id| id != quest_id);
            }
            QuestEventStatus::Started => {
                if raid.quests_completed.iter().any(|id| id == quest_id) {
                    return;
                }
                push_unique(&mut raid.quests_started, quest_id);
                raid.quests_failed.retain(|id| id != quest_id);
            }
            QuestEventStatus::Failed => {
                if raid.quests_completed.iter().any(|id| id == quest_id) {
                    return;
                }
                push_unique(&mut raid.quests_failed, quest_id);
                raid.quests_started.retain(|id| id != quest_id);
            }
            QuestEventStatus::Other(_) => {}
        }
    }

    /// Ends the active raid with the outcome derived from the log reason.
    pub fn finish(&mut self, reason: &str, now: DateTime<Local>) -> Option<RaidRecord> {
        self.build(now, outcome_for_reason(reason), reason)
    }

    /// Ends an active raid that has no explicit end event (session switch,
    /// application restart or a new map event).
    pub fn finish_incomplete(&mut self, now: DateTime<Local>, reason: &str) -> Option<RaidRecord> {
        self.build(now, "incomplete", reason)
    }

    /// Drops the active raid without persisting it (for example when the game
    /// mode turned out to be PvP, or the profile owner is unknown).
    pub fn clear(&mut self) {
        self.active = None;
    }

    fn build(&mut self, now: DateTime<Local>, outcome: &str, reason: &str) -> Option<RaidRecord> {
        let raid = self.active.take()?;
        let duration_secs = (now - raid.started_at).num_seconds().clamp(0, u32::MAX as i64) as u32;
        Some(RaidRecord {
            id: next_raid_id(now),
            map_key: raid.map_key,
            raw_map: raid.raw_map,
            side: raid.side,
            started_at: raid.started_at.to_rfc3339_opts(SecondsFormat::Secs, false),
            ended_at: now.to_rfc3339_opts(SecondsFormat::Secs, false),
            duration_secs,
            outcome: outcome.into(),
            end_reason: reason.chars().take(120).collect(),
            quests_completed: raid.quests_completed,
            quests_started: raid.quests_started,
            quests_failed: raid.quests_failed,
            note: String::new(), tags: vec![],
        })
    }
}

pub fn outcome_for_reason(reason: &str) -> &'static str {
    match reason {
        "LocalRaidEnd" | "ApplicationRaidEnd" => "completed",
        "MatchCancelled" => "cancelled",
        "NetworkDisconnect" => "disconnected",
        _ => "unknown",
    }
}

fn push_unique(ids: &mut Vec<String>, quest_id: &str) {
    if ids.len() < MAX_QUESTS_PER_RAID && !ids.iter().any(|id| id == quest_id) {
        ids.push(quest_id.to_string());
    }
}

fn next_raid_id(now: DateTime<Local>) -> String {
    static RAID_SEQ: AtomicU64 = AtomicU64::new(0);
    let nanos = now.timestamp_nanos_opt().unwrap_or(0);
    let seq = RAID_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{nanos:x}-{seq:x}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    fn quest(id: &str) -> String {
        id.to_string()
    }

    #[test]
    fn finishes_raid_with_duration_outcome_side_and_quests() {
        let start = Local::now();
        let mut tracker = RaidTracker::new();
        assert!(tracker.start("customs", Some("bigmap"), RaidSide::Unknown, start).is_none());
        tracker.set_side(RaidSide::Pmc);
        tracker.set_side(RaidSide::Scav);
        tracker.note_quest(&quest("a"), &QuestEventStatus::Started);
        tracker.note_quest(&quest("b"), &QuestEventStatus::Completed);
        tracker.note_quest(&quest("c"), &QuestEventStatus::Failed);
        let record = tracker.finish("LocalRaidEnd", start + Duration::minutes(35)).unwrap();
        assert_eq!(record.map_key, "customs");
        assert_eq!(record.raw_map.as_deref(), Some("bigmap"));
        assert_eq!(record.side, RaidSide::Pmc);
        assert_eq!(record.duration_secs, 35 * 60);
        assert_eq!(record.outcome, "completed");
        assert_eq!(record.end_reason, "LocalRaidEnd");
        assert_eq!(record.quests_started, [quest("a")]);
        assert_eq!(record.quests_completed, [quest("b")]);
        assert_eq!(record.quests_failed, [quest("c")]);
        assert!(chrono::DateTime::parse_from_rfc3339(&record.started_at).is_ok());
        assert!(chrono::DateTime::parse_from_rfc3339(&record.ended_at).is_ok());
        assert!(!tracker.has_active());
        assert!(tracker.finish("LocalRaidEnd", start + Duration::minutes(36)).is_none());
    }

    #[test]
    fn new_map_without_end_records_an_incomplete_raid() {
        let start = Local::now();
        let mut tracker = RaidTracker::new();
        tracker.start("customs", None, RaidSide::Pmc, start);
        tracker.note_quest(&quest("q1"), &QuestEventStatus::Completed);
        let incomplete = tracker.start("woods", None, RaidSide::Scav, start + Duration::minutes(10))
            .unwrap();
        assert_eq!(incomplete.outcome, "incomplete");
        assert_eq!(incomplete.duration_secs, 600);
        assert_eq!(incomplete.quests_completed, [quest("q1")]);
        assert_eq!(tracker.active_map(), Some("woods"));
        let finished = tracker.finish("MatchCancelled", start + Duration::minutes(12)).unwrap();
        assert_eq!(finished.outcome, "cancelled");
        assert_eq!(finished.map_key, "woods");
    }

    #[test]
    fn unknown_and_disconnected_reasons_are_labelled_without_guessing_survival() {
        assert_eq!(outcome_for_reason("NetworkDisconnect"), "disconnected");
        assert_eq!(outcome_for_reason("MatchCancelled"), "cancelled");
        assert_eq!(outcome_for_reason("ApplicationRaidEnd"), "completed");
        assert_eq!(outcome_for_reason("SomethingNew"), "unknown");
        let start = Local::now();
        let mut tracker = RaidTracker::new();
        tracker.start("lighthouse", Some("lighthouse"), RaidSide::Unknown, start);
        let incomplete = tracker.finish_incomplete(start + Duration::seconds(90), "смена сессии").unwrap();
        assert_eq!(incomplete.outcome, "incomplete");
        assert_eq!(incomplete.side, RaidSide::Unknown);
        assert_eq!(incomplete.end_reason, "смена сессии");
        assert_eq!(incomplete.duration_secs, 90);
    }

    #[test]
    fn quest_statuses_are_deduplicated_and_completion_wins() {
        let start = Local::now();
        let mut tracker = RaidTracker::new();
        tracker.start("factory", None, RaidSide::Pmc, start);
        tracker.note_quest("q", &QuestEventStatus::Started);
        tracker.note_quest("q", &QuestEventStatus::Started);
        tracker.note_quest("q", &QuestEventStatus::Failed);
        tracker.note_quest("q", &QuestEventStatus::Completed);
        tracker.note_quest("q", &QuestEventStatus::Started);
        tracker.note_quest("q", &QuestEventStatus::Failed);
        let record = tracker.finish("LocalRaidEnd", start + Duration::minutes(1)).unwrap();
        assert_eq!(record.quests_completed, ["q"]);
        assert!(record.quests_started.is_empty());
        assert!(record.quests_failed.is_empty());
    }

    #[test]
    fn repeated_map_events_do_not_duplicate_the_active_raid() {
        let start = Local::now();
        let mut tracker = RaidTracker::new();
        assert!(tracker.start("customs", Some("bigmap"), RaidSide::Pmc, start).is_none());
        assert!(tracker.start("customs", None, RaidSide::Pmc, start + Duration::seconds(2)).is_none());
        let record = tracker.finish("LocalRaidEnd", start + Duration::minutes(20)).unwrap();
        assert_eq!(record.duration_secs, 20 * 60);
        assert_eq!(record.raw_map.as_deref(), Some("bigmap"));
    }

    #[test]
    fn events_without_active_raid_and_empty_maps_are_ignored() {
        let start = Local::now();
        let mut tracker = RaidTracker::new();
        assert!(tracker.start("  ", None, RaidSide::Pmc, start).is_none());
        tracker.note_quest("q", &QuestEventStatus::Completed);
        tracker.set_side(RaidSide::Pmc);
        assert!(tracker.finish("LocalRaidEnd", start).is_none());
        tracker.start("interchange", None, RaidSide::Pmc, start);
        tracker.clear();
        assert!(!tracker.has_active());
        assert!(tracker.finish("LocalRaidEnd", start).is_none());
    }
}
