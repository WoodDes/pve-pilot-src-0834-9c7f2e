//! One synchronization owns the shared payloads. Only the connection pool survives it.
use crate::market::{self, AmmoPriceCandidate, MarketCatalog};
use crate::tarkov_api::{self, ApiError, TarkovCatalog};
use crate::weapons::{self, WeaponCatalog};
use serde::{de::DeserializeOwned, Deserialize};
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::sync::OnceCell;

#[derive(Deserialize)]
pub(crate) struct Envelope<T> {
    pub data: T,
}

pub(crate) type Dictionary = HashMap<String, String>;

#[derive(Deserialize)]
pub(crate) struct Trader {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
}

pub(crate) struct Common {
    pub items_ru: Dictionary,
    pub traders: HashMap<String, Trader>,
    pub traders_ru: Dictionary,
}

impl Common {
    pub fn parse(items_ru: &str, traders: &str, traders_ru: &str) -> Result<Self, ApiError> {
        Ok(Self {
            items_ru: serde_json::from_str::<Envelope<_>>(items_ru)?.data,
            traders: serde_json::from_str::<Envelope<_>>(traders)?.data,
            traders_ru: serde_json::from_str::<Envelope<_>>(traders_ru)?.data,
        })
    }
}

trait Source {
    async fn get(&self, path: &'static str, seconds: u64) -> Result<Vec<u8>, ApiError>;
}

impl Source for reqwest::Client {
    async fn get(&self, path: &'static str, seconds: u64) -> Result<Vec<u8>, ApiError> {
        let mut response = self.get(format!("https://json.tarkov.dev/pve/{path}"))
            .timeout(Duration::from_secs(seconds))
            .send().await?;
        if !response.status().is_success() {
            return Err(ApiError::ServerUnavailable(format!("HTTP {} ({path})", response.status())));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }
}

fn client() -> Result<&'static reqwest::Client, ApiError> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let client = reqwest::Client::builder().user_agent(crate::USER_AGENT).build()?;
    Ok(CLIENT.get_or_init(|| client))
}

pub(crate) fn svg_client() -> Result<&'static reqwest::Client, ApiError> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(crate::USER_AGENT)
        .build()?;
    Ok(CLIENT.get_or_init(|| client))
}

struct Cycle<'a, S> {
    source: &'a S,
    shared_timeout: u64,
    shared: OnceCell<Result<Common, Arc<ApiError>>>,
    raw_items: OnceCell<Result<Vec<u8>, Arc<ApiError>>>,
}

impl<'a, S: Source> Cycle<'a, S> {
    fn new(source: &'a S, shared_timeout: u64) -> Self {
        Self { source, shared_timeout, shared: OnceCell::new(), raw_items: OnceCell::new() }
    }

    async fn data<T: DeserializeOwned>(&self, path: &'static str, seconds: u64) -> Result<T, ApiError> {
        let bytes = self.source.get(path, seconds).await?;
        Ok(serde_json::from_slice::<Envelope<T>>(&bytes)?.data)
    }

    async fn common(&self) -> Result<&Common, ApiError> {
        self.shared.get_or_init(|| async { self.load_common().await.map_err(Arc::new) })
            .await.as_ref().map_err(|err| ApiError::Shared(Arc::clone(err)))
    }

    async fn load_common(&self) -> Result<Common, ApiError> {
        let (items_ru, traders, traders_ru) = tokio::join!(
            self.data("items_ru", self.shared_timeout),
            self.data("traders", self.shared_timeout),
            self.data("traders_ru", self.shared_timeout),
        );
        let common = Common { items_ru: items_ru?, traders: traders?, traders_ru: traders_ru? };
        if common.traders.is_empty() || common.traders.keys().all(|id| id.trim().is_empty()) {
            return Err(ApiError::ServerUnavailable("Пустой список торговцев".into()));
        }
        check_dictionary(&common.items_ru, "items_ru")?;
        check_dictionary(&common.traders_ru, "traders_ru")?;
        Ok(common)
    }

    // The two parsers use distinct projections of `items`. Both borrow the same bytes.
    async fn items(&self) -> Result<&[u8], ApiError> {
        self.raw_items.get_or_init(|| async {
            self.source.get("items", self.shared_timeout).await.map_err(Arc::new)
        }).await.as_deref().map_err(|err| ApiError::Shared(Arc::clone(err)))
    }

