use pilot_core::weapons::{fetch_pve_weapon_catalog, WeaponCatalog};
use std::collections::HashSet;
use std::path::PathBuf;

const SEED_WEAPON_IDS: &[&str] = &[
    "5ac4cd105acfc40016339859", // АК-74М
    "5644bd2b4bdc2d3b4c8b4572", // АК-74Н
    "59e6687d86f77411d949b251", // ВПО-209 .366 ТКМ
    "5447a9cd4bdc2dbd208b4567", // M4A1
    "5bb2475ed4351e00853264e3", // HK 416A5
    "6184055050224f204c1da540", // FN SCAR-L
    "606587252535c57a13424cfd", // CMMG Mk47 Mutant
    "628a60ae6b1d481ff772e9c8", // Rifle Dynamics RD-704
    "5df8ce05b11454561e39243b", // KAC SR-25
    "5a367e5dc4a282000e49738f", // Remington R11 RSASS
    "5ba26383d4351e00334c93d9", // HK MP7A2
    "5fc3e272f8b6a877a729eac5", // KRISS Vector .45
    "606dae0ab0e443224b421bb7", // МР-155
    "588892092459774ac91d4b11", // Лобаев DVL-10
    "5a7ae0c351dfba0017554310", // Glock 17
];

fn build_compact_seed(full: &WeaponCatalog) -> WeaponCatalog {
    let want: HashSet<&str> = SEED_WEAPON_IDS.iter().copied().collect();
    let mut weapons: Vec<_> = full
        .weapons
        .iter()
        .filter(|w| want.contains(w.id.as_str()))
        .cloned()
        .collect();
    if weapons.len() < 10 {
        weapons = full.weapons.iter().take(15).cloned().collect();
    }

    let weapon_ids: HashSet<String> = weapons.iter().map(|w| w.id.clone()).collect();
    let presets: Vec<_> = full
        .presets
        .iter()
        .filter(|p| weapon_ids.contains(&p.base_weapon_id))
        .cloned()
        .collect();

    let mods_map: std::collections::HashMap<String, &_> =
        full.mods.iter().map(|m| (m.id.clone(), m)).collect();

    // BFS transitive allowed mods from the selected weapons and presets
    let mut needed_mods: HashSet<String> = HashSet::new();
    let mut queue: Vec<String> = Vec::new();
    for w in &weapons {
        for sl in &w.slots {
            for id in &sl.allowed_item_ids {
                if needed_mods.insert(id.clone()) {
                    queue.push(id.clone());
                }
            }
        }
    }
    for p in &presets {
        for id in &p.item_ids {
            if needed_mods.insert(id.clone()) {
                queue.push(id.clone());
            }
        }
    }
    while let Some(mid) = queue.pop() {
        if let Some(m) = mods_map.get(&mid) {
            for sl in &m.slots {
                for aid in &sl.allowed_item_ids {
                    if needed_mods.insert(aid.clone()) {
                        queue.push(aid.clone());
                    }
                }
            }
        }
    }

    let mut mods: Vec<_> = full
        .mods
        .iter()
        .filter(|m| needed_mods.contains(&m.id))
        .cloned()
        .collect();
    mods.sort_by(|a, b| a.short_name.cmp(&b.short_name));

    let needed_cals: HashSet<&str> = weapons.iter().map(|w| w.caliber.as_str()).collect();
    let ammos: Vec<_> = full
        .ammos
        .iter()
        .filter(|a| needed_cals.contains(a.caliber.as_str()))
        .cloned()
        .collect();

    WeaponCatalog {
        barters: Vec::new(), item_details: Default::default(), // compact offline builder seed
        schema_version: full.schema_version,
        updated_at: full.updated_at.clone(),
        source: format!("seed:{}", full.source),
        weapons,
        mods,
        ammos,
        presets,
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut out_path: Option<PathBuf> = None;
    let mut seed_out: Option<PathBuf> = None;
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--out" if i + 1 < args.len() => {
                out_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--seed-out" if i + 1 < args.len() => {
                seed_out = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            _ => i += 1,
        }
    }

    let catalog = fetch_pve_weapon_catalog()
        .await
        .expect("Failed to fetch PvE weapon catalog from json.tarkov.dev");
    println!(
        "Fetched full weapon catalog: {} weapons, {} mods, {} presets, {} ammos",
        catalog.weapons.len(),
        catalog.mods.len(),
        catalog.presets.len(),
        catalog.ammos.len()
    );

    if let Some(p) = out_path {
        let json = serde_json::to_string(&catalog).unwrap();
        if let Some(parent) = p.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(&p, &json).unwrap();
        println!("Wrote full weapons catalog ({:.2} MB) to {}", json.len() as f64 / 1_048_576.0, p.display());
    }

    if let Some(sp) = seed_out {
        let seed = build_compact_seed(&catalog);
        let json = serde_json::to_string(&seed).unwrap();
        if let Some(parent) = sp.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        std::fs::write(&sp, &json).unwrap();
        println!(
            "Wrote compact seed ({} weapons, {} mods, {} presets, {:.2} KB) to {}",
            seed.weapons.len(),
            seed.mods.len(),
            seed.presets.len(),
            json.len() as f64 / 1024.0,
            sp.display()
        );
    }
}
