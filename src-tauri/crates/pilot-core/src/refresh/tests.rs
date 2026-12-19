use super::*;
use crate::storage::AppStorage;
use std::sync::Mutex;

#[derive(Default)]
struct Fixture {
    requests: Mutex<Vec<(&'static str, u64)>>,
    replace: Option<(&'static str, Option<&'static str>)>,
}

impl Source for Fixture {
    async fn get(&self, path: &'static str, seconds: u64) -> Result<Vec<u8>, ApiError> {
        self.requests.lock().unwrap().push((path, seconds));
        tokio::task::yield_now().await;
        if let Some((key, response)) = self.replace {
            if key == path {
                return response.map(|s| s.as_bytes().to_vec())
                    .ok_or_else(|| ApiError::ServerUnavailable("offline".into()));
            }
        }
        let data = match path {
            "traders" => r#"{"t":{"id":"t","name":"tr"}}"#,
            "traders_ru" => r#"{"tr":"Торговец"}"#,
            "items_ru" => r#"{"i":"Предмет"}"#,
            "items" => r#"{"items":{"i":{"id":"i","name":"i"},"g":{"id":"g","name":"g","shortName":"g","normalizedName":"gun","types":["gun"]}}}"#,
            "barters" => "[]",
            "maps" => r#"{"maps":{"m":{"id":"m","name":"m","normalizedName":"customs"}}}"#,
            "maps_ru" => r#"{"m":"Таможня"}"#,
            "maps_en" => r#"{"m":"Customs"}"#,
            "tasks" => r#"{"tasks":{"q":{"id":"q","name":"q","trader":"t"}}}"#,
            "tasks_ru" => r#"{"q":"Задание"}"#,
            "hideout" => r#"{"s":{"name":"station","levels":[{"level":2,"itemRequirements":[{"item":"i","count":3,"attributes":{"foundInRaid":true}}]}]}}"#,
            "hideout_ru" => r#"{"station":"Верстак"}"#,
            "crafts" => r#"[{"id":"recipe","station":"s","level":2,"productItem":{"item":"i","count":1},"requiredItems":[{"item":"bolt","count":4},{"item":"tool","count":1,"attributes":{"tool":true}}]}]"#,
            _ => panic!("unexpected request: {path}"),
        };
        Ok(format!(r#"{{"data":{data}}}"#).into_bytes())
    }
}

#[tokio::test]
async fn shared_urls_are_requested_once_per_cycle_even_on_failure() {
    for replace in [None, Some(("traders", None)), Some(("items", None))] {
        let source = Fixture { replace, ..Default::default() };
        for round in 1..=2 {
            let cycle = Cycle::new(&source, 45);
            let (market, weapons, catalog) = tokio::join!(cycle.market(), cycle.weapons(), cycle.catalog());
            assert_eq!(catalog.is_ok(), replace != Some(("traders", None)));
            assert_eq!(market.is_ok(), replace.is_none());
            assert_eq!(weapons.is_ok(), replace.is_none());
            assert_eq!(cycle.common().await.is_ok(), replace != Some(("traders", None)));
            assert_eq!(cycle.items().await.is_ok(), replace != Some(("items", None)));
            let requests = source.requests.lock().unwrap();
            assert_eq!(requests.len(), 13 * round);
            for path in ["hideout", "hideout_ru", "crafts"] {
                assert_eq!(requests.iter().filter(|(p, _)| *p == path).count(), round);
            }
            for path in ["items", "items_ru", "traders", "traders_ru"] {
                assert_eq!(requests.iter().filter(|(p, _)| *p == path).count(), round);
            }
            assert!(requests.contains(&("barters", 40)));
            assert!(requests.contains(&("maps", 35)));
            assert!(requests.contains(&("items", 45)));
        }
    }
}

#[tokio::test]
async fn item_ids_and_hideout_inputs_survive_offline_and_partial_updates() {
    let dir = tempfile::tempdir().unwrap();
    let store = AppStorage::new(dir.path()).unwrap();
    let tasks = r#"{"data":{"tasks":{"q":{"id":"q","name":"q","trader":"t","objectives":[
        {"id":"one","type":"giveItem","items":["i"],"foundInRaid":true,"count":2},
        {"id":"two","type":"findItem","item":"bolt","count":1},
        {"id":"three","type":"giveItem","items":null,"description":"i"},
        {"id":"four","type":"giveItem","items":["i","bolt"]}
    ]}}}}"#;
    let source = Fixture { replace: Some(("tasks", Some(tasks))), ..Default::default() };
    let catalog = Cycle::new(&source, 35).catalog().await.unwrap();
    store.save_catalog_update(catalog).unwrap();
    let cached = store.load_cached_catalog().unwrap();
    let json = serde_json::to_value(&cached).unwrap();
    let objectives = &json["tasks"][0]["objectives"];
    assert_eq!(objectives[0]["items"][0], serde_json::json!({"id":"i","name":"Предмет"}));
    assert_eq!(objectives[1]["items"][0]["id"], "bolt");
    assert!(objectives[2]["items"].as_array().unwrap().is_empty());
    assert_eq!(objectives[3]["items"].as_array().unwrap().len(), 2);
    let project = &json["hideout"][0];
    assert!(project["name"].as_str().unwrap().contains("Верстак"));
    assert_eq!(project["requirements"][0]["item"]["id"], "i");
    assert_eq!(project["requirements"][0]["count"], 3);
    assert_eq!(project["requirements"][0]["foundInRaid"], true);
    let recipe = &json["crafts"][0];
    assert!(recipe["name"].as_str().unwrap().contains("Предмет"));
    assert_eq!(recipe["requirements"].as_array().unwrap().len(), 1);
    assert_eq!(recipe["requirements"][0]["item"]["id"], "bolt");
    for replace in [("hideout", None), ("crafts", Some("not-json")), ("hideout_ru", None),
                    ("hideout", Some(r#"{"data":{}}"#)), ("crafts", Some(r#"{"data":[]}"#))] {
        let fixture = Fixture { replace: Some(replace), ..Default::default() };
        let updated = Cycle::new(&fixture, 35).catalog().await.unwrap();
        let published = store.save_catalog_update(updated).unwrap();
        assert_eq!(published.hideout.len(), 1);
        assert_eq!(published.crafts.len(), 1);
        let stored = store.load_cached_catalog().unwrap();
        assert_eq!(stored.hideout.len(), 1);
        assert_eq!(stored.crafts.len(), 1);
    }
    let legacy: TarkovCatalog = serde_json::from_str(r#"{
        "source":"old","updatedAt":"","maps":[],"tasks":[{
            "id":"q","name":"Задание","trader":{"name":"Торговец"},
            "objectives":[{"id":"one","type":"findItem","description":"i"}]
        }]}"#).unwrap();
    assert!(legacy.tasks[0].objectives[0].items.is_empty());
    assert!(legacy.hideout.is_empty());
    assert!(legacy.crafts.is_empty());
}

#[derive(Clone, Copy)]
enum CacheKind {
    Catalog,
    Market,
    Weapons,
}

async fn refresh_cache(
    store: &AppStorage,
    kind: CacheKind,
    source: Fixture,
) -> Result<(), ApiError> {
    let cycle = Cycle::new(&source, 45);
    match kind {
        CacheKind::Catalog => store.save_cached_catalog(&cycle.catalog().await?)?,
        CacheKind::Market => store.save_market_cache(&cycle.market().await?.0)?,
        CacheKind::Weapons => store.save_cached_weapons(&cycle.weapons().await?)?,
    }
    Ok(())
}

#[tokio::test]
async fn cache_failures_keep_previous_files_and_next_cycle_recovers() {
    let dir = tempfile::tempdir().unwrap();
    let store = AppStorage::new(dir.path()).unwrap();
    let files = ["catalog_cache.json", "market_cache.json", "weapon_catalog.json"];
    for kind in [CacheKind::Catalog, CacheKind::Market, CacheKind::Weapons] {
        refresh_cache(&store, kind, Fixture::default()).await.unwrap();
    }
    let read = |index: usize| std::fs::read(store.cache_dir().join(files[index])).unwrap();
    let previous: Vec<Vec<u8>> = (0..files.len()).map(read).collect();
    let assert_previous = |label: &str| {
        for (index, file) in files.iter().enumerate() {
            assert_eq!(read(index), previous[index], "{label}: {file}");
        }
    };

    for (key, body) in [
        ("tasks", None),
        ("tasks", Some("{")),
        ("tasks", Some(r#"{"data":{}}"#)),
        ("items_ru", Some(r#"{"data":{}}"#)),
        ("maps_ru", Some(r#"{"data":{}}"#)),
    ] {
        let source = Fixture { replace: Some((key, body)), ..Default::default() };
        assert!(
            refresh_cache(&store, CacheKind::Catalog, source).await.is_err(),
            "{key}: {body:?}"
        );
        assert_previous(&format!("catalog failure {key}: {body:?}"));
    }
    for (key, body) in [
        ("items", None),
        ("items", Some("{")),
        ("items", Some(r#"{"data":{}}"#)),
        ("items_ru", Some(r#"{"data":{}}"#)),
    ] {
        let source = Fixture { replace: Some((key, body)), ..Default::default() };
        assert!(
            refresh_cache(&store, CacheKind::Market, source).await.is_err(),
            "{key}: {body:?}"
        );
        assert_previous(&format!("market failure {key}: {body:?}"));
    }
    for (key, body) in [
        ("barters", None),
        ("barters", Some("{")),
        ("barters", Some(r#"{"data":null}"#)),
        ("items", Some(r#"{"data":{}}"#)),
    ] {
        let source = Fixture { replace: Some((key, body)), ..Default::default() };
        assert!(
            refresh_cache(&store, CacheKind::Weapons, source).await.is_err(),
            "{key}: {body:?}"
        );
        assert_previous(&format!("weapons failure {key}: {body:?}"));
    }

    for body in [None, Some("not-json")] {
        let source = Fixture { replace: Some(("maps_en", body)), ..Default::default() };
        refresh_cache(&store, CacheKind::Catalog, source).await.unwrap();
    }

    let source = Fixture {
        replace: Some(("tasks_ru", Some(r#"{"data":{"q":"Новое"}}"#))),
        ..Default::default()
    };
    refresh_cache(&store, CacheKind::Catalog, source).await.unwrap();
    assert_eq!(store.load_cached_catalog().unwrap().tasks[0].name, "Новое");

    let source = Fixture {
        replace: Some((
            "items",
            Some(r#"{"data":{"items":{"i":{"id":"i","name":"Новое"}}}}"#),
        )),
        ..Default::default()
    };
    refresh_cache(&store, CacheKind::Market, source).await.unwrap();
    assert_eq!(store.load_market_cache().unwrap().items[0].name, "Новое");

    let source = Fixture {
        replace: Some((
            "items",
            Some(r#"{"data":{"items":{"g":{"id":"g","name":"newgun","shortName":"newgun","normalizedName":"gun","types":["gun"]}}}}"#),
        )),
        ..Default::default()
    };
    refresh_cache(&store, CacheKind::Weapons, source).await.unwrap();
    assert_eq!(store.load_cached_weapons().unwrap().weapons[0].name, "newgun");
}

#[tokio::test]
async fn broken_stash_disk_does_not_abort_catalog_or_fetch_an_extra_url(){
    let dir=tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("stashes-v1"),b"synthetic blocker").unwrap();
    let source=Fixture{replace:Some(("maps",Some(r#"{"data":{"maps":{"56f40101d2720b2a4d8b45d6":{"id":"56f40101d2720b2a4d8b45d6","name":"m","normalizedName":"customs","lootContainers":[]}}}}"#))),..Default::default()};
    let cat=Cycle::new(&source,35).catalog_at(Some(dir.path())).await.unwrap();assert_eq!(cat.maps.len(),1);
    let requests=source.requests.lock().unwrap();assert_eq!(requests.iter().filter(|(p,_)|*p=="maps").count(),1);
    assert!(!requests.iter().any(|(p,_)|p.contains("stash")));
}
