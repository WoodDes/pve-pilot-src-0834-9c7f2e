use crate::market::caliber_display_label;
use crate::tarkov_api::ApiError;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{HashMap, HashSet};

fn de_null_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    T: Default + Deserialize<'de>,
    D: Deserializer<'de>,
{
    Ok(Option::<T>::deserialize(deserializer)?.unwrap_or_default())
}

pub const WEAPON_CATALOG_SCHEMA_VERSION: u32 = 2;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModPriceOption {
    pub price_rub: i64,
    pub source_type: String,
    #[serde(default)]
    pub trader_name: Option<String>,
    #[serde(default)]
    pub trader_level: Option<u32>,
    #[serde(default)]
    pub currency: Option<String>,
    #[serde(default)]
    pub price_raw: Option<i64>,
    #[serde(default)]
    pub task_unlock: bool,
    #[serde(default)]
    pub min_flea_level: Option<u32>,
    #[serde(default)]
    pub last_scan: Option<String>,
    #[serde(default)]
    pub barter_desc: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeaponSlotDef {
    pub id: String,
    pub name: String,
    pub name_id: String,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub allowed_item_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeaponBase {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub en_slug: String,
    #[serde(default)]
    pub icon_link: String,
    #[serde(default)]
    pub image_link: String,
    pub class_key: String,
    pub class_name: String,
    pub caliber: String,
    pub caliber_label: String,
    pub weight: f64,
    pub width: u32,
    pub height: u32,
    pub ergonomics: f64,
    pub recoil_vertical: i32,
    pub recoil_horizontal: i32,
    pub center_of_impact: f64,
    pub effective_distance: i32,
    pub sighting_range: i32,
    pub fire_rate: i32,
    #[serde(default)]
    pub fire_modes: Vec<String>,
    #[serde(default)]
    pub default_ammo_id: Option<String>,
    #[serde(default)]
    pub allowed_ammo_ids: Vec<String>,
    #[serde(default)]
    pub default_preset_id: Option<String>,
    #[serde(default)]
    pub preset_ids: Vec<String>,
    #[serde(default)]
    pub slots: Vec<WeaponSlotDef>,
    #[serde(default)]
    pub best_price: Option<ModPriceOption>,
    #[serde(default)]
    pub all_prices: Vec<ModPriceOption>,
    #[serde(default)]
    pub flea_price: Option<i64>,
    #[serde(default)]
    pub min_flea_level: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeaponMod {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub en_slug: String,
    #[serde(default)]
    pub icon_link: String,
    pub weight: f64,
    pub width: u32,
    pub height: u32,
    pub ergonomics_modifier: f64,
    pub recoil_modifier: f64,
    pub accuracy_modifier: f64,
    pub velocity_modifier: f64,
    pub loudness: f64,
    pub sighting_range: f64,
    #[serde(default)]
    pub zoom_levels: Vec<Vec<f64>>,
    pub center_of_impact: f64,
    #[serde(default)]
    pub capacity: Option<i32>,
    #[serde(default)]
    pub slots: Vec<WeaponSlotDef>,
    #[serde(default)]
    pub conflicting_item_ids: Vec<String>,
    #[serde(default)]
    pub conflicting_slot_ids: Vec<String>,
    #[serde(default)]
    pub best_price: Option<ModPriceOption>,
    #[serde(default)]
    pub all_prices: Vec<ModPriceOption>,
    #[serde(default)]
    pub flea_price: Option<i64>,
    #[serde(default)]
    pub min_flea_level: Option<u32>,
    #[serde(default)]
    pub last_scan: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeaponAmmo {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub caliber: String,
    pub caliber_label: String,
    pub initial_speed: f64,
    pub accuracy_modifier: f64,
    pub recoil_modifier: f64,
    pub damage: i32,
    pub penetration_power: i32,
    pub weight: f64,
    #[serde(default)]
    pub icon_link: String,
    #[serde(default)]
    pub best_price: Option<ModPriceOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeaponPreset {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub base_weapon_id: String,
    pub is_default: bool,
    #[serde(default)]
    pub image_link: String,
    #[serde(default)]
    pub item_ids: Vec<String>,
    pub ergonomics: f64,
    pub recoil_vertical: i32,
    pub recoil_horizontal: i32,
    #[serde(default)]
    pub moa: Option<f64>,
    #[serde(default)]
    pub buy_from_trader: Option<ModPriceOption>,
    #[serde(default)]
    pub flea_price: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BarterPart {
    pub item: String, pub count: f64,
    #[serde(default, skip_serializing_if="Option::is_none")] pub min_level: Option<u32>,
    #[serde(default, skip_serializing_if="serde_json::Map::is_empty")] pub attributes: serde_json::Map<String,serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogBarter {
    pub id: String, pub trader: String, pub min_trader_level: Option<u32>,
    pub task_unlock: Option<String>, pub offered: BarterPart, pub required: Vec<BarterPart>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemDetails {
    #[serde(default, skip_serializing_if="Option::is_none")] pub uses: Option<u64>,
    #[serde(default, skip_serializing_if="Option::is_none")] pub armor_class: Option<u64>,
    #[serde(default, skip_serializing_if="Option::is_none")] pub material: Option<String>,
    #[serde(default, skip_serializing_if="Vec::is_empty")] pub zones: Vec<String>,
    #[serde(default, skip_serializing_if="Vec::is_empty")] pub stim_types: Vec<String>,
}

fn compact_details(p: &serde_json::Value) -> Option<ItemDetails> {
    let kind = p["propertiesType"].as_str()?;
    let mut d = ItemDetails::default();
    if kind == "ItemPropertiesKey" { d.uses = p["uses"].as_u64(); }
    if p["class"].is_number() && (p["material"].is_string() || p["zones"].is_array()) {
        d.armor_class = p["class"].as_u64(); d.material = p["material"].as_str().map(str::to_string);
        d.zones = p["zones"].as_array().into_iter().flatten().filter_map(|v| v.as_str().map(str::to_string)).collect();
    }
    if kind == "ItemPropertiesStim" {
        for effect in p["stimEffects"].as_array().into_iter().flatten() {
            if let Some(t) = effect["type"].as_str() {
                let label = match effect["skill"].as_str() { Some(skill) => format!("{t}:{skill}"), None => t.to_owned() };
                if !d.stim_types.contains(&label) { d.stim_types.push(label); }
            }
        }
    }
    (d != ItemDetails::default()).then_some(d)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeaponCatalog {
    #[serde(default, skip_serializing_if="Vec::is_empty")] pub barters: Vec<CatalogBarter>,
    #[serde(default, skip_serializing_if="HashMap::is_empty")] pub item_details: HashMap<String, ItemDetails>,
    #[serde(default)]
    pub schema_version: u32,
    pub updated_at: String,
    pub source: String,
    pub weapons: Vec<WeaponBase>,
    pub mods: Vec<WeaponMod>,
    pub ammos: Vec<WeaponAmmo>,
    pub presets: Vec<WeaponPreset>,
}

impl Default for WeaponCatalog {
    fn default() -> Self {
        Self {
            schema_version: WEAPON_CATALOG_SCHEMA_VERSION,
            updated_at: String::new(),
            source: "empty".into(),
            barters: Vec::new(), item_details: HashMap::new(),
            weapons: Vec::new(),
            mods: Vec::new(),
            ammos: Vec::new(),
            presets: Vec::new(),
        }
    }
}

#[derive(Debug, Deserialize)]
struct Envelope<T> {
    data: T,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawItemsData {
    #[serde(default, deserialize_with = "de_null_default")]
    items: HashMap<String, RawItem>,
    #[serde(default, deserialize_with = "de_null_default")]
    handbook_categories: HashMap<String, RawHandbookCat>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawHandbookCat {
    #[serde(default)]
    name: String,
    #[serde(default)]
    normalized_name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawItem {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    short_name: String,
    #[serde(default)]
    normalized_name: String,
    #[serde(default)]
    icon_link: Option<String>,
    #[serde(default)]
    image512px_link: Option<String>,
    #[serde(default)]
    inspect_image_link: Option<String>,
    #[serde(default)]
    weight: Option<f64>,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    base_price: Option<i64>,
    #[serde(default)]
    avg24h_price: Option<i64>,
    #[serde(default)]
    last_low_price: Option<i64>,
    #[serde(default)]
    min_level_for_flea: Option<u32>,
    #[serde(default)]
    last_scan: Option<String>,
    #[serde(default)]
    ergonomics_modifier: Option<f64>,
    #[serde(default)]
    recoil_modifier: Option<f64>,
    #[serde(default)]
    accuracy_modifier: Option<f64>,
    #[serde(default)]
    velocity: Option<f64>,
    #[serde(default)]
    loudness: Option<f64>,
    #[serde(default, deserialize_with = "de_null_default")]
    types: Vec<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    handbook_categories: Vec<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    conflicting_items: Vec<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    conflicting_slot_ids: Vec<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    contains_items: Vec<RawContainedItem>,
    #[serde(default, deserialize_with = "de_null_default")]
    buy_from_trader: Vec<RawBuyOffer>,
    #[serde(default)]
    properties: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawContainedItem {
    #[serde(default)]
    item: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBuyOffer {
    #[serde(default)]
    trader: String,
    #[serde(default)]
    price: Option<i64>,
    #[serde(default, rename = "priceRUB")]
    price_rub: Option<i64>,
    #[serde(default)]
    currency: String,
    #[serde(default)]
    min_trader_level: Option<u32>,
    #[serde(default)]
    task_unlock: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawBarter {
    #[serde(default)] id: String,
    #[serde(default)]
    trader: String,
    #[serde(default)]
    min_trader_level: Option<u32>,
    #[serde(default)]
    task_unlock: Option<serde_json::Value>,
    #[serde(default, deserialize_with = "de_null_default")]
    required_items: Vec<RawBarterReq>,
    #[serde(default)]
    offered_item: Option<RawBarterOffered>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBarterReq {
    #[serde(default)]
    item: String,
    #[serde(default)]
    count: f64,
    #[serde(default)] min_level: Option<u32>,
    #[serde(default, deserialize_with="de_null_default")] attributes: serde_json::Map<String,serde_json::Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBarterOffered {
    #[serde(default)]
    item: String,
    #[serde(default)]
    count: Option<f64>,
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum BarterData {
    List(Vec<RawBarter>),
    Nested { barters: Vec<RawBarter> },
}

fn tr<'a>(dict: &'a HashMap<String, String>, key: &'a str) -> String {
    dict.get(key)
        .filter(|s| !s.trim().is_empty())
        .cloned()
        .unwrap_or_else(|| key.to_string())
}

fn translate_slot_name(dict: &HashMap<String, String>, raw_name: &str, name_id: &str) -> String {
    if let Some(t) = dict.get(raw_name).filter(|s| !s.trim().is_empty()) {
        return t.clone();
    }
    let upper = raw_name.to_ascii_uppercase();
    let nid = name_id.to_ascii_lowercase();
    match upper.as_str() {
        "MOD_GAS_BLOCK" => "Газ. кам.".into(),
        "MOD_MUZZLE" => "Дульн.".into(),
        "MOD_PISTOL_GRIP" => "Рукоятка".into(),
        "MOD_RECIEVER" | "MOD_RECEIVER" => "Ств. кор.".into(),
        "MOD_SIGHT_REAR" => "Целик".into(),
        "MOD_SIGHT_FRONT" => "Мушка".into(),
        "MOD_STOCK" => "Приклад".into(),
        "MOD_MAGAZINE" => "Магазин".into(),
        "MOD_MOUNT" => "Крепление".into(),
        "MOD_CHARGE" => "Рук. затв.".into(),
        "MOD_HANDGUARD" => "Цевьё".into(),
        "MOD_FOREGRIP" => "Ц. рукоят.".into(),
        "MOD_BARREL" => "Ствол".into(),
        "MOD_SCOPE" => "Прицел".into(),
        "MOD_TACTICAL" => "Такт. блок".into(),
        "MOD_BIPOD" => "Сошки".into(),
        "MOD_LAUNCHER" => "Подствол".into(),
        "MOD_FLASHLIGHT" => "Фонарь".into(),
        _ => {
            if nid.contains("scope") || nid.contains("optic") {
                "Прицел".into()
            } else if nid.contains("mount") {
                "Крепление".into()
            } else if nid.contains("tactical") {
                "Такт. блок".into()
            } else if nid.contains("foregrip") {
                "Такт. рук.".into()
            } else if nid.contains("muzzle") {
                "Дульн.".into()
            } else if nid.contains("handguard") {
                "Цевьё".into()
            } else if nid.contains("stock") {
                "Приклад".into()
            } else if nid.contains("barrel") {
                "Ствол".into()
            } else if nid.contains("bipod") {
                "Сошки".into()
            } else if nid.contains("catch") {
                "Защёлка".into()
            } else if nid.contains("trigger") {
                "Спуск".into()
            } else if nid.contains("hammer") {
                "Курок".into()
            } else if !raw_name.trim().is_empty() {
                raw_name.to_string()
            } else {
                name_id.to_string()
            }
        }
    }
}

fn parse_slots(props: Option<&serde_json::Value>, items_ru: &HashMap<String, String>) -> Vec<WeaponSlotDef> {
    let Some(arr) = props
        .and_then(|p| p.as_object())
        .and_then(|o| o.get("slots"))
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(arr.len());
    for sl in arr {
        let Some(obj) = sl.as_object() else { continue };
        let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let raw_name = obj.get("name").and_then(|v| v.as_str()).unwrap_or_default();
        let name_id = obj.get("nameId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        let required = obj.get("required").and_then(|v| v.as_bool()).unwrap_or(false);
        let allowed_item_ids: Vec<String> = obj
            .get("filters")
            .and_then(|f| f.as_object())
            .and_then(|f| f.get("allowedItems"))
            .and_then(|a| a.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| {
                        x.as_str()
                            .map(|s| s.to_string())
                            .or_else(|| x.as_object().and_then(|o| o.get("id")).and_then(|v| v.as_str()).map(|s| s.to_string()))
                    })
                    .collect()
            })
            .unwrap_or_default();
        if id.is_empty() && name_id.is_empty() {
            continue;
        }
        out.push(WeaponSlotDef {
            id,
            name: translate_slot_name(items_ru, raw_name, &name_id),
            name_id,
            required,
            allowed_item_ids,
        });
    }
    out
}

fn prop_f64(props: Option<&serde_json::Value>, key: &str) -> Option<f64> {
    props
        .and_then(|p| p.as_object())
        .and_then(|o| o.get(key))
        .and_then(|v| v.as_f64())
}

fn prop_i32(props: Option<&serde_json::Value>, key: &str) -> Option<i32> {
    props
        .and_then(|p| p.as_object())
        .and_then(|o| o.get(key))
        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f.round() as i64)))
        .map(|n| n as i32)
}

fn prop_str(props: Option<&serde_json::Value>, key: &str) -> Option<String> {
    props
        .and_then(|p| p.as_object())
        .and_then(|o| o.get(key))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

fn prop_str_vec(props: Option<&serde_json::Value>, key: &str) -> Vec<String> {
    props
        .and_then(|p| p.as_object())
        .and_then(|o| o.get(key))
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

fn item_unit_price(raw: &RawItem) -> Option<i64> {
    let flea = raw
        .avg24h_price
        .filter(|&v| v > 0)
        .or_else(|| raw.last_low_price.filter(|&v| v > 0));
    let trader = raw
        .buy_from_trader
        .iter()
        .filter(|o| !o.trader.eq_ignore_ascii_case("fleaMarket"))
        .filter_map(|o| o.price_rub.filter(|&p| p > 0))
        .min();
    match (flea, trader) {
        (Some(f), Some(t)) => Some(f.min(t)),
        (Some(f), None) => Some(f),
        (None, Some(t)) => Some(t),
        (None, None) => raw.base_price.filter(|&v| v > 0),
    }
}

fn collect_price_options(
    raw: &RawItem,
    barters_by_offered: &HashMap<String, Vec<&RawBarter>>,
    all_items: &HashMap<String, RawItem>,
    items_ru: &HashMap<String, String>,
    trader_names: &HashMap<String, String>,
) -> Vec<ModPriceOption> {
    let mut opts = Vec::new();

    for off in &raw.buy_from_trader {
        if off.trader.eq_ignore_ascii_case("fleaMarket") {
            continue;
        }
        let Some(pr_rub) = off.price_rub.filter(|&p| p > 0) else {
            continue;
        };
        let min_lvl = off.min_trader_level.unwrap_or(1).max(1);
        let task_unlock = matches!(&off.task_unlock, Some(v) if !v.is_null());
        let trader_name = trader_names
            .get(&off.trader)
            .cloned()
            .unwrap_or_else(|| off.trader.clone());
        let currency = if off.currency.trim().is_empty() {
            "RUB".to_string()
        } else {
            off.currency.clone()
        };
        opts.push(ModPriceOption {
            price_rub: pr_rub,
            source_type: "trader".into(),
            trader_name: Some(trader_name),
            trader_level: Some(min_lvl),
            currency: Some(currency),
            price_raw: off.price.filter(|&p| p > 0).or(Some(pr_rub)),
            task_unlock,
            min_flea_level: None,
            last_scan: None,
            barter_desc: None,
        });
    }

    if let Some(barters) = barters_by_offered.get(&raw.id) {
        for b in barters {
            let offered_cnt = b
                .offered_item
                .as_ref()
                .and_then(|o| o.count)
                .unwrap_or(1.0)
                .max(1.0);
            let mut total_rub = 0.0_f64;
            let mut valid = !b.required_items.is_empty();
            let mut parts: Vec<String> = Vec::new();
            for req in &b.required_items {
                if req.min_level.is_some() || !req.attributes.is_empty() { valid = false; break; }
                let Some(req_item) = all_items.get(&req.item) else {
                    valid = false;
                    break;
                };
                let Some(unit) = item_unit_price(req_item) else {
                    valid = false;
                    break;
                };
                let cnt = req.count.max(1.0);
                total_rub += (unit as f64) * cnt;
                let short = tr(items_ru, &req_item.short_name);
                let cnt_i = cnt.round() as i64;
                if (cnt - (cnt_i as f64)).abs() < 0.01 {
                    parts.push(format!("{}× {}", cnt_i, short));
                } else {
                    parts.push(format!("{:.1}× {}", cnt, short));
                }
            }
            if !valid || total_rub <= 0.0 {
                continue;
            }
            let pr_rub = (total_rub / offered_cnt).round() as i64;
            let trader_name = trader_names
                .get(&b.trader)
                .cloned()
                .unwrap_or_else(|| b.trader.clone());
            let task_unlock = matches!(&b.task_unlock, Some(v) if !v.is_null());
            opts.push(ModPriceOption {
                price_rub: pr_rub,
                source_type: "barter".into(),
                trader_name: Some(trader_name),
                trader_level: Some(b.min_trader_level.unwrap_or(1).max(1)),
                currency: Some("RUB".into()),
                price_raw: Some(pr_rub),
                task_unlock,
                min_flea_level: None,
                last_scan: None,
                barter_desc: Some(parts.join(" + ")),
            });
        }
    }

    let no_flea = raw.types.iter().any(|t| t.eq_ignore_ascii_case("noFlea"));
    if !no_flea {
        let flea = raw
            .avg24h_price
            .filter(|&v| v > 0)
            .or_else(|| raw.last_low_price.filter(|&v| v > 0));
        if let Some(f) = flea {
            opts.push(ModPriceOption {
                price_rub: f,
                source_type: "flea".into(),
                trader_name: None,
                trader_level: None,
                currency: Some("RUB".into()),
                price_raw: Some(f),
                task_unlock: false,
                min_flea_level: Some(raw.min_level_for_flea.unwrap_or(15).max(15)),
                last_scan: raw.last_scan.clone(),
                barter_desc: None,
            });
        }
    }

    // Strict minimum across ALL sources (cash traders, barters, PvE flea)
    opts.sort_by(|a, b| {
        a.price_rub
            .cmp(&b.price_rub)
            .then_with(|| a.task_unlock.cmp(&b.task_unlock))
    });
    opts
}

pub fn parse_json_tarkov_dev_weapons(
    items_json: &str,
    items_ru_json: &str,
    barters_json: &str,
    traders_json: &str,
    traders_ru_json: &str,
) -> Result<WeaponCatalog, ApiError> {
    let common = crate::refresh::Common::parse(items_ru_json, traders_json, traders_ru_json)?;
    let barters = serde_json::from_str::<Envelope<BarterData>>(barters_json)?.data;
    parse_weapons(items_json.as_bytes(), &common, barters)
}

pub(crate) fn parse_weapons(
    items_json: &[u8],
    common: &crate::refresh::Common,
    barters: BarterData,
) -> Result<WeaponCatalog, ApiError> {
    let items_env: Envelope<RawItemsData> = serde_json::from_slice(items_json)?;
    let barters_list = match barters {
        BarterData::List(rows) | BarterData::Nested { barters: rows } => rows,
    };

    let items_ru = &common.items_ru;
    let traders_ru = &common.traders_ru;
    let all_items = items_env.data.items;
    let hb_cats = items_env.data.handbook_categories;

    let trader_names: HashMap<String, String> = common.traders
        .iter()
        .map(|(id, entry)| (id.clone(), tr(&traders_ru, &entry.name)))
        .collect();

    let mut barters_by_offered: HashMap<String, Vec<&RawBarter>> = HashMap::new();
    for b in &barters_list {
        if let Some(ref off) = b.offered_item {
            if !off.item.is_empty() {
                barters_by_offered.entry(off.item.clone()).or_default().push(b);
            }
        }
    }

    let mut weapons = Vec::new();
    let mut presets = Vec::new();
    let mut ammos = Vec::new();
    let mut referenced_mod_ids: HashSet<String> = HashSet::new();

    for raw in all_items.values() {
        let is_gun = raw.types.iter().any(|t| t.eq_ignore_ascii_case("gun"));
        let is_preset = raw.types.iter().any(|t| t.eq_ignore_ascii_case("preset"));
        let is_ammo = raw.types.iter().any(|t| t.eq_ignore_ascii_case("ammo"))
            && raw
                .properties
                .as_ref()
                .and_then(|p| p.get("propertiesType"))
                .and_then(|v| v.as_str())
                == Some("ItemPropertiesAmmo");

        if is_gun && !is_preset {
            let props = raw.properties.as_ref();
            let slots = parse_slots(props, &items_ru);
            for sl in &slots {
                for aid in &sl.allowed_item_ids {
                    referenced_mod_ids.insert(aid.clone());
                }
            }
            let hc_id = raw.handbook_categories.first().cloned().unwrap_or_default();
            let (class_key, class_name) = if let Some(hc) = hb_cats.get(&hc_id) {
                (hc.normalized_name.clone(), tr(&items_ru, &hc.name))
            } else {
                ("other".into(), "Прочее".into())
            };
            let caliber = prop_str(props, "caliber").unwrap_or_else(|| "CaliberUnknown".into());
            let caliber_label = caliber_display_label(&caliber);
            let all_prices = collect_price_options(raw, &barters_by_offered, &all_items, &items_ru, &trader_names);
            let no_flea = raw.types.iter().any(|t| t.eq_ignore_ascii_case("noFlea"));
            let flea_price = if no_flea {
                None
            } else {
                raw.avg24h_price
                    .filter(|&v| v > 0)
                    .or_else(|| raw.last_low_price.filter(|&v| v > 0))
            };
            let image_link = raw
                .image512px_link
                .clone()
                .or_else(|| raw.inspect_image_link.clone())
                .or_else(|| raw.icon_link.clone())
                .unwrap_or_default();

            weapons.push(WeaponBase {
                id: raw.id.clone(),
                name: tr(&items_ru, &raw.name),
                short_name: tr(&items_ru, &raw.short_name),
                en_slug: raw.normalized_name.clone(),
                icon_link: raw.icon_link.clone().unwrap_or_default(),
                image_link,
                class_key,
                class_name,
                caliber,
                caliber_label,
                weight: raw.weight.unwrap_or(0.0),
                width: raw.width.unwrap_or(1).max(1),
                height: raw.height.unwrap_or(1).max(1),
                ergonomics: prop_f64(props, "ergonomics").unwrap_or(0.0),
                recoil_vertical: prop_i32(props, "recoilVertical").unwrap_or(0),
                recoil_horizontal: prop_i32(props, "recoilHorizontal").unwrap_or(0),
                center_of_impact: prop_f64(props, "centerOfImpact").unwrap_or(0.0),
                effective_distance: prop_i32(props, "effectiveDistance").unwrap_or(0),
                sighting_range: prop_i32(props, "sightingRange").unwrap_or(0),
                fire_rate: prop_i32(props, "fireRate").unwrap_or(0),
                fire_modes: prop_str_vec(props, "fireModes"),
                default_ammo_id: prop_str(props, "defaultAmmo"),
                allowed_ammo_ids: prop_str_vec(props, "allowedAmmo"),
                default_preset_id: prop_str(props, "defaultPreset"),
                preset_ids: prop_str_vec(props, "presets"),
                slots,
                best_price: all_prices.first().cloned(),
                all_prices,
                flea_price,
                min_flea_level: if no_flea {
                    None
                } else {
                    Some(raw.min_level_for_flea.unwrap_or(15).max(15))
                },
            });
        } else if is_preset {
            let props = raw.properties.as_ref();
            let Some(base_weapon_id) = prop_str(props, "baseItem") else {
                continue;
            };
            let item_ids: Vec<String> = raw
                .contains_items
                .iter()
                .map(|c| c.item.clone())
                .filter(|id| !id.is_empty() && id != &base_weapon_id)
                .collect();
            let all_prices = collect_price_options(raw, &barters_by_offered, &all_items, &items_ru, &trader_names);
            let buy_opt = all_prices.first().cloned();
            let no_flea = raw.types.iter().any(|t| t.eq_ignore_ascii_case("noFlea"));
            let flea_price = if no_flea {
                None
            } else {
                raw.avg24h_price
                    .filter(|&v| v > 0)
                    .or_else(|| raw.last_low_price.filter(|&v| v > 0))
            };
            let image_link = raw
                .image512px_link
                .clone()
                .or_else(|| raw.inspect_image_link.clone())
                .or_else(|| raw.icon_link.clone())
                .unwrap_or_default();

            presets.push(WeaponPreset {
                id: raw.id.clone(),
                name: tr(&items_ru, &raw.name),
                short_name: tr(&items_ru, &raw.short_name),
                base_weapon_id,
                is_default: props
                    .and_then(|p| p.get("default"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false),
                image_link,
                item_ids,
                ergonomics: prop_f64(props, "ergonomics").unwrap_or(0.0),
                recoil_vertical: prop_i32(props, "recoilVertical").unwrap_or(0),
                recoil_horizontal: prop_i32(props, "recoilHorizontal").unwrap_or(0),
                moa: prop_f64(props, "moa"),
                buy_from_trader: buy_opt,
                flea_price,
            });
        } else if is_ammo {
            let props = raw.properties.as_ref();
            let caliber = prop_str(props, "caliber").unwrap_or_else(|| "CaliberUnknown".into());
            let all_prices = collect_price_options(raw, &barters_by_offered, &all_items, &items_ru, &trader_names);
            let acc_pct = (prop_f64(props, "accuracyModifier").unwrap_or(0.0) * 1000.0).round() / 10.0;
            let rec_pct = (prop_f64(props, "recoilModifier").unwrap_or(0.0) * 1000.0).round() / 10.0;
            ammos.push(WeaponAmmo {
                id: raw.id.clone(),
                name: tr(&items_ru, &raw.name),
                short_name: tr(&items_ru, &raw.short_name),
                caliber: caliber.clone(),
                caliber_label: caliber_display_label(&caliber),
                initial_speed: prop_f64(props, "initialSpeed").unwrap_or(0.0),
                accuracy_modifier: acc_pct,
                recoil_modifier: rec_pct,
                damage: prop_i32(props, "damage").unwrap_or(0),
                penetration_power: prop_i32(props, "penetrationPower").unwrap_or(0),
                weight: raw.weight.unwrap_or(0.0),
                icon_link: raw.icon_link.clone().unwrap_or_default(),
                best_price: all_prices.first().cloned(),
            });
        }
    }

    // Also include any item referenced by nested mod slots so nothing is orphaned
    let mut mods = Vec::new();
    let mut included_mod_ids: HashSet<String> = HashSet::new();
    for raw in all_items.values() {
        let is_mod = raw.types.iter().any(|t| t.eq_ignore_ascii_case("mods"));
        if is_mod || referenced_mod_ids.contains(&raw.id) {
            for sl in parse_slots(raw.properties.as_ref(), &items_ru) {
                for aid in sl.allowed_item_ids {
                    referenced_mod_ids.insert(aid);
                }
            }
            included_mod_ids.insert(raw.id.clone());
        }
    }
    // Second pass picks up anything only reachable via nested slots (unlikely since those also have "mods", but safe)
    for id in referenced_mod_ids {
        if !included_mod_ids.contains(&id) && all_items.contains_key(&id) {
            included_mod_ids.insert(id);
        }
    }

    for id in included_mod_ids {
        let Some(raw) = all_items.get(&id) else { continue };
        let props = raw.properties.as_ref();
        let slots = parse_slots(props, &items_ru);
        let zoom_levels: Vec<Vec<f64>> = props
            .and_then(|p| p.get("zoomLevels"))
            .and_then(|v| v.as_array())
            .map(|outer| {
                outer
                    .iter()
                    .filter_map(|inner| {
                        inner.as_array().map(|nums| {
                            nums.iter().filter_map(|n| n.as_f64()).collect()
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        let ergo = raw
            .ergonomics_modifier
            .or_else(|| prop_f64(props, "ergonomics"))
            .unwrap_or(0.0);
        let recoil = raw
            .recoil_modifier
            .or_else(|| prop_f64(props, "recoilModifier"))
            .unwrap_or(0.0);
        let acc = raw
            .accuracy_modifier
            .or_else(|| prop_f64(props, "accuracyModifier"))
            .unwrap_or(0.0);
        let vel = raw.velocity.unwrap_or(0.0);
        let loud = raw.loudness.unwrap_or(0.0);
        let sight = prop_f64(props, "sightingRange").unwrap_or(0.0);
        let coi = prop_f64(props, "centerOfImpact").unwrap_or(0.0);
        let cap = prop_i32(props, "capacity");
        let all_prices = collect_price_options(raw, &barters_by_offered, &all_items, &items_ru, &trader_names);
        let no_flea = raw.types.iter().any(|t| t.eq_ignore_ascii_case("noFlea"));
        let flea_price = if no_flea {
            None
        } else {
            raw.avg24h_price
                .filter(|&v| v > 0)
                .or_else(|| raw.last_low_price.filter(|&v| v > 0))
        };

        mods.push(WeaponMod {
            id: raw.id.clone(),
            name: tr(&items_ru, &raw.name),
            short_name: tr(&items_ru, &raw.short_name),
            en_slug: raw.normalized_name.clone(),
            icon_link: raw.icon_link.clone().unwrap_or_default(),
            weight: raw.weight.unwrap_or(0.0),
            width: raw.width.unwrap_or(1).max(1),
            height: raw.height.unwrap_or(1).max(1),
            ergonomics_modifier: ergo,
            recoil_modifier: recoil,
            accuracy_modifier: acc,
            velocity_modifier: vel,
            loudness: loud,
            sighting_range: sight,
            zoom_levels,
            center_of_impact: coi,
            capacity: cap,
            slots,
            conflicting_item_ids: raw.conflicting_items.clone(),
            conflicting_slot_ids: raw.conflicting_slot_ids.clone(),
            best_price: all_prices.first().cloned(),
            all_prices,
            flea_price,
            min_flea_level: if no_flea {
                None
            } else {
                Some(raw.min_level_for_flea.unwrap_or(15).max(15))
            },
            last_scan: raw.last_scan.clone(),
        });
    }

    let weapon_ids: HashSet<&str> = weapons.iter().map(|w| w.id.as_str()).collect();
    presets.retain(|p| weapon_ids.contains(p.base_weapon_id.as_str()));

    weapons.sort_by(|a, b| a.class_name.cmp(&b.class_name).then_with(|| a.short_name.cmp(&b.short_name)));
    mods.sort_by(|a, b| a.short_name.cmp(&b.short_name));
    presets.sort_by(|a, b| b.is_default.cmp(&a.is_default).then_with(|| a.name.cmp(&b.name)));
    ammos.sort_by(|a, b| b.penetration_power.cmp(&a.penetration_power).then_with(|| a.short_name.cmp(&b.short_name)));

    let barters = barters_list.iter().filter_map(|b| {
        let off = b.offered_item.as_ref()?;
        if off.item.is_empty() || off.count.unwrap_or(1.) <= 0. { return None; }
        Some(CatalogBarter { id: b.id.clone(), trader: b.trader.clone(), min_trader_level: b.min_trader_level,
            task_unlock: b.task_unlock.as_ref().and_then(|v| v.as_str().or_else(|| v["id"].as_str())).map(str::to_owned),
            offered: BarterPart { item: off.item.clone(), count: off.count.unwrap_or(1.), min_level: None, attributes: Default::default() },
            required: b.required_items.iter().filter(|i| !i.item.is_empty() && i.count > 0.).map(|i| BarterPart { item: i.item.clone(), count: i.count, min_level: i.min_level.or_else(|| i.attributes.get("minLevel").and_then(|v| v.as_u64()).and_then(|n| u32::try_from(n).ok())), attributes: i.attributes.clone() }).collect(),
        })
    }).collect();
    let item_details = all_items.iter().filter_map(|(id, raw)| compact_details(raw.properties.as_ref()?).map(|d| (id.clone(), d))).collect();
    Ok(WeaponCatalog {
        barters, item_details,
        schema_version: WEAPON_CATALOG_SCHEMA_VERSION,
        updated_at: chrono::Utc::now().to_rfc3339(),
        source: "json.tarkov.dev/pve/items+barters".into(),
        weapons,
        mods,
        ammos,
        presets,
    })
}

pub async fn fetch_pve_weapon_catalog() -> Result<WeaponCatalog, ApiError> {
    crate::refresh::weapons().await
}

#[cfg(test)]
mod tests {
    #[test]
    fn narrow_properties_accept_real_wire_keys_and_exclude_other_items() {
        use serde_json::json;
        let plate = super::compact_details(&json!({"propertiesType":"ItemPropertiesArmorAttachment","class":6,"material":"Ceramic","zones":["Armor Zone Plate_Granit_SAPI_chest"]})).unwrap();
        assert_eq!(plate.armor_class, Some(6)); assert_eq!(plate.material.as_deref(), Some("Ceramic"));
        assert_eq!(plate.zones.len(), 1);
        let key = super::compact_details(&json!({"propertiesType":"ItemPropertiesKey","uses":20})).unwrap();
        assert_eq!(key.uses, Some(20));
        let stim = super::compact_details(&json!({"propertiesType":"ItemPropertiesStim","stimEffects":[{"type":"HealthRate"},{"type":"Skill","skill":"Metabolism"}]})).unwrap();
        assert_eq!(stim.stim_types, ["HealthRate","Skill:Metabolism"]);
        assert!(super::compact_details(&json!({"propertiesType":"ItemPropertiesFoodDrink","stimEffects":[]})).is_none());
    }
    use super::*;

    #[test]
    fn rejects_invalid_barter_payload_instead_of_treating_it_as_an_empty_list() {
        let parse = |barters| {
            let empty = r#"{"data":{}}"#;
            parse_json_tarkov_dev_weapons(empty, empty, barters, empty, empty)
        };
        assert!(parse(r#"{"data":[]}"#).is_ok());
        assert!(parse(r#"{"data":{"barters":[]}}"#).is_ok());
        for invalid in [r#"{"data":null}"#, r#"{"data":{"error":"bad response"}}"#] {
            assert!(parse(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn parses_weapons_mods_presets_and_cheapest_barter_vs_trader_vs_flea() {
        let items_json = r#"{
          "data": {
            "handbookCategories": {
              "hc_ar": { "name": "hc_ar name", "normalizedName": "assault-rifles" }
            },
            "items": {
              "w_ak74m": {
                "id": "w_ak74m",
                "name": "w_ak74m Name",
                "shortName": "w_ak74m ShortName",
                "normalizedName": "kalashnikov-ak-74m-545x39",
                "weight": 2.392,
                "width": 4,
                "height": 2,
                "types": ["gun"],
                "handbookCategories": ["hc_ar"],
                "buyFromTrader": [
                  { "trader": "tr_prapor", "price": 48721, "priceRUB": 48721, "currency": "RUB", "minTraderLevel": 3 }
                ],
                "properties": {
                  "caliber": "Caliber545x39",
                  "ergonomics": 33,
                  "recoilVertical": 95,
                  "recoilHorizontal": 241,
                  "centerOfImpact": 0.055,
                  "effectiveDistance": 650,
                  "sightingRange": 100,
                  "fireRate": 650,
                  "fireModes": ["single", "fullauto"],
                  "defaultAmmo": "ammo_ps",
                  "allowedAmmo": ["ammo_ps"],
                  "defaultPreset": "pr_ak_def",
                  "presets": ["pr_ak_def"],
                  "slots": [
                    { "id": "sl_muzzle", "name": "MOD_MUZZLE", "nameId": "mod_muzzle", "required": false, "filters": { "allowedItems": ["mod_tgpa", "mod_dtk1"] } }
                  ]
                }
              },
              "mod_tgpa": {
                "id": "mod_tgpa",
                "name": "mod_tgpa Name",
                "shortName": "mod_tgpa ShortName",
                "normalizedName": "tgp-a-545x39-suppressor",
                "weight": 0.7,
                "width": 2,
                "height": 1,
                "avg24hPrice": 59000,
                "minLevelForFlea": 25,
                "ergonomicsModifier": -18,
                "recoilModifier": -7,
                "velocity": 0.8,
                "loudness": -25,
                "types": ["mods"],
                "buyFromTrader": [
                  { "trader": "tr_prapor", "price": 113939, "priceRUB": 113939, "currency": "RUB", "minTraderLevel": 3 }
                ],
                "properties": { "slots": [] }
              },
              "mod_dtk1": {
                "id": "mod_dtk1",
                "name": "mod_dtk1 Name",
                "shortName": "mod_dtk1 ShortName",
                "normalizedName": "zenit-dtk-1",
                "weight": 0.128,
                "width": 1,
                "height": 1,
                "avg24hPrice": 24000,
                "ergonomicsModifier": -2.5,
                "recoilModifier": -11.5,
                "types": ["mods"],
                "buyFromTrader": [
                  { "trader": "tr_skier", "price": 19373, "priceRUB": 19373, "currency": "RUB", "minTraderLevel": 3 }
                ],
                "properties": { "slots": [] }
              },
              "barter_item": {
                "id": "barter_item",
                "name": "barter_item Name",
                "shortName": "barter_item ShortName",
                "avg24hPrice": 12000,
                "types": ["barter"]
              },
              "ammo_ps": {
                "id": "ammo_ps",
                "name": "ammo_ps Name",
                "shortName": "ammo_ps ShortName",
                "weight": 0.01,
                "types": ["ammo"],
                "buyFromTrader": [
                  { "trader": "tr_prapor", "price": 191, "priceRUB": 191, "currency": "RUB", "minTraderLevel": 2 }
                ],
                "properties": {
                  "propertiesType": "ItemPropertiesAmmo",
                  "caliber": "Caliber545x39",
                  "initialSpeed": 890,
                  "accuracyModifier": 0.5,
                  "recoilModifier": -0.15,
                  "damage": 56,
                  "penetrationPower": 28
                }
              },
              "pr_ak_def": {
                "id": "pr_ak_def",
                "name": "pr_ak_def Name",
                "shortName": "pr_ak_def ShortName",
                "types": ["gun", "preset"],
                "containsItems": [{ "item": "w_ak74m" }, { "item": "mod_dtk1" }],
                "properties": {
                  "baseItem": "w_ak74m",
                  "default": true,
                  "ergonomics": 54.1,
                  "recoilVertical": 69,
                  "recoilHorizontal": 176,
                  "moa": 1.89
                }
              }
            }
          }
        }"#;
        let items_ru = r#"{
          "data": {
            "hc_ar name": "Штурмовые винтовки",
            "w_ak74m Name": "АК-74М 5.45x39",
            "w_ak74m ShortName": "АК-74М",
            "mod_tgpa Name": "Глушитель ТГП-А",
            "mod_tgpa ShortName": "ТГП-А",
            "mod_dtk1 Name": "ДТК Зенит ДТК-1",
            "mod_dtk1 ShortName": "ДТК-1",
            "barter_item Name": "Провод",
            "barter_item ShortName": "Провод",
            "ammo_ps Name": "5.45x39 ПС гс",
            "ammo_ps ShortName": "ПС гс",
            "pr_ak_def Name": "АК-74М По умолчанию",
            "pr_ak_def ShortName": "По умолчанию",
            "MOD_MUZZLE": "Ствол"
          }
        }"#;
        // Barter makes TGP-A 2 * 12000 = 24000 RUB, cheaper than Flea (59000) and Prapor (113939)!
        let barters_json = r#"{
          "data": [
            {
              "trader": "tr_skier",
              "minTraderLevel": 2,
              "requiredItems": [{ "item": "barter_item", "count": 2 }],
              "offeredItem": { "item": "mod_tgpa", "count": 1 }
            }
          ]
        }"#;
        let traders_json = r#"{ "data": { "tr_prapor": { "name": "tr_p" }, "tr_skier": { "name": "tr_s" } } }"#;
        let traders_ru = r#"{ "data": { "tr_p": "Прапор", "tr_s": "Лыжник" } }"#;

        let incomplete = items_json.replace(r#""sightingRange": 100,"#, "");
        let missing = parse_json_tarkov_dev_weapons(&incomplete, items_ru, barters_json, traders_json, traders_ru).unwrap();
        assert_eq!(missing.weapons[0].sighting_range, 0);
        assert_eq!(missing.weapons[0].effective_distance, 650);
        let cat = parse_json_tarkov_dev_weapons(items_json, items_ru, barters_json, traders_json, traders_ru).unwrap();
        let gated=barters_json.replace(r#""count": 2 }"#,r#""count": 2,"attributes":{"minLevel":30,"foundInRaid":true} },{"item":"barter_item","count":1,"minLevel":12}"#);
        let special=parse_json_tarkov_dev_weapons(items_json,items_ru,&gated,traders_json,traders_ru).unwrap();
        assert_eq!(special.barters[0].required[0].min_level,Some(30));assert_eq!(special.barters[0].required[1].min_level,Some(12));
        assert_eq!(special.barters[0].required[0].attributes["foundInRaid"],true);
        assert_ne!(special.mods.iter().find(|m|m.id=="mod_tgpa").unwrap().best_price.as_ref().unwrap().source_type,"barter");
        assert_eq!(cat.barters.len(), 1);
        assert_eq!(cat.barters[0].offered.item, "mod_tgpa");
        assert_eq!(cat.barters[0].required[0].count, 2.);
        assert_eq!(cat.barters[0].min_trader_level, Some(2));
        assert_eq!(cat.weapons.len(), 1);
        assert_eq!(cat.weapons[0].short_name, "АК-74М");
        assert_eq!(cat.weapons[0].class_name, "Штурмовые винтовки");
        assert_eq!(cat.weapons[0].caliber_label, "5.45×39");
        assert_eq!(cat.weapons[0].slots[0].name, "Ствол");

        let tgpa = cat.mods.iter().find(|m| m.id == "mod_tgpa").unwrap();
        assert_eq!(tgpa.ergonomics_modifier, -18.0);
        assert_eq!(tgpa.loudness, -25.0);
        assert_eq!(tgpa.velocity_modifier, 0.8);
        let best = tgpa.best_price.as_ref().unwrap();
        assert_eq!(best.source_type, "barter");
        assert_eq!(best.price_rub, 24000);
        assert_eq!(best.barter_desc.as_deref(), Some("2× Провод"));

        let dtk = cat.mods.iter().find(|m| m.id == "mod_dtk1").unwrap();
        assert_eq!(dtk.best_price.as_ref().unwrap().source_type, "trader");
        assert_eq!(dtk.best_price.as_ref().unwrap().price_rub, 19373);

        assert_eq!(cat.presets.len(), 1);
        assert!(cat.presets[0].is_default);
        assert_eq!(cat.ammos.len(), 1);
        assert_eq!(cat.ammos[0].initial_speed, 890.0);
        assert_eq!(cat.ammos[0].accuracy_modifier, 50.0);
        assert_eq!(cat.ammos[0].recoil_modifier, -15.0);
    }
}
