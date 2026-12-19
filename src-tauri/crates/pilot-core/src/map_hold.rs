//! Pure state machine for temporary full-screen Map Mode expansion by holding a key.
//!
//! v0.7.6: while Map Mode is active and the Pilot window is visible, holding the configured
//! physical key (default `H`, scancode `0x23`, `Р` in the RU layout) for 700–1000 ms expands
//! the map in passive click-through preview (`Viewing`, keeping focus & `F11` in EFT).
//! Clicking the configured activation mouse button (default LMB, swallowed by a temporary
//! `WH_MOUSE_LL` hook so nothing leaks to EFT/desktop) enters `Interactive` while the key is
//! held; releasing the key still collapses cleanly. Clicking UI "Закрепить" (`PinRequest`)
//! promotes `Interactive` to `Pinned` so the key can be released; `Esc`, a fresh hold-key press,
//! or "Свернуть" collapses it.
//!
//! The module is platform independent: OS input and window code lives in `src-tauri`.

use serde::{Deserialize, Serialize};

/// Physical `H` key (`Р` in the Russian layout), PS/2 set-1 scancode.
pub const DEFAULT_HOLD_SCAN: u16 = 0x23;
pub const DEFAULT_HOLD_DELAY_MS: u32 = 800;
pub const MIN_HOLD_DELAY_MS: u32 = 700;
pub const MAX_HOLD_DELAY_MS: u32 = 1000;
/// `Esc` scancode, reserved for leaving the pinned interactive mode.
pub const ESCAPE_SCAN: u16 = 0x01;

/// Mouse button that activates interactive map control during `Viewing` (swallowed, zero leak).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum MapPinButton {
    /// Default: single LMB click while holding the key is swallowed and enables interaction.
    #[default]
    Left,
    /// Optional: single RMB click while holding the key is swallowed and enables interaction.
    Right,
    /// Disable mouse activation: hold key stays strictly passive click-through preview.
    None,
}

/// Configuration snapshot consumed by the state machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldConfig {
    pub enabled: bool,
    pub scan_code: u16,
    pub delay_ms: u32,
    pub pin_button: MapPinButton,
}

impl Default for HoldConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            scan_code: DEFAULT_HOLD_SCAN,
            delay_ms: DEFAULT_HOLD_DELAY_MS,
            pin_button: MapPinButton::Left,
        }
    }
}

/// Reserved scancodes that must never be used as the hold key: Esc, modifiers, Win, F11.
pub fn is_reserved_scan(scan: u16) -> bool {
    matches!(
        scan,
        0 | ESCAPE_SCAN | 0x1D | 0x2A | 0x36 | 0x38 | 0x57 | 0xE01D | 0xE038 | 0xE05B | 0xE05C
    )
}

pub fn sanitize_scan(scan: u16) -> u16 {
    if is_reserved_scan(scan) {
        DEFAULT_HOLD_SCAN
    } else {
        scan
    }
}

pub fn clamp_delay(delay_ms: u32) -> u32 {
    if delay_ms == 0 {
        DEFAULT_HOLD_DELAY_MS
    } else {
        delay_ms.clamp(MIN_HOLD_DELAY_MS, MAX_HOLD_DELAY_MS)
    }
}

impl HoldConfig {
    pub fn sanitized(self) -> Self {
        Self {
            enabled: self.enabled,
            scan_code: sanitize_scan(self.scan_code),
            delay_ms: clamp_delay(self.delay_ms),
            pin_button: self.pin_button,
        }
    }
}

