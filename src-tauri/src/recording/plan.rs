//! Pure decisions for a recording: which pixels, what size, how many bits, what file name.
//! Kept free of Windows calls so every rule is unit tested.
use crate::screen_capture::ScreenRect;
use std::path::{Path, PathBuf};

/// Hardware H.264 encoders accept at most 4096 pixels a side, and level 5.1 allows at most
/// 36,864 macroblocks (4096 × 2304) per frame.
pub const MAX_SIDE: u32 = 4096;
pub const MAX_MACROBLOCKS: u32 = 36_864;
/// The software encoder is held to 1080p so a PC without a hardware encoder stays usable.
pub const SOFTWARE_MAX: (u32, u32) = (1920, 1080);
/// The smallest area worth recording; smaller selections are refused with a message.
pub const MIN_SIDE: u32 = 32;

/// The part of `region` (desktop pixels) that lies on `monitor`, relative to the monitor's
/// top-left corner, with an even width and height (the encoder's colour format needs them).
pub fn region_on_monitor(region: ScreenRect, monitor: ScreenRect) -> Option<ScreenRect> {
    let left = region.x.max(monitor.x);
    let top = region.y.max(monitor.y);
    let right = (region.x + region.width).min(monitor.x + monitor.width);
    let bottom = (region.y + region.height).min(monitor.y + monitor.height);
    let width = (right - left) & !1;
    let height = (bottom - top) & !1;
    if width < MIN_SIDE as i32 || height < MIN_SIDE as i32 {
        return None;
    }
    Some(ScreenRect { x: left - monitor.x, y: top - monitor.y, width, height })
}

/// The size the video is encoded at: the region's own size when the encoder allows it,
/// otherwise scaled down evenly to the largest size it accepts. Always even.
pub fn output_size(width: u32, height: u32, software: bool) -> (u32, u32) {
    let even = |value: f64| ((value.floor() as u32) & !1).max(2);
    let (width_f, height_f) = (width as f64, height as f64);
    let mut scale: f64 = 1.0;
    if software {
        let (max_w, max_h) = SOFTWARE_MAX;
        // Landscape or portrait, the area stays within 1080p.
        let (long, short) = (max_w.max(max_h) as f64, max_w.min(max_h) as f64);
        let (region_long, region_short) = (width_f.max(height_f), width_f.min(height_f));
        scale = scale.min(long / region_long).min(short / region_short);
    } else {
        scale = scale.min(MAX_SIDE as f64 / width_f).min(MAX_SIDE as f64 / height_f);
        let blocks = |s: f64| ((width_f * s) / 16.0).ceil() * ((height_f * s) / 16.0).ceil();
        while blocks(scale) > MAX_MACROBLOCKS as f64 {
            scale *= 0.99;
        }
    }
    if scale >= 1.0 {
        (even(width_f), even(height_f))
    } else {
        (even(width_f * scale), even(height_f * scale))
    }
}

/// Average bit rate: bits per pixel per frame, kept between 1 and the quality's ceiling.
pub fn bitrate(width: u32, height: u32, fps: u32, high_quality: bool) -> u32 {
    let (bits_per_pixel, ceiling) = if high_quality { (0.14, 40_000_000.0) } else { (0.08, 20_000_000.0) };
    let rate = width as f64 * height as f64 * fps as f64 * bits_per_pixel;
    rate.clamp(1_000_000.0, ceiling) as u32
}

/// Frame rates the recorder offers; anything else becomes 30.
pub fn frame_rate(requested: u32) -> u32 {
    if requested == 60 { 60 } else { 30 }
}

/// "SnipyNest 2026-12-09 14-03-22.mp4", or "… (2).mp4" when that name is taken.
pub fn file_name(folder: &Path, stamp: &str, exists: impl Fn(&Path) -> bool) -> PathBuf {
    let base = format!("SnipyNest {stamp}");
    let mut path = folder.join(format!("{base}.mp4"));
    let mut number = 2;
    while exists(&path) {
        path = folder.join(format!("{base} ({number}).mp4"));
        number += 1;
    }
    path
}

