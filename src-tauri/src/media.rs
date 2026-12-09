//! `snipy:` media protocol: Clip images for the WebViews, loaded and decoded by the browser
//! engine instead of travelling through IPC as base64 strings.
//!
//! Routes (on Windows the WebView addresses them as `http://snipy.localhost/...`):
//! - `thumb/<clip id>?s=sm|md`: bounded PNG preview of an image or PDF Clip.
//! - `full/<clip id>`: the stored original PNG of an image Clip, for the editor.
//! - `video/<clip id>`: a recording, in byte ranges for the Library's player (main window only).
//!
//! Requests name a Clip ID, never a path. Only image and PDF Clips resolve, only GET is
//! served, and only SnipyNest's own windows may ask. Failures return a bare status code.
use crate::storage::{blob::ThumbSize, ClipType, Database};
use base64::Engine;
use std::sync::Arc;
use tauri::http::{header, Method, Request, Response, StatusCode};

pub const SCHEME: &str = "snipy";

/// Windows that load SnipyNest's own UI.
const WINDOWS: [&str; 4] = ["main", "capture-pad", "capture-overlay", crate::quick_clipboard::LABEL];

#[derive(Debug, PartialEq, Eq)]
pub enum MediaRequest {
    Thumb { id: String, size: ThumbSize },
    Full { id: String },
    Video { id: String },
}

/// The most a single video response carries; the player asks for the next part as it plays.
const VIDEO_CHUNK: u64 = 4 * 1024 * 1024;

/// The bytes to send for a `Range` header on a file of `total` bytes, at most `max` of them:
/// `Some((first, last))` inclusive, or `None` when the range can't be served (416).
pub fn byte_range(header: Option<&str>, total: u64, max: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let Some(header) = header else { return Some((0, (max.min(total)) - 1)) };
    let spec = header.trim().strip_prefix("bytes=")?;
    // Only the first range of a list is served.
    let spec = spec.split(',').next()?.trim();
    let (start, end) = spec.split_once('-')?;
    let (first, last) = if start.is_empty() {
        let suffix: u64 = end.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        (total.saturating_sub(suffix), total - 1)
    } else {
        let first: u64 = start.parse().ok()?;
        let last = if end.is_empty() { total - 1 } else { end.parse::<u64>().ok()?.min(total - 1) };
        (first, last)
    };
    if first >= total || last < first {
        return None;
    }
    Some((first, last.min(first + max - 1)))
}

/// Decodes the percent-escapes `convertFileSrc` adds (`thumb%2F<id>`).
fn percent_decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = value.get(index + 1..index + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

pub fn parse(path: &str, query: Option<&str>) -> Option<MediaRequest> {
    let path = percent_decode(path)?;
    let mut parts = path.trim_start_matches('/').split('/');
    let (kind, id, rest) = (parts.next()?, parts.next()?, parts.next());
    if rest.is_some() || !valid_id(id) {
        return None;
    }
    let size = query
        .unwrap_or("")
        .split('&')
        .find_map(|pair| pair.strip_prefix("s="));
    match kind {
        "thumb" => Some(MediaRequest::Thumb {
            id: id.to_string(),
            size: match size {
                Some("sm") => ThumbSize::Small,
                Some("md") | None => ThumbSize::Medium,
                Some(_) => return None,
            },
        }),
        "full" => Some(MediaRequest::Full { id: id.to_string() }),
        "video" => Some(MediaRequest::Video { id: id.to_string() }),
        _ => None,
    }
}

/// Origins of SnipyNest's own pages, for the editor's canvas (`crossOrigin="anonymous"`).
pub fn allowed_origin(origin: &str) -> bool {
    matches!(origin, "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost")
        || (cfg!(debug_assertions) && origin == "http://localhost:1420")
}

fn stored_thumbnail_png(db: &Database, id: &str) -> Option<Vec<u8>> {
    let data_url = db.stored_thumbnail(id).ok()??;
    let encoded = data_url.strip_prefix("data:image/png;base64,")?;
    base64::engine::general_purpose::STANDARD.decode(encoded).ok()
}

/// Resolves a request to PNG bytes, or the status to return.
pub fn load(db: &Database, request: &MediaRequest) -> Result<Vec<u8>, StatusCode> {
    let id = match request {
        MediaRequest::Thumb { id, .. } | MediaRequest::Full { id } | MediaRequest::Video { id } => id,
    };
    let (clip_type, hash) = db
        .media_source(id)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)?;
    match (request, clip_type) {
        (MediaRequest::Full { .. }, ClipType::Image) => {
            std::fs::read(db.get_blob_store().get_blob_path(&hash)).map_err(|_| StatusCode::NOT_FOUND)
        }
        (MediaRequest::Thumb { size, .. }, ClipType::Image) => db
            .get_blob_store()
            .thumbnail_png(&hash, *size)
            // A missing original can still show the preview stored at capture time.
            .or_else(|_| stored_thumbnail_png(db, id).ok_or(StatusCode::NOT_FOUND)),
        // PDF Clips and recordings keep only the preview made at capture time.
        (MediaRequest::Thumb { .. }, ClipType::File | ClipType::Video) => {
            stored_thumbnail_png(db, id).ok_or(StatusCode::NOT_FOUND)
        }
        _ => Err(StatusCode::NOT_FOUND),
    }
}

