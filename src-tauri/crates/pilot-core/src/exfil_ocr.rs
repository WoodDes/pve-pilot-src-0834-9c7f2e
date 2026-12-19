use crate::logs::RaidSide;
use crate::ocr_overrides::{normalize_for_match, strip_exfil_line_noise, OcrConfidence, OcrKind, OcrOverride, RecentOcrLine};
use crate::tarkov_api::CatalogMap;
use png::{ColorType, Decoder, Transformations};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::Cursor;

pub const MAX_SCREENSHOT_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExfilOcrMatchResult {
    #[serde(skip)]
    pub recent: VecDeque<RecentOcrLine>,
    pub confidence: Option<OcrConfidence>,
    pub matched_extract_ids: Vec<String>,
    pub matched_transit_ids: Vec<String>,
    pub inferred_side: Option<RaidSide>,
    #[serde(default)]
    pub raid_seconds_left: Option<u16>,
    pub raw_lines: Vec<String>,
}

/// Crops the top-right quadrant (right 40% x top 55%) where EFT's `O+O` extract/transit panel appears,
/// and produces an upscaled high-contrast BGRA buffer (dark text on white background + padding)
/// ready for `Windows.Media.Ocr` (`BitmapPixelFormat::Bgra8`).
pub fn crop_and_preprocess_exfil_quadrant(png_bytes: &[u8]) -> Result<(Vec<u8>, u32, u32), String> {
    if png_bytes.len() > MAX_SCREENSHOT_BYTES { return Err("Скриншот больше 32 МиБ".into()); }
    let mut decoder = Decoder::new(Cursor::new(png_bytes));
    decoder.set_limits(png::Limits { bytes: 32 * 1024 * 1024 });
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    decoder.set_transformations(Transformations::EXPAND | Transformations::STRIP_16);
    let mut reader = decoder
        .read_info()
        .map_err(|e| format!("PNG decode header: {}", e))?;

    let info = reader.info();
    let width = info.width as usize;
    let height = info.height as usize;
    if width < 16 || height < 16 {
        return Err("PNG image too small".into());
    }
    if width > 8192 || height > 8192 || width * height > 16 * 1024 * 1024 || info.animation_control.is_some() {
        return Err("Для OCR нужен статичный PNG до 16 Мп".into());
    }

    let buf_sz = reader
        .output_buffer_size()
        .ok_or_else(|| "PNG buffer size overflow".to_string())?;
    let mut frame = vec![0u8; buf_sz];
    let out_info = reader
        .next_frame(&mut frame)
        .map_err(|e| format!("PNG decode frame: {}", e))?;
    let stride = match out_info.color_type {
        ColorType::Rgba => 4usize,
        ColorType::Rgb => 3usize,
        ColorType::GrayscaleAlpha => 2usize,
        ColorType::Grayscale => 1usize,
        ColorType::Indexed => 1usize,
    };

    let x0 = (width * 60) / 100;
    let y0 = 0usize;
    let cw = (width.saturating_sub(x0)).max(1);
    let ch = ((height * 55) / 100).max(1).min(height.saturating_sub(y0));

    // Extract boosted HUD text signal (white/green/amber text over dark translucent panel -> dark ink on white)
    let mut inv = vec![255.0_f32; cw * ch];
    for ry in 0..ch {
        let sy = y0 + ry;
        for rx in 0..cw {
            let sx = x0 + rx;
            let pi = (sy * width + sx) * stride;
            let (r, g, b) = match out_info.color_type {
                ColorType::Rgb | ColorType::Rgba => (
                    frame[pi] as f32,
                    frame[pi + 1] as f32,
                    frame[pi + 2] as f32,
                ),
                ColorType::Grayscale | ColorType::GrayscaleAlpha | ColorType::Indexed => {
                    let g0 = frame[pi] as f32;
                    (g0, g0, g0)
                }
            };
            let luma = r * 0.30 + g * 0.59 + b * 0.11;
            let warm_or_green = ((r + g) * 0.5).max(g);
            let sig = luma.max(warm_or_green * 0.92).clamp(0.0, 255.0);
            // Stretch intensities above ~75 toward pure black ink on clean white paper
            let norm = ((sig - 65.0) / 150.0).clamp(0.0, 1.0).powf(0.82);
            inv[ry * cw + rx] = ((1.0 - norm) * 255.0).clamp(0.0, 255.0);
        }
    }

    drop(frame);
    drop(reader);
    let scale: usize = if cw * 2 <= 1600 { 2 } else { 1 };
    let pad: usize = 16;
    let uw = cw * scale;
    let uh = ch * scale;
    let out_w = uw + pad * 2;
    let out_h = uh + pad * 2;
    let mut bgra = vec![255u8; out_w * out_h * 4];

    for oy in 0..uh {
        let sy_f = ((oy as f32 + 0.5) / scale as f32 - 0.5).clamp(0.0, (ch - 1) as f32);
        let y_a = sy_f.floor() as usize;
        let y_b = (y_a + 1).min(ch - 1);
        let fy = sy_f - y_a as f32;
        let dy = oy + pad;

        for ox in 0..uw {
            let sx_f = ((ox as f32 + 0.5) / scale as f32 - 0.5).clamp(0.0, (cw - 1) as f32);
            let x_a = sx_f.floor() as usize;
            let x_b = (x_a + 1).min(cw - 1);
            let fx = sx_f - x_a as f32;

            let v00 = inv[y_a * cw + x_a];
            let v10 = inv[y_a * cw + x_b];
            let v01 = inv[y_b * cw + x_a];
            let v11 = inv[y_b * cw + x_b];

            let top = v00 + (v10 - v00) * fx;
            let bot = v01 + (v11 - v01) * fx;
            let val = (top + (bot - top) * fy).round().clamp(0.0, 255.0) as u8;

            let di = (dy * out_w + (ox + pad)) * 4;
            bgra[di] = val;
            bgra[di + 1] = val;
            bgra[di + 2] = val;
            bgra[di + 3] = 255;
        }
    }

    Ok((bgra, out_w as u32, out_h as u32))
}

