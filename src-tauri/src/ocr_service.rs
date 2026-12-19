use pilot_core::market::{BilingualOcrInput, MarketItem};
#[cfg(target_os = "windows")]
use pilot_core::market::OcrWordBox;
use serde::Serialize;

pub(crate) static OCR_SLOT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
pub(crate) const OCR_JOB_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);

// windows-rs caches agile WinRT factories across calls. Ensure the process holds
// an active MTA reference once initialized so cached engines never dangle when
// a single worker thread's RuntimeGuard drops, and release via CoDecrementMTAUsage on exit.
#[cfg(windows)]
struct MtaCookie(#[allow(dead_code)] windows::core::Owned<windows::Win32::System::Com::CO_MTA_USAGE_COOKIE>);

// SAFETY: CO_MTA_USAGE_COOKIE is a process-wide MTA usage reference, released cleanly via Drop.
#[cfg(windows)]
unsafe impl Send for MtaCookie {}
#[cfg(windows)]
unsafe impl Sync for MtaCookie {}

#[cfg(windows)]
static MTA_LOCK: std::sync::Mutex<Option<MtaCookie>> = std::sync::Mutex::new(None);

#[cfg(windows)]
pub(crate) fn ensure_mta_alive() -> Result<(), String> {
    runtime_status()?;
    let mut alive = MTA_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if alive.is_none() {
        let cookie = unsafe { windows::Win32::System::Com::CoIncrementMTAUsage() }
            .map_err(|e| format!("WinRT MTA: {e}"))?;
        // SAFETY: cookie exclusively owns the new MTA usage reference and releases it on Drop.
        *alive = Some(MtaCookie(unsafe { windows::core::Owned::new(cookie) }));
    }
    Ok(())
}

#[cfg(windows)]
pub(crate) fn release_ocr_runtime() {
    // Drop cached WinRT OcrEngine COM references before decrementing the MTA usage count.
    invalidate_ocr_engine_cache();
    let _cookie = MTA_LOCK.lock().unwrap_or_else(|e| e.into_inner()).take();
}

#[cfg(windows)]
pub(crate) struct OcrRuntimeGuard;

#[cfg(windows)]
impl Drop for OcrRuntimeGuard {
    fn drop(&mut self) {
        release_ocr_runtime();
    }
}

#[cfg(windows)]
static START_ERROR: std::sync::OnceLock<String> = std::sync::OnceLock::new();
#[cfg(windows)]
pub(crate) fn keep_ocr_runtime() -> Option<OcrRuntimeGuard> {
    keep_optional_runtime(ensure_mta_alive(), &START_ERROR)
}
#[cfg(windows)]
fn keep_optional_runtime(init: Result<(),String>, status: &std::sync::OnceLock<String>) -> Option<OcrRuntimeGuard> {
    match init { Ok(()) => Some(OcrRuntimeGuard), Err(e) => { tracing::warn!("OCR недоступен: {e}"); let _=status.set(e); None } }
}
#[cfg(windows)]
pub(crate) fn runtime_status() -> Result<(),String> { START_ERROR.get().map_or(Ok(()),|e| Err(e.clone()))
}
#[cfg(all(test,windows))]
#[test]
fn mta_failure_is_diagnostic_not_a_startup_panic() {
    let status=std::sync::OnceLock::new();
    assert!(keep_optional_runtime(Err("MTA test".into()),&status).is_none());
    assert_eq!(status.get().unwrap(),"MTA test");
}

#[cfg(all(test, windows))]
static OCR_INIT_COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

#[cfg(all(test, windows))]
fn bump_ocr_init_count() {
    OCR_INIT_COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}

#[cfg(not(all(test, windows)))]
#[inline]
fn bump_ocr_init_count() {}

#[cfg(all(test, windows))]
fn ocr_init_count_for_test() -> u64 {
    OCR_INIT_COUNT.load(std::sync::atomic::Ordering::Relaxed)
}

#[cfg(all(test, windows))]
#[test]
fn ocr_languages_and_image_work_across_worker_lifetimes() {
    use std::sync::atomic::AtomicBool;
    ensure_mta_alive().unwrap();
    let langs = std::thread::spawn(list_available_ocr_languages).join().unwrap();
    // Enumerating language tags must not eagerly construct heavy OcrEngine instances.
    assert_eq!(ocr_init_count_for_test(), 0);
    let again = std::thread::spawn(list_available_ocr_languages).join().unwrap();
    assert_eq!(again.languages, langs.languages);
    assert_eq!(again.has_ru, langs.has_ru);
    assert_eq!(again.has_en, langs.has_en);

    if langs.has_ru || langs.has_en {
        for _ in 0..2 {
            std::thread::spawn(|| {
                let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("icons/128x128.png");
                let cancel = AtomicBool::new(false);
                ocr_exfil_quadrant_from_file(&path, &cancel).unwrap();
            }).join().unwrap();
        }
        let after_reuse = ocr_init_count_for_test();
        assert_eq!(after_reuse, 1, "engines must be reused across worker threads");

        invalidate_ocr_engine_cache();
        std::thread::spawn(|| {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("icons/128x128.png");
            let cancel = AtomicBool::new(false);
            ocr_exfil_quadrant_from_file(&path, &cancel).unwrap();
        }).join().unwrap();
        assert_eq!(ocr_init_count_for_test(), after_reuse + 1, "invalidation must recreate engines");

        let pre_canceled = AtomicBool::new(true);
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("icons/128x128.png");
        assert!(ocr_exfil_quadrant_from_file(&path, &pre_canceled).is_err());
    }
}

#[test]
fn toast_payload_serializes_confidence_and_clears_it_without_a_match() {
    let mut payload = OcrToastPayload {
        found: false, query_text: "Проверка".into(), item: None, hint: None,
        cursor_x: 1, cursor_y: 1, player_level: 1, duration_ms: 1500, nonce: 3,
        confidence: None,
    };
    let missing = serde_json::to_value(&payload).unwrap();
    assert_eq!(missing.get("confidence"), Some(&serde_json::Value::Null));
    payload.confidence = Some(pilot_core::ocr_overrides::OcrConfidence::new(0.8125));
    let json = serde_json::to_value(&payload).unwrap();
    assert_eq!(json["confidence"], serde_json::json!({"level": "medium", "score": 0.8125}));
    assert_eq!(json["nonce"], 3);
}

#[cfg(windows)]
struct RuntimeGuard(bool);

#[cfg(windows)]
impl RuntimeGuard {
    fn enter() -> Result<Self, String> {
        use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
        match unsafe { RoInitialize(RO_INIT_MULTITHREADED) } {
            Ok(()) => Ok(Self(true)),
            // RPC_E_CHANGED_MODE: the calling thread already owns another apartment.
            Err(e) if e.code().0 as u32 == 0x80010106 => Ok(Self(false)),
            Err(e) => Err(format!("WinRT: {e}")),
        }
    }
}

#[cfg(windows)]
impl Drop for RuntimeGuard {
    fn drop(&mut self) {
        if self.0 { unsafe { windows::Win32::System::WinRT::RoUninitialize() }; }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrToastPayload {
    pub found: bool,
    pub confidence: Option<pilot_core::ocr_overrides::OcrConfidence>,
    pub query_text: String,
    pub item: Option<MarketItem>,
    pub hint: Option<String>,
    pub cursor_x: i32,
    pub cursor_y: i32,
    pub player_level: u32,
    pub duration_ms: u64,
    pub nonce: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrLanguagesInfo {
    pub supported: bool,
    pub languages: Vec<String>,
    pub has_ru: bool,
    pub has_en: bool,
}

#[derive(Debug, Clone)]
pub struct OcrCaptureResult {
    pub cursor_x: i32,
    pub cursor_y: i32,
    pub bilingual: BilingualOcrInput,
    pub tooltip_detected: bool,
    pub prematched: Option<(MarketItem, pilot_core::ocr_overrides::OcrConfidence)>,
}

#[cfg(target_os = "windows")]
pub fn get_cursor_screen_pos() -> (i32, i32) {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut pt = POINT::default();
    unsafe {
        if GetCursorPos(&mut pt).is_ok() {
            return (pt.x, pt.y);
        }
    }
    (400, 300)
}

#[cfg(not(target_os = "windows"))]
pub fn get_cursor_screen_pos() -> (i32, i32) {
    (400, 300)
}

#[cfg(target_os = "windows")]
#[derive(Clone, Default)]
struct CachedOcrEngines {
    ru: Option<windows::Media::Ocr::OcrEngine>,
    en: Option<windows::Media::Ocr::OcrEngine>,
}

#[cfg(target_os = "windows")]
#[derive(Default)]
struct CachedOcrState {
    info: Option<OcrLanguagesInfo>,
    engines: Option<CachedOcrEngines>,
    user_profile_engine: Option<windows::Media::Ocr::OcrEngine>,
}

#[cfg(target_os = "windows")]
static OCR_CACHE: std::sync::Mutex<CachedOcrState> = std::sync::Mutex::new(CachedOcrState {
    info: None,
    engines: None,
    user_profile_engine: None,
});

#[cfg(target_os = "windows")]
pub(crate) fn invalidate_ocr_engine_cache() {
    let mut cache = OCR_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    cache.info = None;
    cache.engines = None;
    cache.user_profile_engine = None;
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn invalidate_ocr_engine_cache() {}

#[cfg(target_os = "windows")]
fn collect_ocr_languages() -> Result<Vec<(String, windows::Globalization::Language)>, String> {
    use windows::Media::Ocr::OcrEngine;
    let langs = OcrEngine::AvailableRecognizerLanguages()
        .map_err(|e| format!("AvailableRecognizerLanguages: {e}"))?;
    let mut out = Vec::new();
    for lang in langs {
        if let Ok(tag) = lang.LanguageTag() {
            out.push((tag.to_string(), lang));
        }
    }
    Ok(out)
}

#[cfg(target_os = "windows")]
fn build_languages_info(tags: &[String]) -> OcrLanguagesInfo {
    let mut has_ru = false;
    let mut has_en = false;
    for tag in tags {
        let low = tag.to_ascii_lowercase();
        if low == "ru" || low.starts_with("ru-") {
            has_ru = true;
        } else if low == "en" || low.starts_with("en-") {
            has_en = true;
        }
    }
    OcrLanguagesInfo {
        supported: true,
        languages: tags.to_vec(),
        has_ru,
        has_en,
    }
}

/// Reuses cached RU/EN `OcrEngine` handles across scans without holding the cache
/// mutex across WinRT COM calls or caching transient initialization errors.
#[cfg(target_os = "windows")]
fn cached_ocr_engines() -> CachedOcrEngines {
    use windows::Media::Ocr::OcrEngine;

    if let Some(existing) = OCR_CACHE.lock().unwrap_or_else(|e| e.into_inner()).engines.clone() {
        return existing;
    }

    let Ok(langs) = collect_ocr_languages() else {
        return CachedOcrEngines::default();
    };
    let tags: Vec<String> = langs.iter().map(|(t, _)| t.clone()).collect();
    let info = build_languages_info(&tags);

    let mut ru = None;
    let mut en = None;
    for (tag, lang) in &langs {
        let low = tag.to_ascii_lowercase();
        if (low == "ru" || low.starts_with("ru-")) && ru.is_none() {
            ru = OcrEngine::TryCreateFromLanguage(lang).ok();
        } else if (low == "en" || low.starts_with("en-")) && en.is_none() {
            en = OcrEngine::TryCreateFromLanguage(lang).ok();
        }
    }

    let mut cache = OCR_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    cache.info = Some(info);
    if let Some(existing) = cache.engines.clone() {
        return existing;
    }
    let created = CachedOcrEngines { ru, en };
    if created.ru.is_some() || created.en.is_some() {
        bump_ocr_init_count();
        cache.engines = Some(created.clone());
    }
    created
}

#[cfg(target_os = "windows")]
fn user_profile_ocr_engine() -> Result<windows::Media::Ocr::OcrEngine, String> {
    if let Some(existing) = OCR_CACHE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .user_profile_engine
        .clone()
    {
        return Ok(existing);
    }
    let engine = windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|e| e.to_string())?;
    let mut cache = OCR_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(existing) = cache.user_profile_engine.clone() {
        return Ok(existing);
    }
    bump_ocr_init_count();
    cache.user_profile_engine = Some(engine.clone());
    Ok(engine)
}

#[cfg(target_os = "windows")]
pub fn list_available_ocr_languages() -> OcrLanguagesInfo {
    if let Err(err) = ensure_mta_alive() {
        tracing::warn!("WinRT MTA: {err}");
        return OcrLanguagesInfo {
            supported: false,
            languages: Vec::new(),
            has_ru: false,
            has_en: false,
        };
    }
    let _runtime = match RuntimeGuard::enter() {
        Ok(guard) => guard,
        Err(err) => {
            tracing::warn!("WinRT: {err}");
            return OcrLanguagesInfo {
                supported: false,
                languages: Vec::new(),
                has_ru: false,
                has_en: false,
            };
        }
    };
    if let Some(info) = OCR_CACHE.lock().unwrap_or_else(|e| e.into_inner()).info.clone() {
        return info;
    }
    let Ok(langs) = collect_ocr_languages() else {
        return OcrLanguagesInfo {
            supported: false,
            languages: Vec::new(),
            has_ru: false,
            has_en: false,
        };
    };
    let tags: Vec<String> = langs.into_iter().map(|(t, _)| t).collect();
    let info = build_languages_info(&tags);
    let mut cache = OCR_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    cache.info = Some(info.clone());
    info
}

#[cfg(not(target_os = "windows"))]
pub fn list_available_ocr_languages() -> OcrLanguagesInfo {
    OcrLanguagesInfo {
        supported: false,
        languages: Vec::new(),
        has_ru: false,
        has_en: false,
    }
}

#[cfg(target_os = "windows")]
fn recognize(
    engine: &windows::Media::Ocr::OcrEngine,
    bitmap: &windows::Graphics::Imaging::SoftwareBitmap,
    cancel: &std::sync::atomic::AtomicBool,
    deadline: std::time::Instant,
) -> Result<windows::Media::Ocr::OcrResult, String> {
    use std::sync::atomic::Ordering;
    // WinRT ABI `AsyncStatus::Started` is 0 (`windows-future` enum isn't re-exported in `windows::Foundation` 0.62).
    const ASYNC_STATUS_STARTED: i32 = 0;
    if cancel.load(Ordering::Acquire) {
        return Err("OCR отменён".into());
    }
    let op = engine
        .RecognizeAsync(bitmap)
        .map_err(|e| format!("RecognizeAsync: {e}"))?;
    loop {
        if cancel.load(Ordering::Acquire) || std::time::Instant::now() >= deadline {
            let _ = op.Cancel();
            invalidate_ocr_engine_cache();
            return Err("Превышен таймаут OCR".into());
        }
        let status = op.Status().map_err(|e| format!("OCR Status: {e}"))?;
        if status.0 != ASYNC_STATUS_STARTED {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    op.GetResults().map_err(|e| format!("OCR Results: {e}"))
}

#[cfg(target_os = "windows")]
fn run_ocr_pass(
    engine: &windows::Media::Ocr::OcrEngine,
    bitmap: &windows::Graphics::Imaging::SoftwareBitmap,
    cancel: &std::sync::atomic::AtomicBool,
    deadline: std::time::Instant,
) -> Result<(Vec<String>, Vec<OcrWordBox>), String> {
    let result = recognize(engine, bitmap, cancel, deadline)?;
    let ocr_lines = result.Lines().map_err(|e| format!("OCR Lines: {}", e))?;
    let mut lines_out = Vec::new();
    let mut words_out = Vec::new();

    for line in ocr_lines {
        if let Ok(txt) = line.Text() {
            let s = txt.to_string().trim().to_string();
            if !s.is_empty() {
                lines_out.push(s);
            }
        }
        if let Ok(words) = line.Words() {
            for word in words {
                if let (Ok(wtxt), Ok(rect)) = (word.Text(), word.BoundingRect()) {
                    let s = wtxt.to_string().trim().to_string();
                    if !s.is_empty() {
                        words_out.push(OcrWordBox {
                            text: s,
                            x: rect.X,
                            y: rect.Y,
                            width: rect.Width,
                            height: rect.Height,
                        });
                    }
                }
            }
        }
    }

    Ok((lines_out, words_out))
}

#[cfg(target_os = "windows")]
pub fn capture_and_ocr_near_cursor(
    catalog: Option<&pilot_core::market::MarketCatalog>,
    overrides: &[pilot_core::ocr_overrides::OcrOverride],
    cancel: &std::sync::atomic::AtomicBool,
) -> Result<OcrCaptureResult, String> {
    use pilot_core::ocr_preprocess::{
        detect_eft_tooltip_box, fallback_cell_rect, preprocess_ocr_region_bgra,
    };
    use std::sync::atomic::Ordering;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Storage::Streams::DataWriter;
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN,
    };

    if cancel.load(Ordering::Acquire) {
        return Err("OCR отменён".into());
    }
    let deadline = std::time::Instant::now() + OCR_JOB_TIMEOUT;
    ensure_mta_alive()?;

    const CAP_W: i32 = 1100;
    const CAP_H: i32 = 280;

    let (cx, cy, rel_cx, rel_cy, raw_bgra) = unsafe {
        let mut pt = POINT::default();
        GetCursorPos(&mut pt).map_err(|e| format!("GetCursorPos: {}", e))?;

        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(CAP_W);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(CAP_H);

        let x = (pt.x - CAP_W / 2).clamp(vx, vx + vw - CAP_W);
        let y = (pt.y - 160).clamp(vy, vy + vh - CAP_H);

        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            return Err("Не удалось получить контекст экрана (GetDC)".into());
        }
        let mem_dc = CreateCompatibleDC(Some(screen_dc));
        if mem_dc.is_invalid() {
            let _ = ReleaseDC(None, screen_dc);
            return Err("Не удалось создать CompatibleDC".into());
        }
        let hbm = CreateCompatibleBitmap(screen_dc, CAP_W, CAP_H);
        if hbm.is_invalid() {
            let _ = DeleteDC(mem_dc);
            let _ = ReleaseDC(None, screen_dc);
            return Err("Не удалось создать bitmap".into());
        }

        let old_obj = SelectObject(mem_dc, hbm.into());
        let blit_res = BitBlt(mem_dc, 0, 0, CAP_W, CAP_H, Some(screen_dc), x, y, SRCCOPY);

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: CAP_W,
                biHeight: -CAP_H, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bgra = vec![0u8; (CAP_W * CAP_H * 4) as usize];
        let _ = SelectObject(mem_dc, old_obj);
        let lines = if blit_res.is_ok() {
            GetDIBits(
                mem_dc,
                hbm,
                0,
                CAP_H as u32,
                Some(bgra.as_mut_ptr() as *mut core::ffi::c_void),
                &mut bmi,
                DIB_RGB_COLORS,
            )
        } else {
            0
        };

        let _ = DeleteObject(hbm.into());
        let _ = DeleteDC(mem_dc);
        let _ = ReleaseDC(None, screen_dc);

        if blit_res.is_err() || lines == 0 {
            return Err("Не удалось скопировать область экрана (BitBlt/GetDIBits)".into());
        }
        (pt.x, pt.y, pt.x - x, pt.y - y, bgra)
    };

    let detected_rect =
        detect_eft_tooltip_box(&raw_bgra, CAP_W as usize, CAP_H as usize, rel_cx, rel_cy);
    let tooltip_detected = detected_rect.is_some();
    let target_rect = detected_rect.unwrap_or_else(|| {
        fallback_cell_rect(CAP_W as usize, CAP_H as usize, rel_cx, rel_cy)
    });

    let (upscaled, up_w, up_h) = preprocess_ocr_region_bgra(
        &raw_bgra,
        CAP_W as usize,
        CAP_H as usize,
        target_rect,
        3,
        24,
    );

    drop(raw_bgra);
    let _runtime = RuntimeGuard::enter()?;

    let writer = DataWriter::new().map_err(|e| format!("DataWriter: {}", e))?;
    writer
        .WriteBytes(&upscaled)
        .map_err(|e| format!("WriteBytes: {}", e))?;
    drop(upscaled);
    let buffer = writer
        .DetachBuffer()
        .map_err(|e| format!("DetachBuffer: {}", e))?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
        &buffer,
        BitmapPixelFormat::Bgra8,
        up_w as i32,
        up_h as i32,
    )
    .map_err(|e| format!("SoftwareBitmap: {}", e))?;
    drop(buffer);
    drop(writer);

    let cache = cached_ocr_engines();
    let mut bilingual = BilingualOcrInput::default();
    let mut ran_any = false;

    if cancel.load(Ordering::Acquire) {
        return Err("OCR отменён".into());
    }
    if let Some(engine) = cache.ru.as_ref() {
        match run_ocr_pass(engine, &bitmap, cancel, deadline) {
            Ok((lines, words)) => {
                bilingual.ru_lines = lines;
                bilingual.ru_words = words;
                ran_any = true;
            }
            Err(_) if cancel.load(Ordering::Acquire) => return Err("OCR отменён".into()),
            Err(_) => {}
        }
    }

    let prematched = catalog.and_then(|cat| {
        pilot_core::market::match_confident_ru_price_check(
            cat,
            &bilingual,
            tooltip_detected,
            overrides,
        )
        .map(|(item, confidence)| (item.clone(), confidence))
    });

    if prematched.is_none() {
        if cancel.load(Ordering::Acquire) {
            return Err("OCR отменён".into());
        }
        if let Some(engine) = cache.en.as_ref() {
            match run_ocr_pass(engine, &bitmap, cancel, deadline) {
                Ok((lines, words)) => {
                    bilingual.en_lines = lines;
                    bilingual.en_words = words;
                    ran_any = true;
                }
                Err(_) if cancel.load(Ordering::Acquire) => return Err("OCR отменён".into()),
                Err(_) => {}
            }
        }
    }

    if !ran_any {
        if cancel.load(Ordering::Acquire) {
            return Err("OCR отменён".into());
        }
        let engine = user_profile_ocr_engine().map_err(|err| {
            format!("Windows OCR недоступен (установите языковые пакеты RU/EN): {err}")
        })?;
        let (lines, words) = run_ocr_pass(&engine, &bitmap, cancel, deadline)?;
        bilingual.ru_lines = lines;
        bilingual.ru_words = words;
    }
    drop(bitmap);

    Ok(OcrCaptureResult {
        cursor_x: cx,
        cursor_y: cy,
        bilingual,
        tooltip_detected,
        prematched,
    })
}

#[cfg(not(target_os = "windows"))]
pub fn capture_and_ocr_near_cursor(
    _catalog: Option<&pilot_core::market::MarketCatalog>,
    _overrides: &[pilot_core::ocr_overrides::OcrOverride],
    _cancel: &std::sync::atomic::AtomicBool,
) -> Result<OcrCaptureResult, String> {
    Err("OCR-сканер экрана работает только на Windows 10/11".into())
}

#[cfg(target_os = "windows")]
pub fn capture_foreground_hwnd() -> isize {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    unsafe { GetForegroundWindow().0 as isize }
}

#[cfg(not(target_os = "windows"))]
pub fn capture_foreground_hwnd() -> isize {
    0
}

#[cfg(target_os = "windows")]
pub fn force_focus_window(raw_hwnd: isize) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, SetForegroundWindow,
    };

    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let target = HWND(raw_hwnd as *mut core::ffi::c_void);
        let fg = GetForegroundWindow();
        let fg_tid = if !fg.is_invalid() {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        let cur_tid = GetCurrentThreadId();
        let attached =
            fg_tid != 0 && fg_tid != cur_tid && AttachThreadInput(fg_tid, cur_tid, true).as_bool();
        let _ = BringWindowToTop(target);
        let _ = SetForegroundWindow(target);
        let _ = SetFocus(Some(target));
        if attached {
            let _ = AttachThreadInput(fg_tid, cur_tid, false);
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn force_focus_window(_raw_hwnd: isize) {}

#[cfg(target_os = "windows")]
pub fn restore_foreground_window(raw_hwnd: isize) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow;

    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let target = HWND(raw_hwnd as *mut core::ffi::c_void);
        let _ = SetForegroundWindow(target);
    }
}

#[cfg(not(target_os = "windows"))]
pub fn restore_foreground_window(_raw_hwnd: isize) {}

#[cfg(target_os = "windows")]
pub fn show_window_no_activate(raw_hwnd: isize) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};

    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let target = HWND(raw_hwnd as *mut core::ffi::c_void);
        let _ = ShowWindow(target, SW_SHOWNOACTIVATE);
    }
}

