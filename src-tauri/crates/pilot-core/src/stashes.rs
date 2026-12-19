//! Per-map local cache. No HTTP, global position cache or startup decoding.
use crate::tarkov_api::RawMapsPayload;
use serde::{Deserialize, Deserializer, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{self, Write},
    path::Path,
};
#[path = "stash_seed.rs"]
mod seeds;

fn invalid(msg: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg)
}
fn kind(t: &str) -> Option<&'static str> {
    match t {
        "5d6d2b5486f774785c2ba8ea" => Some("ground"),
        "5d6d2bb386f774785b07a77a" => Some("barrel"),
        "5d07b91b86f7745a077a9432" => Some("shturman"),
        _ => None,
    }
}
fn digest(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn hex(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|b| b.is_ascii_hexdigit())
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pos {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub id: String,
    pub template_id: String,
    pub kind: String,
    pub source_index: usize,
    pub position: Pos,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shard {
    pub schema: u8,
    pub map_id: String,
    pub revision: String,
    pub positions: Vec<Candidate>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Wire {
    #[serde(default)]
    loot_container: Option<String>,
    #[serde(default)]
    position: Option<serde_json::Value>,
}
// Unknown containers are discarded during serde's sequence walk, not kept for all maps.
pub(crate) fn read_candidates<'de, D: Deserializer<'de>>(
    d: D,
) -> Result<Option<Vec<Candidate>>, D::Error> {
    struct Visitor;
    impl<'de> serde::de::Visitor<'de> for Visitor {
        type Value = Option<Vec<Candidate>>;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            write!(f, "loot container array")
        }
        fn visit_none<E: serde::de::Error>(self) -> Result<Self::Value, E> {
            Ok(None)
        }
        fn visit_unit<E: serde::de::Error>(self) -> Result<Self::Value, E> {
            Ok(None)
        }
        fn visit_seq<A: serde::de::SeqAccess<'de>>(
            self,
            mut a: A,
        ) -> Result<Self::Value, A::Error> {
            let mut out = Vec::new();
            let mut i = 0;
            let mut valid = true;
            while let Some(w) = a.next_element::<Wire>()? {
                if let Some(t) = w.loot_container.as_deref() {
                    if let Some(k) = kind(t) {
                        let xyz = w.position.as_ref().and_then(|p| {
                            Some(Pos {
                                x: p.get("x")?.as_f64()?,
                                y: p.get("y")?.as_f64()?,
                                z: p.get("z")?.as_f64()?,
                            })
                        });
                        if let Some(p) = xyz {
                            if [p.x, p.y, p.z].iter().all(|n| n.is_finite()) {
                                // Retain the input JSON numeric types for the documented stable ID.
                                let p0 = w.position.unwrap();
                                let triple =
                                    serde_json::to_string(&(&p0["x"], &p0["y"], &p0["z"])).unwrap();
                                out.push(Candidate {
                                    id: triple,
                                    kind: k.into(),
                                    template_id: t.into(),
                                    source_index: i,
                                    position: p,
                                });
                            } else {
                                valid = false
                            }
                        } else {
                            valid = false
                        }
                    }
                }
                i += 1;
            }
            Ok(valid.then_some(out))
        }
    }
    d.deserialize_any(Visitor)
}
pub(crate) fn collect(maps: &mut RawMapsPayload) -> Option<BTreeMap<String, Vec<Candidate>>> {
    if maps.maps.is_empty() {
        return None;
    }
    let mut out = BTreeMap::new();
    for m in maps.maps.values_mut() {
        if !hex(&m.id, 24) {
            return None;
        }
        let mut rows = m.loot_containers.take()?;
        let mut seen = HashSet::new();
        rows.retain_mut(|r| {
            let xyz = &r.id[1..r.id.len() - 1];
            let input = format!("[\"{}\",\"{}\",{}]", m.id, r.template_id, xyz);
            r.id = digest(input.as_bytes())[..16].to_string();
            seen.insert(r.id.clone())
        });
        if out.insert(m.id.clone(), rows).is_some() {
            return None;
        }
    }
    Some(out)
}
#[derive(Default, Serialize, Deserialize)]
struct Manifest {
    schema: u8,
    current: BTreeMap<String, String>,
    previous: BTreeMap<String, String>,
}
fn valid(s: &Shard, id: &str) -> bool {
    let mut ids = HashSet::new();
    s.schema == 1
        && s.map_id == id
        && !s.revision.is_empty()
        && s.positions.iter().all(|r| {
            hex(&r.id, 16)
                && ids.insert(&r.id)
                && kind(&r.template_id) == Some(r.kind.as_str())
                && [r.position.x, r.position.y, r.position.z]
                    .iter()
                    .all(|n| n.is_finite())
        })
}
fn atomic(dir: &Path, name: &str, data: &[u8]) -> io::Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(data)?;
    tmp.as_file().sync_all()?;
    tmp.persist(dir.join(name))?;
    Ok(())
}
fn disk(dir: &Path, id: &str, hash: &str) -> io::Result<Shard> {
    if !hex(hash, 64) {
        return Err(invalid("Недопустимая ревизия схронов"));
    }
    let bytes = fs::read(dir.join(format!("{id}-{hash}.json")))?;
    if digest(&bytes) != hash {
        return Err(invalid("Неверная сумма слоя схронов"));
    }
    let s: Shard = serde_json::from_slice(&bytes)?;
    if !valid(&s, id) {
        return Err(invalid("Повреждён слой схронов"));
    }
    Ok(s)
}
pub(crate) fn publish(
    root: &Path,
    rows: BTreeMap<String, Vec<Candidate>>,
    revision: &str,
) -> io::Result<()> {
    if rows.is_empty() {
        return Err(invalid("Пустой снимок"));
    }
    // Multiple sync commands can overlap, but publishing and retiring shards must not.
    static WRITER: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = WRITER.lock().unwrap_or_else(|e|e.into_inner());
    let dir = root.join("stashes-v1");
    fs::create_dir_all(&dir)?;
    let manifest = dir.join("manifest.json");
    let old = match fs::read(&manifest) {
        Ok(b) => serde_json::from_slice::<Manifest>(&b)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => Manifest::default(),
        Err(e) => return Err(e),
    };
    if rows.values().all(Vec::is_empty) && !old.current.is_empty() {
        return Err(invalid("Пустой снимок: сохранена прежняя версия"));
    }
    if old.current.keys().any(|id| !rows.contains_key(id)) {
        return Err(invalid("Неполный снимок: прежние схроны сохранены"));
    }
    let mut previous = old.current.clone();
    for (id,hash) in &old.previous {
        if !hex(id,24) { continue; }
        if previous.get(id).is_none_or(|h|disk(&dir,id,h).is_err()) && disk(&dir,id,hash).is_ok() {
            previous.insert(id.clone(),hash.clone());
        }
    }
    let mut current = BTreeMap::new();
    for (id, positions) in rows {
        let s = Shard {
            schema: 1,
            map_id: id.clone(),
            revision: revision.into(),
            positions,
        };
        if !hex(&id, 24) || !valid(&s, &id) {
            return Err(invalid("Недействительный снимок"));
        }
        let bytes = serde_json::to_vec(&s)?;
        let hash = digest(&bytes);
        if disk(&dir, &id, &hash).is_err() {
            atomic(&dir, &format!("{id}-{hash}.json"), &bytes)?
        }
        disk(&dir, &id, &hash)?;
        current.insert(id, hash);
    }
    atomic(
        &dir,
        "manifest.json",
        &serde_json::to_vec(&Manifest {
            schema: 1,
            current: current.clone(),
            previous: previous.clone(),
        })?,
    )?;
    for (id, h) in old.previous {
        if hex(&id, 24)
            && hex(&h, 64)
            && current.get(&id) != Some(&h)
            && previous.get(&id) != Some(&h)
        {
            let _ = fs::remove_file(dir.join(format!("{id}-{h}.json")));
        }
    }
    Ok(())
}
#[cfg(test)]
fn read(root: &Path, id:&str)->io::Result<Shard>{read_at(root,id,None)}
pub fn read_at(root: &Path, id: &str, revision:Option<&str>) -> io::Result<Shard> {
    if !hex(id, 24) {
        return Err(invalid("Неизвестная карта"));
    }
    let dir = root.join("stashes-v1");
    if let Ok(bytes) = fs::read(dir.join("manifest.json")) {
        if let Ok(m) = serde_json::from_slice::<Manifest>(&bytes) {
            if m.schema == 1 {
                let mut fallback=None;
                for h in [m.current.get(id), m.previous.get(id)]
                    .into_iter()
                    .flatten()
                {
                    if let Ok(s) = disk(&dir, id, h) {
                        if revision.is_none_or(|r|r==s.revision) {return Ok(s)}
                        if fallback.is_none(){fallback=Some(s)}
                    }
                }
                if let Some(s)=fallback{return Ok(s)}
            }
        }
    }
    let b =
        seeds::seed(id).ok_or_else(|| invalid("Нет локальных данных до следующего обновления"))?;
    serde_json::from_slice(b).map_err(Into::into)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires the separately supplied pinned PvE research snapshot"]
    fn compare_all_319_against_pinned_raw_snapshot() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../research/map-upgrade/_evidence/pve-maps.snapshot.json");
        let bytes = fs::read(path).unwrap();
        let mut maps: crate::refresh::Envelope<RawMapsPayload> =
            serde_json::from_slice(&bytes).unwrap();
        let raw = collect(&mut maps.data).expect("valid 17-map snapshot");
        assert_eq!(raw.len(), 17);
        let mut count = 0;
        for (id, rows) in raw {
            let seed: Shard = serde_json::from_slice(seeds::seed(&id).unwrap()).unwrap();
            assert_eq!(rows.len(), seed.positions.len());
            for (r, g) in rows.iter().zip(&seed.positions) {
                assert_eq!(
                    (&r.id, &r.template_id, r.source_index),
                    (&g.id, &g.template_id, g.source_index)
                );
                assert_eq!(
                    (r.position.x, r.position.y, r.position.z),
                    (g.position.x, g.position.y, g.position.z)
                );
                count += 1;
            }
        }
        assert_eq!(count, 319);
    }
    #[test]
    fn golden_and_previous_revision_survive_failure() {
        let id = "56f40101d2720b2a4d8b45d6";
        let tmp = tempfile::tempdir().unwrap();
        let mut m:RawMapsPayload=serde_json::from_value(serde_json::json!({"maps":{"m":{"id":id,"name":"c","normalizedName":"customs","lootContainers":[{"lootContainer":"irrelevant"},{"lootContainer":"5d6d2b5486f774785c2ba8ea","position":{"x":277.826,"y":-1.865,"z":72.766}}]}}})).unwrap();
        let data = collect(&mut m).unwrap();
        assert_eq!(data[id][0].id, "93489fb02a5c25ad");
        assert_eq!(data[id][0].source_index, 1);
        publish(tmp.path(), data.clone(), "one").unwrap();
        publish(tmp.path(), data, "two").unwrap();
        assert_eq!(read_at(tmp.path(),id,Some("one")).unwrap().revision,"one");
        let dir = tmp.path().join("stashes-v1");
        let a: Manifest =
            serde_json::from_slice(&fs::read(dir.join("manifest.json")).unwrap()).unwrap();
        fs::write(
            dir.join(format!("{id}-{}.json", &a.current[id])),
            b"invalid",
        )
        .unwrap();
        assert_eq!(read(tmp.path(), id).unwrap().revision, "one");
        assert!(publish(tmp.path(), BTreeMap::new(), "bad").is_err());
        assert!(publish(tmp.path(),BTreeMap::from([(id.into(),vec![])]),"empty").is_err());
        assert!(publish(tmp.path(),BTreeMap::from([("111111111111111111111111".into(),vec![])]),"partial").is_err());
        assert_eq!(read(tmp.path(),id).unwrap().revision,"one");
        assert!(read(tmp.path(), "../invalid").is_err());
    }
}
