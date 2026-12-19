//! Optional PvE feeds. Inputs are consumed once per upgrade or selected craft.
//! The API uses station IDs and item IDs, with separate translation dictionaries.
use super::{de_null_default, item_ref, ItemProject, ItemRequirement};
use crate::refresh::Dictionary;
use serde::Deserialize;
use std::collections::BTreeMap;

pub(crate) type Stations = BTreeMap<String, Station>;

#[derive(Deserialize)]
pub(crate) struct Station {
    name: String,
    #[serde(default, deserialize_with = "de_null_default")]
    levels: Vec<Level>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Level {
    level: u32,
    #[serde(default, deserialize_with = "de_null_default")]
    item_requirements: Vec<Input>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Craft {
    #[serde(default)]
    id: Option<String>,
    station: String,
    #[serde(default)]
    duration: Option<u32>,
    #[serde(default)]
    level: Option<u32>,
    #[serde(default)]
    product_item: Option<Output>,
    #[serde(default, deserialize_with = "de_null_default")]
    reward_items: Vec<Output>,
    #[serde(default, deserialize_with = "de_null_default")]
    required_items: Vec<Input>,
}

#[derive(Deserialize)]
struct Output {
    item: String,
    #[serde(default)] count: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    item: String,
    count: u32,
    #[serde(default)]
    attributes: serde_json::Value,
    #[serde(default)]
    found_in_raid: Option<bool>,
}

fn requirements(inputs: &[Input], items: &Dictionary) -> Vec<ItemRequirement> {
    inputs.iter()
        .filter(|r| !r.item.trim().is_empty() && r.count > 0 && r.attributes["tool"] != true)
        .map(|r| ItemRequirement {
            item: item_ref(items, &r.item),
            count: r.count,
            found_in_raid: r.found_in_raid.unwrap_or_else(|| r.attributes["foundInRaid"] == true),
        })
        .collect()
}

pub(crate) fn parse(
    stations: Stations,
    names: Dictionary,
    crafts: Vec<Craft>,
    items: &Dictionary,
) -> (Vec<ItemProject>, Vec<ItemProject>) {
    let mut upgrades = Vec::new();
    let mut recipes = Vec::new();
    for (id, station) in &stations {
        let Some(name) = names.get(&station.name).filter(|s| !s.trim().is_empty()) else { continue };
        for level in &station.levels {
            let requirements = requirements(&level.item_requirements, items);
            if requirements.is_empty() { continue; }
            upgrades.push(ItemProject {
                id: format!("{id}:{}", level.level),
                name: format!("{name} · ур. {}", level.level),
                requirements,
                station_id: Some(id.clone()), station: Some(name.clone()), station_level: Some(level.level), ..Default::default()
            });
        }
    }
    for craft in crafts {
        let Some(product) = craft.reward_items.first().or(craft.product_item.as_ref()) else { continue };
        let requirements = requirements(&craft.required_items, items);
        if product.item.trim().is_empty() { continue; }
        let output = item_ref(items, &product.item);
        let station = stations.get(&craft.station).and_then(|s| names.get(&s.name));
        let label = match (station, craft.level) {
            (Some(name), Some(level)) => format!("{name} · ур. {level}"),
            (Some(name), None) => name.clone(),
            _ => "Крафт".into(),
        };
        recipes.push(ItemProject {
            id: craft.id.unwrap_or_else(|| format!("{}:{}:{}", craft.station, craft.level.unwrap_or(0), output.id)),
            name: format!("{label} — {}", output.name),
            requirements,
            output_item_id: Some(product.item.clone()), station_id: Some(craft.station.clone()),
            station: station.cloned().or(Some(craft.station)), station_level: craft.level,
            duration_secs: craft.duration, output_count: product.count,
        });
    }
    (upgrades, recipes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_tool_only_bitcoin_and_namesakes_by_id() {
        let crafts = serde_json::from_str(r#"[{"id":"5d5c205bd582a50d042a3c0e","station":"farm","productItem":{"item":"59faff1d86f7746c51718c9c","count":1},"requiredItems":[{"item":"gpu","count":1,"attributes":{"tool":true}}]},{"id":"other","station":"mod","productItem":{"item":"other-id"}}]"#).unwrap();
        let items = Dictionary::from([("59faff1d86f7746c51718c9c".into(),"Same".into()), ("other-id".into(),"Same".into())]);
        let (_, rows) = parse(Stations::new(), Dictionary::new(), crafts, &items);
        assert_eq!(rows.len(),2); assert!(rows[0].requirements.is_empty());
        assert_eq!(rows[0].output_item_id.as_deref(), Some("59faff1d86f7746c51718c9c"));
        assert_eq!(rows[1].output_item_id.as_deref(),Some("other-id"));
    }
    #[test]
    fn projects_preserve_live_product_count_station_level_and_seconds() {
        let crafts = serde_json::from_str(r#"[{"id":"c","station":"module","level":2,"duration":11000,"productItem":{"item":"out","count":3},"requiredItems":[{"item":"input","count":2}]}]"#).unwrap();
        let stations = serde_json::from_str(r#"{"module":{"name":"station-name","levels":[]}}"#).unwrap();
        let (_, rows) = parse(stations, Dictionary::from([("station-name".into(),"Верстак".into())]), crafts, &Dictionary::new());
        let row = serde_json::to_value(&rows[0]).unwrap();
        assert_eq!(row["outputItemId"], "out"); assert_eq!(row["stationId"], "module");
        assert_eq!(row["durationSecs"],11000); assert_eq!(row["outputCount"],3);
        assert_eq!(row["station"],"Верстак"); assert_eq!(row["stationLevel"],2);
        let old: ItemProject = serde_json::from_str(r#"{"id":"c","name":"Крафт","requirements":[]}"#).unwrap();
        assert!(old.duration_secs.is_none() && old.station_level.is_none());
    }
}