fn status(code: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = code;
    response
}

/// One part of a recording. Read from the file as asked, so a long video never sits in memory.
fn video(db: &Database, id: &str, range: Option<&str>) -> Response<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(Some(path)) = db.video_file(id) else { return status(StatusCode::NOT_FOUND) };
    let Ok(mut file) = std::fs::File::open(&path) else { return status(StatusCode::NOT_FOUND) };
    let total = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    let Some((first, last)) = byte_range(range, total, VIDEO_CHUNK) else {
        let mut response = status(StatusCode::RANGE_NOT_SATISFIABLE);
        if let Ok(value) = format!("bytes */{total}").parse() {
            response.headers_mut().insert(header::CONTENT_RANGE, value);
        }
        return response;
    };
    let mut body = vec![0u8; (last - first + 1) as usize];
    if file.seek(SeekFrom::Start(first)).is_err() || file.read_exact(&mut body).is_err() {
        return status(StatusCode::INTERNAL_SERVER_ERROR);
    }
    let webm = path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("webm"));
    Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_TYPE, if webm { "video/webm" } else { "video/mp4" })
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_RANGE, format!("bytes {first}-{last}/{total}"))
        .header("X-Content-Type-Options", "nosniff")
        .header(header::CACHE_CONTROL, "no-store")
        .body(body)
        .unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR))
}

pub fn respond(db: &Database, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() != Method::GET {
        return status(StatusCode::METHOD_NOT_ALLOWED);
    }
    let Some(media) = parse(request.uri().path(), request.uri().query()) else {
        return status(StatusCode::NOT_FOUND);
    };
    if let MediaRequest::Video { id } = &media {
        return video(db, id, request.headers().get(header::RANGE).and_then(|value| value.to_str().ok()));
    }
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .filter(|origin| allowed_origin(origin));
    match load(db, &media) {
        Ok(bytes) => {
            let mut builder = Response::builder()
                .header(header::CONTENT_TYPE, "image/png")
                .header("X-Content-Type-Options", "nosniff")
                // URLs carry the image hash (`v=`), so a URL's bytes never change.
                .header(header::CACHE_CONTROL, "no-store"); // deleted clips must not linger in the WebView disk cache
            if let Some(origin) = origin {
                builder = builder
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
                    .header(header::VARY, "Origin");
            }
            builder.body(bytes).unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR))
        }
        Err(code) => status(code),
    }
}

