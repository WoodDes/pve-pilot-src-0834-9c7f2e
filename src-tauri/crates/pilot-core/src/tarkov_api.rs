use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use thiserror::Error;

pub(crate) mod projects;

#[derive(Debug, Error)]
pub enum ApiError {
    #[error(transparent)]
    Shared(std::sync::Arc<ApiError>),
    #[error("Ошибка HTTP-запроса: {0}")]
    Http(#[from] reqwest::Error),
    #[error("Ошибка разбора JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Сервер tarkov.dev временно недоступен: {0}")]
    ServerUnavailable(String),
    #[error("Ошибка файловой системы кеша: {0}")]
    Io(#[from] std::io::Error),
}

fn de_null_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    T: Default + Deserialize<'de>,
    D: Deserializer<'de>,
{
    Ok(Option::<T>::deserialize(deserializer)?.unwrap_or_default())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPosition {
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    pub z: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapExtract {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub name_en: Option<String>,
    pub faction: String,
    #[serde(default)]
    pub position: Option<CatalogPosition>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub switches: Vec<NamedRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NamedRef {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapSpawn {
    #[serde(default)]
    pub zone_name: Option<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub categories: Vec<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub sides: Vec<String>,
    #[serde(default)]
    pub position: Option<CatalogPosition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BtrStop {
    pub name: String,
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    pub z: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BossSpawnLocation {
    pub name: String,
    #[serde(default)]
    pub zone_key: Option<String>,
    #[serde(default)]
    pub chance: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BossSpawn {
    pub boss: NamedRef,
    #[serde(default)]
    pub spawn_chance: f64,
    #[serde(default, deserialize_with = "de_null_default")]
    pub spawn_locations: Vec<BossSpawnLocation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapLock {
    #[serde(default)]
    pub lock_type: Option<String>,
    #[serde(default)]
    pub needs_power: Option<bool>,
    #[serde(default)]
    pub key: Option<NamedRef>,
    #[serde(default)]
    pub position: Option<CatalogPosition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapTransit {
    pub id: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub description_en: Option<String>,
    #[serde(default)]
    pub to_name_en: Option<String>,
    #[serde(default)]
    pub to: Option<MapRef>,
    #[serde(default)]
    pub position: Option<CatalogPosition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapRef {
    pub id: String,
    pub name: String,
    pub normalized_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogMap {
    pub id: String,
    pub name: String,
    pub normalized_name: String,
    #[serde(default)]
    pub name_id: Option<String>,
    #[serde(default)]
    pub wiki: Option<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub extracts: Vec<MapExtract>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub btr_stops: Vec<BtrStop>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub spawns: Vec<MapSpawn>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub bosses: Vec<BossSpawn>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub locks: Vec<MapLock>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub transits: Vec<MapTransit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRequirement {
    pub task: TaskIdName,
    #[serde(default, deserialize_with = "de_null_default")]
    pub status: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskIdName {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveZone {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub map: Option<MapRef>,
    #[serde(default)]
    pub position: Option<CatalogPosition>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub outline: Vec<CatalogPosition>,
    #[serde(default)]
    pub top: Option<f64>,
    #[serde(default)]
    pub bottom: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemRef {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemRequirement {
    pub item: ItemRef,
    pub count: u32,
    pub found_in_raid: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ItemProject {
    pub id: String,
    pub name: String,
    pub requirements: Vec<ItemRequirement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_secs: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_item_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub station_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub station: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub station_level: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskObjective {
    pub id: String,
    #[serde(rename = "type", default)]
    pub obj_type: String,
    pub description: String,
    #[serde(default)]
    pub optional: bool,
    #[serde(default)]
    pub count: Option<i64>,
    #[serde(default)]
    pub found_in_raid: Option<bool>,
    /// For find/give objectives these are alternatives for a single quantity.
    #[serde(default, deserialize_with = "de_null_default")]
    pub items: Vec<ItemRef>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub maps: Vec<MapRef>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub zones: Vec<ObjectiveZone>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub required_keys: Vec<Vec<NamedRef>>,
    #[serde(default)]
    pub marker_item: Option<NamedRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FinishRewards {
    #[serde(default)] pub xp: Option<i64>,
    #[serde(default)] pub trader_standing: Vec<StandingReward>,
    #[serde(default)] pub items: Vec<RewardItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StandingReward { pub trader: NamedRef, pub standing: f64 }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RewardItem { pub item: ItemRef, pub count: u32 }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogTask {
    pub id: String,
    pub name: String,
    pub trader: NamedRef,
    #[serde(default)]
    pub map: Option<MapRef>,
    #[serde(default)]
    pub min_player_level: i32,
    #[serde(default)]
    pub wiki_link: Option<String>,
    #[serde(default)]
    pub kappa_required: bool,
    #[serde(default, alias = "lightKeeperRequired", deserialize_with = "de_null_default")]
    pub lightkeeper_required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finish_rewards: Option<FinishRewards>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub task_requirements: Vec<TaskRequirement>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub objectives: Vec<TaskObjective>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TarkovCatalog {
    pub updated_at: String,
    pub source: String,
    pub maps: Vec<CatalogMap>,
    pub tasks: Vec<CatalogTask>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub hideout: Vec<ItemProject>,
    #[serde(default, deserialize_with = "de_null_default")]
    pub crafts: Vec<ItemProject>,
}

// ============================================================================
// Wire schemas for https://json.tarkov.dev/pve/* (GraphQL replacement API)
// ============================================================================

#[derive(Debug, Deserialize)]
struct JsonEndpointEnvelope<T> {
    data: T,
}

#[derive(Debug, Deserialize)]
pub(crate) struct RawMapsPayload {
    #[serde(default, deserialize_with = "de_null_default")]
    pub(crate) maps: HashMap<String, RawMap>,
    #[serde(default, deserialize_with = "de_null_default")]
    mobs: HashMap<String, RawMob>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMob {
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawMap {
    pub(crate) id: String,
    #[serde(default, deserialize_with="crate::stashes::read_candidates")]
    pub(crate) loot_containers: Option<Vec<crate::stashes::Candidate>>,

    name: String,
    normalized_name: String,
    #[serde(default)]
    name_id: Option<String>,
    #[serde(default)]
    wiki: Option<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    extracts: Vec<RawExtract>,
    #[serde(default, deserialize_with = "de_null_default")]
    btr_stops: Vec<BtrStop>,
    #[serde(default, deserialize_with = "de_null_default")]
    spawns: Vec<RawSpawn>,
    #[serde(default, deserialize_with = "de_null_default")]
    bosses: Vec<RawBoss>,
    #[serde(default, deserialize_with = "de_null_default")]
    locks: Vec<RawLock>,
    #[serde(default, deserialize_with = "de_null_default")]
    transits: Vec<RawTransit>,
    #[serde(default, deserialize_with = "de_null_default")]
    switches: Vec<RawSwitch>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSwitch {
    id: String,
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawExtract {
    id: String,
    name: String,
    #[serde(default)]
    faction: String,
    #[serde(default)]
    position: Option<CatalogPosition>,
    #[serde(default, deserialize_with = "de_null_default")]
    switches: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSpawn {
    #[serde(default)]
    zone_name: Option<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    categories: Vec<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    sides: Vec<String>,
    #[serde(default)]
    position: Option<CatalogPosition>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBoss {
    #[serde(default)]
    mob: Option<String>,
    #[serde(default)]
    spawn_chance: f64,
    #[serde(default, deserialize_with = "de_null_default")]
    spawn_locations: Vec<BossSpawnLocation>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLock {
    #[serde(default)]
    lock_type: Option<String>,
    #[serde(default)]
    needs_power: Option<bool>,
    #[serde(default)]
    key: Option<String>,
    #[serde(default)]
    position: Option<CatalogPosition>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTransit {
    id: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    map: Option<String>,
    #[serde(default)]
    position: Option<CatalogPosition>,
}

#[derive(Debug, Deserialize)]
pub(crate) struct RawTasksPayload {
    #[serde(default, deserialize_with = "de_null_default")]
    tasks: HashMap<String, RawTask>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTask {
    id: String,
    name: String,
    trader: String,
    #[serde(default)]
    map: Option<String>,
    #[serde(default)]
    min_player_level: i32,
    #[serde(default)]
    wiki_link: Option<String>,
    #[serde(default)]
    kappa_required: bool,
    #[serde(default, alias = "lightKeeperRequired", deserialize_with = "de_null_default")]
    lightkeeper_required: bool,
    #[serde(default)]
    experience: Option<i64>,
    #[serde(default)]
    finish_rewards: Option<RawRewards>,
    #[serde(default, deserialize_with = "de_null_default")]
    task_requirements: Vec<RawTaskRequirement>,
    #[serde(default, deserialize_with = "de_null_default")]
    objectives: Vec<RawTaskObjective>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRewards {
    #[serde(default, deserialize_with = "de_null_default")] trader_standing: Vec<RawStanding>,
    #[serde(default, deserialize_with = "de_null_default")] items: Vec<RawRewardItem>,
}
#[derive(Debug, Deserialize)]
struct RawStanding { trader: String, #[serde(alias = "value")] standing: f64 }
#[derive(Debug, Deserialize)]
struct RawRewardItem { item: String, count: u32 }

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTaskRequirement {
    task: String,
    #[serde(default, deserialize_with = "de_null_default")]
    status: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawObjectiveZone {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    map: Option<String>,
    #[serde(default)]
    position: Option<CatalogPosition>,
    #[serde(default, deserialize_with = "de_null_default")]
    outline: Vec<CatalogPosition>,
    #[serde(default)]
    top: Option<f64>,
    #[serde(default)]
    bottom: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPossibleLocation {
    #[serde(default)]
    map: Option<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    positions: Vec<CatalogPosition>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTaskObjective {
    id: String,
    #[serde(rename = "type", default)]
    obj_type: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    optional: bool,
    #[serde(default)]
    count: Option<i64>,
    #[serde(default)]
    found_in_raid: Option<bool>,
    #[serde(default, deserialize_with = "de_null_default")]
    items: Vec<String>,
    #[serde(default)]
    item: Option<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    maps: Vec<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    zones: Vec<RawObjectiveZone>,
    #[serde(default, deserialize_with = "de_null_default")]
    possible_locations: Vec<RawPossibleLocation>,
    #[serde(default, deserialize_with = "de_null_default")]
    required_keys: Vec<Vec<String>>,
    #[serde(default)]
    marker_item: Option<String>,
}

fn tr<'a>(dict: &'a HashMap<String, String>, key: &'a str) -> String {
    dict.get(key)
        .filter(|s| !s.trim().is_empty())
        .cloned()
        .unwrap_or_else(|| key.to_string())
}

fn item_ref(items_ru: &HashMap<String, String>, item_id: &str) -> ItemRef {
    let lookup_key = format!("{} Name", item_id);
    let name = items_ru
        .get(&lookup_key)
        .or_else(|| items_ru.get(item_id))
        .cloned()
        .unwrap_or_else(|| item_id.to_string());
    ItemRef { id: item_id.to_string(), name }
}

fn tr_item(items_ru: &HashMap<String, String>, item_id: &str) -> NamedRef {
    let item = item_ref(items_ru, item_id);
    NamedRef { id: Some(item.id), name: item.name }
}

fn canonical_map_order(norm: &str) -> Option<usize> {
    const CORE_MAPS: [&str; 12] = [
        "ground-zero",
        "customs",
        "woods",
        "factory",
        "interchange",
        "shoreline",
        "reserve",
        "lighthouse",
        "streets-of-tarkov",
        "the-lab",
        "the-labyrinth",
        "terminal",
    ];
    CORE_MAPS.iter().position(|&m| m == norm)
}

fn canonicalize_map_variant(norm: &str) -> Option<(&'static str, Option<&'static str>)> {
    match norm {
        "ground-zero" | "ground-zero-21" | "ground-zero-tutorial" => {
            Some(("ground-zero", Some("Эпицентр")))
        }
        "factory" | "night-factory" => Some(("factory", Some("Завод"))),
        _ => None,
    }
}

fn compute_outline_centroid(
    outline: &[CatalogPosition],
    top: Option<f64>,
    bottom: Option<f64>,
) -> Option<CatalogPosition> {
    if outline.is_empty() {
        return None;
    }
    let n = outline.len() as f64;
    let sum_x: f64 = outline.iter().map(|p| p.x).sum();
    let sum_y: f64 = outline.iter().map(|p| p.y).sum();
    let sum_z: f64 = outline.iter().map(|p| p.z).sum();
    let y = match (top, bottom) {
        (Some(t), Some(b)) => (t + b) / 2.0,
        _ => sum_y / n,
    };
    Some(CatalogPosition {
        x: (sum_x / n * 100.0).round() / 100.0,
        y: (y * 100.0).round() / 100.0,
        z: (sum_z / n * 100.0).round() / 100.0,
    })
}

/// Joins and translates the `json.tarkov.dev/pve/*` payloads into `TarkovCatalog`.
#[allow(clippy::too_many_arguments)]
pub fn parse_json_tarkov_dev_catalog(
    maps_json: &str,
    maps_ru_json: &str,
    tasks_json: &str,
    tasks_ru_json: &str,
    traders_json: &str,
    traders_ru_json: &str,
    items_ru_json: &str,
) -> Result<TarkovCatalog, ApiError> {
    parse_json_tarkov_dev_catalog_with_en(
        maps_json,
        maps_ru_json,
        None,
        tasks_json,
        tasks_ru_json,
        traders_json,
        traders_ru_json,
        items_ru_json,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn parse_json_tarkov_dev_catalog_with_en(
    maps_json: &str,
    maps_ru_json: &str,
    maps_en_json: Option<&str>,
    tasks_json: &str,
    tasks_ru_json: &str,
    traders_json: &str,
    traders_ru_json: &str,
    items_ru_json: &str,
) -> Result<TarkovCatalog, ApiError> {
    let maps_env: JsonEndpointEnvelope<RawMapsPayload> = serde_json::from_str(maps_json)?;
    let maps_ru: JsonEndpointEnvelope<HashMap<String, String>> = serde_json::from_str(maps_ru_json)?;
    let maps_en: HashMap<String, String> = maps_en_json
        .and_then(|s| serde_json::from_str::<JsonEndpointEnvelope<HashMap<String, String>>>(s).ok())
        .map(|e| e.data)
        .unwrap_or_default();
    let tasks_env: JsonEndpointEnvelope<RawTasksPayload> = serde_json::from_str(tasks_json)?;
    let tasks_ru: JsonEndpointEnvelope<HashMap<String, String>> =
        serde_json::from_str(tasks_ru_json)?;
    let common = crate::refresh::Common::parse(items_ru_json, traders_json, traders_ru_json)?;
    parse_catalog(&common, maps_env.data, maps_ru.data, maps_en, tasks_env.data, tasks_ru.data)
}

pub(crate) fn parse_catalog(
    common: &crate::refresh::Common,
    maps: RawMapsPayload,
    maps_ru: HashMap<String, String>,
    maps_en: HashMap<String, String>,
    tasks: RawTasksPayload,
    tasks_ru: HashMap<String, String>,
) -> Result<TarkovCatalog, ApiError> {
    let traders_ru = &common.traders_ru;
    let items_ru = &common.items_ru;
    let mobs = maps.mobs;

    // 1. Canonical MapRef index for every raw map ID (including night-factory / ground-zero variants)
    let mut map_ref_by_id: HashMap<String, MapRef> = HashMap::new();
    let mut map_en_name_by_id: HashMap<String, String> = HashMap::new();
    let mut canonical_id_by_norm: HashMap<String, String> = HashMap::new();
    for raw in maps.maps.values() {
        if canonical_map_order(raw.normalized_name.as_str()).is_some() {
            canonical_id_by_norm.insert(raw.normalized_name.clone(), raw.id.clone());
        }
    }

    for raw in maps.maps.values() {
        if let Some(en_n) = maps_en.get(&raw.name).filter(|s| !s.trim().is_empty()) {
            map_en_name_by_id.insert(raw.id.clone(), en_n.clone());
        }
        if let Some((canon_norm, canon_name_ru)) =
            canonicalize_map_variant(raw.normalized_name.as_str())
        {
            let canon_id = canonical_id_by_norm
                .get(canon_norm)
                .cloned()
                .unwrap_or_else(|| raw.id.clone());
            let name = canon_name_ru
                .map(|s| s.to_string())
                .unwrap_or_else(|| tr(&maps_ru, &raw.name));
            map_ref_by_id.insert(
                raw.id.clone(),
                MapRef {
                    id: canon_id,
                    name,
                    normalized_name: canon_norm.to_string(),
                },
            );
        } else {
            map_ref_by_id.insert(
                raw.id.clone(),
                MapRef {
                    id: raw.id.clone(),
                    name: tr(&maps_ru, &raw.name),
                    normalized_name: raw.normalized_name.clone(),
                },
            );
        }
    }

    // 2. Build primary CatalogMap entries
    let mut catalog_maps: Vec<CatalogMap> = Vec::new();
    for raw in maps.maps.values() {
        if canonical_map_order(raw.normalized_name.as_str()).is_none() {
            continue;
        }
        let switch_names: HashMap<&str, String> = raw
            .switches
            .iter()
            .map(|sw| (sw.id.as_str(), tr(&maps_ru, &sw.name)))
            .collect();

        let extracts: Vec<MapExtract> = raw
            .extracts
            .iter()
            .filter(|ex| ex.position.is_some())
            .map(|ex| MapExtract {
                id: ex.id.clone(),
                name: tr(&maps_ru, &ex.name),
                name_en: maps_en
                    .get(&ex.name)
                    .filter(|s| !s.trim().is_empty())
                    .cloned(),
                faction: ex.faction.clone(),
                position: ex.position.clone(),
                switches: ex
                    .switches
                    .iter()
                    .map(|sw_id| NamedRef {
                        id: Some(sw_id.clone()),
                        name: switch_names
                            .get(sw_id.as_str())
                            .cloned()
                            .unwrap_or_else(|| sw_id.clone()),
                    })
                    .collect(),
            })
            .collect();

        // Boss habitat coordinates never come from a player/AI sector.
        // Keep only raw PMC, Scav and sniper points, including old named Snipe zones.
        let spawns: Vec<MapSpawn> = raw
            .spawns
            .iter()
            .filter(|sp| {
                sp.position.is_some() && (sp.categories.iter().any(|category| {
                    ["player", "bot", "botpmc", "sniper"].iter()
                        .any(|kind| category.eq_ignore_ascii_case(kind))
                }) || sp.sides.iter().any(|s| s.eq_ignore_ascii_case("pmc"))
                    || sp.zone_name.as_deref().is_some_and(|z| z.as_bytes().windows(5).any(|s| s.eq_ignore_ascii_case(b"snipe"))))
            })
            .map(|sp| MapSpawn {
                zone_name: sp.zone_name.clone(),
                categories: sp.categories.clone(),
                sides: sp.sides.clone(),
                position: sp.position.clone(),
            })
            .collect();

        // Merge boss entries cleanly when there are multiple entries or zero chance
        let mut boss_map: BTreeMap<&str, BossSpawn> = BTreeMap::new();
        for b in &raw.bosses {
            if b.spawn_chance <= 0.0 {
                continue;
            }
            let Some(mob_id) = b.mob.as_deref() else {
                continue;
            };
            let entry = boss_map.entry(mob_id).or_insert_with(|| BossSpawn {
                boss: NamedRef {
                    id: Some(mob_id.to_string()),
                    name: tr(&maps_ru, mobs.get(mob_id).map_or(mob_id, |m| m.name.as_str())),
                },
                spawn_chance: b.spawn_chance,
                spawn_locations: Vec::with_capacity(b.spawn_locations.len()),
            });
            entry.spawn_chance = entry.spawn_chance.max(b.spawn_chance);
            for loc in &b.spawn_locations {
                // Translations are not unique. Keep every distinct raw key.
                if let Some(existing) = entry.spawn_locations.iter_mut()
                    .find(|item| item.zone_key.as_deref() == Some(loc.name.as_str()))
                {
                    existing.chance = existing.chance.max(loc.chance);
                } else {
                    entry.spawn_locations.push(BossSpawnLocation {
                        name: tr(&maps_ru, &loc.name),
                        zone_key: Some(loc.name.clone()),
                        chance: loc.chance,
                    });
                }
            }
        }

        let locks: Vec<MapLock> = raw
            .locks
            .iter()
            .filter(|lk| lk.position.is_some())
            .map(|lk| MapLock {
                lock_type: lk.lock_type.clone(),
                needs_power: lk.needs_power,
                key: lk.key.as_deref().map(|kid| tr_item(&items_ru, kid)),
                position: lk.position.clone(),
            })
            .collect();

        let transits: Vec<MapTransit> = raw
            .transits
            .iter()
            .filter(|tr_item_raw| tr_item_raw.position.is_some())
            .map(|tr_raw| MapTransit {
                id: tr_raw.id.clone(),
                description: tr_raw.description.as_deref().map(|d| tr(&maps_ru, d)),
                description_en: tr_raw
                    .description
                    .as_deref()
                    .and_then(|d| maps_en.get(d).filter(|s| !s.trim().is_empty()).cloned()),
                to_name_en: tr_raw
                    .map
                    .as_deref()
                    .and_then(|mid| map_en_name_by_id.get(mid).cloned()),
                to: tr_raw
                    .map
                    .as_deref()
                    .and_then(|mid| map_ref_by_id.get(mid).cloned()),
                position: tr_raw.position.clone(),
            })
            .collect();

        catalog_maps.push(CatalogMap {
            id: raw.id.clone(),
            name: tr(&maps_ru, &raw.name),
            normalized_name: raw.normalized_name.clone(),
            name_id: raw.name_id.clone(),
            wiki: raw.wiki.clone(),
            extracts,
            btr_stops: raw.btr_stops.iter().map(|stop| BtrStop {
                name: tr(&maps_ru, &stop.name),
                x: stop.x, y: stop.y, z: stop.z,
            }).collect(),
            spawns,
            bosses: boss_map.into_values().collect(),
            locks,
            transits,
        });
    }

    catalog_maps.sort_by_key(|m| canonical_map_order(&m.normalized_name).unwrap_or(99));

    // 3. Build trader and task name lookup tables
    let mut trader_ref_by_id: HashMap<String, NamedRef> = HashMap::new();
    for (key, tr_raw) in &common.traders {
        let id = tr_raw.id.as_ref().unwrap_or(key);
        trader_ref_by_id.insert(
            id.clone(),
            NamedRef {
                id: Some(id.clone()),
                name: tr(traders_ru, &tr_raw.name),
            },
        );
    }

    let task_name_by_id: HashMap<String, String> = tasks
        .tasks
        .values()
        .map(|t| (t.id.clone(), tr(&tasks_ru, &t.name)))
        .collect();

    // 4. Build CatalogTask entries
    let mut catalog_tasks: Vec<CatalogTask> = Vec::with_capacity(tasks.tasks.len());
    for raw in tasks.tasks.values() {
        let trader = trader_ref_by_id
            .get(&raw.trader)
            .cloned()
            .unwrap_or_else(|| NamedRef {
                id: Some(raw.trader.clone()),
                name: raw.trader.clone(),
            });

        let task_requirements = raw
            .task_requirements
            .iter()
            .map(|req| TaskRequirement {
                task: TaskIdName {
                    id: req.task.clone(),
                    name: task_name_by_id
                        .get(&req.task)
                        .cloned()
                        .unwrap_or_else(|| req.task.clone()),
                },
                status: req.status.clone(),
            })
            .collect();

        let mut objectives: Vec<TaskObjective> = Vec::with_capacity(raw.objectives.len());
        let mut all_task_maps: HashMap<String, MapRef> = HashMap::new();

        for o in &raw.objectives {
            // Canonical deduplicated map references for this objective
            let mut obj_maps_by_norm: HashMap<String, MapRef> = HashMap::new();
            for mid in &o.maps {
                if let Some(mref) = map_ref_by_id.get(mid) {
                    obj_maps_by_norm
                        .entry(mref.normalized_name.clone())
                        .or_insert_with(|| mref.clone());
                }
            }

            // Collect compact point pins from `zones` + `possibleLocations` (no zone polygons stored)
            let mut zones: Vec<ObjectiveZone> = Vec::new();
            let mut seen_points = HashSet::new();
            let point_key = |map: String, p: &CatalogPosition| {
                (map, p.x.round() as i64, p.y.round() as i64, p.z.round() as i64)
            };

            for z in &o.zones {
                let mref = z
                    .map
                    .as_deref()
                    .and_then(|mid| map_ref_by_id.get(mid).cloned());
                let pos = z
                    .position
                    .clone()
                    .or_else(|| compute_outline_centroid(&z.outline, z.top, z.bottom));
                let Some(pos) = pos else {
                    continue;
                };
                let norm = mref
                    .as_ref()
                    .map(|m| m.normalized_name.clone())
                    .unwrap_or_default();
                if let Some(ref m) = mref {
                    obj_maps_by_norm
                        .entry(m.normalized_name.clone())
                        .or_insert_with(|| m.clone());
                }
                if seen_points.insert(point_key(norm, &pos)) {
                    zones.push(ObjectiveZone {
                        id: z.id.clone(),
                        map: mref,
                        position: Some(pos),
                        outline: Vec::new(),
                        top: z.top,
                        bottom: z.bottom,
                    });
                }
            }

            for pl in &o.possible_locations {
                let mref = pl
                    .map
                    .as_deref()
                    .and_then(|mid| map_ref_by_id.get(mid).cloned());
                let norm = mref
                    .as_ref()
                    .map(|m| m.normalized_name.clone())
                    .unwrap_or_default();
                if let Some(ref m) = mref {
                    obj_maps_by_norm
                        .entry(m.normalized_name.clone())
                        .or_insert_with(|| m.clone());
                }
                for pos in pl.positions.iter().take(4) {
                    if seen_points.insert(point_key(norm.clone(), pos)) {
                        zones.push(ObjectiveZone {
                            id: None,
                            map: mref.clone(),
                            position: Some(pos.clone()),
                            outline: Vec::new(),
                            top: None,
                            bottom: None,
                        });
                    }
                }
            }

            for (norm, mref) in &obj_maps_by_norm {
                all_task_maps.entry(norm.clone()).or_insert_with(|| mref.clone());
            }

            let obj_maps: Vec<MapRef> = obj_maps_by_norm.into_values().collect();
            let required_keys: Vec<Vec<NamedRef>> = o
                .required_keys
                .iter()
                .map(|group| group.iter().map(|kid| tr_item(&items_ru, kid)).collect())
                .collect();
            let marker_item = o.marker_item.as_deref().map(|id| tr_item(&items_ru, id));
            let mut seen = HashSet::new();
            let items = o.items.iter().chain(o.item.iter())
                .filter(|id| !id.trim().is_empty() && seen.insert(*id))
                .map(|id| item_ref(items_ru, id)).collect();

            objectives.push(TaskObjective {
                id: o.id.clone(),
                obj_type: o.obj_type.clone(),
                description: tr(&tasks_ru, &o.description),
                optional: o.optional,
                count: o.count,
                found_in_raid: o.found_in_raid,
                items,
                maps: obj_maps,
                zones,
                required_keys,
                marker_item,
            });
        }

        let map = raw
            .map
            .as_deref()
            .and_then(|mid| map_ref_by_id.get(mid).cloned())
            .or_else(|| {
                if all_task_maps.len() == 1 {
                    all_task_maps.into_values().next()
                } else {
                    None
                }
            });

        catalog_tasks.push(CatalogTask {
            id: raw.id.clone(),
            name: tr(&tasks_ru, &raw.name),
            trader,
            map,
            min_player_level: raw.min_player_level,
            wiki_link: raw.wiki_link.clone(),
            kappa_required: raw.kappa_required,
            lightkeeper_required: raw.lightkeeper_required,
            finish_rewards: if raw.finish_rewards.is_none() && raw.experience.is_none() { None } else {
                Some(FinishRewards {
                    xp: raw.experience,
                    items: raw.finish_rewards.iter().flat_map(|r| &r.items).filter(|i| i.count > 0)
                        .map(|i| RewardItem { item: item_ref(items_ru, &i.item), count: i.count }).collect(),
                    trader_standing: raw.finish_rewards.iter().flat_map(|r| &r.trader_standing).map(|s| StandingReward {
                        trader: trader_ref_by_id.get(&s.trader).cloned().unwrap_or_else(|| NamedRef { id: Some(s.trader.clone()), name: s.trader.clone() }), standing: s.standing,
                    }).collect(),
                })
            },
            task_requirements,
            objectives,
        });
    }

    catalog_tasks.sort_by(|a, b| {
        a.min_player_level
            .cmp(&b.min_player_level)
            .then_with(|| a.trader.name.cmp(&b.trader.name))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(TarkovCatalog {
        updated_at: chrono::Utc::now().to_rfc3339(),
        source: "json.tarkov.dev (RU / PvE)".into(),
        maps: catalog_maps,
        tasks: catalog_tasks,
        hideout: Vec::new(),
        crafts: Vec::new(),
    })
}

pub async fn fetch_tarkov_dev_catalog() -> Result<TarkovCatalog, ApiError> {
    crate::refresh::catalog().await
}

const SVG_LIMIT: usize = 16 * 1024 * 1024;

fn map_svg_url(map_key: &str) -> Option<&'static str> {
    static URLS: std::sync::OnceLock<HashMap<String, String>> = std::sync::OnceLock::new();
    URLS.get_or_init(|| {
        let config: Vec<serde_json::Value> = serde_json::from_str(include_str!("../../../../src/data/maps_config.json")).unwrap();
        config.iter().filter_map(|entry| {
            let url = entry["maps"].as_array()?.iter().find_map(|view| view["svgPath"].as_str())?;
            Some((entry["normalizedName"].as_str()?.to_string(), url.to_string()))
        }).collect()
    }).get(map_key).map(String::as_str)
}

fn svg_candidate(text: &str) -> bool {
    text.len() <= SVG_LIMIT && text.contains("<svg") && !text.contains("<!ENTITY") && !text.contains("<!DOCTYPE")
}

pub async fn fetch_and_cache_svg(
    cache_dir: &Path,
    map_key: &str,
) -> Result<String, ApiError> {
    use std::io::{Read, Write};
    let svg_url = map_svg_url(map_key).ok_or_else(|| ApiError::ServerUnavailable("Неизвестная карта".into()))?;
    let svg_dir = cache_dir.join("svg");
    std::fs::create_dir_all(&svg_dir)?;
    let cached_path: PathBuf = svg_dir.join(format!("{map_key}.svg"));

    if let Ok(file) = std::fs::File::open(&cached_path) {
        let mut existing = String::new();
        if file.take(SVG_LIMIT as u64 + 1).read_to_string(&mut existing).is_ok() && svg_candidate(&existing) {
            return Ok(existing);
        }
    }

    let client = crate::refresh::svg_client()?;

    let github_fallback = svg_url.replace(
        "https://assets.tarkov.dev/maps/svg",
        "https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/main",
    );

    let mut svg_text = None;
    'source: for url in [svg_url, github_fallback.as_str()] {
        let Ok(mut resp) = client
            .get(url)
            .timeout(std::time::Duration::from_secs(20))
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() || resp.content_length().is_some_and(|n| n > SVG_LIMIT as u64) { continue; }
        let mut bytes = Vec::new();
        loop {
            match resp.chunk().await {
                Ok(Some(chunk)) if bytes.len() + chunk.len() <= SVG_LIMIT => bytes.extend_from_slice(&chunk),
                Ok(None) => break,
                _ => continue 'source,
            }
        }
        if let Ok(text) = String::from_utf8(bytes) {
            if svg_candidate(&text) { svg_text = Some(text); break; }
        }
    }

    let text = svg_text.ok_or_else(|| {
        ApiError::ServerUnavailable(format!("Не удалось загрузить SVG карты {}", map_key))
    })?;
    let mut tmp = tempfile::NamedTempFile::new_in(&svg_dir)?;
    tmp.write_all(text.as_bytes())?;
    tmp.persist(&cached_path).map_err(|err| err.error)?;
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::TempDir;

    fn parse_test_maps(maps: serde_json::Value, ru: serde_json::Value) -> TarkovCatalog {
        let empty = r#"{"data":{}}"#;
        parse_json_tarkov_dev_catalog(
            &json!({"data": {"maps": maps}}).to_string(), &json!({"data": ru}).to_string(),
            empty, empty, empty, empty, empty,
        ).unwrap()
    }

    #[test]
    fn btr_stops_translate_flat_points_and_survive_legacy_and_null_arrays() {
        let key = "Trading/Dialog/PlayerTaxi/test/Name";
        let stops = |count| (0..count).map(|i| json!({
            "name": key, "x": i, "y": 1.5, "z": -9.5,
        })).collect::<Vec<_>>();
        let catalog = parse_test_maps(json!({
            "w": {"id":"w","name":"W","normalizedName":"woods","btrStops":stops(8)},
            "s": {"id":"s","name":"S","normalizedName":"streets-of-tarkov","btrStops":stops(6)},
            "f": {"id":"f","name":"F","normalizedName":"factory","btrStops":null},
            "c": {"id":"c","name":"C","normalizedName":"customs"},
        }), json!({(key): "Депо"}));
        for (name, count) in [("woods", 8), ("streets-of-tarkov", 6), ("factory", 0), ("customs", 0)] {
            let map = catalog.maps.iter().find(|m| m.normalized_name == name).unwrap();
            let value = serde_json::to_value(map).unwrap();
            let stops = value["btrStops"].as_array().unwrap();
            assert_eq!(stops.len(), count);
            if count > 0 {
                assert_eq!(stops[1], json!({"name":"Депо","x":1.0,"y":1.5,"z":-9.5}));
            }
        }
        let old: CatalogMap = serde_json::from_value(json!({
            "id":"w","name":"W","normalizedName":"woods","btrStops":null,
        })).unwrap();
        assert_eq!(serde_json::to_value(old).unwrap()["btrStops"], json!([]));
    }

    #[test]
    fn raw_spawns_keep_player_scav_sniper_but_ignore_boss_only_sectors() {
        let catalog = parse_test_maps(json!({
            "m": {
                "id": "m", "name": "Map", "normalizedName": "customs",
                "bosses": [
                    {"mob": "bossBully", "spawnChance": 0.75, "spawnLocations": [{"name": "ZoneScavBase", "chance": 1.0}]},
                    {"mob": "pmcBEAR", "spawnChance": 1.0, "spawnLocations": [{"name": "ZoneOldAZS", "chance": 1.0}]},
                    {"mob": "bossKnight", "spawnChance": 0.0, "spawnLocations": [{"name": "ZoneGasStation", "chance": 1.0}]}
                ],
                "spawns": [
                    {"zoneName": "ZoneScavBase", "categories": ["boss"], "sides": ["scav"], "position": {"x": 1, "y": 2, "z": 3}},
                    {"zoneName": "ZoneOldAZS", "categories": ["boss"], "sides": ["scav"], "position": {"x": 1, "y": 2, "z": 3}},
                    {"zoneName": "ZoneSnipeBrige", "categories": ["sniper"], "sides": ["scav"], "position": {"x": 1, "y": 2, "z": 3}},
                    {"zoneName": "ZoneGasStation", "categories": ["boss"], "sides": ["scav"], "position": {"x": 1, "y": 2, "z": 3}},
                    {"zoneName": "ZoneBlockPost", "categories": ["bot"], "sides": ["scav"], "position": {"x": 1, "y": 2, "z": 3}},
                    {"zoneName": "ZoneDormitory", "categories": ["player"], "sides": ["pmc"], "position": {"x": 1, "y": 2, "z": 3}},
                    {"zoneName": "ZoneScavBase", "categories": ["boss"], "sides": ["scav"]}
                ]
            }
        }), json!({}));
        let zones: Vec<&str> = catalog.maps[0].spawns.iter()
            .filter_map(|sp| sp.zone_name.as_deref()).collect();
        assert_eq!(zones, ["ZoneSnipeBrige", "ZoneBlockPost", "ZoneDormitory"]);
    }

    #[test]
    fn duplicate_bosses_keep_all_distinct_keys_even_with_identical_translations() {
        for (map, mob) in [("reserve", "PmcBot"), ("lighthouse", "exUsecFree")] {
            let catalog = parse_test_maps(json!({"m": {
                "id":"m","name":"Map","normalizedName":map,"bosses":[
                    {"mob": mob, "spawnChance": 0.5, "spawnLocations":[{"name":"ZoneA","chance":0.1}]},
                    {"mob": mob, "spawnChance": 0.8, "spawnLocations":[{"name":"ZoneB","chance":0.2}]},
                    {"mob": mob, "spawnChance": 0.4, "spawnLocations":[{"name":"ZoneA","chance":0.3}]}
                ]
            }}), json!({"ZoneA":"Парк","ZoneB":"Парк"}));
            let bosses = &catalog.maps[0].bosses;
            assert_eq!(bosses.len(), 1);
            assert_eq!(bosses[0].spawn_chance, 0.8);
            assert_eq!(bosses[0].spawn_locations.len(), 2);
            let locations = serde_json::to_value(&bosses[0].spawn_locations).unwrap();
            assert_eq!(locations[0], json!({"name":"Парк","zoneKey":"ZoneA","chance":0.3}));
            assert_eq!(locations[1]["zoneKey"], "ZoneB");
        }
        let legacy: BossSpawnLocation = serde_json::from_str(r#"{"name":"Парк"}"#).unwrap();
        assert_eq!(legacy.name, "Парк");
    }

    #[test]
    fn objective_pins_keep_distinct_floors_and_merge_duplicates_across_sources() {
        let maps = r#"{"data":{"maps":{"m":{"id":"m","name":"Map","normalizedName":"customs"}}}}"#;
        let tasks = r#"{"data":{"tasks":{"q":{
            "id":"q","name":"Quest","trader":"t","objectives":[{
                "id":"o",
                "zones":[
                    {"map":"m","position":{"x":8,"y":-3,"z":10}},
                    {"map":"m","position":{"x":8,"y":-3,"z":10}},
                    {"map":"m","outline":[{"x":7,"z":9},{"x":9,"z":11}],"bottom":0,"top":2}
                ],
                "possibleLocations":[{"map":"m","positions":[
                    {"x":8,"y":1,"z":10}, {"x":8,"y":5,"z":10},
                    {"x":8,"y":5,"z":10}, {"x":8,"y":9,"z":10}
                ]}]
            }]
        }}}}"#;
        let empty = r#"{"data":{}}"#;
        let catalog = parse_json_tarkov_dev_catalog(maps, empty, tasks, empty, empty, empty, empty)
            .unwrap();
        let heights: Vec<_> = catalog.tasks[0].objectives[0].zones.iter()
            .map(|zone| zone.position.as_ref().unwrap().y)
            .collect();
        assert_eq!(heights, [-3.0, 1.0, 5.0, 9.0]);
    }

    #[test]
    fn parses_json_tarkov_dev_ru_pve_endpoints() {
        let maps_json = r#"{
          "data": {
            "maps": {
              "m1": {
                "id": "56f40101d2720b2a4d8b45d6",
                "name": "56f40101d2720b2a4d8b45d6 Name",
                "normalizedName": "customs",
                "nameId": "bigmap",
                "extracts": [
                  {
                    "id": "ex1",
                    "name": "ex_zb1011",
                    "faction": "pmc",
                    "position": { "x": 585.0, "y": 1.0, "z": -130.0 },
                    "switches": ["sw1"]
                  }
                ],
                "spawns": [
                  { "zoneName": "Boiler", "categories": ["player"], "sides": ["pmc"], "position": { "x": 540.0, "y": 1.0, "z": 15.0 } },
                  { "zoneName": "ScavOnly", "categories": ["bot"], "sides": ["scav"], "position": { "x": 100.0, "y": 1.0, "z": 10.0 } }
                ],
                "bosses": [
                  { "mob": "bossBully", "spawnChance": 0.75, "spawnLocations": [{ "name": "ZoneDormitory", "chance": 0.5 }] }
                ],
                "locks": [
                  { "lockType": "door", "needsPower": false, "key": "k308", "position": { "x": 160.0, "y": 8.0, "z": 180.0 } }
                ],
                "transits": [
                  { "id": "tr1", "description": "tr_to_factory", "map": "59fc81d786f774390775787e", "position": { "x": 35.0, "y": 1.0, "z": -15.0 } }
                ],
                "switches": [
                  { "id": "sw1", "name": "sw1_name" }
                ]
              },
              "m2_night": {
                "id": "59fc81d786f774390775787e",
                "name": "59fc81d786f774390775787e Name",
                "normalizedName": "night-factory",
                "nameId": "factory4_night"
              },
              "m2": {
                "id": "55f2d3fd4bdc2d5f408b4567",
                "name": "55f2d3fd4bdc2d5f408b4567 Name",
                "normalizedName": "factory",
                "nameId": "factory4_day"
              }
            },
            "mobs": {
              "bossBully": { "name": "bossBully Name" }
            }
          }
        }"#;

        let maps_ru_json = r#"{
          "data": {
            "56f40101d2720b2a4d8b45d6 Name": "Таможня",
            "55f2d3fd4bdc2d5f408b4567 Name": "Завод",
            "59fc81d786f774390775787e Name": "Ночной Завод",
            "ex_zb1011": "ЗБ-1011",
            "sw1_name": "Рубильник питания",
            "bossBully Name": "Решала",
            "ZoneDormitory": "Общежития",
            "tr_to_factory": "Переход на Завод"
          }
        }"#;

        let traders_json = r#"{
          "data": {
            "t_prapor": { "id": "t_prapor", "name": "t_prapor Nickname" }
          }
        }"#;
        let traders_ru_json = r#"{
          "data": {
            "t_prapor Nickname": "Прапор"
          }
        }"#;
        let items_ru_json = r#"{
          "data": {
            "k308 Name": "Ключ от комнаты 308",
            "marker1 Name": "Маркер MS2000"
          }
        }"#;
        let tasks_json = r#"{
          "data": {
            "tasks": {
              "q1": {
                "id": "q1",
                "name": "q1 name",
                "trader": "t_prapor",
                "map": "56f40101d2720b2a4d8b45d6",
                "minPlayerLevel": 2,
                "kappaRequired": true,
                "experience": 10000,
                "finishRewards": {"traderStanding":[{"trader":"t_prapor","standing":0.1}],"items":[{"item":"marker1","count":2}]},
                "lightkeeperRequired": true,
                "taskRequirements": [
                  { "task": "q0", "status": ["complete"] }
                ],
                "objectives": [
                  {
                    "id": "o1",
                    "type": "findQuestItem",
                    "description": "o1 desc",
                    "optional": false,
                    "count": null,
                    "maps": ["56f40101d2720b2a4d8b45d6", "59fc81d786f774390775787e"],
                    "zones": [
                      {
                        "id": "z1",
                        "map": "56f40101d2720b2a4d8b45d6",
                        "outline": [
                          { "x": 100.0, "y": 0.0, "z": 10.0 },
                          { "x": 120.0, "y": 4.0, "z": 30.0 }
                        ],
                        "top": 6.0,
                        "bottom": 2.0
                      }
                    ],
                    "possibleLocations": [
                      {
                        "map": "56f40101d2720b2a4d8b45d6",
                        "positions": [{ "x": 200.0, "y": 1.0, "z": -50.0 }]
                      }
                    ],
                    "requiredKeys": [["k308"]],
                    "markerItem": "marker1"
                  }
                ]
              },
              "q0": {
                "id": "q0",
                "name": "q0 name",
                "trader": "t_prapor",
                "minPlayerLevel": 1,
                "objectives": []
              }
            }
          }
        }"#;
        let tasks_ru_json = r#"{
          "data": {
            "q0 name": "Проба пера",
            "q1 name": "Проверка на вшивость",
            "o1 desc": "Забрать часы на стройке"
          }
        }"#;

        let cat = parse_json_tarkov_dev_catalog(
            maps_json,
            maps_ru_json,
            tasks_json,
            tasks_ru_json,
            traders_json,
            traders_ru_json,
            items_ru_json,
        )
        .unwrap();

        // night-factory filtered out from primary maps; customs & factory remain
        assert_eq!(cat.maps.len(), 2);
        let customs = cat.maps.iter().find(|m| m.normalized_name == "customs").unwrap();
        assert_eq!(customs.name, "Таможня");
        assert_eq!(customs.extracts[0].name, "ЗБ-1011");
        assert_eq!(customs.extracts[0].switches[0].name, "Рубильник питания");
        assert_eq!(customs.spawns.len(), 2);
        let spawns = serde_json::to_value(&customs.spawns).unwrap();
        for (role, side, x) in [("player", "pmc", 540.0), ("bot", "scav", 100.0)] {
            assert!(spawns.as_array().unwrap().iter().any(|s|
                s["categories"] == json!([role]) && s["sides"] == json!([side])
                    && s["position"]["x"] == json!(x)
            ));
        }
        assert_eq!(customs.bosses[0].boss.name, "Решала");
        assert_eq!(customs.locks[0].key.as_ref().unwrap().name, "Ключ от комнаты 308");
        assert_eq!(
            customs.transits[0].to.as_ref().unwrap().normalized_name,
            "factory"
        );

        assert_eq!(cat.tasks.len(), 2);
        assert_eq!(cat.tasks[0].name, "Проба пера");
        let q1 = &cat.tasks[1];
        let rewards = q1.finish_rewards.as_ref().unwrap();
        assert_eq!(rewards.xp, Some(10000));
        assert_eq!(rewards.trader_standing[0].standing, 0.1);
        assert_eq!(rewards.trader_standing[0].trader.name, "Прапор");
        assert_eq!(rewards.items[0].count, 2);
        assert_eq!(rewards.items[0].item.name, "Маркер MS2000");
        assert!(cat.tasks[0].finish_rewards.is_none());
        assert!(q1.kappa_required);
        assert_eq!(serde_json::to_value(q1).unwrap()["lightkeeperRequired"], true);
        assert_eq!(serde_json::to_value(&cat.tasks[0]).unwrap()["lightkeeperRequired"], false);
        assert_eq!(q1.name, "Проверка на вшивость");
        assert_eq!(q1.trader.name, "Прапор");
        assert_eq!(q1.task_requirements[0].task.name, "Проба пера");
        assert_eq!(q1.objectives[0].description, "Забрать часы на стройке");
        assert_eq!(q1.objectives[0].zones.len(), 2);
        assert_eq!(
            q1.objectives[0].zones[0].position.as_ref().unwrap().x,
            110.0
        );
        assert_eq!(
            q1.objectives[0].zones[0].position.as_ref().unwrap().y,
            4.0
        );
        assert_eq!(
            q1.objectives[0].required_keys[0][0].name,
            "Ключ от комнаты 308"
        );
        assert_eq!(
            q1.objectives[0].marker_item.as_ref().unwrap().name,
            "Маркер MS2000"
        );
    }

    #[tokio::test]
    async fn fetch_and_cache_svg_reads_existing_local_cache() {
        let tmp = TempDir::new().unwrap();
        let svg_dir = tmp.path().join("svg");
        std::fs::create_dir_all(&svg_dir).unwrap();
        std::fs::write(
            svg_dir.join("customs.svg"),
            "<svg viewBox=\"0 0 100 100\"></svg>",
        )
        .unwrap();

        assert!(fetch_and_cache_svg(tmp.path(), "unknown").await.is_err());
        assert_eq!(map_svg_url("customs"), Some("https://assets.tarkov.dev/maps/svg/Customs.svg"));
        let got = fetch_and_cache_svg(tmp.path(), "customs")
            .await
            .unwrap();
        assert!(got.contains("<svg"));
    }

    #[test]
    fn parses_bilingual_extract_and_transit_en_names() {
        let maps_json = r#"{
          "data": {
            "maps": {
              "m1": {
                "id": "56f40101d2720b2a4d8b45d6",
                "name": "56f40101d2720b2a4d8b45d6 Name",
                "normalizedName": "customs",
                "extracts": [
                  { "id": "ex1", "name": "ex_zb1011", "faction": "pmc", "position": { "x": 10.0, "y": 0.0, "z": 10.0 } }
                ],
                "transits": [
                  { "id": "tr1", "description": "tr_to_factory", "map": "55f2d3fd4bdc2d5f408b4567", "position": { "x": 20.0, "y": 0.0, "z": 20.0 } }
                ]
              },
              "m2": {
                "id": "55f2d3fd4bdc2d5f408b4567",
                "name": "55f2d3fd4bdc2d5f408b4567 Name",
                "normalizedName": "factory"
              }
            }
          }
        }"#;
        let maps_ru_json = r#"{ "data": { "56f40101d2720b2a4d8b45d6 Name": "Таможня", "55f2d3fd4bdc2d5f408b4567 Name": "Завод", "ex_zb1011": "ЗБ-1011", "tr_to_factory": "Переход на Завод" } }"#;
        let maps_en_json = r#"{ "data": { "56f40101d2720b2a4d8b45d6 Name": "Customs", "55f2d3fd4bdc2d5f408b4567 Name": "Factory", "ex_zb1011": "ZB-1011", "tr_to_factory": "Transit to Factory" } }"#;
        let empty = r#"{ "data": {} }"#;
        let empty_tasks = r#"{ "data": { "tasks": {} } }"#;

        let cat = parse_json_tarkov_dev_catalog_with_en(
            maps_json,
            maps_ru_json,
            Some(maps_en_json),
            empty_tasks,
            empty,
            empty,
            empty,
            empty,
        )
        .unwrap();

        let customs = cat.maps.iter().find(|m| m.normalized_name == "customs").unwrap();
        assert_eq!(customs.extracts[0].name, "ЗБ-1011");
        assert_eq!(customs.extracts[0].name_en.as_deref(), Some("ZB-1011"));
        assert_eq!(customs.transits[0].description_en.as_deref(), Some("Transit to Factory"));
        assert_eq!(customs.transits[0].to_name_en.as_deref(), Some("Factory"));
    }
}