impl From<&crate::storage::AppSettings> for HoldConfig {
    fn from(settings: &crate::storage::AppSettings) -> Self {
        Self {
            enabled: settings.map_hold_enabled,
            scan_code: settings.map_hold_key_scan,
            delay_ms: settings.map_hold_delay_ms,
            pin_button: settings.map_pin_button,
        }
        .sanitized()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HoldPhase {
    Idle,
    Pending,
    Viewing,
    Interactive,
    Pinned,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HoldAction {
    Expand,
    ActivateInteractive,
    Pin,
    Collapse { from_interactive: bool },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HoldOutcome {
    pub phase: HoldPhase,
    pub action: Option<HoldAction>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HoldEvent {
    KeyDown { scan: u16, ctrl: bool, alt: bool, shift: bool },
    KeyUp { scan: u16 },
    Modifier { ctrl: bool, alt: bool, shift: bool },
    ThresholdElapsed,
    MouseDown { button: MapPinButton },
    PinRequest,
    Escape,
    ExitRequest,
    Context { ok: bool, key_down: bool },
    Watchdog { key_down: bool, context_ok: bool },
    ConfigChanged(HoldConfig),
}

pub struct MapHoldMachine {
    config: HoldConfig,
    phase: HoldPhase,
    context_ok: bool,
    key_down: bool,
    active_scan: u16,
}

impl MapHoldMachine {
    pub fn new(config: HoldConfig) -> Self {
        Self {
            config: config.sanitized(),
            phase: HoldPhase::Idle,
            context_ok: false,
            key_down: false,
            active_scan: 0,
        }
    }

    pub fn phase(&self) -> HoldPhase {
        self.phase
    }

    pub fn config(&self) -> HoldConfig {
        self.config
    }

    pub fn context_ok(&self) -> bool {
        self.context_ok
    }

    pub fn is_key_down(&self) -> bool {
        self.key_down
    }

    /// Scancode whose KeyUp belongs to the current press (configured key when idle).
    pub fn watched_scan(&self) -> u16 {
        if self.key_down && self.active_scan != 0 {
            self.active_scan
        } else {
            self.config.scan_code
        }
    }

    fn outcome(&self, action: Option<HoldAction>) -> HoldOutcome {
        HoldOutcome {
            phase: self.phase,
            action,
        }
    }

    fn set_idle(&mut self, action: Option<HoldAction>) -> HoldOutcome {
        self.phase = HoldPhase::Idle;
        HoldOutcome {
            phase: HoldPhase::Idle,
            action,
        }
    }

    fn clear_press(&mut self) {
        self.key_down = false;
        self.active_scan = 0;
    }

    pub fn handle(&mut self, event: HoldEvent) -> HoldOutcome {
        match event {
            HoldEvent::ConfigChanged(raw) => {
                let next = raw.sanitized();
                if next == self.config {
                    return self.outcome(None);
                }
                let scan_changed = next.scan_code != self.config.scan_code;
                self.config = next;
                if !self.config.enabled {
                    let action = match self.phase {
                        HoldPhase::Viewing => Some(HoldAction::Collapse { from_interactive: false }),
                        HoldPhase::Interactive | HoldPhase::Pinned => {
                            Some(HoldAction::Collapse { from_interactive: true })
                        }
                        _ => None,
                    };
                    self.clear_press();
                    self.phase = HoldPhase::Idle;
                    return self.outcome(action);
                }
                if self.phase == HoldPhase::Pending && scan_changed {
                    self.phase = HoldPhase::Idle;
                }
                self.outcome(None)
            }
            HoldEvent::Context { ok, key_down } => {
                if !ok {
                    let was_ok = self.context_ok;
                    self.context_ok = false;
                    self.clear_press();
                    if !was_ok {
                        return self.outcome(None);
                    }
                    return match self.phase {
                        HoldPhase::Idle => self.outcome(None),
                        HoldPhase::Pending => self.set_idle(None),
                        HoldPhase::Viewing => {
                            self.set_idle(Some(HoldAction::Collapse { from_interactive: false }))
                        }
                        HoldPhase::Interactive | HoldPhase::Pinned => {
                            self.set_idle(Some(HoldAction::Collapse { from_interactive: true }))
                        }
                    };
                }
                if self.context_ok {
                    return self.outcome(None);
                }
                self.context_ok = true;
                // A key that is already physically held when the context appears is
                // treated as down so auto-repeat cannot start a fresh hold.
                if key_down {
                    self.key_down = true;
                    self.active_scan = self.config.scan_code;
                }
                self.outcome(None)
            }
            HoldEvent::Watchdog { key_down, context_ok } => {
                if !context_ok {
                    if self.context_ok {
                        self.context_ok = false;
                        self.clear_press();
                        return match self.phase {
                            HoldPhase::Idle => self.outcome(None),
                            HoldPhase::Pending => self.set_idle(None),
                            HoldPhase::Viewing => {
                                self.set_idle(Some(HoldAction::Collapse { from_interactive: false }))
                            }
                            HoldPhase::Interactive | HoldPhase::Pinned => {
                                self.set_idle(Some(HoldAction::Collapse { from_interactive: true }))
                            }
                        };
                    }
                }
                if !key_down {
                    match self.phase {
                        HoldPhase::Pending => {
                            self.clear_press();
                            return self.set_idle(None);
                        }
                        HoldPhase::Viewing => {
                            self.clear_press();
                            return self.set_idle(Some(HoldAction::Collapse { from_interactive: false }));
                        }
                        HoldPhase::Interactive => {
                            self.clear_press();
                            return self.set_idle(Some(HoldAction::Collapse { from_interactive: true }));
                        }
                        HoldPhase::Pinned => {
                            // Lost KeyUp while pinned: clear the stale flag so a fresh
                            // press of the hold key can collapse the map.
                            if self.key_down {
                                self.clear_press();
                            }
                            return self.outcome(None);
                        }
                        HoldPhase::Idle => {
                            if self.key_down {
                                self.clear_press();
                            }
                        }
                    }
                }
                self.outcome(None)
            }
            HoldEvent::KeyDown { scan, ctrl, alt, shift } => {
                if self.key_down {
                    // Auto-repeat of the held key (or any other key while held).
                    return self.outcome(None);
                }
                if scan != self.config.scan_code {
                    return self.outcome(None);
                }
                self.key_down = true;
                self.active_scan = scan;
                match self.phase {
                    HoldPhase::Idle => {
                        if self.config.enabled && self.context_ok && !(ctrl || alt || shift) {
                            self.phase = HoldPhase::Pending;
                        }
                    }
                    HoldPhase::Pinned => {
                        // Second press of the hold key leaves the pinned interactive mode.
                        // The press stays marked as down so its repeats are swallowed.
                        return self.set_idle(Some(HoldAction::Collapse { from_interactive: true }));
                    }
                    HoldPhase::Pending | HoldPhase::Viewing | HoldPhase::Interactive => {}
                }
                self.outcome(None)
            }
            HoldEvent::KeyUp { scan } => {
                if !self.key_down || scan != self.active_scan {
                    return self.outcome(None);
                }
                self.clear_press();
                match self.phase {
                    HoldPhase::Pending => self.set_idle(None),
                    HoldPhase::Viewing => {
                        self.set_idle(Some(HoldAction::Collapse { from_interactive: false }))
                    }
                    HoldPhase::Interactive => {
                        self.set_idle(Some(HoldAction::Collapse { from_interactive: true }))
                    }
                    HoldPhase::Pinned | HoldPhase::Idle => self.outcome(None),
                }
            }
            HoldEvent::Modifier { ctrl, alt, shift } => {
                if self.phase == HoldPhase::Pending && (ctrl || alt || shift) {
                    // Keep key_down/active_scan: the key is still held, so its repeats
                    // must not start a new pending hold until it is released.
                    return self.set_idle(None);
                }
                self.outcome(None)
            }
            HoldEvent::ThresholdElapsed => {
                if self.phase == HoldPhase::Pending {
                    self.phase = HoldPhase::Viewing;
                    return self.outcome(Some(HoldAction::Expand));
                }
                self.outcome(None)
            }
            HoldEvent::MouseDown { button } => {
                if self.phase == HoldPhase::Viewing
                    && self.config.pin_button != MapPinButton::None
                    && button == self.config.pin_button
                {
                    self.phase = HoldPhase::Interactive;
                    return self.outcome(Some(HoldAction::ActivateInteractive));
                }
                self.outcome(None)
            }
            HoldEvent::PinRequest => {
                if self.phase == HoldPhase::Interactive {
                    self.phase = HoldPhase::Pinned;
                    return self.outcome(Some(HoldAction::Pin));
                }
                self.outcome(None)
            }
            HoldEvent::Escape => match self.phase {
                // In Viewing, EFT still owns focus, so Esc belongs to the game.
                HoldPhase::Interactive | HoldPhase::Pinned => {
                    self.set_idle(Some(HoldAction::Collapse { from_interactive: true }))
                }
                HoldPhase::Idle | HoldPhase::Pending | HoldPhase::Viewing => self.outcome(None),
            },
            HoldEvent::ExitRequest => match self.phase {
                HoldPhase::Pending => self.set_idle(None),
                HoldPhase::Viewing => {
                    self.set_idle(Some(HoldAction::Collapse { from_interactive: false }))
                }
                HoldPhase::Interactive | HoldPhase::Pinned => {
                    self.set_idle(Some(HoldAction::Collapse { from_interactive: true }))
                }
                HoldPhase::Idle => self.outcome(None),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: u16 = DEFAULT_HOLD_SCAN;
    const M: u16 = 0x32;

    fn machine() -> MapHoldMachine {
        let mut m = MapHoldMachine::new(HoldConfig::default());
        m.handle(HoldEvent::Context { ok: true, key_down: false });
        m
    }

    fn down(m: &mut MapHoldMachine) -> HoldOutcome {
        m.handle(HoldEvent::KeyDown { scan: H, ctrl: false, alt: false, shift: false })
    }

    fn up(m: &mut MapHoldMachine) -> HoldOutcome {
        m.handle(HoldEvent::KeyUp { scan: H })
    }

    fn tick(m: &mut MapHoldMachine) -> HoldOutcome {
        m.handle(HoldEvent::ThresholdElapsed)
    }

    fn viewing() -> MapHoldMachine {
        let mut m = machine();
        down(&mut m);
        let out = tick(&mut m);
        assert_eq!(out.phase, HoldPhase::Viewing);
        assert_eq!(out.action, Some(HoldAction::Expand));
        m
    }

    fn interactive() -> MapHoldMachine {
        let mut m = viewing();
        let out = m.handle(HoldEvent::MouseDown { button: MapPinButton::Left });
        assert_eq!(out.phase, HoldPhase::Interactive);
        assert_eq!(out.action, Some(HoldAction::ActivateInteractive));
        m
    }

    fn pinned() -> MapHoldMachine {
        let mut m = interactive();
        let out = m.handle(HoldEvent::PinRequest);
        assert_eq!(out.phase, HoldPhase::Pinned);
        assert_eq!(out.action, Some(HoldAction::Pin));
        m
    }

    #[test]
    fn defaults_and_sanitizing_match_v076_contract() {
        let cfg = HoldConfig::default();
        assert!(cfg.enabled);
        assert_eq!(cfg.scan_code, 0x23);
        assert_eq!(cfg.delay_ms, 800);
        assert_eq!(cfg.pin_button, MapPinButton::Left);

        for (btn, expected_json) in [
            (MapPinButton::Left, "\"left\""),
            (MapPinButton::Right, "\"right\""),
            (MapPinButton::None, "\"none\""),
        ] {
            let encoded = serde_json::to_string(&btn).unwrap();
            assert_eq!(encoded, expected_json);
            let decoded: MapPinButton = serde_json::from_str(&encoded).unwrap();
            assert_eq!(decoded, btn);
        }

        let low = HoldConfig { enabled: false, scan_code: 0, delay_ms: 100, pin_button: MapPinButton::Left }.sanitized();
        assert!(!low.enabled);
        assert_eq!(low.scan_code, H);
        assert_eq!(low.delay_ms, MIN_HOLD_DELAY_MS);
        assert_eq!(low.pin_button, MapPinButton::Left);

        let high = HoldConfig { scan_code: 0x32, delay_ms: 5000, ..HoldConfig::default() }.sanitized();
        assert_eq!(high.scan_code, M);
        assert_eq!(high.delay_ms, MAX_HOLD_DELAY_MS);

        for reserved in [
            0u16, ESCAPE_SCAN, 0x1D, 0x2A, 0x36, 0x38, 0x57, 0xE01D, 0xE038, 0xE05B, 0xE05C,
        ] {
            assert_eq!(sanitize_scan(reserved), H);
        }
        assert_eq!(sanitize_scan(M), M);
        assert_eq!(clamp_delay(0), DEFAULT_HOLD_DELAY_MS);
        assert_eq!(clamp_delay(700), 700);
        assert_eq!(clamp_delay(1000), 1000);
    }

    #[test]
    fn hold_past_threshold_expands_and_release_collapses_without_pinning() {
        let mut m = machine();
        let out = down(&mut m);
        assert_eq!(out.phase, HoldPhase::Pending);
        assert_eq!(out.action, None);
        assert!(m.is_key_down());

        let out = tick(&mut m);
        assert_eq!(out.phase, HoldPhase::Viewing);
        assert_eq!(out.action, Some(HoldAction::Expand));

        let out = up(&mut m);
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: false }));
        assert!(!m.is_key_down());

        // A late threshold tick after release must not expand again.
        assert_eq!(tick(&mut m).action, None);
    }

    #[test]
    fn short_press_and_autorepeat_are_ignored() {
        let mut m = machine();
        down(&mut m);
        // Auto-repeat key-downs while the key is physically held do nothing.
        assert_eq!(down(&mut m).phase, HoldPhase::Pending);
        assert_eq!(down(&mut m).phase, HoldPhase::Pending);
        let out = up(&mut m);
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, None);
        // Threshold timer fired late for a cancelled hold.
        assert_eq!(tick(&mut m).phase, HoldPhase::Idle);
        assert_eq!(tick(&mut m).action, None);

        // Auto-repeat after the expansion must keep Viewing without extra actions.
        let mut v = viewing();
        let out = down(&mut v);
        assert_eq!(out.phase, HoldPhase::Viewing);
        assert_eq!(out.action, None);
        assert_eq!(tick(&mut v).action, None);
    }

    #[test]
    fn modifiers_block_activation_and_cancel_pending() {
        let mut m = machine();
        for (ctrl, alt, shift) in [(true, false, false), (false, true, false), (false, false, true)] {
            let out = m.handle(HoldEvent::KeyDown { scan: H, ctrl, alt, shift });
            assert_eq!(out.phase, HoldPhase::Idle);
            assert_eq!(out.action, None);
            // Repeats without modifiers while the same press is held stay ignored.
            let out = down(&mut m);
            assert_eq!(out.phase, HoldPhase::Idle);
            assert_eq!(up(&mut m).phase, HoldPhase::Idle);
        }

        // A modifier pressed during the pending delay cancels the expansion.
        down(&mut m);
        assert_eq!(m.phase(), HoldPhase::Pending);
        let out = m.handle(HoldEvent::Modifier { ctrl: true, alt: false, shift: false });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, None);
        // Still holding the key: repeats must not start a new pending hold.
        assert_eq!(down(&mut m).phase, HoldPhase::Idle);
        assert_eq!(tick(&mut m).action, None);
        assert_eq!(up(&mut m).phase, HoldPhase::Idle);

        // A fresh clean press works again.
        down(&mut m);
        assert_eq!(m.phase(), HoldPhase::Pending);
        assert_eq!(tick(&mut m).action, Some(HoldAction::Expand));
    }

    #[test]
    fn requires_enabled_context_and_map_mode() {
        let mut m = MapHoldMachine::new(HoldConfig::default());
        assert!(!m.context_ok());
        down(&mut m);
        assert_eq!(m.phase(), HoldPhase::Idle);
        assert_eq!(tick(&mut m).action, None);
        up(&mut m);

        // Context arrives while the key is still physically held: repeats stay ignored.
        let out = m.handle(HoldEvent::Context { ok: true, key_down: true });
        assert_eq!(out.phase, HoldPhase::Idle);
        down(&mut m);
        assert_eq!(m.phase(), HoldPhase::Idle);
        assert_eq!(tick(&mut m).action, None);
        up(&mut m);
        down(&mut m);
        assert_eq!(m.phase(), HoldPhase::Pending);
        assert_eq!(tick(&mut m).action, Some(HoldAction::Expand));
    }

    #[test]
    fn context_loss_cancels_pending_and_collapses_active_phases() {
        let mut m = machine();
        down(&mut m);
        let out = m.handle(HoldEvent::Context { ok: false, key_down: false });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, None);
        assert!(!m.context_ok());
        assert_eq!(tick(&mut m).action, None);

        let mut v = viewing();
        let out = v.handle(HoldEvent::Context { ok: false, key_down: false });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: false }));

