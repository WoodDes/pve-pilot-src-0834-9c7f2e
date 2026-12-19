use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlayerPosition {
    pub timestamp_str: String,
    pub filename: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub qx: f64,
    pub qy: f64,
    pub qz: f64,
    pub qw: f64,
    /// Raw game-world yaw in degrees (0 = +Z, 90 = +X in Unity left-handed space)
    pub yaw_deg: f64,
}

fn eft_screenshot_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)^(\d{4}-\d{2}-\d{2}\[\d{2}-\d{2}\])_(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:_.+)?\.png$"
        )
        .expect("valid EFT screenshot regex")
    })
}

fn extract_basename(filename: &str) -> &str {
    filename.rsplit(['/', '\\']).next().unwrap_or(filename)
}

/// Checks strictly whether a filename matches EFT's coordinate screenshot naming convention.
/// Used before auto-deletion so non-EFT PNG files in the Screenshots folder are never deleted.
pub fn is_eft_coordinate_screenshot(filename: &str) -> bool {
    let base = extract_basename(filename);
    eft_screenshot_regex().is_match(base)
}

/// Parses an EFT screenshot filename such as:
/// `2026-12-07[14-22]_123.45, 2.10, -45.67_0.01, 0.707, -0.02, 0.707_12.3 (0).png`
pub fn parse_eft_screenshot(filename: &str) -> Option<PlayerPosition> {
    let base = extract_basename(filename);

    let caps = eft_screenshot_regex().captures(base)?;
    let timestamp_str = caps.get(1)?.as_str().to_string();
    let x: f64 = caps.get(2)?.as_str().parse().ok()?;
    let y: f64 = caps.get(3)?.as_str().parse().ok()?;
    let z: f64 = caps.get(4)?.as_str().parse().ok()?;
    let qx: f64 = caps.get(5)?.as_str().parse().ok()?;
    let qy: f64 = caps.get(6)?.as_str().parse().ok()?;
    let qz: f64 = caps.get(7)?.as_str().parse().ok()?;
    let qw: f64 = caps.get(8)?.as_str().parse().ok()?;

    if ![x, y, z, qx, qy, qz, qw].iter().all(|v| v.is_finite()) {
        return None;
    }

    let yaw_deg = compute_screen_yaw_deg(qx, qy, qz, qw, 0.0);
    Some(PlayerPosition {
        timestamp_str,
        filename: base.to_string(),
        x,
        y,
        z,
        qx,
        qy,
        qz,
        qw,
        yaw_deg,
    })
}

/// Converts a Unity Y-up left-handed quaternion `(qx, qy, qz, qw)` into clockwise screen angle (degrees)
/// where `0°` points straight up (North on the rendered map), `90°` points right (East),
/// accounting for `coordinate_rotation_deg` from `maps_config.json`.
pub fn compute_screen_yaw_deg(
    qx: f64,
    qy: f64,
    qz: f64,
    qw: f64,
    coordinate_rotation_deg: f64,
) -> f64 {
    // Normalize quaternion defensively
    let norm = (qx * qx + qy * qy + qz * qz + qw * qw).sqrt();
    let (qx, qy, qz, qw) = if norm > 1e-9 {
        (qx / norm, qy / norm, qz / norm, qw / norm)
    } else {
        (0.0, 0.0, 0.0, 1.0)
    };

    // Forward vector (+Z) rotated by quaternion in Unity (left-handed):
    // fx = 2*(qx*qz + qw*qy), fz = 1 - 2*(qx^2 + qy^2)
    let fx = 2.0 * (qx * qz + qw * qy);
    let fz = 1.0 - 2.0 * (qx * qx + qy * qy);

    let rad = coordinate_rotation_deg.to_radians();
    let cos_a = rad.cos();
    let sin_a = rad.sin();

    // Matches tarkov.dev applyRotation([z, x], coordinateRotation)
    let rx = fx * cos_a - fz * sin_a;
    let rz = fx * sin_a + fz * cos_a;

    let mut deg = rx.atan2(rz).to_degrees();
    if deg < 0.0 {
        deg += 360.0;
    }
    deg
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_eft_screenshot_with_suffix() {
        let name = r"C:\Users\Player\Documents\Escape from Tarkov\Screenshots\2026-12-07[14-22]_123.45, 2.10, -45.67_0.0, 0.7071068, 0.0, 0.7071068_15.4 (0).png";
        let pos = parse_eft_screenshot(name).expect("should parse");
        assert_eq!(pos.timestamp_str, "2026-12-07[14-22]");
        assert!((pos.x - 123.45).abs() < 1e-6);
        assert!((pos.y - 2.10).abs() < 1e-6);
        assert!((pos.z - (-45.67)).abs() < 1e-6);
        assert!((pos.yaw_deg - 90.0).abs() < 0.1);
        assert!(is_eft_coordinate_screenshot(name));
    }

    #[test]
    fn parses_compact_eft_screenshot_without_spaces_or_suffix() {
        let name = "2025-05-01[09-05]_-10.5,0,22.25_0,0,0,1.PNG";
        let pos = parse_eft_screenshot(name).expect("should parse");
        assert!((pos.x - (-10.5)).abs() < 1e-6);
        assert!((pos.y - 0.0).abs() < 1e-6);
        assert!((pos.z - 22.25).abs() < 1e-6);
        assert!(pos.yaw_deg.abs() < 0.1 || (pos.yaw_deg - 360.0).abs() < 0.1);
    }

    #[test]
    fn rejects_non_coordinate_screenshots() {
        assert!(!is_eft_coordinate_screenshot("my_custom_stash_screenshot.png"));
        assert!(!is_eft_coordinate_screenshot("2026-12-07[14-22].png"));
        assert!(parse_eft_screenshot("random.jpg").is_none());
    }

    #[test]
    fn computes_screen_yaw_with_map_rotations() {
        // Identity quaternion looks +Z (0 deg in game)
        let r0 = compute_screen_yaw_deg(0.0, 0.0, 0.0, 1.0, 0.0);
        let r90 = compute_screen_yaw_deg(0.0, 0.0, 0.0, 1.0, 90.0);
        let r180 = compute_screen_yaw_deg(0.0, 0.0, 0.0, 1.0, 180.0);
        let r270 = compute_screen_yaw_deg(0.0, 0.0, 0.0, 1.0, 270.0);
        assert!(r0.abs() < 0.1);
        assert!((r90 - 270.0).abs() < 0.1);
        assert!((r180 - 180.0).abs() < 0.1);
        assert!((r270 - 90.0).abs() < 0.1);
    }
}
