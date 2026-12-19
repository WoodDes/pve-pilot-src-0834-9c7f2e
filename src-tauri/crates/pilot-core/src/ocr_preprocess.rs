#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TooltipRect {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
}

#[inline]
pub fn pixel_luma_chroma(bgra: &[u8], width: usize, x: usize, y: usize) -> (u8, u8) {
    let idx = (y * width + x) * 4;
    let b = bgra[idx] as u16;
    let g = bgra[idx + 1] as u16;
    let r = bgra[idx + 2] as u16;
    let luma = ((r * 30 + g * 59 + b * 11) / 100) as u8;
    let max_c = r.max(g).max(b);
    let min_c = r.min(g).min(b);
    let chroma = (max_c - min_c) as u8;
    (luma, chroma)
}

#[inline]
pub fn is_gray_border(luma: u8, chroma: u8) -> bool {
    chroma <= 18 && (42..=170).contains(&luma)
}

pub fn detect_eft_tooltip_box(
    bgra: &[u8],
    width: usize,
    height: usize,
    cursor_x: i32,
    cursor_y: i32,
) -> Option<TooltipRect> {
    if width < 60 || height < 30 || bgra.len() < width * height * 4 {
        return None;
    }

    let mut tops: Vec<(usize, usize, usize)> = Vec::new();
    let mut bots: Vec<(usize, usize, usize)> = Vec::new();

    for y in 0..height {
        if y + 3 < height {
            let mut x = 0usize;
            while x < width {
                let (l, c) = pixel_luma_chroma(bgra, width, x, y);
                let (li, _) = pixel_luma_chroma(bgra, width, x, y + 3);
                if !(is_gray_border(l, c) && li <= 14) {
                    x += 1;
                    continue;
                }
                let x0 = x;
                let mut last_ok = x;
                let mut gaps = 0usize;
                while x < width {
                    let (l2, c2) = pixel_luma_chroma(bgra, width, x, y);
                    let (li2, _) = pixel_luma_chroma(bgra, width, x, y + 3);
                    if is_gray_border(l2, c2) && li2 <= 14 {
                        last_ok = x;
                        gaps = 0;
                    } else {
                        gaps += 1;
                        if gaps > 2 {
                            break;
                        }
                    }
                    x += 1;
                }
                if last_ok - x0 + 1 >= 56 {
                    tops.push((y, x0, last_ok));
                }
            }
        }

        if y >= 3 {
            let mut x = 0usize;
            while x < width {
                let (l, c) = pixel_luma_chroma(bgra, width, x, y);
                let (li, _) = pixel_luma_chroma(bgra, width, x, y - 3);
                if !(is_gray_border(l, c) && li <= 14) {
                    x += 1;
                    continue;
                }
                let x0 = x;
                let mut last_ok = x;
                let mut gaps = 0usize;
                while x < width {
                    let (l2, c2) = pixel_luma_chroma(bgra, width, x, y);
                    let (li2, _) = pixel_luma_chroma(bgra, width, x, y - 3);
                    if is_gray_border(l2, c2) && li2 <= 14 {
                        last_ok = x;
                        gaps = 0;
                    } else {
                        gaps += 1;
                        if gaps > 2 {
                            break;
                        }
                    }
                    x += 1;
                }
                if last_ok - x0 + 1 >= 56 {
                    bots.push((y, x0, last_ok));
                }
            }
        }
    }

    let mut best: Option<(f64, usize, TooltipRect)> = None;

    for &(ty, tx0, tx1) in &tops {
        for &(by, bx0, bx1) in &bots {
            if by <= ty {
                continue;
            }
            let bh = by - ty + 1;
            if !(26..=140).contains(&bh) {
                continue;
            }
            let x0 = tx0.max(bx0);
            let x1 = tx1.min(bx1);
            if x1 < x0 {
                continue;
            }
            let bw = x1 - x0 + 1;
            if bw < 56 {
                continue;
            }

            let y_start = ty + 4;
            let y_end = by.saturating_sub(3);
            if y_end <= y_start || (y_end - y_start) < 10 {
                continue;
            }
            let v_rows = y_end - y_start;

            let v_border_ok = |cx: usize| -> bool {
                let mut ok = 0usize;
                for yy in y_start..y_end {
                    let matched = (-2i32..=2).any(|dx| {
                        let px = (cx as i32 + dx).clamp(0, (width - 1) as i32) as usize;
                        let (l, c) = pixel_luma_chroma(bgra, width, px, yy);
                        is_gray_border(l, c)
                    });
                    if matched {
                        ok += 1;
                    }
                }
                ok * 100 >= v_rows * 70
            };

            if !v_border_ok(x0) || !v_border_ok(x1) {
                continue;
            }

            let x_in_start = x0 + 4;
            let x_in_end = x1.saturating_sub(3);
            if x_in_end <= x_in_start + 8 {
                continue;
            }

            let row_black_ok = |yy: usize| -> bool {
                let mut cnt = 0usize;
                let mut tot = 0usize;
                let mut xx = x_in_start;
                while xx < x_in_end {
                    let (ll, _) = pixel_luma_chroma(bgra, width, xx, yy);
                    tot += 1;
                    if ll <= 14 {
                        cnt += 1;
                    }
                    xx += 2;
                }
                tot > 0 && cnt * 100 >= tot * 90
            };

            if !row_black_ok(ty + 4) || !row_black_ok(by - 4) {
                continue;
            }

            let mut black = 0usize;
            let mut text = 0usize;
            let mut tot = 0usize;
            let mut yy = y_start;
            while yy < y_end {
                let mut xx = x_in_start;
                while xx < x_in_end {
                    let (ll, cc) = pixel_luma_chroma(bgra, width, xx, yy);
                    tot += 1;
                    if ll <= 14 {
                        black += 1;
                    } else if ll >= 28 && cc <= 25 {
                        text += 1;
                    }
                    xx += 2;
                }
                yy += 2;
            }
            if tot == 0 {
                continue;
            }
            let black_frac = black as f64 / tot as f64;
            let text_frac = text as f64 / tot as f64;
            if black_frac < 0.55 || !(0.025..=0.42).contains(&text_frac) {
                continue;
            }

            let dx = (x0 as i32 - cursor_x).max(0).max(cursor_x - x1 as i32) as f64;
            let dy = (ty as i32 - cursor_y).max(0).max(cursor_y - by as i32) as f64;
            let dist = (dx * dx + dy * dy).sqrt();
            if dist > 180.0 {
                continue;
            }

            let cw = (x1 - x0).saturating_sub(7);
            let ch = (by - ty).saturating_sub(7);
            if cw < 20 || ch < 14 {
                continue;
            }
            let candidate = TooltipRect {
                x: x0 + 4,
                y: ty + 4,
                w: cw,
                h: ch,
            };

            let replace = match best {
                None => true,
                Some((b_dist, b_bw, _)) => {
                    if (dist - b_dist).abs() > 0.5 {
                        dist < b_dist
                    } else {
                        bw > b_bw
                    }
                }
            };
            if replace {
                best = Some((dist, bw, candidate));
            }
        }
    }

    best.map(|(_, _, rect)| rect)
}