#[cfg(not(target_os = "windows"))]
#[allow(dead_code)]
pub fn show_window_no_activate(_raw_hwnd: isize) {}

#[cfg(target_os = "windows")]
pub fn set_overlay_click_through(raw_hwnd: isize, click_through: bool, no_activate: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_NOACTIVATE,
        WS_EX_TRANSPARENT,
    };

    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let target = HWND(raw_hwnd as *mut core::ffi::c_void);
        let style = GetWindowLongPtrW(target, GWL_EXSTYLE);
        let ct_flags = (WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0) as isize;
        let na_flag = WS_EX_NOACTIVATE.0 as isize;
        let mut next = style;
        if click_through {
            next |= ct_flags;
        } else {
            next &= !ct_flags;
        }
        if no_activate {
            next |= na_flag;
        } else {
            next &= !na_flag;
        }
        if next != style {
            // Deliberately omit SetWindowPos(..., SWP_FRAMECHANGED): toggling
            // WS_EX_LAYERED / WS_EX_TRANSPARENT / WS_EX_NOACTIVATE takes effect
            // immediately for OS hit-testing & activation without triggering
            // WM_NCCALCSIZE / WM_NCPAINT blue-white frame flashes on Windows 11.
            SetWindowLongPtrW(target, GWL_EXSTYLE, next);
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn set_overlay_click_through(_raw_hwnd: isize, _click_through: bool, _no_activate: bool) {}

/// Suppresses or restores Windows 11 DWM 1px window border and rounded corner mask on frameless
/// transparent overlays. On Windows 10 (pre-22000) the attributes safely no-op.
#[cfg(target_os = "windows")]
pub fn set_window_borderless_dwm(raw_hwnd: isize, borderless: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWCP_DEFAULT, DWMWCP_DONOTROUND, DWMWA_BORDER_COLOR,
        DWMWA_COLOR_DEFAULT, DWMWA_COLOR_NONE, DWMWA_WINDOW_CORNER_PREFERENCE,
    };

    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let hwnd = HWND(raw_hwnd as *mut core::ffi::c_void);
        let corner = if borderless {
            DWMWCP_DONOTROUND
        } else {
            DWMWCP_DEFAULT
        };
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner as *const _ as *const core::ffi::c_void,
            std::mem::size_of_val(&corner) as u32,
        );
        let border_color: u32 = if borderless {
            DWMWA_COLOR_NONE
        } else {
            DWMWA_COLOR_DEFAULT
        };
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &border_color as *const _ as *const core::ffi::c_void,
            std::mem::size_of_val(&border_color) as u32,
        );
    }
}