/// Registers the protocol. Work runs on the blocking pool so the WebView never waits on
/// the UI thread, and the database handle is shared rather than reopened.
pub fn register<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
    db: Arc<Database>,
) -> tauri::Builder<R> {
    builder.register_asynchronous_uri_scheme_protocol(SCHEME, move |context, request, responder| {
        if !WINDOWS.contains(&context.webview_label()) {
            responder.respond(status(StatusCode::FORBIDDEN));
            return;
        }
        // Recordings play in the Library only.
        if context.webview_label() != "main" && parse(request.uri().path(), None).is_some_and(|media| matches!(media, MediaRequest::Video { .. })) {
            responder.respond(status(StatusCode::FORBIDDEN));
            return;
        }
        let db = db.clone();
        tauri::async_runtime::spawn_blocking(move || responder.respond(respond(&db, &request)));
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0";

    #[test]
    fn parses_thumbnail_and_full_routes_including_escaped_slashes() {
        assert_eq!(
            parse(&format!("/thumb%2F{ID}"), Some("s=sm&v=abc")),
            Some(MediaRequest::Thumb { id: ID.into(), size: ThumbSize::Small })
        );
        assert_eq!(
            parse(&format!("/thumb/{ID}"), None),
            Some(MediaRequest::Thumb { id: ID.into(), size: ThumbSize::Medium })
        );
        assert_eq!(parse(&format!("/full%2f{ID}"), Some("v=1")), Some(MediaRequest::Full { id: ID.into() }));
    }

    #[test]
    fn refuses_paths_unknown_routes_and_sizes() {
        for path in [
            "/thumb/..%2F..%2Fclips.db",
            "/thumb/../clips.db",
            "/full/a%5Cb",
            "/full/C:%2FWindows",
            "/full/",
            "/thumb",
            "/blob/abc",
            "/thumb/abc/extra",
            "/thumb/%zz",
            "/thumb/%C0%AF",
        ] {
            assert_eq!(parse(path, None), None, "{path}");
        }
        assert_eq!(parse(&format!("/thumb/{}", "a".repeat(65)), None), None);
        assert_eq!(parse(&format!("/thumb/{ID}"), Some("s=xl")), None);
    }

    #[test]
    fn only_snipynest_origins_receive_cors() {
        assert!(allowed_origin("http://tauri.localhost"));
        assert!(allowed_origin("https://tauri.localhost"));
        assert!(!allowed_origin("http://evil.localhost"));
        assert!(!allowed_origin("http://tauri.localhost.example.com"));
        assert!(!allowed_origin("null"));
    }

    #[test]
    fn serves_images_and_pdf_previews_by_id_and_nothing_else() {
        let dir = std::env::temp_dir().join(format!("snipynest-media-{}", uuid::Uuid::new_v4()));
        let db = Database::new(dir.join("clips.db"), dir.join("blobs")).unwrap();
        let mut png = Vec::new();
        image::RgbaImage::from_pixel(1000, 500, image::Rgba([10, 20, 30, 255]))
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let image = db.insert_image(&png, Some("Synthetic"), None).unwrap();
        let text = db.insert_text("secret text", ClipType::Text, None, None).unwrap();

        let full = load(&db, &MediaRequest::Full { id: image.id.clone() }).unwrap();
        assert_eq!(full, std::fs::read(db.get_blob_store().get_blob_path(&image.hash)).unwrap());
        let thumb = load(&db, &MediaRequest::Thumb { id: image.id.clone(), size: ThumbSize::Small }).unwrap();
        assert_eq!(crate::storage::blob::decode_image(&thumb).unwrap().width(), 160);

        // Text never leaves through this protocol, and unknown IDs are just missing.
        assert_eq!(load(&db, &MediaRequest::Full { id: text.id.clone() }), Err(StatusCode::NOT_FOUND));
        assert_eq!(load(&db, &MediaRequest::Thumb { id: text.id, size: ThumbSize::Medium }), Err(StatusCode::NOT_FOUND));
        assert_eq!(load(&db, &MediaRequest::Full { id: ID.into() }), Err(StatusCode::NOT_FOUND));

        // A PDF Clip shows its capture-time preview; the PDF itself is not served.
        let pdf = db.insert_pdf(b"%PDF-1.4\nsynthetic\n%%EOF\n", Some(&png), None, None).unwrap();
        let preview = load(&db, &MediaRequest::Thumb { id: pdf.id.clone(), size: ThumbSize::Medium }).unwrap();
        assert!(preview.starts_with(b"\x89PNG"));
        assert_eq!(load(&db, &MediaRequest::Full { id: pdf.id }), Err(StatusCode::NOT_FOUND));

        // Clips in Trash still show previews there.
        db.move_to_trash(&image.id).unwrap();
        assert!(load(&db, &MediaRequest::Thumb { id: image.id.clone(), size: ThumbSize::Medium }).is_ok());

        // A missing original falls back to the preview stored at capture time.
        std::fs::remove_file(db.get_blob_store().get_blob_path(&image.hash)).unwrap();
        for size in ThumbSize::ALL {
            let _ = db.get_blob_store().delete_blob(&image.hash);
            assert!(load(&db, &MediaRequest::Thumb { id: image.id.clone(), size }).is_ok());
        }
        assert_eq!(load(&db, &MediaRequest::Full { id: image.id }), Err(StatusCode::NOT_FOUND));
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn video_ranges_are_read_as_asked_and_capped() {
        let max = 100;
        assert_eq!(byte_range(Some("bytes=0-"), 1000, max), Some((0, 99)));
        assert_eq!(byte_range(Some("bytes=10-19"), 1000, max), Some((10, 19)));
        assert_eq!(byte_range(Some("bytes=990-2000"), 1000, max), Some((990, 999)));
        assert_eq!(byte_range(Some("bytes=-30"), 1000, max), Some((970, 999)));
        assert_eq!(byte_range(Some("bytes=0-4, 10-20"), 1000, max), Some((0, 4)));
        assert_eq!(byte_range(None, 1000, max), Some((0, 99)));
        assert_eq!(byte_range(None, 40, max), Some((0, 39)));
        for refused in ["bytes=1000-", "bytes=20-10", "bytes=-0", "items=0-1", "bytes=a-b", "bytes="] {
            assert_eq!(byte_range(Some(refused), 1000, max), None, "{refused}");
        }
        assert_eq!(byte_range(Some("bytes=0-"), 0, max), None);
    }

    #[test]
    fn a_recording_is_served_in_parts_and_only_for_video_clips() {
        let dir = std::env::temp_dir().join(format!("snipynest-media-{}", uuid::Uuid::new_v4()));
        let db = Database::new(dir.join("clips.db"), dir.join("blobs")).unwrap();
        let file = dir.join("SnipyNest 2026-12-10 10-00-00.mp4");
        let bytes: Vec<u8> = (0..10_000u32).map(|n| n as u8).collect();
        std::fs::write(&file, &bytes).unwrap();
        let clip = db.insert_video(&crate::storage::db::NewVideo { path: &file, width: 640, height: 360, duration_ms: 1500, bytes: bytes.len() as u64, poster_png: None, source_app: Some("SnipyNest"), source_title: None }).unwrap();
        let ask = |id: &str, range: Option<&str>| {
            let mut request = Request::builder().uri(format!("http://snipy.localhost/video/{id}"));
            if let Some(range) = range {
                request = request.header(header::RANGE, range);
            }
            respond(&db, &request.body(Vec::new()).unwrap())
        };
        let part = ask(&clip.id, Some("bytes=100-199"));
        assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(part.body().as_slice(), &bytes[100..200]);
        assert_eq!(part.headers()[header::CONTENT_RANGE], "bytes 100-199/10000");
        assert_eq!(part.headers()[header::CONTENT_TYPE], "video/mp4");
        assert_eq!(ask(&clip.id, Some("bytes=20000-")).status(), StatusCode::RANGE_NOT_SATISFIABLE);
        // Text and images never come out as video, and a recording's file is not an image.
        let text = db.insert_text("secret", ClipType::Text, None, None).unwrap();
        assert_eq!(ask(&text.id, None).status(), StatusCode::NOT_FOUND);
        assert_eq!(load(&db, &MediaRequest::Full { id: clip.id.clone() }), Err(StatusCode::NOT_FOUND));
        // A recording moved away is just missing.
        std::fs::remove_file(&file).unwrap();
        assert_eq!(ask(&clip.id, None).status(), StatusCode::NOT_FOUND);
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn non_get_requests_are_refused() {
        let dir = std::env::temp_dir().join(format!("snipynest-media-{}", uuid::Uuid::new_v4()));
        let db = Database::new(dir.join("clips.db"), dir.join("blobs")).unwrap();
        let request = Request::builder()
            .method(Method::POST)
            .uri(format!("http://snipy.localhost/full/{ID}"))
            .body(Vec::new())
            .unwrap();
        assert_eq!(respond(&db, &request).status(), StatusCode::METHOD_NOT_ALLOWED);
        let request = Request::builder()
            .uri("http://snipy.localhost/thumb/..%2Fclips.db")
            .header(header::ORIGIN, "http://tauri.localhost")
            .body(Vec::new())
            .unwrap();
        let response = respond(&db, &request);
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert!(response.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());
        drop(db);
        let _ = std::fs::remove_dir_all(dir);
    }
}