pub fn fallback_cell_rect(
    width: usize,
    height: usize,
    cursor_x: i32,
    cursor_y: i32,
) -> TooltipRect {
    if width == 0 || height == 0 {
        return TooltipRect {
            x: 0,
            y: 0,
            w: 0,
            h: 0,
        };
    }
    let x0 = (cursor_x - 140).clamp(0, (width - 1) as i32) as usize;
    let x1 = (cursor_x + 200).clamp((x0 + 1).min(width) as i32, width as i32) as usize;
    let y0 = (cursor_y - 90).clamp(0, (height - 1) as i32) as usize;
    let y1 = (cursor_y + 45).clamp((y0 + 1).min(height) as i32, height as i32) as usize;
    TooltipRect {
        x: x0,
        y: y0,
        w: x1.saturating_sub(x0).max(1),
        h: y1.saturating_sub(y0).max(1),
    }
}

pub fn preprocess_ocr_region_bgra(
    bgra: &[u8],
    width: usize,
    height: usize,
    rect: TooltipRect,
    scale: usize,
    pad: usize,
) -> (Vec<u8>, usize, usize) {
    let scale = scale.max(1);
    let rw = rect.w.min(width.saturating_sub(rect.x)).max(1);
    let rh = rect.h.min(height.saturating_sub(rect.y)).max(1);
    let total = rw * rh;

    let mut lumas = vec![0u8; total];
    let mut hist = [0usize; 256];
    for ry in 0..rh {
        let sy = rect.y + ry;
        for rx in 0..rw {
            let sx = rect.x + rx;
            let (l, _) = pixel_luma_chroma(bgra, width, sx, sy);
            lumas[ry * rw + rx] = l;
            hist[l as usize] += 1;
        }
    }

    let target_p25 = (total * 25) / 100;
    let target_p99 = (total * 99) / 100;
    let mut cum = 0usize;
    let mut p25 = 0usize;
    let mut p99 = 255usize;
    let mut found_p25 = false;
    for (bin, &count) in hist.iter().enumerate() {
        cum += count;
        if !found_p25 && cum >= target_p25 {
            p25 = bin;
            found_p25 = true;
        }
        if cum >= target_p99 {
            p99 = bin;
            break;
        }
    }

    let lo = (p25 as f32 + 10.0).min(80.0);
    let hi = (p99 as f32).max(lo + 65.0);
    let denom = (hi - lo).max(1.0);

    let mut inv = vec![255.0_f32; total];
    for (idx, &l) in lumas.iter().enumerate() {
        let norm = ((l as f32 - lo) / denom).clamp(0.0, 1.0);
        let dark = norm.powf(0.85);
        inv[idx] = ((1.0 - dark) * 255.0).clamp(0.0, 255.0);
    }

    let uw = rw * scale;
    let uh = rh * scale;
    let out_w = uw + pad * 2;
    let out_h = uh + pad * 2;
    let mut out = vec![255u8; out_w * out_h * 4];

    for oy in 0..uh {
        let sy_f = ((oy as f32 + 0.5) / scale as f32 - 0.5).clamp(0.0, (rh - 1) as f32);
        let y0 = sy_f.floor() as usize;
        let y1 = (y0 + 1).min(rh - 1);
        let fy = sy_f - y0 as f32;
        let dest_y = oy + pad;

        for ox in 0..uw {
            let sx_f = ((ox as f32 + 0.5) / scale as f32 - 0.5).clamp(0.0, (rw - 1) as f32);
            let x0 = sx_f.floor() as usize;
            let x1 = (x0 + 1).min(rw - 1);
            let fx = sx_f - x0 as f32;

            let v00 = inv[y0 * rw + x0];
            let v10 = inv[y0 * rw + x1];
            let v01 = inv[y1 * rw + x0];
            let v11 = inv[y1 * rw + x1];

            let top = v00 + (v10 - v00) * fx;
            let bot = v01 + (v11 - v01) * fx;
            let val = (top + (bot - top) * fy).round().clamp(0.0, 255.0) as u8;

            let di = (dest_y * out_w + (ox + pad)) * 4;
            out[di] = val;
            out[di + 1] = val;
            out[di + 2] = val;
            out[di + 3] = 255;
        }
    }

    (out, out_w, out_h)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set_px(buf: &mut [u8], width: usize, x: usize, y: usize, r: u8, g: u8, b: u8) {
        let i = (y * width + x) * 4;
        buf[i] = b;
        buf[i + 1] = g;
        buf[i + 2] = r;
        buf[i + 3] = 255;
    }

    #[test]
    fn detects_synthetic_eft_tooltip_with_collinear_grid_and_inverts_text() {
        let w = 420;
        let h = 200;
        let mut buf = vec![0u8; w * h * 4];
        // Fill dark greenish HUD background
        for y in 0..h {
            for x in 0..w {
                set_px(&mut buf, w, x, y, 24, 30, 26);
            }
        }

        // Draw EFT tooltip box at [80..299, 40..89] (220x50)
        let (bx0, by0, bx1, by1) = (80usize, 40usize, 299usize, 89usize);
        for y in by0..=by1 {
            for x in bx0..=bx1 {
                if y == by0 || y == by1 || x == bx0 || x == bx1 {
                    set_px(&mut buf, w, x, y, 78, 78, 76);
                } else {
                    set_px(&mut buf, w, x, y, 0, 0, 0);
                }
            }
        }

        // Add collinear gray grid line to the right on y = 40 & y = 89 (simulating inventory cells)
        for x in 305..380 {
            set_px(&mut buf, w, x, by0, 82, 82, 80);
            set_px(&mut buf, w, x, by1, 82, 82, 80);
        }

        // Paint bright "216/217" outlier outside tooltip
        for y in 12..24 {
            for x in 310..370 {
                set_px(&mut buf, w, x, y, 235, 235, 235);
            }
        }

        // Paint dim gray EFT title strokes (luma = 115) inside [96..280, 56..74]
        for y in 56..74 {
            for x in 96..280 {
                if (x / 4) % 2 == 0 {
                    set_px(&mut buf, w, x, y, 115, 115, 115);
                }
            }
        }

        let rect = detect_eft_tooltip_box(&buf, w, h, 75, 108)
            .expect("should detect synthetic EFT tooltip box");
        assert_eq!(
            rect,
            TooltipRect {
                x: bx0 + 5,
                y: by0 + 4,
                w: (bx1 - bx0) - 9,
                h: (by1 - by0) - 7,
            }
        );

        let (out, ow, oh) = preprocess_ocr_region_bgra(&buf, w, h, rect, 3, 24);
        assert_eq!(ow, rect.w * 3 + 48);
        assert_eq!(oh, rect.h * 3 + 48);

        // Padding corner must be pure white (255)
        assert_eq!(&out[0..4], &[255, 255, 255, 255]);

        // Inside black background -> inverted pure white
        let bg_sample_x = 24 + 2 * 3;
        let bg_sample_y = 24 + 2 * 3;
        let bg_luma = out[(bg_sample_y * ow + bg_sample_x) * 4];
        assert_eq!(bg_luma, 255);

        // Text stroke (originally luma=115) at x=97 (inside rect at rx=13), y=64 (ry=20)
        // Must invert to dark (< 35)
        let tx = 24 + (97 - rect.x) * 3 + 1;
        let ty = 24 + (64 - rect.y) * 3 + 1;
        let text_val = out[(ty * ow + tx) * 4];
        assert!(text_val < 35, "expected inverted dark stroke < 35, got {}", text_val);
    }

    #[test]
    fn rejects_empty_black_box_without_text() {
        let w = 300;
        let h = 150;
        let mut buf = vec![30u8; w * h * 4];
        for y in 20..70 {
            for x in 40..240 {
                if y == 20 || y == 69 || x == 40 || x == 239 {
                    set_px(&mut buf, w, x, y, 80, 80, 80);
                } else {
                    set_px(&mut buf, w, x, y, 0, 0, 0);
                }
            }
        }
        assert!(detect_eft_tooltip_box(&buf, w, h, 35, 80).is_none());
    }

    #[test]
    fn rejects_open_grid_lines_without_vertical_borders() {
        let w = 320;
        let h = 150;
        let mut buf = vec![0u8; w * h * 4];
        for x in 40..250 {
            set_px(&mut buf, w, x, 20, 85, 85, 85);
            set_px(&mut buf, w, x, 69, 85, 85, 85);
        }
        for y in 34..54 {
            for x in 60..220 {
                if x % 3 == 0 {
                    set_px(&mut buf, w, x, y, 120, 120, 120);
                }
            }
        }
        assert!(detect_eft_tooltip_box(&buf, w, h, 35, 80).is_none());
    }
}