#[cfg(not(target_os = "windows"))]
pub fn set_window_borderless_dwm(_raw_hwnd: isize, _borderless: bool) {}

#[cfg(target_os = "windows")]
pub fn set_window_bounds_no_activate(
    raw_hwnd: isize,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    topmost: bool,
    show: bool,
) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOOWNERZORDER,
        SWP_SHOWWINDOW,
    };

    if raw_hwnd == 0 {
        return;
    }
    unsafe {
        let target = HWND(raw_hwnd as *mut core::ffi::c_void);
        let insert_after = if topmost { HWND_TOPMOST } else { HWND_NOTOPMOST };
        let mut flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER;
        if show {
            flags |= SWP_SHOWWINDOW;
        }
        let _ = SetWindowPos(
            target,
            Some(insert_after),
            x,
            y,
            width.max(280) as i32,
            height.max(220) as i32,
            flags,
        );
    }
}

#[cfg(not(target_os = "windows"))]
pub fn set_window_bounds_no_activate(
    _raw_hwnd: isize,
    _x: i32,
    _y: i32,
    _width: u32,
    _height: u32,
    _topmost: bool,
    _show: bool,
) {}

#[cfg(target_os = "windows")]
pub fn get_active_keyboard_layout() -> String {
    use windows::Win32::UI::Input::KeyboardAndMouse::GetKeyboardLayout;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId, GUITHREADINFO,
    };

    unsafe {
        let mut gui = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        let target_hwnd = if GetGUIThreadInfo(0, &mut gui).is_ok() && !gui.hwndFocus.is_invalid() {
            gui.hwndFocus
        } else {
            GetForegroundWindow()
        };
        let tid = if !target_hwnd.is_invalid() {
            GetWindowThreadProcessId(target_hwnd, None)
        } else {
            0
        };
        let hkl = GetKeyboardLayout(tid);
        let primary = (hkl.0 as usize) & 0x3FF;
        match primary {
            0x19 => "RU".into(),
            0x09 => "EN".into(),
            0x22 => "UK".into(),
            0x07 => "DE".into(),
            _ => "EN".into(),
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn get_active_keyboard_layout() -> String {
    "RU".into()
}

#[cfg(target_os = "windows")]
pub fn cycle_window_keyboard_layout(main_raw_hwnd: isize) -> String {
    use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetGUIThreadInfo, PostMessageW, GUITHREADINFO, INPUTLANGCHANGE_FORWARD,
        WM_INPUTLANGCHANGEREQUEST,
    };

    unsafe {
        let mut gui = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        let target = if GetGUIThreadInfo(0, &mut gui).is_ok() && !gui.hwndFocus.is_invalid() {
            gui.hwndFocus
        } else {
            HWND(main_raw_hwnd as *mut core::ffi::c_void)
        };
        if !target.is_invalid() {
            let _ = PostMessageW(
                Some(target),
                WM_INPUTLANGCHANGEREQUEST,
                WPARAM(INPUTLANGCHANGE_FORWARD as usize),
                LPARAM(0),
            );
        }
    }
    std::thread::sleep(std::time::Duration::from_millis(30));
    get_active_keyboard_layout()
}

#[cfg(not(target_os = "windows"))]
pub fn cycle_window_keyboard_layout(_main_raw_hwnd: isize) -> String {
    "RU".into()
}

#[derive(Default)]
pub struct ExfilScan {
    pub lines: Vec<String>,
    pub bounds: Vec<(f32, f32)>,
}

#[cfg(target_os = "windows")]
impl ExfilScan {
    fn append_pass(
        &mut self,
        engine: &windows::Media::Ocr::OcrEngine,
        bitmap: &windows::Graphics::Imaging::SoftwareBitmap,
        cancel: &std::sync::atomic::AtomicBool,
        deadline: std::time::Instant,
    ) -> Result<(), String> {
        let result = recognize(engine, bitmap, cancel, deadline)?;
        for line in result.Lines().map_err(|e| format!("OCR Lines: {e}"))? {
            let Ok(raw) = line.Text() else { continue };
            let value = raw.to_string();
            let text = value.trim();
            if text.is_empty() || self.lines.iter().any(|s| s == text) { continue; }
            // The first word locates the row. O+O does not need per-word text or boxes.
            // Missing geometry cannot certify a raid clock above the panel.
            let bounds = line.Words().and_then(|words| words.GetAt(0)).and_then(|w| w.BoundingRect())
                .map(|r| (r.Y, r.Y + r.Height)).unwrap_or((0., f32::INFINITY));
            self.lines.push(text.to_owned());
            self.bounds.push(bounds);
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
pub fn ocr_exfil_quadrant_from_file(
    path: &std::path::Path,
    cancel: &std::sync::atomic::AtomicBool,
) -> Result<ExfilScan, String> {
    use pilot_core::exfil_ocr::MAX_SCREENSHOT_BYTES;
    use std::io::Read;
    use std::sync::atomic::Ordering;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Storage::Streams::DataWriter;

    if cancel.load(Ordering::Acquire) {
        return Err("OCR O+O отменён".into());
    }
    let deadline = std::time::Instant::now() + OCR_JOB_TIMEOUT;
    ensure_mta_alive()?;

    let file = std::fs::File::open(path).map_err(|e| format!("Чтение скриншота: {e}"))?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    if size > MAX_SCREENSHOT_BYTES as u64 { return Err("Скриншот больше 32 МиБ".into()); }
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(MAX_SCREENSHOT_BYTES as u64 + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    let (upscaled, up_w, up_h) =
        pilot_core::exfil_ocr::crop_and_preprocess_exfil_quadrant(&bytes)?;
    drop(bytes);

    let _runtime = RuntimeGuard::enter()?;

    let writer = DataWriter::new().map_err(|e| format!("DataWriter: {}", e))?;
    writer
        .WriteBytes(&upscaled)
        .map_err(|e| format!("WriteBytes: {}", e))?;
    drop(upscaled);
    let buffer = writer
        .DetachBuffer()
        .map_err(|e| format!("DetachBuffer: {}", e))?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
        &buffer,
        BitmapPixelFormat::Bgra8,
        up_w as i32,
        up_h as i32,
    )
    .map_err(|e| format!("SoftwareBitmap: {}", e))?;
    drop(buffer);
    drop(writer);

    let cache = cached_ocr_engines();
    let mut scan = ExfilScan::default();
    let mut ran_any = false;

    for engine in [cache.ru.as_ref(), cache.en.as_ref()].into_iter().flatten() {
        if cancel.load(Ordering::Acquire) {
            return Err("OCR O+O отменён".into());
        }
        match scan.append_pass(engine, &bitmap, cancel, deadline) {
            Ok(()) => ran_any = true,
            Err(_) if cancel.load(Ordering::Acquire) => return Err("OCR O+O отменён".into()),
            Err(_) => {}
        }
    }

    if !ran_any {
        if cancel.load(Ordering::Acquire) {
            return Err("OCR O+O отменён".into());
        }
        let engine = user_profile_ocr_engine()
            .map_err(|err| format!("Windows OCR недоступен: {err}"))?;
        scan.append_pass(&engine, &bitmap, cancel, deadline)?;
    }
    drop(bitmap);

    Ok(scan)
}

#[cfg(not(target_os = "windows"))]
pub fn ocr_exfil_quadrant_from_file(
    _path: &std::path::Path,
    _cancel: &std::sync::atomic::AtomicBool,
) -> Result<ExfilScan, String> {
    Err("O+O OCR скриншота работает только на Windows 10/11".into())
}
