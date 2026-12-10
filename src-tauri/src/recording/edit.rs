//! The edit list the video editor sends, checked and turned into what an export needs
//! (ADR 0038). Kept free of Windows calls so every rule is unit tested.
use super::plan;
use serde::Deserialize;
use std::path::{Path, PathBuf};

/// 100 ns units per millisecond (Media Foundation's clock).
const UNITS_PER_MS: i64 = 10_000;
/// The shortest part of a video an export keeps.
pub const MIN_PART_MS: u64 = 100;

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
pub struct Crop {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoEdit {
    /// The parts of the original to keep, in milliseconds, in order.
    pub keep: Vec<[u64; 2]>,
    #[serde(default)]
    pub crop: Option<Crop>,
    #[serde(default)]
    pub mute: bool,
    /// The largest short side of the result (1080 or 720); none keeps the size.
    #[serde(default)]
    pub size: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportPlan {
    /// Parts of the original in 100 ns units, sorted and apart.
    pub segments: Vec<(i64, i64)>,
    /// The pixels of the original that are kept: left, top, width, height, all even.
    pub region: (u32, u32, u32, u32),
    /// The size the result is encoded at, even.
    pub output: (u32, u32),
    pub mute: bool,
    /// The length of the result in 100 ns units.
    pub length: i64,
}

/// Checks an edit against the original (`size` in pixels, `duration_ms`) and plans the export.
pub fn plan(edit: &VideoEdit, size: (u32, u32), duration_ms: u64, software: bool) -> Result<ExportPlan, String> {
    let mut parts: Vec<(u64, u64)> = edit
        .keep
        .iter()
        .map(|[start, end]| ((*start).min(duration_ms), (*end).min(duration_ms)))
        .filter(|(start, end)| end > start)
        .collect();
    parts.sort_unstable();
    // Parts that touch or overlap become one, so no frame is written twice.
    let mut merged: Vec<(u64, u64)> = Vec::with_capacity(parts.len());
    for (start, end) in parts {
        match merged.last_mut() {
            Some(last) if start <= last.1 => last.1 = last.1.max(end),
            _ => merged.push((start, end)),
        }
    }
    merged.retain(|(start, end)| end - start >= MIN_PART_MS);
    if merged.is_empty() {
        return Err("Nothing is left to save. Keep at least a moment of the video.".into());
    }
    let segments: Vec<(i64, i64)> = merged.iter().map(|&(start, end)| (start as i64 * UNITS_PER_MS, end as i64 * UNITS_PER_MS)).collect();
    let length = segments.iter().map(|(start, end)| end - start).sum();

    let (width, height) = (size.0 & !1, size.1 & !1);
    let region = match edit.crop {
        None => (0, 0, width, height),
        Some(crop) => {
            let left = crop.x.min(width) & !1;
            let top = crop.y.min(height) & !1;
            let right = crop.x.saturating_add(crop.width).min(width);
            let bottom = crop.y.saturating_add(crop.height).min(height);
            (left, top, right.saturating_sub(left) & !1, bottom.saturating_sub(top) & !1)
        }
    };
    if region.2 < plan::MIN_SIDE || region.3 < plan::MIN_SIDE {
        return Err(format!("The crop is too small. Keep at least {0} × {0} pixels.", plan::MIN_SIDE));
    }

    let (mut out_w, mut out_h) = (region.2, region.3);
    if let Some(short) = edit.size.filter(|short| *short >= plan::MIN_SIDE) {
        let scale = short as f64 / out_w.min(out_h) as f64;
        // Only ever smaller: making a video larger adds no detail.
        if scale < 1.0 {
            out_w = ((out_w as f64 * scale).round() as u32 & !1).max(2);
            out_h = ((out_h as f64 * scale).round() as u32 & !1).max(2);
        }
    }
    let output = plan::output_size(out_w, out_h, software);
    Ok(ExportPlan { segments, region, output, mute: edit.mute, length })
}

/// "Name (edited).mp4" next to the original, or "Name (edited 2).mp4" when that is taken.
/// Editing an edited copy doesn't stack the words: it gets the next number.
pub fn edited_name(source: &Path, exists: impl Fn(&Path) -> bool) -> PathBuf {
    let folder = source.parent().unwrap_or(Path::new(""));
    let stem = source.file_stem().map(|stem| stem.to_string_lossy().to_string()).unwrap_or_else(|| "Recording".into());
    let base = strip_edited(&stem);
    let mut path = folder.join(format!("{base} (edited).mp4"));
    let mut number = 2;
    while exists(&path) {
        path = folder.join(format!("{base} (edited {number}).mp4"));
        number += 1;
    }
    path
}

fn strip_edited(stem: &str) -> &str {
    let Some(open) = stem.rfind(" (edited") else { return stem };
    let rest = &stem[open + " (edited".len()..];
    let Some(inner) = rest.strip_suffix(')') else { return stem };
    if inner.is_empty() || inner.strip_prefix(' ').is_some_and(|number| !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit())) {
        &stem[..open]
    } else {
        stem
    }
}

/// The file an export is written to until it is finished.
pub fn working_name(folder: &Path, id: &str) -> PathBuf {
    folder.join(format!(".export-{id}.mp4"))
}

/// An export that never finished (SnipyNest closed or Windows stopped during it).
pub fn is_export_leftover(name: &str) -> bool {
    name.starts_with(".export-") && name.ends_with(".mp4")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(keep: &[[u64; 2]]) -> VideoEdit {
        VideoEdit { keep: keep.to_vec(), crop: None, mute: false, size: None }
    }

    #[test]
    fn kept_parts_are_sorted_merged_and_clamped_to_the_video() {
        let plan = plan(&edit(&[[5_000, 9_000], [0, 1_000], [800, 2_000], [8_500, 20_000]]), (1280, 720), 10_000, false).unwrap();
        assert_eq!(plan.segments, vec![(0, 20_000_000), (50_000_000, 100_000_000)]);
        assert_eq!(plan.length, 70_000_000);
        assert_eq!((plan.region, plan.output, plan.mute), ((0, 0, 1280, 720), (1280, 720), false));
    }

    #[test]
    fn nothing_left_or_only_slivers_is_refused() {
        assert!(plan(&edit(&[]), (1280, 720), 10_000, false).is_err());
        assert!(plan(&edit(&[[200, 250], [9_990, 12_000]]), (1280, 720), 10_000, false).is_err());
        assert!(plan(&edit(&[[3_000, 2_000]]), (1280, 720), 10_000, false).is_err());
        // A sliver next to a real part is dropped, the part stays.
        let plan = plan(&edit(&[[0, 50], [1_000, 2_000]]), (1280, 720), 10_000, false).unwrap();
        assert_eq!(plan.segments, vec![(10_000_000, 20_000_000)]);
    }

    #[test]
    fn a_crop_is_kept_inside_the_picture_and_made_even() {
        let mut cropped = edit(&[[0, 1_000]]);
        cropped.crop = Some(Crop { x: 101, y: 51, width: 301, height: 5_000 });
        let plan = plan(&cropped, (1280, 720), 1_000, false).unwrap();
        // The left edge moves left to an even pixel; the right edge stays where it was asked.
        assert_eq!(plan.region, (100, 50, 302, 670));
        assert_eq!(plan.output, (302, 670));
        cropped.crop = Some(Crop { x: 1_270, y: 0, width: 400, height: 400 });
        assert!(super::plan(&cropped, (1280, 720), 1_000, false).unwrap_err().contains("too small"));
    }

    #[test]
    fn a_smaller_size_scales_the_short_side_and_never_enlarges() {
        let mut sized = edit(&[[0, 1_000]]);
        sized.size = Some(720);
        assert_eq!(plan(&sized, (1920, 1080), 1_000, false).unwrap().output, (1280, 720));
        // Portrait: the short side is the width.
        sized.crop = Some(Crop { x: 0, y: 0, width: 608, height: 1080 });
        assert_eq!(plan(&sized, (1920, 1080), 1_000, false).unwrap().output, (608, 1080));
        sized.size = Some(480);
        let (w, h) = plan(&sized, (1920, 1080), 1_000, false).unwrap().output;
        assert_eq!((w, h % 2), (480, 0));
        // Already small: kept as it is.
        sized.crop = None;
        sized.size = Some(1080);
        assert_eq!(plan(&sized, (1280, 720), 1_000, false).unwrap().output, (1280, 720));
        // The software encoder's 1080p limit still applies.
        sized.size = None;
        assert_eq!(plan(&sized, (3840, 2160), 1_000, true).unwrap().output, (1920, 1080));
    }

    #[test]
    fn edited_copies_get_a_name_that_never_overwrites() {
        let folder = Path::new("V");
        let source = folder.join("SnipyNest 2026-12-10 09-00-00.mp4");
        assert_eq!(edited_name(&source, |_| false), folder.join("SnipyNest 2026-12-10 09-00-00 (edited).mp4"));
        let taken = [folder.join("SnipyNest 2026-12-10 09-00-00 (edited).mp4"), folder.join("SnipyNest 2026-12-10 09-00-00 (edited 2).mp4")];
        let exists = |path: &Path| taken.iter().any(|t| t == path);
        assert_eq!(edited_name(&source, exists), folder.join("SnipyNest 2026-12-10 09-00-00 (edited 3).mp4"));
        // Editing the edited copy again doesn't stack "(edited)".
        assert_eq!(edited_name(&taken[1], exists), folder.join("SnipyNest 2026-12-10 09-00-00 (edited 3).mp4"));
        // A name that only looks similar is left alone.
        assert_eq!(edited_name(&folder.join("Talk (edited by Sam).mp4"), |_| false), folder.join("Talk (edited by Sam) (edited).mp4"));
        assert!(is_export_leftover(".export-abc.mp4"));
        assert!(!is_export_leftover(".recording-abc.mp4"));
        assert_eq!(working_name(folder, "abc"), folder.join(".export-abc.mp4"));
    }
}