        let mut i = interactive();
        let out = i.handle(HoldEvent::Context { ok: false, key_down: false });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));

        let mut p = pinned();
        let out = p.handle(HoldEvent::Context { ok: false, key_down: false });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));

        // Re-enabling the context does not resurrect the old hold.
        let out = v.handle(HoldEvent::Context { ok: true, key_down: false });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, None);
    }

    #[test]
    fn disabled_config_never_starts_and_cancels_active_hold() {
        let mut m = MapHoldMachine::new(HoldConfig { enabled: false, ..HoldConfig::default() });
        m.handle(HoldEvent::Context { ok: true, key_down: false });
        down(&mut m);
        assert_eq!(m.phase(), HoldPhase::Idle);
        assert_eq!(tick(&mut m).action, None);
        up(&mut m);

        let mut v = viewing();
        let out = v.handle(HoldEvent::ConfigChanged(HoldConfig { enabled: false, ..HoldConfig::default() }));
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: false }));
        assert!(!v.is_key_down());

        let mut i = interactive();
        let out = i.handle(HoldEvent::ConfigChanged(HoldConfig { enabled: false, ..HoldConfig::default() }));
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));

        let mut p = pinned();
        let out = p.handle(HoldEvent::ConfigChanged(HoldConfig { enabled: false, ..HoldConfig::default() }));
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));

        // Enabling again after disabling works on a fresh press.
        let out = v.handle(HoldEvent::ConfigChanged(HoldConfig::default()));
        assert_eq!(out.action, None);
        down(&mut v);
        assert_eq!(v.phase(), HoldPhase::Pending);
    }

    #[test]
    fn other_scans_are_ignored() {
        let mut m = machine();
        let out = m.handle(HoldEvent::KeyDown { scan: M, ctrl: false, alt: false, shift: false });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert!(!m.is_key_down());
        assert_eq!(tick(&mut m).action, None);
        assert_eq!(m.handle(HoldEvent::KeyUp { scan: M }).phase, HoldPhase::Idle);
    }

    #[test]
    fn left_click_enters_hold_interactive_and_release_collapses_until_pinned() {
        let mut m = viewing();
        // RMB does not activate under default Left.
        let out = m.handle(HoldEvent::MouseDown { button: MapPinButton::Right });
        assert_eq!(out.phase, HoldPhase::Viewing);
        assert_eq!(out.action, None);
        // PinRequest is ignored until Interactive.
        assert_eq!(m.handle(HoldEvent::PinRequest).action, None);

        // LMB activates hold-interactive mode (still collapses on H release!).
        let out = m.handle(HoldEvent::MouseDown { button: MapPinButton::Left });
        assert_eq!(out.phase, HoldPhase::Interactive);
        assert_eq!(out.action, Some(HoldAction::ActivateInteractive));

        // Further mouse clicks in Interactive are normal UI clicks, not transitions.
        assert_eq!(m.handle(HoldEvent::MouseDown { button: MapPinButton::Left }).action, None);
        assert_eq!(m.handle(HoldEvent::MouseDown { button: MapPinButton::Right }).action, None);

        // Releasing H in Interactive collapses immediately and restores game focus!
        let out = up(&mut m);
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));

        // Entering Interactive then clicking UI "Закрепить" promotes to Pinned.
        let mut m2 = interactive();
        let out = m2.handle(HoldEvent::PinRequest);
        assert_eq!(out.phase, HoldPhase::Pinned);
        assert_eq!(out.action, Some(HoldAction::Pin));
        assert_eq!(m2.handle(HoldEvent::PinRequest).action, None);

        // Releasing H while Pinned keeps the map open.
        let out = up(&mut m2);
        assert_eq!(out.phase, HoldPhase::Pinned);
        assert_eq!(out.action, None);
        assert!(!m2.is_key_down());

        // Fresh press of H collapses Pinned and swallows repeats until released.
        let out = down(&mut m2);
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));
        assert!(m2.is_key_down());
        assert_eq!(down(&mut m2).phase, HoldPhase::Idle);
        assert_eq!(tick(&mut m2).action, None);
        up(&mut m2);
        down(&mut m2);
        assert_eq!(m2.phase(), HoldPhase::Pending);
    }

    #[test]
    fn right_and_none_activation_options_work_when_configured() {
        let cfg_r = HoldConfig { pin_button: MapPinButton::Right, ..HoldConfig::default() };
        let mut mr = MapHoldMachine::new(cfg_r);
        mr.handle(HoldEvent::Context { ok: true, key_down: false });
        down(&mut mr);
        tick(&mut mr);
        assert_eq!(mr.handle(HoldEvent::MouseDown { button: MapPinButton::Left }).phase, HoldPhase::Viewing);
        let out = mr.handle(HoldEvent::MouseDown { button: MapPinButton::Right });
        assert_eq!(out.phase, HoldPhase::Interactive);
        assert_eq!(out.action, Some(HoldAction::ActivateInteractive));

        let cfg_n = HoldConfig { pin_button: MapPinButton::None, ..HoldConfig::default() };
        let mut mn = MapHoldMachine::new(cfg_n);
        mn.handle(HoldEvent::Context { ok: true, key_down: false });
        down(&mut mn);
        tick(&mut mn);
        assert_eq!(mn.handle(HoldEvent::MouseDown { button: MapPinButton::Left }).phase, HoldPhase::Viewing);
        assert_eq!(mn.handle(HoldEvent::MouseDown { button: MapPinButton::Right }).phase, HoldPhase::Viewing);
    }

    #[test]
    fn escape_collapses_interactive_and_pinned_but_stays_in_game_during_viewing() {
        // Esc during Viewing belongs to EFT and must NOT collapse passive preview.
        let mut v = viewing();
        let out = v.handle(HoldEvent::Escape);
        assert_eq!(out.phase, HoldPhase::Viewing);
        assert_eq!(out.action, None);

        // Esc during Interactive collapses cleanly and swallows repeats while H stays down.
        let mut i = interactive();
        let out = i.handle(HoldEvent::Escape);
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));
        assert!(i.is_key_down());
        assert_eq!(down(&mut i).phase, HoldPhase::Idle);
        up(&mut i);
        assert!(!i.is_key_down());

        // UI ExitRequest works from Viewing, Interactive, and Pinned.
        let mut v2 = viewing();
        assert_eq!(
            v2.handle(HoldEvent::ExitRequest).action,
            Some(HoldAction::Collapse { from_interactive: false })
        );
        let mut i2 = interactive();
        assert_eq!(
            i2.handle(HoldEvent::ExitRequest).action,
            Some(HoldAction::Collapse { from_interactive: true })
        );

        let mut p = pinned();
        let out = p.handle(HoldEvent::Escape);
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));
        assert_eq!(p.handle(HoldEvent::Escape).action, None);
        assert_eq!(p.handle(HoldEvent::ExitRequest).action, None);
    }

    #[test]
    fn pinning_while_holding_keeps_pin_until_fresh_press() {
        let mut m = interactive();
        assert_eq!(m.handle(HoldEvent::PinRequest).phase, HoldPhase::Pinned);
        assert!(m.is_key_down());
        assert_eq!(down(&mut m).phase, HoldPhase::Pinned);
        assert_eq!(up(&mut m).phase, HoldPhase::Pinned);
        let out = down(&mut m);
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));
    }

    #[test]
    fn watchdog_recovers_lost_keyup_and_context_loss() {
        let mut m = machine();
        down(&mut m);
        let out = m.handle(HoldEvent::Watchdog { key_down: false, context_ok: true });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, None);
        assert_eq!(tick(&mut m).action, None);

        let mut v = viewing();
        let out = v.handle(HoldEvent::Watchdog { key_down: false, context_ok: true });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: false }));

        let mut i = interactive();
        let out = i.handle(HoldEvent::Watchdog { key_down: false, context_ok: true });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));

        let mut v2 = viewing();
        let out = v2.handle(HoldEvent::Watchdog { key_down: true, context_ok: false });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: false }));
        assert!(!v2.context_ok());

        let mut p = pinned();
        let out = p.handle(HoldEvent::Watchdog { key_down: false, context_ok: true });
        assert_eq!(out.phase, HoldPhase::Pinned);
        assert_eq!(out.action, None);
        assert!(!p.is_key_down());
        let out = down(&mut p);
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));

        let mut p2 = pinned();
        let out = p2.handle(HoldEvent::Watchdog { key_down: true, context_ok: false });
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: true }));
    }

    #[test]
    fn scan_change_cancels_pending_and_keeps_active_view_until_old_keyup() {
        let mut m = machine();
        down(&mut m);
        let out = m.handle(HoldEvent::ConfigChanged(HoldConfig { scan_code: M, ..HoldConfig::default() }));
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, None);
        assert_eq!(up(&mut m).phase, HoldPhase::Idle);

        let mut v = viewing();
        let out = v.handle(HoldEvent::ConfigChanged(HoldConfig { scan_code: M, ..HoldConfig::default() }));
        assert_eq!(out.phase, HoldPhase::Viewing);
        assert_eq!(out.action, None);
        let out = up(&mut v);
        assert_eq!(out.phase, HoldPhase::Idle);
        assert_eq!(out.action, Some(HoldAction::Collapse { from_interactive: false }));
    }

    #[test]
    fn same_config_event_is_a_no_op_for_pending_timer() {
        let mut m = machine();
        down(&mut m);
        let out = m.handle(HoldEvent::ConfigChanged(HoldConfig::default()));
        assert_eq!(out.phase, HoldPhase::Pending);
        assert_eq!(out.action, None);
        assert_eq!(tick(&mut m).action, Some(HoldAction::Expand));
    }

    #[test]
    fn screenshot_f11_and_other_game_keys_keep_viewing_expanded() {
        let mut v = viewing();
        let f11 = 0x57u16;
        let out = v.handle(HoldEvent::KeyDown { scan: f11, ctrl: false, alt: false, shift: false });
        assert_eq!(out.phase, HoldPhase::Viewing);
        assert_eq!(out.action, None);
        assert_eq!(v.handle(HoldEvent::KeyUp { scan: f11 }).phase, HoldPhase::Viewing);
        assert!(v.is_key_down());
        assert_eq!(up(&mut v).action, Some(HoldAction::Collapse { from_interactive: false }));
    }
}