pub fn is_noise_ocr_line(cleaned: &str) -> bool {
    let alpha_count = cleaned.chars().filter(|c| c.is_alphabetic()).count();
    let alnum_count = cleaned.chars().filter(|c| c.is_alphanumeric()).count();
    if alpha_count < 1 || alnum_count < 3 {
        return true;
    }
    let low = cleaned.to_ascii_lowercase();
    if low.starts_with("fps")
        || low.starts_with("rtt")
        || low.starts_with("loss")
        || low.contains("escapefromtarkov")
    {
        return true;
    }
    // Reject resolution telemetry like "1920x1080"
    if let Some((a, b)) = low.split_once('x') {
        if !a.is_empty()
            && !b.is_empty()
            && a.chars().all(|c| c.is_ascii_digit())
            && b.chars().all(|c| c.is_ascii_digit())
        {
            return true;
        }
    }
    false
}

fn levenshtein_sim(a: &str, b: &str) -> f64 {
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    if ac.is_empty() || bc.is_empty() {
        return 0.0;
    }
    let max_len = ac.len().max(bc.len());
    let mut prev: Vec<usize> = (0..=bc.len()).collect();
    let mut curr = vec![0usize; bc.len() + 1];
    for (i, &ca) in ac.iter().enumerate() {
        curr[0] = i + 1;
        for (j, &cb) in bc.iter().enumerate() {
            let cost = usize::from(ca != cb);
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    1.0 - (prev[bc.len()] as f64 / max_len as f64)
}

fn score_candidate(line_clean: &str, candidate: &str) -> f64 {
    let c_norm_raw = normalize_for_match(candidate, false);
    if c_norm_raw.chars().count() < 3 {
        return 0.0;
    }
    let l_norm_raw = normalize_for_match(line_clean, false);
    if l_norm_raw.is_empty() {
        return 0.0;
    }

    let c_compact_raw = c_norm_raw.replace(' ', "");
    let l_compact_raw = l_norm_raw.replace(' ', "");

    let c_norm_fold = normalize_for_match(candidate, true);
    let l_norm_fold = normalize_for_match(line_clean, true);
    let c_compact_fold = c_norm_fold.replace(' ', "");
    let l_compact_fold = l_norm_fold.replace(' ', "");

    if l_compact_raw == c_compact_raw || l_compact_fold == c_compact_fold {
        return 1.0;
    }

    // Substring check when shorter string is substantive and ratio >= 0.65
    for (la, ca) in [
        (&l_compact_raw, &c_compact_raw),
        (&l_compact_fold, &c_compact_fold),
    ] {
        let min_len = la.chars().count().min(ca.chars().count());
        let max_len = la.chars().count().max(ca.chars().count());
        if min_len >= 5 && (min_len as f64 / max_len as f64) >= 0.65 && (la.contains(ca) || ca.contains(la)) {
            return 0.92;
        }
    }

    let sim_raw = levenshtein_sim(&l_compact_raw, &c_compact_raw);
    let sim_fold = levenshtein_sim(&l_compact_fold, &c_compact_fold);
    let token_set_a: HashSet<&str> = l_norm_fold.split_whitespace().collect();
    let token_set_b: HashSet<&str> = c_norm_fold.split_whitespace().collect();
    let token_overlap = if token_set_a.is_empty() || token_set_b.is_empty() {
        0.0
    } else {
        let inter = token_set_a.intersection(&token_set_b).count() as f64;
        inter / token_set_a.len().max(token_set_b.len()) as f64
    };

    sim_raw.max(sim_fold).max(token_overlap)
}

pub fn match_exfil_ocr_lines(lines: &[String], map: &CatalogMap) -> ExfilOcrMatchResult {
    match_exfil_with_overrides(lines, map, &[])
}

#[derive(Clone, Copy)]
enum TargetKind {
    Extract(usize),
    Transit(usize),
    BySide { pmc: usize, scav: usize },
}

fn faction(map: &CatalogMap, index: usize) -> RaidSide {
    let value = &map.extracts[index].faction;
    if value.eq_ignore_ascii_case("pmc") { RaidSide::Pmc }
    else if value.eq_ignore_ascii_case("scav") { RaidSide::Scav }
    else { RaidSide::Unknown }
}

fn fuzzy_exfil(cleaned: &str, map: &CatalogMap) -> Option<(TargetKind, f64)> {
    let mut candidates = Vec::new();
    for (idx, ex) in map.extracts.iter().enumerate() {
        let mut s = score_candidate(cleaned, &ex.name);
        if let Some(ref en) = ex.name_en {
            s = s.max(score_candidate(cleaned, en));
        }
        if s >= 0.74 {
            candidates.push((TargetKind::Extract(idx), s));
        }
    }
    for (idx, tr) in map.transits.iter().enumerate() {
        let mut s = 0.0_f64;
        if let Some(ref d) = tr.description {
            s = s.max(score_candidate(cleaned, d));
        }
        if let Some(ref de) = tr.description_en {
            s = s.max(score_candidate(cleaned, de));
        }
        if let Some(ref to) = tr.to {
            s = s.max(score_candidate(cleaned, &to.name));
            s = s.max(score_candidate(cleaned, &format!("Переход на {}", to.name)));
        }
        if let Some(ref tne) = tr.to_name_en {
            s = s.max(score_candidate(cleaned, tne));
            s = s.max(score_candidate(cleaned, &format!("Transit to {}", tne)));
        }
        if s >= 0.74 {
            candidates.push((TargetKind::Transit(idx), s));
        }
    }
    candidates.sort_by(|a, b| b.1.total_cmp(&a.1));
    let &(kind, score) = candidates.first()?;
    // Reject genuine ties unless the top match is very clear.
    if candidates.len() >= 2 && score - candidates[1].1 < 0.03 && score < 0.90 {
        return None;
    }
    // Identical labels on two sides (e.g. Customs old gas) do not vote for either one.
    if let TargetKind::Extract(a) = kind {
        for &(other, s) in candidates.iter().skip(1).take_while(|c| c.1 == score) {
            let TargetKind::Extract(b) = other else { continue };
            let (pmc, scav) = match (faction(map, a), faction(map, b)) {
                (RaidSide::Pmc, RaidSide::Scav) => (a, b),
                (RaidSide::Scav, RaidSide::Pmc) => (b, a),
                _ => continue,
            };
            return Some((TargetKind::BySide { pmc, scav }, s));
        }
    }
    Some((kind, score))
}

// An exit can have a separate countdown after its name. Only accept the
// standalone HUD clock, before strip_exfil_line_noise removes it.
fn raid_clock(line: &str) -> Option<u16> {
    let (minutes, seconds) = line.split_once(':')?;
    let pair = |part: &str| match part.trim().as_bytes() {
        [a @ b'0'..=b'9', b @ b'0'..=b'9'] => Some(u16::from((a - b'0') * 10 + (b - b'0'))),
        _ => None,
    };
    let seconds = pair(seconds)?;
    let minutes = pair(minutes)?;
    (seconds < 60).then_some(minutes * 60 + seconds)
}

pub fn match_exfil_with_overrides(
    lines: &[String],
    map: &CatalogMap,
    overrides: &[OcrOverride],
) -> ExfilOcrMatchResult {
    match_exfil_panel(lines, map, overrides, None, &[])
}

/// Bounds are the top and bottom of each WinRT row in the same cropped bitmap.
/// Text-only simulations have no bounds and rely on the order of the exit lines.
pub fn match_exfil_panel(
    lines: &[String],
    map: &CatalogMap,
    overrides: &[OcrOverride],
    log_side: Option<RaidSide>,
    bounds: &[(f32, f32)],
) -> ExfilOcrMatchResult {
    // The dictionary is validated on load. Stale targets leave the original
    // matcher available, including its ambiguity and noise rejection.
    let mut aliases = HashMap::new();
    for rule in overrides.iter().filter(|r| r.map_key.as_deref() == Some(&map.normalized_name)) {
        let target = match rule.kind {
            OcrKind::Extract => map.extracts.iter().position(|e| e.id == rule.target_id).map(TargetKind::Extract),
            OcrKind::Transit => map.transits.iter().position(|t| t.id == rule.target_id).map(TargetKind::Transit),
            OcrKind::Item => None,
        };
        if let Some(target) = target {
            aliases.insert(rule.key(), target);
        }
    }
    let mut matched_extract_ids = Vec::new();
    let mut matched_transit_ids = Vec::new();
    let mut best_scores = HashMap::<(bool, &str), f64>::new();
    let mut recent = VecDeque::new();
    let mut targets = Vec::new();
    let mut has_pmc = false;
    let mut has_scav = false;
    let mut clocks = Vec::new();
    let mut first_row = f32::INFINITY;

    for (row, raw) in lines.iter().enumerate() {
        if let Some(seconds) = raid_clock(raw) {
            if let Some(&(_, bottom)) = bounds.get(row) {
                clocks.push((seconds, bottom));
            } else if bounds.is_empty() && matches!(targets.last(), None | Some((TargetKind::Transit(_), _))) {
                clocks.push((seconds, 0.0));
            }
            continue;
        }
        let cleaned = strip_exfil_line_noise(raw);
        let key = normalize_for_match(&cleaned, true);
        let best = if let Some(&kind) = aliases.get(&key) {
            Some((kind, 1.0))
        } else if is_noise_ocr_line(&cleaned) {
            continue;
        } else {
            fuzzy_exfil(&cleaned, map)
        };
        let Some((kind, score)) = best else {
            if let Some(line) = RecentOcrLine::from_exfil(OcrKind::Extract, raw, key, &map.normalized_name, None) {
                line.remember(&mut recent);
            }
            continue;
        };
        if let Some(&(top, _)) = bounds.get(row) { first_row = first_row.min(top); }
        if let TargetKind::Extract(i) = kind {
            match faction(map, i) {
                RaidSide::Pmc => has_pmc = true,
                RaidSide::Scav => has_scav = true,
                RaidSide::Unknown => {}
            }
        }
        targets.push((kind, score));
        if score < 0.8 {
            let (kind, id) = match kind {
                TargetKind::Extract(i) => (OcrKind::Extract, &map.extracts[i].id),
                TargetKind::Transit(i) => (OcrKind::Transit, &map.transits[i].id),
                TargetKind::BySide { .. } => continue,
            };
            if let Some(line) = RecentOcrLine::from_exfil(kind, raw, key, &map.normalized_name, Some((id, score))) {
                line.remember(&mut recent);
            }
        }
    }
    let inferred_side = match (has_pmc, has_scav) {
        (true, false) => Some(RaidSide::Pmc),
        (false, true) => Some(RaidSide::Scav),
        _ => None,
    };
    for (kind, score) in targets {
        let (is_extract, id, ids) = match kind {
            TargetKind::Extract(i) => (true, &map.extracts[i].id, &mut matched_extract_ids),
            TargetKind::Transit(i) => (false, &map.transits[i].id, &mut matched_transit_ids),
            TargetKind::BySide { pmc, scav } => {
                let i = match log_side.or(inferred_side) {
                    Some(RaidSide::Pmc) => pmc,
                    Some(RaidSide::Scav) => scav,
                    _ => continue,
                };
                (true, &map.extracts[i].id, &mut matched_extract_ids)
            }
        };
        best_scores.entry((is_extract, id.as_str()))
            .and_modify(|s| *s = s.max(score))
            .or_insert_with(|| {
                ids.push(id.clone());
                score
            });
    }

    let mut times = clocks.into_iter().filter_map(|(seconds, bottom)| (bottom < first_row).then_some(seconds));
    let clock = times.next().filter(|s| times.all(|other| other == *s));

    ExfilOcrMatchResult {
        recent,
        raid_seconds_left: clock.filter(|_| !best_scores.is_empty()),
        confidence: best_scores.into_values().reduce(f64::min).map(OcrConfidence::new),
        matched_extract_ids,
        matched_transit_ids,
        inferred_side,
        raw_lines: lines.to_vec(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tarkov_api::{CatalogPosition, MapExtract, MapRef, MapTransit};

    fn sample_customs() -> CatalogMap {
        CatalogMap {
            id: "customs".into(),
            name: "Таможня".into(),
            normalized_name: "customs".into(),
            name_id: Some("bigmap".into()),
            wiki: None,
            extracts: vec![
                MapExtract {
                    id: "ex_zb1011".into(),
                    name: "ЗБ-1011".into(),
                    name_en: Some("ZB-1011".into()),
                    faction: "pmc".into(),
                    position: Some(CatalogPosition { x: 585.0, y: 1.0, z: -130.0 }),
                    switches: vec![],
                },
                MapExtract {
                    id: "ex_ruaf".into(),
                    name: "Блокпост ВС РФ".into(),
                    name_en: Some("RUAF Roadblock".into()),
                    faction: "pmc".into(),
                    position: Some(CatalogPosition { x: 100.0, y: 1.0, z: 40.0 }),
                    switches: vec![],
                },
                MapExtract {
                    id: "ex_old_gas_scav".into(),
                    name: "Старая заправка".into(),
                    name_en: Some("Old Gas Station".into()),
                    faction: "scav".into(),
                    position: Some(CatalogPosition { x: 310.0, y: 1.0, z: -174.0 }),
                    switches: vec![],
                },
                MapExtract {
                    id: "ex_scav_cp".into(),
                    name: "КПП Диких".into(),
                    name_en: Some("Scav Checkpoint".into()),
                    faction: "scav".into(),
                    position: Some(CatalogPosition { x: 520.0, y: 1.0, z: 60.0 }),
                    switches: vec![],
                },
                MapExtract {
                    id: "ex_coop".into(),
                    name: "ЖД пути (Сигнал)".into(),
                    name_en: Some("Railroad Passage".into()),
                    faction: "shared".into(),
                    position: Some(CatalogPosition { x: 200.0, y: 1.0, z: 120.0 }),
                    switches: vec![],
                },
            ],
            spawns: vec![],
            bosses: vec![],
            btr_stops: vec![],
            locks: vec![],
            transits: vec![MapTransit {
                id: "tr_factory".into(),
                description: Some("Переход на Завод".into()),
                description_en: Some("Transit to Factory".into()),
                to_name_en: Some("Factory".into()),
                to: Some(MapRef {
                    id: "factory".into(),
                    name: "Завод".into(),
                    normalized_name: "factory".into(),
                }),
                position: Some(CatalogPosition { x: 40.0, y: 1.0, z: -15.0 }),
            }],
        }
    }

    #[test]
    fn individual_misses_and_low_scores_survive_zero_matches_and_high_aggregate_confidence() {
        let map = sample_customs();
        let result = match_exfil_ocr_lines(&["КПП Духих".into(), "Scav Checkpoint".into(), "FPS 92".into()], &map);
        assert_eq!(result.confidence.unwrap().score, 1.0);
        assert_eq!(result.recent.len(), 1);
        assert_eq!(result.recent[0].target_id.as_deref(), Some("ex_scav_cp"));
        assert_eq!(result.recent[0].map_key.as_deref(), Some("customs"));
        let missed = match_exfil_ocr_lines(&["??".into(), "Неизвестный выход".into()], &map);
        assert!(missed.matched_extract_ids.is_empty());
        assert_eq!(missed.recent.len(), 1);
        assert!(missed.recent[0].target_id.is_none());
        assert!(serde_json::to_value(missed).unwrap().get("recent").is_none());
    }

    #[test]
    fn recent_alias_keeps_nested_prefixes_and_matches_with_full_confidence_after_save() {
        let map = sample_customs();
        for (raw, short, kind, id) in [
            ("ВЫХОД01: Выход Альфа", "Альфа", OcrKind::Extract, "ex_scav_cp"),
            ("ВЫХОД01: Переход на Зюзюню", "Зюзюню", OcrKind::Transit, "tr_factory"),
        ] {
            let mut rules = vec![OcrOverride {
                kind: OcrKind::Extract, alias: short.into(), target_id: "ex_ruaf".into(),
                map_key: Some(map.normalized_name.clone()),
            }];
            let lines = [raw.to_string()];
            let mut missed = match_exfil_with_overrides(&lines, &map, &rules);
            assert!(missed.confidence.is_none());
            assert_eq!(missed.recent[0].alias, raw);
            rules.push(OcrOverride {
                kind, alias: missed.recent[0].alias.clone(), target_id: id.into(),
                map_key: Some(map.normalized_name.clone()),
            });
            crate::ocr_overrides::validate_overrides(&rules).unwrap();
            RecentOcrLine::discard_saved(&mut missed.recent, &rules);
            assert!(missed.recent.is_empty());
            let matched = match_exfil_with_overrides(&lines, &map, &rules);
            assert_eq!(matched.confidence.unwrap().score, 1.0);
            assert!(matched.recent.is_empty());
            if kind == OcrKind::Extract {
                assert_eq!(matched.matched_extract_ids, [id]);
            } else {
                assert_eq!(matched.matched_transit_ids, [id]);
            }
            let other = match_exfil_with_overrides(&[short.into()], &map, &rules);
            assert_eq!(other.matched_extract_ids, ["ex_ruaf"]);
        }
    }

    #[test]
    fn confidence_uses_the_best_line_per_id_then_the_weakest_unique_match() {
        use crate::ocr_overrides::{OcrConfidence, OcrLevel};
        let mut map = sample_customs();
        let confidence = |lines: &[&str], map: &CatalogMap| {
            let lines = lines.iter().map(|s| s.to_string()).collect::<Vec<_>>();
            match_exfil_ocr_lines(&lines, map).confidence
        };
        assert_eq!(confidence(&["FPS 92"], &map), None);
        assert_eq!(confidence(&["КПП Духих", "Завод"], &map),
            Some(OcrConfidence { level: OcrLevel::Low, score: 0.75 }));
        assert_eq!(confidence(&["Завод", "КПП Дуких"], &map),
            Some(OcrConfidence { level: OcrLevel::Medium, score: 0.875 }));
        assert_eq!(confidence(&["КПП Духих", "Scav Checkpoint"], &map),
            Some(OcrConfidence { level: OcrLevel::High, score: 1.0 }));
        map.extracts[0].name = "КПП Дыких".into();
        assert_eq!(confidence(&["КПП Дуких"], &map), None);
        map.extracts[0].name = "Раз два три четыре".into();
        assert_eq!(confidence(&["два раз четыре три"], &map).unwrap().score, 1.0);
    }

    #[test]
    fn exfil_aliases_are_scoped_to_map_and_kind_and_precede_catalog_candidates() {
        use crate::ocr_overrides::OcrOverride;
        let map = sample_customs();
        let mut rules: Vec<OcrOverride> = serde_json::from_str(r#"[
            {"kind":"extract","mapKey":"customs","alias":"ЗБ-1011","targetId":"ex_scav_cp"},
            {"kind":"transit","mapKey":"customs","alias":"Зав0дик","targetId":"tr_factory"}
        ]"#).unwrap();
        let lines = ["ВЫХОД01: 3Б-1011 10:12".into(), "Переход на Зaв0дик ???".into()];
        let result = match_exfil_with_overrides(&lines, &map, &rules);
        assert_eq!(result.matched_extract_ids, ["ex_scav_cp"]);
        assert_eq!(result.matched_transit_ids, ["tr_factory"]);
        assert_eq!(result.inferred_side, Some(RaidSide::Scav));
        assert_eq!(result.confidence.unwrap().score, 1.0);
        for (key, id) in [("woods", "ex_scav_cp"), ("customs", "gone"), ("customs", "tr_factory")] {
            rules[0].map_key = Some(key.to_string());
            rules[0].target_id = id.to_string();
            assert_eq!(match_exfil_with_overrides(&lines, &map, &rules).matched_extract_ids, ["ex_zb1011"]);
        }
    }

    #[test]

    fn matches_russian_and_bilingual_oo_panel_and_ignores_hud_noise() {
        let map = sample_customs();
        let lines = vec![
            "ВЫХОД01 ЗБ-1011".into(),
            "ВЫХОД02 Блокпост ВС РФ ???".into(),
            "ПЕРЕХОД Завод".into(),
            "34:18".into(),
            "FPS 92".into(),
            "1.3.5.1.48982".into(),
        ];
        let res = match_exfil_ocr_lines(&lines, &map);
        assert_eq!(res.matched_extract_ids, vec!["ex_zb1011", "ex_ruaf"]);
        assert_eq!(res.matched_transit_ids, vec!["tr_factory"]);
        assert_eq!(res.inferred_side, Some(RaidSide::Pmc));
    }

    #[test]
    fn raid_clock_must_be_above_matched_rows_regardless_of_ocr_read_order() {
        let map = sample_customs();
        let lines = ["00:15".into(), "ВЫХОД01 ЗБ-1011".into(), "05:00".into()];
        let bounds = [(82., 95.), (80., 98.), (20., 36.)];
        assert_eq!(match_exfil_panel(&lines, &map, &[], None, &bounds).raid_seconds_left, Some(300));
        assert_eq!(match_exfil_panel(&lines[..2], &map, &[], None, &bounds[..2]).raid_seconds_left, None);
        let below = [(100., 115.), (80., 98.)];
        assert_eq!(match_exfil_panel(&lines[..2], &map, &[], None, &below).raid_seconds_left, None);
    }

    #[test]
    fn logged_side_resolves_duplicate_id_without_inference() {
        let mut map = sample_customs();
        let mut gas = map.extracts[2].clone();
        gas.id = "ex_old_gas_pmc".into();
        gas.faction = "pmc".into();
        map.extracts.push(gas);
        let lines = ["Старая заправка".into()];
        for (side, expected) in [(RaidSide::Pmc, "ex_old_gas_pmc"), (RaidSide::Scav, "ex_old_gas_scav")] {
            let result = match_exfil_panel(&lines, &map, &[], Some(side), &[]);
            assert_eq!(result.inferred_side, None);
            assert_eq!(result.matched_extract_ids, [expected]);
        }
    }

    #[test]
    fn numbered_transit_slots_are_stripped_without_breaking_zb_names() {
        let mut map = sample_customs();
        map.transits.push(MapTransit {
            id: "tr_woods".into(),
            description: Some("Переход на Лес".into()),
            description_en: None,
            to_name_en: None,
            to: Some(MapRef { id: "woods".into(), name: "Лес".into(), normalized_name: "woods".into() }),
            position: None,
        });
        for line in ["ПЕРЕХОД 01: Завод", "ПЕРЕХОД НА 01: Завод", "TRANSIT TO 02 Завод"] {
            let res = match_exfil_ocr_lines(&[line.to_string()], &map);
            assert_eq!(res.matched_transit_ids, ["tr_factory"], "{line}");
        }
        for line in ["ПЕРЕХОД 01: Лес", "ПЕРЕХОД НА 01: Лес", "TRANSIT TO 02 Лес"] {
            let res = match_exfil_ocr_lines(&[line.to_string()], &map);
            assert_eq!(res.matched_transit_ids, ["tr_woods"], "{line}");
        }
        let res = match_exfil_ocr_lines(&["ВЫХОД 3Б-1011".into()], &map);
        assert_eq!(res.matched_extract_ids, ["ex_zb1011"]);
    }

    #[test]
    fn handles_ocr_typos_and_scav_inference() {
        let map = sample_customs();
        // Digit 3 instead of З + Latin lookalikes
        let pmc_res = match_exfil_ocr_lines(&["3Б-1011".into(), "Блокпocт BC РФ".into()], &map);
        assert_eq!(pmc_res.matched_extract_ids, vec!["ex_zb1011", "ex_ruaf"]);
        assert_eq!(pmc_res.inferred_side, Some(RaidSide::Pmc));

        let scav_res = match_exfil_ocr_lines(&["EXIT01 Старая заправка".into(), "КПП Диких 12:04".into()], &map);
        assert_eq!(scav_res.matched_extract_ids, vec!["ex_old_gas_scav", "ex_scav_cp"]);
        assert_eq!(scav_res.inferred_side, Some(RaidSide::Scav));

        let en_res = match_exfil_ocr_lines(&["EXFIL01 ZB-1011".into(), "RUAF Roadblock".into()], &map);
        assert_eq!(en_res.matched_extract_ids, vec!["ex_zb1011", "ex_ruaf"]);
    }

    #[test]
    fn ignores_non_oo_random_hud_lines() {
        let map = sample_customs();
        let res = match_exfil_ocr_lines(
            &["Tarkov PvE".into(), "1280x840".into(), "Голова, глаза".into(), "00:12".into()],
            &map,
        );
        assert!(res.matched_extract_ids.is_empty());
        assert!(res.matched_transit_ids.is_empty());
        assert_eq!(res.inferred_side, None);
    }

    #[test]
    fn refuses_oversized_dimensions_before_decoding_pixels() {
        let mut data = Vec::new();
        let mut enc = png::Encoder::new(&mut data, 9000, 16);
        enc.set_color(png::ColorType::Grayscale);
        enc.write_header().unwrap().write_image_data(&vec![0; 9000 * 16]).unwrap();
        assert!(crop_and_preprocess_exfil_quadrant(&data).unwrap_err().contains("16 Мп"));
    }

    #[test]
    fn crops_top_right_quadrant_from_synthetic_png() {
        let w = 200u32;
        let h = 100u32;
        let mut rgba = vec![20u8; (w * h * 4) as usize];
        // Draw a 3x3 bright white glyph inside top-right quadrant (x=150..152, y=10..12)
        for dy in 10..=12u32 {
            for dx in 150..=152u32 {
                let idx = ((dy * w + dx) * 4) as usize;
                rgba[idx] = 240;
                rgba[idx + 1] = 240;
                rgba[idx + 2] = 240;
                rgba[idx + 3] = 255;
            }
        }

        let mut png_bytes = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut png_bytes, w, h);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut writer = enc.write_header().unwrap();
            writer.write_image_data(&rgba).unwrap();
        }

        let (bgra, out_w, out_h) = crop_and_preprocess_exfil_quadrant(&png_bytes).unwrap();
        // cw = 80 (40% of 200), ch = 55 (55% of 100), scale = 2, pad = 16 -> 80*2 + 32 = 192, 55*2 + 32 = 142
        assert_eq!(out_w, 192);
        assert_eq!(out_h, 142);
        assert_eq!(bgra.len(), (out_w * out_h * 4) as usize);
        // Check center of 3x3 glyph at rx=31, ry=11 -> ox=62+16=78, oy=22+16=38
        let pi = ((38 * out_w + 78) * 4) as usize;
        assert!(bgra[pi] < 30, "expected dark text ink, got {}", bgra[pi]);
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ParityFixture {
        map: CatalogMap,
        cases: Vec<ParityCase>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ParityCase {
        name: String,
        lines: Vec<String>,
        #[serde(default)]
        duplicate_gas: bool,
        #[serde(default)]
        overrides: Vec<OcrOverride>,
        expected: ParityExpected,
    }

    #[derive(Debug, PartialEq, Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ParityExpected {
        raid_seconds_left: Option<u16>,
        extract_ids: Vec<String>,
        transit_ids: Vec<String>,
        inferred_side: Option<RaidSide>,
        confidence: Option<OcrConfidence>,
    }

    // tests/fixtures/exfil_parity.json is also asserted by
    // src/lib/__tests__/exfilFilter.test.ts. Keep both implementations equal.
    #[test]
    fn shared_fixture_matches_typescript_expectations() {
        let fixture: ParityFixture = serde_json::from_str(include_str!(
            "../../../../tests/fixtures/exfil_parity.json"
        ))
        .unwrap();
        assert!(!fixture.cases.is_empty());
        for case in &fixture.cases {
            let mut map = fixture.map.clone();
            if case.duplicate_gas {
                let mut pmc = map.extracts.iter().find(|e| e.id == "ex_old_gas_scav").unwrap().clone();
                pmc.id = "ex_old_gas_pmc".into();
                pmc.faction = "pmc".into();
                map.extracts.push(pmc);
                let first = match_exfil_with_overrides(&case.lines, &map, &case.overrides);
                map.extracts.reverse();
                assert_eq!(match_exfil_with_overrides(&case.lines, &map, &case.overrides), first, "{}", case.name);
            }
            let result = match_exfil_with_overrides(&case.lines, &map, &case.overrides);
            let actual = ParityExpected {
                raid_seconds_left: serde_json::from_value(
                    serde_json::to_value(&result).unwrap()["raidSecondsLeft"].clone(),
                ).unwrap(),
                extract_ids: result.matched_extract_ids,
                transit_ids: result.matched_transit_ids,
                inferred_side: result.inferred_side,
                confidence: result.confidence,
            };
            assert_eq!(actual, case.expected, "{}", case.name);
        }
    }
}
