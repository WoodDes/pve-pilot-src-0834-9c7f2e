use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Vec3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MapExtent {
    pub height: [f64; 2],
    #[serde(default)]
    pub bounds: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FloorLayerConfig {
    pub name: String,
    #[serde(default)]
    pub svg_layer: Option<String>,
    #[serde(default)]
    pub tile_path: Option<String>,
    #[serde(default)]
    pub extents: Vec<MapExtent>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CustomMapCalibration {
    pub id: String,
    pub map_key: String,
    pub title: String,
    pub image_path: String,
    pub image_width: f64,
    pub image_height: f64,
    /// Affine mapping: px = scale_x * rx + offset_x, py = scale_y * rz + offset_y
    pub scale_x: f64,
    pub offset_x: f64,
    pub scale_y: f64,
    pub offset_y: f64,
    pub rotation_deg: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Point2D {
    pub x: f64,
    pub y: f64,
}

/// Resolves which floor layer corresponds to the player's `(x, y, z)` position.
/// Returns `None` if the base ground layer applies.
pub fn resolve_floor_name(
    layers: &[FloorLayerConfig],
    x: f64,
    y: f64,
    z: f64,
) -> Option<String> {
    for layer in layers {
        for ext in &layer.extents {
            let min_h = ext.height[0].min(ext.height[1]);
            let max_h = ext.height[0].max(ext.height[1]);
            if y < min_h || y > max_h {
                continue;
            }
            if ext.bounds.is_empty() {
                return Some(layer.name.clone());
            }
            // Check 2D rectangle bounds: [[x1, z1], [x2, z2], "label"?]
            for b in &ext.bounds {
                if let Some(arr) = b.as_array() {
                    if arr.len() >= 2 {
                        if let (Some(p1), Some(p2)) = (arr[0].as_array(), arr[1].as_array()) {
                            if p1.len() >= 2 && p2.len() >= 2 {
                                if let (Some(x1), Some(z1), Some(x2), Some(z2)) =
                                    (p1[0].as_f64(), p1[1].as_f64(), p2[0].as_f64(), p2[1].as_f64())
                                {
                                    let xmin = x1.min(x2);
                                    let xmax = x1.max(x2);
                                    let zmin = z1.min(z2);
                                    let zmax = z1.max(z2);
                                    if x >= xmin && x <= xmax && z >= zmin && z <= zmax {
                                        return Some(layer.name.clone());
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

pub fn distance_meters_2d(a: &Vec3, b: &Vec3) -> f64 {
    let dx = a.x - b.x;
    let dz = a.z - b.z;
    (dx * dx + dz * dz).sqrt()
}

pub fn distance_meters_3d(a: &Vec3, b: &Vec3) -> f64 {
    let dx = a.x - b.x;
    let dy = a.y - b.y;
    let dz = a.z - b.z;
    (dx * dx + dy * dy + dz * dz).sqrt()
}

/// Computes a two-point affine calibration from two known in-game `(x, z)` points
/// and their corresponding pixel coordinates `(px, py)` on a custom user map image.
pub fn calibrate_two_points(
    id: impl Into<String>,
    map_key: impl Into<String>,
    title: impl Into<String>,
    image_path: impl Into<String>,
    image_width: f64,
    image_height: f64,
    rotation_deg: f64,
    p1_game: Point2D,
    p1_px: Point2D,
    p2_game: Point2D,
    p2_px: Point2D,
) -> Option<CustomMapCalibration> {
    let rad = rotation_deg.to_radians();
    let (cos_a, sin_a) = (rad.cos(), rad.sin());
    let rot = |g: Point2D| -> (f64, f64) {
        (g.x * cos_a - g.y * sin_a, g.x * sin_a + g.y * cos_a)
    };
    let (rx1, rz1) = rot(p1_game);
    let (rx2, rz2) = rot(p2_game);

    let dx_g = rx2 - rx1;
    let dz_g = rz2 - rz1;
    if dx_g.abs() < 1e-4 || dz_g.abs() < 1e-4 {
        return None;
    }

    let scale_x = (p2_px.x - p1_px.x) / dx_g;
    let scale_y = (p2_px.y - p1_px.y) / dz_g;
    let offset_x = p1_px.x - scale_x * rx1;
    let offset_y = p1_px.y - scale_y * rz1;

    Some(CustomMapCalibration {
        id: id.into(),
        map_key: map_key.into(),
        title: title.into(),
        image_path: image_path.into(),
        image_width,
        image_height,
        scale_x,
        offset_x,
        scale_y,
        offset_y,
        rotation_deg,
    })
}

pub fn project_custom_map(cal: &CustomMapCalibration, game_x: f64, game_z: f64) -> Point2D {
    let rad = cal.rotation_deg.to_radians();
    let (cos_a, sin_a) = (rad.cos(), rad.sin());
    let rx = game_x * cos_a - game_z * sin_a;
    let rz = game_x * sin_a + game_z * cos_a;
    Point2D {
        x: cal.scale_x * rx + cal.offset_x,
        y: cal.scale_y * rz + cal.offset_y,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn resolves_floor_by_height_and_bounds() {
        let layers = vec![
            FloorLayerConfig {
                name: "2nd Floor".into(),
                svg_layer: Some("Second_Floor".into()),
                tile_path: None,
                extents: vec![MapExtent {
                    height: [3.0, 6.5],
                    bounds: vec![json!([[10.0, 10.0], [50.0, 50.0], "dorm"])],
                }],
            },
            FloorLayerConfig {
                name: "Underground".into(),
                svg_layer: Some("Underground_Level".into()),
                tile_path: None,
                extents: vec![MapExtent {
                    height: [-20.0, -1.5],
                    bounds: vec![],
                }],
            },
        ];

        assert_eq!(resolve_floor_name(&layers, 25.0, 4.0, 25.0).as_deref(), Some("2nd Floor"));
        assert_eq!(resolve_floor_name(&layers, 99.0, 4.0, 25.0), None);
        assert_eq!(resolve_floor_name(&layers, 0.0, -5.0, 0.0).as_deref(), Some("Underground"));
    }

    #[test]
    fn two_point_calibration_roundtrips_cleanly() {
        let cal = calibrate_two_points(
            "custom-1",
            "customs",
            "Моя Таможня",
            "customs.png",
            2000.0,
            1000.0,
            180.0,
            Point2D { x: -100.0, y: -50.0 },
            Point2D { x: 1400.0, y: 700.0 },
            Point2D { x: 200.0, y: 100.0 },
            Point2D { x: 500.0, y: 250.0 },
        )
        .expect("valid calibration");

        let mid = project_custom_map(&cal, 50.0, 25.0);
        assert!((mid.x - 950.0).abs() < 1e-6);
        assert!((mid.y - 475.0).abs() < 1e-6);
    }

    #[test]
    fn calculates_2d_and_3d_distances() {
        let a = Vec3 { x: 0.0, y: 0.0, z: 0.0 };
        let b = Vec3 { x: 3.0, y: 12.0, z: 4.0 };
        assert!((distance_meters_2d(&a, &b) - 5.0).abs() < 1e-9);
        assert!((distance_meters_3d(&a, &b) - 13.0).abs() < 1e-9);
    }
}
