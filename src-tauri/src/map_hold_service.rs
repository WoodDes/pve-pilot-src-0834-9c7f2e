//! Event-driven input listener (`WinAPI Raw Input RIDEV_INPUTSINK` + scoped `WH_MOUSE_LL`)
//! and window coordinator for v0.7.6 fullscreen transparent Map Mode.
//!
//! Keyboard Raw Input is registered ONLY when `MapMode` is active, Spotlight is closed,
//! the feature is enabled, and the main window is visible & unminimized.
//! `WH_MOUSE_LL` is installed STRICTLY ONLY during passive `HoldPhase::Viewing` (and for at
//! most 600 ms until the swallowed activation click's matching button-up arrives), so normal
//! raid gameplay runs with 0 mouse hooks and 0 wakeups.

use crate::SafeLock;
use pilot_core::map_hold::{HoldAction, HoldConfig, HoldEvent, HoldPhase, MapHoldMachine, MapPinButton};
use pilot_core::storage::WindowBounds;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapHoldOriginRect {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
    pub width: f64,
    pub height: f64,
    pub target_width: f64,
    pub target_height: f64,
    pub dx: f64,
    pub dy: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapHoldStatePayload {
    pub phase: &'static str,
    pub scan_code: u16,
    pub pin_button: MapPinButton,
    pub origin_rect: Option<MapHoldOriginRect>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MapHoldSavedWindow {
    pub mini_bounds: WindowBounds,
    pub was_click_through: bool,
    pub was_always_on_top: bool,
    pub prev_foreground_hwnd: isize,
    pub is_interactive: bool,
    pub is_pinned: bool,
    pub origin_rect: Option<MapHoldOriginRect>,
    pub collapsing: bool,
}

pub fn phase_str(phase: HoldPhase) -> &'static str {
    match phase {
        HoldPhase::Viewing => "viewing",
        HoldPhase::Interactive => "interactive",
        HoldPhase::Pinned => "pinned",
        HoldPhase::Idle | HoldPhase::Pending => "idle",
    }
}

pub fn compute_fullscreen_bounds(mon_x: i32, mon_y: i32, mon_w: u32, mon_h: u32) -> WindowBounds {
    WindowBounds {
        x: mon_x,
        y: mon_y,
        width: mon_w.max(280),
        height: mon_h.max(220),
    }
}

/// Clamps mini-map physical bounds strictly inside the monitor so it never overflows screen edges.
pub fn clamp_mini_bounds_to_monitor(mini: &WindowBounds, full: &WindowBounds) -> WindowBounds {
    let max_w = full.width.max(280);
    let max_h = full.height.max(220);
    let width = mini.width.clamp(280, max_w);
    let height = mini.height.clamp(220, max_h);
    let max_x = full.x + (max_w as i32 - width as i32);
    let max_y = full.y + (max_h as i32 - height as i32);
    let x = mini.x.clamp(full.x, max_x.max(full.x));
    let y = mini.y.clamp(full.y, max_y.max(full.y));
    WindowBounds { x, y, width, height }
}

/// Computes the physical screen `(left, top, right, bottom)` rectangle for unlocked mini-map hit-testing.
pub fn mini_hit_rect_on_screen(mini: &WindowBounds, full: &WindowBounds) -> (i32, i32, i32, i32) {
    let clamped = clamp_mini_bounds_to_monitor(mini, full);
    (
        clamped.x,
        clamped.y,
        clamped.x + clamped.width as i32,
        clamped.y + clamped.height as i32,
    )
}

/// Returns `true` when physical screen coordinate `(x, y)` lies inside `[left, right) x [top, bottom)`.
pub fn point_in_screen_rect(x: i32, y: i32, rect: (i32, i32, i32, i32)) -> bool {
    let (left, top, right, bottom) = rect;
    x >= left && x < right && y >= top && y < bottom
}

pub fn compute_origin_rect(
    mini: &WindowBounds,
    full: &WindowBounds,
    scale_factor: f64,
) -> MapHoldOriginRect {
    let scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    let target_width = (full.width as f64 / scale).max(1.0);
    let target_height = (full.height as f64 / scale).max(1.0);
    let width = (mini.width as f64 / scale).clamp(1.0, target_width);
    let height = (mini.height as f64 / scale).clamp(1.0, target_height);
    let left = ((mini.x - full.x) as f64 / scale).clamp(0.0, (target_width - width).max(0.0));
    let top = ((mini.y - full.y) as f64 / scale).clamp(0.0, (target_height - height).max(0.0));
    let right = (target_width - left - width).max(0.0);
    let bottom = (target_height - top - height).max(0.0);
    let dx = (left + width * 0.5) - (target_width * 0.5);
    let dy = (top + height * 0.5) - (target_height * 0.5);
    MapHoldOriginRect {
        top,
        right,
        bottom,
        left,
        width,
        height,
        target_width,
        target_height,
        dx,
        dy,
    }
}

const RI_KEY_E0: u16 = 0x0002;
const RI_KEY_E1: u16 = 0x0004;

/// Normalizes a Win32 Raw Keyboard `(make_code, flags)` pair into a PS/2 set-1 scancode.
/// Extended keys carry `0xE000`; `E1` sequences (Pause) and overrun bytes (`0x00`/`0xFF`) are ignored.
pub fn normalize_raw_scan(make_code: u16, flags: u16) -> Option<u16> {
    if (flags & RI_KEY_E1) != 0 {
        return None;
    }
    let code = make_code & 0x7F;
    if make_code == 0 || make_code >= 0xFF || code == 0 {
        return None;
    }
    if (flags & RI_KEY_E0) != 0 {
        Some(0xE000 | code)
    } else {
        Some(code)
    }
}

pub struct MapHoldService {
    collapse_epoch: Arc<AtomicU64>,
    shared_context_ok: Arc<AtomicBool>,
    mini_hit_rect: Arc<Mutex<Option<(i32, i32, i32, i32)>>>,
    stopped: Arc<AtomicBool>,
    #[cfg(target_os = "windows")]
    hwnd_raw: AtomicIsize,
    #[cfg(target_os = "windows")]
    thread: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl MapHoldService {
    pub fn start(
        app: AppHandle,
        initial_config: HoldConfig,
        initial_context_ok: bool,
        main_hwnd: isize,
    ) -> Arc<Self> {
        let collapse_epoch = Arc::new(AtomicU64::new(1));
        let shared_context_ok = Arc::new(AtomicBool::new(initial_context_ok));
        let mini_hit_rect = Arc::new(Mutex::new(None));
        let stopped = Arc::new(AtomicBool::new(false));

        #[cfg(target_os = "windows")]
        let (hwnd_raw, thread) = {
            let handle_opt = win_raw::spawn_input_thread(
                app,
                initial_config,
                initial_context_ok,
                main_hwnd,
                Arc::clone(&collapse_epoch),
                Arc::clone(&shared_context_ok),
                Arc::clone(&mini_hit_rect),
            );
            match handle_opt {
                Some((hwnd, join)) => (AtomicIsize::new(hwnd), Mutex::new(Some(join))),
                None => (AtomicIsize::new(0), Mutex::new(None)),
            }
        };

        #[cfg(not(target_os = "windows"))]
        let _ = (app, initial_config, main_hwnd);

        Arc::new(Self {
            collapse_epoch,
            shared_context_ok,
            mini_hit_rect,
            stopped,
            #[cfg(target_os = "windows")]
            hwnd_raw,
            #[cfg(target_os = "windows")]
            thread,
        })
    }

    pub fn current_epoch(&self) -> u64 {
        self.collapse_epoch.load(Ordering::Acquire)
    }

    /// Invalidates any pending `Expand` / `Pin` callbacks already queued for the main thread.
    pub fn invalidate_pending(&self) -> u64 {
        self.collapse_epoch.fetch_add(1, Ordering::AcqRel) + 1
    }

    pub fn update_config(&self, config: HoldConfig) {
        if self.stopped.load(Ordering::Acquire) {
            return;
        }
        #[cfg(target_os = "windows")]
        win_raw::post_update_config(self.hwnd_raw.load(Ordering::Acquire), config);
        #[cfg(not(target_os = "windows"))]
        let _ = config;
    }

    pub fn sync_context(&self, context_ok: bool) {
        self.shared_context_ok.store(context_ok, Ordering::Release);
        if self.stopped.load(Ordering::Acquire) {
            return;
        }
        #[cfg(target_os = "windows")]
        win_raw::post_sync_context(self.hwnd_raw.load(Ordering::Acquire), context_ok);
    }

    pub fn sync_from_app(
        &self,
        app: &AppHandle,
        settings: &pilot_core::storage::AppSettings,
        spotlight_open: bool,
    ) {
        let context_ok = compute_context_ok(app, settings, spotlight_open);
        self.sync_context(context_ok);
    }

    /// Enables or disables dynamic cursor-in-rect click-through for unlocked Map Mode mini-card
    /// without using GDI `SetWindowRgn` (which causes Windows 11 DWM frame flashes).
    pub fn sync_mini_hit_test(&self, rect: Option<(i32, i32, i32, i32)>) {
        *self.mini_hit_rect.lock_safe() = rect;
        if self.stopped.load(Ordering::Acquire) {
            return;
        }
        #[cfg(target_os = "windows")]
        win_raw::post_sync_mini_hittest(self.hwnd_raw.load(Ordering::Acquire));
    }

    pub fn is_running(&self) -> bool {
        #[cfg(target_os = "windows")]
        {
            !self.stopped.load(Ordering::Acquire) && self.hwnd_raw.load(Ordering::Acquire) != 0
        }
        #[cfg(not(target_os = "windows"))]
        {
            false
        }
    }

    pub fn request_pin(&self) {
        if self.stopped.load(Ordering::Acquire) {
            return;
        }
        #[cfg(target_os = "windows")]
        win_raw::post_pin_hold(self.hwnd_raw.load(Ordering::Acquire));
    }

    pub fn request_exit(&self) {
        self.invalidate_pending();
        if self.stopped.load(Ordering::Acquire) {
            return;
        }
        #[cfg(target_os = "windows")]
        win_raw::post_exit_hold(self.hwnd_raw.load(Ordering::Acquire));
    }

    pub fn stop(&self) {
        if self.stopped.swap(true, Ordering::AcqRel) {
            return;
        }
        self.invalidate_pending();
        self.shared_context_ok.store(false, Ordering::Release);
        *self.mini_hit_rect.lock_safe() = None;
        #[cfg(target_os = "windows")]
        {
            let raw = self.hwnd_raw.swap(0, Ordering::AcqRel);
            win_raw::post_stop(raw);
            let handle = self.thread.lock_safe().take();
            if let Some(join) = handle {
                let _ = join.join();
            }
        }
    }
}

impl Drop for MapHoldService {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Result of feeding one `WindowEvent::Resized` into [`ResizeThrottle`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ResizeDecision {
    /// Run `sync_map_hold` immediately (leading edge of a new burst).
    Immediate,
    /// Coalesce rapid resize events: one trailing task should sleep `remaining`
    /// and then call [`ResizeThrottle::complete_trailing`] with this `token`.
    Scheduled { remaining: Duration, token: u64 },
    /// Same window size as the previous event: nothing to sync.
    Ignore,
}

/// Deduplicates identical resize sizes and throttles `Resized -> sync_map_hold`
/// bursts to one leading sync plus at most one trailing sync per window.
#[derive(Debug)]
pub(crate) struct ResizeThrottle {
    window: Duration,
    last_size: Option<(u32, u32)>,
    last_sync_at: Option<Instant>,
    trailing_token: Option<u64>,
    next_token: u64,
}

impl Default for ResizeThrottle {
    fn default() -> Self {
        Self::with_window(Duration::from_millis(50))
    }
}

impl ResizeThrottle {
    pub(crate) fn with_window(window: Duration) -> Self {
        Self {
            window,
            last_size: None,
            last_sync_at: None,
            trailing_token: None,
            next_token: 0,
        }
    }

    /// Forget dedup/cooldown state (used when the minimized state changes).
    pub(crate) fn reset(&mut self) {
        self.last_size = None;
        self.last_sync_at = None;
        self.trailing_token = None;
        self.next_token = self.next_token.wrapping_add(1);
    }

    pub(crate) fn on_resized(&mut self, width: u32, height: u32, now: Instant) -> ResizeDecision {
        let size = (width, height);
        if self.last_size == Some(size) {
            return ResizeDecision::Ignore;
        }
        self.last_size = Some(size);
        if let Some(last) = self.last_sync_at {
            let elapsed = now.saturating_duration_since(last);
            if elapsed < self.window {
                // Only one trailing timer needs to exist per cooldown window;
                // subsequent resize events only advance `last_size`.
                if self.trailing_token.is_some() {
                    return ResizeDecision::Ignore;
                }
                let remaining = self.window - elapsed;
                self.next_token = self.next_token.wrapping_add(1);
                let token = self.next_token;
                self.trailing_token = Some(token);
                return ResizeDecision::Scheduled { remaining, token };
            }
        }
        self.trailing_token = None;
        self.next_token = self.next_token.wrapping_add(1);
        self.last_sync_at = Some(now);
        ResizeDecision::Immediate
    }

    /// Returns true exactly once for the latest scheduled trailing sync whose
    /// deadline has passed; stale tokens from superseded events return false.
    pub(crate) fn complete_trailing(&mut self, token: u64, now: Instant) -> bool {
        if self.trailing_token != Some(token) {
            return false;
        }
        self.trailing_token = None;
        self.last_sync_at = Some(now);
        true
    }
}

pub fn compute_context_ok(
    app: &AppHandle,
    settings: &pilot_core::storage::AppSettings,
    spotlight_open: bool,
) -> bool {
    if !settings.map_hold_enabled || !settings.map_mode || spotlight_open {
        return false;
    }
    let Some(win) = app.get_webview_window("main") else {
        return false;
    };
    win.is_visible().unwrap_or(false) && !win.is_minimized().unwrap_or(false)
}

pub fn emit_hold_state_raw(
    app: &AppHandle,
    phase: &'static str,
    config: HoldConfig,
    origin_rect: Option<MapHoldOriginRect>,
) {
    let _ = app.emit(
        "ui:map-hold-state",
        MapHoldStatePayload {
            phase,
            scan_code: config.scan_code,
            pin_button: config.pin_button,
            origin_rect,
        },
    );
}

pub fn emit_hold_state(
    app: &AppHandle,
    phase: HoldPhase,
    config: HoldConfig,
    origin_rect: Option<MapHoldOriginRect>,
) {
    emit_hold_state_raw(app, phase_str(phase), config, origin_rect);
}

pub fn monitor_bounds_and_scale(win: &tauri::WebviewWindow) -> Option<(WindowBounds, f64)> {
    let mon = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())?;
    let pos = mon.position();
    let size = mon.size();
    let scale = mon.scale_factor();
    let safe_scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    Some((
        compute_fullscreen_bounds(pos.x, pos.y, size.width, size.height),
        safe_scale,
    ))
}

fn current_clamped_mini_and_origin(
    state: &crate::AppState,
    win: &tauri::WebviewWindow,
    settings: &pilot_core::storage::AppSettings,
) -> (WindowBounds, Option<(WindowBounds, f64)>, Option<MapHoldOriginRect>) {
    let mon_info = monitor_bounds_and_scale(win);
    let raw_mini = state
        .map_mini_bounds
        .lock_safe()
        .clone()
        .or_else(|| settings.map_mode_window_bounds.clone())
        .unwrap_or_else(|| crate::default_map_mode_bounds(win));
    if let Some((ref full, scale)) = mon_info {
        let clamped = clamp_mini_bounds_to_monitor(&raw_mini, full);
        let origin = compute_origin_rect(&clamped, full, scale);
        (clamped, mon_info, Some(origin))
    } else {
        (raw_mini, None, None)
    }
}

fn prepare_hold_on_main(app: &AppHandle, epoch: u64) {
    let state = app.state::<crate::AppState>();
    if state.map_hold.current_epoch() != epoch {
        return;
    }
    let settings = state.storage.settings_snapshot();
    let spotlight_open = state.spotlight_saved.lock_safe().is_some();
    if !compute_context_ok(app, &settings, spotlight_open) {
        return;
    }
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    {
        let guard = state.map_hold_saved.lock_safe();
        if let Some(ref saved) = *guard {
            let _ = app.emit("ui:map-hold-prepare", saved.origin_rect);
            return;
        }
    }
    let (_, _, origin) = current_clamped_mini_and_origin(state.inner(), &win, &settings);
    let _ = app.emit("ui:map-hold-prepare", origin);
}

fn dispatch_prepare_hold(app: &AppHandle, epoch: u64, active: bool) {
    let app_clone = app.clone();
    let _ = app.run_on_main_thread(move || {
        if active {
            prepare_hold_on_main(&app_clone, epoch);
        } else {
            let _ = app_clone.emit("ui:map-hold-prepare", Option::<MapHoldOriginRect>::None);
        }
    });
}

fn window_matches_bounds(win: &tauri::WebviewWindow, target: &WindowBounds) -> bool {
    let Ok(pos) = win.outer_position() else { return false };
    let Ok(size) = win.outer_size() else { return false };
    pos.x == target.x && pos.y == target.y && size.width == target.width && size.height == target.height
}

pub fn collapse_window_if_expanded(
    app: &AppHandle,
    restore_focus: bool,
    config: HoldConfig,
) -> Option<WindowBounds> {
    let state = app.state::<crate::AppState>();
    state.map_hold.invalidate_pending();
    let saved = state.map_hold_saved.lock_safe().take()?;
    let mini = saved.mini_bounds.clone();

    if let Some(win) = app.get_webview_window("main") {
        let minimized = win.is_minimized().unwrap_or(false);
        let visible = win.is_visible().unwrap_or(false);
        // Zero SetWindowPos and zero SetWindowRgn in fullscreen Map Mode: restoring click_through
        // atomically updates GWL_EXSTYLE & dynamic mini-card hit-testing.
        let _ = crate::set_click_through_internal(app, state.inner(), saved.was_click_through);
        if minimized {
            crate::save_bounds(&state.storage, saved.mini_bounds.clone());
            let _ = win.set_always_on_top(saved.was_always_on_top);
        }

        if restore_focus
            && saved.is_interactive
            && visible
            && !minimized
            && saved.prev_foreground_hwnd != 0
        {
            #[cfg(target_os = "windows")]
            let own_hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
            #[cfg(not(target_os = "windows"))]
            let own_hwnd = 0isize;
            if saved.prev_foreground_hwnd != own_hwnd {
                crate::restore_foreground_window(saved.prev_foreground_hwnd);
            }
        }
    }

    emit_hold_state_raw(app, "idle", config, None);
    Some(mini)
}

pub fn begin_animated_collapse(
    app: &AppHandle,
    epoch: u64,
    restore_focus: bool,
    config: HoldConfig,
) {
    let state = app.state::<crate::AppState>();
    if state.map_hold.current_epoch() != epoch {
        return;
    }
    let settings = state.storage.settings_snapshot();
    let spotlight_open = state.spotlight_saved.lock_safe().is_some();
    let context_ok = compute_context_ok(app, &settings, spotlight_open);
    let Some(win) = app.get_webview_window("main") else {
        let _ = collapse_window_if_expanded(app, false, config);
        return;
    };
    let visible = win.is_visible().unwrap_or(false);
    let minimized = win.is_minimized().unwrap_or(false);
    if !context_ok || !visible || minimized {
        let _ = collapse_window_if_expanded(app, false, config);
        return;
    }

    let (origin_rect, prev_fg, was_interactive) = {
        let mut guard = state.map_hold_saved.lock_safe();
        let Some(ref mut saved) = *guard else {
            drop(guard);
            emit_hold_state_raw(app, "idle", config, None);
            return;
        };
        saved.collapsing = true;
        (saved.origin_rect, saved.prev_foreground_hwnd, saved.is_interactive)
    };

    // Zero-delay gameplay return: re-enable click-through immediately and restore game focus
    // (only when Pilot had taken focus in Interactive/Pinned) before the 350 ms visual shrink.
    let _ = crate::set_click_through_internal(app, state.inner(), true);
    #[cfg(target_os = "windows")]
    let own_hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let own_hwnd = 0isize;
    if restore_focus && was_interactive && prev_fg != 0 && prev_fg != own_hwnd {
        crate::restore_foreground_window(prev_fg);
    }

    emit_hold_state_raw(app, "collapsing", config, origin_rect);

    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        let app_for_main = app_clone.clone();
        let _ = app_clone.run_on_main_thread(move || {
            finalize_animated_collapse(&app_for_main, epoch, config);
        });
    });
}

fn finalize_animated_collapse(app: &AppHandle, epoch: u64, config: HoldConfig) {
    let state = app.state::<crate::AppState>();
    if state.map_hold.current_epoch() != epoch {
        return;
    }
    let Some(saved) = state.map_hold_saved.lock_safe().take() else {
        emit_hold_state_raw(app, "idle", config, None);
        return;
    };
    if let Some(win) = app.get_webview_window("main") {
        let minimized = win.is_minimized().unwrap_or(false);
        if minimized {
            crate::save_bounds(&state.storage, saved.mini_bounds.clone());
            let _ = win.set_always_on_top(saved.was_always_on_top);
        }
        // Restores click-through & dynamic mini-card hit-testing when unlocked — 0 SetWindowPos, 0 SetWindowRgn.
        let _ = crate::set_click_through_internal(app, state.inner(), saved.was_click_through);
    }
    emit_hold_state_raw(app, "idle", config, None);
}

fn expand_window_on_main(app: &AppHandle, epoch: u64, config: HoldConfig) {
    let state = app.state::<crate::AppState>();
    if state.map_hold.current_epoch() != epoch {
        return;
    }
    let settings = state.storage.settings_snapshot();
    let spotlight_open = state.spotlight_saved.lock_safe().is_some();
    if !compute_context_ok(app, &settings, spotlight_open) {
        state.map_hold.sync_context(false);
        return;
    }
    let Some(win) = app.get_webview_window("main") else {
        state.map_hold.sync_context(false);
        return;
    };

    #[cfg(target_os = "windows")]
    let own_hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let own_hwnd = 0isize;

    let (clamped_mini, mon_info, computed_origin) =
        current_clamped_mini_and_origin(state.inner(), &win, &settings);

    let origin_rect = {
        let mut guard = state.map_hold_saved.lock_safe();
        if let Some(ref mut saved) = *guard {
            saved.collapsing = false;
            saved.is_interactive = false;
            saved.is_pinned = false;
            saved.mini_bounds = clamped_mini.clone();
            saved.origin_rect = computed_origin;
            computed_origin
        } else {
            let was_click_through = *state.click_through.lock_safe();
            let fg = crate::capture_foreground_hwnd();
            let prev_foreground_hwnd = if fg != own_hwnd { fg } else { 0 };
            *guard = Some(MapHoldSavedWindow {
                mini_bounds: clamped_mini.clone(),
                was_click_through,
                was_always_on_top: true,
                prev_foreground_hwnd,
                is_interactive: false,
                is_pinned: false,
                origin_rect: computed_origin,
                collapsing: false,
            });
            computed_origin
        }
    };

    // Fullscreen Map Mode window is already at monitor bounds — skip SetWindowPos unless mismatched.
    if let Some((target, _)) = mon_info {
        if !window_matches_bounds(&win, &target) {
            #[cfg(target_os = "windows")]
            {
                if own_hwnd != 0 {
                    crate::ocr_service::set_window_bounds_no_activate(
                        own_hwnd,
                        target.x,
                        target.y,
                        target.width,
                        target.height,
                        true,
                        false,
                    );
                } else {
                    crate::apply_physical_bounds(&win, &target);
                }
            }
            #[cfg(not(target_os = "windows"))]
            crate::apply_physical_bounds(&win, &target);
        }
    }

    // Passive Viewing: keep click-through & WS_EX_NOACTIVATE ON so EFT keeps focus, cursor, and F11!
    // Disables dynamic mini-card hit-testing via sync_map_mode_hit_test inside set_click_through_internal.
    let _ = crate::set_click_through_internal(app, state.inner(), true);
    emit_hold_state(app, HoldPhase::Viewing, config, origin_rect);
}

fn activate_interactive_on_main(app: &AppHandle, epoch: u64, config: HoldConfig) {
    let state = app.state::<crate::AppState>();
    if state.map_hold.current_epoch() != epoch {
        return;
    }
    if state.map_hold_saved.lock_safe().is_none() {
        expand_window_on_main(app, epoch, config);
        if state.map_hold_saved.lock_safe().is_none() {
            return;
        }
    }
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    #[cfg(target_os = "windows")]
    let own_hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let own_hwnd = 0isize;

    let origin_rect = {
        let mut guard = state.map_hold_saved.lock_safe();
        let Some(ref mut saved) = *guard else {
            return;
        };
        if saved.prev_foreground_hwnd == 0 {
            let fg = crate::capture_foreground_hwnd();
            if fg != 0 && fg != own_hwnd {
                saved.prev_foreground_hwnd = fg;
            }
        }
        saved.is_interactive = true;
        saved.collapsing = false;
        saved.origin_rect
    };

    // Swallowed activation click switches overlay to interactive cursor/wheel/drag while H is held.
    let _ = crate::set_click_through_internal(app, state.inner(), false);
    #[cfg(target_os = "windows")]
    if own_hwnd != 0 {
        crate::force_focus_window(own_hwnd);
    }
    let _ = win.set_focus();
    emit_hold_state(app, HoldPhase::Interactive, config, origin_rect);
}

pub fn pin_window_on_main(app: &AppHandle, epoch: u64, config: HoldConfig) {
    let state = app.state::<crate::AppState>();
    if state.map_hold.current_epoch() != epoch {
        return;
    }
    if state.map_hold_saved.lock_safe().is_none() {
        expand_window_on_main(app, epoch, config);
        if state.map_hold_saved.lock_safe().is_none() {
            return;
        }
    }
    let origin_rect = {
        let mut guard = state.map_hold_saved.lock_safe();
        let Some(ref mut saved) = *guard else {
            return;
        };
        saved.is_interactive = true;
        saved.is_pinned = true;
        saved.collapsing = false;
        saved.origin_rect
    };
    if let Some(win) = app.get_webview_window("main") {
        let _ = crate::set_click_through_internal(app, state.inner(), false);
        #[cfg(target_os = "windows")]
        {
            if let Ok(hwnd) = win.hwnd() {
                crate::force_focus_window(hwnd.0 as isize);
            }
        }
        let _ = win.set_focus();
    }
    emit_hold_state(app, HoldPhase::Pinned, config, origin_rect);
}

pub fn dispatch_hold_action(
    app: &AppHandle,
    epoch: u64,
    action: HoldAction,
    config: HoldConfig,
) {
    let app_clone = app.clone();
    let _ = app.run_on_main_thread(move || match action {
        HoldAction::Expand => expand_window_on_main(&app_clone, epoch, config),
        HoldAction::ActivateInteractive => activate_interactive_on_main(&app_clone, epoch, config),
        HoldAction::Pin => pin_window_on_main(&app_clone, epoch, config),
        HoldAction::Collapse { .. } => {
            begin_animated_collapse(&app_clone, epoch, true, config);
        }
    });
}

#[cfg(target_os = "windows")]
mod win_raw {
    use super::*;
    use pilot_core::map_hold::{ESCAPE_SCAN, HoldOutcome};
    use std::ffi::c_void;
    use std::sync::mpsc;
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, MapVirtualKeyW, MAP_VIRTUAL_KEY_TYPE, VK_CONTROL, VK_MENU, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW,
        GetMessageW, GetWindowLongPtrW, IsIconic, IsWindowVisible, KillTimer, PostMessageW,
        PostQuitMessage, RegisterClassExW, SetTimer, SetWindowLongPtrW, SetWindowsHookExW,
        TranslateMessage, UnhookWindowsHookEx, UnregisterClassW, GWLP_USERDATA, HHOOK,
        HWND_MESSAGE, MSG, MSLLHOOKSTRUCT, WH_MOUSE_LL, WINDOW_EX_STYLE, WINDOW_STYLE, WM_APP,
        WM_DESTROY, WM_INPUT, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_RBUTTONDOWN, WM_RBUTTONUP,
        WM_TIMER, WNDCLASSEXW,
    };

    const WM_APP_UPDATE_CONFIG: u32 = WM_APP + 1;
    const WM_APP_SYNC_CONTEXT: u32 = WM_APP + 2;
    const WM_APP_EXIT_HOLD: u32 = WM_APP + 3;
    const WM_APP_STOP: u32 = WM_APP + 4;
    const WM_APP_PIN_HOLD: u32 = WM_APP + 5;
    const WM_APP_MOUSE_ACTIVATE: u32 = WM_APP + 6;
    const WM_APP_UNHOOK_MOUSE: u32 = WM_APP + 7;
    const WM_APP_SYNC_MINI_HITTEST: u32 = WM_APP + 8;

    const TIMER_THRESHOLD_ID: usize = 1;
    const TIMER_WATCHDOG_ID: usize = 2;
    const TIMER_HOOK_CLEANUP_ID: usize = 3;
    const WATCHDOG_INTERVAL_MS: u32 = 250;
    const HOOK_UP_CLEANUP_MS: u32 = 600;

    const RID_INPUT: u32 = 0x10000003;
    const RIM_TYPEMOUSE: u32 = 0;
    const RIM_TYPEKEYBOARD: u32 = 1;
    const RIDEV_REMOVE: u32 = 0x00000001;
    const RIDEV_INPUTSINK: u32 = 0x00000100;
    const RI_KEY_BREAK: u16 = 0x0001;
    const MAPVK_VSC_TO_VK_EX: MAP_VIRTUAL_KEY_TYPE = MAP_VIRTUAL_KEY_TYPE(3);

    static CLASS_SEQ: AtomicU64 = AtomicU64::new(1);
    static HOOK_TARGET_HWND: AtomicIsize = AtomicIsize::new(0);
    // 0 = disarmed, 1 = watch Left down, 2 = watch Right down
    static HOOK_WATCH_BUTTON: AtomicU8 = AtomicU8::new(0);
    // 0 = none, or WM_LBUTTONUP / WM_RBUTTONUP waiting to be swallowed after DOWN
    static HOOK_SWALLOW_UP_MSG: AtomicU32 = AtomicU32::new(0);

    unsafe extern "system" fn mouse_ll_proc(
        ncode: i32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if ncode < 0 {
            return CallNextHookEx(None, ncode, wparam, lparam);
        }
        let msg = wparam.0 as u32;
        let swallow_up = HOOK_SWALLOW_UP_MSG.load(Ordering::Acquire);
        if swallow_up != 0 && msg == swallow_up {
            HOOK_SWALLOW_UP_MSG.store(0, Ordering::Release);
            let target = HOOK_TARGET_HWND.load(Ordering::Acquire);
            if target != 0 {
                let _ = PostMessageW(
                    Some(HWND(target as *mut c_void)),
                    WM_APP_UNHOOK_MOUSE,
                    WPARAM(0),
                    LPARAM(0),
                );
            }
            return LRESULT(1);
        }

        let watch = HOOK_WATCH_BUTTON.load(Ordering::Acquire);
        if watch == 0 {
            return CallNextHookEx(None, ncode, wparam, lparam);
        }
        let expected_down = if watch == 1 { WM_LBUTTONDOWN } else { WM_RBUTTONDOWN };
        if msg != expected_down {
            return CallNextHookEx(None, ncode, wparam, lparam);
        }

        // Ignore injected/synthetic events (LLMHF_INJECTED = 0x01).
        if lparam.0 != 0 {
            let info = &*(lparam.0 as *const MSLLHOOKSTRUCT);
            if (info.flags & 0x01) != 0 {
                return CallNextHookEx(None, ncode, wparam, lparam);
            }
        }

        HOOK_WATCH_BUTTON.store(0, Ordering::Release);
        let up_msg = if watch == 1 { WM_LBUTTONUP } else { WM_RBUTTONUP };
        HOOK_SWALLOW_UP_MSG.store(up_msg, Ordering::Release);
        let target = HOOK_TARGET_HWND.load(Ordering::Acquire);
        if target != 0 {
            let _ = PostMessageW(
                Some(HWND(target as *mut c_void)),
                WM_APP_MOUSE_ACTIVATE,
                WPARAM(watch as usize),
                LPARAM(0),
            );
        }
        // Consume WM_*BUTTONDOWN so zero clicks reach EFT or background apps!
        LRESULT(1)
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub(super) struct RawInputDevice {
        pub us_usage_page: u16,
        pub us_usage: u16,
        pub dw_flags: u32,
        pub hwnd_target: isize,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub(super) struct RawInputHeader {
        pub dw_type: u32,
        pub dw_size: u32,
        pub h_device: isize,
        pub w_param: usize,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub(super) struct RawKeyboard {
        pub make_code: u16,
        pub flags: u16,
        pub reserved: u16,
        pub v_key: u16,
        pub message: u32,
        pub extra_information: u32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn RegisterRawInputDevices(
            p_raw_input_devices: *const RawInputDevice,
            ui_num_devices: u32,
            cb_size: u32,
        ) -> i32;
        fn GetRawInputData(
            h_raw_input: isize,
            ui_command: u32,
            p_data: *mut c_void,
            pcb_size: *mut u32,
            cb_size_header: u32,
        ) -> u32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(lp_module_name: *const u16) -> isize;
    }

    #[repr(C, align(8))]
    struct RawInputBuffer([u8; 64]);

    struct ThreadState {
        app: AppHandle,
        hwnd: HWND,
        main_hwnd: isize,
        collapse_epoch: Arc<AtomicU64>,
        shared_context_ok: Arc<AtomicBool>,
        mini_hit_rect: Arc<Mutex<Option<(i32, i32, i32, i32)>>>,
        machine: MapHoldMachine,
        kbd_registered: bool,
        mouse_raw_registered: bool,
        mini_hit_inside: Option<bool>,
        mouse_hook: Option<HHOOK>,
        hook_cleanup_timer_on: bool,
        threshold_timer_on: bool,
        watchdog_timer_on: bool,
    }

    fn modifier_state() -> (bool, bool, bool) {
        unsafe {
            let ctrl = (GetAsyncKeyState(VK_CONTROL.0 as i32) as u16 & 0x8000) != 0;
            let alt = (GetAsyncKeyState(VK_MENU.0 as i32) as u16 & 0x8000) != 0;
            let shift = (GetAsyncKeyState(VK_SHIFT.0 as i32) as u16 & 0x8000) != 0;
            (ctrl, alt, shift)
        }
    }

    fn is_modifier_scan(scan: u16) -> bool {
        matches!(scan, 0x1D | 0x2A | 0x36 | 0x38 | 0xE01D | 0xE038)
    }

    fn is_scan_physically_down(scan: u16, fallback: bool) -> bool {
        if scan == 0 {
            return false;
        }
        unsafe {
            let vk = MapVirtualKeyW(scan as u32, MAPVK_VSC_TO_VK_EX);
            if vk == 0 {
                return fallback;
            }
            (GetAsyncKeyState(vk as i32) as u16 & 0x8000) != 0
        }
    }

    fn is_main_window_visible(main_hwnd: isize, shared_ok: bool) -> bool {
        if !shared_ok {
            return false;
        }
        if main_hwnd == 0 {
            return true;
        }
        unsafe {
            let hwnd = HWND(main_hwnd as *mut c_void);
            IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool()
        }
    }

    fn set_raw_device(hwnd: HWND, usage: u16, enable: bool) -> bool {
        let dev = RawInputDevice {
            us_usage_page: 0x01,
            us_usage: usage,
            dw_flags: if enable { RIDEV_INPUTSINK } else { RIDEV_REMOVE },
            // RIDEV_REMOVE requires NULL target HWND per Win32 spec.
            hwnd_target: if enable { hwnd.0 as isize } else { 0 },
        };
        unsafe {
            RegisterRawInputDevices(&dev, 1, std::mem::size_of::<RawInputDevice>() as u32) != 0
        }
    }

    impl ThreadState {
        fn unhook_mouse_now(&mut self) {
            HOOK_WATCH_BUTTON.store(0, Ordering::Release);
            HOOK_SWALLOW_UP_MSG.store(0, Ordering::Release);
            if self.hook_cleanup_timer_on {
                unsafe {
                    let _ = KillTimer(Some(self.hwnd), TIMER_HOOK_CLEANUP_ID);
                }
                self.hook_cleanup_timer_on = false;
            }
            if let Some(hhook) = self.mouse_hook.take() {
                unsafe {
                    let _ = UnhookWindowsHookEx(hhook);
                }
            }
        }

        fn evaluate_mini_hit_cursor(&mut self, rect: (i32, i32, i32, i32)) {
            if self.main_hwnd == 0 {
                return;
            }
            let (cx, cy) = crate::ocr_service::get_cursor_screen_pos();
            let inside = point_in_screen_rect(cx, cy, rect);
            if self.mini_hit_inside != Some(inside) {
                self.mini_hit_inside = Some(inside);
                crate::ocr_service::set_overlay_click_through(self.main_hwnd, !inside, !inside);
            }
        }

        fn sync_mini_hit_test(&mut self) {
            let phase = self.machine.phase();
            let rect = *self.mini_hit_rect.lock_safe();
            let want_mouse_raw =
                rect.is_some() && matches!(phase, HoldPhase::Idle | HoldPhase::Pending);
            if want_mouse_raw != self.mouse_raw_registered {
                if set_raw_device(self.hwnd, 0x02, want_mouse_raw) {
                    self.mouse_raw_registered = want_mouse_raw;
                } else if !want_mouse_raw {
                    self.mouse_raw_registered = false;
                }
            }
            if want_mouse_raw {
                self.mini_hit_inside = None;
                if let Some(r) = rect {
                    self.evaluate_mini_hit_cursor(r);
                }
            } else {
                self.mini_hit_inside = None;
            }
        }

        fn sync_devices_and_timers(&mut self, prev_phase: HoldPhase) {
            let next_phase = self.machine.phase();
            let want_kbd = self.machine.context_ok() && self.machine.config().enabled;
            if want_kbd != self.kbd_registered {
                if set_raw_device(self.hwnd, 0x06, want_kbd) {
                    self.kbd_registered = want_kbd;
                } else if !want_kbd {
                    self.kbd_registered = false;
                }
            }
            self.sync_mini_hit_test();

            let pin_btn = self.machine.config().pin_button;
            let want_mouse_watch = next_phase == HoldPhase::Viewing && pin_btn != MapPinButton::None;
            if want_mouse_watch {
                let code = if pin_btn == MapPinButton::Left { 1u8 } else { 2u8 };
                HOOK_TARGET_HWND.store(self.hwnd.0 as isize, Ordering::Release);
                HOOK_SWALLOW_UP_MSG.store(0, Ordering::Release);
                HOOK_WATCH_BUTTON.store(code, Ordering::Release);
                if self.hook_cleanup_timer_on {
                    unsafe {
                        let _ = KillTimer(Some(self.hwnd), TIMER_HOOK_CLEANUP_ID);
                    }
                    self.hook_cleanup_timer_on = false;
                }
                if self.mouse_hook.is_none() {
                    let hmod = unsafe { GetModuleHandleW(std::ptr::null()) };
                    let hinst = if hmod != 0 {
                        Some(HINSTANCE(hmod as *mut c_void))
                    } else {
                        None
                    };
                    if let Ok(hhook) = unsafe {
                        SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_ll_proc), hinst, 0)
                    } {
                        self.mouse_hook = Some(hhook);
                    }
                }
            } else if next_phase == HoldPhase::Interactive
                && self.mouse_hook.is_some()
                && HOOK_SWALLOW_UP_MSG.load(Ordering::Acquire) != 0
            {
                // Keep hook briefly (<=600 ms) strictly to absorb the matching WM_*BUTTONUP.
                HOOK_WATCH_BUTTON.store(0, Ordering::Release);
                if !self.hook_cleanup_timer_on {
                    unsafe {
                        let _ = SetTimer(
                            Some(self.hwnd),
                            TIMER_HOOK_CLEANUP_ID,
                            HOOK_UP_CLEANUP_MS,
                            None,
                        );
                    }
                    self.hook_cleanup_timer_on = true;
                }
            } else if self.mouse_hook.is_some() {
                self.unhook_mouse_now();
            }

            if next_phase == HoldPhase::Pending && prev_phase != HoldPhase::Pending {
                dispatch_prepare_hold(&self.app, self.collapse_epoch.load(Ordering::Acquire), true);
                unsafe {
                    let _ = SetTimer(
                        Some(self.hwnd),
                        TIMER_THRESHOLD_ID,
                        self.machine.config().delay_ms,
                        None,
                    );
                }
                self.threshold_timer_on = true;
            } else if next_phase != HoldPhase::Pending && self.threshold_timer_on {
                unsafe {
                    let _ = KillTimer(Some(self.hwnd), TIMER_THRESHOLD_ID);
                }
                self.threshold_timer_on = false;
                if prev_phase == HoldPhase::Pending && next_phase == HoldPhase::Idle {
                    dispatch_prepare_hold(&self.app, self.collapse_epoch.load(Ordering::Acquire), false);
                }
            }

            let want_watchdog = next_phase != HoldPhase::Idle || self.machine.is_key_down();
            if want_watchdog && !self.watchdog_timer_on {
                unsafe {
                    let _ = SetTimer(Some(self.hwnd), TIMER_WATCHDOG_ID, WATCHDOG_INTERVAL_MS, None);
                }
                self.watchdog_timer_on = true;
            } else if !want_watchdog && self.watchdog_timer_on {
                unsafe {
                    let _ = KillTimer(Some(self.hwnd), TIMER_WATCHDOG_ID);
                }
                self.watchdog_timer_on = false;
            }
        }

        fn process_event(&mut self, event: HoldEvent) {
            let prev = self.machine.phase();
            let out: HoldOutcome = self.machine.handle(event);
            self.sync_devices_and_timers(prev);

            if let Some(action) = out.action {
                let epoch = match action {
                    HoldAction::Collapse { .. } | HoldAction::Expand => {
                        self.collapse_epoch.fetch_add(1, Ordering::AcqRel) + 1
                    }
                    HoldAction::ActivateInteractive | HoldAction::Pin => {
                        self.collapse_epoch.load(Ordering::Acquire)
                    }
                };
                dispatch_hold_action(&self.app, epoch, action, self.machine.config());
            }
        }

        fn handle_raw_input(&mut self, h_raw_input: isize) {
            let mut buf = RawInputBuffer([0u8; 64]);
            let mut size = std::mem::size_of::<RawInputBuffer>() as u32;
            let header_size = std::mem::size_of::<RawInputHeader>() as u32;
            let read = unsafe {
                GetRawInputData(
                    h_raw_input,
                    RID_INPUT,
                    buf.0.as_mut_ptr() as *mut c_void,
                    &mut size,
                    header_size,
                )
            };
            if read == u32::MAX || (read as usize) < std::mem::size_of::<RawInputHeader>() {
                return;
            }
            let header = unsafe { &*(buf.0.as_ptr() as *const RawInputHeader) };
            if header.dw_type == RIM_TYPEMOUSE {
                if self.mouse_raw_registered
                    && matches!(self.machine.phase(), HoldPhase::Idle | HoldPhase::Pending)
                {
                    let rect = *self.mini_hit_rect.lock_safe();
                    if let Some(rect) = rect {
                        self.evaluate_mini_hit_cursor(rect);
                    }
                }
                return;
            }
            if header.dw_type == RIM_TYPEKEYBOARD {
                if (read as usize)
                    < std::mem::size_of::<RawInputHeader>() + std::mem::size_of::<RawKeyboard>()
                {
                    return;
                }
                let kb = unsafe {
                    &*(buf.0.as_ptr().add(std::mem::size_of::<RawInputHeader>())
                        as *const RawKeyboard)
                };
                let Some(scan) = normalize_raw_scan(kb.make_code, kb.flags) else {
                    return;
                };
                let is_up = (kb.flags & RI_KEY_BREAK) != 0;
                if scan == ESCAPE_SCAN {
                    if !is_up {
                        self.process_event(HoldEvent::Escape);
                    }
                    return;
                }
                if is_modifier_scan(scan) {
                    let (ctrl, alt, shift) = modifier_state();
                    self.process_event(HoldEvent::Modifier { ctrl, alt, shift });
                    return;
                }
                if is_up {
                    self.process_event(HoldEvent::KeyUp { scan });
                } else {
                    let (ctrl, alt, shift) = modifier_state();
                    self.process_event(HoldEvent::KeyDown {
                        scan,
                        ctrl,
                        alt,
                        shift,
                    });
                }
            }
        }

        fn cleanup(&mut self) {
            self.unhook_mouse_now();
            HOOK_TARGET_HWND.store(0, Ordering::Release);
            if self.kbd_registered {
                let _ = set_raw_device(self.hwnd, 0x06, false);
                self.kbd_registered = false;
            }
            if self.mouse_raw_registered {
                let _ = set_raw_device(self.hwnd, 0x02, false);
                self.mouse_raw_registered = false;
            }
            self.mini_hit_inside = None;
            if self.threshold_timer_on {
                unsafe {
                    let _ = KillTimer(Some(self.hwnd), TIMER_THRESHOLD_ID);
                }
                self.threshold_timer_on = false;
            }
            if self.watchdog_timer_on {
                unsafe {
                    let _ = KillTimer(Some(self.hwnd), TIMER_WATCHDOG_ID);
                }
                self.watchdog_timer_on = false;
            }
        }
    }

    fn encode_config(cfg: HoldConfig) -> (WPARAM, LPARAM) {
        let pin_bits = match cfg.pin_button {
            MapPinButton::None => 0usize,
            MapPinButton::Right => 1usize,
            MapPinButton::Left => 2usize,
        };
        let flags = (cfg.scan_code as usize)
            | ((cfg.enabled as usize) << 16)
            | (pin_bits << 17);
        (WPARAM(flags), LPARAM(cfg.delay_ms as isize))
    }

    fn decode_config(wparam: WPARAM, lparam: LPARAM) -> HoldConfig {
        let bits = wparam.0;
        let pin_button = match (bits >> 17) & 0x3 {
            1 => MapPinButton::Right,
            2 => MapPinButton::Left,
            _ => MapPinButton::None,
        };
        HoldConfig {
            scan_code: (bits & 0xFFFF) as u16,
            enabled: ((bits >> 16) & 1) != 0,
            pin_button,
            delay_ms: lparam.0.max(0) as u32,
        }
    }

    pub fn post_update_config(raw_hwnd: isize, config: HoldConfig) {
        if raw_hwnd == 0 {
            return;
        }
        let (wparam, lparam) = encode_config(config.sanitized());
        unsafe {
            let _ = PostMessageW(
                Some(HWND(raw_hwnd as *mut c_void)),
                WM_APP_UPDATE_CONFIG,
                wparam,
                lparam,
            );
        }
    }

    pub fn post_sync_context(raw_hwnd: isize, context_ok: bool) {
        if raw_hwnd == 0 {
            return;
        }
        unsafe {
            let _ = PostMessageW(
                Some(HWND(raw_hwnd as *mut c_void)),
                WM_APP_SYNC_CONTEXT,
                WPARAM(context_ok as usize),
                LPARAM(0),
            );
        }
    }

    pub fn post_exit_hold(raw_hwnd: isize) {
        if raw_hwnd == 0 {
            return;
        }
        unsafe {
            let _ = PostMessageW(
                Some(HWND(raw_hwnd as *mut c_void)),
                WM_APP_EXIT_HOLD,
                WPARAM(0),
                LPARAM(0),
            );
        }
    }

    pub fn post_pin_hold(raw_hwnd: isize) {
        if raw_hwnd == 0 {
            return;
        }
        unsafe {
            let _ = PostMessageW(
                Some(HWND(raw_hwnd as *mut c_void)),
                WM_APP_PIN_HOLD,
                WPARAM(0),
                LPARAM(0),
            );
        }
    }

    pub fn post_sync_mini_hittest(raw_hwnd: isize) {
        if raw_hwnd == 0 {
            return;
        }
        unsafe {
            let _ = PostMessageW(
                Some(HWND(raw_hwnd as *mut c_void)),
                WM_APP_SYNC_MINI_HITTEST,
                WPARAM(0),
                LPARAM(0),
            );
        }
    }

    pub fn post_stop(raw_hwnd: isize) {
        if raw_hwnd == 0 {
            return;
        }
        unsafe {
            let _ = PostMessageW(
                Some(HWND(raw_hwnd as *mut c_void)),
                WM_APP_STOP,
                WPARAM(0),
                LPARAM(0),
            );
        }
    }

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut ThreadState;
        if ptr.is_null() {
            return DefWindowProcW(hwnd, msg, wparam, lparam);
        }
        if msg == WM_DESTROY {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            let mut boxed = Box::from_raw(ptr);
            boxed.cleanup();
            drop(boxed);
            PostQuitMessage(0);
            return LRESULT(0);
        }
        let st = &mut *ptr;
        match msg {
            WM_INPUT => {
                st.handle_raw_input(lparam.0);
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
            WM_TIMER => {
                match wparam.0 {
                    TIMER_THRESHOLD_ID => {
                        let _ = KillTimer(Some(hwnd), TIMER_THRESHOLD_ID);
                        st.threshold_timer_on = false;
                        st.process_event(HoldEvent::ThresholdElapsed);
                    }
                    TIMER_WATCHDOG_ID => {
                        let shared_ok = st.shared_context_ok.load(Ordering::Acquire);
                        let ctx_ok = is_main_window_visible(st.main_hwnd, shared_ok);
                        let down = is_scan_physically_down(
                            st.machine.watched_scan(),
                            st.machine.is_key_down(),
                        );
                        st.process_event(HoldEvent::Watchdog {
                            key_down: down,
                            context_ok: ctx_ok,
                        });
                    }
                    TIMER_HOOK_CLEANUP_ID => {
                        st.unhook_mouse_now();
                    }
                    _ => {}
                }
                LRESULT(0)
            }
            WM_APP_MOUSE_ACTIVATE => {
                let button = if wparam.0 == 1 {
                    MapPinButton::Left
                } else {
                    MapPinButton::Right
                };
                st.process_event(HoldEvent::MouseDown { button });
                LRESULT(0)
            }
            WM_APP_UNHOOK_MOUSE => {
                if st.machine.phase() != HoldPhase::Viewing {
                    st.unhook_mouse_now();
                }
                LRESULT(0)
            }
            WM_APP_UPDATE_CONFIG => {
                let cfg = decode_config(wparam, lparam);
                st.process_event(HoldEvent::ConfigChanged(cfg));
                LRESULT(0)
            }
            WM_APP_SYNC_CONTEXT => {
                let ok = wparam.0 != 0 && is_main_window_visible(st.main_hwnd, true);
                let key_down = if ok {
                    is_scan_physically_down(st.machine.watched_scan(), false)
                } else {
                    false
                };
                st.process_event(HoldEvent::Context { ok, key_down });
                LRESULT(0)
            }
            WM_APP_EXIT_HOLD => {
                st.process_event(HoldEvent::ExitRequest);
                LRESULT(0)
            }
            WM_APP_PIN_HOLD => {
                st.process_event(HoldEvent::PinRequest);
                LRESULT(0)
            }
            WM_APP_SYNC_MINI_HITTEST => {
                st.sync_mini_hit_test();
                LRESULT(0)
            }
            WM_APP_STOP => {
                st.cleanup();
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    pub fn spawn_input_thread(
        app: AppHandle,
        initial_config: HoldConfig,
        initial_context_ok: bool,
        main_hwnd: isize,
        collapse_epoch: Arc<AtomicU64>,
        shared_context_ok: Arc<AtomicBool>,
        mini_hit_rect: Arc<Mutex<Option<(i32, i32, i32, i32)>>>,
    ) -> Option<(isize, std::thread::JoinHandle<()>)> {
        let (tx, rx) = mpsc::sync_channel::<Option<isize>>(1);
        let join = std::thread::Builder::new()
            .name("map-hold-input".into())
            .spawn(move || unsafe {
                let h_inst = HINSTANCE(GetModuleHandleW(std::ptr::null()) as *mut c_void);
                let seq = CLASS_SEQ.fetch_add(1, Ordering::Relaxed);
                let class_name: Vec<u16> = format!("TarkovPvEPilotMapHold_{seq}\0")
                    .encode_utf16()
                    .collect();

                let wc = WNDCLASSEXW {
                    cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                    lpfnWndProc: Some(wnd_proc),
                    hInstance: h_inst,
                    lpszClassName: PCWSTR(class_name.as_ptr()),
                    ..Default::default()
                };
                if RegisterClassExW(&wc) == 0 {
                    let _ = tx.send(None);
                    return;
                }
                let Ok(hwnd) = CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    PCWSTR(class_name.as_ptr()),
                    w!(""),
                    WINDOW_STYLE(0),
                    0,
                    0,
                    0,
                    0,
                    Some(HWND_MESSAGE),
                    None,
                    Some(h_inst),
                    None,
                ) else {
                    let _ = UnregisterClassW(PCWSTR(class_name.as_ptr()), Some(h_inst));
                    let _ = tx.send(None);
                    return;
                };
                if hwnd.is_invalid() {
                    let _ = UnregisterClassW(PCWSTR(class_name.as_ptr()), Some(h_inst));
                    let _ = tx.send(None);
                    return;
                }

                let mut machine = MapHoldMachine::new(initial_config);
                if initial_context_ok {
                    let down = is_scan_physically_down(machine.watched_scan(), false);
                    machine.handle(HoldEvent::Context {
                        ok: true,
                        key_down: down,
                    });
                }

                let state = Box::new(ThreadState {
                    app,
                    hwnd,
                    main_hwnd,
                    collapse_epoch,
                    shared_context_ok,
                    mini_hit_rect,
                    machine,
                    kbd_registered: false,
                    mouse_raw_registered: false,
                    mini_hit_inside: None,
                    mouse_hook: None,
                    hook_cleanup_timer_on: false,
                    threshold_timer_on: false,
                    watchdog_timer_on: false,
                });
                let state_ptr = Box::into_raw(state);
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, state_ptr as isize);
                (&mut *state_ptr).sync_devices_and_timers(HoldPhase::Idle);

                let _ = tx.send(Some(hwnd.0 as isize));

                let mut msg = MSG::default();
                loop {
                    let gm = GetMessageW(&mut msg, None, 0, 0);
                    if gm.0 <= 0 {
                        break;
                    }
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                let _ = UnregisterClassW(PCWSTR(class_name.as_ptr()), Some(h_inst));
            })
            .ok()?;

        match rx.recv() {
            Ok(Some(hwnd)) => Some((hwnd, join)),
            _ => {
                let _ = join.join();
                None
            }
        }
    }

    #[cfg(test)]
    #[test]
    fn win32_raw_input_structs_match_x64_abi_sizes() {
        #[cfg(target_arch = "x86_64")]
        {
            assert_eq!(std::mem::size_of::<RawInputDevice>(), 16);
            assert_eq!(std::mem::size_of::<RawInputHeader>(), 24);
            assert_eq!(std::mem::size_of::<RawKeyboard>(), 16);
        }
        for pin in [MapPinButton::None, MapPinButton::Right, MapPinButton::Left] {
            let encoded = encode_config(HoldConfig {
                enabled: true,
                scan_code: 0xE01F,
                delay_ms: 950,
                pin_button: pin,
            });
            let decoded = decode_config(encoded.0, encoded.1);
            assert!(decoded.enabled);
            assert_eq!(decoded.scan_code, 0xE01F);
            assert_eq!(decoded.delay_ms, 950);
            assert_eq!(decoded.pin_button, pin);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_standard_and_extended_raw_scancodes() {
        // 'H' key
        assert_eq!(normalize_raw_scan(0x23, 0), Some(0x23));
        // Release ('break') preserves normalized scan
        assert_eq!(normalize_raw_scan(0x23, 1), Some(0x23));
        // Right Ctrl (extended E0)
        assert_eq!(normalize_raw_scan(0x1D, RI_KEY_E0), Some(0xE01D));
        // Pause (E1) and overrun bytes must be ignored
        assert_eq!(normalize_raw_scan(0x1D, RI_KEY_E1), None);
        assert_eq!(normalize_raw_scan(0x00, 0), None);
        assert_eq!(normalize_raw_scan(0xFF, 0), None);
    }

    #[test]
    fn fullscreen_bounds_clamp_minimum_and_preserve_monitor_origin() {
        assert_eq!(
            compute_fullscreen_bounds(-2560, 0, 2560, 1600),
            WindowBounds { x: -2560, y: 0, width: 2560, height: 1600 }
        );
        assert_eq!(
            compute_fullscreen_bounds(0, 0, 100, 100),
            WindowBounds { x: 0, y: 0, width: 280, height: 220 }
        );
    }

    #[test]
    fn origin_rect_scales_dpi_multi_monitor_and_clamps_bounds() {
        // 1080p 1.0x top-right corner
        let r1 = compute_origin_rect(
            &WindowBounds { x: 1540, y: 20, width: 360, height: 300 },
            &WindowBounds { x: 0, y: 0, width: 1920, height: 1080 },
            1.0,
        );
        assert_eq!(r1.left, 1540.0);
        assert_eq!(r1.top, 20.0);
        assert_eq!(r1.right, 20.0);
        assert_eq!(r1.bottom, 760.0);
        assert_eq!(r1.width, 360.0);
        assert_eq!(r1.height, 300.0);
        assert_eq!(r1.target_width, 1920.0);
        assert_eq!(r1.target_height, 1080.0);
        assert_eq!(r1.dx, 760.0);
        assert_eq!(r1.dy, -370.0);

        // 2560x1600 1.25x DPI on negative secondary monitor
        let r2 = compute_origin_rect(
            &WindowBounds { x: -2560 + 200, y: 100, width: 500, height: 400 },
            &WindowBounds { x: -2560, y: 0, width: 2560, height: 1600 },
            1.25,
        );
        assert_eq!(r2.target_width, 2048.0);
        assert_eq!(r2.target_height, 1280.0);
        assert_eq!(r2.left, 160.0);
        assert_eq!(r2.top, 80.0);
        assert_eq!(r2.width, 400.0);
        assert_eq!(r2.height, 320.0);
        assert_eq!(r2.right, 1488.0);
        assert_eq!(r2.bottom, 880.0);

        // Out-of-bounds window clamps cleanly inside monitor
        let r3 = compute_origin_rect(
            &WindowBounds { x: 2500, y: -50, width: 400, height: 300 },
            &WindowBounds { x: 0, y: 0, width: 1920, height: 1080 },
            0.0,
        );
        assert_eq!(r3.top, 0.0);
        assert_eq!(r3.left, 1520.0);
        assert_eq!(r3.right, 0.0);

        // Clamping fixes +84 px right-edge overflow (e.g. 946px wide starting at X=1696 on 2560px)
        let full_2k = WindowBounds { x: 0, y: 0, width: 2560, height: 1600 };
        let clamped = clamp_mini_bounds_to_monitor(
            &WindowBounds { x: 1696, y: 888, width: 946, height: 660 },
            &full_2k,
        );
        assert_eq!(clamped, WindowBounds { x: 1614, y: 888, width: 946, height: 660 });
        let hit_rect = mini_hit_rect_on_screen(&clamped, &full_2k);
        assert_eq!(hit_rect, (1614, 888, 2560, 1548));
        assert!(point_in_screen_rect(1614, 888, hit_rect));
        assert!(point_in_screen_rect(2559, 1547, hit_rect));
        assert!(!point_in_screen_rect(1613, 888, hit_rect));
        assert!(!point_in_screen_rect(2560, 1547, hit_rect));
        assert!(!point_in_screen_rect(2000, 1548, hit_rect));
    }
}

#[cfg(test)]
mod resize_throttle_tests {
    use super::{ResizeDecision, ResizeThrottle};
    use std::time::{Duration, Instant};

    #[test]
    fn duplicate_resizes_are_ignored_and_bursts_emit_one_trailing_sync() {
        let mut throttle = ResizeThrottle::with_window(Duration::from_millis(50));
        let t0 = Instant::now();

        assert_eq!(throttle.on_resized(800, 600, t0), ResizeDecision::Immediate);
        assert_eq!(
            throttle.on_resized(800, 600, t0 + Duration::from_millis(10)),
            ResizeDecision::Ignore
        );

        let ResizeDecision::Scheduled { remaining, token } =
            throttle.on_resized(900, 600, t0 + Duration::from_millis(20))
        else {
            panic!("expected trailing sync");
        };
        assert_eq!(remaining, Duration::from_millis(30));

        // Additional resize events inside the same cooldown reuse the scheduled timer
        // instead of spawning redundant tasks per pixel.
        assert_eq!(
            throttle.on_resized(950, 600, t0 + Duration::from_millis(30)),
            ResizeDecision::Ignore
        );

        // The single scheduled token fires once.
        assert!(throttle.complete_trailing(token, t0 + Duration::from_millis(50)));
        assert!(!throttle.complete_trailing(token, t0 + Duration::from_millis(50)));

        // Same size again stays deduplicated.
        assert_eq!(
            throttle.on_resized(950, 600, t0 + Duration::from_millis(51)),
            ResizeDecision::Ignore
        );

        // A new change right after the trailing sync is throttled against it.
        let ResizeDecision::Scheduled {
            remaining: remaining3,
            token: token3,
        } = throttle.on_resized(1000, 600, t0 + Duration::from_millis(60))
        else {
            panic!("expected trailing sync");
        };
        assert_eq!(remaining3, Duration::from_millis(40));
        assert!(throttle.complete_trailing(token3, t0 + Duration::from_millis(100)));

        // After the window elapses the next change is immediate again.
        assert_eq!(
            throttle.on_resized(1200, 800, t0 + Duration::from_millis(200)),
            ResizeDecision::Immediate
        );
    }

    #[test]
    fn immediate_sync_drops_superseded_trailing_sync_and_reset_forces_sync() {
        let mut throttle = ResizeThrottle::with_window(Duration::from_millis(50));
        let t0 = Instant::now();
        assert_eq!(throttle.on_resized(800, 600, t0), ResizeDecision::Immediate);
        let ResizeDecision::Scheduled { token, .. } =
            throttle.on_resized(810, 600, t0 + Duration::from_millis(10))
        else {
            panic!("expected trailing sync");
        };
        assert_eq!(
            throttle.on_resized(900, 700, t0 + Duration::from_millis(80)),
            ResizeDecision::Immediate
        );
        assert!(!throttle.complete_trailing(token, t0 + Duration::from_millis(90)));

        // Minimize/restore forces an immediate sync even for the same size.
        assert_eq!(
            throttle.on_resized(900, 700, t0 + Duration::from_millis(100)),
            ResizeDecision::Ignore
        );
        throttle.reset();
        assert_eq!(
            throttle.on_resized(900, 700, t0 + Duration::from_millis(110)),
            ResizeDecision::Immediate
        );
    }
}
