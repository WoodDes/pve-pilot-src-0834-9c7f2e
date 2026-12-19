use pilot_core::market::{fetch_tarkov_dev_market, MarketCatalog};
use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::PathBuf;

const SHOWCASE_NON_AMMO_IDS: &[&str] = &[
    "5c0530ee86f774697952d952", // LEDX
    "5c052e6986f7746b207bc3c9", // Defibrillator
    "57347ca924597744596b4e71", // GPU
    "5d1b2f3f86f774252167a52c", // FP-100
    "5d1b376e86f774252519444e", // Moonshine
    "59faff1d86f7746c51718c9c", // Bitcoin
    "5d1b36a186f7742523398433", // Metal fuel tank
    "69413241b1ce1e5fbb09ed0a", // CENS ProFlex DX5
    "59e3639286f7741777737013", // Bronze lion
    "5c052fb986f7746b2101e909", // RFIDR
    "5d0377ce86f774186372f689", // Iridium
    "57347c5b245977448d35f6e1", // Bolts
    "58d3db5386f77426186285a0", // M67
    "5d02778e86f774203e7dedbe", // CMS
    "5783c43d2459774bbe137486", // Simple wallet
];

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut out_path: Option<PathBuf> = None;
    let mut seed_path: Option<PathBuf> = None;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--out" => {
                i += 1;
                if i < args.len() {
                    out_path = Some(PathBuf::from(&args[i]));
                }
            }
            "--seed" => {
                i += 1;
                if i < args.len() {
                    seed_path = Some(PathBuf::from(&args[i]));
                }
            }
            _ => {}
        }
        i += 1;
    }

    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let catalog = rt.block_on(fetch_tarkov_dev_market())?;

    let total_items = catalog.items.len();
    let ammo_items: Vec<_> = catalog.items.iter().filter(|it| it.ammo.is_some()).collect();
    let ammo_tradeable = ammo_items.iter().filter(|it| !it.no_flea).count();
    let ammo_banned = ammo_items.iter().filter(|it| it.no_flea).count();
    let cal545: Vec<_> = ammo_items
        .iter()
        .filter(|it| {
            it.ammo
                .as_ref()
                .map(|a| a.caliber_label == "5.45×39")
                .unwrap_or(false)
        })
        .collect();
    let cal545_tradeable = cal545.iter().filter(|it| !it.no_flea).count();
    let cal545_banned = cal545.iter().filter(|it| it.no_flea).count();

    println!(
        "Fetched PvE market: total_items={}, ammo_total={}, ammo_tradeable={}, ammo_banned={}, 5.45x39_tradeable={}, 5.45x39_banned={}",
        total_items,
        ammo_items.len(),
        ammo_tradeable,
        ammo_banned,
        cal545_tradeable,
        cal545_banned
    );

    if let Some(ref p) = out_path {
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(p, serde_json::to_string(&catalog)?)?;
        println!("Wrote live market JSON to {}", p.display());
    }

    if let Some(ref p) = seed_path {
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent)?;
        }
        let showcase_set: HashSet<&str> = SHOWCASE_NON_AMMO_IDS.iter().copied().collect();
        let seed_items = catalog
            .items
            .iter()
            .filter(|it| it.ammo.is_some() || showcase_set.contains(it.id.as_str()))
            .cloned()
            .collect();
        let seed_cat = MarketCatalog {
            schema_version: catalog.schema_version,
            updated_at: catalog.updated_at.clone(),
            source: "seed:json.tarkov.dev/pve+prices".into(),
            items: seed_items,
        };
        fs::write(p, serde_json::to_string(&seed_cat)?)?;
        println!(
            "Wrote compact seed ({} items) to {}",
            seed_cat.items.len(),
            p.display()
        );
    }

    Ok(())
}