    async fn market(&self) -> Result<(MarketCatalog, Vec<AmmoPriceCandidate>), ApiError> {
        let (items, common) = tokio::join!(self.items(), self.common());
        market::parse_market(items?, common?)
    }

    async fn weapons(&self) -> Result<WeaponCatalog, ApiError> {
        let (items, common, barters) = tokio::join!(
            self.items(), self.common(), self.data("barters", 40),
        );
        weapons::parse_weapons(items?, common?, barters?)
    }

    #[cfg(test)]
    async fn catalog(&self) -> Result<TarkovCatalog, ApiError> { self.catalog_at(None).await }
    async fn catalog_at(&self, cache: Option<&std::path::Path>) -> Result<TarkovCatalog, ApiError> {
        let (common, maps, maps_ru, maps_en, tasks, tasks_ru, hideout, hideout_ru, crafts) = tokio::join!(
            self.common(), self.data("maps", 35), self.data("maps_ru", 35),
            self.data("maps_en", 35), self.data("tasks", 35), self.data("tasks_ru", 35),
            self.data("hideout", 35), self.data("hideout_ru", 35), self.data("crafts", 35),
        );
        let (maps_ru, tasks_ru) = (maps_ru?, tasks_ru?);
        check_dictionary(&maps_ru, "maps_ru")?;
        check_dictionary(&tasks_ru, "tasks_ru")?;
        let common = common?;
        let mut maps: tarkov_api::RawMapsPayload = maps?;
        let stashes=cache.and_then(|_| crate::stashes::collect(&mut maps));
        let mut catalog = tarkov_api::parse_catalog(common, maps, maps_ru, maps_en.unwrap_or_default(), tasks?, tasks_ru)?;
        // Older mirrors and partial outages should still allow a map/task refresh.
        (catalog.hideout, catalog.crafts) = tarkov_api::projects::parse(
            hideout.unwrap_or_default(), hideout_ru.unwrap_or_default(),
            crafts.unwrap_or_default(), &common.items_ru,
        );
        if let (Some(cache),Some(rows))=(cache,stashes) { if let Err(error)=crate::stashes::publish(cache,rows,&catalog.updated_at) {tracing::warn!(%error,"Схроны не обновлены; сохранена предыдущая локальная версия");} }
        Ok(catalog)
    }
}

fn check_dictionary(entries: &Dictionary, path: &str) -> Result<(), ApiError> {
    if !entries.iter().any(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty()) {
        return Err(ApiError::ServerUnavailable(format!("Пустой словарь {path}")));
    }
    Ok(())
}

pub struct CatalogBatch {
    pub market: Result<MarketCatalog, ApiError>,
    pub weapons: Result<WeaponCatalog, ApiError>,
    pub catalog: Result<TarkovCatalog, ApiError>,
}

async fn finish_market(
    client: &reqwest::Client,
    base: Result<(MarketCatalog, Vec<AmmoPriceCandidate>), ApiError>,
) -> Result<MarketCatalog, ApiError> {
    let (mut catalog, candidates) = base?;
    market::enrich_prices(client, &mut catalog, candidates).await;
    Ok(catalog)
}

pub async fn fetch_all(cache: &std::path::Path) -> Result<CatalogBatch, ApiError> {
    let client = client()?;
    // Shared requests use the longest consumer timeout, once per batch. Release the
    // large items buffer and dictionaries before starting the optional price window.
    let (base, weapons, catalog) = {
        let cycle = Cycle::new(client, 45);
        tokio::join!(cycle.market(), cycle.weapons(), cycle.catalog_at(Some(cache)))
    };
    Ok(CatalogBatch { market: finish_market(client, base).await, weapons, catalog })
}

pub(crate) async fn market() -> Result<MarketCatalog, ApiError> {
    let client = client()?;
    let base = Cycle::new(client, 45).market().await;
    finish_market(client, base).await
}

pub(crate) async fn weapons() -> Result<WeaponCatalog, ApiError> {
    Cycle::new(client()?, 40).weapons().await
}

pub(crate) async fn catalog() -> Result<TarkovCatalog, ApiError> {
    catalog_at(None).await
}
pub async fn catalog_at(cache: Option<&std::path::Path>) -> Result<TarkovCatalog, ApiError> {
    Cycle::new(client()?, 35).catalog_at(cache).await
}

#[cfg(test)]
mod tests;
