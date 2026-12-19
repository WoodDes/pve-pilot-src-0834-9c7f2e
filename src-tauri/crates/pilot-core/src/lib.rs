pub mod coords;
pub mod detect;
pub mod exfil_ocr;
pub mod history;
pub mod logs;
pub mod map_hold;
pub mod market;
pub mod ocr_overrides;
pub mod ocr_preprocess;
pub mod raids;
pub mod refresh;
pub mod screenshot;
pub mod stashes;
pub mod storage;
pub mod tarkov_api;
pub mod weapons;

/// Single HTTP User-Agent for every tarkov.dev / GitHub request (v0.6.3).
/// Tracks the `pilot-core` crate version, which is kept in sync with the app version.
pub const USER_AGENT: &str = concat!("TarkovPvEPilot/", env!("CARGO_PKG_VERSION"));

#[cfg(test)]
mod user_agent_tests {
    use super::USER_AGENT;

    #[test]
    fn user_agent_tracks_crate_version() {
        assert!(USER_AGENT.starts_with("TarkovPvEPilot/"));
        assert_eq!(USER_AGENT, format!("TarkovPvEPilot/{}", env!("CARGO_PKG_VERSION")));
        assert!(!USER_AGENT.ends_with("/0.1.0"));
    }
}
