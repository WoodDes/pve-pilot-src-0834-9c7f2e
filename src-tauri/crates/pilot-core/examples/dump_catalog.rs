use pilot_core::tarkov_api::fetch_tarkov_dev_catalog;
use std::collections::HashSet;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let out_path = std::env::args().nth(1);
    let catalog = fetch_tarkov_dev_catalog()
        .await
        .expect("Failed to fetch json.tarkov.dev PvE/RU catalog");

    let extracts_total: usize = catalog.maps.iter().map(|m| m.extracts.len()).sum();
    let locks_total: usize = catalog.maps.iter().map(|m| m.locks.len()).sum();
    let spawns_total: usize = catalog.maps.iter().map(|m| m.spawns.len()).sum();
    let objs_total: usize = catalog.tasks.iter().map(|t| t.objectives.len()).sum();
    let objs_with_coords: usize = catalog
        .tasks
        .iter()
        .flat_map(|t| t.objectives.iter())
        .filter(|o| o.zones.iter().any(|z| z.position.is_some()))
        .count();
    let traders: HashSet<&str> = catalog.tasks.iter().map(|t| t.trader.name.as_str()).collect();

    println!(
        "Каталог загружен ({}): карт={}, квестов={}, подзадач={} (с координатами={}), выходов={}, замков={}, спавнов={}, торговцев={}",
        catalog.source,
        catalog.maps.len(),
        catalog.tasks.len(),
        objs_total,
        objs_with_coords,
        extracts_total,
        locks_total,
        spawns_total,
        traders.len()
    );

    for m in &catalog.maps {
        println!(
            "  - {} ({}): выходов={}, замков={}, боссов={}",
            m.name,
            m.normalized_name,
            m.extracts.len(),
            m.locks.len(),
            m.bosses.len()
        );
    }

    if let Some(path) = out_path {
        let json = serde_json::to_string(&catalog).expect("Failed to serialize catalog JSON");
        std::fs::write(&path, json.as_bytes()).expect("Failed to write output file");
        println!("Сохранено в {} ({} байт)", path, json.len());
    }
}