/// The working file a recording is written to until it is finished.
pub fn working_name(folder: &Path, id: &str) -> PathBuf {
    folder.join(format!(".recording-{id}.mp4"))
}

/// Leftover working files from a recording that never finished (a crash or power loss).
pub fn is_working_file(name: &str) -> bool {
    name.starts_with(".recording-") && name.ends_with(".mp4")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, y: i32, width: i32, height: i32) -> ScreenRect {
        ScreenRect { x, y, width, height }
    }

    #[test]
    fn a_region_is_cut_to_its_display_relative_to_that_display_and_made_even() {
        // A second display to the left, at a negative origin.
        let monitor = rect(-1920, 0, 1920, 1080);
        assert_eq!(region_on_monitor(rect(-1000, 100, 301, 201), monitor), Some(rect(920, 100, 300, 200)));
        // Hanging over the right edge onto the next display: only this display's part.
        assert_eq!(region_on_monitor(rect(-100, 0, 400, 400), monitor), Some(rect(1820, 0, 100, 400)));
        // Too small, or not on the display at all.
        assert_eq!(region_on_monitor(rect(-50, 0, 20, 400), monitor), None);
        assert_eq!(region_on_monitor(rect(10, 10, 400, 400), monitor), None);
    }

    #[test]
    fn hardware_output_keeps_the_size_until_the_encoder_limit() {
        assert_eq!(output_size(1920, 1080, false), (1920, 1080));
        assert_eq!(output_size(3840, 2160, false), (3840, 2160));
        // Super-ultrawide: 5120 wide is over the 4096 limit.
        let (w, h) = output_size(5120, 1440, false);
        assert!(w <= MAX_SIDE && h <= MAX_SIDE && w % 2 == 0 && h % 2 == 0, "{w}x{h}");
        assert!((w as f64 / h as f64 - 5120.0 / 1440.0).abs() < 0.01);
        // 4K square: under 4096 a side but over the macroblock budget.
        let (w, h) = output_size(4000, 4000, false);
        assert!((w as f64 / 16.0).ceil() * (h as f64 / 16.0).ceil() <= MAX_MACROBLOCKS as f64, "{w}x{h}");
    }

    #[test]
    fn software_output_stays_within_1080p_in_either_orientation() {
        assert_eq!(output_size(3840, 2160, true), (1920, 1080));
        assert_eq!(output_size(1080, 1920, true), (1080, 1920));
        assert_eq!(output_size(1280, 720, true), (1280, 720));
        let (w, h) = output_size(2560, 1600, true);
        assert!(w <= 1920 && h <= 1200 && w * h <= 1920 * 1200, "{w}x{h}");
    }

    #[test]
    fn bit_rate_follows_the_area_and_stays_within_limits() {
        assert_eq!(bitrate(1920, 1080, 30, false), 4_976_640);
        assert_eq!(bitrate(3840, 2160, 60, false), 20_000_000);
        assert_eq!(bitrate(64, 64, 30, false), 1_000_000);
        assert!(bitrate(1920, 1080, 30, true) > bitrate(1920, 1080, 30, false));
        assert_eq!(frame_rate(60), 60);
        assert_eq!(frame_rate(144), 30);
    }

    #[test]
    fn file_names_never_overwrite_an_existing_recording() {
        let folder = Path::new("V");
        let taken = [folder.join("SnipyNest 2026-12-09 14-03-22.mp4"), folder.join("SnipyNest 2026-12-09 14-03-22 (2).mp4")];
        let path = file_name(folder, "2026-12-09 14-03-22", |path| taken.iter().any(|t| t == path));
        assert_eq!(path, folder.join("SnipyNest 2026-12-09 14-03-22 (3).mp4"));
        assert!(is_working_file(".recording-abc.mp4"));
        assert!(!is_working_file("SnipyNest 2026-12-09.mp4"));
        assert_eq!(working_name(folder, "abc"), folder.join(".recording-abc.mp4"));
    }
}
