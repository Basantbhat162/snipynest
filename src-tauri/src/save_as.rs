//! "Save as…" for one capture: the Windows Save dialog, then PNG (the stored original),
//! JPEG or PDF for an image, the stored PDF for a PDF capture, or a copy of a recording.
//! Originals never change.
use crate::storage::ClipType;
use std::path::{Path, PathBuf};
use tauri::{Manager, WebviewWindow};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format { Png, Jpeg, Pdf }

impl Format {
    fn extension(self) -> &'static str {
        match self { Format::Png => "png", Format::Jpeg => "jpg", Format::Pdf => "pdf" }
    }
}

/// The format and final path from what the person typed and the file type they picked.
/// A typed extension the capture can be saved as wins; otherwise the picked type's
/// extension is added. A PDF capture is always saved as PDF.
pub fn resolve(path: &Path, picked: u32, pdf_only: bool) -> (PathBuf, Format) {
    let typed = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase);
    let from_typed = match typed.as_deref() {
        Some("png") if !pdf_only => Some(Format::Png),
        Some("jpg" | "jpeg") if !pdf_only => Some(Format::Jpeg),
        Some("pdf") => Some(Format::Pdf),
        _ => None,
    };
    if let Some(format) = from_typed { return (path.to_path_buf(), format); }
    let format = if pdf_only { Format::Pdf } else { match picked { 2 => Format::Jpeg, 3 => Format::Pdf, _ => Format::Png } };
    let mut name = path.as_os_str().to_owned();
    name.push(".");
    name.push(format.extension());
    (PathBuf::from(name), format)
}

/// The bytes to write for an image capture whose stored original is `png`.
pub fn encode(png: &[u8], format: Format) -> Result<Vec<u8>, String> {
    match format {
        Format::Png => Ok(png.to_vec()),
        Format::Pdf => crate::image_pdf::from_png(png),
        Format::Jpeg => {
            let image = crate::storage::blob::decode_image(png).map_err(|e| e.to_string())?;
            let mut bytes = Vec::new();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 92)
                .encode_image(&image.to_rgb8())
                .map_err(|e| e.to_string())?;
            Ok(bytes)
        }
    }
}

fn wide(text: &str) -> Vec<u16> { text.encode_utf16().chain(std::iter::once(0)).collect() }

/// Shows the Windows Save dialog. Runs on the UI thread. `None` when the person cancels.
fn ask(owner: isize, suggested: &str, pdf_only: bool) -> Result<Option<(PathBuf, Format)>, String> {
    let filter = if pdf_only {
        "PDF document (*.pdf)\0*.pdf\0\0"
    } else {
        "PNG image (*.png)\0*.png\0JPEG image (*.jpg)\0*.jpg;*.jpeg\0PDF document (*.pdf)\0*.pdf\0\0"
    };
    Ok(dialog(owner, suggested, filter, "Save capture as")?.map(|(typed, picked)| resolve(&typed, picked, pdf_only)))
}

/// The Save dialog for a recording, keeping its file type (`mp4` or `webm`).
fn ask_video(owner: isize, suggested: &str, extension: &str) -> Result<Option<PathBuf>, String> {
    let filter = if extension == "webm" { "WebM video (*.webm)\0*.webm\0\0" } else { "MP4 video (*.mp4)\0*.mp4\0\0" };
    Ok(dialog(owner, suggested, filter, "Save recording as")?.map(|(typed, _)| video_path(&typed, extension)))
}

/// A recording keeps its own extension, typed or not.
pub fn video_path(typed: &Path, extension: &str) -> PathBuf {
    if typed.extension().is_some_and(|typed| typed.eq_ignore_ascii_case(extension)) {
        return typed.to_path_buf();
    }
    let mut name = typed.as_os_str().to_owned();
    name.push(".");
    name.push(extension);
    PathBuf::from(name)
}

/// The Windows Save dialog with `filter` (pairs of name and pattern, NUL-separated). Returns
/// the typed path and the picked type's number.
fn dialog(owner: isize, suggested: &str, filter: &str, title: &str) -> Result<Option<(PathBuf, u32)>, String> {
    use windows_sys::Win32::UI::Controls::Dialogs::*;
    let filter: Vec<u16> = filter.encode_utf16().collect();
    let mut file = [0u16; 1024];
    for (slot, unit) in file.iter_mut().zip(suggested.encode_utf16().take(1000)) { *slot = unit; }
    let title = wide(title);
    let mut dialog: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    dialog.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    dialog.hwndOwner = owner as _;
    dialog.lpstrFilter = filter.as_ptr();
    dialog.nFilterIndex = 1;
    dialog.lpstrFile = file.as_mut_ptr();
    dialog.nMaxFile = file.len() as u32;
    dialog.lpstrTitle = title.as_ptr();
    dialog.Flags = OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER;
    if unsafe { GetSaveFileNameW(&mut dialog) } == 0 {
        let code = unsafe { CommDlgExtendedError() };
        return if code == 0 { Ok(None) } else { Err(format!("The Save dialog could not open ({code:#x})")) };
    }
    let length = file.iter().position(|&unit| unit == 0).unwrap_or(file.len());
    let typed = PathBuf::from(String::from_utf16_lossy(&file[..length]));
    Ok(Some((typed, dialog.nFilterIndex)))
}

