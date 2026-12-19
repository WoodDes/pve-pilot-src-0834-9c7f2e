use crate::ocr_overrides::{normalize_for_match, OcrConfidence, OcrKind, OcrOverride};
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

pub const MARKET_SCHEMA_VERSION: u32 = 4;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MarketAmmoMeta {
    pub caliber: String,
    pub caliber_label: String,
    pub rank: u32,
    pub total_in_caliber: u32,
    pub ammo_type: String,
    pub tracer: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MarketTraderBuyOffer {
    pub trader_name: String,
    pub min_trader_level: u32,
    pub price_rub: i64,
    pub currency: String,
    pub price_raw: i64,
    #[serde(default)]
    pub task_unlock: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MarketItem {
    pub id: String,
    pub name: String,
    pub short_name: String,
    pub en_slug: String,
    pub width: u32,
    pub height: u32,
    pub flea_price: Option<i64>,
    pub avg24h_price: Option<i64>,
    #[serde(default)]
    pub last_low_price: Option<i64>,
    #[serde(default)]
    pub last_offer_count: Option<u32>,
    #[serde(default)]
    pub last_scan: Option<String>,
    #[serde(default)]
    pub min_flea_level: Option<u32>,
    pub no_flea: bool,
    pub best_trader_name: Option<String>,
    pub best_trader_price: Option<i64>,
    #[serde(default)]
    pub buy_from_trader: Option<MarketTraderBuyOffer>,
    pub price_per_slot: i64,
    pub category: String,
    pub ammo: Option<MarketAmmoMeta>,
    #[serde(default)]
    pub base_price: i64,
    #[serde(default)]
    pub stack_max_size: u32,
    #[serde(default)]
    pub is_quest_item: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MarketCatalog {
    #[serde(default)]
    pub schema_version: u32,
    pub updated_at: String,
    pub source: String,
    pub items: Vec<MarketItem>,
}

/// Only the fields the OCR dictionary editor needs. serde skips discarded prices.
#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MarketDictionaryMetadata {
    #[serde(default, skip_serializing)]
    schema_version: u32,
    pub updated_at: Option<String>,
    pub items: Vec<MarketDictionaryItem>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct MarketDictionaryItem {
    pub id: String,
    pub name: String,
}

impl MarketDictionaryMetadata {
    pub fn from_catalog(catalog: &MarketCatalog) -> Option<Self> {
        Self {
            schema_version: catalog.schema_version,
            updated_at: Some(catalog.updated_at.clone()).filter(|s| !s.is_empty()),
            items: catalog.items.iter().map(|item| MarketDictionaryItem {
                id: item.id.clone(),
                name: item.name.clone(),
            }).collect(),
        }.compatible()
    }

    pub fn compatible(self) -> Option<Self> {
        (self.schema_version >= MARKET_SCHEMA_VERSION && !self.items.is_empty()).then_some(self)
    }
}

#[derive(Debug, Deserialize)]
struct MarketEnvelope<T> {
    data: T,
}

#[derive(Debug, Deserialize)]
struct RawItemsPayload {
    #[serde(default, deserialize_with = "de_null_default")]
    items: HashMap<String, RawMarketItem>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMarketItem {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    short_name: String,
    #[serde(default)]
    normalized_name: String,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    base_price: Option<i64>,
    #[serde(default)]
    stack_max_size: Option<u32>,
    #[serde(default)]
    last_low_price: Option<i64>,
    #[serde(default)]
    avg24h_price: Option<i64>,
    #[serde(default)]
    low24h_price: Option<i64>,
    #[serde(default)]
    last_offer_count: Option<u32>,
    #[serde(default)]
    last_scan: Option<String>,
    #[serde(default)]
    min_level_for_flea: Option<u32>,
    #[serde(default, deserialize_with = "de_null_default")]
    types: Vec<String>,
    #[serde(default, deserialize_with = "de_null_default")]
    buy_from_trader: Vec<RawBuyOffer>,
    #[serde(default, deserialize_with = "de_null_default")]
    sell_to_trader: Vec<RawSellOffer>,
    #[serde(default)]
    properties: Option<serde_json::Value>,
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
struct RawSellOffer {
    #[serde(default)]
    trader: String,
    #[serde(default, rename = "priceRUB")]
    price_rub: Option<i64>,
}

#[derive(Debug, Clone)]
pub(crate) struct AmmoPriceCandidate {
    id: String,
    min_flea_level: Option<u32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPriceHistoryPoint {
    #[serde(default)]
    price: Option<i64>,
    #[serde(default)]
    price_min: Option<i64>,
    #[serde(default)]
    offer_count: Option<u32>,
    #[serde(default)]
    timestamp: i64,
}

pub fn caliber_display_label(raw: &str) -> String {
    match raw {
        "Caliber545x39" => "5.45×39".into(),
        "Caliber556x45NATO" => "5.56×45".into(),
        "Caliber762x39" => "7.62×39".into(),
        "Caliber762x51" => "7.62×51".into(),
        "Caliber762x54R" => "7.62×54R".into(),
        "Caliber9x19PARA" => "9×19".into(),
        "Caliber9x39" => "9×39".into(),
        "Caliber762x35" => ".300 BLK".into(),
        "Caliber1143x23ACP" => ".45 ACP".into(),
        "Caliber46x30" => "4.6×30".into(),
        "Caliber57x28" => "5.7×28".into(),
        "Caliber12g" => "12/70".into(),
        "Caliber20g" => "20/70".into(),
        "Caliber23x75" => "23×75".into(),
        "Caliber86x70" => ".338 LM".into(),
        "Caliber127x55" => "12.7×55".into(),
        "Caliber9x21" => "9×21".into(),
        "Caliber9x18PM" => "9×18 PM".into(),
        "Caliber366TKM" => ".366 ТКМ".into(),
        "Caliber762x25TT" => "7.62×25 TT".into(),
        "Caliber127x33" => ".50 AE".into(),
        "Caliber68x51" => "6.8×51".into(),
        "Caliber9x33R" => ".357".into(),
        "Caliber58x42" => "5.8×42".into(),
        "Caliber127x99" => ".50 BMG".into(),
        "Caliber784x49" => ".308 ME".into(),
        "Caliber20x1mm" => "20×1мм".into(),
        "Caliber93x64" => "9.3×64".into(),
        "Caliber26x75" => "26×75".into(),
        "Caliber40x46" => "40×46".into(),
        "Caliber40mmRU" => "ВОГ-25".into(),
        _ => raw.strip_prefix("Caliber").unwrap_or(raw).to_string(),
    }
}

fn classify_item_category(types: &[String], is_ammo: bool) -> String {
    if is_ammo {
        return "ammo".into();
    }
    let lower: Vec<String> = types.iter().map(|t| t.to_ascii_lowercase()).collect();
    if lower.iter().any(|t| t == "keys") {
        return "key".into();
    }
    if lower.iter().any(|t| t == "meds") {
        return "meds".into();
    }
    if lower.iter().any(|t| t == "barter") {
        return "barter".into();
    }
    if lower.iter().any(|t| t == "gun") {
        return "weapon".into();
    }
    if lower
        .iter()
        .any(|t| matches!(t.as_str(), "armor" | "rig" | "backpack" | "helmet" | "headphones"))
    {
        return "gear".into();
    }
    "other".into()
}

pub fn apply_ammo_price_history(
    item: &mut MarketItem,
    history_json: &str,
    now_ms: i64,
    raw_min_flea_level: Option<u32>,
) -> bool {
    let Ok(env) = serde_json::from_str::<MarketEnvelope<Vec<RawPriceHistoryPoint>>>(history_json)
    else {
        return false;
    };
    apply_price_points(item, &env.data, now_ms, raw_min_flea_level)
}

fn apply_price_points(
    item: &mut MarketItem,
    points: &[RawPriceHistoryPoint],
    now_ms: i64,
    raw_min_flea_level: Option<u32>,
) -> bool {
    let cutoff_72h = now_ms - 72 * 3_600_000;
    let recent: Vec<&RawPriceHistoryPoint> = points
        .iter()
        .filter(|p| {
            p.timestamp >= cutoff_72h
                && (p.price.filter(|&v| v > 0).is_some()
                    || p.price_min.filter(|&v| v > 0).is_some())
        })
        .collect();
    if recent.is_empty() {
        return false;
    }

    let cutoff_24h = now_ms - 24 * 3_600_000;
    let mut sum_24: i128 = 0;
    let mut cnt_24: i128 = 0;
    for p in &recent {
        if p.timestamp >= cutoff_24h {
            if let Some(val) = p.price.filter(|&v| v > 0).or_else(|| p.price_min.filter(|&v| v > 0)) {
                sum_24 += i128::from(val);
                cnt_24 += 1;
            }
        }
    }
    let avg24h = if cnt_24 > 0 {
        Some(((sum_24 as f64) / (cnt_24 as f64)).round() as i64)
    } else {
        None
    };

    let Some(latest) = recent.iter().max_by_key(|p| p.timestamp) else {
        return false;
    };
    let last_low = latest
        .price_min
        .filter(|&v| v > 0)
        .or_else(|| latest.price.filter(|&v| v > 0));
    let flea_price = avg24h.or(last_low);
    if flea_price.is_none() {
        return false;
    }

    item.no_flea = false;
    item.min_flea_level = Some(raw_min_flea_level.unwrap_or(25).max(15));
    item.avg24h_price = avg24h;
    item.last_low_price = last_low;
    item.flea_price = flea_price;
    item.last_offer_count = latest.offer_count;
    item.last_scan =
        chrono::DateTime::from_timestamp_millis(latest.timestamp).map(|dt| dt.to_rfc3339());
    let slots = i64::from(item.width.max(1) * item.height.max(1));
    let best_val = item
        .flea_price
        .unwrap_or(0)
        .max(item.best_trader_price.unwrap_or(0));
    item.price_per_slot = best_val / slots;
    true
}

pub fn parse_json_tarkov_dev_market(
    items_json: &str,
    items_ru_json: &str,
    traders_json: &str,
    traders_ru_json: &str,
) -> Result<MarketCatalog, ApiError> {
    let (cat, _) = parse_json_tarkov_dev_market_with_candidates(
        items_json,
        items_ru_json,
        traders_json,
        traders_ru_json,
    )?;
    Ok(cat)
}

fn parse_json_tarkov_dev_market_with_candidates(
    items_json: &str,
    items_ru_json: &str,
    traders_json: &str,
    traders_ru_json: &str,
) -> Result<(MarketCatalog, Vec<AmmoPriceCandidate>), ApiError> {
    let common = crate::refresh::Common::parse(items_ru_json, traders_json, traders_ru_json)?;
    parse_market(items_json.as_bytes(), &common)
}

pub(crate) fn parse_market(
    items_json: &[u8],
    common: &crate::refresh::Common,
) -> Result<(MarketCatalog, Vec<AmmoPriceCandidate>), ApiError> {
    let items_env: MarketEnvelope<RawItemsPayload> = serde_json::from_slice(items_json)?;
    let items_ru = &common.items_ru;
    let traders_ru = &common.traders_ru;

    let mut trader_names: HashMap<String, String> = HashMap::new();
    for (tid, tr) in &common.traders {
        let key = if tr.name.is_empty() {
            format!("{} Nickname", tid)
        } else {
            tr.name.clone()
        };
        let ru_name = traders_ru
            .get(&key)
            .filter(|s| !s.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| tid.clone());
        trader_names.insert(tid.clone(), ru_name);
    }

    struct PendingAmmo {
        item: MarketItem,
        caliber: String,
        ammo_type: String,
        tracer: bool,
        penetration: i64,
        damage_total: i64,
        armor_damage: i64,
    }

    fn item_dedup_priority(it: &MarketItem) -> (bool, bool, bool, u32, i64, i64) {
        (
            !it.no_flea,
            it.last_offer_count.unwrap_or(0) > 0,
            it.flea_price.is_some(),
            it.last_offer_count.unwrap_or(0),
            it.flea_price.unwrap_or(0),
            it.best_trader_price.unwrap_or(0),
        )
    }

    let now_utc = chrono::Utc::now();
    let mut ammo_candidates: Vec<AmmoPriceCandidate> = Vec::new();
    let mut dedup_non_ammo: HashMap<String, MarketItem> =
        HashMap::with_capacity(items_env.data.items.len());
    let mut ammo_by_cal: HashMap<String, Vec<PendingAmmo>> = HashMap::new();

    for (map_id, raw) in items_env.data.items {
        if raw.types.iter().any(|t| t.eq_ignore_ascii_case("preset")) {
            continue;
        }

        let id = if raw.id.is_empty() { map_id } else { raw.id };
        let name = items_ru
            .get(&format!("{} Name", id))
            .filter(|s| !s.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| {
                if raw.name.is_empty() {
                    id.clone()
                } else {
                    raw.name.clone()
                }
            });
        let short_name = items_ru
            .get(&format!("{} ShortName", id))
            .filter(|s| !s.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| {
                if raw.short_name.is_empty() {
                    name.clone()
                } else {
                    raw.short_name.clone()
                }
            });
        let en_slug = raw.normalized_name.replace('-', " ");

        let props_obj = raw.properties.as_ref().and_then(|v| v.as_object());
        let is_ammo_prop = props_obj
            .and_then(|o| o.get("propertiesType"))
            .and_then(|v| v.as_str())
            == Some("ItemPropertiesAmmo");
        let pen = props_obj
            .and_then(|o| o.get("penetrationPower"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        let dmg = props_obj
            .and_then(|o| o.get("damage"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        let proj = props_obj
            .and_then(|o| o.get("projectileCount"))
            .and_then(|v| v.as_i64())
            .unwrap_or(1)
            .max(1);
        let admg = props_obj
            .and_then(|o| o.get("armorDamage"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0);
        let is_real_ammo = is_ammo_prop && (pen > 0 || dmg > 0);

        let no_flea = raw
            .types
            .iter()
            .any(|t| t.eq_ignore_ascii_case("noFlea"))
            || raw.min_level_for_flea.unwrap_or(0) >= 99;
        let min_flea_level = if no_flea {
            None
        } else {
            Some(raw.min_level_for_flea.unwrap_or(0).max(15))
        };

        if is_real_ammo && no_flea {
            if let Some(ref ls) = raw.last_scan {
                if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(ls.trim()) {
                    let age_hours = now_utc
                        .signed_duration_since(dt.with_timezone(&chrono::Utc))
                        .num_hours();
                    if age_hours <= 72 {
                        ammo_candidates.push(AmmoPriceCandidate {
                            id: id.clone(),
                            min_flea_level: raw.min_level_for_flea,
                        });
                    }
                }
            }
        }

        let _ = raw.low24h_price;
        let (avg24h_price, last_low_price, flea_price, last_offer_count, last_scan) = if no_flea {
            (None, None, None, None, None)
        } else {
            let avg = raw.avg24h_price.filter(|&p| p > 0);
            let low = raw.last_low_price.filter(|&p| p > 0);
            let main_price = avg.or(low);
            let offers = raw.last_offer_count;
            let scan = raw
                .last_scan
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            (avg, low, main_price, offers, scan)
        };

        let mut best_trader_name: Option<String> = None;
        let mut best_trader_price: Option<i64> = None;
        for offer in &raw.sell_to_trader {
            if offer.trader.eq_ignore_ascii_case("fleaMarket") {
                continue;
            }
            let Some(pr) = offer.price_rub else {
                continue;
            };
            if pr <= 0 {
                continue;
            }
            if best_trader_price.map(|cur| pr > cur).unwrap_or(true) {
                best_trader_price = Some(pr);
                best_trader_name = Some(
                    trader_names
                        .get(&offer.trader)
                        .cloned()
                        .unwrap_or_else(|| offer.trader.clone()),
                );
            }
        }

        let mut buy_from_trader: Option<MarketTraderBuyOffer> = None;
        let mut best_buy_key: Option<(i64, bool, u32)> = None;
        for offer in &raw.buy_from_trader {
            if offer.trader.eq_ignore_ascii_case("fleaMarket") {
                continue;
            }
            let Some(pr_rub) = offer.price_rub.filter(|&p| p > 0) else {
                continue;
            };
            let min_lvl = offer.min_trader_level.unwrap_or(1).max(1);
            let task_unlock = matches!(&offer.task_unlock, Some(v) if !v.is_null());
            let key = (pr_rub, task_unlock, min_lvl);
            if best_buy_key.map(|cur| key < cur).unwrap_or(true) {
                best_buy_key = Some(key);
                let trader_name = trader_names
                    .get(&offer.trader)
                    .cloned()
                    .unwrap_or_else(|| offer.trader.clone());
                let currency = if offer.currency.trim().is_empty() {
                    "RUB".to_string()
                } else {
                    offer.currency.clone()
                };
                let price_raw = offer.price.filter(|&p| p > 0).unwrap_or(pr_rub);
                buy_from_trader = Some(MarketTraderBuyOffer {
                    trader_name,
                    min_trader_level: min_lvl,
                    price_rub: pr_rub,
                    currency,
                    price_raw,
                    task_unlock,
                });
            }
        }

        let width = raw.width.unwrap_or(1).max(1);
        let height = raw.height.unwrap_or(1).max(1);
        let slots = i64::from(width * height);
        let best_val = flea_price.unwrap_or(0).max(best_trader_price.unwrap_or(0));
        let price_per_slot = best_val / slots;
        let category = classify_item_category(&raw.types, is_real_ammo);
        let base_price = raw.base_price.unwrap_or(0).max(0);
        let stack_max_size = raw.stack_max_size.unwrap_or(1).max(1);
        let is_quest_item = raw.types.iter().any(|t| t.eq_ignore_ascii_case("quest"));

        let item = MarketItem {
            id,
            name,
            short_name,
            en_slug,
            width,
            height,
            flea_price,
            avg24h_price,
            last_low_price,
            last_offer_count,
            last_scan,
            min_flea_level,
            no_flea,
            best_trader_name,
            best_trader_price,
            buy_from_trader,
            price_per_slot,
            category,
            ammo: None,
            base_price,
            stack_max_size,
            is_quest_item,
        };

        if is_real_ammo {
            let caliber = props_obj
                .and_then(|o| o.get("caliber"))
                .and_then(|v| v.as_str())
                .unwrap_or("CaliberUnknown")
                .to_string();
            let ammo_type = props_obj
                .and_then(|o| o.get("ammoType"))
                .and_then(|v| v.as_str())
                .unwrap_or("bullet")
                .to_string();
            let tracer = props_obj
                .and_then(|o| o.get("tracer"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);

            ammo_by_cal.entry(caliber.clone()).or_default().push(PendingAmmo {
                item,
                caliber,
                ammo_type,
                tracer,
                penetration: pen,
                damage_total: dmg * proj,
                armor_damage: admg,
            });
        } else {
            let dedup_key = item.name.trim().to_lowercase();
            match dedup_non_ammo.entry(dedup_key) {
                std::collections::hash_map::Entry::Vacant(v) => {
                    v.insert(item);
                }
                std::collections::hash_map::Entry::Occupied(mut o) => {
                    if item_dedup_priority(&item) > item_dedup_priority(o.get()) {
                        o.insert(item);
                    }
                }
            }
        }
    }

    let mut out_items: Vec<MarketItem> = dedup_non_ammo.into_values().collect();

    for (cal, mut list) in ammo_by_cal {
        list.sort_by(|a, b| {
            b.penetration
                .cmp(&a.penetration)
                .then_with(|| b.damage_total.cmp(&a.damage_total))
                .then_with(|| b.armor_damage.cmp(&a.armor_damage))
                .then_with(|| a.item.name.cmp(&b.item.name))
        });
        let total_in_caliber = list.len() as u32;
        let cal_label = caliber_display_label(&cal);
        for (idx, mut entry) in list.into_iter().enumerate() {
            entry.item.ammo = Some(MarketAmmoMeta {
                caliber: entry.caliber,
                caliber_label: cal_label.clone(),
                rank: (idx as u32) + 1,
                total_in_caliber,
                ammo_type: entry.ammo_type,
                tracer: entry.tracer,
            });
            out_items.push(entry.item);
        }
    }

    out_items.sort_by(|a, b| {
        let av = a.flea_price.unwrap_or(0).max(a.best_trader_price.unwrap_or(0));
        let bv = b.flea_price.unwrap_or(0).max(b.best_trader_price.unwrap_or(0));
        bv.cmp(&av).then_with(|| a.name.cmp(&b.name))
    });

    Ok((
        MarketCatalog {
            schema_version: MARKET_SCHEMA_VERSION,
            updated_at: chrono::Utc::now().to_rfc3339(),
            source: "json.tarkov.dev/pve/items".into(),
            items: out_items,
        },
        ammo_candidates,
    ))
}

pub async fn fetch_tarkov_dev_market() -> Result<MarketCatalog, ApiError> {
    crate::refresh::market().await
}

pub(crate) async fn enrich_prices(
    client: &reqwest::Client,
    catalog: &mut MarketCatalog,
    candidates: Vec<AmmoPriceCandidate>,
) {
    enrich_prices_with(catalog, candidates, |id| {
        let request = client
            .get(format!("https://json.tarkov.dev/pve/prices/{id}"))
            .timeout(std::time::Duration::from_secs(15));
        async move {
            let response = request.send().await.ok()?;
            if !response.status().is_success() {
                return None;
            }
            response
                .json::<MarketEnvelope<Vec<RawPriceHistoryPoint>>>()
                .await
                .ok()
        }
    })
    .await;
}

async fn enrich_prices_with<F>(
    catalog: &mut MarketCatalog,
    candidates: Vec<AmmoPriceCandidate>,
    mut fetch: impl FnMut(&str) -> F,
) where
    F: std::future::Future<Output = Option<MarketEnvelope<Vec<RawPriceHistoryPoint>>>> + Send + 'static,
{
    if candidates.is_empty() {
        return;
    }

    let mut targets = HashMap::with_capacity(candidates.len());
    for candidate in candidates {
        targets
            .entry(candidate.id)
            .or_insert((candidate.min_flea_level, Vec::new()));
    }
    for (index, item) in catalog.items.iter().enumerate() {
        if let Some((_, indices)) = targets.get_mut(&item.id) {
            indices.push(index);
        }
    }

    let now_ms = chrono::Utc::now().timestamp_millis();
    let requests = targets.into_iter().map(|(id, (level, indices))| {
        let response = fetch(&id);
        async move { Some((indices, level, response.await?.data)) }
    });
    run_price_window(requests, |(indices, level, points)| {
        for index in indices {
            apply_price_points(&mut catalog.items[index], &points, now_ms, level);
        }
    })
    .await;

    catalog.items.sort_by(|a, b| {
        let av = a.flea_price.unwrap_or(0).max(a.best_trader_price.unwrap_or(0));
        let bv = b.flea_price.unwrap_or(0).max(b.best_trader_price.unwrap_or(0));
        bv.cmp(&av).then_with(|| a.name.cmp(&b.name))
    });
    catalog.source = "json.tarkov.dev/pve/items+prices".into();
}

async fn run_price_window<T, F>(mut requests: impl Iterator<Item = F>, mut apply: impl FnMut(T))
where
    T: Send + 'static,
    F: std::future::Future<Output = Option<T>> + Send + 'static,
{
    const WINDOW: usize = 16;
    let mut set = tokio::task::JoinSet::new();
    for request in requests.by_ref().take(WINDOW) {
        set.spawn(request);
    }
    while let Some(joined) = set.join_next().await {
        if let Ok(Some(result)) = joined {
            apply(result);
        }
        if let Some(request) = requests.next() {
            set.spawn(request);
        }
    }
}

fn normalize_confusable(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_space = true;
    for ch in raw.chars().flat_map(|c| c.to_lowercase()) {
        let mapped = match ch {
            'а' | 'a' => 'a',
            'е' | 'ё' | 'e' => 'e',
            'о' | 'o' | '0' => 'o',
            'р' | 'p' => 'p',
            'с' | 'c' => 'c',
            'х' | 'x' => 'x',
            'к' | 'k' => 'k',
            'м' | 'm' => 'm',
            'т' | 't' => 't',
            'н' | 'h' => 'h',
            'в' | 'b' => 'b',
            'у' | 'y' => 'y',
            'і' | 'i' | '1' | 'l' => 'i',
            '×' => 'x',
            other if other.is_alphanumeric() => other,
            _ => {
                if !prev_space {
                    out.push(' ');
                    prev_space = true;
                }
                continue;
            }
        };
        out.push(mapped);
        prev_space = false;
    }
    out.trim().to_string()
}

fn levenshtein_ratio(a: &str, b: &str) -> f64 {
    let av: Vec<char> = a.chars().collect();
    let bv: Vec<char> = b.chars().collect();
    if av.is_empty() && bv.is_empty() {
        return 1.0;
    }
    if av.is_empty() || bv.is_empty() {
        return 0.0;
    }
    let len_diff = av.len().abs_diff(bv.len());
    let max_len = av.len().max(bv.len());
    if len_diff * 2 > max_len + 2 {
        return 0.0;
    }
    let mut prev: Vec<usize> = (0..=bv.len()).collect();
    let mut cur = vec![0usize; bv.len() + 1];
    for (i, &ca) in av.iter().enumerate() {
        cur[0] = i + 1;
        for (j, &cb) in bv.iter().enumerate() {
            let cost = usize::from(ca != cb);
            cur[j + 1] = (prev[j + 1] + 1).min(cur[j] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    1.0 - (prev[bv.len()] as f64 / max_len as f64)
}

fn score_candidate(query_norm: &str, candidate_norm: &str) -> f64 {
    if query_norm.is_empty() || candidate_norm.is_empty() {
        return 0.0;
    }
    if query_norm == candidate_norm {
        return 1.0;
    }
    if candidate_norm.contains(query_norm) && query_norm.chars().count() >= 4 {
        let len_ratio = (query_norm.chars().count() as f64) / (candidate_norm.chars().count() as f64);
        return (0.72 + 0.25 * len_ratio).min(0.97);
    }
    if query_norm.contains(candidate_norm) && candidate_norm.chars().count() >= 4 {
        let len_ratio = (candidate_norm.chars().count() as f64) / (query_norm.chars().count() as f64);
        return (0.70 + 0.24 * len_ratio).min(0.95);
    }

    let q_tokens: HashSet<&str> = query_norm
        .split_whitespace()
        .filter(|t| t.chars().count() >= 2)
        .collect();
    let c_tokens: HashSet<&str> = candidate_norm
        .split_whitespace()
        .filter(|t| t.chars().count() >= 2)
        .collect();

    let mut token_score = 0.0;
    if !q_tokens.is_empty() && !c_tokens.is_empty() {
        let overlap = q_tokens.intersection(&c_tokens).count() as f64;
        if overlap > 0.0 {
            let recall_c = overlap / c_tokens.len() as f64;
            let recall_q = overlap / q_tokens.len() as f64;
            token_score = 0.65 * recall_c + 0.30 * recall_q;
        }
    }

    let edit_score = levenshtein_ratio(query_norm, candidate_norm);
    token_score.max(edit_score)
}

pub fn is_ocr_noise_line(raw: &str) -> bool {
    let s = raw.trim();
    if s.is_empty() {
        return true;
    }
    let non_ws: Vec<char> = s.chars().filter(|c| !c.is_whitespace()).collect();
    if non_ws.is_empty() {
        return true;
    }
    if non_ws
        .iter()
        .all(|c| c.is_ascii_digit() || matches!(c, '/' | '.' | ',' | '%' | '-' | '+' | ':'))
    {
        return true;
    }
    if !s.chars().any(|c| c.is_alphabetic()) {
        return true;
    }
    let alnum_count = non_ws.iter().filter(|c| c.is_alphanumeric()).count();
    if alnum_count < 3 {
        return true;
    }
    if non_ws.len() >= 4 && alnum_count * 100 / non_ws.len() < 60 {
        return true;
    }
    for i in 1..non_ws.len().saturating_sub(1) {
        if matches!(non_ws[i], '«' | '»')
            && non_ws[i - 1].is_alphabetic()
            && non_ws[i + 1].is_alphabetic()
        {
            return true;
        }
    }
    false
}

pub fn match_ocr_text_to_item_mode<'a>(
    catalog: &'a MarketCatalog,
    raw_lines: &[String],
    tooltip_detected: bool,
) -> Option<(&'a MarketItem, f64)> {
    let clean_lines: Vec<&str> = raw_lines
        .iter()
        .map(String::as_str)
        .filter(|l| !is_ocr_noise_line(l))
        .collect();
    if clean_lines.is_empty() {
        return None;
    }

    let mut queries: Vec<String> = Vec::new();
    for line in &clean_lines {
        let norm = normalize_confusable(line);
        if norm.chars().count() >= 3 {
            queries.push(norm);
        }
    }
    if clean_lines.len() > 1 {
        let joined = normalize_confusable(&clean_lines.join(" "));
        if joined.chars().count() >= 4 {
            queries.push(joined);
        }
    }
    if queries.is_empty() {
        return None;
    }

    let min_score = if tooltip_detected { 0.58 } else { 0.72 };
    let short_weight = if tooltip_detected { 0.90 } else { 0.98 };

    let mut best: Option<(&MarketItem, f64)> = None;
    for item in &catalog.items {
        let n_name = normalize_confusable(&item.name);
        let n_short = normalize_confusable(&item.short_name);
        let n_slug = normalize_confusable(&item.en_slug);

        let mut item_best = 0.0_f64;
        for q in &queries {
            item_best = item_best
                .max(score_candidate(q, &n_name))
                .max(score_candidate(q, &n_slug));
            if n_short.chars().count() >= 3 {
                item_best = item_best.max(score_candidate(q, &n_short) * short_weight);
            }
        }

        if item_best >= min_score {
            if best.map(|(_, bs)| item_best > bs).unwrap_or(true) {
                best = Some((item, item_best));
            }
        }
    }

    best
}

pub fn match_ocr_text_to_item<'a>(
    catalog: &'a MarketCatalog,
    raw_lines: &[String],
) -> Option<(&'a MarketItem, f64)> {
    match_ocr_text_to_item_mode(catalog, raw_lines, true)
}

#[derive(Debug, Clone, PartialEq)]
pub struct OcrWordBox {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, Default)]
pub struct BilingualOcrInput {
    pub ru_lines: Vec<String>,
    pub en_lines: Vec<String>,
    pub ru_words: Vec<OcrWordBox>,
    pub en_words: Vec<OcrWordBox>,
}

#[derive(Debug, Clone)]
pub struct BilingualSlot {
    pub x: f32,
    pub y: f32,
    pub ru: Option<String>,
    pub en: Option<String>,
    pub raw_ru: Option<String>,
    pub raw_en: Option<String>,
}

fn has_unique_cyrillic(s: &str) -> bool {
    s.chars().flat_map(|c| c.to_lowercase()).any(|c| {
        matches!(
            c,
            'б' | 'г'
                | 'д'
                | 'ж'
                | 'з'
                | 'и'
                | 'й'
                | 'л'
                | 'п'
                | 'ф'
                | 'ц'
                | 'ч'
                | 'ш'
                | 'щ'
                | 'ъ'
                | 'ы'
                | 'ь'
                | 'э'
                | 'ю'
                | 'я'
        )
    })
}

fn clean_norm_token(raw: &str) -> Option<String> {
    let n = normalize_confusable(raw);
    if n.chars().any(|c| c.is_alphanumeric()) {
        Some(n)
    } else {
        None
    }
}

pub fn align_bilingual_word_slots(
    ru_words: &[OcrWordBox],
    en_words: &[OcrWordBox],
) -> Vec<BilingualSlot> {
    #[derive(Clone)]
    struct Item<'a> {
        w: &'a OcrWordBox,
        is_ru: bool,
        yc: f32,
    }

    let mut all: Vec<Item<'_>> = Vec::with_capacity(ru_words.len() + en_words.len());
    for w in ru_words {
        if clean_norm_token(&w.text).is_some() {
            all.push(Item {
                w,
                is_ru: true,
                yc: w.y + w.height * 0.5,
            });
        }
    }
    for w in en_words {
        if clean_norm_token(&w.text).is_some() {
            all.push(Item {
                w,
                is_ru: false,
                yc: w.y + w.height * 0.5,
            });
        }
    }
    if all.is_empty() {
        return Vec::new();
    }

    all.sort_by(|a, b| {
        a.yc.partial_cmp(&b.yc)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                a.w.x
                    .partial_cmp(&b.w.x)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });

    // Cluster into horizontal text rows
    let mut rows: Vec<(f32, f32, Vec<Item<'_>>)> = Vec::new();
    for item in all {
        if let Some((row_yc, row_h, items)) = rows.last_mut() {
            let tol = item.w.height.max(*row_h).max(8.0) * 0.7;
            if (item.yc - *row_yc).abs() <= tol {
                let n = items.len() as f32;
                *row_yc = (*row_yc * n + item.yc) / (n + 1.0);
                *row_h = (*row_h).max(item.w.height);
                items.push(item);
                continue;
            }
        }
        rows.push((item.yc, item.w.height, vec![item]));
    }

    let mut out: Vec<BilingualSlot> = Vec::new();
    for (row_y, _, row_items) in rows {
        let mut rus: Vec<&OcrWordBox> = row_items
            .iter()
            .filter(|it| it.is_ru)
            .map(|it| it.w)
            .collect();
        let mut ens: Vec<&OcrWordBox> = row_items
            .iter()
            .filter(|it| !it.is_ru)
            .map(|it| it.w)
            .collect();
        rus.sort_by(|a, b| a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal));
        ens.sort_by(|a, b| a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal));

        let mut en_used = vec![false; ens.len()];
        let mut row_slots: Vec<BilingualSlot> = Vec::new();

        for rw in &rus {
            let rx0 = rw.x;
            let rx1 = rw.x + rw.width;
            let rcx = rx0 + rw.width * 0.5;
            let mut best_en: Option<(usize, f32)> = None;

            for (ei, ew) in ens.iter().enumerate() {
                if en_used[ei] {
                    continue;
                }
                let ex0 = ew.x;
                let ex1 = ew.x + ew.width;
                let ecx = ex0 + ew.width * 0.5;
                let overlap = (rx1.min(ex1) - rx0.max(ex0)).max(0.0);
                let center_dist = (rcx - ecx).abs();
                let max_w = rw.width.max(ew.width).max(8.0);
                if overlap > 0.0 || center_dist <= max_w * 0.65 {
                    let score = if overlap > 0.0 {
                        1000.0 + overlap
                    } else {
                        500.0 - center_dist
                    };
                    if best_en.map(|(_, bs)| score > bs).unwrap_or(true) {
                        best_en = Some((ei, score));
                    }
                }
            }

            if let Some((ei, _)) = best_en {
                en_used[ei] = true;
                let ew = ens[ei];
                row_slots.push(BilingualSlot {
                    x: rw.x.min(ew.x),
                    y: row_y,
                    ru: clean_norm_token(&rw.text),
                    en: clean_norm_token(&ew.text),
                    raw_ru: Some(rw.text.trim().to_string()),
                    raw_en: Some(ew.text.trim().to_string()),
                });
            } else {
                row_slots.push(BilingualSlot {
                    x: rw.x,
                    y: row_y,
                    ru: clean_norm_token(&rw.text),
                    en: None,
                    raw_ru: Some(rw.text.trim().to_string()),
                    raw_en: None,
                });
            }
        }

        for (ei, ew) in ens.iter().enumerate() {
            if en_used[ei] {
                continue;
            }
            row_slots.push(BilingualSlot {
                x: ew.x,
                y: row_y,
                ru: None,
                en: clean_norm_token(&ew.text),
                raw_ru: None,
                raw_en: Some(ew.text.trim().to_string()),
            });
        }

        row_slots.sort_by(|a, b| a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal));
        out.extend(row_slots);
    }

    out
}

pub fn build_fused_display_line(slots: &[BilingualSlot]) -> Option<String> {
    if slots.is_empty() {
        return None;
    }
    let mut parts: Vec<String> = Vec::with_capacity(slots.len());
    for sl in slots {
        let ru_s = sl.raw_ru.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let en_s = sl.raw_en.as_deref().map(str::trim).filter(|s| !s.is_empty());

        let pick = match (ru_s, en_s) {
            (Some(r), Some(e)) => {
                let r_alnum = r.chars().filter(|c| c.is_alphanumeric()).count();
                let e_clean_ascii =
                    e.is_ascii() && e.chars().any(|c| c.is_ascii_alphanumeric());
                if has_unique_cyrillic(r) && (r_alnum >= 2 || !e_clean_ascii) {
                    r
                } else if e_clean_ascii {
                    e
                } else {
                    r
                }
            }
            (Some(r), None) => r,
            (None, Some(e)) => e,
            (None, None) => continue,
        };
        parts.push(pick.to_string());
    }
    let joined = parts.join(" ").trim().to_string();
    if joined.is_empty() || is_ocr_noise_line(&joined) {
        None
    } else {
        Some(joined)
    }
}

pub fn best_bilingual_display_query(input: &BilingualOcrInput) -> Option<String> {
    let slots = align_bilingual_word_slots(&input.ru_words, &input.en_words);
    if let Some(fused) = build_fused_display_line(&slots) {
        return Some(fused);
    }
    for line in input.en_lines.iter().chain(input.ru_lines.iter()) {
        let t = line.trim();
        if !t.is_empty() && !is_ocr_noise_line(t) {
            return Some(t.to_string());
        }
    }
    None
}

fn token_similarity(cand: &str, slot_tok: &str) -> f64 {
    if cand == slot_tok {
        return 1.0;
    }
    let ratio = levenshtein_ratio(cand, slot_tok);
    if ratio >= 0.72 {
        ratio
    } else {
        0.0
    }
}

pub fn match_bilingual_ocr_to_item<'a>(
    catalog: &'a MarketCatalog,
    input: &BilingualOcrInput,
    tooltip_detected: bool,
) -> Option<(&'a MarketItem, f64)> {
    match_price_check(catalog, input, tooltip_detected, &[])
        .map(|(item, confidence)| (item, confidence.score))
}

struct PriceCheckMatch<'a> {
    item: &'a MarketItem,
    confidence: OcrConfidence,
    via_override: bool,
    second_best_score: f64,
}

fn contains_non_caliber_latin(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    for (idx, &ch) in chars.iter().enumerate() {
        if !ch.is_ascii_alphabetic() {
            continue;
        }
        let is_caliber_x = (ch == 'x' || ch == 'X')
            && idx > 0
            && chars[idx - 1].is_ascii_digit()
            && chars.get(idx + 1).is_some_and(|c| c.is_ascii_digit());
        if !is_caliber_x {
            return true;
        }
    }
    false
}

pub fn match_price_check<'a>(
    catalog: &'a MarketCatalog,
    input: &BilingualOcrInput,
    tooltip_detected: bool,
    overrides: &[OcrOverride],
) -> Option<(&'a MarketItem, OcrConfidence)> {
    match_price_check_parts(
        catalog,
        &input.ru_lines,
        &input.en_lines,
        &input.ru_words,
        &input.en_words,
        tooltip_detected,
        overrides,
    )
    .map(|matched| (matched.item, matched.confidence))
}

#[allow(clippy::too_many_arguments)]
fn match_price_check_parts<'a>(
    catalog: &'a MarketCatalog,
    ru_lines: &[String],
    en_lines: &[String],
    ru_words: &[OcrWordBox],
    en_words: &[OcrWordBox],
    tooltip_detected: bool,
    overrides: &[OcrOverride],
) -> Option<PriceCheckMatch<'a>> {
    let slots = align_bilingual_word_slots(ru_words, en_words);
    let fused = build_fused_display_line(&slots);

    if overrides.iter().any(|rule| rule.kind == OcrKind::Item) {
        // Keep numbers distinct here. The fuzzy matcher below intentionally
        // folds 1/I and 0/O, which is unsafe for an explicit correction.
        let mut keys = HashSet::new();
        for lines in [ru_lines, en_lines] {
            keys.extend(lines.iter().map(|line| normalize_for_match(line, true)));
            if lines.len() > 1 {
                keys.insert(normalize_for_match(&lines.join(" "), true));
            }
        }
        if let Some(line) = &fused {
            keys.insert(normalize_for_match(line, true));
        }
        let targets: HashSet<_> = overrides.iter()
            .filter(|rule| rule.kind == OcrKind::Item && keys.contains(&rule.key()))
            .map(|rule| rule.target_id.as_str())
            .collect();
        if !targets.is_empty() {
            let mut matching = catalog.items.iter().filter(|item| targets.contains(item.id.as_str()));
            if let Some(item) = matching.next() {
                // RU and EN can point to different, still valid items.
                return matching.next().is_none().then(|| PriceCheckMatch {
                    item,
                    confidence: OcrConfidence::new(1.0),
                    via_override: true,
                    second_best_score: 0.0,
                });
            }
        }
    }

    let mut clean_lines: Vec<String> = Vec::new();
    for line in ru_lines
        .iter()
        .chain(en_lines.iter())
        .chain(fused.iter())
    {
        let t = line.trim();
        if !t.is_empty() && !is_ocr_noise_line(t) && !clean_lines.iter().any(|x| x == t) {
            clean_lines.push(t.to_string());
        }
    }

    let mut queries: Vec<String> = Vec::new();
    for line in &clean_lines {
        let norm = normalize_confusable(line);
        if norm.chars().count() >= 3 && !queries.iter().any(|x| x == &norm) {
            queries.push(norm);
        }
    }
    for join_src in [ru_lines, en_lines] {
        let valid: Vec<&str> = join_src
            .iter()
            .map(String::as_str)
            .filter(|l| !is_ocr_noise_line(l))
            .collect();
        if valid.len() > 1 {
            let joined = normalize_confusable(&valid.join(" "));
            if joined.chars().count() >= 4 && !queries.iter().any(|x| x == &joined) {
                queries.push(joined);
            }
        }
    }

    let slot_tokens_list: Vec<(Option<Vec<String>>, Option<Vec<String>>)> = slots
        .iter()
        .map(|s| {
            let r = s
                .ru
                .as_deref()
                .map(|t| t.split_whitespace().map(str::to_string).collect());
            let e = s
                .en
                .as_deref()
                .map(|t| t.split_whitespace().map(str::to_string).collect());
            (r, e)
        })
        .collect();

    if queries.is_empty() && slot_tokens_list.len() < 2 {
        return None;
    }

    let min_score = if tooltip_detected { 0.58 } else { 0.72 };
    let short_weight = if tooltip_detected { 0.90 } else { 0.98 };

    let mut best: Option<(&MarketItem, f64)> = None;
    let mut second_best_score = 0.0_f64;
    for item in &catalog.items {
        let n_name = normalize_confusable(&item.name);
        let n_short = normalize_confusable(&item.short_name);
        let n_slug = normalize_confusable(&item.en_slug);

        let mut line_score = 0.0_f64;
        for q in &queries {
            line_score = line_score
                .max(score_candidate(q, &n_name))
                .max(score_candidate(q, &n_slug));
            if n_short.chars().count() >= 3 {
                line_score = line_score.max(score_candidate(q, &n_short) * short_weight);
            }
        }

        let mut slot_score = 0.0_f64;
        if slot_tokens_list.len() >= 2 {
            let c_tokens: Vec<&str> = n_name
                .split_whitespace()
                .filter(|t| t.chars().count() >= 2 || t.chars().any(|c| c.is_ascii_digit()))
                .collect();
            if c_tokens.len() >= 2 {
                let mut used = vec![false; slot_tokens_list.len()];
                let mut matched_sum = 0.0_f64;
                let mut matched_count = 0usize;

                for &ct in &c_tokens {
                    let mut best_slot: Option<(usize, f64)> = None;
                    for (si, (ru_toks, en_toks)) in slot_tokens_list.iter().enumerate() {
                        if used[si] {
                            continue;
                        }
                        let mut sim = 0.0_f64;
                        if let Some(rt) = ru_toks {
                            for st in rt {
                                sim = sim.max(token_similarity(ct, st));
                            }
                        }
                        if let Some(et) = en_toks {
                            for st in et {
                                sim = sim.max(token_similarity(ct, st));
                            }
                        }
                        if sim > 0.0 && best_slot.map(|(_, bs)| sim > bs).unwrap_or(true) {
                            best_slot = Some((si, sim));
                        }
                    }
                    if let Some((si, sim)) = best_slot {
                        used[si] = true;
                        matched_sum += sim;
                        matched_count += 1;
                    }
                }

                if matched_count >= 2 {
                    let recall = matched_sum / (c_tokens.len() as f64);
                    let precision = matched_sum / (slot_tokens_list.len() as f64);
                    slot_score = 0.65 * recall + 0.35 * precision;
                }
            }
        }

        let item_best = line_score.max(slot_score);
        if item_best > 0.0 {
            if let Some((best_item, best_score)) = best {
                if item_best > best_score {
                    if best_item.id != item.id {
                        second_best_score = second_best_score.max(best_score);
                    }
                    best = Some((item, item_best));
                } else if best_item.id != item.id {
                    second_best_score = second_best_score.max(item_best);
                }
            } else {
                best = Some((item, item_best));
            }
        }
    }

    best.filter(|(_, score)| *score >= min_score).map(|(item, score)| PriceCheckMatch {
        item,
        confidence: OcrConfidence::new(score),
        via_override: false,
        second_best_score,
    })
}

/// Returns the precomputed match when the first (Russian) OCR pass alone
/// produced an unambiguous pure-Cyrillic tooltip match so the second (English)
/// pass can be skipped without repeating catalog matching.
pub fn match_confident_ru_price_check<'a>(
    catalog: &'a MarketCatalog,
    ru_input: &BilingualOcrInput,
    tooltip_detected: bool,
    overrides: &[OcrOverride],
) -> Option<(&'a MarketItem, OcrConfidence)> {
    let has_ru_text = ru_input.ru_lines.iter().any(|line| !line.trim().is_empty())
        || ru_input.ru_words.iter().any(|word| !word.text.trim().is_empty());
    if !has_ru_text {
        return None;
    }
    let has_latin = ru_input
        .ru_lines
        .iter()
        .any(|line| line.chars().any(|c| c.is_ascii_alphabetic()))
        || ru_input
            .ru_words
            .iter()
            .any(|word| word.text.chars().any(|c| c.is_ascii_alphabetic()));
    if has_latin {
        return None;
    }
    let matched = match_price_check_parts(
        catalog,
        &ru_input.ru_lines,
        &[],
        &ru_input.ru_words,
        &[],
        tooltip_detected,
        overrides,
    )?;
    if matched.via_override {
        return Some((matched.item, matched.confidence));
    }
    if !tooltip_detected || contains_non_caliber_latin(&matched.item.name) {
        return None;
    }
    let score = matched.confidence.score;
    let margin = score - matched.second_best_score;
    if score >= 0.98 || (score >= 0.95 && margin >= 0.05) {
        Some((matched.item, matched.confidence))
    } else {
        None
    }
}

/// Returns true when the first (Russian) OCR pass alone already produced a
/// confident, pure-Cyrillic match and the second (English) pass can be skipped.
/// Mixed RU+Latin strings, homoglyphs on Latin items, ambiguous close pairs,
/// and non-tooltip matches always keep the second pass.
pub fn should_skip_en_ocr_pass(
    catalog: &MarketCatalog,
    ru_input: &BilingualOcrInput,
    tooltip_detected: bool,
    overrides: &[OcrOverride],
) -> bool {
    match_confident_ru_price_check(catalog, ru_input, tooltip_detected, overrides).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn price_window_limits_spawned_tasks_and_consumes_before_refill() {
        let applied = std::cell::Cell::new(0usize);
        let mut peak = 0;
        let requests = (0..65).map(|i| {
            peak = peak.max(i + 1 - applied.get());
            async move { Some(i) }
        });
        run_price_window(requests, |_| applied.set(applied.get() + 1)).await;
        assert_eq!(applied.get(), 65);
        assert_eq!(peak, 16);
    }

    #[tokio::test]
    async fn price_window_refills_after_failed_tasks() {
        let requests = (0..20).map(|i| async move {
            match i {
                0 => panic!("synthetic task failure"),
                1..=15 => None,
                _ => Some(i),
            }
        });
        let mut received = Vec::new();
        run_price_window(requests, |i| received.push(i)).await;
        received.sort_unstable();
        assert_eq!(received, [16, 17, 18, 19]);
    }

    #[tokio::test]
    async fn price_window_deduplicates_and_preserves_catalog_across_completion_orders() {
        let empty = r#"{"data":{}}"#;
        let base = parse_json_tarkov_dev_market(
            r#"{"data":{"items":{"a":{},"b":{},"c":{"avg24hPrice":7}}}}"#,
            empty,
            empty,
            empty,
        )
        .unwrap();
        let timestamp = chrono::Utc::now().timestamp_millis();
        let mut results = Vec::new();
        for first in ["a", "b"] {
            let candidates = ["a", "b", "c", "a"]
                .into_iter()
                .map(|id| AmmoPriceCandidate { id: id.into(), min_flea_level: None })
                .collect();
            let mut catalog = base.clone();
            let mut requested = HashSet::new();
            let (send, wait) = tokio::sync::oneshot::channel();
            let mut send = Some(send);
            let mut wait = Some(wait);
            enrich_prices_with(&mut catalog, candidates, |id| {
                assert!(requested.insert(id.to_owned()));
                let price = match id {
                    "a" => Some(10),
                    "b" => Some(20),
                    _ => None,
                };
                let signal = if id == first { send.take() } else { None };
                let gate = if id != first && price.is_some() { wait.take() } else { None };
                async move {
                    let price = price?;
                    if let Some(gate) = gate {
                        gate.await.unwrap();
                    }
                    let data = vec![RawPriceHistoryPoint {
                        price: Some(price),
                        price_min: None,
                        offer_count: None,
                        timestamp,
                    }];
                    if let Some(signal) = signal {
                        signal.send(()).unwrap();
                    }
                    Some(MarketEnvelope { data })
                }
            })
            .await;
            assert_eq!(requested.len(), 3);
            let prices: Vec<_> = catalog.items.iter().map(|i| (i.id.as_str(), i.flea_price)).collect();
            assert_eq!(prices, [("b", Some(20)), ("a", Some(10)), ("c", Some(7))]);
            results.push(catalog);
        }
        assert_eq!(results[0], results[1]);
    }

    const SAMPLE_ITEMS: &str = r#"{
      "data": {
        "items": {
          "5c0530ee86f774697952d952": {
            "id": "5c0530ee86f774697952d952",
            "name": "LEDX",
            "shortName": "LEDX",
            "normalizedName": "ledx-skin-transilluminator",
            "width": 1,
            "height": 1,
            "lastLowPrice": 750000,
            "avg24hPrice": 740000,
            "lastOfferCount": 124,
            "lastScan": "2026-12-08T05:18:04.000Z",
            "minLevelForFlea": 35,
            "types": ["barter"],
            "sellToTrader": [
              {"trader": "t1", "priceRUB": 494700},
              {"trader": "t2", "priceRUB": 232800}
            ]
          },
          "5d0377ce86f774186372f689": {
            "id": "5d0377ce86f774186372f689",
            "name": "Tank battery",
            "shortName": "Танковый акк.",
            "normalizedName": "ofz-tank-battery",
            "width": 4,
            "height": 2,
            "lastLowPrice": 320000,
            "avg24hPrice": 310000,
            "lastOfferCount": 14,
            "minLevelForFlea": 0,
            "types": ["barter"],
            "sellToTrader": [
              {"trader": "t1", "priceRUB": 240000}
            ]
          },
          "wallet_id": {
            "id": "wallet_id",
            "name": "Wallet",
            "shortName": "Бумажник",
            "normalizedName": "wallet",
            "width": 1,
            "height": 1,
            "lastLowPrice": 16000,
            "avg24hPrice": 17183,
            "lastOfferCount": 13,
            "minLevelForFlea": 25,
            "types": ["barter", "container"],
            "sellToTrader": [
              {"trader": "t1", "priceRUB": 11000}
            ]
          },
          "cens_proflex": {
            "id": "cens_proflex",
            "name": "CENS ProFlex DX5",
            "shortName": "ProFlex",
            "normalizedName": "cens-proflex-dx5",
            "width": 1,
            "height": 1,
            "lastLowPrice": 250000,
            "avg24hPrice": 248733,
            "lastOfferCount": 20,
            "minLevelForFlea": 0,
            "types": ["headphones"],
            "sellToTrader": [{"trader": "t1", "priceRUB": 88000}]
          },
          "m21_ammo": {
            "id": "m21_ammo",
            "name": ".50 BMG M21",
            "shortName": "M21",
            "normalizedName": "50-bmg-m21",
            "width": 1,
            "height": 1,
            "lastLowPrice": null,
            "avg24hPrice": null,
            "minLevelForFlea": 25,
            "types": ["ammo", "noFlea"],
            "sellToTrader": [{"trader": "t2", "priceRUB": 945}],
            "properties": {
              "propertiesType": "ItemPropertiesAmmo",
              "caliber": "Caliber127x99",
              "penetrationPower": 50,
              "damage": 180,
              "armorDamage": 70,
              "ammoType": "bullet",
              "tracer": true,
              "projectileCount": 1
            }
          },
          "preset_m4": {
            "id": "preset_m4",
            "name": "M4A1 SOPMOD",
            "shortName": "M4A1",
            "normalizedName": "m4a1-sopmod",
            "width": 5,
            "height": 2,
            "lastLowPrice": 150000,
            "avg24hPrice": 148000,
            "types": ["gun", "preset"],
            "sellToTrader": [{"trader": "t2", "priceRUB": 75000}]
          },
          "dup_case_dead": {
            "id": "dup_case_dead",
            "name": "Weapon case",
            "shortName": "Оруж. кейс",
            "normalizedName": "weapon-case-dup",
            "width": 5,
            "height": 2,
            "lastLowPrice": null,
            "avg24hPrice": null,
            "types": ["container", "noFlea"],
            "sellToTrader": []
          },
          "dup_case_live": {
            "id": "dup_case_live",
            "name": "Weapon case",
            "shortName": "Оруж. кейс",
            "normalizedName": "weapon-case",
            "width": 5,
            "height": 2,
            "lastLowPrice": 2300000,
            "avg24hPrice": 2431793,
            "lastOfferCount": 11,
            "minLevelForFlea": 30,
            "types": ["container"],
            "sellToTrader": [{"trader": "t1", "priceRUB": 950000}]
          },
          "ammo1": {
            "id": "ammo1",
            "name": "BS",
            "shortName": "БС",
            "normalizedName": "545x39mm-bs",
            "width": 1,
            "height": 1,
            "lastLowPrice": 2500,
            "avg24hPrice": 2400,
            "minLevelForFlea": 25,
            "types": ["ammo", "noFlea"],
            "sellToTrader": [{"trader": "t2", "priceRUB": 410}],
            "properties": {
              "propertiesType": "ItemPropertiesAmmo",
              "caliber": "Caliber545x39",
              "penetrationPower": 54,
              "damage": 45,
              "armorDamage": 57,
              "ammoType": "bullet",
              "tracer": false,
              "projectileCount": 1
            }
          },
          "ammo2": {
            "id": "ammo2",
            "name": "Igolnik",
            "shortName": "ППБС",
            "normalizedName": "545x39mm-ppbs-gs-igolnik",
            "width": 1,
            "height": 1,
            "lastLowPrice": null,
            "avg24hPrice": null,
            "minLevelForFlea": 25,
            "types": ["ammo", "noFlea"],
            "sellToTrader": [{"trader": "t2", "priceRUB": 520}],
            "properties": {
              "propertiesType": "ItemPropertiesAmmo",
              "caliber": "Caliber545x39",
              "penetrationPower": 62,
              "damage": 37,
              "armorDamage": 60,
              "ammoType": "bullet",
              "tracer": false,
              "projectileCount": 1
            }
          }
        }
      }
    }"#;

    const SAMPLE_ITEMS_RU: &str = r#"{
      "data": {
        "5c0530ee86f774697952d952 Name": "Светодиодный трансиллюминатор кожи LEDX",
        "5c0530ee86f774697952d952 ShortName": "LEDX",
        "5d0377ce86f774186372f689 Name": "Военный аккумулятор 6-СТЭН-140-М",
        "5d0377ce86f774186372f689 ShortName": "Аккум",
        "wallet_id Name": "Простой бумажник",
        "wallet_id ShortName": "Бумажник",
        "cens_proflex Name": "Активные беруши CENS \"ProFlex DX5\"",
        "cens_proflex ShortName": "ProFlex",
        "m21_ammo Name": ".50 BMG M21",
        "m21_ammo ShortName": "M21",
        "preset_m4 Name": "Штурмовая винтовка Colt M4A1 5.56x45",
        "preset_m4 ShortName": "M4A1",
        "dup_case_dead Name": "Оружейный кейс",
        "dup_case_dead ShortName": "Оруж. кейс",
        "dup_case_live Name": "Оружейный кейс",
        "dup_case_live ShortName": "Оруж. кейс",
        "ammo1 Name": "5.45x39мм БС гс",
        "ammo1 ShortName": "БС",
        "ammo2 Name": "5.45x39мм ППБС гс \"Игольник\"",
        "ammo2 ShortName": "ППБС"
      }
    }"#;

    const SAMPLE_TRADERS: &str = r#"{
      "data": {
        "t1": {"name": "t1 Nickname"},
        "t2": {"name": "t2 Nickname"}
      }
    }"#;

    const SAMPLE_TRADERS_RU: &str = r#"{
      "data": {
        "t1 Nickname": "Терапевт",
        "t2 Nickname": "Прапор"
      }
    }"#;

    #[test]
    fn parses_market_items_best_trader_pps_flea_levels_and_dedup() {
        let cat = parse_json_tarkov_dev_market(
            SAMPLE_ITEMS,
            SAMPLE_ITEMS_RU,
            SAMPLE_TRADERS,
            SAMPLE_TRADERS_RU,
        )
        .unwrap();

        assert_eq!(cat.schema_version, MARKET_SCHEMA_VERSION);

        let ledx = cat.items.iter().find(|i| i.id == "5c0530ee86f774697952d952").unwrap();
        assert_eq!(ledx.flea_price, Some(740_000));
        assert_eq!(ledx.avg24h_price, Some(740_000));
        assert_eq!(ledx.last_low_price, Some(750_000));
        assert_eq!(ledx.last_offer_count, Some(124));
        assert_eq!(ledx.last_scan.as_deref(), Some("2026-12-08T05:18:04.000Z"));
        assert_eq!(ledx.min_flea_level, Some(35));
        assert_eq!(ledx.price_per_slot, 740_000);
        assert_eq!(ledx.best_trader_name.as_deref(), Some("Терапевт"));
        assert_eq!(ledx.best_trader_price, Some(494_700));
        assert!(!ledx.no_flea);

        let bat = cat.items.iter().find(|i| i.id == "5d0377ce86f774186372f689").unwrap();
        assert_eq!(bat.width, 4);
        assert_eq!(bat.height, 2);
        assert_eq!(bat.flea_price, Some(310_000));
        assert_eq!(bat.last_low_price, Some(320_000));
        assert_eq!(bat.min_flea_level, Some(15)); // 0 maps to base level 15
        assert_eq!(bat.price_per_slot, 38_750);

        // Preset dropped
        assert!(cat.items.iter().all(|i| i.id != "preset_m4"));

        // Duplicate RU names collapsed to active/tradable entry
        let cases: Vec<_> = cat.items.iter().filter(|i| i.name == "Оружейный кейс").collect();
        assert_eq!(cases.len(), 1);
        assert_eq!(cases[0].id, "dup_case_live");
        assert!(!cases[0].no_flea);

        let igolnik = cat.items.iter().find(|i| i.id == "ammo2").unwrap();
        let bs = cat.items.iter().find(|i| i.id == "ammo1").unwrap();
        assert!(igolnik.no_flea);
        assert_eq!(igolnik.min_flea_level, None);
        assert_eq!(igolnik.flea_price, None);
        assert_eq!(bs.flea_price, None); // suppressed because noFlea
        assert_eq!(bs.min_flea_level, None);
        assert_eq!(igolnik.ammo.as_ref().unwrap().rank, 1);
        assert_eq!(igolnik.ammo.as_ref().unwrap().total_in_caliber, 2);
        assert_eq!(igolnik.ammo.as_ref().unwrap().caliber_label, "5.45×39");
        assert_eq!(bs.ammo.as_ref().unwrap().rank, 2);
    }

    #[test]
    fn matches_ocr_text_and_filters_noise() {
        assert!(is_ocr_noise_line(""));
        assert!(is_ocr_noise_line("216/217"));
        assert!(is_ocr_noise_line("4/4"));
        assert!(is_ocr_noise_line("100%"));
        assert!(is_ocr_noise_line("ма"));
        assert!(is_ocr_noise_line("буг«гзжлик"));
        assert!(!is_ocr_noise_line("Бумажник"));
        assert!(!is_ocr_noise_line("Ручная граната M67"));

        let cat = parse_json_tarkov_dev_market(
            SAMPLE_ITEMS,
            SAMPLE_ITEMS_RU,
            SAMPLE_TRADERS,
            SAMPLE_TRADERS_RU,
        )
        .unwrap();

        let lines = vec![
            "Cвeтoдиoдный тpaнcиллюминaтop кoжи LЕDX".to_string(),
            "Цена: ?".to_string(),
        ];
        let (matched, score) = match_ocr_text_to_item(&cat, &lines).expect("should match LEDX");
        assert_eq!(matched.id, "5c0530ee86f774697952d952");
        assert!(score >= 0.75);

        let lines_ammo = vec!["5.45x39мм ППБC гc Игольник".to_string()];
        let (ammo_m, _) = match_ocr_text_to_item(&cat, &lines_ammo).expect("should match Igolnik");
        assert_eq!(ammo_m.id, "ammo2");

        // Noise lines should never produce false matches
        for noise in ["216/217", "ма", "буг«гзжлик"] {
            assert!(
                match_ocr_text_to_item_mode(&cat, &[noise.to_string()], false).is_none(),
                "noise line '{}' should not match anything",
                noise
            );
        }

        // Clean cell short label should match in fallback mode
        let (wallet_m, wallet_score) =
            match_ocr_text_to_item_mode(&cat, &["Бумажник".to_string()], false)
                .expect("should match Wallet from cell label");
        assert_eq!(wallet_m.id, "wallet_id");
        assert!(wallet_score >= 0.72);
    }

    #[test]
    fn price_check_preserves_accepted_scores_and_distinguishes_three_levels() {
        use crate::ocr_overrides::{OcrConfidence, OcrLevel::*};
        let mut catalog = parse_json_tarkov_dev_market(
            SAMPLE_ITEMS, SAMPLE_ITEMS_RU, SAMPLE_TRADERS, SAMPLE_TRADERS_RU,
        ).unwrap();
        catalog.items.truncate(1);
        let item = &mut catalog.items[0];
        item.name = "абвгдежзик".into();
        item.short_name.clear();
        item.en_slug.clear();
        for (line, level, score) in [("абвгдюжзик", High, 0.9), ("абвгююжзик", Medium, 0.8),
            ("абвюююжзик", Low, 0.7)] {
            let input = BilingualOcrInput { ru_lines: vec![line.into()], ..Default::default() };
            let (_, confidence) = match_price_check(&catalog, &input, true, &[]).unwrap();
            assert_eq!(confidence, OcrConfidence { level, score });
            assert_eq!(match_price_check(&catalog, &input, false, &[]).is_some(), score >= 0.72);
        }
        assert!(match_price_check(&catalog, &BilingualOcrInput::default(), true, &[]).is_none());
    }

    #[test]
    fn exact_item_alias_beats_fuzzy_match_without_matching_substrings_or_stale_ids() {
        use crate::ocr_overrides::OcrOverride;
        let catalog = parse_json_tarkov_dev_market(
            SAMPLE_ITEMS, SAMPLE_ITEMS_RU, SAMPLE_TRADERS, SAMPLE_TRADERS_RU,
        ).unwrap();
        let rules: Vec<OcrOverride> = serde_json::from_str(r#"[
            {"kind":"item","alias":"Бyмaжник","targetId":"5c0530ee86f774697952d952"},
            {"kind":"item","alias":"Деталь-1","targetId":"wallet_id"},
            {"kind":"item","alias":"Кошелёк","targetId":"gone"}
        ]"#).unwrap();
        let check = |ru: &str, en: &str| {
            let input = BilingualOcrInput {
                ru_lines: vec![ru.into()], en_lines: vec![en.into()], ..Default::default()
            };
            match_price_check(&catalog, &input, true, &rules).map(|(item, confidence)| (&item.id, confidence.score))
        };
        assert_eq!(check("БУМАЖНИК", ""), Some((&"5c0530ee86f774697952d952".to_string(), 1.0)));
        assert_eq!(check("", "Деталь 1"), Some((&"wallet_id".to_string(), 1.0)));
        assert_eq!(check("Кошелёк", "Wallet").unwrap().0, "wallet_id");
        assert_eq!(check("Мой Бумажник", "").unwrap().0, "wallet_id");
        assert_eq!(check("Деталь 2", ""), None);
        assert_eq!(check("Бумажник", "Деталь 1"), None);
    }

    #[test]

    fn matches_bilingual_ocr_en_mixed_and_ru_items() {
        let cat = parse_json_tarkov_dev_market(
            SAMPLE_ITEMS,
            SAMPLE_ITEMS_RU,
            SAMPLE_TRADERS,
            SAMPLE_TRADERS_RU,
        )
        .unwrap();

        // 1. Pure EN item (.50 BMG M21) where RU OCR mangled into "я вмв ма"
        let m21_input = BilingualOcrInput {
            ru_lines: vec!["я вмв ма".into()],
            en_lines: vec![".50 BMG M21".into()],
            ru_words: vec![
                OcrWordBox { text: "я".into(), x: 10.0, y: 10.0, width: 22.0, height: 18.0 },
                OcrWordBox { text: "вмв".into(), x: 38.0, y: 10.0, width: 42.0, height: 18.0 },
                OcrWordBox { text: "ма".into(), x: 86.0, y: 10.0, width: 34.0, height: 18.0 },
            ],
            en_words: vec![
                OcrWordBox { text: ".50".into(), x: 10.0, y: 10.0, width: 24.0, height: 18.0 },
                OcrWordBox { text: "BMG".into(), x: 38.0, y: 10.0, width: 42.0, height: 18.0 },
                OcrWordBox { text: "M21".into(), x: 86.0, y: 10.0, width: 36.0, height: 18.0 },
            ],
        };
        let (m21, m21_score) =
            match_bilingual_ocr_to_item(&cat, &m21_input, true).expect("should match .50 BMG M21");
        assert_eq!(m21.id, "m21_ammo");
        assert!(m21_score >= 0.95, "score={}", m21_score);
        assert_eq!(
            best_bilingual_display_query(&m21_input).as_deref(),
            Some(".50 BMG M21")
        );

        // 2. Mixed RU+EN item where each engine garbled the other script
        let cens_input = BilingualOcrInput {
            ru_lines: vec!["Активные беруши СЕНС «РгоФлекс ДХ5»".into()],
            en_lines: vec!["AkTMBHbIe 6epywM CENS \"ProFlex DX5\"".into()],
            ru_words: vec![
                OcrWordBox { text: "Активные".into(), x: 10.0, y: 12.0, width: 70.0, height: 18.0 },
                OcrWordBox { text: "беруши".into(), x: 85.0, y: 12.0, width: 55.0, height: 18.0 },
                OcrWordBox { text: "СЕНС".into(), x: 145.0, y: 12.0, width: 42.0, height: 18.0 },
                OcrWordBox { text: "«РгоФлекс".into(), x: 192.0, y: 12.0, width: 65.0, height: 18.0 },
                OcrWordBox { text: "ДХ5»".into(), x: 262.0, y: 12.0, width: 35.0, height: 18.0 },
            ],
            en_words: vec![
                OcrWordBox { text: "AkTMBHbIe".into(), x: 10.0, y: 12.0, width: 70.0, height: 18.0 },
                OcrWordBox { text: "6epywM".into(), x: 85.0, y: 12.0, width: 55.0, height: 18.0 },
                OcrWordBox { text: "CENS".into(), x: 145.0, y: 12.0, width: 42.0, height: 18.0 },
                OcrWordBox { text: "\"ProFlex".into(), x: 192.0, y: 12.0, width: 65.0, height: 18.0 },
                OcrWordBox { text: "DX5\"".into(), x: 262.0, y: 12.0, width: 35.0, height: 18.0 },
            ],
        };
        let (cens, cens_score) =
            match_bilingual_ocr_to_item(&cat, &cens_input, true).expect("should match mixed CENS");
        assert_eq!(cens.id, "cens_proflex");
        assert!(cens_score >= 0.90, "score={}", cens_score);

        // 3. Pure RU item where EN OCR produces garbage
        let wallet_input = BilingualOcrInput {
            ru_lines: vec!["Простой бумажник".into()],
            en_lines: vec!["npocTou 6yMa>KHMK".into()],
            ru_words: vec![
                OcrWordBox { text: "Простой".into(), x: 10.0, y: 10.0, width: 60.0, height: 18.0 },
                OcrWordBox { text: "бумажник".into(), x: 75.0, y: 10.0, width: 70.0, height: 18.0 },
            ],
            en_words: vec![
                OcrWordBox { text: "npocTou".into(), x: 10.0, y: 10.0, width: 60.0, height: 18.0 },
                OcrWordBox { text: "6yMa>KHMK".into(), x: 75.0, y: 10.0, width: 70.0, height: 18.0 },
            ],
        };
        let (wallet, wallet_score) =
            match_bilingual_ocr_to_item(&cat, &wallet_input, true).expect("should match Wallet");
        assert_eq!(wallet.id, "wallet_id");
        assert!(wallet_score >= 0.90, "score={}", wallet_score);
    }

    #[test]
    fn en_ocr_pass_is_skipped_only_for_confident_pure_cyrillic_matches() {
        let cat = parse_json_tarkov_dev_market(
            SAMPLE_ITEMS,
            SAMPLE_ITEMS_RU,
            SAMPLE_TRADERS,
            SAMPLE_TRADERS_RU,
        )
        .unwrap();

        // 1. Pure Cyrillic exact match with high confidence -> run only the RU pass.
        let wallet_lines = BilingualOcrInput {
            ru_lines: vec!["Простой бумажник".into()],
            ..Default::default()
        };
        assert!(should_skip_en_ocr_pass(&cat, &wallet_lines, true, &[]));
        let wallet_words = BilingualOcrInput {
            ru_lines: vec!["Простой бумажник".into()],
            ru_words: vec![
                OcrWordBox { text: "Простой".into(), x: 10.0, y: 10.0, width: 60.0, height: 18.0 },
                OcrWordBox { text: "бумажник".into(), x: 75.0, y: 10.0, width: 70.0, height: 18.0 },
            ],
            ..Default::default()
        };
        assert!(should_skip_en_ocr_pass(&cat, &wallet_words, true, &[]));

        // 2. Empty or uncertain RU pass -> keep the second pass.
        assert!(!should_skip_en_ocr_pass(&cat, &BilingualOcrInput::default(), true, &[]));
        let mut narrow = cat.clone();
        narrow.items.truncate(1);
        narrow.items[0].name = "абвгдежзик".into();
        narrow.items[0].short_name.clear();
        narrow.items[0].en_slug.clear();
        let uncertain = BilingualOcrInput {
            ru_lines: vec!["абвгююжзик".into()],
            ..Default::default()
        };
        let (_, confidence) = match_price_check(&narrow, &uncertain, true, &[]).unwrap();
        assert_eq!(confidence.score, 0.8);
        assert!(!should_skip_en_ocr_pass(&narrow, &uncertain, true, &[]));

        // 3. Mixed RU + Latin stays bilingual even when the RU line alone scores 1.0.
        let mixed = BilingualOcrInput {
            ru_lines: vec!["Активные беруши CENS \"ProFlex DX5\"".into()],
            ..Default::default()
        };
        let (_, mixed_confidence) = match_price_check(&cat, &mixed, true, &[]).unwrap();
        assert_eq!(mixed_confidence.score, 1.0);
        assert!(!should_skip_en_ocr_pass(&cat, &mixed, true, &[]));
        let latin_word_only = BilingualOcrInput {
            ru_words: vec![OcrWordBox { text: "ProFlex".into(), x: 1.0, y: 1.0, width: 10.0, height: 10.0 }],
            ..Default::default()
        };
        assert!(!should_skip_en_ocr_pass(&cat, &latin_word_only, true, &[]));

        // 4. Exact RU override match is confident enough to skip the EN pass.
        let rules: Vec<OcrOverride> = serde_json::from_str(r#"[
            {"kind":"item","alias":"Бyмaжник","targetId":"5c0530ee86f774697952d952"}
        ]"#).unwrap();
        let overridden = BilingualOcrInput {
            ru_lines: vec!["БУМАЖНИК".into()],
            ..Default::default()
        };
        assert!(should_skip_en_ocr_pass(&cat, &overridden, true, &rules));

        // 5. Cyrillic homoglyphs on Latin items, truncated Latin suffix, short_name without
        // tooltip, and tight 1-char ammo/key pairs must preserve the EN pass.
        let base_item = cat.items[0].clone();
        let make_item = |id: &str, name: &str, short: &str, slug: &str| {
            let mut item = base_item.clone();
            item.id = id.into();
            item.name = name.into();
            item.short_name = short.into();
            item.en_slug = slug.into();
            item
        };
        let extra = MarketCatalog {
            schema_version: MARKET_SCHEMA_VERSION,
            updated_at: "2026-01-01".into(),
            source: "test".into(),
            items: vec![
                make_item("m4", "Карабин Colt M4A1", "M4A1", "colt m4a1"),
                make_item("m855a1", "Патрон 5.56x45 мм M855A1", "M855A1", "556x45mm m855a1"),
                make_item("br4", "Бронеплита Гранит Br4", "Гранит Br4", "granit br4"),
                make_item("bp", "Патрон 5.45x39 мм БП гс", "БП", "545x39mm bp gs"),
                make_item("bs", "Патрон 5.45x39 мм БС гс", "БС", "545x39mm bs gs"),
            ],
        };
        // Homoglyph "М4А1" matches short_name or "Карабин Colt M4A1" -> must keep EN pass.
        let m4_homoglyph = BilingualOcrInput { ru_lines: vec!["М4А1".into()], ..Default::default() };
        assert!(!should_skip_en_ocr_pass(&extra, &m4_homoglyph, false, &[]));
        let m855a1_homoglyph = BilingualOcrInput {
            ru_lines: vec!["Патрон 5.56x45 мм М855А1".into()],
            ..Default::default()
        };
        assert!(!should_skip_en_ocr_pass(&extra, &m855a1_homoglyph, true, &[]));
        // Lost Latin suffix "Br4" matches substring cleanly -> must keep EN pass.
        let br4_truncated = BilingualOcrInput {
            ru_lines: vec!["Бронеплита Гранит".into()],
            ..Default::default()
        };
        assert!(!should_skip_en_ocr_pass(&extra, &br4_truncated, true, &[]));
        // Near-identical pure-Cyrillic pair with 1 OCR typo (~0.9565 vs ~0.9130, margin < 0.05) -> keep EN pass.
        let bp_typo = BilingualOcrInput {
            ru_lines: vec!["Патрон 5.45x39 мм БП дс".into()],
            ..Default::default()
        };
        assert!(!should_skip_en_ocr_pass(&extra, &bp_typo, true, &[]));
        // Pure Cyrillic without tooltip on short_name -> must keep EN pass.
        let short_no_tooltip = BilingualOcrInput {
            ru_lines: vec!["Бумажник".into()],
            ..Default::default()
        };
        assert!(!should_skip_en_ocr_pass(&cat, &short_no_tooltip, false, &[]));
    }

    #[test]
    fn applies_live_ammo_price_history_and_keeps_stale_ammo_banned() {
        let mut bt = MarketItem {
            id: "56dff061d2720bb5668b4567".into(),
            name: "5.45x39мм БТ гс".into(),
            short_name: "БТ".into(),
            en_slug: "545x39mm bt gs".into(),
            width: 1,
            height: 1,
            flea_price: None,
            avg24h_price: None,
            last_low_price: None,
            last_offer_count: None,
            last_scan: None,
            min_flea_level: None,
            no_flea: true,
            best_trader_name: Some("Механик".into()),
            best_trader_price: Some(243),
            buy_from_trader: None,
            price_per_slot: 243,
            category: "ammo".into(),
            ammo: None,
            base_price: 540,
            stack_max_size: 60,
            is_quest_item: false,
        };

        let now_ms: i64 = 1_796_820_000_000;
        let stale_hist = r#"{
          "data": [
            {"priceMin": 1550, "price": 4895, "offerCount": 54, "timestamp": 1763078400000}
          ]
        }"#;
        assert!(!apply_ammo_price_history(&mut bt, stale_hist, now_ms, Some(25)));
        assert!(bt.no_flea);
        assert_eq!(bt.flea_price, None);

        let live_hist = format!(
            r#"{{
              "data": [
                {{"priceMin": 800, "price": 1000, "offerCount": 20, "timestamp": {t_old}}},
                {{"priceMin": 900, "price": 1200, "offerCount": 43, "timestamp": {t_24_1}}},
                {{"priceMin": 1000, "price": 1400, "offerCount": 60, "timestamp": {t_24_2}}}
              ]
            }}"#,
            t_old = now_ms - 40 * 3_600_000,
            t_24_1 = now_ms - 6 * 3_600_000,
            t_24_2 = now_ms - 1 * 3_600_000,
        );
        assert!(apply_ammo_price_history(&mut bt, &live_hist, now_ms, Some(25)));
        assert!(!bt.no_flea);
        assert_eq!(bt.avg24h_price, Some(1300));
        assert_eq!(bt.flea_price, Some(1300));
        assert_eq!(bt.last_low_price, Some(1000));
        assert_eq!(bt.last_offer_count, Some(60));
        assert_eq!(bt.min_flea_level, Some(25));
        assert_eq!(bt.price_per_slot, 1300);
        assert!(bt.last_scan.is_some());
    }

    #[test]
    fn parses_buy_from_trader_and_caliber_labels() {
        assert_eq!(caliber_display_label("Caliber784x49"), ".308 ME");
        assert_eq!(caliber_display_label("Caliber20x1mm"), "20×1мм");

        let raw_items = r#"{
          "data": {
            "items": {
              "ammo_multi_buy": {
                "id": "ammo_multi_buy",
                "name": "Star slug",
                "shortName": "Звезда",
                "normalizedName": "star-slug",
                "width": 1,
                "height": 1,
                "basePrice": 12000,
                "stackMaxSize": 1,
                "types": ["ammo", "noFlea"],
                "buyFromTrader": [
                  {"trader": "fleaMarket", "price": 100, "priceRUB": 100, "currency": "RUB", "minTraderLevel": 1},
                  {"trader": "t2", "price": 4932, "priceRUB": 4932, "currency": "RUB", "minTraderLevel": 3, "taskUnlock": {"id": "q1"}},
                  {"trader": "t1", "price": 40, "priceRUB": 5645, "currency": "USD", "minTraderLevel": 4}
                ],
                "sellToTrader": [
                  {"trader": "t1", "priceRUB": 200}
                ],
                "properties": {
                  "propertiesType": "ItemPropertiesAmmo",
                  "caliber": "Caliber784x49",
                  "penetrationPower": 35,
                  "damage": 120,
                  "armorDamage": 40,
                  "ammoType": "bullet",
                  "tracer": false,
                  "projectileCount": 1
                }
              }
            }
          }
        }"#;
        let raw_ru = r#"{"data": {"ammo_multi_buy Name": ".308 ME Тест", "ammo_multi_buy ShortName": "ME"}}"#;
        let cat = parse_json_tarkov_dev_market(raw_items, raw_ru, SAMPLE_TRADERS, SAMPLE_TRADERS_RU).unwrap();
        let it = &cat.items[0];
        assert_eq!(it.ammo.as_ref().unwrap().caliber_label, ".308 ME");
        assert_eq!(it.base_price, 12000);
        assert_eq!(it.stack_max_size, 1);
        assert!(!it.is_quest_item);
        let buy = it.buy_from_trader.as_ref().expect("buy offer present");
        assert_eq!(buy.trader_name, "Прапор");
        assert_eq!(buy.min_trader_level, 3);
        assert_eq!(buy.price_rub, 4932);
        assert!(buy.task_unlock);
    }
}