#[tauri::command]
pub async fn save_clip_as(window: WebviewWindow, id: String) -> Result<Option<String>, String> {
    let app = window.app_handle().clone();
    let db = app.state::<crate::AppState>().db.clone();
    let clip = db.get_clip(&id).map_err(|e| e.to_string())?.filter(|clip| !clip.is_deleted).ok_or("This capture is no longer available")?;
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    if clip.clip_type == ClipType::Video {
        return save_video_as(app, owner, clip).await;
    }
    let pdf_only = match clip.clip_type { ClipType::File => true, ClipType::Image => false, _ => return Err("Only images, PDF captures and recordings can be saved as files".into()) };
    let suggested = format!("SnipyNest {}", chrono::Local::now().format("%Y-%m-%d %H.%M.%S"));
    let (send, receive) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || { let _ = send.send(ask(owner, &suggested, pdf_only)); }).map_err(|e| e.to_string())?;
    let choice = tauri::async_runtime::spawn_blocking(move || receive.recv()).await.map_err(|e| e.to_string())?.map_err(|_| "The Save dialog closed unexpectedly".to_string())??;
    let Some((path, format)) = choice else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || {
        let store = db.get_blob_store();
        let bytes = if pdf_only {
            std::fs::read(store.get_pdf_path(&clip.hash)).map_err(|_| "The PDF file is missing".to_string())?
        } else {
            let png = std::fs::read(store.get_blob_path(&clip.hash)).map_err(|_| "The image file is missing".to_string())?;
            encode(&png, format)?
        };
        std::fs::write(&path, bytes).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await.map_err(|e| e.to_string())?
}

async fn save_video_as(app: tauri::AppHandle, owner: isize, clip: crate::storage::Clip) -> Result<Option<String>, String> {
    let source = PathBuf::from(clip.file_path.ok_or("The recording's file was moved or deleted")?);
    let extension = source.extension().and_then(|e| e.to_str()).unwrap_or("mp4").to_ascii_lowercase();
    let suggested = source.file_stem().map(|stem| stem.to_string_lossy().into_owned()).unwrap_or_else(|| "SnipyNest recording".into());
    let (send, receive) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || { let _ = send.send(ask_video(owner, &suggested, &extension)); }).map_err(|e| e.to_string())?;
    let choice = tauri::async_runtime::spawn_blocking(move || receive.recv()).await.map_err(|e| e.to_string())?.map_err(|_| "The Save dialog closed unexpectedly".to_string())??;
    let Some(path) = choice else { return Ok(None) };
    if path == source {
        return Ok(Some(path.to_string_lossy().into_owned()));
    }
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::copy(&source, &path).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_recording_keeps_its_own_file_type() {
        assert_eq!(video_path(Path::new("C:/a/demo"), "mp4"), PathBuf::from("C:/a/demo.mp4"));
        assert_eq!(video_path(Path::new("C:/a/demo.MP4"), "mp4"), PathBuf::from("C:/a/demo.MP4"));
        assert_eq!(video_path(Path::new("C:/a/demo.png"), "mp4"), PathBuf::from("C:/a/demo.png.mp4"));
        assert_eq!(video_path(Path::new("C:/a/tab"), "webm"), PathBuf::from("C:/a/tab.webm"));
    }

    #[test]
    fn typed_extensions_win_and_missing_ones_follow_the_picked_type() {
        let at = |text: &str, picked, pdf| resolve(Path::new(text), picked, pdf);
        assert_eq!(at("C:/a/shot", 1, false), (PathBuf::from("C:/a/shot.png"), Format::Png));
        assert_eq!(at("C:/a/shot", 2, false), (PathBuf::from("C:/a/shot.jpg"), Format::Jpeg));
        assert_eq!(at("C:/a/shot", 3, false), (PathBuf::from("C:/a/shot.pdf"), Format::Pdf));
        assert_eq!(at("C:/a/shot.JPEG", 1, false), (PathBuf::from("C:/a/shot.JPEG"), Format::Jpeg));
        assert_eq!(at("C:/a/shot.pdf", 1, false), (PathBuf::from("C:/a/shot.pdf"), Format::Pdf));
        assert_eq!(at("C:/a/v1.2", 1, false), (PathBuf::from("C:/a/v1.2.png"), Format::Png), "an unknown extension is part of the name");
        assert_eq!(at("C:/a/doc.png", 1, true), (PathBuf::from("C:/a/doc.png.pdf"), Format::Pdf), "a PDF capture stays a PDF");
    }

    #[test]
    fn an_image_saves_as_its_original_png_or_as_jpeg_or_pdf() {
        let mut png = Vec::new();
        image::RgbaImage::from_pixel(3, 2, image::Rgba([200, 30, 60, 255]))
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        assert_eq!(encode(&png, Format::Png).unwrap(), png, "PNG is the untouched original");
        let jpeg = encode(&png, Format::Jpeg).unwrap();
        assert_eq!(&jpeg[..3], &[0xFF, 0xD8, 0xFF]);
        let decoded = image::load_from_memory(&jpeg).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (3, 2));
        assert!(encode(&png, Format::Pdf).unwrap().starts_with(b"%PDF"));
    }
}
